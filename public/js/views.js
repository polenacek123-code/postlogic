import { api, prepareImage } from './api.js';
import { h, icon, avatar, roleBadge, timeEl, timeAgo, toast, askText, confirmBox, append, openDialog } from './ui.js';
import { renderRich } from './richtext.js';
import { state, isStaff, refreshNav, userHref, GAME_URL, pictureLockText } from './state.js';
import { postCard, feedList, composer, reportDialog, colorSwatchBar, emojiPicker, popupDialog } from './components.js';
import { LINK_SECTIONS, SECRET_SENTENCE, POSTLOGIC_DISCORD } from './links.js';

let reroute = () => {};
let afterAuth = async () => {};
export function init(opts) { reroute = opts.reroute; afterAuth = opts.afterAuth; }

const sameUser = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

const pageHead = (title, sub, right) =>
  h('div', { class: 'page-head' },
    h('div', { class: 'head-row' }, h('h1', {}, title), right || null),
    sub ? h('p', {}, sub) : null);

const needLoginView = (view, title, text) => {
  view.append(pageHead(title), h('div', { class: 'empty' },
    h('strong', {}, text),
    h('p', {}, h('a', { class: 'btn', href: '#/login' }, 'Log in'), ' ', h('a', { class: 'btn ghost', href: '#/register' }, 'Sign up'))));
};

const loggedOutBanner = () =>
  h('div', { class: 'section' },
    h('strong', {}, 'Join the conversation. '),
    'Sign up to post, comment and like. ',
    h('span', { class: 'row-actions' }, h('a', { class: 'btn small', href: '#/register' }, 'Sign up'), h('a', { class: 'btn small ghost', href: '#/login' }, 'Log in')));

// ---------- home / following / global ----------
const userRow = (u) =>
  h('a', { class: 'list-item', href: userHref(u.username) },
    avatar(u, 'md'),
    h('div', { class: 'grow' },
      h('div', {}, h('span', { class: 'title' }, '@' + u.username), ' ', roleBadge(u.role, u.badges)),
      u.bio ? h('div', { class: 'sub' }, u.bio) : null));

function homeView(scope) {
  const TEXT = {
    all: ['Home', 'Everything happening on PostLogic, newest first.'],
    following: ['Following', 'Posts from the people you follow.'],
    global: ['Global', 'Posts that are not in any group.'],
  };
  return async (view) => {
    if (scope === 'following' && !state.me) return needLoginView(view, 'Following', 'Log in to see posts from people you follow.');
    const [title, sub] = TEXT[scope];
    document.title = title + ' - PostLogic';
    const feed = feedList({
      query: scope === 'all' ? {} : { scope },
      emptyTitle: scope === 'following' ? 'Nothing from people you follow yet' : 'No posts yet',
      emptyText: scope === 'following'
        ? 'Follow people to see their posts here. Use Search to find them.'
        : state.me ? 'Write the first one above.' : 'Sign up and write the first one.',
      accepts: (p) => scope === 'all' || (scope === 'global' && !p.group),
    });
    const tab = (key, href, label) => h('a', { class: 'tab' + (scope === key ? ' active' : ''), href }, label);
    view.append(
      pageHead(title, sub),
      h('div', { class: 'tabs' },
        tab('all', '#/', 'All posts'),
        state.me ? tab('following', '#/following', 'Following') : null,
        tab('global', '#/global', 'Global only')),
      state.me ? composer({ pickGroup: true, onPosted: feed.prepend }) : loggedOutBanner(),
      feed.el);
    await feed.load();
  };
}

// ---------- groups ----------
async function groupsView(view) {
  document.title = 'Groups - PostLogic';
  const list = h('div', {});
  const draw = async () => {
    const { groups } = await api('GET', '/groups');
    state.groups = groups;
    refreshNav();
    list.replaceChildren(...groups.map((g) =>
      h('a', { class: 'list-item', href: '#/g/' + g.slug },
        h('div', { class: 'grow' },
          h('div', { class: 'title' }, g.name),
          g.description ? h('div', { class: 'sub' }, g.description) : null,
          h('div', { class: 'sub' }, `${g.posts} post${g.posts === 1 ? '' : 's'}` + (g.creator ? ` \u00b7 by @${g.creator}` : ''))))));
  };
  view.append(pageHead('Groups', 'Pick a topic, or post in Global when it does not fit anywhere.'));
  if (state.me && state.canCreateGroups) {
    const name = h('input', { class: 'input', maxlength: '30', placeholder: 'New group name', 'aria-label': 'Group name' });
    const desc = h('input', { class: 'input', maxlength: '160', placeholder: 'What is it about? (optional)', 'aria-label': 'Group description' });
    const form = h('form', { class: 'inline-form', onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { slug } = await api('POST', '/groups', { name: name.value, description: desc.value });
        toast('Group created');
        location.hash = '#/g/' + slug;
      } catch (err) { toast(err.message, 'error'); }
    } }, name, desc, h('button', { class: 'btn', type: 'submit' }, 'Create group'));
    view.append(form);
  }
  view.append(list);
  await draw();
}

async function groupView(view, [slug]) {
  const { group } = await api('GET', '/groups/' + encodeURIComponent(slug));
  document.title = group.name + ' - PostLogic';
  const feed = feedList({
    query: { group: group.slug },
    emptyTitle: `Nothing in ${group.name} yet`,
    emptyText: 'Start the conversation.',
  });
  const del = state.me && state.me.role === 'admin'
    ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => {
      const ok = await confirmBox({ title: `Delete ${group.name}?`, message: `This also deletes all ${group.posts} post(s) in it. This can't be undone.`, confirmLabel: 'Delete group', danger: true });
      if (!ok) return;
      try {
        await api('DELETE', '/groups/' + group.slug);
        toast('Group deleted');
        location.hash = '#/groups';
      } catch (e) { toast(e.message, 'error'); }
    } }, 'Delete group')
    : null;
  view.append(
    pageHead(group.name, group.description || null, del),
    state.me ? composer({ group, onPosted: feed.prepend }) : loggedOutBanner(),
    feed.el);
  await feed.load();
}

// ---------- single post + comments ----------
function commentItem(c, onDeleted) {
  const me = state.me;
  const mine = me && sameUser(me.username, c.author.username);
  const row = h('div', { class: 'comment' },
    h('a', { href: userHref(c.author.username), 'aria-label': c.author.username }, avatar(c.author, 'md')),
    h('div', { class: 'post-main' },
      h('div', { class: 'post-head' },
        h('a', { class: 'author', href: userHref(c.author.username) }, c.author.username),
        roleBadge(c.author.role, c.author.badges),
        h('span', { class: 'time' }, timeEl(c.created_at))),
      h('div', { class: 'post-body' }, renderRich(c.body)),
      me ? h('div', { class: 'post-actions' },
        !mine ? h('button', { class: 'act', type: 'button', onclick: () => reportDialog({ comment_id: c.id }) }, icon('flag'), 'Report') : null,
        mine || isStaff(me) ? h('button', { class: 'act danger', type: 'button', onclick: async () => {
          const ok = await confirmBox({ title: 'Delete this comment?', confirmLabel: 'Delete', danger: true });
          if (!ok) return;
          try { await api('DELETE', '/comments/' + c.id); row.remove(); if (onDeleted) onDeleted(); toast('Comment deleted'); } catch (e) { toast(e.message, 'error'); }
        } }, icon('trash'), 'Delete') : null) : null));
  return row;
}

async function postView(view, [id]) {
  const { post } = await api('GET', '/posts/' + id);
  document.title = `${post.author.username}: ${post.body.slice(0, 40) || 'picture'} - PostLogic`;
  const { comments } = await api('GET', `/posts/${id}/comments`);
  const list = h('div', {});
  const emptyNote = h('div', { class: 'empty' }, 'No comments yet.');
  const sync = () => { emptyNote.hidden = !!list.children.length; };
  comments.forEach((c) => list.append(commentItem(c, sync)));

  let form = h('div', { class: 'section hint' }, h('a', { href: '#/login' }, 'Log in'), ' to comment.');
  if (state.me) {
    const input = h('textarea', { class: 'input', rows: '2', maxlength: '500', placeholder: 'Write a comment...', 'aria-label': 'Write a comment' });
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Reply');
    const emojis = emojiPicker(input);
    form = h('form', { class: 'comment-form', onsubmit: async (e) => {
      e.preventDefault();
      if (!input.value.trim()) return;
      btn.disabled = true;
      try {
        const { comment } = await api('POST', `/posts/${id}/comments`, { body: input.value });
        list.append(commentItem(comment, sync));
        input.value = '';
        sync();
      } catch (err) { toast(err.message, 'error'); } finally { btn.disabled = false; }
    } }, avatar(state.me, 'md'), h('div', { class: 'grow' }, input), emojis.button, btn, emojis.panel);
  }
  view.append(
    h('a', { class: 'back', href: post.group ? '#/g/' + post.group.slug : '#/' }, icon('back'), post.group ? post.group.name : 'Home'),
    postCard(post, { detail: true, onDeleted: () => { location.hash = '#/'; } }),
    form, list, emptyNote);
  sync();
}

