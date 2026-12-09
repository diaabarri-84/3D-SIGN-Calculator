'use strict';
const path = require('path');

function load(overrides = {}) {
  const env = process.env;
  const cfg = {
    nodeEnv: env.NODE_ENV || 'development',
    port: Number(env.PORT || 3000),
    brandName: env.BRAND_NAME || 'Client Portal',
    jwtSecret: env.JWT_SECRET || '',
    databaseFile: env.DATABASE_FILE || './data/portal.db',
    uploadDir: path.resolve(env.UPLOAD_DIR || './data/uploads'),
    cookieSecure: env.COOKIE_SECURE === 'true',
    bcryptCost: Number(env.BCRYPT_COST || 12),
    maxUploadBytes: 20 * 1024 * 1024,
    ...overrides,
  };
  if (cfg.nodeEnv === 'production' && (cfg.jwtSecret.length < 32 || cfg.jwtSecret.startsWith('change-me'))) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters in production');
  }
  if (!cfg.jwtSecret) throw new Error('JWT_SECRET is required');
  return cfg;
}

module.exports = { load };
