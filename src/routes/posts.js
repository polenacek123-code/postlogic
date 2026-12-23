'use strict';
const config = require('../config');
const db = require('../db');
const moderation = require('../moderation');
const storage = require('../storage');
const { HttpError, rateLimit } = require('../http');
const discord = require('../discord');
const relations = require('../relations');
const badges = require('../badges');
const forwards = require('../forwards');
const { COLORS, cleanText, extractMentions, needUser, needStaff, isStaff, toInt, likePattern } = require('../util');

const PAGE = 15;
const MARKUP_PATTERN = '\\[/?(' + COLORS.join('|') + ')\\]';

const POST_SELECT = `
  select p.id, p.body, p.image_url, p.created_at, p.pinned_at, p.is_news,
    u.username, u.avatar_url, u.role, ${badges.nameBadgesSql('u')} as badges,
    g.slug as group_slug, g.name as group_name,
    (select count(*) from likes l where l.post_id = p.id)::int as likes,
    (select count(*) from comments c where c.post_id = p.id)::int as comments,
    exists (select 1 from likes l where l.post_id = p.id and l.user_id = $1) as liked
  from posts p
  join users u on u.id = p.user_id
  left join groups g on g.id = p.group_id`;

function mapPost(r) {
  return {
    id: r.id,
    body: r.body,
    image: r.image_url,
    created_at: r.created_at,
    pinned: !!r.pinned_at,
    news: !!r.is_news,
    author: { username: r.username, avatar_url: r.avatar_url, role: r.role, badges: r.badges || [] },
    group: r.group_slug ? { slug: r.group_slug, name: r.group_name } : null,
    likes: r.likes,
    comments: r.comments,
    liked: r.liked,
  };
}

// Polls: adds `poll` ({ options: [{id, text, votes}], total, my_vote }) to the posts that have one.
async function attachPolls(posts, viewerId) {
  const ids = posts.map((p) => p.id);
  if (!ids.length) return posts;
  const opts = await db.query(
    `select o.id, o.post_id, o.text, count(v.user_id)::int as votes
     from poll_options o left join poll_votes v on v.option_id = o.id
     where o.post_id = any($1::int[]) group by o.id order by o.post_id, o.position`,
    [ids]
  );
  if (!opts.rows.length) return posts;
  const mine = await db.query('select post_id, option_id from poll_votes where user_id = $1 and post_id = any($2::int[])', [viewerId || 0, ids]);
  const myVote = new Map(mine.rows.map((r) => [r.post_id, r.option_id]));
  const byPost = new Map();
  for (const o of opts.rows) {
    if (!byPost.has(o.post_id)) byPost.set(o.post_id, []);
    byPost.get(o.post_id).push({ id: o.id, text: o.text, votes: o.votes });
  }
  for (const p of posts) {
    const options = byPost.get(p.id);
    if (options) p.poll = { options, total: options.reduce((n, o) => n + o.votes, 0), my_vote: myVote.get(p.id) || null };
  }
  return posts;
}

async function getPost(id, viewerId) {
  const { rows } = await db.query(POST_SELECT + ' where p.id = $2', [viewerId || 0, id]);
  if (!rows[0]) return null;
  return (await attachPolls([mapPost(rows[0])], viewerId))[0];
}

// Tell people they were @mentioned. `skip` holds user ids that already got another notification.
async function notifyMentions(text, actorId, postId, skip = []) {
  const names = extractMentions(text);
  if (!names.length) return;
  const { rows } = await db.query(
    'select id from users where lower(username) = any($1) and not banned and id not in (select user_id from user_blocks where target_id = $2)',
    [names, actorId]
  );
  for (const r of rows) {
    if (r.id === actorId || skip.includes(r.id)) continue;
    await db.query('insert into notifications (user_id, actor_id, type, post_id) values ($1, $2, $3, $4)', [r.id, actorId, 'mention', postId]);
  }
}

