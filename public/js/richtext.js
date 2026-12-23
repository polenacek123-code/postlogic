// Turns post text into safe DOM: [green]colored[/green] text, @mentions and :emoji: names. No HTML is ever parsed.

import { EMOJIS } from './emojis.js';

export const COLORS = {
  green: '#5dff93', red: '#ff6b7a', blue: '#6bb6ff', yellow: '#ffe066', orange: '#ffa94d',
  purple: '#c49bff', pink: '#ff8fd0', cyan: '#5ef2ff', white: '#ffffff',
};

const TAG_RE = new RegExp('\\[(' + Object.keys(COLORS).join('|') + ')\\]([\\s\\S]*?)\\[\\/\\1\\]', 'gi');
const URL_RE = /https:\/\/[^\s<>"\[\]]+/gi;
const MENTION_RE = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{3,20})/g;

const EMOJI_RE = /:([a-z0-9_]+):/gi;
const KNOWN_EMOJIS = new Set(EMOJIS);

export function emojiImg(name) {
  const img = document.createElement('img');
  img.className = 'emoji';
  img.src = '/emoji/' + name + '.png';
  img.alt = ':' + name + ':'; // copying the text gives the name back
  img.title = ':' + name + ':';
  img.draggable = false;
  return img;
}

// Plain text with known :names: swapped for pictures. Unknown names stay as typed.
function withEmojis(text) {
  const out = [];
  let last = 0;
  let m;
  EMOJI_RE.lastIndex = 0;
  while ((m = EMOJI_RE.exec(text)) !== null) {
    const name = m[1].toLowerCase();
    if (!KNOWN_EMOJIS.has(name)) {
      EMOJI_RE.lastIndex = m.index + 1; // the closing colon may start the next emoji
      continue;
    }
    if (m.index > last) out.push(document.createTextNode(text.slice(last, m.index)));
    out.push(emojiImg(name));
    last = EMOJI_RE.lastIndex;
  }
  if (last < text.length) out.push(document.createTextNode(text.slice(last)));
  return out;
}

function mentionsOnly(text) {
  const out = [];
  let last = 0;
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(text)) !== null) {
    const start = m.index + m[1].length;
    if (start > last) out.push(...withEmojis(text.slice(last, start)));
    const a = document.createElement('a');
    a.className = 'mention';
    a.href = '#/u/' + encodeURIComponent(m[2]);
    a.textContent = '@' + m[2];
    out.push(a);
    last = start + 1 + m[2].length;
  }
  if (last < text.length) out.push(...withEmojis(text.slice(last)));
  return out;
}

// Plain https:// addresses become links. They open in a new tab, after the "You are leaving PostLogic" window.
// The address is shown in full (shortened only when very long), so a link cannot pretend to be another site.
function linkNode(raw) {
  let url = raw;
  let tail = '';
  while (/[.,!?;:'"]$/.test(url) || (url.endsWith(')') && !url.includes('('))) { tail = url.slice(-1) + tail; url = url.slice(0, -1); }
  let parsed;
  try { parsed = new URL(url); } catch (_) { return null; }
  if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) return null;
  const a = document.createElement('a');
  a.className = 'post-link';
  a.href = parsed.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer nofollow ugc';
  a.textContent = url.length > 60 ? url.slice(0, 57) + '...' : url;
  a.title = parsed.href;
  return [a, tail];
}

function withMentions(text) {
  const out = [];
  let last = 0;
  let m;
  URL_RE.lastIndex = 0;
  while ((m = URL_RE.exec(text)) !== null) {
    const made = linkNode(m[0]);
    if (!made) continue;
    if (m.index > last) out.push(...mentionsOnly(text.slice(last, m.index)));
    out.push(made[0]);
    last = m.index + m[0].length - made[1].length;
    URL_RE.lastIndex = last;
  }
  if (last < text.length) out.push(...mentionsOnly(text.slice(last)));
  return out;
}

export function renderRich(text) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(TAG_RE)) {
    if (m.index > last) frag.append(...withMentions(text.slice(last, m.index)));
    const span = document.createElement('span');
    span.className = 'c-' + m[1].toLowerCase();
    span.append(...withMentions(m[2]));
    frag.append(span);
    last = m.index + m[0].length;
  }
  if (last < text.length) frag.append(...withMentions(text.slice(last)));
  return frag;
}
