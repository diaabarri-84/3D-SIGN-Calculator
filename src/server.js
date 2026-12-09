'use strict';
try { process.loadEnvFile && process.loadEnvFile(); } catch { /* no .env file: use real environment */ }
const { load } = require('./config');
const { open } = require('./db');
const { createApp } = require('./app');

const cfg = load();
const db = open(cfg.databaseFile);
// Replace with a real SMTP/transactional-email sender in production (see README, Production step 5).
const mailer = { send: (to, subject, text) => console.log(`[mail] to=${to} subject="${subject}"\n${text}`) };

const server = createApp({ db, cfg, mailer }).listen(cfg.port, () => console.log(`Portal listening on :${cfg.port}`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => { db.close(); process.exit(0); }));
}
