'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const { load } = require('../src/config');
const { open } = require('../src/db');
const { createApp } = require('../src/app');

function setup() {
  const cfg = load({
    nodeEnv: 'test', jwtSecret: 'x'.repeat(48), bcryptCost: 4,
    uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'portal-up-')),
  });
  const db = open(':memory:');
  const sent = [];
  const app = createApp({ db, cfg, mailer: { send: (to, s, t) => sent.push({ to, s, t }) } });
  db.prepare("INSERT INTO users (email, password_hash, full_name, role, status) VALUES ('admin@t.test', ?, 'Admin', 'admin', 'active')")
    .run(bcrypt.hashSync('AdminPassword123', 4));
  return { app, db, cfg, sent };
}

async function login(app, email, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password });
  return { agent, res, csrf: res.body.csrfToken };
}

async function registerAndApprove(ctx, email, company) {
  await request(ctx.app).post('/api/auth/register')
    .send({ email, password: 'CustomerPass123', fullName: 'Cust Omer', companyName: company }).expect(202);
  const admin = await login(ctx.app, 'admin@t.test', 'AdminPassword123');
  const pending = await admin.agent.get('/api/admin/users?status=pending').expect(200);
  const u = pending.body.find((x) => x.email === email);
  await admin.agent.post(`/api/admin/users/${u.id}/approve`).set('X-CSRF-Token', admin.csrf).expect(204);
  return login(ctx.app, email, 'CustomerPass123');
}

test('unauthenticated requests are rejected', async () => {
  const { app } = setup();
  await request(app).get('/api/quotes').expect(401);
});

test('pending account cannot log in until approved', async () => {
  const ctx = setup();
  await request(ctx.app).post('/api/auth/register')
    .send({ email: 'a@c.test', password: 'CustomerPass123', fullName: 'A B', companyName: 'Acme' }).expect(202);
  await request(ctx.app).post('/api/auth/login').send({ email: 'a@c.test', password: 'CustomerPass123' }).expect(403);
  const c = await registerAndApprove(ctx, 'b@c.test', 'Beta');
  assert.equal(c.res.status, 200);
});

test('weak passwords are rejected at registration', async () => {
  const { app } = setup();
  await request(app).post('/api/auth/register')
    .send({ email: 'w@c.test', password: 'short', fullName: 'W W', companyName: 'Weak' }).expect(400);
});

test('account locks after repeated failed logins', async () => {
  const ctx = setup();
  for (let i = 0; i < 5; i++) {
    await request(ctx.app).post('/api/auth/login').send({ email: 'admin@t.test', password: 'wrong-password' }).expect(401);
  }
  await request(ctx.app).post('/api/auth/login').send({ email: 'admin@t.test', password: 'AdminPassword123' }).expect(429);
});

test('state-changing requests require a CSRF token', async () => {
  const ctx = setup();
  const c = await registerAndApprove(ctx, 'c@c.test', 'Gamma');
  await c.agent.post('/api/quotes').send({ title: 'Letters' }).expect(403);
  await c.agent.post('/api/quotes').set('X-CSRF-Token', c.csrf).send({ title: 'Letters' }).expect(201);
});

test('full flow: quote -> price -> accept -> production -> invoice', async () => {
  const ctx = setup();
  const c = await registerAndApprove(ctx, 'd@c.test', 'Delta');
  const admin = await login(ctx.app, 'admin@t.test', 'AdminPassword123');

  const q = await c.agent.post('/api/quotes').set('X-CSRF-Token', c.csrf)
    .send({ title: 'Shop sign', description: '3D letters', quantity: 12 }).expect(201);
  assert.equal(q.body.status, 'requested');

  await c.agent.put(`/api/quotes/${q.body.id}/price`).set('X-CSRF-Token', c.csrf).send({ priceCents: 1 }).expect(403);
  await admin.agent.put(`/api/quotes/${q.body.id}/price`).set('X-CSRF-Token', admin.csrf).send({ priceCents: 125000 }).expect(200);

  const acc = await c.agent.post(`/api/quotes/${q.body.id}/accept`).set('X-CSRF-Token', c.csrf).expect(201);
  await c.agent.post(`/api/quotes/${q.body.id}/accept`).set('X-CSRF-Token', c.csrf).expect(409);

  const orderId = acc.body.orderId;
  await admin.agent.put(`/api/orders/${orderId}/stage`).set('X-CSRF-Token', admin.csrf).send({ stage: 'production', note: 'Cutting' }).expect(204);
  await admin.agent.put(`/api/orders/${orderId}/stage`).set('X-CSRF-Token', admin.csrf).send({ stage: 'design' }).expect(409); // no going back

  const order = await c.agent.get(`/api/orders/${orderId}`).expect(200);
  assert.equal(order.body.stage, 'production');
  assert.equal(order.body.events.length, 2);

  await admin.agent.post(`/api/orders/${orderId}/invoice`).set('X-CSRF-Token', admin.csrf).send({}).expect(201);
  await admin.agent.post(`/api/orders/${orderId}/invoice`).set('X-CSRF-Token', admin.csrf).send({}).expect(409);
  const inv = await c.agent.get('/api/invoices').expect(200);
  assert.equal(inv.body.length, 1);
  assert.equal(inv.body[0].amountCents, 125000);

  const dash = await c.agent.get('/api/dashboard').expect(200);
  assert.equal(dash.body.unpaidInvoices, 1);
});

