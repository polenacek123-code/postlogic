# PostLogic

A small community site for the Roblox game **Build Logic**: profiles, groups (like subreddits), a global feed, pictures, coloured text, @mentions, and moderation tools.

Stack: Node.js (no framework, only the `pg` database driver) + plain HTML/CSS/JS in the browser. No build step. Database: PostgreSQL (Supabase free tier). Hosting: Render free tier.

## What you get

- Accounts with username + password, profile (picture, bio, Roblox username)
- **Follow** people (Follow button on their profile, follower / following lists, a **Following** feed, and a notification when someone follows you)
- **Search** for posts, people and groups
- A **Home** feed (everything), a **Global** feed (posts without a group) and **Groups** (anyone can create up to 5; admins can delete them)
- Posts with text (up to 1000 characters), one picture, and coloured text
- Comments, likes (the switch under a post), @mentions with a notification
- Reports: any user can report a post or comment
- Authors can delete their own posts and comments (the bin icon), in case they say something they did not mean to
- Moderation page for staff: reports queue, user list (ban / unban), activity log
- Admins can also make people moderators or admins, and keep a blocked-word list
- **Badges** (they replace the old tags): *just for show* (Verified, Content creator, Helper, Champion, Bug hunter) that moderators and admins can give, *badges that unlock something* (News, Webhook, Test account) that only admins can give, and *earned* badges the site gives out by itself (early member, one month, 10/100 followers, 10/100 likes). Badges stack and sit next to a role, for example MOD + CONTENT CREATOR. The first two show next to a name on posts; the profile shows all of them with a description
- **Link Discord:** Settings → Discord → **Link Discord**. Discord itself proves who the person is, so nobody can claim someone else's account. A linked account gets the **Verified** badge, skips the 2-hour picture wait and (if you set up the bot) the **Verified** role on your Discord server. Staff can see the linked Discord name
- **Polls:** the poll button in the composer adds 2 to 4 options (the post text is the question). One vote per person, results shown after voting, logged-out visitors see the results
- **News posts:** a person with the **News** badge gets a "Post as news" checkbox. The post is highlighted and is also sent to your Discord news channel
- **Webhook badge:** a person with the **Webhook** badge can connect up to 3 groups to a Discord webhook of their own (Settings → Send a group to Discord). Every new post in that group is also sent to their Discord channel. Good for a group about someone's own site that also has a Discord
- **Pop-ups:** staff can send a message that opens in a window with a **Continue** button the next time the person is on PostLogic. Colored text works. Moderators send to one normal user, admins to one person or **everyone**
- **Rules and terms** page (`/#/about`): the rules for everyone, rules for moderators, what happens when rules are broken, and the terms of service and privacy notes
- **Permanent ban (admins):** a banned account gets an **Erase permanently** button (Moderation → Users, or on its profile). It wipes the account and all its posts, comments, likes, follows and pictures for good. You have to type the username to confirm, and you can tick "keep the name reserved" so nobody can register it again. Without that tick the name is free again, so the person could sign up again with it. Nothing else about a person is stored (no email, no address), so PostLogic cannot block them any other way
- **Delete my account** (Settings): removes the account, posts, comments, likes and pictures. Owner accounts listed in `ADMIN_USERNAMES` cannot delete themselves (otherwise anyone could register that name and become admin)
- **Picture limit for new accounts:** nobody can upload a picture, post a picture or set a profile picture during their first 2 hours (staff are exempt). Change it with `NEW_ACCOUNT_PICTURE_HOURS` (0 turns it off)
- **Pinned posts:** moderators and admins can pin up to 3 posts per place (the Global/Home feed, or one group) with the pin button under a post
- **Clickable links:** addresses that start with `https://` become links. Every link to another site shows the "You are leaving PostLogic" window first
- **Mute and block** (profile page; lists in Settings): mute hides a person's posts and comments from you and silences their notifications. Block does the same, and they also cannot follow you or comment on your posts. Moderators and admins can be muted but not blocked
- **Leaving PostLogic** warning before any link to another website opens, and a **logo download** (PNG and SVG) on the Links page

### Writing posts

- **Coloured text:** select some words in the post box and click a colour dot. This writes `[red]like this[/red]`. Colours: green, red, blue, yellow, orange, purple, pink, cyan, white.
- **Emojis:** type `:happy:`, or press the smiley button and pick one. After typing `:` and two letters, suggestions appear (Tab takes the first). Works in posts, comments and pop-ups. To add one, put a square PNG (about 96x96) in `public/emoji/` and add its name to `public/js/emojis.js`.
- **Mentions:** type `@` and a username. Pressing Tab picks the first suggestion. The person gets a notification.
- No HTML, no links are made clickable (this is on purpose, it stops most spam and tricks).

## Roles