// ---------- profiles ----------
export async function banUser(name) {
  const r = await askText({
    title: `Ban @${name}?`,
    message: 'They will be logged out and cannot log back in. They will see the reason you write here.',
    label: 'Reason', placeholder: 'Reason the person will see',
    confirmLabel: 'Ban', danger: true, maxlength: 200, required: true,
    checkbox: 'Also delete all their posts and comments',
  });
  if (!r) return false;
  try {
    await api('POST', '/mod/ban', { username: name, reason: r.value, purge: r.checked });
    toast(`@${name} is banned`);
    return true;
  } catch (e) { toast(e.message, 'error'); return false; }
}

// Permanent ban (admins, banned accounts only): the account and everything it made is wiped.
export async function eraseUser(name) {
  const r = await askText({
    title: `Erase @${name} for good?`,
    message: 'This permanently deletes the account and all its posts, comments, likes, follows and pictures. It cannot be undone. Use it for test accounts and really bad accounts. To confirm, type the username below.',
    label: `Type ${name} to confirm`, placeholder: name,
    confirmLabel: 'Erase permanently', danger: true, maxlength: 20, required: true,
    checkbox: 'Keep the name reserved so nobody can register it again',
  });
  if (!r) return false;
  try {
    await api('POST', '/admin/erase', { username: name, confirm: r.value, reserve: !!r.checked });
    toast(`@${name} was erased`);
    return true;
  } catch (e) { toast(e.message, 'error'); return false; }
}

export async function unbanUser(name) {
  try { await api('POST', '/mod/unban', { username: name }); toast(`@${name} is unbanned`); return true; } catch (e) { toast(e.message, 'error'); return false; }
}

async function setRelation(name, kind) {
  try {
    await api('POST', `/users/${encodeURIComponent(name)}/relation`, { kind });
    toast(kind === 'block' ? `@${name} is blocked` : kind === 'mute' ? `@${name} is muted` : 'Done');
    return true;
  } catch (e) { toast(e.message, 'error'); return false; }
}

// Mute / block buttons on someone else's profile. Moderators and admins cannot be blocked, only muted.
function relationButtons(user) {
  const canBlock = user.role === 'user';
  const out = [];
  if (user.relation === 'block') {
    out.push(h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await setRelation(user.username, null)) reroute(); } }, 'Unblock'));
    return out;
  }
  out.push(user.relation === 'mute'
    ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await setRelation(user.username, null)) reroute(); } }, 'Unmute')
    : h('button', { class: 'btn ghost small', type: 'button', title: 'Hide their posts and comments from you', onclick: async () => { if (await setRelation(user.username, 'mute')) reroute(); } }, 'Mute'));
  if (canBlock) {
    out.push(h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
      const ok = await confirmBox({ title: `Block @${user.username}?`, message: 'You will not see their posts or comments, and they cannot follow you or comment on your posts. They will not get a message about it. They can still see your public posts.', confirmLabel: 'Block', danger: true });
      if (ok && await setRelation(user.username, 'block')) reroute();
    } }, 'Block'));
  }
  return out;
}

async function profileView(view, [name]) {
  const { user } = await api('GET', '/users/' + encodeURIComponent(name));
  document.title = `@${user.username} - PostLogic`;
  const me = state.me;
  const isMe = me && sameUser(me.username, user.username);
  const canModerate = isStaff(me) && !isMe && user.role !== 'admin' && (user.role !== 'mod' || me.role === 'admin');
  const feed = feedList({ query: { user: user.username }, emptyTitle: `@${user.username} has not posted yet`, emptyText: '' });

  const followersEl = h('b', {}, String(user.followers));
  const followersLabel = document.createTextNode(user.followers === 1 ? ' follower' : ' followers');
  const plural = (n, one, many) => (n === 1 ? one : many);
  let followBtn = null;
  if (me && !isMe && !user.banned) {
    followBtn = h('button', { type: 'button' });
    const draw = () => {
      followBtn.className = 'btn small' + (user.followed_by_me ? ' ghost' : '');
      followBtn.textContent = user.followed_by_me ? 'Following' : 'Follow';
      followBtn.setAttribute('aria-pressed', String(user.followed_by_me));
    };
    draw();
    followBtn.addEventListener('click', async () => {
      followBtn.disabled = true;
      try {
        const r = await api(user.followed_by_me ? 'DELETE' : 'POST', `/users/${encodeURIComponent(user.username)}/follow`);
        user.followed_by_me = r.following;
        followersEl.textContent = String(r.followers);
        followersLabel.textContent = plural(r.followers, ' follower', ' followers');
        draw();
      } catch (e) { toast(e.message, 'error'); } finally { followBtn.disabled = false; }
    });
  } else if (!me && !isMe && !user.banned) {
    followBtn = h('a', { class: 'btn small', href: '#/login' }, 'Follow');
  }

  view.append(
    h('div', { class: 'profile-head' },
      avatar(user, 'lg'),
      h('div', { class: 'profile-info' },
        h('h1', {}, '@' + user.username, roleBadge(user.role, (user.badges || []).map((b) => b.id)), user.banned ? h('span', { class: 'badge banned' }, 'BANNED') : null),
        h('div', { class: 'profile-meta' },
          user.roblox_name ? h('span', {}, 'Roblox: ', h('b', {}, user.roblox_name)) : null,
          h('span', {}, 'Joined ' + new Date(user.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
          h('span', { class: 'stat' }, h('b', {}, String(user.posts)), plural(user.posts, ' post', ' posts')),
          h('a', { class: 'stat', href: userHref(user.username) + '/followers' }, followersEl, followersLabel),
          h('a', { class: 'stat', href: userHref(user.username) + '/following' }, h('b', {}, String(user.following)), ' following'),
          h('span', { class: 'stat' }, h('b', {}, String(user.likes_received)), plural(user.likes_received, ' like', ' likes'))),
        user.bio ? h('p', { class: 'profile-bio' }, user.bio) : null,
        user.badges && user.badges.length ? h('ul', { class: 'badge-list', 'aria-label': 'Badges' }, ...user.badges.map((b) =>
          h('li', {}, h('span', { class: 'badge ' + (b.kind === 'auto' ? 'b-auto' : 'b-' + b.id), title: b.label }, b.short), h('span', { class: 'desc' }, b.desc)))) : null,
        user.relation ? h('p', { class: 'hint' }, user.relation === 'block'
          ? 'You blocked @' + user.username + '. They cannot follow you or comment on your posts, and you do not see their posts or comments.'
          : 'You muted @' + user.username + '. Their posts and comments are hidden from you and you get no notifications from them. They are not told.') : null,
        h('div', { class: 'profile-actions' },
          followBtn,
          isMe ? h('a', { class: 'btn ghost small', href: '#/settings' }, 'Edit profile') : null,
          ...(me && !isMe ? relationButtons(user) : []),
          canModerate && !user.banned ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => { if (await banUser(user.username)) reroute(); } }, 'Ban user') : null,
          canModerate && user.banned ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await unbanUser(user.username)) reroute(); } }, 'Unban user') : null,
          canModerate && user.banned && me.role === 'admin' ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => { if (await eraseUser(user.username)) location.hash = '#/'; } }, 'Erase permanently') : null))),
    feed.el);
  await feed.load();
}

