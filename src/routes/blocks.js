'use strict';
const db = require('../db');
const { HttpError, rateLimit } = require('../http');
const { needUser } = require('../util');

// Mute: I no longer see their posts and comments, and get no notifications from them. They are not told.
// Block: the same, and they also cannot follow me or comment on my posts. Moderators and admins cannot be blocked.
module.exports = function routes(router) {
  // Body: { kind: 'mute' | 'block' | null }  (null removes it)
  router.post('/api/users/:name/relation', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('relation:' + me.id, 30, 10 * 60 * 1000);
    const kind = ctx.body.kind === undefined ? null : ctx.body.kind;
    if (kind !== null && kind !== 'mute' && kind !== 'block') throw new HttpError(400, 'Unknown choice.');
    const { rows } = await db.query('select id, role from users where lower(username) = lower($1)', [ctx.params.name]);
    if (!rows.length) throw new HttpError(404, 'No user with that name.');
    const target = rows[0];
    if (target.id === me.id) throw new HttpError(400, "You can't do that to yourself.");
    if (kind === null) {
      await db.query('delete from user_blocks where user_id = $1 and target_id = $2', [me.id, target.id]);
      return { relation: null };
    }
    if (kind === 'block' && target.role !== 'user') {
      throw new HttpError(403, "You can't block moderators or admins. If one of them breaks a rule, report the post instead. You can mute them.");
    }
    await db.query(
      `insert into user_blocks (user_id, target_id, kind) values ($1, $2, $3)
       on conflict (user_id, target_id) do update set kind = excluded.kind, created_at = now()`,
      [me.id, target.id, kind]
    );
    if (kind === 'block') {
      await db.query('delete from follows where (follower_id = $1 and followee_id = $2) or (follower_id = $2 and followee_id = $1)', [me.id, target.id]);
    }
    return { relation: kind };
  });

  router.get('/api/me/blocks', async (ctx) => {
    const me = needUser(ctx);
    const { rows } = await db.query(
      `select u.username, u.avatar_url, b.kind
       from user_blocks b join users u on u.id = b.target_id
       where b.user_id = $1 order by b.created_at desc limit 500`,
      [me.id]
    );
    return { users: rows };
  });
};
