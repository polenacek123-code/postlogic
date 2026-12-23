import { api } from './api.js';
import { h, icon, logo, avatar, toast, noticeBox, leaveSiteDialog } from './ui.js';
import { state, isStaff, onNavChange, refreshNav, userHref, GAME_URL } from './state.js';
import { routes, init } from './views.js';
import { showPopups } from './components.js';

const root = document.getElementById('root');
let nav, view, rail, tabbar, topActions;

// ---------- who is logged in ----------
async function refreshMe() {
  try {
    const me = await api('GET', '/me');
    state.me = me.user;
    state.unread = me.unread || 0;
    state.canCreateGroups = !!me.canCreateGroups;
    state.imagesEnabled = me.imagesEnabled !== false;
    state.picturesLockedUntil = me.picturesLockedUntil ? new Date(me.picturesLockedUntil) : null;
    state.can = me.can || { news: false, forward: false };
    state.discord = me.discord || { enabled: false, roleEnabled: false, linked: false, name: null };
    if (me.user && me.popups && me.popups.length) showPopups(me.popups);
    if (me.banned) {
      noticeBox({
        title: 'Your account was banned',
        message: me.banned.reason ? 'Reason: ' + me.banned.reason : 'No reason was given.',
      });
    }
  } catch (_) { /* offline: keep what we know */ }
}

async function loadGroups() {
  try {
    state.groups = (await api('GET', '/groups')).groups;
  } catch (_) { /* the nav just shows no groups */ }
}

async function afterAuth() {
  await refreshMe();
  await loadGroups();
  location.hash = '#/';
  route();
}

// ---------- shell ----------
const brand = () => h('a', { class: 'brand', href: '#/', 'aria-label': 'PostLogic home' }, logo(), h('span', { class: 'brand-name' }, 'Post', h('b', {}, 'Logic')));

function buildShell() {
  nav = h('nav', { class: 'side', 'aria-label': 'Main' });
  view = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  rail = h('aside', { class: 'rail', 'aria-label': 'About' });
  tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Quick links' });
  topActions = h('div', { class: 'top-actions' });
  root.replaceChildren(
    h('div', { class: 'shell' }, h('header', { class: 'topbar' }, brand(), topActions), nav, view, rail),
    tabbar);
  const railInput = h('input', { class: 'input', type: 'search', maxlength: '50', placeholder: 'Search PostLogic', 'aria-label': 'Search PostLogic' });
  rail.append(
    h('form', { class: 'rail-search', onsubmit: (e) => {
      e.preventDefault();
      const q = railInput.value.trim();
      if (q) { location.hash = '#/search?q=' + encodeURIComponent(q); railInput.value = ''; }
    } }, railInput),
    h('div', { class: 'rail-card' },
      h('h2', {}, 'PostLogic'),
      h('p', {}, 'The hangout for players of ', h('a', { href: GAME_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Build Logic'), '.'),
      h('ul', {},
        h('li', {}, 'Be kind and keep it friendly.'),
        h('li', {}, 'No spam or personal info.'),
        h('li', {}, 'Report anything that is not OK.')),
      h('p', {}, h('a', { href: '#/about' }, 'Rules and terms'))));
}

// "#/search?q=x" -> path "/search", query q=x
const hashParts = () => {
  const hash = location.hash.slice(1) || '/';
  const i = hash.indexOf('?');
  return { path: i < 0 ? hash : hash.slice(0, i), query: new URLSearchParams(i < 0 ? '' : hash.slice(i + 1)) };
};
const current = () => hashParts().path;

function renderNav() {
  const path = current();
  const me = state.me;
  const active = (href) => {
    const target = href.slice(1) || '/';
    if (target === '/groups' && path.startsWith('/g/')) return true; // inside a group
    return path === target || (target !== '/' && path.startsWith(target + '/'));
  };
  const link = (href, ic, label, badge) =>
    h('a', { class: 'nav-link' + (active(href) ? ' active' : ''), href, 'aria-current': active(href) ? 'page' : null },
      icon(ic), h('span', {}, label), badge ? h('span', { class: 'nav-badge', 'aria-label': badge + ' unread' }, String(badge)) : null);

  const items = [link('#/', 'home', 'Home'), link('#/search', 'search', 'Search'), link('#/global', 'globe', 'Global'), link('#/groups', 'groups', 'Groups'), link('#/links', 'link', 'Links')];
  if (me) {
    items.splice(1, 0, link('#/following', 'follow', 'Following'));
    items.push(link('#/notifications', 'bell', 'Notifications', state.unread || 0));
    items.push(link(userHref(me.username), 'user', 'Profile'));
    if (isStaff(me)) items.push(link('#/mod', 'shield', 'Moderation'));
    items.push(link('#/settings', 'settings', 'Settings'));
  }

  const userBox = me
    ? h('div', { class: 'side-user' },
      h('div', { class: 'who' }, avatar(me, 'md'), h('a', { href: userHref(me.username) }, me.username)),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: logout }, 'Log out')))
    : h('div', { class: 'side-user' },
      h('div', { class: 'row' }, h('a', { class: 'btn small', href: '#/register' }, 'Sign up'), h('a', { class: 'btn ghost small', href: '#/login' }, 'Log in')));

  nav.replaceChildren(brand(), ...items, userBox);

  // phone layout: top bar + bottom bar
  topActions.replaceChildren(...(me
    ? [h('button', { class: 'btn ghost small', type: 'button', onclick: logout }, 'Log out')]
    : [h('a', { class: 'btn small', href: '#/register' }, 'Sign up'), h('a', { class: 'btn ghost small', href: '#/login' }, 'Log in')]));
  const tab = (href, ic, label, badge) =>
    h('a', { href, class: active(href) ? 'active' : '', 'aria-label': label, 'aria-current': active(href) ? 'page' : null },
      icon(ic), badge ? h('span', { class: 'nav-badge' }, String(badge)) : null);
  const tabs = [tab('#/', 'home', 'Home'), tab('#/search', 'search', 'Search'), tab('#/groups', 'groups', 'Groups')];
  if (me) {
    tabs.push(tab('#/notifications', 'bell', 'Notifications', state.unread || 0));
    if (isStaff(me)) tabs.push(tab('#/mod', 'shield', 'Moderation'));
    tabs.push(tab(userHref(me.username), 'user', 'Profile'));
  } else {
    tabs.push(tab('#/login', 'user', 'Log in'));
  }
  tabbar.replaceChildren(...tabs);
}

