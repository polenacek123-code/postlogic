'use strict';
const config = require('../config');
const db = require('../db');
const auth = require('../auth');
const moderation = require('../moderation');
const { HttpError, rateLimit } = require('../http');
const { needUser, isStaff } = require('../util');
const { pendingPopups } = require('./popups');
const discord = require('../discord');
const storage = require('../storage');
const relations = require('../relations');
const badges = require('../badges');

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const RESERVED = ['admin', 'administrator', 'moderator', 'mod', 'postlogic', 'system', 'support', 'staff', 'root', 'null', 'undefined', 'everyone', 'official'];

const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, badges: badges.nameOnly(u.badges), avatar_url: u.avatar_url || null });

module.exports = function routes(router) {
  router.post('/api/register', async (ctx) => {
    if (!config.registrationOpen) throw new HttpError(403, 'Registration is closed right now.');
    rateLimit('register:' + ctx.ip, 15, 60 * 60 * 1000);
    const username = String(ctx.body.username || '').trim();
    const password = String(ctx.body.password || '');
    if (!USERNAME_RE.test(username)) {
      throw new HttpError(400, 'Usernames are 3-20 characters: letters, numbers and underscores.');
    }
    if (password.length < 8) throw new HttpError(400, 'Your password needs at least 8 characters.');
    if (password.length > 100) throw new HttpError(400, 'That password is too long (max 100 characters).');
    const isAdmin = auth.isEnvAdmin(username);
    if (!isAdmin) {
      if (RESERVED.includes(username.toLowerCase())) throw new HttpError(400, 'That username is reserved.');
      if ((await db.query('select 1 from erased_names where name = $1', [username.toLowerCase()])).rows.length) throw new HttpError(400, 'That username is reserved.');
      await moderation.assertClean(username, 'That username');
    }
    const hash = await auth.hashPassword(password);
    let row;
    try {
      const r = await db.query(
        'insert into users (username, password_hash, role) values ($1, $2, $3) returning id, username, role, avatar_url, password_hash',
        [username, hash, isAdmin ? 'admin' : 'user']
      );
      row = r.rows[0];
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'That username is taken.');
      throw e;
    }
    discord.announceJoin(row.username);
    ctx.cookies.push(auth.sessionCookie(row));
    return { user: publicUser(row) };
  });

  router.post('/api/login', async (ctx) => {
    const username = String(ctx.body.username || '').trim().slice(0, 50);
    const password = String(ctx.body.password || '').slice(0, 200);
    rateLimit('login:ip:' + ctx.ip, 20, 15 * 60 * 1000);
    rateLimit('login:user:' + username.toLowerCase(), 10, 15 * 60 * 1000);
    const { rows } = await db.query('select * from users where lower(username) = lower($1)', [username]);
    const u = rows[0];
    if (!u) {
      await auth.burnTime(password);
      throw new HttpError(401, 'Wrong username or password.');
    }
    if (!(await auth.verifyPassword(password, u.password_hash))) throw new HttpError(401, 'Wrong username or password.');
    if (u.banned) {
      throw new HttpError(403, 'This account is banned.' + (u.ban_reason ? ' Reason: ' + u.ban_reason : ''));
    }
    if (u.role !== 'admin' && auth.isEnvAdmin(u.username)) {
      await db.query("update users set role = 'admin' where id = $1", [u.id]);
      u.role = 'admin';
    }
    ctx.cookies.push(auth.sessionCookie(u));
    return { user: publicUser(u) };
  });

  router.post('/api/logout', async (ctx) => {
    ctx.cookies.push(auth.clearCookie());
    return { ok: true };
  });

  // The app calls this on load (and once a minute) to learn who is logged in.
  router.get('/api/me', async (ctx) => {
    if (!ctx.user) {
      const out = { user: null, canCreateGroups: false, unread: 0, imagesEnabled: config.imagesEnabled };
      if (ctx.req.bannedReason !== undefined) {
        // A banned person who was still logged in: log them out and tell them why.
        ctx.cookies.push(auth.clearCookie());
        out.banned = { reason: ctx.req.bannedReason };
      }
      return out;
    }
    const { rows } = await db.query(
      'select count(*)::int as n from notifications where user_id = $1 and not read and actor_id not in (select target_id from user_blocks where user_id = $1)',
      [ctx.user.id]
    );
    const lock = relations.picturesLockedUntil(ctx.user);
    return {
      user: publicUser(ctx.user),
      unread: rows[0].n,
      popups: await pendingPopups(ctx.user.id),
      canCreateGroups: !config.onlyStaffCreateGroups || isStaff(ctx.user),
      imagesEnabled: config.imagesEnabled,
      picturesLockedUntil: lock ? lock.toISOString() : null,
      can: { news: ctx.user.badges.includes('news'), forward: ctx.user.badges.includes('webhook'), test: ctx.user.badges.includes('tester') },
      discord: {
        enabled: !!(config.discordClientId && config.discordClientSecret && config.publicUrl),
        roleEnabled: !!(config.discordBotToken && config.discordGuildId && config.discordVerifiedRoleId),
        linked: !!ctx.user.discord_id,
        name: ctx.user.discord_name || null,
      },
    };
  });

  // Deleting your own account: needs the password. Posts, comments, likes, follows and pictures go with it.
  router.post('/api/me/delete', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('delete-account:' + me.id, 5, 60 * 60 * 1000);
    if (auth.isEnvAdmin(me.username)) {
      throw new HttpError(403, 'This is an owner account (it is listed in ADMIN_USERNAMES). Remove the name from that list first, otherwise anyone could register it and become admin.');
    }
    const { rows } = await db.query('select password_hash, avatar_url from users where id = $1', [me.id]);
    if (!(await auth.verifyPassword(String(ctx.body.password || ''), rows[0].password_hash))) throw new HttpError(403, 'That password is wrong.');
    const imgs = await db.query('select image_url from posts where user_id = $1 and image_url is not null', [me.id]);
    await db.query('delete from users where id = $1', [me.id]);
    storage.deleteImages([rows[0].avatar_url, ...imgs.rows.map((r) => r.image_url)]);
    if (me.role !== 'user') await moderation.log(me.username, 'deleted their own account', me.username, 'role was ' + me.role);
    ctx.cookies.push(auth.clearCookie());
    return { ok: true };
  });

  router.post('/api/me/password', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('pw:' + me.id, 5, 15 * 60 * 1000);
    const current = String(ctx.body.current || '');
    const next = String(ctx.body.next || '');
    if (next.length < 8) throw new HttpError(400, 'Your new password needs at least 8 characters.');
    if (next.length > 100) throw new HttpError(400, 'That password is too long (max 100 characters).');
    const { rows } = await db.query('select * from users where id = $1', [me.id]);
    if (!(await auth.verifyPassword(current, rows[0].password_hash))) throw new HttpError(403, 'Your current password is wrong.');
    const hash = await auth.hashPassword(next);
    const upd = await db.query('update users set password_hash = $1 where id = $2 returning id, username, role, avatar_url, password_hash', [hash, me.id]);
    ctx.cookies.push(auth.sessionCookie(upd.rows[0]));
    return { ok: true };
  });
};
