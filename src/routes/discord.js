'use strict';
const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const { HttpError } = require('../http');
const { needUser } = require('../util');

// "Link Discord": Discord itself tells us which Discord account the person is (OAuth2, scope "identify"),
// so nobody can claim someone else's account. A linked account gets the Verified badge, skips the
// new-account picture wait and (if a bot is set up) the Verified role on the Discord server.
const API = (!config.isProd && process.env.DISCORD_API_BASE) || 'https://discord.com/api';
const enabled = () => !!(config.discordClientId && config.discordClientSecret && config.publicUrl);
const roleEnabled = () => !!(config.discordBotToken && config.discordGuildId && config.discordVerifiedRoleId);
const redirectUri = () => config.publicUrl + '/api/discord/callback';

const sign = (data) => crypto.createHmac('sha256', String(config.sessionSecret)).update('discord-link:' + data).digest('hex');
function makeState(userId) {
  const data = `${userId}.${Date.now() + 10 * 60 * 1000}.${crypto.randomBytes(8).toString('hex')}`;
  return `${data}.${sign(data)}`;
}
function stateOk(state, userId) {
  const parts = String(state || '').split('.');
  if (parts.length !== 4) return false;
  const data = parts.slice(0, 3).join('.');
  const a = Buffer.from(sign(data));
  const b = Buffer.from(parts[3]);
  return a.length === b.length && crypto.timingSafeEqual(a, b) && Number(parts[0]) === userId && Number(parts[1]) > Date.now();
}

// 'ok' | 'not_in_server' | 'error'
async function roleCall(method, discordId) {
  if (!roleEnabled()) return 'error';
  try {
    const r = await fetch(`${API}/v10/guilds/${config.discordGuildId}/members/${discordId}/roles/${config.discordVerifiedRoleId}`, {
      method,
      headers: { Authorization: 'Bot ' + config.discordBotToken, 'X-Audit-Log-Reason': 'PostLogic verification' },
      signal: AbortSignal.timeout(6000),
    });
    if (r.status === 204 || r.status === 200) return 'ok';
    if (r.status === 404) return 'not_in_server';
    console.warn('Discord role call answered', r.status);
    return 'error';
  } catch (e) {
    console.warn('Discord role call failed:', e.message);
    return 'error';
  }
}

module.exports = function routes(router) {
  router.get('/api/discord/start', async (ctx) => {
    const me = needUser(ctx);
    if (!enabled()) throw new HttpError(404, 'Linking Discord is not set up on this site.');
    const q = new URLSearchParams({ client_id: config.discordClientId, response_type: 'code', redirect_uri: redirectUri(), scope: 'identify', state: makeState(me.id) });
    return { url: 'https://discord.com/oauth2/authorize?' + q.toString() };
  });

  // Discord sends the browser back here. The answer is a redirect to Settings with a short result word.
  router.get('/api/discord/callback', async (ctx) => {
    const back = (word) => ({ __redirect: '/#/settings?discord=' + word });
    if (!enabled()) return back('off');
    if (ctx.query.error) return back('cancelled');
    if (!ctx.user) return back('login');
    if (!stateOk(ctx.query.state, ctx.user.id)) return back('state');
    try {
      const tok = await fetch(API + '/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: config.discordClientId, client_secret: config.discordClientSecret, grant_type: 'authorization_code', code: String(ctx.query.code || ''), redirect_uri: redirectUri() }),
        signal: AbortSignal.timeout(8000),
      });
      if (!tok.ok) return back('failed');
      const { access_token: access } = await tok.json();
      const me = await fetch(API + '/users/@me', { headers: { Authorization: 'Bearer ' + access }, signal: AbortSignal.timeout(8000) });
      if (!me.ok) return back('failed');
      const d = await me.json();
      if (!d.id) return back('failed');
      const taken = await db.query('select 1 from users where discord_id = $1 and id <> $2', [String(d.id), ctx.user.id]);
      if (taken.rows.length) return back('taken');
      const name = String(d.global_name || d.username || 'Discord user').slice(0, 40);
      await db.query('update users set discord_id = $1, discord_name = $2, discord_linked_at = now() where id = $3', [String(d.id), name, ctx.user.id]);
      await db.query("insert into user_badges (user_id, badge, source) values ($1, 'verified', 'discord') on conflict do nothing", [ctx.user.id]);
      if (roleEnabled()) return back((await roleCall('PUT', String(d.id))) === 'ok' ? 'linked' : 'linked_norole');
      return back('linked');
    } catch (e) {
      console.warn('Discord link failed:', e.message);
      return back('failed');
    }
  });

  // Try to give the server role again (for example after joining the server).
  router.post('/api/discord/role', async (ctx) => {
    const me = needUser(ctx);
    if (!me.discord_id) throw new HttpError(400, 'Link your Discord account first.');
    if (!roleEnabled()) throw new HttpError(404, 'The Discord role is not set up on this site.');
    const r = await roleCall('PUT', me.discord_id);
    if (r === 'not_in_server') throw new HttpError(404, 'You are not in the PostLogic Discord server yet. Join it, then try again.');
    if (r !== 'ok') throw new HttpError(502, 'Discord did not answer. Try again in a minute.');
    return { ok: true };
  });

  router.post('/api/discord/unlink', async (ctx) => {
    const me = needUser(ctx);
    if (!me.discord_id) return { ok: true };
    await db.query('update users set discord_id = null, discord_name = null, discord_linked_at = null where id = $1', [me.id]);
    await db.query("delete from user_badges where user_id = $1 and badge = 'verified' and source = 'discord'", [me.id]);
    if (roleEnabled()) await roleCall('DELETE', me.discord_id);
    return { ok: true };
  });
};
