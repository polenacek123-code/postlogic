import { api, prepareImage } from './api.js';
import { h, icon, avatar, roleBadge, timeEl, toast, askText, confirmBox, lightbox, openDialog } from './ui.js';
import { renderRich, emojiImg, COLORS } from './richtext.js';
import { EMOJIS } from './emojis.js';
import { state, isStaff, userHref, pictureLockText } from './state.js';

const sameUser = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function needLogin(what) {
  toast(`Log in to ${what}.`);
  location.hash = '#/login';
}

// ---------- like = a switch ----------
function likeSwitch(post) {
  const count = h('span', { class: 'count' }, String(post.likes));
  const btn = h('button', {
    class: 'act switch' + (post.liked ? ' on' : ''),
    type: 'button',
    'aria-pressed': String(post.liked),
    'aria-label': 'Like',
    title: 'Like',
  }, h('span', { class: 'track' }, h('span', { class: 'knob' })), count);

  btn.addEventListener('click', async () => {
    if (!state.me) return needLogin('like posts');
    const was = post.liked;
    const apply = (liked, likes) => {
      post.liked = liked;
      post.likes = likes;
      btn.classList.toggle('on', liked);
      btn.setAttribute('aria-pressed', String(liked));
      count.textContent = String(likes);
    };
    apply(!was, post.likes + (was ? -1 : 1));
    try {
      const r = await api(was ? 'DELETE' : 'POST', `/posts/${post.id}/like`);
      apply(r.liked, r.likes);
    } catch (e) {
      apply(was, post.likes + (was ? 1 : -1));
      toast(e.message, 'error');
    }
  });
  return btn;
}

