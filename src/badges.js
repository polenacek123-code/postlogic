'use strict';
const db = require('./db');

// Badges. Roles (admin / mod) are separate and still show as before.
//   kind 'cosmetic': only a badge. Moderators and admins can hand them out.
//   kind 'power':    unlocks something. Only admins can hand them out.
//   kind 'auto':     the site gives them out by itself when a goal is reached.
//   name: true       shown next to the name on posts and comments (the first two, in the order below)
const CATALOG = {
  verified:    { label: 'Verified', short: '\u2713 VERIFIED', kind: 'cosmetic', name: true, desc: 'Verified: linked their Discord account, or checked by the team.' },
  creator:     { label: 'Content creator', short: 'CONTENT CREATOR', kind: 'cosmetic', name: true, desc: 'Makes Build Logic content (videos, builds, guides). Not the person who made Build Logic or PostLogic.' },
  news:        { label: 'News', short: 'NEWS', kind: 'power', name: true, desc: 'Can label posts as news. News posts are also sent to the Discord news channel.' },
  helper:      { label: 'Helper', short: 'HELPER', kind: 'cosmetic', name: true, desc: 'Helps other people in the community.' },
  champion:    { label: 'Champion', short: 'CHAMPION', kind: 'cosmetic', name: true, desc: 'Won a build challenge.' },
  tester:      { label: 'Test account', short: 'TESTER', kind: 'power', name: true, desc: 'A test account. Can try the word filter (and send the admins the words it misses) and send test pop-ups to themselves.' },
  bug_hunter:  { label: 'Bug hunter', short: 'BUG HUNTER', kind: 'cosmetic', name: false, desc: 'Found and reported a real bug.' },
  webhook:     { label: 'Webhook', short: 'WEBHOOK', kind: 'power', name: false, desc: 'Can send the posts of a group to their own Discord server.' },
  early:       { label: 'Early member', short: 'EARLY', kind: 'auto', name: false, desc: 'One of the first 100 people on PostLogic.' },
  member_30:   { label: 'One month in', short: '1 MONTH', kind: 'auto', name: false, desc: 'Has been a member for 30 days.' },
  followers_10:  { label: '10 followers', short: '10 FOLLOWERS', kind: 'auto', name: false, desc: 'Has 10 followers.' },
  followers_100: { label: '100 followers', short: '100 FOLLOWERS', kind: 'auto', name: false, desc: 'Has 100 followers.' },
  likes_10:    { label: '10 likes', short: '10 LIKES', kind: 'auto', name: false, desc: 'Got 10 likes on their posts.' },
  likes_100:   { label: '100 likes', short: '100 LIKES', kind: 'auto', name: false, desc: 'Got 100 likes on their posts.' },
};

const EARLY_LIMIT = 100;
const NAME_ORDER = Object.keys(CATALOG).filter((k) => CATALOG[k].name);

const info = (id) => (CATALOG[id] ? { id, label: CATALOG[id].label, short: CATALOG[id].short, kind: CATALOG[id].kind, desc: CATALOG[id].desc } : null);

// Can someone with this role give or take away this badge by hand?
function canGive(badge, role) {
  const b = CATALOG[badge];
  if (!b) return false;
  if (b.kind === 'cosmetic') return role === 'mod' || role === 'admin';
  if (b.kind === 'power') return role === 'admin';
  return false;
}

// SQL: the badges shown next to the name, as a text[] (use it as a column: `${nameBadgesSql('u')} as badges`).
const NAME_LIST = NAME_ORDER.map((k) => `'${k}'`).join(', ');
const nameBadgesSql = (alias) =>
  `array(select b.badge from user_badges b where b.user_id = ${alias}.id and b.badge in (${NAME_LIST}) order by array_position(array[${NAME_LIST}]::text[], b.badge))`;
// SQL: all badge ids of a user as a text[]
const allBadgesSql = (alias) => `array(select b.badge from user_badges b where b.user_id = ${alias}.id order by b.badge)`;

// What to show next to a name: only the badges that are meant for that.
const nameOnly = (list) => NAME_ORDER.filter((k) => (list || []).includes(k));

// Give out the automatic badges the person has earned. Safe to call often; a badge once earned is kept.
async function awardAuto(userId) {
  const { rows } = await db.query(
    `select u.id, u.created_at,
       (select count(*) from follows f where f.followee_id = u.id)::int as followers,
       (select count(*) from likes l join posts p on p.id = l.post_id where p.user_id = u.id)::int as likes
     from users u where u.id = $1`,
    [userId]
  );
  if (!rows.length) return;
  const u = rows[0];
  const earned = [];
  if (u.id <= EARLY_LIMIT) earned.push('early');
  if (Date.now() - new Date(u.created_at).getTime() >= 30 * 24 * 3600 * 1000) earned.push('member_30');
  if (u.followers >= 10) earned.push('followers_10');
  if (u.followers >= 100) earned.push('followers_100');
  if (u.likes >= 10) earned.push('likes_10');
  if (u.likes >= 100) earned.push('likes_100');
  for (const badge of earned) {
    await db.query("insert into user_badges (user_id, badge, source) values ($1, $2, 'auto') on conflict do nothing", [userId, badge]);
  }
}

async function has(userId, badge) {
  const { rows } = await db.query('select 1 from user_badges where user_id = $1 and badge = $2', [userId, badge]);
  return rows.length > 0;
}

module.exports = { CATALOG, info, canGive, nameBadgesSql, allBadgesSql, nameOnly, awardAuto, has, EARLY_LIMIT };
