'use strict';
const config = require('../config');
const db = require('../db');
const moderation = require('../moderation');
const storage = require('../storage');
const { HttpError, rateLimit } = require('../http');
const { cleanText, needUser, needAdmin, isStaff, slugify } = require('../util');

const GROUP_SQL = `select g.slug, g.name, g.description, g.created_at, u.username as creator,
    (select count(*) from posts p where p.group_id = g.id)::int as posts
  from groups g left join users u on u.id = g.created_by`;

module.exports = function routes(router) {
  router.get('/api/groups', async () => {
    const { rows } = await db.query(GROUP_SQL + ' order by g.name');
    return { groups: rows };
  });

  router.get('/api/groups/:slug', async (ctx) => {
    const { rows } = await db.query(GROUP_SQL + ' where g.slug = $1', [ctx.params.slug.toLowerCase()]);
    if (!rows.length) throw new HttpError(404, 'That group does not exist.');
    return { group: rows[0] };
  });

  router.post('/api/groups', async (ctx) => {
    const me = needUser(ctx);
    if (config.onlyStaffCreateGroups && !isStaff(me)) throw new HttpError(403, 'Only moderators can create groups right now.');
    if (!isStaff(me)) {
      rateLimit('group:' + me.id, 3, 60 * 60 * 1000);
      const { rows } = await db.query('select count(*)::int as n from groups where created_by = $1', [me.id]);
      if (rows[0].n >= config.maxGroupsPerUser) throw new HttpError(400, `You can create up to ${config.maxGroupsPerUser} groups.`);
    }
    const name = cleanText(ctx.body.name, 30, { min: 3, label: 'The group name', multiline: false });
    if (!/^[\p{L}\p{N} &'!._-]+$/u.test(name)) throw new HttpError(400, "Group names can use letters, numbers, spaces and & ' ! . _ -");
    const description = cleanText(ctx.body.description, 160, { label: 'The description', multiline: false });
    const slug = slugify(name);
    if (slug.length < 2) throw new HttpError(400, 'Pick a name with at least 2 letters or numbers.');
    await moderation.assertClean(name + ' ' + description, 'The group');
    try {
      await db.query('insert into groups (slug, name, description, created_by) values ($1, $2, $3, $4)', [slug, name, description, me.id]);
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, 'A group with that name already exists.');
      throw e;
    }
    return { slug };
  });

  router.delete('/api/groups/:slug', async (ctx) => {
    const me = needAdmin(ctx);
    const slug = ctx.params.slug.toLowerCase();
    const g = await db.query('select id from groups where slug = $1', [slug]);
    if (!g.rows.length) throw new HttpError(404, 'That group does not exist.');
    const imgs = await db.query('select image_url from posts where group_id = $1 and image_url is not null', [g.rows[0].id]);
    await db.query('delete from groups where id = $1', [g.rows[0].id]); // its posts are deleted with it
    storage.deleteImages(imgs.rows.map((r) => r.image_url));
    await moderation.log(me.username, 'delete group', slug);
    return { ok: true };
  });
};
