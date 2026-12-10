'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { z, httpError, requireStaff, requireAdmin, isStaff, scope, validate } = require('../middleware');
const pricing = require('../pricing');

const STAGES = ['received', 'design', 'production', 'finishing', 'shipped', 'delivered'];
const ALLOWED_EXT = { '.pdf': 'application/pdf', '.dxf': 'application/dxf', '.svg': 'image/svg+xml' };

const quoteCreate = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().max(5000).default(''),
  quantity: z.number().int().min(1).max(100000).default(1),
  calc: pricing.inputSchema.optional(), // calculator inputs; the server recomputes the estimate itself
});
const designSchema = z.object({
  name: z.string().trim().min(1).max(100),
  spec: z.record(z.string(), z.any()).refine((o) => JSON.stringify(o).length <= 20000, 'Design is too large'),
  svgText: z.string().max(300_000).nullable().optional(),
});
const profileSchema = z.object({
  family: z.enum(['channel', 'milled', 'lightbox']),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(200).default(''),
  type: z.enum(pricing.TYPES),
  faceMaterial: z.string().min(1).max(40),
  sideMaterial: z.string().min(1).max(40),
  depthCm: z.number().min(0.5).max(60),
  defaultLight: z.string().max(40).nullable().optional(),
  priceAdjustPercent: z.number().min(-90).max(500).default(0),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});
const priceSchema = z.object({ priceCents: z.number().int().min(0).max(100_000_000) });
const messageSchema = z.object({ body: z.string().trim().min(1).max(4000) });
const stageSchema = z.object({ stage: z.enum(STAGES), note: z.string().trim().max(500).default('') });
const invoiceCreate = z.object({ dueDays: z.number().int().min(0).max(120).default(30) });
const invoiceStatus = z.object({ status: z.enum(['paid', 'void']) });
const idParam = (req, _res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return next(httpError(400, 'Invalid id'));
  req.id = id;
  next();
};