// ---------- settings ----------
const DISCORD_RESULT = {
  linked: ['Discord linked. You now have the Verified badge.', ''],
  linked_norole: ['Discord linked and you have the Verified badge. Join the PostLogic Discord server, then press "Get the server role".', ''],
  cancelled: ['Linking was cancelled.', 'error'],
  state: ['That link expired. Press "Link Discord" again.', 'error'],
  login: ['Log in first, then press "Link Discord" again.', 'error'],
  failed: ['Discord did not answer. Try again in a minute.', 'error'],
  taken: ['That Discord account is already linked to another PostLogic account.', 'error'],
  off: ['Linking Discord is not set up on this site.', 'error'],
};

// ---------- settings: Discord ----------
function discordSection() {
  const box = h('div', {});
  const draw = () => {
    const d = state.discord;
    if (!d.enabled && !d.linked) { box.replaceChildren(h('p', { class: 'hint' }, 'Linking Discord is not set up on this site.')); return; }
    if (d.linked) {
      box.replaceChildren(
        h('div', { class: 'linked-line' }, 'Linked to ', h('b', {}, d.name || 'your Discord account'), h('span', { class: 'badge b-verified' }, '\u2713 VERIFIED')),
        h('p', { class: 'hint' }, 'Staff can see the name of your linked Discord account. Linked accounts can add pictures right away.'),
        h('div', { class: 'row-actions' },
          d.roleEnabled ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
            try { await api('POST', '/discord/role', {}); toast('You have the role on the Discord server'); } catch (e) { toast(e.message, 'error'); }
          } }, 'Get the server role') : null,
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
            if (!(await confirmBox({ title: 'Unlink Discord?', message: 'You lose the Verified badge that linking gave you (a badge from the team stays).', confirmLabel: 'Unlink' }))) return;
            try { await api('POST', '/discord/unlink', {}); state.discord = { ...state.discord, linked: false, name: null }; await refreshAfterLink(); toast('Discord unlinked'); } catch (e) { toast(e.message, 'error'); }
          } }, 'Unlink')));
    } else {
      box.replaceChildren(
        h('p', { class: 'hint' }, 'Link your Discord account to get the Verified badge, add pictures right away' + (d.roleEnabled ? ' and get the Verified role on the PostLogic server.' : '.') + ' Discord tells us who you are, so we never see your Discord password.'),
        h('button', { class: 'btn', type: 'button', onclick: async (e) => {
          e.target.disabled = true;
          try { const { url } = await api('GET', '/discord/start'); location.href = url; } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
        } }, 'Link Discord'));
    }
  };
  draw();
  async function refreshAfterLink() {
    const me = await api('GET', '/me');
    state.me = me.user; state.discord = me.discord; state.can = me.can;
    state.picturesLockedUntil = me.picturesLockedUntil ? new Date(me.picturesLockedUntil) : null;
    refreshNav();
    draw();
  }
  return box;
}

// ---------- settings: send a group's posts to a Discord channel (Webhook badge) ----------
function forwardSection() {
  const box = h('div', {});
  const draw = async () => {
    let data;
    try { data = await api('GET', '/me/forwards'); } catch (e) { box.replaceChildren(h('p', { class: 'form-error' }, e.message)); return; }
    const hook = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'https://discord.com/api/webhooks/...', 'aria-label': 'Discord webhook address' });
    const sel = h('select', { class: 'input', 'aria-label': 'Group' }, h('option', { value: '' }, 'Pick a group'), ...state.groups.map((g) => h('option', { value: g.slug }, g.name)));
    const err = h('p', { class: 'form-error', role: 'alert' });
    const form = h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      try { await api('POST', '/me/forwards', { webhook: hook.value.trim(), group: sel.value }); toast('Connected. A test message was sent.'); draw(); } catch (x) { err.textContent = x.message; }
    } },
    h('label', { class: 'field' }, 'Webhook address (kept secret, you will not see it again)', hook),
    h('label', { class: 'field' }, 'Group', sel),
    err,
    h('button', { class: 'btn', type: 'submit' }, 'Connect'));
    box.replaceChildren(
      h('p', { class: 'hint' }, 'Every new post in the group you pick is also sent to your Discord channel. Make a webhook in Discord under Channel settings > Integrations > Webhooks, and paste its address here. Only posts are sent, not comments.'),
      ...data.forwards.map((f) => h('div', { class: 'forward-row' },
        h('div', {}, h('b', {}, f.group.name), ' ', h('span', { class: 'hint' }, f.hint), f.disabled ? h('div', { class: 'off' }, 'Switched off because Discord did not accept it. Remove it and connect again.') : null),
        h('div', { class: 'row-actions' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { await api('POST', `/me/forwards/${f.id}/test`, {}); toast('Test message sent'); draw(); } catch (e) { toast(e.message, 'error'); } } }, 'Send a test'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
            if (!(await confirmBox({ title: 'Remove this connection?', message: 'Posts from ' + f.group.name + ' will no longer be sent to Discord.', confirmLabel: 'Remove' }))) return;
            try { await api('DELETE', '/me/forwards/' + f.id); draw(); } catch (e) { toast(e.message, 'error'); }
          } }, 'Remove')))),
      data.forwards.length < data.max ? form : h('p', { class: 'hint' }, `You can connect ${data.max} groups. Remove one to add another.`));
  };
  draw();
  return box;
}

// ---------- settings: tools for accounts with the Test badge ----------
function filterTestSection() {
  const input = h('input', { class: 'input', maxlength: '40', placeholder: 'Type a word or phrase, press Enter', 'aria-label': 'Word to test', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
  const note = h('p', { class: 'hint', role: 'status' });
  const missed = h('div', { class: 'word-chips test-chips' });
  const missedBox = h('div', { hidden: true }, h('p', { class: 'hint' }, 'Not filtered. The admins were told to add these:'), missed);
  const sent = new Set();
  const form = h('form', { class: 'inline-form', onsubmit: async (e) => {
    e.preventDefault();
    const word = input.value.trim();
    if (!word) return;
    input.value = '';
    note.classList.remove('bad');
    try {
      const r = await api('POST', '/me/filter-test', { word });
      if (r.blocked) {
        note.textContent = `"${word}" is filtered, so it was deleted.`;
      } else {
        note.textContent = `"${word}" is NOT filtered. Sent to the admins as a word to add.`;
        const key = word.toLowerCase();
        if (!sent.has(key)) { sent.add(key); missed.append(h('button', { type: 'button', disabled: true }, word)); }
        missedBox.hidden = false;
      }
    } catch (err) { note.textContent = err.message; note.classList.add('bad'); }
    input.focus();
  } }, input, h('button', { class: 'btn', type: 'submit' }, 'Test'));
  return h('div', {},
    h('p', { class: 'hint' }, 'Type a word and press Enter. If the filter catches it, the word is deleted. If it does not, it is sent to the admins so they can add it. You can test as many as you like.'),
    form, note, missedBox);
}

function testPopupSection() {
  const ta = h('textarea', { class: 'input', rows: '4', maxlength: '1000', placeholder: 'Write a test message. Try @mentions, https:// links and colours (select words and click a colour dot).', 'aria-label': 'Test pop-up text' });
  const counter = h('span', { class: 'hint' });
  const err = h('p', { class: 'form-error', role: 'alert' });
  const update = () => { counter.textContent = `${Array.from(ta.value).length} / 1000`; };
  ta.addEventListener('input', update);
  update();
  const emojis = emojiPicker(ta, update);
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Show it to me');
  return h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (!ta.value.trim()) { err.textContent = 'Write the message first.'; return; }
    btn.disabled = true;
    try {
      const { popup } = await api('POST', '/me/test-popup', { body: ta.value });
      await popupDialog(popup);
    } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  } },
  h('p', { class: 'hint' }, 'Opens a pop-up window for you only, exactly like the real ones. It is not saved and nobody else sees it.'),
  ta, h('div', { class: 'composer-bar' }, colorSwatchBar(ta, update), emojis.button, counter), emojis.panel, err, btn);
}

