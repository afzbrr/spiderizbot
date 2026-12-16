const { app } = require('../bot/index');

module.exports = function handler(req, res) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    res.once('finish', done);
    res.once('close', done);
    app(req, res, (err) => {
      if (err) {
        console.error('[Vercel] Express unhandled error:', err && err.message ? err.message : err);
        if (!res.headersSent) {
          res.status(500).json({ ok: false, error: 'Internal Server Error' });
        }
      }
      done();
    });
  });
};
