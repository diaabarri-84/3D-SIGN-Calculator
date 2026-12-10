'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const { DEFAULT_CONFIG, configSchema, estimate, PricingError } = require('../src/pricing');
const { load } = require('../src/config');
const { open } = require('../src/db');
const { createApp } = require('../src/app');

const letters = { type: 'led_letters', letters: 10, heightCm: 30, depthCm: 5, faceMaterial: 'acrylic_5', sideMaterial: 'aluminium_2' };

test('default config is valid against its own schema', () => {
  assert.ok(configSchema.safeParse(DEFAULT_CONFIG).success);
});

test('LED letters: sums lines, applies margin, minimum and VAT', () => {
  const e = estimate(letters, DEFAULT_CONFIG);
  const sum = e.breakdown.reduce((s, l) => s + l.cents, 0);
  assert.equal(sum, e.costCents);
  assert.ok(e.breakdown.some((l) => l.key === 'led'));
  assert.ok(e.breakdown.some((l) => l.key === 'power_supply'));
  assert.equal(e.sellCents, Math.max(Math.round(e.costCents * 1.4), DEFAULT_CONFIG.minimumOrderCents));
  assert.equal(e.totalInclVatCents, e.sellCents + Math.round(e.sellCents * 0.21));
});

test('flat letters have no LED or power supply lines', () => {
  const e = estimate({ ...letters, type: 'flat_letters' }, DEFAULT_CONFIG);
  assert.ok(!e.breakdown.some((l) => l.key === 'led' || l.key === 'power_supply'));
});

test('price grows with height, letter count and quantity', () => {
  const base = estimate(letters, DEFAULT_CONFIG).costCents;
  assert.ok(estimate({ ...letters, heightCm: 60 }, DEFAULT_CONFIG).costCents > base);
  assert.ok(estimate({ ...letters, letters: 20 }, DEFAULT_CONFIG).costCents > base);
  assert.equal(estimate({ ...letters, quantity: 3 }, DEFAULT_CONFIG).costCents, base * 3);
});

test('minimum order applies to very small jobs', () => {
  const e = estimate({ ...letters, letters: 1, heightCm: 5 }, DEFAULT_CONFIG);
  assert.equal(e.minimumApplied, true);
  assert.equal(e.sellCents, DEFAULT_CONFIG.minimumOrderCents);
});

test('lightbox needs dimensions and prices from area', () => {
  assert.throws(() => estimate({ type: 'lightbox', faceMaterial: 'acrylic_3', sideMaterial: 'aluminium_2' }, DEFAULT_CONFIG), PricingError);
  const small = estimate({ type: 'lightbox', widthCm: 100, lightboxHeightCm: 50, faceMaterial: 'acrylic_3', sideMaterial: 'aluminium_2' }, DEFAULT_CONFIG);
  const big = estimate({ type: 'lightbox', widthCm: 200, lightboxHeightCm: 100, faceMaterial: 'acrylic_3', sideMaterial: 'aluminium_2' }, DEFAULT_CONFIG);
  assert.ok(big.costCents > small.costCents * 2);
});

test('unknown material and invalid numbers are rejected', () => {
  assert.throws(() => estimate({ ...letters, faceMaterial: 'gold' }, DEFAULT_CONFIG), PricingError);
  assert.throws(() => estimate({ ...letters, heightCm: -5 }, DEFAULT_CONFIG));
  assert.throws(() => estimate({ ...letters, letters: 0 }, DEFAULT_CONFIG));
});

// ---- API ----
function setup() {
  const cfg = load({ nodeEnv: 'test', jwtSecret: 'x'.repeat(48), bcryptCost: 4, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'portal-up-')) });
  const db = open(':memory:');
  const app = createApp({ db, cfg, mailer: { send() {} } });
  db.prepare("INSERT INTO users (email, password_hash, full_name, role, status) VALUES ('admin@t.test', ?, 'Admin', 'admin', 'active')").run(bcrypt.hashSync('AdminPassword123', 4));
  return { app, db };
}
async function login(app, email, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password });
  return { agent, csrf: res.body.csrfToken };
}
async function customer(ctx) {
  await request(ctx.app).post('/api/auth/register').send({ email: 'c@c.test', password: 'CustomerPass123', fullName: 'Cu St', companyName: 'Cust Co' });
  const admin = await login(ctx.app, 'admin@t.test', 'AdminPassword123');
  const list = await admin.agent.get('/api/admin/users').expect(200);
  await admin.agent.post(`/api/admin/users/${list.body[0].id}/approve`).set('X-CSRF-Token', admin.csrf).expect(204);
  return { admin, cust: await login(ctx.app, 'c@c.test', 'CustomerPass123') };
}