async function settingsView(view, _params, query) {
  if (!state.me) return needLoginView(view, 'Settings', 'Log in to change your settings.');
  document.title = 'Settings - PostLogic';
  if (query && query.get && query.get('discord') && DISCORD_RESULT[query.get('discord')]) {
    const [text, kind] = DISCORD_RESULT[query.get('discord')];
    toast(text, kind || undefined);
    history.replaceState(null, '', '#/settings');
    await api('GET', '/me').then((me) => { state.me = me.user; state.discord = me.discord; state.can = me.can; state.picturesLockedUntil = me.picturesLockedUntil ? new Date(me.picturesLockedUntil) : null; refreshNav(); }).catch(() => {});
  }
  const { user } = await api('GET', '/users/' + encodeURIComponent(state.me.username));

  const avatarBox = h('div', { class: 'row-actions' });
  const drawAvatar = () => {
    avatarBox.replaceChildren(avatar({ username: user.username, avatar_url: user.avatar_url }, 'lg'));
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      try {
        const img = await prepareImage(file.files[0], { max: 256, square: true });
        const { url } = await api('POST', '/upload', { data: img.base64 });
        await api('PATCH', '/me', { avatar_url: url });
        user.avatar_url = url;
        state.me.avatar_url = url;
        toast('Picture updated');
        drawAvatar();
        refreshNav();
      } catch (e) { toast(e.message, 'error'); }
    });
    append(avatarBox, [file,
      state.imagesEnabled ? h('button', { class: 'btn ghost small' + (pictureLockText() ? ' locked' : ''), type: 'button', title: pictureLockText() || null, onclick: () => { const lock = pictureLockText(); if (lock) toast(lock); else file.click(); } }, 'Change picture') : null,
      user.avatar_url ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        try { await api('PATCH', '/me', { avatar_url: null }); user.avatar_url = null; state.me.avatar_url = null; drawAvatar(); refreshNav(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Remove') : null]);
  };
  drawAvatar();

  const bio = h('textarea', { class: 'input', rows: '3', maxlength: '200', value: user.bio });
  const rn = h('input', { class: 'input', maxlength: '20', value: user.roblox_name, placeholder: 'Optional' });
  const profileErr = h('p', { class: 'form-error', role: 'alert' });
  const profileForm = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    profileErr.textContent = '';
    try {
      await api('PATCH', '/me', { bio: bio.value, roblox_name: rn.value });
      toast('Profile saved');
    } catch (err) { profileErr.textContent = err.message; }
  } },
  h('label', { class: 'field' }, 'Bio', bio),
  h('label', { class: 'field' }, 'Roblox username', rn),
  profileErr,
  h('button', { class: 'btn', type: 'submit' }, 'Save profile'));

  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const next = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: '8' });
  const pwErr = h('p', { class: 'form-error', role: 'alert' });
  const pwForm = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    pwErr.textContent = '';
    try {
      await api('POST', '/me/password', { current: cur.value, next: next.value });
      cur.value = ''; next.value = '';
      toast('Password changed');
    } catch (err) { pwErr.textContent = err.message; }
  } },
  h('label', { class: 'field' }, 'Current password', cur),
  h('label', { class: 'field' }, 'New password (at least 8 characters)', next),
  pwErr,
  h('button', { class: 'btn', type: 'submit' }, 'Change password'));

  const blockList = h('div', {});
  const drawBlocks = async () => {
    const { users } = await api('GET', '/me/blocks');
    blockList.replaceChildren(...(users.length ? users.map((u) => h('div', { class: 'list-item' },
      avatar(u, 'md'),
      h('div', { class: 'grow' }, h('a', { class: 'title', href: userHref(u.username) }, '@' + u.username), h('div', { class: 'sub' }, u.kind === 'block' ? 'Blocked' : 'Muted')),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await setRelation(u.username, null)) drawBlocks(); } }, u.kind === 'block' ? 'Unblock' : 'Unmute')))
      : [h('p', { class: 'hint' }, 'You have not muted or blocked anyone. You can do it from a person\'s profile.')]));
  };

  const delPw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Your password' });
  const delErr = h('p', { class: 'form-error', role: 'alert' });
  const delForm = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    delErr.textContent = '';
    if (!delPw.value) { delErr.textContent = 'Type your password to confirm.'; return; }
    const ok = await confirmBox({ title: 'Delete your account?', message: 'Your account, posts, comments, likes and pictures will be deleted for good. This cannot be undone, and the name becomes free for anyone.', confirmLabel: 'Delete everything', danger: true });
    if (!ok) return;
    try {
      await api('POST', '/me/delete', { password: delPw.value });
      toast('Your account was deleted');
      await afterAuth();
    } catch (err) { delErr.textContent = err.message; }
  } },
  h('p', { class: 'hint' }, 'This deletes your account, posts, comments, likes and pictures for good.'),
  h('label', { class: 'field' }, 'Your password', delPw),
  delErr,
  h('button', { class: 'btn danger', type: 'submit' }, 'Delete my account'));

  append(view, [
    pageHead('Settings'),
    h('div', { class: 'section' }, h('h2', {}, 'Profile picture'), avatarBox, pictureLockText() ? h('p', { class: 'hint' }, pictureLockText()) : null),
    h('div', { class: 'section' }, h('h2', {}, 'Profile'), profileForm),
    h('div', { class: 'section' }, h('h2', {}, 'Discord'), discordSection()),
    state.can && state.can.forward ? h('div', { class: 'section' }, h('h2', {}, 'Send a group to Discord'), forwardSection()) : null,
    state.can && state.can.test ? h('div', { class: 'section' }, h('h2', {}, 'Test the word filter'), filterTestSection()) : null,
    state.can && state.can.test ? h('div', { class: 'section' }, h('h2', {}, 'Test a pop-up'), testPopupSection()) : null,
    h('div', { class: 'section' }, h('h2', {}, 'Password'), pwForm),
    h('div', { class: 'section' }, h('h2', {}, 'Muted and blocked'), blockList),
    h('div', { class: 'section' }, h('h2', {}, 'Delete account'), delForm)]);
  await drawBlocks();
}

// ---------- notifications ----------
async function notificationsView(view) {
  if (!state.me) return needLoginView(view, 'Notifications', 'Log in to see your notifications.');
  document.title = 'Notifications - PostLogic';
  const { notifications } = await api('GET', '/notifications');
  view.append(pageHead('Notifications'));
  if (!notifications.length) {
    view.append(h('div', { class: 'empty' }, h('strong', {}, 'Nothing yet'), 'You will see @mentions, new followers and comments on your posts here.'));
  }
  for (const n of notifications) {
    const what = n.type === 'mention' ? ' mentioned you' : n.type === 'follow' ? ' started following you' : ' commented on your post';
    view.append(h('a', { class: 'list-item' + (n.read ? '' : ' unread'), href: n.post_id ? '#/post/' + n.post_id : userHref(n.actor) },
      avatar({ username: n.actor }, 'md'),
      h('div', { class: 'grow' },
        h('div', {}, h('span', { class: 'title' }, '@' + n.actor), what),
        h('div', { class: 'sub' }, timeAgo(n.created_at)))));
  }
  if (state.unread) {
    api('POST', '/notifications/read', {}).then(() => { state.unread = 0; refreshNav(); }).catch(() => {});
  }
}

// ---------- followers / following ----------
async function followsView(view, [name, type]) {
  const { users } = await api('GET', `/users/${encodeURIComponent(name)}/follows?type=${type}`);
  const label = type === 'followers' ? 'Followers' : 'Following';
  document.title = `${label} of @${name} - PostLogic`;
  view.append(
    h('a', { class: 'back', href: userHref(name) }, icon('back'), '@' + name),
    pageHead(label, type === 'followers' ? `People who follow @${name}.` : `People @${name} follows.`));
  if (!users.length) view.append(h('div', { class: 'empty' }, h('strong', {}, 'Nobody yet'), type === 'followers' ? 'No followers so far.' : 'Not following anyone yet.'));
  for (const u of users) view.append(userRow(u));
}

// ---------- search ----------
async function searchView(view, _params, query) {
  const q = (query.get('q') || '').trim();
  document.title = (q ? `Search: ${q}` : 'Search') + ' - PostLogic';
  const input = h('input', { class: 'input', type: 'search', maxlength: '50', value: q, placeholder: 'Search posts, people and groups', 'aria-label': 'Search' });
  view.append(
    pageHead('Search'),
    h('form', { class: 'inline-form', onsubmit: (e) => {
      e.preventDefault();
      const next = input.value.trim();
      if (next) location.hash = '#/search?q=' + encodeURIComponent(next);
    } }, input, h('button', { class: 'btn', type: 'submit' }, 'Search')));
  if (q.length < 2) {
    view.append(h('div', { class: 'empty' }, h('strong', {}, 'Find posts, people and groups'), 'Type at least 2 letters. Try a username, a group name or a word from a post.'));
    return;
  }
  const { users, groups } = await api('GET', '/search?q=' + encodeURIComponent(q));
  if (users.length) view.append(h('div', { class: 'section' }, h('h2', {}, 'People')), ...users.map(userRow));
  if (groups.length) {
    view.append(h('div', { class: 'section' }, h('h2', {}, 'Groups')),
      ...groups.map((g) => h('a', { class: 'list-item', href: '#/g/' + g.slug },
        h('div', { class: 'grow' }, h('div', { class: 'title' }, g.name), g.description ? h('div', { class: 'sub' }, g.description) : null))));
  }
  const feed = feedList({ query: { q }, emptyTitle: 'No posts found', emptyText: 'Try different words.' });
  view.append(h('div', { class: 'section' }, h('h2', {}, 'Posts')), feed.el);
  await feed.load();
}

