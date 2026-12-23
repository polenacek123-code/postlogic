'use strict';
const db = require('../db');
const moderation = require('../moderation');
const storage = require('../storage');
const auth = require('../auth');
const badges = require('../badges');
const { HttpError } = require('../http');
const { cleanText, needStaff, needAdmin, toInt } = require('../util');

// Deletes a user's posts and comments (used by "ban and delete everything").
async function purgeUser(userId) {
  const imgs = await db.query('select image_url from posts where user_id = $1 and image_url is not null', [userId]);
  await db.query('delete from posts where user_id = $1', [userId]);
  await db.query('delete from comments where user_id = $1', [userId]);
  storage.deleteImages(imgs.rows.map((r) => r.image_url));
}

async function findTarget(username) {
  const { rows } = await db.query('select id, username, role, banned from users where lower(username) = lower($1)', [String(username || '')]);
  if (!rows.length) throw new HttpError(404, 'No user with that name.');
  return rows[0];
}

// Mods can act on normal users. Admins can act on normal users and mods. Nobody can act on admins.
function assertCanAct(actor, target) {
  if (target.id === actor.id) throw new HttpError(400, "You can't do that to yourself.");
  if (target.role === 'admin' || auth.isEnvAdmin(target.username)) throw new HttpError(403, "Admins can't be changed from here.");
  if (target.role === 'mod' && actor.role !== 'admin') throw new HttpError(403, 'Only admins can act on moderators.');
}

