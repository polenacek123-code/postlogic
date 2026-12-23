'use strict';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- request body ----------

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (declared > limit) return reject(new HttpError(413, 'That request is too large.'));
    let size = 0;
    const chunks = [];
    let tooBig = false;
    req.on('data', (c) => {
      if (tooBig) return;
      size += c.length;
      if (size > limit) {
        tooBig = true;
        chunks.length = 0;
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => (tooBig ? reject(new HttpError(413, 'That request is too large.')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

async function readJson(req, limit) {
  const raw = await readBody(req, limit);
  if (raw.length === 0) return {};
  try {
    const v = JSON.parse(raw.toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (_) {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

// Cross-site request protection for state-changing requests:
//  - the body must be JSON (browsers can't send that cross-site without a CORS preflight)
//  - if the browser sent an Origin header it must be this site
function checkCsrf(req) {
  const type = String(req.headers['content-type'] || '').toLowerCase();
  if (!type.startsWith('application/json')) throw new HttpError(415, 'Expected a JSON request.');
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch (_) { /* invalid */ }
    if (host !== req.headers.host) throw new HttpError(403, 'Cross-site request blocked.');
  }
}

// ---------- responses ----------

function send(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

// ---------- router ----------

class Router {
  constructor() {
    this.routes = [];
  }

  add(method, path, handler, opts = {}) {
    const keys = [];
    const source = path.replace(/:([a-z_]+)/gi, (_, k) => {
      keys.push(k);
      return '([^/]+)';
    });
    this.routes.push({ method, re: new RegExp('^' + source + '/?$'), keys, handler, limit: opts.limit || 20 * 1024 });
  }

  get(p, h, o) { this.add('GET', p, h, o); }
  post(p, h, o) { this.add('POST', p, h, o); }
  patch(p, h, o) { this.add('PATCH', p, h, o); }
  delete(p, h, o) { this.add('DELETE', p, h, o); }

  match(method, pathname) {
    const m = method === 'HEAD' ? 'GET' : method;
    for (const r of this.routes) {
      if (r.method !== m) continue;
      const hit = r.re.exec(pathname);
      if (!hit) continue;
      const params = {};
      try {
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(hit[i + 1]); });
      } catch (_) {
        throw new HttpError(400, 'Bad URL.');
      }
      return { handler: r.handler, params, limit: r.limit };
    }
    return null;
  }
}

// ---------- rate limiting (in memory, per server instance) ----------

const hits = new Map();

function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let entry = hits.get(key);
  if (!entry) {
    entry = { times: [], windowMs };
    hits.set(key, entry);
  }
  entry.windowMs = windowMs;
  while (entry.times.length && entry.times[0] <= now - windowMs) entry.times.shift();
  if (entry.times.length >= max) {
    const wait = Math.max(1, Math.ceil((entry.times[0] + windowMs - now) / 1000));
    const text = wait > 90 ? `${Math.ceil(wait / 60)} minutes` : `${wait} seconds`;
    throw new HttpError(429, `Slow down - try again in ${text}.`);
  }
  entry.times.push(now);
}

setInterval(() => {
  const now = Date.now();
  for (const [k, e] of hits) {
    if (!e.times.length || e.times[e.times.length - 1] <= now - e.windowMs) hits.delete(k);
  }
}, 5 * 60 * 1000).unref();

// Best effort: behind Render's proxy the client IP is the first X-Forwarded-For entry.
function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

module.exports = { HttpError, Router, readJson, checkCsrf, send, rateLimit, clientIp };