// ---------- login / register ----------
function authView(mode) {
  return async (view) => {
    document.title = (mode === 'login' ? 'Log in' : 'Sign up') + ' - PostLogic';
    if (state.me) { location.hash = '#/'; return; }
    const user = h('input', { class: 'input', autocomplete: 'username', maxlength: '20', required: true, autocapitalize: 'none', spellcheck: 'false' });
    const pass = h('input', { class: 'input', type: 'password', required: true, autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: mode === 'login' ? null : '8' });
    const err = h('p', { class: 'form-error', role: 'alert' });
    const btn = h('button', { class: 'btn', type: 'submit' }, mode === 'login' ? 'Log in' : 'Create account');
    const form = h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      try {
        await api('POST', mode === 'login' ? '/login' : '/register', { username: user.value, password: pass.value });
        await afterAuth();
      } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
    } },
    h('label', { class: 'field' }, 'Username', user),
    h('label', { class: 'field' }, mode === 'login' ? 'Password' : 'Password (at least 8 characters)', pass),
    err, btn,
    mode === 'login' ? null : h('p', { class: 'hint' }, 'By creating an account you agree to the ', h('a', { href: '#/about', target: '_blank', rel: 'noopener' }, 'rules and terms'), '.'),
    mode === 'login'
      ? h('p', { class: 'hint' }, 'New here? ', h('a', { href: '#/register' }, 'Create an account'))
      : h('p', { class: 'hint' }, 'Usernames are 3-20 letters, numbers or underscores. Already have an account? ', h('a', { href: '#/login' }, 'Log in')));
    view.append(pageHead(mode === 'login' ? 'Log in' : 'Join PostLogic', mode === 'login' ? null : 'Free, and you only need a username and password.'), form);
    user.focus();
  };
}

// ---------- rules and terms ----------
const li = (...kids) => h('li', {}, ...kids);

