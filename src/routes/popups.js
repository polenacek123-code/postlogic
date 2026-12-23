'use strict';
const db = require('../db');
const moderation = require('../moderation');
const discord = require('../discord');
const { HttpError, rateLimit } = require('../http');
const { cleanText, needUser, needStaff, toInt } = require('../util');

// A pop-up is a message from staff that opens in a window, once, the next time the person is on the site.
//  - to one person: that person sees it
//  - to everyone (admins only): everybody who had an account when it was sent sees it
//    (people who sign up later do not get old patch notes)
const PENDING_SQL = `
  select p.id, p.body, p.created_at, s.username as from_name, s.role as from_role
  from popups p
  join users me on me.id = $1
  left join users s on s.id = p.created_by
  where (p.target_user_id = $1 or (p.target_user_id is null and me.created_at <= p.created_at))
    and not exists (select 1 from popup_seen x where x.popup_id = p.id and x.user_id = $1)
  order by p.id asc
  limit 5`;

async function pendingPopups(userId) {
  const { rows } = await db.query(PENDING_SQL, [userId]);
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    created_at: r.created_at,
    from: r.from_name ? { username: r.from_name, role: r.from_role } : null,
  }));
}

module.exports = function routes(router) {
  // The person clicked "Continue".
  router.post('/api/popups/:id/seen', async (ctx) => {
    const me = needUser(ctx);
    const id = toInt(ctx.params.id, 0);
    await db.query(
      'insert into popup_seen (popup_id, user_id) select $1, $2 where exists (select 1 from popups where id = $1) on conflict do nothing',
      [id, me.id]
    );
    return { ok: true };
  });

  router.post('/api/mod/popups', async (ctx) => {
    const me = needStaff(ctx);
    const body = cleanText(ctx.body.body, 1000, { min: 1, label: 'The pop-up text' });
    let targetId = null;
    let targetName = 'everyone';
    if (ctx.body.everyone === true) {
      if (me.role !== 'admin') throw new HttpError(403, 'Only admins can send a pop-up to everyone.');
    } else {
      const t = await db.query('select id, username, role, banned from users where lower(username) = lower($1)', [String(ctx.body.username || '')]);
      if (!t.rows.length) throw new HttpError(404, 'No user with that name.');
      const target = t.rows[0];
      if (target.banned) throw new HttpError(400, 'That account is banned, so it would never see the pop-up.');
      if (me.role !== 'admin' && target.role !== 'user') throw new HttpError(403, 'Moderators can send pop-ups to normal users only.');
      targetId = target.id;
      targetName = target.username;
    }
    if (me.role !== 'admin') rateLimit('popup:' + me.id, 30, 60 * 60 * 1000);
    const { rows } = await db.query('insert into popups (target_user_id, body, created_by) values ($1, $2, $3) returning id', [targetId, body, me.id]);
    await moderation.log(me.username, 'send pop-up', targetName, body.slice(0, 120));
    if (targetId === null) discord.announcePopup(body, me.username); // only pop-ups for everyone go to Discord
    return { id: rows[0].id };
  });

  // Admins see every pop-up, moderators only their own.
  router.get('/api/mod/popups', async (ctx) => {
    const me = needStaff(ctx);
    const params = [];
    let where = '';
    if (me.role !== 'admin') {
      params.push(me.id);
      where = 'where p.created_by = $1';
    }
    const { rows } = await db.query(
      `select p.id, p.body, p.created_at, t.username as target, s.username as sender,
         (select count(*) from popup_seen x where x.popup_id = p.id)::int as seen,
         case when p.target_user_id is null
           then (select count(*) from users u where u.created_at <= p.created_at and not u.banned)::int
           else 1 end as audience
       from popups p
       left join users t on t.id = p.target_user_id
       left join users s on s.id = p.created_by
       ${where}
       order by p.id desc limit 50`,
      params
    );
    return { popups: rows };
  });

  router.delete('/api/mod/popups/:id', async (ctx) => {
    const me = needStaff(ctx);
    const id = toInt(ctx.params.id, 0);
    const { rows } = await db.query('select created_by, body from popups where id = $1', [id]);
    if (!rows.length) throw new HttpError(404, 'That pop-up does not exist.');
    if (me.role !== 'admin' && rows[0].created_by !== me.id) throw new HttpError(403, 'You can only remove your own pop-ups.');
    await db.query('delete from popups where id = $1', [id]);
    await moderation.log(me.username, 'remove pop-up', `#${id}`, rows[0].body.slice(0, 120));
    return { ok: true };
  });
};

module.exports.pendingPopups = pendingPopups;
