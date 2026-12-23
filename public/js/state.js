export const state = {
  me: null,            // { id, username, role, avatar_url } or null
  unread: 0,
  canCreateGroups: false,
  imagesEnabled: true,
  picturesLockedUntil: null, // Date: brand-new accounts cannot add pictures before this time
  groups: [],
  can: { news: false, forward: false }, // what this person's badges unlock
  discord: { enabled: false, roleEnabled: false, linked: false, name: null },
};

export const isStaff = (u) => !!u && (u.role === 'mod' || u.role === 'admin');

// The Roblox game this site is for. Change this if the link ever moves.
export const GAME_URL = 'https://www.roblox.com/games/9527099245/Build-Logic';

const bus = new EventTarget();
export const onNavChange = (fn) => bus.addEventListener('nav', fn);
export const refreshNav = () => bus.dispatchEvent(new Event('nav'));

export const userHref = (name) => '#/u/' + encodeURIComponent(name);

// A short sentence when this account cannot add pictures yet, otherwise null.
export function pictureLockText() {
  const until = state.picturesLockedUntil;
  if (!until || until.getTime() <= Date.now()) return null;
  const mins = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60000));
  const wait = mins >= 60 ? `${Math.floor(mins / 60)} h` + (mins % 60 ? ` ${mins % 60} min` : '') : `${mins} min`;
  return `New accounts can add pictures after ${until.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (in about ${wait}).`;
}
