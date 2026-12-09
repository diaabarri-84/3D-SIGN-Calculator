# Architecture, UX, security, testing, delivery workflow

## 1. UI/UX analysis (basis and limits)

The only part of the reference portal visible without an account is its login page: language switcher, e-mail/password form, "request an account", "forgot password", an invitation hint, and a marketing panel listing: AI analysis of designs (PDF/DXF/SVG), real-time production progress, live collaboration, quotes and invoices in one place. The dashboard sits behind authentication and was **not inspected**; the screens below are designed from those stated functions, not copied.

| Area | Components | States |
|---|---|---|
| Public | login, request account, forgot/reset password, language select | loading, error (inline `role=alert`), success message, locked, pending approval |
| Shell | sidebar nav, user name, logout, language | role-based items (admin sees Account requests); mobile collapses to a top bar |
| Dashboard | 4 KPI cards, recent orders | empty ("Nothing here yet") |
| Quotes | list, request form, detail (status, price, files, chat) | requested, quoted, accepted, rejected, expired |
| Production | list, detail with 6-step progress bar and event timeline | received, design, production, finishing, shipped, delivered |
| Invoices | table with status badge | open, paid, void |
| Admin | pending account approvals | |

Flow: request account, admin approves, log in, request quote + upload design, staff prices it, customer accepts (order created), staff advances stages (customer sees the timeline), staff invoices, staff marks paid. Chat lives on the quote. "Real-time" is currently 5 s polling.

## 2. Stack and architecture

| Layer | Choice | Why |
|---|---|---|
| Backend | Node.js 22, Express 4, zod validation | Small, well known, easy to hire for; one language end to end |
| DB | SQLite (WAL) now; PostgreSQL later | Zero-ops for an MVP with tens of users; portable SQL; path in `DATABASE.md` |
| Frontend | Vanilla JS SPA, no build step | No toolchain to maintain, strict CSP without inline code. Move to React/Vue if the UI grows beyond ~15 screens |
| Packaging | Docker + reverse proxy (Caddy/nginx) | Reproducible deploy |

**Monolith.** One deployable, one database transaction boundary (accept quote creates order atomically). The domain is small and the team is small; microservices would add network failure modes, distributed transactions and ops cost with no benefit. Keep modules separated (`routes/auth`, `routes/portal`) so extraction is possible later (first candidates: file analysis worker, notifications).

Scalability: stateless auth (JWT in cookie) allows multiple instances once the DB is PostgreSQL and uploads are in object storage. Realistic single-node capacity is hundreds of concurrent users. Add SSE or WebSocket for live updates when polling load matters.

Patterns: thin route handlers, schema validation at the edge (`validate(zod)`), central `errorHandler` (no stack traces to clients; 500s logged), tenant scoping helper, append-only migrations, audit log for sensitive actions. Static assets are cacheable; the SPA lazy-loads data per view.

## 3. Security

- **Authentication**: bcrypt (cost 12), min 10-char passwords, generic login errors, constant-time dummy hash for unknown users, lockout 15 min after 5 failures, rate limit on auth endpoints, approval step before first login, single-use hashed reset tokens (1 h).
- **Sessions**: JWT (HS256, 8 h) in an `httpOnly`, `SameSite=Strict`, `Secure` (production) cookie. This is a first-party cookie session, not OAuth2: OAuth2/OIDC is only needed if you add SSO or third-party API clients; add it via an identity provider (Keycloak/Auth0/Entra) in front when that is required. Refresh tokens and server-side revocation are a planned hardening item (disabling a user already takes effect immediately because status is re-checked per request).
- **CSRF**: SameSite=Strict plus double-submit token (`csrf` cookie echoed in `X-CSRF-Token`, compared in constant time).
- **XSS**: UI only uses `textContent`; CSP `default-src 'self'`, no inline script/style, `frame-ancestors 'none'`; uploads are served as attachments with `nosniff` and a sandbox CSP so a malicious SVG cannot execute.
- **Authorisation**: roles customer/staff/admin; every tenant query scoped by `company_id`; foreign ids return 404.
- **Uploads**: extension allow-list, 20 MB cap, random on-disk names, PDF magic-byte check. Recommended before go-live: ClamAV scan on upload.
- **Sensitive data**: passwords and reset tokens only as hashes; secrets only via environment; HTTPS terminated at the proxy; encrypt backups; enable disk encryption on the server. GDPR: keep audit log, add an export/delete-account procedure (documented in the plan).
- Dependency hygiene: `npm audit` in CI, Dependabot/Renovate recommended.

## 4. Testing and QA

- `npm test` runs integration tests (`tests/api.test.js`) against an in-memory DB: auth, lockout, CSRF, role checks, full quote-to-invoice flow, tenant isolation, chat polling, upload validation, password reset.
- To add: unit tests for pure helpers, browser end-to-end tests (Playwright) for the login, quote and approval journeys, load tests (k6: 100 virtual users on `/api/quotes` and `/api/dashboard`, p95 < 300 ms target), OWASP ZAP baseline scan against staging.
- **Staging**: same Docker image as production, own `.env`, own volume, seeded with fake data, auto-deployed from `develop` (see CI). Never copy production customer data to staging without anonymising it.

## 5. Source control and delivery

Gitflow: `main` (production tags `vX.Y.Z`), `develop` (integration, deploys to staging), `feature/*` from develop, `release/*` for stabilisation, `hotfix/*` from main. PRs require passing CI and one review.

CI/CD (`.github/workflows/ci.yml`): install, lint, test, `npm audit`; `develop` deploys to staging; `main` deploys to production behind a manual approval (GitHub environment protection) after running `backup.sh`. Roll back by redeploying the previous tag and restoring the pre-deploy backup if a migration ran.

## 6. Error handling and resources

Errors are JSON `{error, details?}` with correct status codes; the SPA shows them inline and redirects to login on 401. Uploads stream to disk (multer), not memory. Health check at `/healthz` for the proxy/Docker.