| Role | Can do |
| --- | --- |
| user | post, comment, like, report, create groups |
| mod | everything above, plus delete any post/comment, handle reports, ban/unban normal users |
| admin | everything above, plus ban mods, change roles, delete groups, edit the blocked-word list |

**You choose admins with `ADMIN_USERNAMES`.** Any username in that list becomes admin automatically when it registers or logs in. Those "owner" accounts can't be demoted or banned from the website. Make everyone else a moderator from **Moderation → Users** (admin only) using the dropdown next to their name.

> **Register your own admin account immediately after the first deploy.** Whoever registers a username in `ADMIN_USERNAMES` first gets admin, so be that person.

## Setup (about 20 minutes)

### 1. Supabase (database + pictures)

1. Create a free project at <https://supabase.com>. Save the database password you choose.
2. Click **Connect** at the top of the project and copy the **Session pooler** connection string. Put your real password where it says `[YOUR-PASSWORD]`.
   - Use the **pooler** string, not the "Direct connection" one. Render can't use IPv6, and the direct string needs it.
3. For pictures: open **Project Settings → API Keys** and copy the **Project URL** and the **secret key** (a legacy `service_role` key works too). Keep the secret key private. Never put it in GitHub or in the website code.
   - The server creates a public storage bucket called `postlogic` by itself the first time it starts.
   - If you skip this step the site still works, but pictures are stored in the database, which has a small size limit.

### 2. GitHub

1. Run `npm install` once on your computer. It creates `package-lock.json`, which you should commit too.
2. Create a GitHub repository and upload this whole folder. `.env` is ignored by git so your secrets stay off GitHub.

### 3. Render

1. On <https://render.com> choose **New → Blueprint** and pick your GitHub repo (it reads `render.yaml`). Or choose **New → Web Service** and use: Build command `npm install`, Start command `npm start`, plan **Free**.
2. Fill in the environment variables:

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `SESSION_SECRET` | a long random string (the Blueprint generates it) |
| `DATABASE_URL` | the Supabase Session pooler string from step 1 |
| `ADMIN_USERNAMES` | your username, e.g. `mrbuilder` (comma separated for more) |
| `SUPABASE_URL` | Project URL from step 1 (optional) |
| `SUPABASE_SERVICE_KEY` | the secret key from step 1 (optional) |

3. Deploy. Open your site, click **Sign up**, and register the exact username you put in `ADMIN_USERNAMES`. You are now admin: a **Moderation** link appears in the menu.

The database tables are created automatically on startup.

## Free tier reality check

- **Render sleeps.** A free web service goes to sleep after 15 minutes without visitors, and the next visitor waits about a minute while it wakes up. Render gives 750 free hours per month, which is enough for one service to run all month.
- **Keeping it awake (optional).** A free pinger such as UptimeRobot can request `https://YOUR-SITE.onrender.com/healthz/db` every 5-10 minutes. That keeps Render awake and also counts as activity for Supabase.
- **Supabase pauses.** A free Supabase project pauses after about a week with almost no activity (you get an email first). Real visitors or the pinger above prevent that. A paused project keeps its data and can be restored in the dashboard.
- **Don't use Render's free Postgres** for this. It expires after 30 days and is then deleted. That's why Supabase is used here. Any other PostgreSQL works too, just put its address in `DATABASE_URL`.
- Sessions, rate limits and the blocked-word cache live in the server's memory and reset when Render restarts the service. Logins survive restarts (they are signed cookies).

## Discord webhooks (optional)

PostLogic can post to two channels of your Discord server. Both are off until you add the address.

1. In Discord: channel settings → **Integrations** → **Webhooks** → **New Webhook** → **Copy Webhook URL**. Make one for the web-activity channel and one for the news channel.
2. In Render → your service → **Environment**, add:
   - `DISCORD_WEBHOOK_ACTIVITY` = the address for the web-activity channel. It posts "Thanks **username** on PostLogic for joining!" for every new account.
   - `DISCORD_WEBHOOK_NEWS` = the address for the news channel. It posts every pop-up that an admin sends **to everyone** (as an embed, without the colors, because Discord cannot show them). Pop-ups to one person are never posted.
3. Save. Render restarts the site by itself.

**These addresses are secrets**: anyone who has one can post in that channel. Put them only in Render's environment, never in GitHub or in a chat. If one leaks, delete the webhook in Discord and make a new one. Messages can never ping `@everyone`, `@here` or roles. If Discord is down or an address is wrong, the site works as usual and just skips the message (a note appears in Render's logs). The link in the news embed uses Render's own address; set `PUBLIC_URL` only if it is wrong (for example with a custom domain).

## Staff channel on Discord

