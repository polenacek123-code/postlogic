'use strict';
const crypto = require('crypto');
const config = require('./config');

// Webhook addresses are secrets, so they are stored encrypted (AES-256-GCM), with a key made from SESSION_SECRET.
// If SESSION_SECRET is ever changed, stored webhooks can no longer be read and their owners have to add them again.
const key = () => crypto.scryptSync(String(config.sessionSecret), 'postlogic-secrets-v1', 32);

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

function decrypt(blob) {
  try {
    const [v, iv, tag, data] = String(blob).split(':');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

module.exports = { encrypt, decrypt };
