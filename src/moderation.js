'use strict';
const db = require('./db');
const { HttpError } = require('./http');
const { stripMarkup } = require('./util');
const discord = require('./discord');

// A small blocked-word list that admins manage from the Moderation page.
// It matches whole words (and whole phrases) only, so it is basic by design:
// it will not catch every spelling trick. Reports + moderators do the rest.

let cache = { words: [], at: 0 };

async function words() {
  if (Date.now() - cache.at > 30000) {
    const { rows } = await db.query('select word from banned_words order by word');
    cache = { words: rows.map((r) => r.word), at: Date.now() };
  }
  return cache.words;
}

function invalidate() {
  cache.at = 0;
}

function tokens(s) {
  return s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// The first blocked word or phrase found in the text, or null.
async function findBlocked(text) {
  const list = await words();
  if (!list.length || !text) return null;
  const haystack = ' ' + tokens(stripMarkup(text)).join(' ') + ' ';
  for (const w of list) {
    const needle = tokens(w).join(' ');
    if (needle && haystack.includes(' ' + needle + ' ')) return w;
  }
  return null;
}

async function assertClean(text, label = 'Your text') {
  if (await findBlocked(text)) throw new HttpError(400, `${label} contains a word that isn't allowed on PostLogic.`);
}

async function log(actor, action, target = '', note = '') {
  try {
    await db.query('insert into mod_log (actor, action, target, note) values ($1, $2, $3, $4)', [actor, action, target, String(note).slice(0, 300)]);
    discord.staffLog(actor, action, target, note);
  } catch (e) {
    console.error('[modlog] failed:', e.message);
  }
}

module.exports = { assertClean, findBlocked, tokens, invalidate, log };
