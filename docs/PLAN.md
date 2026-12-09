# Delivery plan, timeline and pricing

Estimates are in engineering hours for one senior full-stack developer; they are my own planning figures, not a quote. Price = hours x your agreed hourly rate (e.g. at an illustrative 70 EUR/h, multiply accordingly) plus hosting. Add 15% contingency.

| Phase | Scope | Hours | Calendar | Milestone / acceptance |
|---|---|---|---|---|
| 0. Foundation (**in this repo**) | Auth, tenants, quotes, files, chat (polling), orders, invoices, admin approval, 3 languages, Docker, CI, docs | done, needs a first test run and fixes | 1-2 days to verify | `npm test` green; demo on staging |
| 1. Hardening and launch | Real SMTP + emails (reset, approval, status change), staff/admin user management, own branding and remaining languages, ClamAV, backups to off-site, HTTPS proxy, monitoring (uptime + Sentry) | 50-70 | 2 weeks | Staging UAT signed off; production live |
| 2. Experience | SSE/WebSocket live updates, notifications centre, PDF invoices and quote PDFs, search/filters/pagination, audit-log viewer, Playwright e2e | 70-100 | 3 weeks | Internal users run daily work in the portal |
| 3. Design analysis | Parse DXF/SVG (dimensions, perimeter, letter count) to pre-fill quotes; optional AI-assisted PDF/DXF review behind a feature flag | 80-140 | 4-5 weeks | Measured accuracy on 30 real files |
| 4. Integrations | Payment provider (e.g. Mollie/Stripe), accounting export, ERP/CRM sync, SSO/OIDC, 2FA, GDPR export/delete tooling | 80-150 | 4-6 weeks | Per integration sign-off |

Total for phases 1-2 (a complete, productive portal): about 120-170 h, 5 weeks. Phases 3-4 are optional and scoped separately.

**Resources per phase**: 1 developer (+ 0.2 FTE designer for branding in phase 1; 0.2 QA from phase 2); a small VPS (2 vCPU, 4 GB, ~10-20 EUR/month), domain, transactional email (free tier to ~10 EUR/month), Sentry/uptime free tier; optional S3 storage ~5 EUR/month.

**Handover checklist**: repo transfer to the client org, secrets rotated and handed over via a password manager, `LICENSE` completed with the legal entity and a signed IP-assignment contract, dependency licence report, recorded deployment walkthrough, 30-day bug-fix period.