async function rulesView(view) {
  document.title = 'Rules and terms - PostLogic';
  const section = (title, ...kids) => h('div', { class: 'section legal' }, h('h2', {}, title), ...kids);
  view.append(
    pageHead('Rules and terms', 'The rules everyone follows on PostLogic, and the terms of using the site.'),

    section('The short version',
      h('p', {}, 'PostLogic is a community site for players of ', h('a', { href: GAME_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Build Logic'), ' on Roblox. Share your builds, ask for help and meet other builders. Be kind, keep it safe for everyone, do not cheat the site, and do not pretend to be someone you are not. If you break the rules, a post can be deleted or an account can be banned.')),

    section('Rules for everyone',
      h('h3', {}, 'Be kind and keep it safe'),
      h('ul', {},
        li('No bullying, hate or harassment, and no threats.'),
        li('Keep it appropriate for all ages. No adult, violent, gross or scary content, in words or in pictures.'),
        li('No harmful images. That includes shock pictures, gore, nudity and anything meant to upset people.'),
        li('Do not share other people\'s private details (real names, addresses, school, photos, accounts) and do not ask for yours to be shared.'),
        li('Do not say bad things on purpose: slurs, swearing aimed at people, or content that is only there to offend.')),
      h('h3', {}, 'Be honest'),
      h('ul', {},
        li('No scamming. That means no fake giveaways, no "free Robux", no asking for passwords, codes or items, and no tricking people into clicking links.'),
        li('No advertising. Do not promote other sites (sites about build logic are approved, only random sites for example shops are not allowed to advertise), servers, channels or products, and do not post invite links to get people to join something. Sharing your own Build Logic builds and tools is fine. The Links page is where community sites are listed.'),
        li('Do not pretend to be someone else. That means no copying another person\'s name or picture to fool people, and no pretending to be a known builder or creator.'),
        li('Do not pretend to be an admin or a moderator, or to have powers you do not have. Messages like "I will ban you on my main account" or "I am staff, do what I say" are against the rules, even as a joke.'),
        li('Badges are given by the team or earned by the site itself. Do not fake one, for example by writing "verified" or "news" into your username, bio or posts to look official.'),
        li('Polls and their options follow the same rules as posts. Do not use a poll to bully, harass, or collect personal information.')),
      h('h3', {}, 'Play fair with the site'),
      h('ul', {},
        li('Do not bypass the word filter. Writing a blocked word with extra symbols, spaces or odd spelling counts as using it.'),
        li('Do not try to run scripts or code through PostLogic. Posts and comments are only text, so nothing you write is ever run. Posts whose only point is to test this are not wanted, and they take up space. Moderators can delete them without a warning.'),
        li('Do not try to break the site, find holes, overload it or get around bans. Found a real bug or a security problem? Report it with a ticket on the PostLogic Discord server instead of using it.'),
        li('No spam: no repeating the same post, no flooding, no posts with no point.'),
        li('Links are allowed, but they must be safe and honest: no links that trick people, hide where they go, collect passwords or only exist to advertise. Everyone sees a warning before leaving PostLogic.'),
        li('Making a new account to get around a ban is ban evasion, and the new account will be banned too. You are allowed to make alts but you cannot use them to evade bans.'),
        li('Report things with the flag button, and only when something really breaks a rule. Reporting things as a joke or to bother someone is not allowed.'))),

    section('Rules for moderators and admins',
      h('p', {}, 'Staff have power over other people\'s posts and accounts, so they have rules as well. Moderators and admins can be demoted if they break them.'),
      h('ul', {},
        li('Do not abuse the mod rank. Never use it for personal reasons, for revenge, to help friends or to win an argument.'),
        li('Only delete posts and comments that break a rule. Removing posts just because you disagree with them or dislike them is not allowed.'),
        li('Read every report before you decide. Accepting or dismissing reports without reading them is not allowed.'),
        li('Give a real reason when you ban someone. The person sees it, so it has to say what rule they broke.'),
        li('Treat everyone the same, including friends and other staff.'),
        li('Use pop-ups only for real warnings and announcements, not to joke, bully or spam.'),
        li('Give badges for a real reason. Never hand them out as favors, trades or for payment, and never for yourself. Only admins give badges that unlock something (News, Webhook, Test account). Give the Test badge only to people you trust: it shows which words are filtered.'),
        li('Keep private things private. Do not share what you see while moderating, such as reports and who reported.'),
        li('Do not give, sell or trade your rank, and do not share your account.'),
        li('Follow all the rules for everyone too. Staff are not above them.'),
        li('If you are not sure, ask an admin. Do not guess when it comes to bans.'))),

    section('What happens if you break a rule',
      h('p', {}, 'Staff can delete posts and comments, send you a pop-up warning, or ban your account. A ban comes with a reason that you will see the next time you open PostLogic or try to log in. How strong the action is depends on how serious the rule break was and whether it is the first time. Serious things (scams, harmful pictures, threats, doxxing) can lead to a ban right away. In the worst cases, and for test accounts, an admin can erase a banned account completely: the account and everything it made are deleted for good.'),
      h('p', {}, 'Think a ban or deletion was a mistake? Open a ticket on the ', h('a', { href: POSTLOGIC_DISCORD, target: '_blank', rel: 'noopener noreferrer' }, 'PostLogic Discord server'), ' and explain what happened. You can also message ', h('b', {}, 'polenacek'), ' on Discord (or ping him on the official build logic server and he will transfer with you to private chat). Admins decide on appeals, and the decision is final.')),

    section('Roles and badges',
      h('ul', {},
        li(h('b', {}, 'Admin'), ': runs the site and can do everything, including managing moderators and the blocked-word list.'),
        li(h('b', {}, 'Mod'), ': handles reports, deletes rule-breaking posts, pins posts, bans normal users and can send pop-ups to normal users. Moderators and admins cannot be blocked (you can mute them, and you can always report them).'),
        li(h('b', {}, 'Just-for-show badges'), ' (Verified, Content creator, Helper, Champion, Bug hunter): given by moderators and admins. They are only a badge next to a name or on a profile. They give no extra powers, and a person with a badge follows exactly the same rules as everyone else. ', h('b', {}, 'Verified'), ' is also given to everyone who links their Discord account in Settings.'),
        li(h('b', {}, 'News'), ' (admins only): lets a person mark a post as news. News posts are also sent to the news channel of the PostLogic Discord server. It is for official updates, not for ordinary posts.'),
        li(h('b', {}, 'Webhook'), ' (admins only): lets a person send the posts of up to 3 groups to a Discord channel they run. Only use it for a channel that is yours or that you are allowed to post in, and remove the connection if the group is not welcome there. Public posts from that group are copied to Discord, and PostLogic cannot delete them there.'),
        li(h('b', {}, 'Test account'), ' (admins only): for accounts used to test PostLogic. It lets the account try the word filter (words the filter misses are sent to the admins) and show test pop-ups to itself. It gives no other powers, and the same rules apply.'),
        li(h('b', {}, 'Earned badges'), ': the site gives these by itself, for example for being one of the first 100 members, one month on PostLogic, 10 or 100 followers, or 10 or 100 likes. Nobody can hand them out or take them away.')),
      h('p', { class: 'hint' }, 'A badge can be added together with a role, for example a moderator who is also a content creator. Only the first two badges show next to a name on posts; the profile shows all of them. Staff can take a badge away again if it was given by mistake or is abused.')),

    section('Terms of service',
      h('p', { class: 'callout' }, 'By creating an account or using PostLogic you agree to these rules and terms. If you do not agree, please do not use the site.'),
      h('ol', {},
        li(h('b', {}, 'What PostLogic is. '), 'PostLogic is a small fan-made community site. It is not made by, owned by or connected to Roblox Corporation or to the creator of Build Logic. Names like Roblox and Build Logic belong to their owners.'),
        li(h('b', {}, 'Who can use it. '), 'You need to be at least 13 years old. If you are younger than the age at which you may use online services by yourself where you live, you need a parent or guardian to agree for you.'),
        li(h('b', {}, 'Your account. '), 'You are responsible for what happens on your account and for keeping your password safe. Staff will never ask you for your password. Pick a password you do not use anywhere else.'),
        li(h('b', {}, 'Your content. '), 'What you post is yours, and you are responsible for it. By posting you allow PostLogic to store it and show it to other people on the site. Only post things that you made or are allowed to share. When you delete a post, it is removed from the site.'),
        li(h('b', {}, 'Moderation. '), 'Staff can remove content and ban accounts at any time to keep the site safe, with or without a warning. Bans can be reviewed through the appeal step above.'),
        li(h('b', {}, 'No promises. '), 'PostLogic is free and run by one person in their free time. It can be slow, change, go offline or stop at any time. Posts and accounts can be lost, so do not treat the site as a place to keep important things. The site is provided as it is, without warranties, and the owner is not responsible for losses from using it.'),
        li(h('b', {}, 'Other websites. '), 'Links to other sites are made by other people. PostLogic does not control them and is not responsible for them. A warning is shown before you leave.'),
        li(h('b', {}, 'Privacy. '), 'PostLogic stores your username, a scrambled (hashed) version of your password, your profile text and picture, your posts, comments, likes, follows and reports, and the messages the site sends you. It does not ask for your email, and it uses one cookie to keep you logged in. It does not use advertising or tracking cookies. Your data is kept with the hosting services that run the site (Render for the website and Supabase for the database). Staff can see public content and reports, but not your password. Your posts, comments, profile and follows are public. When you sign up, your username is also posted in a channel of the PostLogic Discord server to say thanks, and pop-ups that staff send to everyone, and posts marked as news, are copied to its news channel (without the colors). If you link your Discord account, PostLogic stores your Discord account ID and display name (never your Discord password), staff can see the display name, and you can unlink at any time in Settings. If someone with the Webhook badge connects a group, the public posts of that group (text, picture and the author\'s username) are copied to a Discord channel that person runs, and PostLogic cannot delete them there. The webhook address is stored encrypted and is never shown again. If you have the Test badge, the words you try in the word filter test that the filter does not catch are saved and shown to the admins together with your username. Reports and moderator actions (who did what, with a short piece of the reported text) are posted in a private channel of the same server that only staff can see. You can delete your account yourself in Settings: that removes your account, posts, comments, likes and pictures. If that does not work for you, open a ticket on the PostLogic Discord server or message ', h('b', {}, 'polenacek'), ' on Discord.'),
        li(h('b', {}, 'Changes. '), 'These rules and terms can change. Important changes will be announced with a pop-up. Using the site after a change means you accept it.'),
        li(h('b', {}, 'Contact. '), 'Questions, appeals and bug reports: open a ticket on the ', h('a', { href: POSTLOGIC_DISCORD, target: '_blank', rel: 'noopener noreferrer' }, 'PostLogic Discord server'), ', or message ', h('b', {}, 'polenacek'), ' on Discord.')),
      h('p', { class: 'updated' }, 'Last updated 22 December 2026.')),

    section('Tips',
      h('ul', {},
        li('Colour your text: select words in the post box and click a colour dot.'),
        li('Type @ and a name to mention someone. They get a notification.'),
        li('The switch under a post is the like button.'),
        li('Wrote something by accident? You can delete your own posts and comments.'),
        li('Links that start with https:// are clickable. You always get a warning before you leave PostLogic.'),
        li('Someone bothering you? On their profile you can Mute them (you stop seeing their posts) or Block them (they also cannot follow you or comment on your posts). Staff are told about rule breaking only through reports, so report it too.'),
        li('New accounts cannot add pictures for the first couple of hours. This keeps nasty pictures from throwaway accounts away.'),
        li('You can delete your account yourself in Settings.'))));
}

// ---------- links ----------
function linkRow(l) {
  let host = '';
  try { host = new URL(l.url).host; } catch (_) { /* leave blank */ }
  return h('a', { class: 'list-item', href: l.url, target: '_blank', rel: 'noopener noreferrer' },
    h('div', { class: 'grow' },
      h('div', { class: 'title' }, l.name),
      l.note ? h('div', { class: 'sub' }, l.note) : null,
      host ? h('div', { class: 'sub host' }, host) : null),
    icon('link'));
}

async function linksView(view) {
  document.title = 'Links - PostLogic';
  view.append(
    pageHead('Links', 'Sites, wikis and tools for Build Logic.'),
    h('div', { class: 'section hint' }, 'These sites are made by other people. PostLogic does not run them and cannot check what is on them. They open in a new tab.'));
  for (const section of LINK_SECTIONS) {
    const links = section.links.filter((l) => /^https:\/\//i.test(l.url));
    if (!links.length) continue;
    view.append(h('div', { class: 'section section-title' }, h('h2', {}, section.title)), ...links.map(linkRow));
  }
  view.append(
    h('div', { class: 'section section-title' }, h('h2', {}, 'PostLogic logo')),
    h('div', { class: 'section logo-card' },
      h('img', { class: 'logo-preview', src: '/postlogic-logo.png', alt: 'The PostLogic logo: a green AND gate on a dark square', width: '96', height: '96' }),
      h('div', { class: 'grow' },
        h('p', {}, 'Want to use the PostLogic logo? Download it here.'),
        h('div', { class: 'row-actions' },
          h('a', { class: 'btn small', href: '/postlogic-logo.png', download: 'PostLogic-logo.png' }, 'Download PNG'),
          h('a', { class: 'btn ghost small', href: '/postlogic-logo.svg', download: 'PostLogic-logo.svg' }, 'Download SVG')))),
    h('div', { class: 'section' }, h('p', { class: 'secret', tabindex: '0' }, SECRET_SENTENCE)),
    h('div', { class: 'section credits' },
      h('p', {}, 'This social media was vibecoded and made by ', h('b', {}, 'polenacek'), ' on Discord (', h('b', {}, 'General_Michael75'), ' on Roblox).')));
}

// ---------- moderation ----------
async function modView(view) {
  if (!state.me) return needLoginView(view, 'Moderation', 'Log in to continue.');
  if (!isStaff(state.me)) return view.append(pageHead('Moderation'), h('div', { class: 'empty' }, h('strong', {}, 'Moderators only'), 'Your account does not have access to this page.'));
  document.title = 'Moderation - PostLogic';
  const isAdmin = state.me.role === 'admin';
  const body = h('div', {});
  const tabsEl = h('div', { class: 'tabs', role: 'tablist' });
  const tabs = [['reports', 'Reports'], ['users', 'Users'], ['popups', 'Pop-ups'], ['log', 'Activity log']];
  if (isAdmin) tabs.push(['words', 'Blocked words']);
  let current = 'reports';

  const draw = async () => {
    tabsEl.replaceChildren(...tabs.map(([key, label]) =>
      h('button', { class: 'tab' + (key === current ? ' active' : ''), type: 'button', role: 'tab', 'aria-selected': String(key === current), onclick: () => { current = key; draw(); } }, label)));
    body.replaceChildren(h('div', { class: 'loading' }, 'Loading'));
    try {
      const content = await ({ reports: reportsTab, users: usersTab, popups: popupsTab, log: logTab, words: wordsTab }[current])();
      body.replaceChildren(content);
    } catch (e) {
      body.replaceChildren(h('div', { class: 'empty' }, h('strong', {}, "Couldn't load this"), e.message));
    }
  };
  view.append(pageHead('Moderation', isAdmin ? 'You are an admin: you can do everything here.' : 'You are a moderator: you can handle reports and ban normal users.'), tabsEl, body);
  await draw();
}

async function reportsTab() {
  const { reports } = await api('GET', '/mod/reports');
  const box = h('div', {});
  const checkEmpty = () => {
    if (!box.querySelector('.list-item')) box.replaceChildren(h('div', { class: 'empty' }, h('strong', {}, 'No open reports'), 'Nice and quiet.'));
  };
  const resolve = async (r, action, item) => {
    try {
      await api('POST', `/mod/reports/${r.id}/resolve`, { action });
      item.remove();
      toast(action === 'delete' ? 'Content deleted' : 'Report dismissed');
      checkEmpty();
    } catch (e) { toast(e.message, 'error'); }
  };
  for (const r of reports) {
    const isPost = !!r.post_id;
    const author = isPost ? r.post_author : r.comment_author;
    const item = h('div', { class: 'list-item' },
      h('div', { class: 'grow' },
        h('div', { class: 'sub' }, `Reported by @${r.reporter} \u00b7 ${timeAgo(r.created_at)}`),
        h('div', { class: 'title' }, 'Reason: ' + r.reason),
        h('div', { class: 'quote' },
          h('div', { class: 'sub' }, (isPost ? 'Post' : 'Comment') + ' by ', h('a', { href: userHref(author) }, '@' + author), ' \u00b7 ',
            h('a', { href: '#/post/' + (isPost ? r.post_id : r.comment_post_id) }, 'open')),
          (isPost ? r.post_body : r.comment_body) || null,
          isPost && r.post_image ? h('img', { src: r.post_image, alt: 'Reported picture' }) : null),
        h('div', { class: 'row-actions' },
          h('button', { class: 'btn danger small', type: 'button', onclick: () => resolve(r, 'delete', item) }, 'Delete ' + (isPost ? 'post' : 'comment')),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => resolve(r, 'dismiss', item) }, 'Dismiss'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await banUser(author)) { toast('Report still open - delete or dismiss it'); } } }, 'Ban author'))));
    box.append(item);
  }
  checkEmpty();
  return box;
}

