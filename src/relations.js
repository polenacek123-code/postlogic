'use strict';
const config = require('./config');
const db = require('./db');
const { isStaff } = require('./util');

// Mute / block lookups shared by several routes.

// What `recipientId` did to `actorId`: 'mute', 'block' or null.
async function hiddenBy(recipientId, actorId) {
  const { rows } = await db.query('select kind from user_blocks where user_id = $1 and target_id = $2', [recipientId, actorId]);
  return rows.length ? rows[0].kind : null;
}

// SQL piece: true when `viewerParam` has muted or blocked the author column.
const hiddenAuthorSql = (viewerParam, authorColumn) =>
  `${authorColumn} in (select target_id from user_blocks where user_id = ${viewerParam})`;

// New accounts cannot add pictures for a while (staff excluded). Returns a Date or null.
function picturesLockedUntil(user) {
  const hours = config.newAccountPictureHours;
  if (!hours || !user || isStaff(user) || !user.created_at) return null;
  if (user.discord_id) return null; // a linked Discord account counts as trusted
  const until = new Date(new Date(user.created_at).getTime() + hours * 3600 * 1000);
  return until.getTime() > Date.now() ? until : null;
}

module.exports = { hiddenBy, hiddenAuthorSql, picturesLockedUntil };
