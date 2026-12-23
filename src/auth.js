'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const config = require('./config');
const badges = require('./badges');
const db = require('./db');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'pl_session';
const MAX_AGE = 30 * 24 * 60 * 60; // 30 days, in seconds

// ---------- passwords (scrypt, built into Node) ----------

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [alg, saltHex, keyHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(keyHex, 'hex');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

// A throwaway hash so that "unknown user" and "wrong password" take the same time.
let dummyHash = null;
async function burnTime(password) {
  if (!dummyHash) dummyHash = await hashPassword('not-a-real-password');
  await verifyPassword(password, dummyHash);
}

// ---------- session cookie ----------

function sign(data) {
  return crypto.createHmac('sha256', config.sessionSecret).update(data).digest('base64url');
}

// Changing your password changes this stamp, which logs out every older session.
function stamp(passwordHash) {
  return crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 10);
}

function makeToken(user) {
  const payload = Buffer.from(JSON.stringify({ u: user.id, e: Date.now() + MAX_AGE * 1000, s: stamp(user.password_hash) })).toString('base64url');
  return payload + '.' + sign(payload);
}

function sessionCookie(user) {
  const parts = [`${COOKIE}=${makeToken(user)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE}`];
  if (config.isProd) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie() {
  const parts = [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (config.isProd) parts.push('Secure');
  return parts.join('; ');
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Returns the logged-in user, or null. Banned users count as logged out.
async function loadUser(req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot < 1) return null;
  const payload = raw.slice(0, dot);
  const given = Buffer.from(raw.slice(dot + 1));
  const wanted = Buffer.from(sign(payload));
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
  if (!data || typeof data.u !== 'number' || data.e < Date.now()) return null;
  const { rows } = await db.query(
    `select id, username, role, ${badges.allBadgesSql('users')} as badges, discord_id, discord_name, banned, ban_reason, avatar_url, created_at, password_hash from users where id = $1`,
    [data.u]
  );
  const u = rows[0];
  if (!u || stamp(u.password_hash) !== data.s) return null;
  if (u.banned) {
    req.bannedReason = u.ban_reason || '';
    return null;
  }
  return { id: u.id, username: u.username, role: u.role, badges: u.badges || [], discord_id: u.discord_id, discord_name: u.discord_name, avatar_url: u.avatar_url, created_at: u.created_at };
}

const isEnvAdmin = (username) => config.adminUsernames.includes(String(username).toLowerCase());

module.exports = { hashPassword, verifyPassword, burnTime, sessionCookie, clearCookie, loadUser, isEnvAdmin };
