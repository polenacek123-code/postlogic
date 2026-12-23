'use strict';
const { HttpError } = require('./http');

// Colours people can use in posts, e.g. [green]hello[/green]
const COLORS = ['green', 'red', 'blue', 'yellow', 'orange', 'purple', 'pink', 'cyan', 'white'];
const MARKUP_RE = new RegExp('\\[/?(' + COLORS.join('|') + ')\\]', 'gi');

// control characters, zero-width characters (except the emoji joiner) and text-direction overrides
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

function cleanText(value, max, opts = {}) {
  const { min = 0, label = 'Text', multiline = true } = opts;
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be text.`);
  let s = value.replace(/\r\n?/g, '\n').replace(HIDDEN, '');
  if (!multiline) s = s.replace(/\n+/g, ' ');
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const len = Array.from(s).length;
  if (len < min) throw new HttpError(400, min === 1 ? `${label} can't be empty.` : `${label} must be at least ${min} characters.`);
  if (len > max) throw new HttpError(400, `${label} is too long (max ${max} characters).`);
  return s;
}

function stripMarkup(text) {
  return text.replace(MARKUP_RE, '');
}

function extractMentions(text) {
  const found = new Set();
  const re = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{3,20})/g;
  let m;
  while ((m = re.exec(text)) !== null) found.add(m[2].toLowerCase());
  return [...found].slice(0, 5);
}

const isStaff = (u) => !!u && (u.role === 'mod' || u.role === 'admin');

function needUser(ctx) {
  if (!ctx.user) throw new HttpError(401, 'Please log in first.');
  return ctx.user;
}
function needStaff(ctx) {
  const u = needUser(ctx);
  if (!isStaff(u)) throw new HttpError(403, 'Moderators only.');
  return u;
}
function needAdmin(ctx) {
  const u = needUser(ctx);
  if (u.role !== 'admin') throw new HttpError(403, 'Admins only.');
  return u;
}

function toInt(v, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

// Turns what someone typed into a safe "contains" pattern for ILIKE (the % and _ they type are just letters).
function likePattern(term) {
  return '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
}

function slugify(name) {
  return name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '');
}

module.exports = { COLORS, cleanText, stripMarkup, extractMentions, isStaff, needUser, needStaff, needAdmin, toInt, slugify, likePattern };
