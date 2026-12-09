'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { z, httpError, issueSession, clearSession, validate } = require('../middleware');

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const LOCALES = ['nl', 'en', 'ar', 'de', 'fr'];

const password = z.string().min(10, 'At least 10 characters').max(128);
const registerSchema = z.object({
  email: z.string().email().max(254),
  password,
  fullName: z.string().trim().min(2).max(100),
  companyName: z.string().trim().min(2).max(120),
  vatNumber: z.string().trim().max(30).optional(),
  locale: z.enum(LOCALES).default('en'),
});
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(128) });
const forgotSchema = z.object({ email: z.string().email() });
const resetSchema = z.object({ token: z.string().min(20).max(200), password });

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

module.exports = function authRoutes({ db, cfg, auth, csrf, audit, mailer }) {
  const r = express.Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: cfg.nodeEnv === 'test' ? 1000 : 30, standardHeaders: true, legacyHeaders: false });
  // Constant-time-ish dummy hash so unknown emails cost the same as wrong passwords.
  const dummyHash = bcrypt.hashSync('dummy-password', cfg.bcryptCost);

  // "Request an account": creates a pending user; staff must approve.
  r.post('/register', limiter, validate(registerSchema), (req, res) => {
    const b = req.body;
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(b.email)) {
      // Same response as success to avoid account enumeration.
      return res.status(202).json({ message: 'Request received. We will review it shortly.' });
    }
    const hash = bcrypt.hashSync(b.password, cfg.bcryptCost);
    const id = db.transaction(() => {
      const c = db.prepare('INSERT INTO companies (name, vat_number) VALUES (?,?)').run(b.companyName, b.vatNumber || null);
      return db.prepare(
        "INSERT INTO users (company_id, email, password_hash, full_name, role, status, locale) VALUES (?,?,?,?,'customer','pending',?)"
      ).run(c.lastInsertRowid, b.email, hash, b.fullName, b.locale).lastInsertRowid;
    })();
    audit(req, 'auth.register', 'user', Number(id), Number(id));
    res.status(202).json({ message: 'Request received. We will review it shortly.' });
  });

  r.post('/login', limiter, validate(loginSchema), (req, res, next) => {
    const { email, password: pw } = req.body;
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const fail = () => next(httpError(401, 'Invalid email or password'));
    if (!u) { bcrypt.compareSync(pw, dummyHash); return fail(); }
    if (u.locked_until && new Date(u.locked_until.replace(' ', 'T') + 'Z') > new Date()) {
      return next(httpError(429, 'Account temporarily locked. Try again later.'));
    }
    if (!bcrypt.compareSync(pw, u.password_hash)) {
      const fails = u.failed_logins + 1;
      if (fails >= MAX_FAILS) {
        db.prepare("UPDATE users SET failed_logins = 0, locked_until = datetime('now', ?) WHERE id = ?").run(`+${LOCK_MINUTES} minutes`, u.id);
      } else {
        db.prepare('UPDATE users SET failed_logins = ? WHERE id = ?').run(fails, u.id);
      }
      audit(req, 'auth.login_failed', 'user', u.id, u.id);
      return fail();
    }
    if (u.status === 'pending') return next(httpError(403, 'Your account is awaiting approval'));
    if (u.status !== 'active') return next(httpError(403, 'Account disabled'));
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(u.id);
    const csrfToken = issueSession(res, cfg, u);
    audit(req, 'auth.login', 'user', u.id, u.id);
    res.json({ user: pub(u), csrfToken });
  });

  r.post('/logout', auth, csrf, (req, res) => {
    audit(req, 'auth.logout', 'user', req.user.id);
    clearSession(res);
    res.status(204).end();
  });

  r.get('/me', auth, (req, res) => res.json({ user: pub(req.user) }));

  r.post('/forgot', limiter, validate(forgotSchema), (req, res) => {
    const u = db.prepare("SELECT id, email FROM users WHERE email = ? AND status = 'active'").get(req.body.email);
    if (u) {
      const token = crypto.randomBytes(32).toString('hex');
      db.prepare("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?,?, datetime('now','+1 hour'))").run(u.id, sha256(token));
      mailer.send(u.email, 'Password reset', `Use this token to reset your password (valid 1 hour): ${token}`);
      audit(req, 'auth.forgot', 'user', u.id, u.id);
    }
    res.status(202).json({ message: 'If the account exists, an email has been sent.' });
  });

  r.post('/reset', limiter, validate(resetSchema), (req, res, next) => {
    const row = db.prepare(
      "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')"
    ).get(sha256(req.body.token));
    if (!row) return next(httpError(400, 'Invalid or expired token'));
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?')
        .run(bcrypt.hashSync(req.body.password, cfg.bcryptCost), row.user_id);
      db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?").run(row.id);
    })();
    audit(req, 'auth.reset', 'user', row.user_id, row.user_id);
    res.status(204).end();
  });

  return r;
};

function pub(u) {
  return { id: u.id, email: u.email, fullName: u.full_name, role: u.role, locale: u.locale, companyId: u.company_id };
}