export async function reportDialog(target) {
  if (!state.me) return needLogin('report things');
  const r = await askText({
    title: 'Report this ' + (target.post_id ? 'post' : 'comment'),
    message: 'A moderator will take a look. Tell them what is wrong.',
    label: 'Reason',
    placeholder: 'For example: inappropriate picture',
    confirmLabel: 'Send report',
  });
  if (!r) return;
  if (r.value.length < 3) return toast('Add a short reason so moderators know what to look for.', 'error');
  try {
    await api('POST', '/reports', { ...target, reason: r.value });
    toast('Report sent. Thanks for helping.');
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ---------- a poll ----------
// Before voting: one button per option. After voting (or when logged out): bars with percentages.
function pollView(post) {
  const wrap = h('div', { class: 'poll' });
  const draw = () => {
    const poll = post.poll;
    wrap.replaceChildren();
    const voted = !!poll.my_vote;
    const canVote = !!state.me && !voted;
    for (const o of poll.options) {
      const pct = poll.total ? Math.round((o.votes / poll.total) * 100) : 0;
      if (canVote) {
        wrap.append(h('button', {
          class: 'poll-opt', type: 'button',
          onclick: async () => {
            try {
              const r = await api('POST', `/posts/${post.id}/vote`, { option: o.id });
              post.poll = r.poll;
              draw();
            } catch (e) {
              toast(e.message, 'error');
              if (/already voted/i.test(e.message)) window.dispatchEvent(new HashChangeEvent('hashchange'));
            }
          },
        }, h('span', { class: 'label' }, o.text)));
      } else {
        const bar = h('span', { class: 'bar' });
        bar.style.width = pct + '%';
        wrap.append(h('div', { class: 'poll-opt' + (poll.my_vote === o.id ? ' mine' : ''), role: 'img', 'aria-label': `${o.text}: ${pct}% (${o.votes} votes)${poll.my_vote === o.id ? ', your vote' : ''}` },
          bar,
          h('span', { class: 'label' }, (poll.my_vote === o.id ? '\u2713 ' : '') + o.text),
          h('span', { class: 'pct' }, `${pct}%`)));
      }
    }
    const note = !state.me ? ' · log in to vote' : '';
    wrap.append(h('div', { class: 'poll-total' }, `${poll.total} vote${poll.total === 1 ? '' : 's'}${note}`));
  };
  draw();
  return wrap;
}

// ---------- emoji picker ----------
// Returns a button for the toolbar and an area to place under it (the picker grid, plus suggestions that
// show while typing :na...). Clicking an emoji types :name: at the cursor; Tab takes the first suggestion.
export function emojiPicker(ta, onChange) {
  const panel = h('div', { class: 'emoji-panel', role: 'group', 'aria-label': 'Emojis', hidden: true });
  const button = h('button', { class: 'icon-btn', type: 'button', title: 'Add an emoji', 'aria-label': 'Add an emoji', 'aria-expanded': 'false' }, icon('smile'));

  const insert = (name, from) => {
    const code = `:${name}:`;
    const s = from === undefined ? ta.selectionStart : from; // `from` = where a half typed :na starts
    const e = ta.selectionEnd;
    // setRangeText ignores maxlength, so check it here (comments and pop-ups have one)
    if (ta.maxLength > 0 && ta.value.length - (e - s) + code.length > ta.maxLength) return toast('There is no room left for that emoji.');
    ta.setRangeText(code, s, e, 'end');
    ta.focus();
    hideHints();
    if (onChange) onChange();
  };

  // ----- suggestions while typing -----
  const hints = h('div', { class: 'emoji-hints', role: 'group', 'aria-label': 'Emoji suggestions', hidden: true });
  let first = null; // what Tab would insert

  function hideHints() { hints.hidden = true; first = null; }
  function suggest() {
    const end = ta.selectionStart;
    // a colon that does not follow a letter or number (so 10:30 is left alone), then 2 or more characters
    const m = end === ta.selectionEnd && /(^|[^A-Za-z0-9]):([A-Za-z0-9_]{2,20})$/.exec(ta.value.slice(0, end));
    if (!m) return hideHints();
    const typed = m[2].toLowerCase();
    const found = [
      ...EMOJIS.filter((n) => n.startsWith(typed)),
      ...EMOJIS.filter((n) => !n.startsWith(typed) && n.includes(typed)),
    ].slice(0, 6);
    if (!found.length) return hideHints();
    const from = end - typed.length - 1;
    first = () => insert(found[0], from);
    hints.replaceChildren(...found.map((name) => h('button', {
      type: 'button',
      onmousedown: (ev) => ev.preventDefault(),
      onclick: () => insert(name, from),
    }, emojiImg(name), `:${name}:`)));
    hints.hidden = false;
  }
  ta.addEventListener('input', suggest);
  ta.addEventListener('click', suggest);
  ta.addEventListener('keyup', (ev) => { if (ev.key.startsWith('Arrow') || ev.key === 'Home' || ev.key === 'End') suggest(); });
  ta.addEventListener('blur', (ev) => { if (!hints.contains(ev.relatedTarget)) hideHints(); });
  ta.addEventListener('keydown', (ev) => {
    if (hints.hidden) return;
    if (ev.key === 'Tab' && !ev.shiftKey && first) { ev.preventDefault(); first(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); hideHints(); }
  });

  const outside = (ev) => {
    if (!panel.isConnected || (!panel.contains(ev.target) && !button.contains(ev.target) && ev.target !== ta)) setOpen(false);
  };
  const escape = (ev) => { if (ev.key === 'Escape') setOpen(false); };

  function setOpen(open) {
    // the pictures are only loaded the first time the panel opens
    if (open && !panel.children.length) {
      panel.append(...EMOJIS.map((name) => h('button', {
        type: 'button', title: `:${name}:`, 'aria-label': `${name} emoji`,
        onmousedown: (ev) => ev.preventDefault(), // keep the cursor where it was in the text box
        onclick: () => insert(name),
      }, emojiImg(name))));
    }
    panel.hidden = !open;
    button.classList.toggle('on', open);
    button.setAttribute('aria-expanded', String(open));
    const listen = open ? 'addEventListener' : 'removeEventListener';
    document[listen]('click', outside);
    document[listen]('keydown', escape);
  }
  button.addEventListener('click', () => setOpen(panel.hidden));

  return { button, panel: h('div', { class: 'emoji-area' }, hints, panel) };
}

// ---------- a post ----------
export function postCard(post, { detail = false, onDeleted } = {}) {
  const me = state.me;
  const mine = me && sameUser(me.username, post.author.username);

  const head = h('div', { class: 'post-head' },
    h('a', { class: 'author', href: userHref(post.author.username) }, post.author.username),
    roleBadge(post.author.role, post.author.badges),
    post.group ? h('a', { class: 'chip', href: '#/g/' + post.group.slug }, post.group.name) : null,
    h('a', { class: 'time', href: '#/post/' + post.id }, timeEl(post.created_at)));

  const body = post.body ? h('div', { class: 'post-body' }, renderRich(post.body)) : null;
  const poll = post.poll ? pollView(post) : null;
  const img = post.image
    ? h('img', { class: 'post-img', src: post.image, alt: 'Picture in post by ' + post.author.username, loading: 'lazy', onclick: () => lightbox(post.image) })
    : null;

  const actions = h('div', { class: 'post-actions' },
    likeSwitch(post),
    h('a', { class: 'act', href: '#/post/' + post.id, 'aria-label': 'Comments' }, icon('comment'), h('span', { class: 'count' }, String(post.comments))),
    h('button', {
      class: 'act', type: 'button', 'aria-label': 'Copy link', title: 'Copy link',
      onclick: async () => {
        const url = location.origin + '/#/post/' + post.id;
        try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (_) { toast(url); }
      },
    }, icon('link')),
    isStaff(me) ? h('button', {
      class: 'act' + (post.pinned ? ' on' : ''), type: 'button', 'aria-label': post.pinned ? 'Unpin post' : 'Pin post', title: post.pinned ? 'Unpin' : 'Pin to the top',
      onclick: async () => {
        try {
          const r = await api('POST', `/posts/${post.id}/pin`, { pinned: !post.pinned });
          toast(r.pinned ? 'Pinned' : 'Unpinned');
          window.dispatchEvent(new HashChangeEvent('hashchange')); // redraw the page
        } catch (e) { toast(e.message, 'error'); }
      },
    }, icon('pin')) : null,
    me && !mine ? h('button', { class: 'act', type: 'button', 'aria-label': 'Report', title: 'Report', onclick: () => reportDialog({ post_id: post.id }) }, icon('flag')) : null,
    mine || isStaff(me)
      ? h('button', {
        class: 'act danger', type: 'button', 'aria-label': 'Delete post', title: 'Delete',
        onclick: async () => {
          const ok = await confirmBox({ title: 'Delete this post?', message: "This can't be undone.", confirmLabel: 'Delete', danger: true });
          if (!ok) return;
          try {
            await api('DELETE', '/posts/' + post.id);
            card.remove();
            toast('Post deleted');
            if (onDeleted) onDeleted(post);
          } catch (e) { toast(e.message, 'error'); }
        },
      }, icon('trash'))
      : null);

  const card = h('article', { class: 'post' + (detail ? ' detail' : '') + (post.news ? ' is-news' : ''), dataset: { id: post.id } },
    h('a', { href: userHref(post.author.username), 'aria-label': post.author.username }, avatar(post.author)),
    h('div', { class: 'post-main' }, post.pinned ? h('div', { class: 'pinned-label' }, icon('pin'), 'Pinned') : null, post.news ? h('div', { class: 'news-label' }, 'NEWS') : null, head, body, poll, img, actions));

  if (!detail) {
    card.addEventListener('click', (e) => {
      if (e.target.closest('a, button, img:not(.emoji), input, textarea, dialog')) return;
      if (window.getSelection().toString()) return; // let people select text
      location.hash = '#/post/' + post.id;
    });
  }
  return card;
}

// ---------- paged list of posts ----------
export function feedList({ query = {}, emptyTitle = 'Nothing here yet', emptyText = 'Be the first to post.', accepts } = {}) {
  const list = h('div', { class: 'feed' });
  const more = h('button', { class: 'btn ghost wide', type: 'button' }, 'Load more');
  const el = h('div', {}, list, h('div', { class: 'section' }, more));
  more.parentElement.hidden = true;
  let before = null;
  let loading = false;

  const emptyEl = () => h('div', { class: 'empty', dataset: { empty: '1' } }, h('strong', {}, emptyTitle), emptyText);
  const checkEmpty = () => {
    if (!list.querySelector('.post') && !list.querySelector('[data-empty]')) list.append(emptyEl());
  };
  const makeCard = (p) => postCard(p, { onDeleted: checkEmpty });

  async function load() {
    if (loading) return;
    loading = true;
    more.disabled = true;
    try {
      const qs = new URLSearchParams(query);
      if (before) qs.set('before', before);
      const { posts, hasMore } = await api('GET', '/posts?' + qs.toString());
      for (const p of posts) list.append(makeCard(p));
      if (posts.length) before = posts[posts.length - 1].id;
      more.parentElement.hidden = !hasMore;
      checkEmpty();
    } catch (e) {
      toast(e.message, 'error');
      if (!list.children.length) list.append(h('div', { class: 'empty' }, h('strong', {}, "Couldn't load posts"), e.message));
    } finally {
      loading = false;
      more.disabled = false;
    }
  }
  more.addEventListener('click', load);

  return {
    el,
    load,
    prepend(post) {
      if (accepts && !accepts(post)) return;
      const empty = list.querySelector('[data-empty]');
      if (empty) empty.remove();
      list.prepend(makeCard(post));
    },
  };
}

// ---------- composer ----------
export function composer({ group = null, pickGroup = false, onPosted }) {
  const LIMIT = 1000;
  const ta = h('textarea', {
    class: 'composer-text', rows: '3',
    placeholder: group ? `Post in ${group.name}...` : 'What are you building?',
    'aria-label': 'Write a post',
  });
  const counter = h('span', { class: 'counter' }, `0 / ${LIMIT}`);
  const postBtn = h('button', { class: 'btn', type: 'button', disabled: true }, 'Post');
  const preview = h('div', { class: 'img-preview', hidden: true });
  const fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const suggest = h('div', { class: 'suggest', role: 'listbox', hidden: true, onmousedown: (e) => e.preventDefault() });
  const groupSelect = pickGroup
    ? h('select', { class: 'input', 'aria-label': 'Where to post' },
      h('option', { value: '' }, 'Global (no group)'),
      ...state.groups.map((g) => h('option', { value: g.slug }, g.name)))
    : null;

  let image = null; // { base64, previewUrl }
  let pollOn = false;
  let suggestions = [];

  // poll builder: shown when the poll button is on (2 to 4 options)
  const pollBox = h('div', { class: 'poll-builder', hidden: true });
  const pollInputs = [];
  function addPollOption() {
    if (pollInputs.length >= 4) return;
    const input = h('input', { class: 'input', type: 'text', maxlength: '40', placeholder: 'Option ' + (pollInputs.length + 1), 'aria-label': 'Poll option ' + (pollInputs.length + 1) });
    input.addEventListener('input', update);
    pollInputs.push(input);
    pollBox.insertBefore(h('div', { class: 'row' }, input), addOptBtn);
    addOptBtn.hidden = pollInputs.length >= 4;
  }
  const addOptBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: () => { addPollOption(); pollInputs[pollInputs.length - 1].focus(); } }, 'Add option');
  pollBox.append(h('div', { class: 'poll-total' }, 'Your text above is the question. People can vote once.'), addOptBtn);
  addPollOption(); addPollOption();
  const pollOptions = () => pollInputs.map((i) => i.value.trim()).filter(Boolean);
  const newsBox = h('input', { type: 'checkbox' });
  const newsLabel = state.can && state.can.news
    ? h('label', { class: 'check', title: 'Also sent to the Discord news channel' }, newsBox, 'Post as news')
    : null;
  let suggestTimer = null;

  function update() {
    const n = Array.from(ta.value).length;
    counter.textContent = `${n} / ${LIMIT}`;
    counter.classList.toggle('over', n > LIMIT);
    postBtn.disabled = (n === 0 && !image) || n > LIMIT || (pollOn && (n === 0 || pollOptions().length < 2));
  }

  const swatches = colorSwatchBar(ta, update);
  const emojis = emojiPicker(ta, update);

  function hideSuggest() { suggest.hidden = true; suggestions = []; }
  function pick(name, partial) {
    const end = ta.selectionStart;
    ta.setRangeText('@' + name + ' ', end - partial.length - 1, end, 'end');
    hideSuggest();
    ta.focus();
    update();
  }
  ta.addEventListener('input', () => {
    update();
    const before = ta.value.slice(0, ta.selectionStart);
    const m = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{1,20})$/.exec(before);
    clearTimeout(suggestTimer);
    if (!m) return hideSuggest();
    const partial = m[2];
    suggestTimer = setTimeout(async () => {
      try {
        const { users } = await api('GET', '/users?q=' + encodeURIComponent(partial));
        suggestions = users;
        suggest.replaceChildren(...users.map((u) => h('button', { type: 'button', role: 'option', onclick: () => pick(u.username, partial) }, avatar(u, 'sm'), '@' + u.username)));
        suggest.hidden = !users.length;
        suggest.dataset.partial = partial;
      } catch (_) { hideSuggest(); }
    }, 180);
  });
  ta.addEventListener('blur', hideSuggest);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !suggest.hidden && suggestions.length) {
      e.preventDefault();
      pick(suggestions[0].username, suggest.dataset.partial || '');
    } else if (e.key === 'Escape') {
      hideSuggest();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !postBtn.disabled) {
      submit();
    }
  });

  function clearImage() {
    if (image) URL.revokeObjectURL(image.previewUrl);
    image = null;
    preview.replaceChildren();
    preview.hidden = true;
    fileInput.value = '';
    update();
  }
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      image = await prepareImage(file, { max: 1280 });
      preview.replaceChildren(
        h('img', { src: image.previewUrl, alt: 'Picture to post' }),
        h('button', { type: 'button', 'aria-label': 'Remove picture', onclick: clearImage }, '\u00d7'));
      preview.hidden = false;
      update();
    } catch (e) {
      toast(e.message, 'error');
      fileInput.value = '';
    }
  });

  async function submit() {
    const body = ta.value.trim();
    if (!body && !image) return;
    postBtn.disabled = true;
    postBtn.textContent = 'Posting...';
    try {
      let url = null;
      if (image) url = (await api('POST', '/upload', { data: image.base64 })).url;
      const slug = groupSelect ? groupSelect.value || null : group ? group.slug : null;
      const payload = { body, image: url, group: slug };
      if (pollOn) payload.poll = pollOptions();
      if (newsBox.checked) payload.news = true;
      const { post } = await api('POST', '/posts', payload);
      ta.value = '';
      clearImage();
      if (pollOn) setPoll(false);
      newsBox.checked = false;
      toast('Posted');
      if (onPosted) onPosted(post);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      postBtn.textContent = 'Post';
      update();
    }
  }
  postBtn.addEventListener('click', submit);

  function setPoll(on) {
    pollOn = on;
    pollBox.hidden = !on;
    pollBtn.classList.toggle('on', on);
    pollBtn.setAttribute('aria-pressed', String(on));
    if (!on) { for (const i of pollInputs) i.value = ''; }
    update();
  }
  const pollBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Add a poll', 'aria-pressed': 'false', title: 'Add a poll', onclick: () => setPoll(!pollOn) }, icon('poll'));

  const el = h('div', { class: 'composer' },
    avatar(state.me),
    h('div', { class: 'composer-main' },
      ta, suggest, preview, pollBox,
      h('div', { class: 'composer-bar' },
        swatches,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mention someone', title: 'Mention someone', onclick: () => { ta.setRangeText('@', ta.selectionStart, ta.selectionEnd, 'end'); ta.focus(); update(); } }, icon('at')),
        emojis.button,
        state.imagesEnabled ? h('button', {
          class: 'icon-btn' + (pictureLockText() ? ' locked' : ''), type: 'button', 'aria-label': 'Add a picture', title: pictureLockText() || 'Add a picture',
          onclick: () => { const lock = pictureLockText(); if (lock) toast(lock); else fileInput.click(); },
        }, icon('image')) : null,
        fileInput,
        pollBtn,
        newsLabel,
        groupSelect,
        counter,
        postBtn),
      emojis.panel));
  return el;
}

