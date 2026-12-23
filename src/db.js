'use strict';
const { Pool } = require('pg');
const config = require('./config');

let pool = null;

function connectionOptions() {
  let url = config.databaseUrl;
  const local = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url) || /^postgres(ql)?:\/\/\/?[^@]*$/.test(url);
  let ssl = local || process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false };
  // pg lets "sslmode" in the URL override our ssl setting, so strip it.
  try {
    const u = new URL(url);
    if (u.searchParams.has('sslmode')) {
      u.searchParams.delete('sslmode');
      url = u.toString();
    }
  } catch (_) { /* leave the URL as it is */ }
  return { connectionString: url, ssl, max: 8, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 };
}

function getPool() {
  if (!pool) {
    pool = new Pool(connectionOptions());
    pool.on('error', (e) => console.error('[db] idle client error:', e.message));
  }
  return pool;
}

function query(text, params) {
  return getPool().query(text, params);
}

const TABLES = [
  'users', 'groups', 'posts', 'comments', 'likes', 'reports',
  'notifications', 'mod_log', 'banned_words', 'images', 'follows', 'popups', 'popup_seen', 'user_blocks', 'erased_names', 'user_badges', 'poll_options', 'poll_votes', 'group_forwards', 'filter_suggestions',
];

const SCHEMA = `
create table if not exists users (
  id serial primary key,
  username text not null,
  password_hash text not null,
  role text not null default 'user' check (role in ('user','mod','admin')),
  bio text not null default '',
  roblox_name text not null default '',
  avatar_url text,
  banned boolean not null default false,
  ban_reason text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists users_username_lower_idx on users (lower(username));

create table if not exists groups (
  id serial primary key,
  slug text not null unique,
  name text not null,
  description text not null default '',
  created_by integer references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists posts (
  id serial primary key,
  user_id integer not null references users(id) on delete cascade,
  group_id integer references groups(id) on delete cascade,
  body text not null default '',
  image_url text,
  created_at timestamptz not null default now()
);
create index if not exists posts_group_idx on posts (group_id, id desc);
create index if not exists posts_user_idx on posts (user_id, id desc);

create table if not exists comments (
  id serial primary key,
  post_id integer not null references posts(id) on delete cascade,
  user_id integer not null references users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists comments_post_idx on comments (post_id, id);

create table if not exists likes (
  post_id integer not null references posts(id) on delete cascade,
  user_id integer not null references users(id) on delete cascade,
  primary key (post_id, user_id)
);

create table if not exists follows (
  follower_id integer not null references users(id) on delete cascade,
  followee_id integer not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee_idx on follows (followee_id);

create table if not exists reports (
  id serial primary key,
  reporter_id integer not null references users(id) on delete cascade,
  post_id integer references posts(id) on delete cascade,
  comment_id integer references comments(id) on delete cascade,
  reason text not null,
  status text not null default 'open',
  handled_by integer references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists reports_status_idx on reports (status, id);

create table if not exists notifications (
  id serial primary key,
  user_id integer not null references users(id) on delete cascade,
  actor_id integer not null references users(id) on delete cascade,
  type text not null,
  post_id integer references posts(id) on delete cascade,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, id desc);

create table if not exists mod_log (
  id serial primary key,
  actor text not null,
  action text not null,
  target text not null default '',
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists banned_words (word text primary key);

-- a visual-only tag next to the name (on top of the role): 'verified' or 'creator'
alter table users add column if not exists tag text check (tag in ('verified', 'creator'));

-- pinned posts: staff can pin a few posts to the top of the global feed or of a group
alter table posts add column if not exists pinned_at timestamptz;

-- mute: hide their posts and comments from me. block: mute, plus they cannot follow, comment on my posts or notify me
create table if not exists user_blocks (
  user_id integer not null references users(id) on delete cascade,
  target_id integer not null references users(id) on delete cascade,
  kind text not null check (kind in ('mute', 'block')),
  created_at timestamptz not null default now(),
  primary key (user_id, target_id),
  check (user_id <> target_id)
);
create index if not exists user_blocks_target on user_blocks (target_id);

-- badges (this replaces the old single "tag"). source: 'staff' (given by hand), 'auto' (earned), 'discord' (from linking Discord)
create table if not exists user_badges (
  user_id integer not null references users(id) on delete cascade,
  badge text not null,
  source text not null default 'staff',
  granted_by text,
  created_at timestamptz not null default now(),
  primary key (user_id, badge)
);
-- move the old tags over once, then empty the old column so removed badges do not come back
insert into user_badges (user_id, badge, source) select id, tag, 'staff' from users where tag is not null on conflict do nothing;
update users set tag = null where tag is not null;

-- linked Discord account (kept private: only the person and staff can see it)
alter table users add column if not exists discord_id text;
alter table users add column if not exists discord_name text;
alter table users add column if not exists discord_linked_at timestamptz;
create unique index if not exists users_discord_id_idx on users (discord_id) where discord_id is not null;

-- news posts (need the news badge) are copied to the Discord news channel
alter table posts add column if not exists is_news boolean not null default false;

-- polls: the post text is the question
create table if not exists poll_options (
  id serial primary key,
  post_id integer not null references posts(id) on delete cascade,
  text text not null,
  position integer not null
);
create index if not exists poll_options_post on poll_options (post_id);
create table if not exists poll_votes (
  post_id integer not null references posts(id) on delete cascade,
  user_id integer not null references users(id) on delete cascade,
  option_id integer not null references poll_options(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- webhook badge: send the posts of a group to the owner's own Discord channel (address stored encrypted)
create table if not exists group_forwards (
  id serial primary key,
  user_id integer not null references users(id) on delete cascade,
  group_id integer not null references groups(id) on delete cascade,
  webhook text not null,
  hint text not null,
  failures integer not null default 0,
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists group_forwards_group on group_forwards (group_id);

-- words that testers typed into the filter test and the filter did not catch; admins add them or dismiss them
create table if not exists filter_suggestions (
  id serial primary key,
  word text not null unique,
  reports integer not null default 1,
  first_by text not null,
  last_by text not null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);

-- usernames of permanently erased accounts that an admin chose to keep reserved (nobody can register them again)
create table if not exists erased_names (
  name text primary key,
  created_at timestamptz not null default now()
);

-- messages from staff that show up once, in a window, when the person is on the site
create table if not exists popups (
  id serial primary key,
  target_user_id integer references users(id) on delete cascade,
  body text not null,
  created_by integer references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists popup_seen (
  popup_id integer not null references popups(id) on delete cascade,
  user_id integer not null references users(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (popup_id, user_id)
);

create table if not exists images (
  id text primary key,
  mime text not null,
  data bytea not null,
  created_at timestamptz not null default now()
);
`;

