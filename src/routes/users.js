'use strict';
const db = require('../db');
const config = require('../config');
const moderation = require('../moderation');
const storage = require('../storage');
const { HttpError, rateLimit } = require('../http');
const relations = require('../relations');
const badges = require('../badges');
const { cleanText, needUser, isStaff } = require('../util');

module.exports = function routes(router) {
  // Username suggestions for the @ picker.
  router.get('/api/users', async (ctx) => {
    const q = String(ctx.query.q || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
    if (!q) return { users: [] };
    const { rows } = await db.query(
      'select username, avatar_url from users where not banned and starts_with(lower(username), $1) order by username limit 6',
      [q]
    );
    return { users: rows };
  });

  router.get('/api/users/:name', async (ctx) => {
    const { rows } = await db.query(
      `select u.id, u.username, u.role, u.discord_name, u.bio, u.roblox_name, u.avatar_url, u.banned, u.created_at,
         (select count(*) from posts p where p.user_id = u.id)::int as posts,
         (select count(*) from likes l join posts p on p.id = l.post_id where p.user_id = u.id)::int as likes_received,
         (select count(*) from follows f where f.followee_id = u.id)::int as followers,
         (select count(*) from follows f where f.follower_id = u.id)::int as following,
         exists (select 1 from follows f where f.followee_id = u.id and f.follower_id = $2) as followed_by_me,
         (select b.kind from user_blocks b where b.user_id = $2 and b.target_id = u.id) as relation
       from users u where lower(u.username) = lower($1)`,
      [ctx.params.name, ctx.user ? ctx.user.id : 0]
    );
    if (!rows.length) throw new HttpError(404, 'No user with that name.');
    const u = rows[0];
    await badges.awardAuto(u.id);
    const bl = await db.query('select badge, created_at from user_badges where user_id = $1', [u.id]);
    const order = Object.keys(badges.CATALOG);
    const list = bl.rows
      .filter((b) => badges.CATALOG[b.badge])
      .sort((a, b) => order.indexOf(a.badge) - order.indexOf(b.badge))
      .map((b) => ({ ...badges.info(b.badge), since: b.created_at }));
    const mineOrStaff = ctx.user && (ctx.user.id === u.id || isStaff(ctx.user));
    return {
      user: {
        username: u.username, role: u.role, badges: list, discord_name: mineOrStaff ? u.discord_name || null : undefined, bio: u.bio, roblox_name: u.roblox_name, avatar_url: u.avatar_url,
        banned: u.banned, created_at: u.created_at, posts: u.posts, likes_received: u.likes_received,
        followers: u.followers, following: u.following, followed_by_me: u.followed_by_me, relation: u.relation || null,
      },
    };
  });

  async function findUser(name) {
    const { rows } = await db.query('select id, banned from users where lower(username) = lower($1)', [name]);
    if (!rows.length) throw new HttpError(404, 'No user with that name.');
    return rows[0];
  }
  const countFollowers = async (id) =>
    (await db.query('select count(*)::int as n from follows where followee_id = $1', [id])).rows[0].n;

  router.post('/api/users/:name/follow', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('follow:' + me.id, 30, 10 * 60 * 1000);
    const target = await findUser(ctx.params.name);
    if (target.banned) throw new HttpError(404, 'No user with that name.');
    if (target.id === me.id) throw new HttpError(400, "You can't follow yourself.");
    if ((await relations.hiddenBy(target.id, me.id)) === 'block') throw new HttpError(403, "You can't follow this account.");
    if ((await relations.hiddenBy(me.id, target.id)) === 'block') throw new HttpError(400, 'You blocked this person. Unblock them first.');
    const ins = await db.query(
      'insert into follows (follower_id, followee_id) values ($1, $2) on conflict do nothing returning follower_id',
      [me.id, target.id]
    );
    if (ins.rows.length && !(await relations.hiddenBy(target.id, me.id))) {
      await db.query('insert into notifications (user_id, actor_id, type) values ($1, $2, $3)', [target.id, me.id, 'follow']);
    }
    return { following: true, followers: await countFollowers(target.id) };
  });

  router.delete('/api/users/:name/follow', async (ctx) => {
    const me = needUser(ctx);
    const target = await findUser(ctx.params.name);
    await db.query('delete from follows where follower_id = $1 and followee_id = $2', [me.id, target.id]);
    await db.query("delete from notifications where user_id = $1 and actor_id = $2 and type = 'follow'", [target.id, me.id]);
    return { following: false, followers: await countFollowers(target.id) };
  });

  // ?type=followers (who follows them) or ?type=following (who they follow)
  router.get('/api/users/:name/follows', async (ctx) => {
    const target = await findUser(ctx.params.name);
    const followers = ctx.query.type !== 'following';
    const { rows } = await db.query(
      `select u.username, u.avatar_url, u.role, ${badges.nameBadgesSql('u')} as badges, u.bio
       from follows f join users u on u.id = ${followers ? 'f.follower_id' : 'f.followee_id'}
       where ${followers ? 'f.followee_id' : 'f.follower_id'} = $1 and not u.banned
       order by f.created_at desc limit 200`,
      [target.id]
    );
    return { users: rows };
  });

  router.patch('/api/me', async (ctx) => {
    const me = needUser(ctx);
    const sets = [];
    const params = [];
    const add = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };

    if ('bio' in ctx.body) {
      const bio = cleanText(ctx.body.bio, config.limits.bio, { label: 'Your bio', multiline: false });
      await moderation.assertClean(bio, 'Your bio');
      add('bio', bio);
    }
    if ('roblox_name' in ctx.body) {
      const rn = cleanText(ctx.body.roblox_name, 20, { label: 'Roblox username', multiline: false });
      if (rn && !/^[A-Za-z0-9_]{3,20}$/.test(rn)) throw new HttpError(400, 'Roblox usernames are 3-20 characters: letters, numbers and underscores.');
      add('roblox_name', rn);
    }
    let oldAvatar = null;
    if ('avatar_url' in ctx.body) {
      const a = ctx.body.avatar_url;
      if (a !== null && !config.imagesEnabled) throw new HttpError(403, 'Pictures are turned off right now.');
      if (a !== null && !storage.isOurImageUrl(a)) throw new HttpError(400, 'That picture is not valid. Upload it again.');
      if (a !== null && relations.picturesLockedUntil(me)) throw new HttpError(403, 'New accounts can add pictures a bit later.');
      add('avatar_url', a);
      oldAvatar = (await db.query('select avatar_url from users where id = $1', [me.id])).rows[0].avatar_url;
    }
    if (!sets.length) throw new HttpError(400, 'Nothing to change.');
    params.push(me.id);
    await db.query(`update users set ${sets.join(', ')} where id = $${params.length}`, params);
    if (oldAvatar && oldAvatar !== ctx.body.avatar_url) storage.deleteImages([oldAvatar]);
    return { ok: true };
  });
};