module.exports = function portalRoutes({ db, cfg, audit }) {
  const r = express.Router();
  fs.mkdirSync(cfg.uploadDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: cfg.uploadDir,
      filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
    }),
    limits: { fileSize: cfg.maxUploadBytes, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      ext in ALLOWED_EXT ? cb(null, true) : cb(httpError(400, 'Only PDF, DXF and SVG files are allowed'));
    },
  });

  function loadQuote(req, id) {
    const s = scope(req.user);
    const q = db.prepare(`SELECT * FROM quotes WHERE id = ? AND ${s.sql}`).get(id, ...s.params);
    if (!q) throw httpError(404, 'Quote not found'); // 404 (not 403) so ids of other tenants are not revealed
    return q;
  }
  function loadOrder(req, id) {
    const s = scope(req.user);
    const o = db.prepare(`SELECT * FROM orders WHERE id = ? AND ${s.sql}`).get(id, ...s.params);
    if (!o) throw httpError(404, 'Order not found');
    return o;
  }
  const wrap = (fn) => (req, res, next) => { try { fn(req, res, next); } catch (e) { next(e); } };

  // ---- Dashboard ----
  r.get('/dashboard', wrap((req, res) => {
    const s = scope(req.user);
    const count = (sql) => db.prepare(sql).get(...s.params).n;
    res.json({
      openQuotes: count(`SELECT COUNT(*) n FROM quotes WHERE ${s.sql} AND status IN ('requested','quoted')`),
      ordersInProduction: count(`SELECT COUNT(*) n FROM orders WHERE ${s.sql} AND stage NOT IN ('delivered')`),
      unpaidInvoices: count(`SELECT COUNT(*) n FROM invoices WHERE ${s.sql} AND status = 'open'`),
      unpaidTotalCents: count(`SELECT COALESCE(SUM(amount_cents),0) n FROM invoices WHERE ${s.sql} AND status = 'open'`),
      recentOrders: db.prepare(
        `SELECT o.id, o.stage, q.title FROM orders o JOIN quotes q ON q.id = o.quote_id
         WHERE ${s.sql.replace('company_id', 'o.company_id')} ORDER BY o.id DESC LIMIT 5`
      ).all(...s.params),
    });
  }));

  // ---- 3D sign calculator ----
  const getPricingConfig = () => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'pricing'").get();
    if (!row) return pricing.DEFAULT_CONFIG;
    const parsed = pricing.configSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : pricing.DEFAULT_CONFIG;
  };
  const companyTerms = (companyId) => {
    if (!companyId) return null;
    const row = db.prepare('SELECT pricing_json FROM companies WHERE id = ?').get(companyId);
    if (!row || !row.pricing_json) return null;
    const p = pricing.customerPricingSchema.safeParse(JSON.parse(row.pricing_json));
    return p.success ? p.data : null;
  };
  // Shop defaults with this customer's own terms applied on top.
  const effectiveConfig = (companyId) => pricing.applyCustomer(getPricingConfig(), companyTerms(companyId));
  const runEstimate = (input, companyId) => {
    try {
      const profile = input.profileId ? db.prepare('SELECT price_adjust_percent AS p FROM profiles WHERE id = ? AND active = 1').get(input.profileId) : null;
      return pricing.estimate(input, effectiveConfig(companyId), { profileAdjustPercent: profile ? profile.p : 0 });
    } catch (e) {
      if (e instanceof pricing.PricingError) throw httpError(400, e.message);
      throw e;
    }
  };
  const profileDto = (p) => ({
    id: p.id, family: p.family, name: p.name, description: p.description, type: p.type,
    faceMaterial: p.face_material, sideMaterial: p.side_material, depthCm: p.depth_cm,
    defaultLight: p.default_light, priceAdjustPercent: p.price_adjust_percent, active: !!p.active, sortOrder: p.sort_order,
  });
  // Staff have no company; they may price "as" a customer with ?companyId=.
  const pricingCompany = (req) => (isStaff(req.user) ? Number(req.query.companyId) || null : req.user.company_id);

  r.get('/calculator/options', wrap((req, res) => {
    const c = effectiveConfig(pricingCompany(req));
    res.json({
      types: pricing.TYPES,
      materials: Object.entries(c.materials).map(([key, m]) => ({ key, label: m.label, color: m.color })),
      lightColors: Object.entries(c.lightColors).map(([key, l]) => ({ key, label: l.label, color: l.color })),
      mountingOptions: Object.entries(c.mountingOptions).map(([key, m]) => ({ key, label: m.label })),
      fonts: [
        { key: 'roboto', label: 'Sans bold' }, { key: 'roboto_light', label: 'Sans light' },
        { key: 'slab', label: 'Serif (slab)' }, { key: 'script', label: 'Script' },
      ],
      profiles: db.prepare('SELECT * FROM profiles WHERE active = 1 ORDER BY sort_order, id').all().map(profileDto),
      currency: c.currency, vatPercent: c.vatPercent,
      showEstimate: isStaff(req.user) || c.customersSeeEstimate,
      instantQuotes: !!c.instantQuotes,
    });
  }));
  r.post('/calculator/estimate', validate(pricing.inputSchema), wrap((req, res) => {
    const companyId = pricingCompany(req);
    const c = effectiveConfig(companyId);
    if (!isStaff(req.user) && !c.customersSeeEstimate) throw httpError(403, 'Estimates are provided by our team after you request a quote');
    const e = runEstimate(req.body, companyId);
    res.json(isStaff(req.user) ? e : pricing.publicView(e));
  }));

  r.get('/calculator/config', requireAdmin, wrap((_req, res) => res.json(getPricingConfig())));

  r.put('/calculator/config', requireAdmin, validate(pricing.configSchema), wrap((req, res) => {
    // Do not let an admin delete a material or light colour that an active profile still uses.
    for (const p of db.prepare('SELECT name, face_material, side_material, default_light FROM profiles WHERE active = 1').all()) {
      if (!req.body.materials[p.face_material] || !req.body.materials[p.side_material]) throw httpError(400, `Profile "${p.name}" uses a material you removed. Change or disable the profile first.`);
      if (p.default_light && !req.body.lightColors[p.default_light]) throw httpError(400, `Profile "${p.name}" uses a light colour you removed. Change or disable the profile first.`);
    }
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('pricing', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(JSON.stringify(req.body));
    audit(req, 'pricing.update', 'settings');
    res.status(204).end();
  }));

  // ---- Quotes ----
  r.get('/quotes', wrap((req, res) => {
    const s = scope(req.user);
    res.json(db.prepare(`SELECT * FROM quotes WHERE ${s.sql} ORDER BY id DESC LIMIT 200`).all(...s.params).map((q) => quoteDto(q, isStaff(req.user))));
  }));

  r.post('/quotes', validate(quoteCreate), wrap((req, res) => {
    if (!req.user.company_id) throw httpError(400, 'User has no company');
    const b = req.body;
    let calcJson = null, suggested = null, instantPrice = null;
    if (b.calc) {
      const e = runEstimate(b.calc, req.user.company_id);
      calcJson = JSON.stringify(b.calc);
      suggested = e.sellCents;
      // Instant quote: the customer already saw this price, so it can be accepted straight away. Staff may still revise it.
      if (effectiveConfig(req.user.company_id).instantQuotes && effectiveConfig(req.user.company_id).customersSeeEstimate) instantPrice = e.sellCents;
    }
    const id = db.prepare('INSERT INTO quotes (company_id, created_by, title, description, quantity, calc_json, suggested_price_cents, price_cents, status, currency) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(req.user.company_id, req.user.id, b.title, b.description, b.calc ? b.calc.quantity : b.quantity, calcJson, suggested, instantPrice, instantPrice === null ? 'requested' : 'quoted', getPricingConfig().currency).lastInsertRowid;
    audit(req, 'quote.create', 'quote', Number(id));
    res.status(201).json(quoteDto(db.prepare('SELECT * FROM quotes WHERE id = ?').get(id), isStaff(req.user)));
  }));

  r.get('/quotes/:id', idParam, wrap((req, res) => {
    const q = loadQuote(req, req.id);
    const files = db.prepare('SELECT id, original_name, mime, size_bytes, created_at FROM quote_files WHERE quote_id = ?').all(q.id);
    res.json({ ...quoteDto(q, isStaff(req.user)), files });
  }));

  // Staff sets/updates the price -> status "quoted".
  r.put('/quotes/:id/price', idParam, requireStaff, validate(priceSchema), wrap((req, res) => {
    const q = loadQuote(req, req.id);
    if (!['requested', 'quoted'].includes(q.status)) throw httpError(409, `Cannot price a quote in status ${q.status}`);
    db.prepare("UPDATE quotes SET price_cents = ?, status = 'quoted', updated_at = datetime('now') WHERE id = ?").run(req.body.priceCents, q.id);
    audit(req, 'quote.price', 'quote', q.id);
    res.json(quoteDto(db.prepare('SELECT * FROM quotes WHERE id = ?').get(q.id), true));
  }));

  // Customer decision. Accepting creates the production order atomically.
  r.post('/quotes/:id/accept', idParam, wrap((req, res) => {
    if (isStaff(req.user)) throw httpError(403, 'Only the customer can accept a quote');
    const q = loadQuote(req, req.id);
    if (q.status !== 'quoted') throw httpError(409, 'Only quoted quotes can be accepted');
    const orderId = db.transaction(() => {
      db.prepare("UPDATE quotes SET status = 'accepted', updated_at = datetime('now') WHERE id = ?").run(q.id);
      const oid = db.prepare('INSERT INTO orders (quote_id, company_id) VALUES (?,?)').run(q.id, q.company_id).lastInsertRowid;
      db.prepare("INSERT INTO order_events (order_id, stage, note, created_by) VALUES (?, 'received', 'Order created from accepted quote', ?)").run(oid, req.user.id);
      return Number(oid);
    })();
    audit(req, 'quote.accept', 'quote', q.id);
    res.status(201).json({ orderId });
  }));

  r.post('/quotes/:id/reject', idParam, wrap((req, res) => {
    if (isStaff(req.user)) throw httpError(403, 'Only the customer can reject a quote');
    const q = loadQuote(req, req.id);
    if (q.status !== 'quoted') throw httpError(409, 'Only quoted quotes can be rejected');
    db.prepare("UPDATE quotes SET status = 'rejected', updated_at = datetime('now') WHERE id = ?").run(q.id);
    audit(req, 'quote.reject', 'quote', q.id);
    res.status(204).end();
  }));

  // ---- Files (PDF/DXF/SVG) ----
  r.post('/quotes/:id/files', idParam, wrap((req, _res, next) => { loadQuote(req, req.id); next(); }),
    upload.single('file'), wrap((req, res) => {
      if (!req.file) throw httpError(400, 'No file provided');
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (ext === '.pdf') {
        const fd = fs.openSync(req.file.path, 'r');
        const buf = Buffer.alloc(5);
        fs.readSync(fd, buf, 0, 5, 0);
        fs.closeSync(fd);
        if (buf.toString('latin1') !== '%PDF-') {
          fs.unlinkSync(req.file.path);
          throw httpError(400, 'File content does not match PDF');
        }
      }
      const safeName = path.basename(req.file.originalname).slice(0, 200);
      const id = db.prepare('INSERT INTO quote_files (quote_id, original_name, stored_name, mime, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?)')
        .run(req.id, safeName, req.file.filename, ALLOWED_EXT[ext], req.file.size, req.user.id).lastInsertRowid;
      audit(req, 'file.upload', 'quote_file', Number(id));
      res.status(201).json({ id: Number(id), name: safeName, size: req.file.size });
    }));

  r.get('/files/:id', idParam, wrap((req, res) => {
    const f = db.prepare('SELECT * FROM quote_files WHERE id = ?').get(req.id);
    if (!f) throw httpError(404, 'File not found');
    loadQuote(req, f.quote_id); // tenant check
    // Always download as an opaque attachment: an uploaded SVG must never render in our origin.
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.download(path.join(cfg.uploadDir, f.stored_name), f.original_name);
  }));

  // ---- Messages (live collaboration; clients poll ?after=<lastId>) ----
  r.get('/quotes/:id/messages', idParam, wrap((req, res) => {
    loadQuote(req, req.id);
    const after = Number(req.query.after) || 0;
    res.json(db.prepare(
      `SELECT m.id, m.body, m.created_at, u.full_name AS author, u.role AS authorRole
       FROM messages m JOIN users u ON u.id = m.author_id WHERE m.quote_id = ? AND m.id > ? ORDER BY m.id LIMIT 200`
    ).all(req.id, after));
  }));

  r.post('/quotes/:id/messages', idParam, validate(messageSchema), wrap((req, res) => {
    loadQuote(req, req.id);
    const id = db.prepare('INSERT INTO messages (quote_id, author_id, body) VALUES (?,?,?)').run(req.id, req.user.id, req.body.body).lastInsertRowid;
    res.status(201).json({ id: Number(id) });
  }));

  // ---- Orders / production progress ----
  r.get('/orders', wrap((req, res) => {
    const s = scope(req.user, 'o.company_id');
    res.json(db.prepare(
      `SELECT o.id, o.stage, o.created_at, q.id AS quoteId, q.title FROM orders o JOIN quotes q ON q.id = o.quote_id
       WHERE ${s.sql} ORDER BY o.id DESC LIMIT 200`
    ).all(...s.params));
  }));

  r.get('/orders/:id', idParam, wrap((req, res) => {
    const o = loadOrder(req, req.id);
    const events = db.prepare('SELECT stage, note, created_at FROM order_events WHERE order_id = ? ORDER BY id').all(o.id);
    const q = db.prepare('SELECT id, title, quantity FROM quotes WHERE id = ?').get(o.quote_id);
    res.json({ id: o.id, stage: o.stage, stages: STAGES, quote: q, events });
  }));

  r.put('/orders/:id/stage', idParam, requireStaff, validate(stageSchema), wrap((req, res) => {
    const o = loadOrder(req, req.id);
    if (STAGES.indexOf(req.body.stage) <= STAGES.indexOf(o.stage)) throw httpError(409, 'Stage can only move forward');
    db.transaction(() => {
      db.prepare('UPDATE orders SET stage = ? WHERE id = ?').run(req.body.stage, o.id);
      db.prepare('INSERT INTO order_events (order_id, stage, note, created_by) VALUES (?,?,?,?)').run(o.id, req.body.stage, req.body.note, req.user.id);
    })();
    audit(req, 'order.stage', 'order', o.id);
    res.status(204).end();
  }));

  // ---- Invoices ----
  r.get('/invoices', wrap((req, res) => {
    const s = scope(req.user);
    res.json(db.prepare(`SELECT id, order_id AS orderId, number, amount_cents AS amountCents, currency, status, due_date AS dueDate FROM invoices WHERE ${s.sql} ORDER BY id DESC LIMIT 200`).all(...s.params));
  }));

  r.post('/orders/:id/invoice', idParam, requireStaff, validate(invoiceCreate), wrap((req, res) => {
    const o = loadOrder(req, req.id);
    if (db.prepare('SELECT 1 FROM invoices WHERE order_id = ?').get(o.id)) throw httpError(409, 'Invoice already exists');
    const q = db.prepare('SELECT price_cents, currency FROM quotes WHERE id = ?').get(o.quote_id);
    const id = db.transaction(() => {
      const next = db.prepare('SELECT COALESCE(MAX(id),0)+1 AS n FROM invoices').get().n;
      const number = `INV-${new Date().getFullYear()}-${String(next).padStart(5, '0')}`;
      return db.prepare("INSERT INTO invoices (order_id, company_id, number, amount_cents, currency, due_date) VALUES (?,?,?,?,?, date('now', ?))")
        .run(o.id, o.company_id, number, q.price_cents, q.currency, `+${req.body.dueDays} days`).lastInsertRowid;
    })();
    audit(req, 'invoice.create', 'invoice', Number(id));
    res.status(201).json({ id: Number(id) });
  }));

  r.put('/invoices/:id/status', idParam, requireStaff, validate(invoiceStatus), wrap((req, res) => {
    const info = db.prepare("UPDATE invoices SET status = ? WHERE id = ? AND status = 'open'").run(req.body.status, req.id);
    if (!info.changes) throw httpError(409, 'Invoice not found or not open');
    audit(req, 'invoice.status', 'invoice', req.id);
    res.status(204).end();
  }));

  // ---- Saved designs (shared inside one company; copy the link to hand one to a colleague) ----
  const designDto = (d, full) => ({
    id: d.id, name: d.name, updatedAt: d.updated_at,
    ...(full ? { spec: JSON.parse(d.spec_json), svgText: d.svg_text } : {}),
  });
  const loadDesign = (req, id) => {
    const s = scope(req.user);
    const d = db.prepare(`SELECT * FROM designs WHERE id = ? AND ${s.sql}`).get(id, ...s.params);
    if (!d) throw httpError(404, 'Design not found');
    return d;
  };
  r.get('/designs', wrap((req, res) => {
    const s = scope(req.user);
    res.json(db.prepare(`SELECT id, name, updated_at FROM designs WHERE ${s.sql} ORDER BY updated_at DESC, id DESC LIMIT 100`).all(...s.params).map((d) => designDto(d, false)));
  }));
  r.post('/designs', validate(designSchema), wrap((req, res) => {
    if (!req.user.company_id) throw httpError(400, 'User has no company');
    const n = db.prepare('SELECT COUNT(*) n FROM designs WHERE company_id = ?').get(req.user.company_id).n;
    if (n >= 200) throw httpError(409, 'Too many saved designs; delete some first');
    const id = db.prepare('INSERT INTO designs (company_id, created_by, name, spec_json, svg_text) VALUES (?,?,?,?,?)')
      .run(req.user.company_id, req.user.id, req.body.name, JSON.stringify(req.body.spec), req.body.svgText || null).lastInsertRowid;
    res.status(201).json({ id: Number(id) });
  }));
  r.get('/designs/:id', idParam, wrap((req, res) => res.json(designDto(loadDesign(req, req.id), true))));
  r.put('/designs/:id', idParam, validate(designSchema), wrap((req, res) => {
    const d = loadDesign(req, req.id);
    db.prepare("UPDATE designs SET name = ?, spec_json = ?, svg_text = ?, updated_at = datetime('now') WHERE id = ?")
      .run(req.body.name, JSON.stringify(req.body.spec), req.body.svgText || null, d.id);
    res.status(204).end();
  }));
  r.delete('/designs/:id', idParam, wrap((req, res) => {
    const d = loadDesign(req, req.id);
    db.prepare('DELETE FROM designs WHERE id = ?').run(d.id);
    res.status(204).end();
  }));

  // ---- Admin: profiles (the products customers pick in the calculator) ----
  const checkProfileKeys = (p) => {
    const c = getPricingConfig();
    if (!c.materials[p.faceMaterial] || !c.materials[p.sideMaterial]) throw httpError(400, 'Unknown material');
    if (p.defaultLight && !c.lightColors[p.defaultLight]) throw httpError(400, 'Unknown light colour');
  };
  r.get('/admin/profiles', requireAdmin, wrap((_req, res) => {
    res.json(db.prepare('SELECT * FROM profiles ORDER BY sort_order, id').all().map(profileDto));
  }));
  r.post('/admin/profiles', requireAdmin, validate(profileSchema), wrap((req, res) => {
    checkProfileKeys(req.body); const b = req.body;
    const id = db.prepare('INSERT INTO profiles (family, name, description, type, face_material, side_material, depth_cm, default_light, price_adjust_percent, active, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(b.family, b.name, b.description, b.type, b.faceMaterial, b.sideMaterial, b.depthCm, b.defaultLight || null, b.priceAdjustPercent, b.active ? 1 : 0, b.sortOrder).lastInsertRowid;
    audit(req, 'profile.create', 'profile', Number(id));
    res.status(201).json({ id: Number(id) });
  }));
  r.put('/admin/profiles/:id', idParam, requireAdmin, validate(profileSchema), wrap((req, res) => {
    checkProfileKeys(req.body); const b = req.body;
    const info = db.prepare('UPDATE profiles SET family=?, name=?, description=?, type=?, face_material=?, side_material=?, depth_cm=?, default_light=?, price_adjust_percent=?, active=?, sort_order=? WHERE id=?')
      .run(b.family, b.name, b.description, b.type, b.faceMaterial, b.sideMaterial, b.depthCm, b.defaultLight || null, b.priceAdjustPercent, b.active ? 1 : 0, b.sortOrder, req.id);
    if (!info.changes) throw httpError(404, 'Profile not found');
    audit(req, 'profile.update', 'profile', req.id);
    res.status(204).end();
  }));
  r.delete('/admin/profiles/:id', idParam, requireAdmin, wrap((req, res) => {
    const info = db.prepare('DELETE FROM profiles WHERE id = ?').run(req.id);
    if (!info.changes) throw httpError(404, 'Profile not found');
    audit(req, 'profile.delete', 'profile', req.id);
    res.status(204).end();
  }));

  // ---- Admin: per-customer price terms ----
  r.get('/admin/companies', requireAdmin, wrap((_req, res) => {
    res.json(db.prepare('SELECT id, name, vat_number, pricing_json FROM companies ORDER BY name').all().map((c) => ({
      id: c.id, name: c.name, vatNumber: c.vat_number, pricing: c.pricing_json ? JSON.parse(c.pricing_json) : {},
    })));
  }));
  r.put('/admin/companies/:id/pricing', idParam, requireAdmin, validate(pricing.customerPricingSchema), wrap((req, res) => {
    const json = Object.keys(req.body).length ? JSON.stringify(req.body) : null;
    const info = db.prepare('UPDATE companies SET pricing_json = ? WHERE id = ?').run(json, req.id);
    if (!info.changes) throw httpError(404, 'Company not found');
    audit(req, 'company.pricing', 'company', req.id);
    res.status(204).end();
  }));

  // ---- Admin: approve account requests ----
  r.get('/admin/users', requireAdmin, wrap((req, res) => {
    const status = ['pending', 'active', 'disabled'].includes(req.query.status) ? req.query.status : 'pending';
    res.json(db.prepare(
      `SELECT u.id, u.email, u.full_name AS fullName, u.status, c.name AS company
       FROM users u LEFT JOIN companies c ON c.id = u.company_id WHERE u.status = ? ORDER BY u.id DESC LIMIT 200`
    ).all(status));
  }));

  r.post('/admin/users/:id/:action(approve|disable)', idParam, requireAdmin, wrap((req, res) => {
    const status = req.params.action === 'approve' ? 'active' : 'disabled';
    if (req.id === req.user.id) throw httpError(400, 'You cannot change your own status');
    const info = db.prepare("UPDATE users SET status = ? WHERE id = ? AND role = 'customer'").run(status, req.id);
    if (!info.changes) throw httpError(404, 'Customer user not found');
    audit(req, `admin.user.${req.params.action}`, 'user', req.id);
    res.status(204).end();
  }));

  return r;
};

function quoteDto(q, staff = false) {
  const dto = {
    id: q.id, title: q.title, description: q.description, quantity: q.quantity, status: q.status,
    priceCents: q.price_cents, currency: q.currency, createdAt: q.created_at, updatedAt: q.updated_at,
    calc: q.calc_json ? JSON.parse(q.calc_json) : null,
  };
  if (staff) dto.suggestedPriceCents = q.suggested_price_cents; // the internal estimate is shown to staff only
  return dto;
}
