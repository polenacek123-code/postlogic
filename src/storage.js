'use strict';
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const { HttpError } = require('./http');

// Pictures go to Supabase Storage when SUPABASE_URL + SUPABASE_SERVICE_KEY are set.
// Otherwise they are stored in the database and served from /img/<id> (fine for local testing,
// but it eats into your database size limit).

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

function authHeaders() {
  // Legacy keys are JWTs and go in both headers. Newer "sb_secret_..." keys only go in "apikey".
  const h = { apikey: config.supabaseKey };
  if (config.supabaseKey.startsWith('eyJ')) h.Authorization = 'Bearer ' + config.supabaseKey;
  return h;
}

const publicBase = () => `${config.supabaseUrl}/storage/v1/object/public/${config.bucket}/`;

// Only allow picture URLs that this server created, so nobody can hotlink random sites.
function isOurImageUrl(url) {
  if (typeof url !== 'string') return false;
  if (/^\/img\/[a-f0-9]{32}$/.test(url)) return true;
  if (config.usesSupabaseStorage() && url.startsWith(publicBase())) {
    return /^[a-f0-9]{32}\.(jpg|png|webp)$/.test(url.slice(publicBase().length));
  }
  return false;
}

async function saveImage(buf) {
  const mime = sniff(buf);
  if (!mime) throw new HttpError(400, 'Only JPEG, PNG or WebP pictures are supported.');
  const id = crypto.randomBytes(16).toString('hex');
  if (config.usesSupabaseStorage()) {
    const name = `${id}.${EXT[mime]}`;
    let r;
    try {
      r = await fetch(`${config.supabaseUrl}/storage/v1/object/${config.bucket}/${name}`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': mime, 'Cache-Control': 'max-age=31536000', 'x-upsert': 'false' },
        body: buf,
      });
    } catch (e) {
      console.error('[storage] upload request failed:', e.message);
      throw new HttpError(502, 'The picture could not be saved. Try again in a moment.');
    }
    if (!r.ok) {
      console.error('[storage] upload failed:', r.status, (await r.text()).slice(0, 300));
      throw new HttpError(502, 'The picture could not be saved. Try again in a moment.');
    }
    return publicBase() + name;
  }
  await db.query('insert into images (id, mime, data) values ($1, $2, $3)', [id, mime, buf]);
  return '/img/' + id;
}

// Called at startup: makes the public bucket if it does not exist yet.
async function ensureBucket() {
  if (!config.usesSupabaseStorage()) return;
  try {
    const r = await fetch(`${config.supabaseUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: config.bucket, name: config.bucket, public: true }),
    });
    if (r.ok) console.log(`[storage] created public bucket "${config.bucket}"`);
    else if (r.status !== 409 && r.status !== 400) {
      console.warn('[storage] could not check bucket:', r.status, (await r.text()).slice(0, 200));
    }
  } catch (e) {
    console.warn('[storage] could not reach Supabase Storage:', e.message);
  }
}

// Remove pictures that no post or avatar uses any more. Never throws.
async function deleteImages(urls) {
  for (const url of new Set((urls || []).filter(Boolean))) {
    try {
      const used = await db.query(
        'select 1 from posts where image_url = $1 union all select 1 from users where avatar_url = $1 limit 1',
        [url]
      );
      if (used.rows.length) continue;
      if (url.startsWith('/img/')) {
        await db.query('delete from images where id = $1', [url.slice(5)]);
      } else if (config.usesSupabaseStorage() && url.startsWith(publicBase())) {
        await fetch(`${config.supabaseUrl}/storage/v1/object/${config.bucket}/${url.slice(publicBase().length)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
      }
    } catch (e) {
      console.warn('[storage] cleanup failed:', e.message);
    }
  }
}

// Uploaded-but-never-used pictures in the database are removed after a few hours.
async function cleanupOrphans() {
  try {
    await db.query(`delete from images where created_at < now() - interval '3 hours'
      and not exists (select 1 from posts where image_url = '/img/' || images.id)
      and not exists (select 1 from users where avatar_url = '/img/' || images.id)`);
  } catch (e) {
    console.warn('[storage] orphan cleanup failed:', e.message);
  }
}

module.exports = { saveImage, isOurImageUrl, deleteImages, ensureBucket, cleanupOrphans };
