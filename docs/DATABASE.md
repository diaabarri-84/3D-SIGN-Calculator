# Database

SQLite (WAL mode, foreign keys on) for the MVP. Schema is in `src/db.js` as an append-only migration list, versioned with `PRAGMA user_version`.

## ER diagram

```mermaid
erDiagram
  companies ||--o{ users : employs
  companies ||--o{ quotes : owns
  companies ||--o{ orders : owns
  companies ||--o{ invoices : billed
  users ||--o{ quotes : creates
  users ||--o{ messages : writes
  users ||--o{ password_resets : requests
  quotes ||--o{ quote_files : has
  quotes ||--o{ messages : discussion
  quotes ||--o| orders : "accepted becomes"
  orders ||--o{ order_events : timeline
  orders ||--o| invoices : "billed by"
  users ||--o{ audit_log : acts
```

## Tables

| Table | Purpose | Key constraints |
|---|---|---|
| companies | Tenant. All customer data hangs off a company | |
| users | Login identity; role `customer/staff/admin`; status `pending/active/disabled` | unique email (case-insensitive), lockout columns |
| password_resets | Hashed (SHA-256) single-use tokens, 1 h expiry | token_hash unique |
| quotes | Request, then price, then decision | status CHECK, qty > 0, price >= 0 |
| quote_files | Metadata for uploads; bytes on disk under random names | stored_name unique |
| orders | Created atomically on quote acceptance; `stage` moves forward only | quote_id unique |
| order_events | Immutable production timeline | |
| invoices | One per order; amounts in integer cents | number unique, order unique (enforced in code) |
| messages | Per-quote chat | index (quote_id, id) for polling |
| audit_log | Who did what, from which IP | |

Money is stored as integer cents plus currency. Timestamps are UTC text.

## Tenant isolation

Every query on tenant data goes through `scope(user)` (`src/middleware.js`), which adds `company_id = ?` for customers. Foreign tenant ids answer 404, not 403. Covered by the test "tenant isolation".

## Backup

- `scripts/backup.sh`: online-consistent copy through SQLite's backup API plus a tarball of `uploads/`; run daily, keep 30 days, replicate off-site (encrypted).
- Test a restore quarterly: copy the `.db` into a staging volume and start the app.
- RPO is up to 24 h (shorten with hourly runs or Litestream streaming replication); RTO is under 1 h with Docker.

## Migration and scaling path

- Schema change: append a new string to `MIGRATIONS`; it is applied transactionally on startup. Never edit an applied one.
- When you need more than one app instance, high write concurrency, or managed backups, move to PostgreSQL. SQL here is deliberately portable (no SQLite-only features apart from `datetime('now')` and `COLLATE NOCASE`, which map to `now()` and `citext`). Steps: add a pg adapter behind the same query helpers, export with `sqlite3 .dump`, convert, import, switch `DATABASE_URL`.
- Move uploads to S3-compatible storage at the same time (store the object key in `stored_name`).