Add a third webhook, `DISCORD_WEBHOOK_STAFF`, for a **private** channel that only staff can see. It receives every new report (who reported what, a short piece of the text, a link) and every moderator action (bans, deletions, pins, badges, pop-ups, role changes). Do not point it at a public channel: it contains usernames and pieces of reported text. Same rules as the other webhooks: the address is a secret and goes only into Render's Environment.

## Link Discord (optional)

This needs a free Discord application. It takes about 5 minutes and is optional: without it the Link Discord button says it is not set up.

1. Go to the **Discord Developer Portal** (discord.com/developers/applications) → **New Application** → name it PostLogic.
2. **OAuth2** → **Redirects** → add `https://YOUR-SITE.onrender.com/api/discord/callback` (your real address, exactly, no trailing slash). Save.
3. On the same OAuth2 page copy the **Client ID** and **Client Secret** (press *Reset Secret* if it is hidden).
4. In Render → Environment add `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`. The site address is taken from Render automatically; only if you use your own domain, also set `PUBLIC_URL` to it (`https://your.domain`). The redirect address in step 2 must match that address exactly.

That is enough for the **Verified** badge. To also give the **Verified role** on your Discord server (optional):

5. In the Developer Portal → **Bot** → **Reset Token** and copy it. Do not turn on any privileged intents, none are needed.
6. **OAuth2** → **URL Generator** → tick `bot` and the permission **Manage Roles** → open the link and add the bot to your PostLogic server.
7. In Discord → Server settings → **Roles**: create a role called *Verified* (cosmetic is fine). Drag the bot's own role **above** the Verified role, otherwise Discord refuses.
8. Turn on Developer Mode (User settings → Advanced), then right-click the server and **Copy Server ID**, and right-click the Verified role and **Copy Role ID**.
9. In Render → Environment add `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID` and `DISCORD_VERIFIED_ROLE_ID`.

How it behaves: if the person is not in your server yet, they still get the badge and a **Get the server role** button in Settings that they can press after joining. Unlinking removes the badge that linking gave (a Verified badge given by staff stays) and takes the role away. One Discord account can only be linked to one PostLogic account. `DISCORD_CLIENT_SECRET` and `DISCORD_BOT_TOKEN` are secrets: only in Render's Environment.

## Badges and the Webhook badge

- **Giving badges:** Moderation → Users → **Badges** next to a name. Tick or untick a badge and it saves at once (and is logged in the activity log). Moderators see only the just-for-show badges as clickable; the unlocking ones (News, Webhook) are greyed out for them. Moderators cannot change their own badges; admins can. Earned badges cannot be changed by hand. Add or rename badges in `src/badges.js` (the catalogue) and, if a badge should show next to names, in `BADGE_LOOK` in `public/js/ui.js`.
- **News badge:** gives the "Post as news" checkbox (5 news posts per hour). Make sure `DISCORD_WEBHOOK_NEWS` is set, otherwise news posts just stay on the site.
- **Webhook badge:** the person pastes a Discord webhook address and picks a group. PostLogic sends a test message first, so a wrong address is noticed at once. The address is stored **encrypted** (with a key made from `SESSION_SECRET`, so do not change `SESSION_SECRET` after people connected groups, or they have to connect again) and is never shown again. Only posts are sent, not comments. A connection switches itself off when Discord says the webhook was deleted. Taking the badge away stops the forwarding immediately. Because public posts are copied to someone else's Discord, only give this badge to people you trust.

## Test account badge

For accounts you use for testing (your own alt, or a trusted friend who helps you). Give it in Moderation → Users → Badges (admins only). It adds two tools to that account's Settings page:

- **Test the word filter:** type a word or phrase and press Enter. If the filter catches it, the word is deleted. If not, it is sent to the admins: it appears in Moderation → **Blocked words** under *Suggested by testers* (with how many times it was tried) with **Add to filter** and **Dismiss** buttons, and the staff Discord channel gets a short note with the word hidden behind a spoiler. A dismissed word does not come back. Limit: 60 tries per 10 minutes.
- **Test a pop-up:** write text (with colours, @mentions and links) and press *Show it to me*. A pop-up window opens for that account only. It is not saved, nobody else sees it, and it never comes back at the next login. Limit: 30 per 10 minutes.

Give this badge only to people you trust: trying words one by one shows which words are on the filter. Admins do not get the tools automatically; give yourself the badge if you want them.

## Pop-ups

- **Pop-ups:** Moderation → Pop-ups. Type a username (or tick *Send to everyone* as an admin), write the message, select words and click a colour dot to colour them, check the preview and send. The person sees it once, in a window they cannot skip with Escape, and it is marked as seen when they click Continue. People who sign up *after* an everyone pop-up was sent do not get it. The list under the form shows how many people have seen each pop-up, and you can remove one that people have not seen yet. Moderators can only send to normal users and only see their own pop-ups.
- The pop-up appears when someone opens the site or logs in, and within about a minute for people who already have it open.