const SEED_GROUPS = [
  ['showcase', 'Showcase', 'Show off your builds, circuits and machines.'],
  ['help', 'Help & Questions', 'Stuck on a build? Ask here.'],
  ['ideas', 'Ideas & Suggestions', 'Ideas for the game, or for PostLogic itself.'],
  ['offtopic', 'Off-topic', 'Anything else. Keep it friendly.'],
];

async function migrate() {
  await query(SCHEMA);
  // Supabase exposes every table in the "public" schema through its public Data API.
  // Turning on row level security (with no policies) shuts that door. Our server connects as
  // the table owner, which is not affected by it.
  for (const t of TABLES) {
    await query(`alter table ${t} enable row level security`);
  }
  const { rows } = await query('select count(*)::int as n from groups');
  if (rows[0].n === 0) {
    for (const [slug, name, description] of SEED_GROUPS) {
      await query(
        'insert into groups (slug, name, description) values ($1, $2, $3) on conflict (slug) do nothing',
        [slug, name, description]
      );
    }
  }
  if (config.adminUsernames.length) {
    await query("update users set role = 'admin' where lower(username) = any($1) and role <> 'admin'", [config.adminUsernames]);
  }
}

async function close() {
  if (pool) await pool.end();
}

module.exports = { query, migrate, close };