async function logout() {
  try { await api('POST', '/logout', {}); } catch (_) { /* ignore */ }
  state.me = null;
  state.unread = 0;
  state.canCreateGroups = false;
  location.hash = '#/';
  route();
  toast('Logged out');
}

const footer = () =>
  h('footer', { class: 'footer' }, h('a', { href: '#/about' }, 'Rules and terms'), h('span', {}, ' \u00b7 '), h('a', { href: '#/links' }, 'Links'));

// ---------- router ----------
let routeId = 0;

async function route() {
  const id = ++routeId;
  const { path, query } = hashParts();
  let match = null;
  for (const [re, fn] of routes) {
    const m = re.exec(path);
    if (m) { match = { fn, params: m.slice(1).map((p) => decodeURIComponent(p)) }; break; }
  }
  const page = h('div', {});
  view.replaceChildren(page);
  renderNav();
  window.scrollTo(0, 0);
  if (!match) {
    document.title = 'Not found - PostLogic';
    page.append(h('div', { class: 'empty' }, h('strong', {}, "That page doesn't exist"), h('a', { href: '#/' }, 'Go to the home page')));
    return;
  }
  page.append(h('div', { class: 'loading' }, 'Loading'));
  const target = h('div', {});
  try {
    await match.fn(target, match.params, query);
    if (id !== routeId) return; // the user already went somewhere else
    page.replaceChildren(...target.childNodes, footer());
  } catch (e) {
    if (id !== routeId) return;
    page.replaceChildren(h('div', { class: 'empty' },
      h('strong', {}, e.status === 404 ? 'Not found' : "Couldn't load this page"),
      e.message, h('p', {}, h('button', { class: 'btn ghost small', type: 'button', onclick: route }, 'Try again'))));
  }
}

window.addEventListener('hashchange', route);

// Any link that leads to another website first shows "You are leaving PostLogic".
function externalLink(e) {
  const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
  if (!a) return null;
  let u;
  try { u = new URL(a.href, location.href); } catch (_) { return null; }
  if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return null;
  return u.href;
}
document.addEventListener('click', (e) => {
  const url = externalLink(e);
  if (!url) return;
  e.preventDefault();
  leaveSiteDialog(url);
});
document.addEventListener('auxclick', (e) => { // middle mouse button
  const url = externalLink(e);
  if (!url) return;
  e.preventDefault();
  leaveSiteDialog(url);
});

// ---------- start ----------
async function start() {
  init({ reroute: route, afterAuth });
  buildShell();
  view.replaceChildren(h('div', { class: 'loading' }, 'Loading'));
  await Promise.all([refreshMe(), loadGroups()]);
  onNavChange(renderNav);
  await route();
  // keep the notification badge fresh, and the session alive
  setInterval(async () => {
    if (document.hidden || !state.me) return;
    const before = state.unread;
    const hadMe = !!state.me;
    await refreshMe();
    if (hadMe && !state.me) route(); // logged out behind our back (for example: banned)
    else if (state.unread !== before) refreshNav();
  }, 60000);
}

start();