// A row of colour dots: select words in the textarea, click a dot, and they get wrapped in [colour]...[/colour].
export function colorSwatchBar(ta, onChange) {
  function wrapSelection(color) {
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = ta.value.slice(s, e) || 'text';
    const open = `[${color}]`;
    ta.setRangeText(open + sel + `[/${color}]`, s, e, 'end');
    ta.focus();
    ta.setSelectionRange(s + open.length, s + open.length + sel.length);
    if (onChange) onChange();
  }
  return h('div', { class: 'swatches', role: 'group', 'aria-label': 'Text colour' },
    ...Object.entries(COLORS).map(([name, hex]) => {
      const b = h('button', { class: 'swatch', type: 'button', title: `Make selected text ${name}`, 'aria-label': `Colour text ${name}`, onclick: () => wrapSelection(name) });
      b.style.background = hex;
      return b;
    }));
}

// ---------- staff pop-ups ----------
// A window the person has to click "Continue" on. It cannot be dismissed with Escape,
// so a warning or patch note is not skipped by accident.
export function popupDialog(p) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'modal popup' },
      h('form', { method: 'dialog' },
        h('div', { class: 'popup-from' }, 'Message from ', p.from ? ['@' + p.from.username, ' ', roleBadge(p.from.role)] : 'the PostLogic team'),
        h('div', { class: 'popup-body' }, renderRich(p.body)),
        h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Continue'))));
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    dlg.addEventListener('close', () => resolve());
    openDialog(dlg);
  });
}

const shownPopups = new Set();
let showingPopups = false;

// Shows pending pop-ups one after another; "Continue" tells the server they were seen.
export async function showPopups(list) {
  if (showingPopups || !list || !list.length) return;
  showingPopups = true;
  try {
    for (const p of list) {
      if (shownPopups.has(p.id)) continue;
      shownPopups.add(p.id);
      await popupDialog(p);
      try { await api('POST', `/popups/${p.id}/seen`, {}); } catch (_) { shownPopups.delete(p.id); }
    }
  } finally { showingPopups = false; }
}
