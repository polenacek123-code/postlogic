'use strict';
const storage = require('../storage');
const config = require('../config');
const { HttpError, rateLimit } = require('../http');
const relations = require('../relations');
const { needUser, isStaff } = require('../util');

const MAX_BYTES = 1.5 * 1024 * 1024; // the browser shrinks pictures before upload, so this is generous

module.exports = function routes(router) {
  // Body: { data: "<base64 of a JPEG/PNG/WebP>" }  ->  { url }
  router.post('/api/upload', async (ctx) => {
    const me = needUser(ctx);
    if (!config.imagesEnabled) throw new HttpError(403, 'Pictures are turned off right now.');
    const lock = relations.picturesLockedUntil(me);
    if (lock) {
      throw new HttpError(403, `New accounts can add pictures after ${lock.toISOString()}. Please come back a bit later.`);
    }
    if (!isStaff(me)) rateLimit('upload:' + me.id, 12, 10 * 60 * 1000);
    const data = ctx.body.data;
    if (typeof data !== 'string' || data.length < 100) throw new HttpError(400, 'No picture received.');
    const buf = Buffer.from(data, 'base64');
    if (buf.length > MAX_BYTES) throw new HttpError(413, 'That picture is too big (max 1.5 MB after shrinking).');
    const url = await storage.saveImage(buf);
    return { url };
  }, { limit: 2.4 * 1024 * 1024 });
};
