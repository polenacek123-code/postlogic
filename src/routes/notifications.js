'use strict';
const db = require('../db');
const { needUser } = require('../util');

module.exports = function routes(router) {
  router.get('/api/notifications', async (ctx) => {
    const me = needUser(ctx);
    const { rows } = await db.query(
      `select n.id, n.type, n.read, n.created_at, n.post_id, a.username as actor
       from notifications n join users a on a.id = n.actor_id
       where n.user_id = $1 and n.actor_id not in (select target_id from user_blocks where user_id = $1)
       order by n.id desc limit 50`,
      [me.id]
    );
    return { notifications: rows };
  });

  router.post('/api/notifications/read', async (ctx) => {
    const me = needUser(ctx);
    await db.query('update notifications set read = true where user_id = $1 and not read', [me.id]);
    // keep the table small: drop read notifications older than 30 days
    await db.query("delete from notifications where user_id = $1 and read and created_at < now() - interval '30 days'", [me.id]);
    return { ok: true };
  });
};