module.exports = function routes(router) {
  // ---- feed ----
  // ?group=slug | ?scope=global | ?user=name   (none = everything)   &before=<post id> for the next page
  router.get('/api/posts', async (ctx) => {
    const params = [ctx.user ? ctx.user.id : 0];
    const where = [];
    const q = ctx.query;
    if (q.group) {
      params.push(String(q.group).toLowerCase());
      where.push(`g.slug = $${params.length}`);
    } else if (q.scope === 'global') {
      where.push('p.group_id is null');
    } else if (q.scope === 'following') {
      if (!ctx.user) throw new HttpError(401, 'Please log in first.');
      where.push('p.user_id in (select followee_id from follows where follower_id = $1)');
    }
    if (q.q !== undefined) {
      const term = cleanText(String(q.q).slice(0, 50), 50, { label: 'The search', multiline: false });
      if (term.length < 2) return { posts: [], hasMore: false };
      rateLimit('search:' + ctx.ip, 40, 60 * 1000);
      params.push(MARKUP_PATTERN);
      params.push(likePattern(term));
      // search the words people see, not the [colour] tags around them
      where.push(`regexp_replace(p.body, $${params.length - 1}, '', 'gi') ilike $${params.length}`);
    }
    if (q.user) {
      params.push(String(q.user).toLowerCase());
      where.push(`lower(u.username) = $${params.length}`);
    }
    const before = toInt(q.before, 0);
    if (before) {
      params.push(before);
      where.push(`p.id < $${params.length}`);
    }
    // People I muted or blocked do not show up in my feeds (but I still see them when I open their profile).
    if (ctx.user && !q.user) where.push(`p.user_id not in (select target_id from user_blocks where user_id = $1)`);
    // Pinned posts are shown first on page 1 of the plain feeds, so they are left out of the normal list.
    const plainFeed = q.q === undefined && !q.user && q.scope !== 'following';
    if (plainFeed) where.push(q.group ? 'p.pinned_at is null' : '(p.pinned_at is null or p.group_id is not null)');
    const pinParams = [ctx.user ? ctx.user.id : 0];
    let pins = [];
    if (plainFeed && !before) {
      let pinWhere = 'p.pinned_at is not null and p.group_id is null';
      if (q.group) { pinParams.push(String(q.group).toLowerCase()); pinWhere = 'p.pinned_at is not null and g.slug = $2'; }
      const pr = await db.query(POST_SELECT + ' where ' + pinWhere + ' order by p.pinned_at desc limit 3', pinParams);
      pins = pr.rows.map(mapPost);
    }
    params.push(PAGE + 1);
    const sql = POST_SELECT + (where.length ? ' where ' + where.join(' and ') : '') + ` order by p.id desc limit $${params.length}`;
    const { rows } = await db.query(sql, params);
    // only the posts shown at the very top carry the "pinned" label; everywhere else a post is just a post
    const list = await attachPolls([...pins, ...rows.slice(0, PAGE).map((r) => ({ ...mapPost(r), pinned: false }))], ctx.user && ctx.user.id);
    return { posts: list, hasMore: rows.length > PAGE };
  });

  router.get('/api/posts/:id', async (ctx) => {
    const post = await getPost(toInt(ctx.params.id, 0), ctx.user && ctx.user.id);
    if (!post) throw new HttpError(404, 'That post does not exist (it may have been deleted).');
    return { post };
  });

  router.post('/api/posts', async (ctx) => {
    const me = needUser(ctx);
    if (!isStaff(me)) rateLimit('post:' + me.id, 10, 10 * 60 * 1000);
    const body = cleanText(ctx.body.body, config.limits.post, { label: 'Your post' });
    const image = ctx.body.image || null;
    if (!body && !image) throw new HttpError(400, 'Write something or add a picture first.');
    if (image && !config.imagesEnabled) throw new HttpError(403, 'Pictures are turned off right now.');
    if (image && !storage.isOurImageUrl(image)) throw new HttpError(400, 'That picture is not valid. Upload it again.');
    if (image && relations.picturesLockedUntil(me)) throw new HttpError(403, 'New accounts can add pictures a bit later.');
    let groupId = null;
    if (ctx.body.group) {
      const g = await db.query('select id from groups where slug = $1', [String(ctx.body.group).toLowerCase()]);
      if (!g.rows.length) throw new HttpError(404, 'That group does not exist.');
      groupId = g.rows[0].id;
    }
    await moderation.assertClean(body, 'Your post');

    // news: needs the News badge, and is copied to the Discord news channel
    const news = ctx.body.news === true;
    if (news) {
      if (!me.badges.includes('news')) throw new HttpError(403, 'You need the News badge to post news.');
      rateLimit('news:' + me.id, 5, 60 * 60 * 1000);
    }
    // poll: 2 to 4 short options, the post text is the question
    let pollOptions = null;
    if (ctx.body.poll !== undefined && ctx.body.poll !== null) {
      if (!Array.isArray(ctx.body.poll)) throw new HttpError(400, 'The poll is not valid.');
      if (!body) throw new HttpError(400, 'Write the question of the poll first.');
      pollOptions = ctx.body.poll.map((o) => cleanText(o, 40, { min: 1, label: 'A poll option', multiline: false }));
      if (pollOptions.length < 2 || pollOptions.length > 4) throw new HttpError(400, 'A poll needs 2 to 4 options.');
      if (new Set(pollOptions.map((o) => o.toLowerCase())).size !== pollOptions.length) throw new HttpError(400, 'Poll options must be different.');
      for (const o of pollOptions) await moderation.assertClean(o, 'A poll option');
    }

    const { rows } = await db.query('insert into posts (user_id, group_id, body, image_url, is_news) values ($1, $2, $3, $4, $5) returning id', [me.id, groupId, body, image, news]);
    if (pollOptions) {
      for (let i = 0; i < pollOptions.length; i++) await db.query('insert into poll_options (post_id, text, position) values ($1, $2, $3)', [rows[0].id, pollOptions[i], i]);
    }
    await notifyMentions(body, me.id, rows[0].id);
    const post = await getPost(rows[0].id, me.id);
    if (news) discord.announceNews(post);
    if (groupId) forwards.forwardPost(groupId, post).catch((e) => console.warn('forwarding skipped:', e.message));
    return { post };
  });

  router.delete('/api/posts/:id', async (ctx) => {
    const me = needUser(ctx);
    const id = toInt(ctx.params.id, 0);
    const { rows } = await db.query('select p.id, p.user_id, p.image_url, p.body, u.username from posts p join users u on u.id = p.user_id where p.id = $1', [id]);
    if (!rows.length) throw new HttpError(404, 'That post does not exist.');
    const p = rows[0];
    if (p.user_id !== me.id && !isStaff(me)) throw new HttpError(403, "You can't delete someone else's post.");
    await db.query('delete from posts where id = $1', [id]);
    storage.deleteImages([p.image_url]);
    if (p.user_id !== me.id) await moderation.log(me.username, 'delete post', `#${id} by ${p.username}`, p.body.slice(0, 120));
    return { ok: true };
  });

  // ---- poll votes: one vote each, it cannot be changed ----
  router.post('/api/posts/:id/vote', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('vote:' + me.id, 60, 10 * 60 * 1000);
    const id = toInt(ctx.params.id, 0);
    const optionId = toInt(ctx.body.option, 0);
    const opt = await db.query('select id from poll_options where id = $1 and post_id = $2', [optionId, id]);
    if (!opt.rows.length) throw new HttpError(404, 'That poll option does not exist.');
    const ins = await db.query('insert into poll_votes (post_id, user_id, option_id) values ($1, $2, $3) on conflict do nothing returning post_id', [id, me.id, optionId]);
    if (!ins.rows.length) throw new HttpError(409, 'You already voted in this poll.');
    const post = await attachPolls([{ id }], me.id);
    return { poll: post[0].poll };
  });

  // ---- pinning (staff) ----
  // A pinned post stays at the top of its group, or of the global/home feed when it has no group. Three per place.
  router.post('/api/posts/:id/pin', async (ctx) => {
    const me = needStaff(ctx);
    const id = toInt(ctx.params.id, 0);
    const pin = ctx.body.pinned !== false;
    const { rows } = await db.query('select p.id, p.group_id, p.pinned_at, u.username from posts p join users u on u.id = p.user_id where p.id = $1', [id]);
    if (!rows.length) throw new HttpError(404, 'That post does not exist.');
    const p = rows[0];
    if (pin && !p.pinned_at) {
      const n = await db.query('select count(*)::int as n from posts where pinned_at is not null and group_id is not distinct from $1', [p.group_id]);
      if (n.rows[0].n >= 3) throw new HttpError(400, 'Three posts are already pinned here. Unpin one first.');
    }
    await db.query(pin ? 'update posts set pinned_at = coalesce(pinned_at, now()) where id = $1' : 'update posts set pinned_at = null where id = $1', [id]);
    await moderation.log(me.username, pin ? 'pin post' : 'unpin post', `#${id} by ${p.username}`);
    return { pinned: pin };
  });

  // ---- likes ----
  router.post('/api/posts/:id/like', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('like:' + me.id, 60, 60 * 1000);
    const id = toInt(ctx.params.id, 0);
    const exists = await db.query('select 1 from posts where id = $1', [id]);
    if (!exists.rows.length) throw new HttpError(404, 'That post does not exist.');
    await db.query('insert into likes (post_id, user_id) values ($1, $2) on conflict do nothing', [id, me.id]);
    const n = await db.query('select count(*)::int as n from likes where post_id = $1', [id]);
    return { liked: true, likes: n.rows[0].n };
  });

  router.delete('/api/posts/:id/like', async (ctx) => {
    const me = needUser(ctx);
    const id = toInt(ctx.params.id, 0);
    await db.query('delete from likes where post_id = $1 and user_id = $2', [id, me.id]);
    const n = await db.query('select count(*)::int as n from likes where post_id = $1', [id]);
    return { liked: false, likes: n.rows[0].n };
  });

  // ---- comments ----
  router.get('/api/posts/:id/comments', async (ctx) => {
    const { rows } = await db.query(
      `select c.id, c.body, c.created_at, u.username, u.avatar_url, u.role, ${badges.nameBadgesSql('u')} as badges
       from comments c join users u on u.id = c.user_id
       where c.post_id = $1 and c.user_id not in (select target_id from user_blocks where user_id = $2)
       order by c.id asc limit 300`,
      [toInt(ctx.params.id, 0), ctx.user ? ctx.user.id : 0]
    );
    return {
      comments: rows.map((r) => ({
        id: r.id, body: r.body, created_at: r.created_at,
        author: { username: r.username, avatar_url: r.avatar_url, role: r.role, badges: r.badges || [] },
      })),
    };
  });

  router.post('/api/posts/:id/comments', async (ctx) => {
    const me = needUser(ctx);
    if (!isStaff(me)) rateLimit('comment:' + me.id, 20, 10 * 60 * 1000);
    const postId = toInt(ctx.params.id, 0);
    const body = cleanText(ctx.body.body, config.limits.comment, { min: 1, label: 'Your comment' });
    const post = await db.query('select user_id from posts where id = $1', [postId]);
    if (!post.rows.length) throw new HttpError(404, 'That post does not exist.');
    await moderation.assertClean(body, 'Your comment');
    const ownerKind = await relations.hiddenBy(post.rows[0].user_id, me.id);
    if (ownerKind === 'block') throw new HttpError(403, "You can't comment on this post.");
    const { rows } = await db.query('insert into comments (post_id, user_id, body) values ($1, $2, $3) returning id, created_at', [postId, me.id, body]);
    const owner = post.rows[0].user_id;
    const skip = [];
    if (owner !== me.id) {
      if (!ownerKind) await db.query('insert into notifications (user_id, actor_id, type, post_id) values ($1, $2, $3, $4)', [owner, me.id, 'comment', postId]);
      skip.push(owner);
    }
    await notifyMentions(body, me.id, postId, skip);
    return {
      comment: {
        id: rows[0].id, body, created_at: rows[0].created_at,
        author: { username: me.username, avatar_url: me.avatar_url, role: me.role, badges: badges.nameOnly(me.badges) },
      },
    };
  });

  router.delete('/api/comments/:id', async (ctx) => {
    const me = needUser(ctx);
    const id = toInt(ctx.params.id, 0);
    const { rows } = await db.query('select c.user_id, c.body, u.username from comments c join users u on u.id = c.user_id where c.id = $1', [id]);
    if (!rows.length) throw new HttpError(404, 'That comment does not exist.');
    if (rows[0].user_id !== me.id && !isStaff(me)) throw new HttpError(403, "You can't delete someone else's comment.");
    await db.query('delete from comments where id = $1', [id]);
    if (rows[0].user_id !== me.id) await moderation.log(me.username, 'delete comment', `by ${rows[0].username}`, rows[0].body.slice(0, 120));
    return { ok: true };
  });

  // ---- reports ----
  router.post('/api/reports', async (ctx) => {
    const me = needUser(ctx);
    rateLimit('report:' + me.id, 10, 60 * 60 * 1000);
    const postId = ctx.body.post_id ? toInt(ctx.body.post_id, 0) : null;
    const commentId = ctx.body.comment_id ? toInt(ctx.body.comment_id, 0) : null;
    if (!postId && !commentId) throw new HttpError(400, 'Nothing to report.');
    const reason = cleanText(ctx.body.reason, 300, { min: 3, label: 'The reason', multiline: false });
    const target = postId
      ? await db.query('select 1 from posts where id = $1', [postId])
      : await db.query('select 1 from comments where id = $1', [commentId]);
    if (!target.rows.length) throw new HttpError(404, 'That content no longer exists.');
    const dup = await db.query(
      `select 1 from reports where reporter_id = $1 and status = 'open'
         and post_id is not distinct from $2 and comment_id is not distinct from $3`,
      [me.id, postId, commentId]
    );
    if (dup.rows.length) throw new HttpError(409, "You've already reported this. A moderator will look at it.");
    await db.query('insert into reports (reporter_id, post_id, comment_id, reason) values ($1, $2, $3, $4)', [me.id, postId, commentId, reason]);
    try {
      const info = postId
        ? await db.query('select p.body, u.username from posts p join users u on u.id = p.user_id where p.id = $1', [postId])
        : await db.query('select c.body, c.post_id, u.username from comments c join users u on u.id = c.user_id where c.id = $1', [commentId]);
      if (info.rows.length) {
        discord.staffReport({ reporter: me.username, what: postId ? 'post' : 'comment', author: info.rows[0].username, reason, excerpt: info.rows[0].body, postId: postId || info.rows[0].post_id });
      }
    } catch (e) { console.warn('staff report message skipped:', e.message); }
    return { ok: true };
  });
};
