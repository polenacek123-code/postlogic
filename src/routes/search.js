'use strict';
const db = require('../db');
const badges = require('../badges');
const { rateLimit } = require('../http');
const { cleanText, likePattern } = require('../util');

// People and groups. (Searching posts is part of the feed: GET /api/posts?q=...)
module.exports = function routes(router) {
  router.get('/api/search', async (ctx) => {
    const term = cleanText(String(ctx.query.q || '').replace(/^@/, '').slice(0, 50), 50, { label: 'The search', multiline: false });
    if (term.length < 2) return { users: [], groups: [] };
    rateLimit('search:' + ctx.ip, 40, 60 * 1000);
    const pattern = likePattern(term);
    const users = await db.query(
      `select username, avatar_url, role, ${badges.nameBadgesSql('users')} as badges, bio from users
       where not banned and username ilike $1
       order by (lower(username) = lower($2)) desc, username limit 8`,
      [pattern, term]
    );
    const groups = await db.query(
      'select slug, name, description from groups where name ilike $1 or description ilike $1 order by name limit 8',
      [pattern]
    );
    return { users: users.rows, groups: groups.rows };
  });
};
