'use strict';
const crypto = require('crypto');

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function list(v) {
  return (v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function flag(v, dflt) {
  if (v === undefined || v === '') return dflt;
  return /^(1|true|yes|on)$/i.test(v);
}

const WEBHOOK_RE = /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
// Is this an address we may send to? Real Discord webhooks only (plus localhost when testing).
function isDiscordWebhook(url) {
  return WEBHOOK_RE.test(url) || (!isProd && /^http:\/\/localhost:\d+\//.test(url));
}

// Only real Discord webhook addresses are accepted (any address when testing locally).
function webhook(v) {
  const url = (v || '').trim();
  if (!url) return '';
  if (isDiscordWebhook(url)) return url;
  console.warn('A Discord webhook address was ignored because it does not look like https://discord.com/api/webhooks/...');
  return '';
}

const config = {
  isProd,
  port: parseInt(env.PORT, 10) || 3000,
  databaseUrl: env.DATABASE_URL || '',
  // In production this MUST be set (Render can generate it). In dev a random one is used,
  // which just means you get logged out whenever you restart the server.
  sessionSecret: env.SESSION_SECRET || (isProd ? '' : crypto.randomBytes(32).toString('hex')),
  // Usernames (comma separated) that automatically become admin when they register / log in.
  adminUsernames: list(env.ADMIN_USERNAMES),
  // Optional: Supabase Storage for pictures. Without these, pictures are stored in the database.
  supabaseUrl: (env.SUPABASE_URL || '').replace(/\/+$/, ''),
  supabaseKey: env.SUPABASE_SERVICE_KEY || '',
  bucket: env.SUPABASE_BUCKET || 'postlogic',
  // Optional Discord webhooks (secret URLs: only ever put them in Render's environment, never in GitHub).
  discordActivityWebhook: webhook(env.DISCORD_WEBHOOK_ACTIVITY),
  discordNewsWebhook: webhook(env.DISCORD_WEBHOOK_NEWS),
  discordStaffWebhook: webhook(env.DISCORD_WEBHOOK_STAFF), // private staff channel: reports and every moderation action
  // The site's own address, used for the link in news messages. Render sets RENDER_EXTERNAL_URL itself.
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''),
  // Brand-new accounts cannot add pictures for this many hours (staff are exempt). 0 turns the rule off.
  newAccountPictureHours: Number.isFinite(parseFloat(env.NEW_ACCOUNT_PICTURE_HOURS)) ? Math.max(0, parseFloat(env.NEW_ACCOUNT_PICTURE_HOURS)) : 2,
  // "Link Discord" (OAuth) and the optional server role. Needs PUBLIC_URL (or Render's own address) as the redirect address.
  discordClientId: (env.DISCORD_CLIENT_ID || '').trim(),
  discordClientSecret: (env.DISCORD_CLIENT_SECRET || '').trim(),
  discordBotToken: (env.DISCORD_BOT_TOKEN || '').trim(),
  discordGuildId: (env.DISCORD_GUILD_ID || '').trim(),
  discordVerifiedRoleId: (env.DISCORD_VERIFIED_ROLE_ID || '').trim(),
  isDiscordWebhook,
  registrationOpen: flag(env.REGISTRATION_OPEN, true),
  imagesEnabled: flag(env.IMAGES_ENABLED, true),
  onlyStaffCreateGroups: flag(env.ONLY_STAFF_CREATE_GROUPS, false),
  maxGroupsPerUser: 5,
  limits: { post: 1000, comment: 500, bio: 200 },
};

config.validate = function validate() {
  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL is not set (see .env.example).');
  if (isProd && config.sessionSecret.length < 16) {
    problems.push('SESSION_SECRET must be set to a long random string in production.');
  }
  if (problems.length) {
    throw new Error('Configuration problem:\n - ' + problems.join('\n - '));
  }
};

config.usesSupabaseStorage = () => !!(config.supabaseUrl && config.supabaseKey);

module.exports = config;