module.exports = function routes(router) {
  // ---- reports ----
  router.get('/api/mod/reports', async (ctx) => {
    needStaff(ctx);
    const { rows } = await db.query(`
      select r.id, r.reason, r.created_at, ru.username as reporter,
        p.id as post_id, p.body as post_body, p.image_url as post_image, pu.username as post_author,
        c.id as comment_id, c.body as comment_body, c.post_id as comment_post_id, cu.username as comment_author
      from reports r
      join users ru on ru.id = r.reporter_id
      left join posts p on p.id = r.post_id
      left join users pu on pu.id = p.user_id
      left join comments c on c.id = r.comment_id
      left join users cu on cu.id = c.user_id
      where r.status = 'open'
      order by r.id asc limit 100`);
    return { reports: rows };
  });

  // action: "dismiss" (content is fine) or "delete" (remove the post/comment)
  router.post('/api/mod/reports/:id/resolve', async (ctx) => {
    const me = needStaff(ctx);
    const id = toInt(ctx.params.id, 0);
    const action = ctx.body.action;
    if (action !== 'dismiss' && action !== 'delete') throw new HttpError(400, 'Unknown action.');
    const { rows } = await db.query('select * from reports where id = $1 and status = $2', [id, 'open']);
    if (!rows.length) throw new HttpError(404, 'That report was already handled.');
    const r = rows[0];
    if (action === 'delete') {
      if (r.post_id) {
        const p = await db.query('select p.image_url, p.body, u.username from posts p join users u on u.id = p.user_id where p.id = $1', [r.post_id]);
        await db.query('delete from posts where id = $1', [r.post_id]);
        if (p.rows[0]) {
          storage.deleteImages([p.rows[0].image_url]);
          await moderation.log(me.username, 'delete post (report)', `#${r.post_id} by ${p.rows[0].username}`, p.rows[0].body.slice(0, 120));
        }
      } else if (r.comment_id) {
        const c = await db.query('select c.body, u.username from comments c join users u on u.id = c.user_id where c.id = $1', [r.comment_id]);
        await db.query('delete from comments where id = $1', [r.comment_id]);
        if (c.rows[0]) await moderation.log(me.username, 'delete comment (report)', `by ${c.rows[0].username}`, c.rows[0].body.slice(0, 120));
      }
      // The reports about the deleted content disappear with it.
    } else {
      await db.query(
        `update reports set status = 'dismissed', handled_by = $1
         where status = 'open' and post_id is not distinct from $2 and comment_id is not distinct from $3`,
        [me.id, r.post_id, r.comment_id]
      );
      await moderation.log(me.username, 'dismiss report', `#${id}`);
    }
    return { ok: true };
  });

  // ---- users ----
  router.get('/api/mod/users', async (ctx) => {
    const me = needStaff(ctx);
    const q = String(ctx.query.q || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
    const params = [];
    let where = '';
    if (q) {
      params.push(q);
      where = 'where strpos(lower(u.username), $1) > 0';
    }
    const { rows } = await db.query(
      `select u.username, u.role, ${badges.allBadgesSql('u')} as badges, u.discord_name, u.banned, u.ban_reason, u.created_at,
         (select count(*) from posts p where p.user_id = u.id)::int as posts
       from users u ${where} order by (u.role = 'admin') desc, (u.role = 'mod') desc, u.id desc limit 40`,
      params
    );
    const catalog = Object.keys(badges.CATALOG).map((id) => ({ ...badges.info(id), canGive: badges.canGive(id, me.role) }));
    return { users: rows.map((u) => ({ ...u, locked: auth.isEnvAdmin(u.username) })), catalog };
  });

  router.post('/api/mod/ban', async (ctx) => {
    const me = needStaff(ctx);
    const target = await findTarget(ctx.body.username);
    assertCanAct(me, target);
    const reason = cleanText(ctx.body.reason, 200, { min: 3, label: 'The ban reason', multiline: false });
    await db.query('update users set banned = true, ban_reason = $1 where id = $2', [reason, target.id]);
    if (ctx.body.purge) await purgeUser(target.id);
    await moderation.log(me.username, ctx.body.purge ? 'ban + delete content' : 'ban', target.username, reason);
    return { ok: true };
  });

  router.post('/api/mod/unban', async (ctx) => {
    const me = needStaff(ctx);
    const target = await findTarget(ctx.body.username);
    assertCanAct(me, target);
    await db.query("update users set banned = false, ban_reason = '' where id = $1", [target.id]);
    await moderation.log(me.username, 'unban', target.username);
    return { ok: true };
  });

  router.get('/api/mod/log', async (ctx) => {
    needStaff(ctx);
    const { rows } = await db.query('select id, actor, action, target, note, created_at from mod_log order by id desc limit 100');
    return { log: rows };
  });

  // ---- admin only ----
  // Permanent ban: wipes a BANNED account and everything it made (posts, comments, likes, follows, pictures).
  // It cannot be undone, so the account has to be banned first and the admin has to type the name again.
  router.post('/api/admin/erase', async (ctx) => {
    const me = needAdmin(ctx);
    const target = await findTarget(ctx.body.username);
    assertCanAct(me, target);
    if (!target.banned) throw new HttpError(400, 'Ban the account first. Only banned accounts can be erased.');
    if (String(ctx.body.confirm || '').trim().toLowerCase() !== target.username.toLowerCase()) throw new HttpError(400, 'Type the exact username to confirm.');
    const info = await db.query('select ban_reason, avatar_url from users where id = $1', [target.id]);
    const imgs = await db.query('select image_url from posts where user_id = $1 and image_url is not null', [target.id]);
    await db.query('delete from users where id = $1', [target.id]);
    storage.deleteImages([info.rows[0].avatar_url, ...imgs.rows.map((r) => r.image_url)]);
    if (ctx.body.reserve === true) await db.query('insert into erased_names (name) values ($1) on conflict do nothing', [target.username.toLowerCase()]);
    await moderation.log(me.username, ctx.body.reserve === true ? 'permanently erased account (name reserved)' : 'permanently erased account', target.username, 'ban reason: ' + (info.rows[0].ban_reason || ''));
    return { ok: true };
  });

  router.post('/api/admin/role', async (ctx) => {
    const me = needAdmin(ctx);
    const role = ctx.body.role;
    if (!['user', 'mod', 'admin'].includes(role)) throw new HttpError(400, 'Unknown role.');
    const target = await findTarget(ctx.body.username);
    if (target.id === me.id) throw new HttpError(400, "You can't change your own role.");
    if (auth.isEnvAdmin(target.username)) throw new HttpError(403, 'That account is an owner admin (set in ADMIN_USERNAMES) and cannot be changed here.');
    await db.query('update users set role = $1 where id = $2', [role, target.id]);
    await moderation.log(me.username, `set role: ${role}`, target.username);
    return { ok: true };
  });

  // Give or take away a badge by hand. Cosmetic badges: moderators and admins. Badges that unlock something: admins only.
  router.post('/api/mod/badge', async (ctx) => {
    const me = needStaff(ctx);
    const badge = String(ctx.body.badge || '');
    if (!badges.CATALOG[badge]) throw new HttpError(400, 'Unknown badge.');
    if (badges.CATALOG[badge].kind === 'auto') throw new HttpError(400, 'That badge is earned automatically.');
    if (!badges.canGive(badge, me.role)) throw new HttpError(403, 'Only admins can give this badge.');
    const target = await findTarget(ctx.body.username);
    if (target.id === me.id && me.role !== 'admin') throw new HttpError(403, "You can't give yourself badges.");
    if (ctx.body.give === false) {
      await db.query('delete from user_badges where user_id = $1 and badge = $2', [target.id, badge]);
      await moderation.log(me.username, `remove badge: ${badge}`, target.username);
    } else {
      await db.query("insert into user_badges (user_id, badge, source, granted_by) values ($1, $2, 'staff', $3) on conflict (user_id, badge) do update set source = 'staff', granted_by = $3", [target.id, badge, me.username]);
      await moderation.log(me.username, `give badge: ${badge}`, target.username);
    }
    return { ok: true };
  });

  router.get('/api/admin/words', async (ctx) => {
    needAdmin(ctx);
    const { rows } = await db.query('select word from banned_words order by word');
    return { words: rows.map((r) => r.word) };
  });

  router.post('/api/admin/words', async (ctx) => {
    const me = needAdmin(ctx);
    const word = cleanText(ctx.body.word, 40, { min: 2, label: 'The word', multiline: false }).toLowerCase();
    await db.query('insert into banned_words (word) values ($1) on conflict do nothing', [word]);
    moderation.invalidate();
    await moderation.log(me.username, 'block word', word);
    return { ok: true };
  });

  // Words that testers tried and the filter did not catch. Admins add them to the filter or dismiss them.
  router.get('/api/admin/suggestions', async (ctx) => {
    needAdmin(ctx);
    const { rows } = await db.query("select id, word, reports, last_by, last_at from filter_suggestions where status = 'open' order by reports desc, last_at desc limit 200");
    return { suggestions: rows };
  });

  router.post('/api/admin/suggestions/:id/add', async (ctx) => {
    const me = needAdmin(ctx);
    const { rows } = await db.query('delete from filter_suggestions where id = $1 returning word', [toInt(ctx.params.id, 0)]);
    if (!rows.length) throw new HttpError(404, 'That suggestion is already gone.');
    await db.query('insert into banned_words (word) values ($1) on conflict do nothing', [rows[0].word]);
    moderation.invalidate();
    await moderation.log(me.username, 'block word', rows[0].word, 'suggested by a tester');
    return { ok: true, word: rows[0].word };
  });

  // Dismissed words are kept (hidden), so a tester typing the same word again does not bring it back.
  router.post('/api/admin/suggestions/:id/dismiss', async (ctx) => {
    needAdmin(ctx);
    const r = await db.query("update filter_suggestions set status = 'dismissed' where id = $1 returning id", [toInt(ctx.params.id, 0)]);
    if (!r.rows.length) throw new HttpError(404, 'That suggestion is already gone.');
    return { ok: true };
  });

  router.delete('/api/admin/words/:word', async (ctx) => {
    const me = needAdmin(ctx);
    await db.query('delete from banned_words where word = $1', [ctx.params.word.toLowerCase()]);
    moderation.invalidate();
    await moderation.log(me.username, 'unblock word', ctx.params.word.toLowerCase());
    return { ok: true };
  });
};
