# Deployment

The app is one Node process with a SQLite file and an uploads folder, so it needs **one instance and one persistent disk**.
Do not use serverless/ephemeral platforms (data would vanish) and do not run more than one instance.

## Before you deploy (all options)

1. Generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` and keep it in the platform's secret store, never in Git.
2. Choose a strong admin password (12+ chars). Seed once; do not reuse any password that has appeared in a screenshot or chat.
3. Set `COOKIE_SECURE=true` (needs HTTPS, which all options below provide).
4. Real prices: after first login open **Pricing settings**. Defaults are placeholders.
5. Email (password reset) is not wired to SMTP yet: the reset token is only printed to the server log (`[mail]` line), so customers cannot reset on their own and log access exposes tokens. Add SMTP in `src/server.js` (replace the `mailer`) before real use.

## Option A: Fly.io (simplest, about 5 USD/month)

```powershell
fly auth login
fly launch --no-deploy --copy-config      # pick a unique app name when asked; say no to databases
fly volumes create portal_data --size 3 --region arn
fly secrets set JWT_SECRET=<generated-secret> SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD=<strong-password>
fly deploy
fly ssh console -C "node scripts/seed.js"
fly secrets unset SEED_ADMIN_PASSWORD
```

Custom domain: `fly certs add portal.yourdomain.com`, then add the DNS records it prints.

## Option B: Render

Create a Blueprint from the repo (`render.yaml`). It provisions a Docker web service with a 5 GB disk and a generated `JWT_SECRET`.
Then, in the service Shell tab, run the seed with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` set for that command only.

## Option C: your own VPS (Docker + Caddy)

```bash
git clone <repo> && cd client-portal
cp .env.example .env     # edit JWT_SECRET, BRAND_NAME; keep SEED_* only until seeded
docker compose up -d --build
docker compose exec portal node scripts/seed.js
```

Install Caddy, use the provided `Caddyfile` with your domain, and `systemctl reload caddy`. The container listens only on 127.0.0.1.

## Backups

SQLite lives in `/app/data/portal.db`, uploads in `/app/data/uploads`. `scripts/backup.sh` makes a consistent copy with `VACUUM INTO`.
Schedule it daily and copy the result off the machine (Fly: `fly volumes snapshots` also helps). Test a restore once.

## Updating

Push to Git, then `fly deploy` (or Render auto-deploys, or `git pull && docker compose up -d --build`). Migrations run automatically on start and are append-only.
If you change `client-src/`, run `npm run build:client` and commit `public/vendor/` first.

## Checks after deploy

- `https://your-domain/healthz` returns `{"ok":true}`.
- Log in, open the calculator, confirm the 3D preview loads.
- Response headers include a CSP and the session cookie is `Secure; HttpOnly`.

