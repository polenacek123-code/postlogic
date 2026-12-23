'use strict';
const db = require('./db');
const discord = require('./discord');
const secrets = require('./secrets');

// Webhook badge: when a post is made in a group, it is also sent to every Discord channel that someone
// connected to that group. A connection stops by itself when Discord says the webhook no longer exists.
async function forwardPost(groupId, post) {
  const { rows } = await db.query(
    `select f.id, f.webhook, f.failures from group_forwards f
     join users u on u.id = f.user_id
     where f.group_id = $1 and not f.disabled and not u.banned
       and exists (select 1 from user_badges b where b.user_id = f.user_id and b.badge = 'webhook')`,
    [groupId]
  );
  for (const f of rows) {
    const url = secrets.decrypt(f.webhook);
    if (!url) { await db.query('update group_forwards set disabled = true where id = $1', [f.id]); continue; }
    const status = await discord.postTo(url, {
      embeds: [discord.postEmbed(post, { title: 'New post in ' + (post.group ? post.group.name : 'PostLogic'), footer: 'by ' + post.author.username + ' on PostLogic' })],
    });
    if (status >= 200 && status < 300) {
      if (f.failures) await db.query('update group_forwards set failures = 0 where id = $1', [f.id]);
    } else if ([401, 403, 404, 410].includes(status)) {
      await db.query('update group_forwards set disabled = true where id = $1', [f.id]);
    } else {
      await db.query('update group_forwards set failures = failures + 1, disabled = (failures + 1 >= 5) where id = $1', [f.id]);
    }
  }
}

module.exports = { forwardPost };