// Give or take away badges. Each checkbox saves by itself. Greyed-out ones need an admin; automatic ones are earned.
function badgeDialog(u, catalog, onDone) {
  const has = new Set(u.badges);
  const row = (c) => {
    const input = h('input', { type: 'checkbox', checked: has.has(c.id) ? true : null, disabled: c.canGive ? null : true });
    input.addEventListener('change', async () => {
      input.disabled = true;
      try {
        await api('POST', '/mod/badge', { username: u.username, badge: c.id, give: input.checked });
        if (input.checked) has.add(c.id); else has.delete(c.id);
        toast(input.checked ? `Gave ${c.label}` : `Removed ${c.label}`);
      } catch (e) { input.checked = !input.checked; toast(e.message, 'error'); } finally { input.disabled = false; }
    });
    return h('label', { class: c.canGive ? '' : 'locked' }, input,
      h('span', {}, h('span', { class: 'badge ' + (c.kind === 'auto' ? 'b-auto' : 'b-' + c.id) }, c.short), h('span', { class: 'desc' }, c.desc)));
  };
  const group = (title, list) => (list.length ? [h('h4', {}, title), ...list.map(row)] : []);
  const dlg = h('dialog', { class: 'modal' },
    h('h2', {}, 'Badges of @' + u.username),
    h('p', { class: 'hint' }, 'Badges are only for show, except the ones that unlock something.'),
    h('div', { class: 'badge-pick' },
      ...group('Just for show (moderators and admins)', catalog.filter((c) => c.kind === 'cosmetic')),
      ...group('Unlocks something (admins only)', catalog.filter((c) => c.kind === 'power')),
      ...group('Earned automatically (cannot be changed)', catalog.filter((c) => c.kind === 'auto' && has.has(c.id)))),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Done')));
  dlg.addEventListener('close', () => onDone());
  openDialog(dlg);
}

async function usersTab() {
  const me = state.me;
  const q = h('input', { class: 'input', type: 'search', placeholder: 'Search usernames', 'aria-label': 'Search usernames' });
  const list = h('div', {});
  const load = async () => {
    const { users, catalog } = await api('GET', '/mod/users?q=' + encodeURIComponent(q.value));
    list.replaceChildren(...users.map((u) => {
      const self = sameUser(me.username, u.username);
      const canAct = !u.locked && !self && u.role !== 'admin' && (u.role !== 'mod' || me.role === 'admin');
      const roleSel = me.role === 'admin' && !u.locked && !self
        ? h('select', { class: 'input', 'aria-label': 'Role of ' + u.username, onchange: async (e) => {
          const role = e.target.value;
          if (!(await confirmBox({ title: `Make @${u.username} ${role === 'user' ? 'a normal user' : 'a' + (role === 'admin' ? 'n admin' : ' moderator')}?`, confirmLabel: 'Yes, change role' }))) { e.target.value = u.role; return; }
          try { await api('POST', '/admin/role', { username: u.username, role }); toast('Role updated'); load(); } catch (err) { toast(err.message, 'error'); e.target.value = u.role; }
        } }, ...['user', 'mod', 'admin'].map((r) => h('option', { value: r, selected: r === u.role ? true : null }, r)))
        : null;
      if (roleSel) roleSel.style.width = 'auto';
      const canBadge = !(self && me.role !== 'admin') && !u.locked;
      const badgeBtn = h('button', {
        class: 'btn ghost small', type: 'button', disabled: canBadge ? null : true,
        title: canBadge ? 'Give or take away badges' : (self ? 'Only an admin can change their own badges' : null),
        onclick: () => badgeDialog(u, catalog, load),
      }, 'Badges');
      return h('div', { class: 'list-item' },
        avatar({ username: u.username }, 'md'),
        h('div', { class: 'grow' },
          h('div', {}, h('a', { class: 'title', href: userHref(u.username) }, '@' + u.username), ' ', roleBadge(u.role, u.badges), u.banned ? h('span', { class: 'badge banned' }, 'BANNED') : null, u.locked ? h('span', { class: 'badge mod' }, 'OWNER') : null),
          h('div', { class: 'sub' }, `${u.posts} posts \u00b7 joined ${timeAgo(u.created_at)}` + (u.discord_name ? ` \u00b7 Discord: ${u.discord_name}` : '') + (u.banned && u.ban_reason ? ` \u00b7 reason: ${u.ban_reason}` : '')),
          h('div', { class: 'row-actions' },
            canAct && !u.banned ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => { if (await banUser(u.username)) load(); } }, 'Ban') : null,
            canAct && u.banned ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (await unbanUser(u.username)) load(); } }, 'Unban') : null,
            canAct && u.banned && me.role === 'admin' ? h('button', { class: 'btn danger small', type: 'button', onclick: async () => { if (await eraseUser(u.username)) load(); } }, 'Erase permanently') : null,
            roleSel, badgeBtn)));
    }));
    if (!users.length) list.append(h('div', { class: 'empty' }, 'No users found.'));
  };
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 250); });
  await load();
  return h('div', {}, h('div', { class: 'inline-form' }, q), list);
}

