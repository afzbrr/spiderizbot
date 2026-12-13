const { app, ensureRemoteReady } = require('../bot/index');

module.exports = async function handler(req, res) {
  try {
    await ensureRemoteReady();
  } catch (err) {
    console.error('[Vercel] ensureRemoteReady error:', err && err.message ? err.message : err);
  }
  return app(req, res);
};
