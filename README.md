# Client Portal

Customer portal for a made-to-order manufacturer: customers request quotes, upload designs (PDF/DXF/SVG), chat with staff, follow production stages, and see invoices. Staff price quotes, advance orders, issue invoices; admins approve account requests. UI: English, Dutch, Arabic (RTL); add more in `public/i18n.js`.

This is an **original implementation** built from the publicly described feature set of a typical channel-letter customer portal. It uses no third-party branding, text, or assets. Set your own brand via `BRAND_NAME` and replace colours in `public/styles.css`.

## Quick start (development)

Requires Node.js 22.13+ (current LTS).

```powershell
npm install
copy .env.example .env      # then edit JWT_SECRET (>= 32 random chars)
npm run seed                # creates the first admin from SEED_ADMIN_* in .env
npm test
npm run dev                 # http://localhost:3000
```

## Production (Docker)

1. On the server: `git clone`, `cp .env.example .env`, set a strong `JWT_SECRET`, `BRAND_NAME`, and admin seed values.
2. `docker compose up -d --build` then `docker compose exec portal node scripts/seed.js`.
3. Put Caddy or nginx in front for HTTPS (the compose file binds to 127.0.0.1 only). `COOKIE_SECURE=true` is already set.
4. Schedule `scripts/backup.sh` daily (cron) and copy the output off-site.
5. Replace the console mailer in `src/server.js` with a real SMTP/transactional sender (password-reset emails depend on it).

## Layout

```
src/        config, db (migrations), middleware, routes/auth.js, routes/portal.js, app.js
public/     static SPA (no build step): index.html, app.js, i18n.js, styles.css
tests/      node:test + supertest integration tests
docs/       ARCHITECTURE.md, DATABASE.md, openapi.yaml, PLAN.md
scripts/    seed.js, backup.sh
.github/    CI/CD workflow
```

## 3D sign calculator

Built in: price illuminated LED letters, raised letters and lightboxes, then turn the result into a quote request. Admins set real prices in *Pricing settings*. **All default prices are placeholders.** See [docs/CALCULATOR.md](docs/CALCULATOR.md).

## Documentation

- [3D sign calculator: formulas, calibration, access rules](docs/CALCULATOR.md)
- [Architecture, UX analysis, security, testing, Git flow](docs/ARCHITECTURE.md)
- [Database & ER diagram, backup/migration](docs/DATABASE.md)
- [OpenAPI spec](docs/openapi.yaml) (open in Swagger Editor / Redoc)
- [Phases, timeline, pricing, resources](docs/PLAN.md)

## Status and known gaps

- All 10 integration tests pass on Node 26 (`npm test`). The database layer uses Node's built-in `node:sqlite` (Node >= 22.13), so no native compilation is needed.
- Not included (planned as phases in `docs/PLAN.md`): AI design analysis, real-time WebSocket/SSE (the UI polls every 5 s), email notifications, PDF invoices, online payment, 2FA, a staff-facing admin for creating staff accounts (use `scripts/seed.js` or SQL for now).

## Ownership and licence

The code in this repository is proprietary: all rights belong to the commissioning party (see `LICENSE`, fill in the legal entity name). Third-party dependencies keep their own open-source licences (MIT/ISC/BSD); run `npx license-checker --production` before delivery and attach the report.