async function popupsTab() {
  const isAdmin = state.me.role === 'admin';
  const who = h('input', { class: 'input', maxlength: '20', placeholder: 'Username', 'aria-label': 'Send to this username', autocapitalize: 'none', spellcheck: 'false' });
  const everyone = isAdmin ? h('input', { type: 'checkbox' }) : null;
  const ta = h('textarea', { class: 'input', rows: '5', maxlength: '1000', placeholder: 'Write the message. Select words and click a colour dot to colour them.', 'aria-label': 'Pop-up text' });
  const counter = h('span', { class: 'hint' });
  const preview = h('div', { class: 'popup-body' });
  const err = h('p', { class: 'form-error', role: 'alert' });
  const list = h('div', {});
  const emojis = emojiPicker(ta, () => update());
  const sendBtn = h('button', { class: 'btn', type: 'submit' }, 'Send pop-up');

  const update = () => {
    counter.textContent = `${Array.from(ta.value).length} / 1000`;
    preview.replaceChildren(...(ta.value.trim() ? [renderRich(ta.value)] : [h('span', { class: 'hint' }, 'The preview shows here.')]));
  };
  ta.addEventListener('input', update);
  if (everyone) everyone.addEventListener('change', () => { who.disabled = everyone.checked; });

  const loadList = async () => {
    const { popups } = await api('GET', '/mod/popups');
    list.replaceChildren(...(popups.length ? popups.map((p) => h('div', { class: 'list-item' },
      h('div', { class: 'grow' },
        h('div', { class: 'title' }, p.target ? 'To @' + p.target : 'To everyone'),
        h('div', { class: 'sub' }, `by @${p.sender || 'deleted account'} \u00b7 ${timeAgo(p.created_at)} \u00b7 seen by ${p.seen} of ${p.audience}`),
        h('div', { class: 'popup-body small' }, renderRich(p.body))),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        if (!(await confirmBox({ title: 'Remove this pop-up?', message: 'People who have not seen it yet will not get it.', confirmLabel: 'Remove', danger: true }))) return;
        try { await api('DELETE', '/mod/popups/' + p.id); toast('Removed'); loadList(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Remove'))) : [h('div', { class: 'empty' }, 'No pop-ups sent yet.')]));
  };

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    const toAll = !!(everyone && everyone.checked);
    if (!toAll && !who.value.trim()) { err.textContent = 'Enter a username.'; return; }
    if (!ta.value.trim()) { err.textContent = 'Write the message first.'; return; }
    if (toAll && !(await confirmBox({ title: 'Send to everyone?', message: 'Every current member will see this window the next time they are on PostLogic.', confirmLabel: 'Send to everyone' }))) return;
    sendBtn.disabled = true;
    try {
      await api('POST', '/mod/popups', toAll ? { everyone: true, body: ta.value } : { username: who.value.trim(), body: ta.value });
      toast('Pop-up sent');
      ta.value = '';
      update();
      await loadList();
    } catch (ex) { err.textContent = ex.message; } finally { sendBtn.disabled = false; }
  } },
  h('p', { class: 'hint' }, isAdmin
    ? 'A pop-up opens as a window with a Continue button the next time the person is on PostLogic. Use it for warnings and patch notes.'
    : 'A pop-up opens as a window with a Continue button the next time that person is on PostLogic. Moderators can send them to normal users.'),
  h('label', { class: 'field' }, 'Send to', who),
  isAdmin ? h('label', { class: 'check' }, everyone, 'Send to everyone (for example patch notes)') : null,
  h('label', { class: 'field' }, 'Message', ta),
  h('div', { class: 'composer-bar' }, colorSwatchBar(ta, update), emojis.button, counter),
  emojis.panel,
  h('div', { class: 'field' }, 'Preview', preview),
  err, sendBtn);

  update();
  await loadList();
  return h('div', {}, form, h('div', { class: 'section section-title' }, h('h2', {}, isAdmin ? 'Recent pop-ups' : 'Your recent pop-ups')), list);
}

async function logTab() {
  const { log } = await api('GET', '/mod/log');
  if (!log.length) return h('div', { class: 'empty' }, h('strong', {}, 'No activity yet'), 'Moderator actions will be listed here.');
  return h('div', {}, ...log.map((l) =>
    h('div', { class: 'log-row' },
      h('time', { datetime: l.created_at, title: new Date(l.created_at).toLocaleString() }, timeAgo(l.created_at)),
      h('div', {}, h('b', {}, '@' + l.actor), ' ' + l.action, l.target ? ' \u00b7 ' + l.target : '', l.note ? h('div', { class: 'sub' }, l.note) : null))));
}

async function wordsTab() {
  const { words } = await api('GET', '/admin/words');
  const chips = h('div', { class: 'word-chips' });
  const draw = (list) => {
    chips.replaceChildren(...(list.length
      ? list.map((w) => h('button', { type: 'button', title: 'Click to unblock', onclick: async () => {
        try { await api('DELETE', '/admin/words/' + encodeURIComponent(w)); draw(list.filter((x) => x !== w)); words.splice(words.indexOf(w), 1); } catch (e) { toast(e.message, 'error'); }
      } }, w, ' \u00d7'))
      : [h('span', { class: 'hint' }, 'No blocked words yet.')]));
  };
  draw(words);
  const input = h('input', { class: 'input', maxlength: '40', placeholder: 'Word or phrase to block', 'aria-label': 'Word to block' });
  const form = h('form', { class: 'inline-form', onsubmit: async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    try {
      await api('POST', '/admin/words', { word: input.value });
      const w = input.value.trim().toLowerCase();
      if (!words.includes(w)) words.push(w);
      words.sort();
      input.value = '';
      draw(words);
    } catch (err) { toast(err.message, 'error'); }
  } }, input, h('button', { class: 'btn', type: 'submit' }, 'Block word'));
  // words that testers tried and the filter missed
  const { suggestions } = await api('GET', '/admin/suggestions');
  const sugBox = h('div', {});
  const drawSug = () => {
    sugBox.replaceChildren(...(suggestions.length ? [
      h('div', { class: 'section section-title' }, h('h2', {}, `Suggested by testers (${suggestions.length})`),
        h('p', { class: 'hint' }, 'Testers typed these and the filter did not catch them.')),
      ...suggestions.map((sg) => h('div', { class: 'list-item' },
        h('div', { class: 'grow' }, h('div', { class: 'title' }, sg.word), h('div', { class: 'sub' }, `tried by @${sg.last_by}` + (sg.reports > 1 ? ` \u00b7 ${sg.reports} times` : '') + ` \u00b7 ${timeAgo(sg.last_at)}`)),
        h('button', { class: 'btn small', type: 'button', onclick: async () => {
          try { await api('POST', `/admin/suggestions/${sg.id}/add`, {}); suggestions.splice(suggestions.indexOf(sg), 1); words.push(sg.word); words.sort(); draw(words); drawSug(); toast('Added to the filter'); } catch (e) { toast(e.message, 'error'); }
        } }, 'Add to filter'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          try { await api('POST', `/admin/suggestions/${sg.id}/dismiss`, {}); suggestions.splice(suggestions.indexOf(sg), 1); drawSug(); } catch (e) { toast(e.message, 'error'); }
        } }, 'Dismiss'))),
    ] : []));
  };
  drawSug();
  return h('div', {}, sugBox, form,
    h('div', { class: 'section hint' }, 'Posts, comments, bios, group names and usernames containing these whole words are refused. This catches exact words only, not creative spellings, so keep an eye on reports too.'),
    chips);
}

// ---------- route table ----------
export const routes = [
  [/^\/?$/, homeView('all')],
  [/^\/global$/, homeView('global')],
  [/^\/following$/, homeView('following')],
  [/^\/search$/, searchView],
  [/^\/u\/([^/]+)\/(followers|following)$/, followsView],
  [/^\/groups$/, groupsView],
  [/^\/g\/([^/]+)$/, groupView],
  [/^\/post\/(\d+)$/, postView],
  [/^\/u\/([^/]+)$/, profileView],
  [/^\/settings$/, settingsView],
  [/^\/notifications$/, notificationsView],
  [/^\/login$/, authView('login')],
  [/^\/register$/, authView('register')],
  [/^\/about$/, rulesView],
  [/^\/links$/, linksView],
  [/^\/mod$/, modView],
];
