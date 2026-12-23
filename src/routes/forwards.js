'use strict';
const config = require('../config');
const db = require('../db');
const discord = require('../discord');
const secrets = require('../secrets');
const { HttpError, rateLimit } = require('../http');
const { needUser, toInt } = require('../util');

const MAX_FORWARDS = 3;

function needWebhookBadge(ctx) {
  const me = needUser(ctx);
  if (!me.badges.includes('webhook')) throw new HttpError(403, 'You need the Webhook badge for this.');
  return me;
}

// Shown instead of the real address, which stays secret.
function hintFor(url) {
  const m = /\/webhooks\/(\d+)\/([\w-]+)$/.exec(url);
  return m ? `webhook ${m[1]} ... ${m[2].slice(-4)}` : 'webhook';
}

module.exports = function routes(router) {
  router.get('/api/me/forwards', async (ctx) => {
    const me = needWebhookBadge(ctx);
    const { rows } = await db.query(
      `select f.id, f.hint, f.disabled, f.created_at, g.slug, g.name
       from group_forwards f join groups g on g.id = f.group_id
       where f.user_id = $1 order by f.id`,
      [me.id]
    );
    return { forwards: rows.map((r) => ({ id: r.id, hint: r.hint, disabled: r.disabled, created_at: r.created_at, group: { slug: r.slug, name: r.name } })), max: MAX_FORWARDS };
  });

  router.post('/api/me/forwards', async (ctx) => {
    const me = needWebhookBadge(ctx);
    rateLimit('forward-add:' + me.id, 10, 60 * 60 * 1000);
    const url = String(ctx.body.webhook || '').trim();
    if (!config.isDiscordWebhook(url)) throw new HttpError(400, 'That is not a Discord webhook address. It looks like https://discord.com/api/webhooks/...');
    const g = await db.query('select id, name from groups where slug = $1', [String(ctx.body.group || '').toLowerCase()]);
    if (!g.rows.length) throw new HttpError(404, 'Pick a group.');
    const mine = await db.query('select group_id from group_forwards where user_id = $1', [me.id]);
    if (mine.rows.length >= MAX_FORWARDS) throw new HttpError(400, `You can connect ${MAX_FORWARDS} groups. Remove one first.`);
    if (mine.rows.some((r) => r.group_id === g.rows[0].id)) throw new HttpError(409, 'That group is already connected.');
    // send a test message first, so a wrong address is noticed right away
    const status = await discord.postTo(url, { content: `\u2705 PostLogic is now connected to the group **${g.rows[0].name}**. New posts from that group will appear here.` });
    if (status < 200 || status >= 300) throw new HttpError(400, 'Discord did not accept that webhook. Check the address, and that the webhook was not deleted.');
    const { rows } = await db.query(
      'insert into group_forwards (user_id, group_id, webhook, hint) values ($1, $2, $3, $4) returning id',
      [me.id, g.rows[0].id, secrets.encrypt(url), hintFor(url)]
    );
    return { id: rows[0].id };
  });

  router.post('/api/me/forwards/:id/test', async (ctx) => {
    const me = needWebhookBadge(ctx);
    rateLimit('forward-test:' + me.id, 10, 60 * 60 * 1000);
    const { rows } = await db.query('select f.webhook, g.name from group_forwards f join groups g on g.id = f.group_id where f.id = $1 and f.user_id = $2', [toInt(ctx.params.id, 0), me.id]);
    if (!rows.length) throw new HttpError(404, 'That connection does not exist.');
    const url = secrets.decrypt(rows[0].webhook);
    const status = url ? await discord.postTo(url, { content: `\u{1F514} Test message from PostLogic (group **${rows[0].name}**).` }) : 0;
    if (status < 200 || status >= 300) throw new HttpError(400, 'Discord did not accept the test message. Remove this connection and add the webhook again.');
    await db.query('update group_forwards set disabled = false, failures = 0 where id = $1', [toInt(ctx.params.id, 0)]);
    return { ok: true };
  });

  router.delete('/api/me/forwards/:id', async (ctx) => {
    const me = needUser(ctx);
    await db.query('delete from group_forwards where id = $1 and user_id = $2', [toInt(ctx.params.id, 0), me.id]);
    return { ok: true };
  });
};
