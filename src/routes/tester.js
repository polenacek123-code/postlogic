'use strict';
const db = require('../db');
const moderation = require('../moderation');
const discord = require('../discord');
const badges = require('../badges');
const { HttpError, rateLimit } = require('../http');
const { cleanText, needUser } = require('../util');

// Tools for accounts with the Test badge (only admins can give it):
//  - try a word on the word filter. A word the filter catches is just thrown away; a word it misses is sent
//    to the admins as a suggestion ("you should add this too").
//  - send a test pop-up to yourself, to see how text, colours, @mentions and links look. It is never saved
//    and nobody else ever sees it.
async function needTester(ctx) {
  const me = needUser(ctx);
  if (!(await badges.has(me.id, 'tester'))) throw new HttpError(403, 'This is only for accounts with the Test badge.');
  return me;
}

module.exports = function routes(router) {
  router.post('/api/me/filter-test', async (ctx) => {
    const me = await needTester(ctx);
    rateLimit('ftest:' + me.id, 60, 10 * 60 * 1000);
    // the typed text itself is never run through the filter's refusal: the point is to see what it does
    const typed = cleanText(ctx.body.word, 40, { min: 1, label: 'The word', multiline: false });
    const word = moderation.tokens(typed).join(' ');
    if (word.length < 2) throw new HttpError(400, 'Type a word or phrase with at least 2 letters or numbers.');
    if (await moderation.findBlocked(typed)) return { blocked: true };

    const { rows } = await db.query(
      `insert into filter_suggestions (word, first_by, last_by) values ($1, $2, $2)
       on conflict (word) do update set reports = filter_suggestions.reports + 1, last_by = $2, last_at = now()
       returning (xmax = 0) as is_new, status`,
      [word, me.username]
    );
    if (rows[0].is_new) discord.staffSuggestion(me.username, word);
    return { blocked: false, reported: true };
  });

  router.post('/api/me/test-popup', async (ctx) => {
    const me = await needTester(ctx);
    rateLimit('tpopup:' + me.id, 30, 10 * 60 * 1000);
    const body = cleanText(ctx.body.body, 1000, { min: 1, label: 'The pop-up text' });
    return { popup: { id: 0, body, created_at: new Date().toISOString(), from: { username: me.username, role: me.role }, test: true } };
  });
};
