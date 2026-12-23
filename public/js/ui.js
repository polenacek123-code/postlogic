// Small DOM helpers. Everything goes through textContent / text nodes, never innerHTML with user data.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, kids);
  return el;
}

export function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}

// ---------- icons (fixed strings, no user data) ----------
const ICONS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
  groups: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.5 0 4 2 4 5"/>',
  bell: '<path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15z"/><path d="M10 21h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M9 12l2.3 2.3L15.5 10"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14c1 1.5 2.4 2.2 4 2.2s3-.7 4-2.2M9 9.5h.01M15 9.5h.01"/>',
  at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.4 6.8"/>',
  comment: '<path d="M4 5h16v11H9l-5 4z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  logout: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  pin: '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 15v6"/>',
  poll: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  follow: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M19 8v6M16 11h6"/>',
};

export function icon(name) {
  const span = document.createElement('span');
  span.style.display = 'inline-flex';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    (ICONS[name] || '') + '</svg>';
  return span;
}

// The logo: an AND gate.
export function logo() {
  const span = document.createElement('span');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML =
    '<svg viewBox="0 0 32 32" width="34" height="34" fill="none" stroke="#35e272" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M9 8h7a8 8 0 0 1 0 16H9z"/><path d="M3 12.5h6M3 19.5h6M24 16h5"/></svg>';
  return span;
}

// ---------- avatars ----------
function hashOf(s) {
  let n = 0;
  for (const c of s) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return n;
}

export function avatar(user, size = '') {
  const cls = 'avatar' + (size ? ' ' + size : '');
  if (user.avatar_url) {
    return h('img', { class: cls, src: user.avatar_url, alt: '', loading: 'lazy' });
  }
  const el = h('span', { class: cls, 'aria-hidden': 'true' }, user.username.slice(0, 1).toUpperCase());
  el.style.background = `hsl(${125 + (hashOf(user.username) % 40)} 55% 26%)`;
  return el;
}

// The badges that show next to a name, in this order (the server sends them in the same order).
// Other badges (early, bug hunter, webhook ...) only appear on the profile page.
export const BADGE_LOOK = {
  verified: { short: '\u2713 VERIFIED', title: 'Verified: linked Discord, or checked by the team' },
  creator: { short: 'CONTENT CREATOR', title: 'Content creator: makes Build Logic content. Not the person who made the game or this site.' },
  news: { short: 'NEWS', title: 'Posts official news' },
  helper: { short: 'HELPER', title: 'Helps other people in the community' },
  champion: { short: 'CHAMPION', title: 'Won a build challenge' },
  tester: { short: 'TESTER', title: 'Test account' },
};

// Role (admin / mod) plus up to two badges next to a name. `badges` is a list of badge ids.
export function roleBadge(role, badges) {
  const out = [];
  if (role === 'admin') out.push(h('span', { class: 'badge admin' }, 'ADMIN'));
  if (role === 'mod') out.push(h('span', { class: 'badge mod' }, 'MOD'));
  for (const id of (badges || []).filter((x) => BADGE_LOOK[x]).slice(0, 2)) {
    out.push(h('span', { class: 'badge b-' + id, title: BADGE_LOOK[id].title }, BADGE_LOOK[id].short));
  }
  return out;
}

// ---------- time ----------
export function timeAgo(iso) {
  const t = new Date(iso).getTime();
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.round(s / 86400) + 'd ago';
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function timeEl(iso) {
  return h('time', { datetime: iso, title: new Date(iso).toLocaleString() }, timeAgo(iso));
}

// ---------- toasts ----------
export function toast(message, kind = '') {
  const box = document.getElementById('toasts');
  const el = h('div', { class: 'toast' + (kind ? ' ' + kind : '') }, message);
  box.append(el);
  setTimeout(() => el.remove(), Math.max(kind === 'error' ? 5000 : 2600, String(message).length * 55));
}

// ---------- dialogs ----------
export function openDialog(dlg) {
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

// Resolves to { value, checked } or null if cancelled.
export function askText({ title, message, label, placeholder = '', confirmLabel = 'Send', maxlength = 300, checkbox = null, danger = false, required = false }) {
  return new Promise((resolve) => {
    const input = h('input', { class: 'input', type: 'text', maxlength: String(maxlength), placeholder, required, 'aria-label': label || title });
    const box = checkbox ? h('input', { type: 'checkbox' }) : null;
    let result = null;
    const dlg = h('dialog', { class: 'modal' },
      h('form', { method: 'dialog', onsubmit: () => { result = { value: input.value.trim(), checked: box ? box.checked : false }; } },
        h('h2', {}, title),
        message ? h('p', {}, message) : null,
        input,
        checkbox ? h('label', { class: 'check' }, box, checkbox) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
          h('button', { class: 'btn' + (danger ? ' danger' : ''), type: 'submit' }, confirmLabel))));
    dlg.addEventListener('close', () => resolve(result));
    openDialog(dlg);
    input.focus();
  });
}

export function confirmBox({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const dlg = h('dialog', { class: 'modal' },
      h('form', { method: 'dialog', onsubmit: () => { result = true; } },
        h('h2', {}, title),
        message ? h('p', {}, message) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
          h('button', { class: 'btn' + (danger ? ' danger' : ''), type: 'submit' }, confirmLabel))));
    dlg.addEventListener('close', () => resolve(result));
    openDialog(dlg);
  });
}

// A message with a single OK button.
export function noticeBox({ title, message }) {
  const dlg = h('dialog', { class: 'modal' },
    h('form', { method: 'dialog' },
      h('h2', {}, title),
      message ? h('p', {}, message) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'OK'))));
  openDialog(dlg);
}

// "You are leaving PostLogic": shown before any link to another website opens.
export function leaveSiteDialog(url) {
  let host = url;
  try { host = new URL(url).host; } catch (_) { /* show the whole address */ }
  const dlg = h('dialog', { class: 'modal' },
    h('form', { method: 'dialog', onsubmit: () => { window.open(url, '_blank', 'noopener,noreferrer'); } },
      h('h2', {}, 'You are leaving PostLogic'),
      h('p', {}, 'This link goes to another website. PostLogic does not run it and cannot check what is on it.'),
      h('div', { class: 'leave-url' }, h('b', {}, host), h('span', {}, url)),
      h('p', { class: 'leave-tip' }, 'Never type your PostLogic password on another site.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Stay on PostLogic'),
        h('button', { class: 'btn', type: 'submit' }, 'Open the site'))));
  openDialog(dlg);
}

export function lightbox(src) {
  const img = h('img', { src, alt: 'Full size picture' });
  const dlg = h('dialog', { class: 'lightbox', onclick: () => dlg.close() }, img);
  openDialog(dlg);
}
