'use strict';
// Creates the first admin. Usage: npm run seed
try { process.loadEnvFile && process.loadEnvFile(); } catch { /* ignore */ }
const bcrypt = require('bcryptjs');
const { load } = require('../src/config');
const { open } = require('../src/db');

const cfg = load();
const email = process.env.SEED_ADMIN_EMAIL;
const pw = process.env.SEED_ADMIN_PASSWORD;
if (!email || !pw || pw.length < 12) {
  console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (>= 12 chars) in the environment.');
  process.exit(1);
}
const db = open(cfg.databaseFile);
if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
  console.log('Admin already exists, nothing to do.');
} else {
  db.prepare("INSERT INTO users (email, password_hash, full_name, role, status) VALUES (?,?,?,'admin','active')")
    .run(email, bcrypt.hashSync(pw, cfg.bcryptCost), 'Administrator');
  console.log(`Admin ${email} created. Change the password after first login.`);
}
db.close();
