'use strict';
const config = require('./config');
const { stripMarkup } = require('./util');

// Optional Discord webhooks. Both are "best effort": if a webhook is missing, slow or Discord
// is down, PostLogic carries on as normal and the person never notices.
//   DISCORD_WEBHOOK_ACTIVITY  -> "thanks for joining" messages (web-activity channel)
//   DISCORD_WEBHOOK_NEWS      -> pop-ups that staff send to everyone (news channel)

// Posts to a webhook and resolves with the HTTP status (0 when Discord could not be reached). Never throws.
async function postTo(url, payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // parse: [] means nothing in the text can ping @everyone, @here, roles or people
      body: JSON.stringify({ username: 'PostLogic', allowed_mentions: { parse: [] }, ...payload }),
      signal: ctrl.signal,
    });
    if (!r.ok) console.warn('Discord webhook answered', r.status);
    return r.status;
  } catch (e) {
    console.warn('Discord webhook failed:', e.name === 'AbortError' ? 'timed out' : e.message);
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

function send(url, payload) {
  if (!url) return;
  postTo(url, payload);
}

// Underscores in usernames would turn into Discord formatting otherwise.
const escapeMd = (s) => String(s).replace(/([\\*_~`|>])/g, '\\$1');

function announceJoin(username) {
  send(config.discordActivityWebhook, { content: `\u{1F44B} Thanks **${escapeMd(username)}** on PostLogic for joining!` });
}

// Colored text cannot be shown in Discord, so the colour tags are removed.
function announcePopup(body, senderName) {
  send(config.discordNewsWebhook, {
    embeds: [{
      title: 'PostLogic news',
      url: config.publicUrl || undefined,
      description: stripMarkup(body).slice(0, 4000),
      color: 0x35e272,
      footer: { text: 'Sent by ' + senderName + ' as a pop-up on PostLogic' },
      timestamp: new Date().toISOString(),
    }],
  });
}

const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const link = (path) => (config.publicUrl ? config.publicUrl + path : '');

// Everything moderators and admins do (ban, delete, pin, tags, pop-ups ...) goes to the private staff channel.
function staffLog(actor, action, target, note) {
  const lines = [`\u{1F6E1}\uFE0F **${escapeMd(actor)}** ${escapeMd(action)}${target ? ' \u00b7 ' + escapeMd(target) : ''}`];
  if (note) lines.push('> ' + escapeMd(oneLine(note, 300)));
  send(config.discordStaffWebhook, { content: lines.join('\n') });
}

// A tester found a word the filter does not catch. The word is hidden behind a spoiler in the staff channel.
function staffSuggestion(tester, word) {
  const url = link('/#/mod');
  send(config.discordStaffWebhook, { content: `\u{1F9EA} **${escapeMd(tester)}** tried a word the filter does not catch: ||${escapeMd(word)}||${url ? `\nAdmins: review it under Moderation > Blocked words (${url})` : ''}` });
}

function staffReport({ reporter, what, author, reason, excerpt, postId }) {
  const lines = [`\u{1F6A9} **New report** by **${escapeMd(reporter)}** on a ${what} by **${escapeMd(author)}**`, `Reason: ${escapeMd(oneLine(reason, 300))}`];
  if (excerpt) lines.push('> ' + escapeMd(oneLine(stripMarkup(excerpt), 200)));
  const url = postId ? link('/#/post/' + postId) : '';
  lines.push(url ? `Open: ${url}  \u00b7  Reports: ${link('/#/mod')}` : (link('/#/mod') ? 'Reports: ' + link('/#/mod') : ''));
  send(config.discordStaffWebhook, { content: lines.filter(Boolean).join('\n') });
}

const absolute = (u) => (!u ? undefined : /^https?:\/\//.test(u) ? u : config.publicUrl ? config.publicUrl + u : undefined);

// What a post looks like when it is copied to Discord (news channel, or a group forwarded by a webhook badge holder).
function postEmbed(post, { title, footer }) {
  let text = stripMarkup(post.body || '');
  if (post.poll) text += (text ? '\n\n' : '') + post.poll.options.map((o) => '\u25AB ' + o.text).join('\n');
  return {
    title,
    url: config.publicUrl ? config.publicUrl + '/#/post/' + post.id : undefined,
    description: text.slice(0, 1800) || undefined,
    color: 0x35e272,
    image: post.image ? { url: absolute(post.image) } : undefined,
    footer: { text: footer },
    timestamp: new Date().toISOString(),
  };
}

// A post marked as news (needs the News badge) goes to the news channel.
function announceNews(post) {
  send(config.discordNewsWebhook, { embeds: [postEmbed(post, { title: 'PostLogic news', footer: 'Posted by ' + post.author.username })] });
}

module.exports = { announceJoin, announcePopup, announceNews, postEmbed, postTo, staffLog, staffReport, staffSuggestion };
