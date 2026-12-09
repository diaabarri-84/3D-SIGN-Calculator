'use strict';
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { z } = require('zod');

const TOKEN_COOKIE = 'token';
const CSRF_COOKIE = 'csrf';
const TOKEN_TTL_SECONDS = 8 * 3600;

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function cookieOpts(cfg, httpOnly) {
  return { httpOnly, secure: cfg.cookieSecure, sameSite: 'strict', path: '/', maxAge: TOKEN_TTL_SECONDS * 1000 };
}

function issueSession(res, cfg, user) {
  const token = jwt.sign({ sub: user.id }, cfg.jwtSecret, { expiresIn: TOKEN_TTL_SECONDS, algorithm: 'HS256' });
  const csrf = crypto.randomBytes(24).toString('hex');
  res.cookie(TOKEN_COOKIE, token, cookieOpts(cfg, true));
  res.cookie(CSRF_COOKIE, csrf, cookieOpts(cfg, false)); // readable by the SPA, which echoes it in a header
  return csrf;
}

function clearSession(res) {
  res.clearCookie(TOKEN_COOKIE, { path: '/' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

function authenticate(db, cfg) {
  return (req, _res, next) => {
    const raw = req.cookies && req.cookies[TOKEN_COOKIE];
    if (!raw) return next(httpError(401, 'Not authenticated'));
    let payload;
    try {
      payload = jwt.verify(raw, cfg.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return next(httpError(401, 'Invalid or expired session'));
    }
    const user = db.prepare('SELECT id, company_id, email, full_name, role, status, locale FROM users WHERE id = ?').get(payload.sub);
    if (!user || user.status !== 'active') return next(httpError(401, 'Account not active'));
    req.user = user;
    next();
  };
}

// Double-submit cookie CSRF check for state-changing authenticated requests.
function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const cookie = req.cookies && req.cookies[CSRF_COOKIE];
  const header = req.get('x-csrf-token');
  if (!cookie || !header) return next(httpError(403, 'CSRF token missing'));
  const a = Buffer.from(cookie);
  const b = Buffer.from(header);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return next(httpError(403, 'CSRF token mismatch'));
  next();
}

const requireStaff = (req, _res, next) =>
  ['staff', 'admin'].includes(req.user.role) ? next() : next(httpError(403, 'Staff only'));

const requireAdmin = (req, _res, next) => (req.user.role === 'admin' ? next() : next(httpError(403, 'Admin only')));

const isStaff = (u) => u.role === 'staff' || u.role === 'admin';

// Returns the SQL fragment + params restricting rows to what the user may see.
function scope(user, column = 'company_id') {
  return isStaff(user) ? { sql: '1=1', params: [] } : { sql: `${column} = ?`, params: [user.company_id] };
}

function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const r = schema.safeParse(req[source]);
    if (!r.success) {
      const e = httpError(400, 'Validation failed');
      e.details = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return next(e);
    }
    req[source] = r.data;
    next();
  };
}

function audit(db) {
  const stmt = db.prepare('INSERT INTO audit_log (user_id, action, entity, entity_id, ip) VALUES (?,?,?,?,?)');
  return (req, action, entity = null, entityId = null, userId = req.user ? req.user.id : null) =>
    stmt.run(userId, action, entity, entityId, req.ip);
}

function errorHandler(err, _req, res, _next) {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({
    error: status === 500 ? 'Internal server error' : err.message,
    ...(err.details ? { details: err.details } : {}),
  });
}

module.exports = {
  z, httpError, issueSession, clearSession, authenticate, csrfGuard,
  requireStaff, requireAdmin, isStaff, scope, validate, audit, errorHandler,
};