## Moderation tips

- Report button (flag icon) on every post and comment from other people. Reports appear in **Moderation → Reports**: delete the content, dismiss the report, or ban the author.
- **Ban** needs a reason. The person sees it: right away if they are still logged in, and again if they try to log in. You can also tick "also delete all their posts and comments". Everything staff do is listed in **Activity log**.
- **Blocked words** (admin): whole words or phrases that are refused in posts, comments, bios, group names and usernames. It is basic. It won't catch creative spellings, so rely on reports too.
- **Pictures are the biggest risk** because nobody checks them before they show. If it gets busy, ask a few trusted players to be moderators. If it ever gets out of hand, set `IMAGES_ENABLED=false` in Render to turn pictures off completely (existing pictures stay visible until a moderator deletes the posts), or `REGISTRATION_OPEN=false` to close sign-ups.
- Rate limits are built in: posts, comments, uploads, sign-ups and login attempts are limited per user / per address.

## Run it on your own computer

You need Node 20+ and a PostgreSQL database (the Supabase one works, or a local one).

```bash
npm install
cp .env.example .env      # then edit it; on Windows just copy the file
# load the variables and start (Node 20.6+):
node --env-file=.env server.js
```

Open <http://localhost:3000>. For a local Postgres without SSL add `PGSSL=disable`.

To check that everything works end to end (creates throwaway accounts, so use a test database only):

```bash
ADMIN_USER=testboss BASE_URL=http://localhost:3000 node test/smoke.js
```
(`testboss` must be listed in `ADMIN_USERNAMES` and not registered yet.)

## Editing the Links page

The page at `/#/links` reads its list from `public/js/links.js`. To add a link, copy one of the commented example lines inside a section, remove the `//`, and fill in the name, the `https://` address and an optional short note. Sections with no links stay hidden. The secret sentence and the credits at the bottom are in the same file and in `linksView` in `public/js/views.js`.

## Project layout

```
server.js            web server, static files, security headers
src/config.js        settings from environment variables
src/db.js            database connection + tables (created automatically)
src/auth.js          passwords (scrypt) and signed session cookies
src/storage.js       picture upload (Supabase Storage, or the database as fallback)
src/moderation.js    blocked words + moderator log
src/discord.js       optional Discord webhooks (join messages, news, staff channel)
src/badges.js        the badge catalogue, who may give what, automatic badges
src/forwards.js      sends group posts to Webhook-badge connections
src/secrets.js       encrypts stored webhook addresses
src/routes/*.js      the API (auth, posts, groups, users, blocks, popups, forwards, discord, mod, notifications, upload)
src/relations.js     mute/block lookups and the new-account picture limit
public/emoji/        custom emoji pictures (the list is in public/js/emojis.js)
public/              the website (index.html, app.css, js/*.js, postlogic-logo.png / .svg)
test/smoke.js        end-to-end API check
```

## Simplified on purpose (features, not bugs)

- No email: **there is no "forgot password"**. I looked at Supabase Auth for this: its built-in email only reaches your own team members (and only a couple of emails per hour), so real users would need a separate email service plus collecting everyone's email address. That is a lot more setup and personal data for a small site, so it is not built. A user who forgets their password needs a new account (or you can delete the user in the Supabase table editor). Tell people to remember it.
- No direct messages yet and no editing posts (delete and repost).
- Search looks for words inside posts, usernames and group names. It is plain text matching (no typo-tolerance) and gets slower when there are hundreds of thousands of posts, which is far beyond a small community.
- One picture per post. Pictures are shrunk in the browser and saved as JPEG, so animated GIFs become still pictures.
- Likes only (no dislikes / voting). Feeds are newest first and don't update live: reload to see new posts.
- Comments are one level (no replies to replies).
- Following only affects the **Following** feed and notifications. Followers don't get anything else (no email).
- Only `https://` addresses become links in posts (plain `http://` stays text). Anyone can post a link, so the rules ban scam and advertising links and staff delete them.
- Mute and block only affect what *you* see plus the follow/comment limits above. A blocked person can still open your public posts and profile.
- Discord messages are one way (site to Discord) and best effort: if Discord is unreachable the message is simply lost, not retried.
- Just-for-show badges are only a look. Polls have one vote per person, no changing a vote and no ending date. Forwarding sends posts only (not comments, polls are sent as a list of options). Pop-ups are text only (colors, no pictures or links) and are not editable after sending, only removable.
- The rules page is written by me as a sensible starting point (including the age 13+ line and the privacy notes). It is not legal advice: read it and change what does not fit, in `rulesView` in `public/js/views.js`.
- Usernames can't be changed later.
