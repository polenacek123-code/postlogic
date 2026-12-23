'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('./src/config');
const db = require('./src/db');
const storage = require('./src/storage');
const { loadUser } = require('./src/auth');
const { HttpError, Router, readJson, checkCsrf, send, clientIp } = require('./src/http');

config.validate();

const router = new Router();
for (const name of ['auth', 'users', 'groups', 'posts', 'search', 'notifications', 'popups', 'blocks', 'forwards', 'discord', 'tester', 'mod', 'upload']) {
  require('./src/routes/' + name)(router);
}

const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function securityHeaders(res) {
  let imgSrc = "'self' data: blob:";
  if (config.supabaseUrl) imgSrc += ' ' + config.supabaseUrl;
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; img-src ${imgSrc}; script-src 'self'; style-src 'self'; connect-src 'self'; ` +
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

async function handleApi(req, res, url) {
  const m = router.match(req.method, url.pathname);
  if (!m) throw new HttpError(404, 'Not found.');
  const ctx = {
    req, res, url,
    params: m.params,
    query: Object.fromEntries(url.searchParams),
    ip: clientIp(req),
    user: null,
    body: {},
    cookies: [],
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    checkCsrf(req);
    ctx.body = await readJson(req, m.limit);
  }
  ctx.user = await loadUser(req);
  const out = await m.handler(ctx);
  if (out && out.__redirect) {
    res.writeHead(302, { Location: out.__redirect, 'Cache-Control': 'no-store', ...(ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {}) });
    return res.end();
  }
  send(res, 200, out === undefined ? { ok: true } : out, ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {});
}

async function serveImage(req, res, id) {
  const { rows } = await db.query('select mime, data from images where id = $1', [id]);
  if (!rows.length) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': rows[0].mime,
    'Content-Length': rows[0].data.length,
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  res.end(req.method === 'HEAD' ? undefined : rows[0].data);
}

async function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch (_) {
    res.writeHead(400);
    return res.end();
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(404);
    return res.end('Not found');
  }
  let st;
  try {
    st = await fs.promises.stat(file);
  } catch (_) {
    st = null;
  }
  if (!st || !st.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const etag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag });
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-cache',
    ETag: etag,
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (p === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }
    if (p === '/healthz/db') {
      // Hits the database too - handy for an uptime pinger, because it also stops Supabase from pausing.
      await db.query('select 1');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }
    if (p.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    const img = /^\/img\/([a-f0-9]{32})$/.exec(p);
    if (img) return await serveImage(req, res, img[1]);
    return await serveStatic(req, res, p);
  } catch (err) {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    console.error('[error]', req.method, req.url, err);
    send(res, 500, { error: 'Something went wrong on our side. Try again in a moment.' });
  }
});

server.requestTimeout = 30000;

async function start() {
  await db.migrate();
  await storage.ensureBucket();
  storage.cleanupOrphans();
  setInterval(storage.cleanupOrphans, 6 * 60 * 60 * 1000).unref();
  if (!config.adminUsernames.length) {
    console.warn('[setup] ADMIN_USERNAMES is empty - nobody can become admin. See README.');
  }
  server.listen(config.port, () => console.log(`PostLogic is running on port ${config.port}`));
}

function shutdown() {
  console.log('Shutting down...');
  server.close(() => db.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));

start().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