test('estimate API: staff get the cost breakdown, customers only the sell price', async () => {
  const ctx = setup();
  const { admin, cust } = await customer(ctx);
  const s = await admin.agent.post('/api/calculator/estimate').set('X-CSRF-Token', admin.csrf).send(letters).expect(200);
  assert.ok(s.body.breakdown && s.body.costCents > 0);
  const c = await cust.agent.post('/api/calculator/estimate').set('X-CSRF-Token', cust.csrf).send(letters).expect(200);
  assert.equal(c.body.sellCents, s.body.sellCents);
  assert.equal(c.body.breakdown, undefined);
  assert.equal(c.body.costCents, undefined);
  await cust.agent.post('/api/calculator/estimate').set('X-CSRF-Token', cust.csrf).send({ ...letters, faceMaterial: 'nope' }).expect(400);
});

test('only admins can read or change pricing settings; changes take effect', async () => {
  const ctx = setup();
  const { admin, cust } = await customer(ctx);
  await cust.agent.get('/api/calculator/config').expect(403);
  await cust.agent.put('/api/calculator/config').set('X-CSRF-Token', cust.csrf).send({}).expect(403);

  const before = await admin.agent.post('/api/calculator/estimate').set('X-CSRF-Token', admin.csrf).send(letters).expect(200);
  const cfg = (await admin.agent.get('/api/calculator/config').expect(200)).body;
  await admin.agent.put('/api/calculator/config').set('X-CSRF-Token', admin.csrf).send({ ...cfg, marginPercent: 100 }).expect(204);
  const after = await admin.agent.post('/api/calculator/estimate').set('X-CSRF-Token', admin.csrf).send(letters).expect(200);
  assert.equal(after.body.costCents, before.body.costCents);
  assert.ok(after.body.sellCents > before.body.sellCents);

  await admin.agent.put('/api/calculator/config').set('X-CSRF-Token', admin.csrf).send({ ...cfg, marginPercent: -5 }).expect(400);
});

test('customers can be blocked from seeing estimates but can still request a quote', async () => {
  const ctx = setup();
  const { admin, cust } = await customer(ctx);
  const cfg = (await admin.agent.get('/api/calculator/config')).body;
  await admin.agent.put('/api/calculator/config').set('X-CSRF-Token', admin.csrf).send({ ...cfg, customersSeeEstimate: false }).expect(204);
  await cust.agent.post('/api/calculator/estimate').set('X-CSRF-Token', cust.csrf).send(letters).expect(403);
  const opts = await cust.agent.get('/api/calculator/options').expect(200);
  assert.equal(opts.body.showEstimate, false);
  await cust.agent.post('/api/quotes').set('X-CSRF-Token', cust.csrf).send({ title: 'LED letters', calc: letters }).expect(201);
});

test('quote from calculator stores inputs; suggested price visible to staff only', async () => {
  const ctx = setup();
  const { admin, cust } = await customer(ctx);
  const q = await cust.agent.post('/api/quotes').set('X-CSRF-Token', cust.csrf).send({ title: 'Shop letters', calc: letters }).expect(201);
  assert.equal(q.body.calc.letters, 10);
  assert.equal(q.body.suggestedPriceCents, undefined);
  const staffView = await admin.agent.get(`/api/quotes/${q.body.id}`).expect(200);
  const est = await admin.agent.post('/api/calculator/estimate').set('X-CSRF-Token', admin.csrf).send(letters).expect(200);
  assert.equal(staffView.body.suggestedPriceCents, est.body.sellCents);
  const custView = await cust.agent.get(`/api/quotes/${q.body.id}`).expect(200);
  assert.equal(custView.body.suggestedPriceCents, undefined);
});

test('light colour surcharge and mounting add to the cost; unknown keys are rejected', () => {
  const base = estimate(letters, DEFAULT_CONFIG);
  const rgb = estimate({ ...letters, lightColor: 'rgb' }, DEFAULT_CONFIG);
  assert.ok(rgb.costCents > base.costCents);
  const pins = estimate({ ...letters, mounting: 'pins' }, DEFAULT_CONFIG);
  assert.equal(pins.breakdown.find((l) => l.key === 'mounting').cents, 10 * DEFAULT_CONFIG.mountingOptions.pins.perLetterCents);
  assert.throws(() => estimate({ ...letters, lightColor: 'nope' }, DEFAULT_CONFIG), PricingError);
  assert.throws(() => estimate({ ...letters, mounting: 'nope' }, DEFAULT_CONFIG), PricingError);
});

test('estimate returns an approximate overall size', () => {
  const e = estimate(letters, DEFAULT_CONFIG);
  assert.equal(e.approx.heightCm, 30);
  assert.ok(e.approx.widthCm > 0);
});
