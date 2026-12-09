'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { authenticate, csrfGuard, audit: auditFactory, errorHandler, httpError } = require('./middleware');

function createApp({ db, cfg, mailer }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind one reverse proxy (nginx/Caddy/Traefik)

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null, // TLS is terminated by the proxy; this breaks plain-http local dev (Safari)
      },
    },
  }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const audit = auditFactory(db);
  const auth = authenticate(db, cfg);
  const deps = { db, cfg, auth, csrf: csrfGuard, audit, mailer: mailer || { send() {} } };

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });
  app.get('/api/config', (_req, res) => res.json({ brandName: cfg.brandName }));

  app.use('/api/auth', require('./routes/auth')(deps));
  app.use('/api', auth, csrfGuard, require('./routes/portal')(deps));
  app.use('/api', (_req, _res, next) => next(httpError(404, 'Not found')));

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: cfg.nodeEnv === 'production' ? '1h' : 0 }));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