test('tenant isolation: customers cannot see other companies data', async () => {
  const ctx = setup();
  const a = await registerAndApprove(ctx, 'e@c.test', 'Echo');
  const b = await registerAndApprove(ctx, 'f@c.test', 'Foxtrot');
  const q = await a.agent.post('/api/quotes').set('X-CSRF-Token', a.csrf).send({ title: 'Private job' }).expect(201);

  await b.agent.get(`/api/quotes/${q.body.id}`).expect(404);
  await b.agent.get(`/api/quotes/${q.body.id}/messages`).expect(404);
  await b.agent.post(`/api/quotes/${q.body.id}/messages`).set('X-CSRF-Token', b.csrf).send({ body: 'hi' }).expect(404);
  const list = await b.agent.get('/api/quotes').expect(200);
  assert.equal(list.body.length, 0);
});

test('messages: customer and staff can converse, polling with ?after', async () => {
  const ctx = setup();
  const c = await registerAndApprove(ctx, 'g@c.test', 'Golf');
  const admin = await login(ctx.app, 'admin@t.test', 'AdminPassword123');
  const q = await c.agent.post('/api/quotes').set('X-CSRF-Token', c.csrf).send({ title: 'Chat job' }).expect(201);
  const m1 = await c.agent.post(`/api/quotes/${q.body.id}/messages`).set('X-CSRF-Token', c.csrf).send({ body: '<b>hello</b>' }).expect(201);
  await admin.agent.post(`/api/quotes/${q.body.id}/messages`).set('X-CSRF-Token', admin.csrf).send({ body: 'reply' }).expect(201);
  const all = await c.agent.get(`/api/quotes/${q.body.id}/messages`).expect(200);
  assert.equal(all.body.length, 2);
  assert.equal(all.body[0].body, '<b>hello</b>'); // stored verbatim; the UI escapes on render
  const newer = await c.agent.get(`/api/quotes/${q.body.id}/messages?after=${m1.body.id}`).expect(200);
  assert.equal(newer.body.length, 1);
});

test('file upload accepts PDF, rejects other types and fake PDFs', async () => {
  const ctx = setup();
  const c = await registerAndApprove(ctx, 'h@c.test', 'Hotel');
  const q = await c.agent.post('/api/quotes').set('X-CSRF-Token', c.csrf).send({ title: 'Upload job' }).expect(201);
  const url = `/api/quotes/${q.body.id}/files`;

  const ok = await c.agent.post(url).set('X-CSRF-Token', c.csrf).attach('file', Buffer.from('%PDF-1.4 test'), 'design.pdf').expect(201);
  await c.agent.post(url).set('X-CSRF-Token', c.csrf).attach('file', Buffer.from('MZ evil'), 'virus.exe').expect(400);
  await c.agent.post(url).set('X-CSRF-Token', c.csrf).attach('file', Buffer.from('not a pdf'), 'fake.pdf').expect(400);

  const dl = await c.agent.get(`/api/files/${ok.body.id}`).expect(200);
  assert.match(dl.headers['content-disposition'], /attachment/);
  assert.equal(dl.headers['x-content-type-options'], 'nosniff');
});

test('password reset flow issues single-use token', async () => {
  const ctx = setup();
  await request(ctx.app).post('/api/auth/forgot').send({ email: 'admin@t.test' }).expect(202);
  await request(ctx.app).post('/api/auth/forgot').send({ email: 'nobody@t.test' }).expect(202); // no enumeration
  assert.equal(ctx.sent.length, 1);
  const token = ctx.sent[0].t.split(': ').pop();
  await request(ctx.app).post('/api/auth/reset').send({ token, password: 'BrandNewPassword1' }).expect(204);
  await request(ctx.app).post('/api/auth/reset').send({ token, password: 'AnotherPassword12' }).expect(400);
  await request(ctx.app).post('/api/auth/login').send({ email: 'admin@t.test', password: 'BrandNewPassword1' }).expect(200);
});
