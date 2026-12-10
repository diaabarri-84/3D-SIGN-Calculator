'use strict';
// Single-page UI. All dynamic text is inserted via textContent (never innerHTML) => no XSS from user data.
// No inline scripts/styles are used, so the strict CSP set by the server applies.
(() => {
  const root = document.getElementById('app');
  const validLang = (l) => (Object.prototype.hasOwnProperty.call(I18N, l) ? l : 'en');
  const state = { user: null, csrf: null, brand: 'Client Portal', lang: validLang(localStorage.getItem('lang')), poll: null };

  const t = (k) => (I18N[state.lang] && I18N[state.lang][k]) || I18N.en[k] || k;
  const money = (c, cur = 'EUR') => (c == null ? '—' : new Intl.NumberFormat(state.lang, { style: 'currency', currency: cur }).format(c / 100));
  const isStaff = () => state.user && state.user.role !== 'customer';

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const mount = (...nodes) => {
    clearInterval(state.poll);
    if (state.cleanup) { state.cleanup(); state.cleanup = null; }
    root.replaceChildren(...nodes);
  };

  function csrfFromCookie() {
    const m = document.cookie.match(/(?:^|; )csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : state.csrf;
  }

  async function api(method, url, body, isForm) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (method !== 'GET') opts.headers['X-CSRF-Token'] = csrfFromCookie() || '';
    if (body && !isForm) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (isForm) opts.body = body;
    const res = await fetch(url, opts);
    if (res.status === 401 && state.user) { state.user = null; go('#/login'); throw new Error('Session expired'); }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data.details ? ': ' + data.details.map((d) => `${d.path} ${d.message}`).join(', ') : '';
      throw new Error((data.error || 'Request failed') + detail);
    }
    return data;
  }

  const go = (hash) => { location.hash = hash; };
  const badge = (s, map = {}) => h('span', { class: 'badge ' + (map[s] || '') }, t(s));
  const quoteBadge = (s) => badge(s, { quoted: 'warn', accepted: 'ok', rejected: 'bad', expired: 'bad' });
  const withErr = (fn) => async (e) => {
    e && e.preventDefault && e.preventDefault();
    const err = root.querySelector('.err');
    try { if (err) err.textContent = ''; await fn(e); } catch (x) { if (err) err.textContent = x.message; else alert(x.message); }
  };
  const field = (label, input) => h('div', {}, h('label', {}, label), input);

  // ---------- Auth views ----------
  function langPicker() {
    const sel = h('select', { 'aria-label': 'Language', onchange: (e) => setLang(e.target.value) },
      ...Object.keys(I18N).map((l) => h('option', { value: l, selected: l === state.lang }, l.toUpperCase())));
    return sel;
  }
  function setLang(l) {
    l = validLang(l);
    state.lang = l; localStorage.setItem('lang', l);
    document.documentElement.lang = l;
    document.documentElement.dir = RTL.includes(l) ? 'rtl' : 'ltr';
    route();
  }

  function loginView() {
    const email = h('input', { type: 'email', required: true, autocomplete: 'username' });
    const pw = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
    const form = h('form', { class: 'card login', onsubmit: withErr(async () => {
      const r = await api('POST', '/api/auth/login', { email: email.value, password: pw.value });
      state.user = r.user; state.csrf = r.csrfToken; go('#/dashboard');
    }) },
      h('div', { class: 'row' }, h('h2', {}, state.brand), langPicker()),
      field(t('email'), email), field(t('password'), pw),
      h('p', { class: 'err', role: 'alert' }),
      h('button', { type: 'submit' }, t('login')),
      h('p', {}, h('a', { href: '#/register' }, t('requestAccount')), ' · ', h('a', { href: '#/forgot' }, t('forgot'))));
    mount(form);
  }

  function registerView() {
    const f = { fullName: h('input', { required: true }), email: h('input', { type: 'email', required: true }),
      password: h('input', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password' }),
      companyName: h('input', { required: true }), vatNumber: h('input', {}) };
    const msg = h('p', { class: 'msg' });
    mount(h('form', { class: 'card login', onsubmit: withErr(async () => {
      await api('POST', '/api/auth/register', { fullName: f.fullName.value, email: f.email.value, password: f.password.value,
        companyName: f.companyName.value, vatNumber: f.vatNumber.value || undefined, locale: state.lang });
      msg.textContent = t('sent');
    }) },
      h('h2', {}, t('requestAccount')),
      field(t('fullName'), f.fullName), field(t('company'), f.companyName), field(t('vat'), f.vatNumber),
      field(t('email'), f.email), field(t('password'), f.password),
      h('p', { class: 'err', role: 'alert' }), msg,
      h('button', { type: 'submit' }, t('send')), ' ', h('a', { href: '#/login' }, t('back'))));
  }

  function forgotView() {
    const email = h('input', { type: 'email', required: true });
    const msg = h('p', { class: 'msg' });
    mount(h('form', { class: 'card login', onsubmit: withErr(async () => {
      const r = await api('POST', '/api/auth/forgot', { email: email.value }); msg.textContent = r.message;
    }) }, h('h2', {}, t('forgot')), field(t('email'), email), h('p', { class: 'err' }), msg,
    h('button', { type: 'submit' }, t('send')), ' ', h('a', { href: '#/login' }, t('back'))));
  }

  // ---------- Shell ----------
  function shell(active, ...content) {
    const links = [['dashboard', t('dashboard')], ['calculator', t('calculator')], ['quotes', t('quotes')], ['orders', t('orders')], ['invoices', t('invoices')]];
    if (state.user.role === 'admin') links.push(['admin', t('admin')], ['pricing', t('pricingSettings')]);
    mount(h('div', { class: 'shell' },
      h('nav', { class: 'side' }, h('h1', {}, state.brand),
        ...links.map(([k, label]) => h('a', { href: '#/' + k, class: k === active ? 'active' : '' }, label))),
      h('main', { class: 'main' },
        h('div', { class: 'top' }, h('strong', {}, state.user.fullName),
          h('div', { class: 'row' }, langPicker(),
            h('button', { class: 'secondary', onclick: async () => { await api('POST', '/api/auth/logout'); state.user = null; go('#/login'); } }, t('logout')))),
        ...content)));
  }

  function table(cols, rows, onRow) {
    if (!rows.length) return h('p', {}, t('noData'));
    return h('table', {}, h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', {}, c[0])))),
      h('tbody', {}, ...rows.map((r) => {
        const tr = h('tr', { class: onRow ? 'click' : '' }, ...cols.map((c) => h('td', {}, c[1](r))));
        if (onRow) tr.addEventListener('click', () => onRow(r));
        return tr;
      })));
  }

  // ---------- Views ----------
  async function dashboardView() {
    const d = await api('GET', '/api/dashboard');
    const stat = (n, l) => h('div', { class: 'card stat' }, h('b', {}, n), h('span', {}, l));
    shell('dashboard',
      h('div', { class: 'grid' }, stat(d.openQuotes, t('openQuotes')), stat(d.ordersInProduction, t('inProduction')),
        stat(d.unpaidInvoices, t('unpaid')), stat(money(d.unpaidTotalCents), t('unpaidTotal'))),
      h('div', { class: 'card' }, h('h3', {}, t('recent')),
        table([[t('title'), (r) => r.title], [t('stage'), (r) => badge(r.stage)]], d.recentOrders, (r) => go('#/orders/' + r.id))));
  }

  async function quotesView() {
    const list = await api('GET', '/api/quotes');
    const title = h('input', { required: true, minlength: 3 });
    const desc = h('textarea', { rows: 3 });
    const qty = h('input', { type: 'number', min: 1, value: 1 });
    const form = !isStaff() ? h('form', { class: 'card', onsubmit: withErr(async () => {
      const q = await api('POST', '/api/quotes', { title: title.value, description: desc.value, quantity: Number(qty.value) });
      go('#/quotes/' + q.id);
    }) }, h('h3', {}, t('newQuote')), field(t('title'), title), field(t('description'), desc), field(t('quantity'), qty),
    h('p', { class: 'err' }), h('button', { type: 'submit' }, t('send'))) : null;
    shell('quotes', form, h('div', { class: 'card' },
      table([['#', (r) => r.id], [t('title'), (r) => r.title], [t('status'), (r) => quoteBadge(r.status)], [t('price'), (r) => money(r.priceCents, r.currency)]],
        list, (r) => go('#/quotes/' + r.id))));
  }

  async function quoteDetailView(id) {
    const q = await api('GET', '/api/quotes/' + id);
    const chat = h('div', { class: 'chat' });
    let last = 0;
    const loadMsgs = async () => {
      const ms = await api('GET', `/api/quotes/${id}/messages?after=${last}`);
      for (const m of ms) {
        last = m.id;
        chat.append(h('div', { class: 'bubble ' + (m.authorRole !== 'customer' ? 'staff' : '') }, h('small', {}, `${m.author} · ${m.created_at}`), m.body));
      }
      if (ms.length) chat.scrollTop = chat.scrollHeight;
    };
    const body = h('input', { placeholder: t('write'), maxlength: 4000 });
    const file = h('input', { type: 'file', accept: '.pdf,.dxf,.svg' });
    const price = h('input', { type: 'number', min: 0, step: '0.01' });
    const actions = [];
    if (isStaff() && q.suggestedPriceCents != null) {
      price.value = (q.suggestedPriceCents / 100).toFixed(2); // prefill with the calculator's suggestion
      actions.push(h('p', {}, `${t('suggested')}: `, h('strong', {}, money(q.suggestedPriceCents, q.currency))));
    }
    if (isStaff() && ['requested', 'quoted'].includes(q.status)) {
      actions.push(h('div', { class: 'row' }, field(t('setPrice'), price), h('button', { onclick: withErr(async () => {
        await api('PUT', `/api/quotes/${id}/price`, { priceCents: Math.round(Number(price.value) * 100) }); route();
      }) }, t('save'))));
    }
    if (!isStaff() && q.status === 'quoted') {
      actions.push(h('div', { class: 'row' },
        h('button', { onclick: withErr(async () => { const r = await api('POST', `/api/quotes/${id}/accept`); go('#/orders/' + r.orderId); }) }, t('accept')),
        h('button', { class: 'danger', onclick: withErr(async () => { await api('POST', `/api/quotes/${id}/reject`); route(); }) }, t('reject'))));
    }
    shell('quotes',
      h('div', { class: 'card' }, h('h2', {}, q.title), h('p', {}, q.description), h('p', {}, `${t('quantity')}: ${q.quantity}`),
        h('p', {}, quoteBadge(q.status), ' ', money(q.priceCents, q.currency)), h('p', { class: 'err', role: 'alert' }), ...actions),
      h('div', { class: 'card' }, h('h3', {}, t('files')),
        h('ul', {}, ...q.files.map((f) => h('li', {}, h('a', { href: '/api/files/' + f.id }, f.original_name)))),
        h('div', { class: 'row' }, file, h('button', { onclick: withErr(async () => {
          if (!file.files[0]) return;
          const fd = new FormData(); fd.append('file', file.files[0]);
          await api('POST', `/api/quotes/${id}/files`, fd, true); route();
        }) }, t('upload')))),
      h('div', { class: 'card' }, h('h3', {}, t('messages')), chat,
        h('form', { class: 'row', onsubmit: withErr(async () => {
          if (!body.value.trim()) return;
          await api('POST', `/api/quotes/${id}/messages`, { body: body.value }); body.value = ''; await loadMsgs();
        }) }, body, h('button', { type: 'submit' }, t('send')))));
    await loadMsgs();
    state.poll = setInterval(() => loadMsgs().catch(() => {}), 5000);
  }

  async function ordersView() {
    const list = await api('GET', '/api/orders');
    shell('orders', h('div', { class: 'card' },
      table([['#', (r) => r.id], [t('title'), (r) => r.title], [t('stage'), (r) => badge(r.stage)]], list, (r) => go('#/orders/' + r.id))));
  }

  async function orderDetailView(id) {
    const o = await api('GET', '/api/orders/' + id);
    const idx = o.stages.indexOf(o.stage);
    const sel = h('select', {}, ...o.stages.slice(idx + 1).map((s) => h('option', { value: s }, t(s))));
    const note = h('input', { maxlength: 500 });
    const staffBox = isStaff() ? h('div', { class: 'card' },
      field(t('stage'), sel), field(t('note'), note), h('p', { class: 'err' }),
      h('div', { class: 'row' },
        h('button', { disabled: !sel.options.length, onclick: withErr(async () => { await api('PUT', `/api/orders/${id}/stage`, { stage: sel.value, note: note.value }); route(); }) }, t('update')),
        h('button', { class: 'secondary', onclick: withErr(async () => { await api('POST', `/api/orders/${id}/invoice`, {}); go('#/invoices'); }) }, t('createInvoice')))) : null;
    shell('orders',
      h('div', { class: 'card' }, h('h2', {}, o.quote.title),
        h('div', { class: 'steps' }, ...o.stages.map((s, i) => h('div', { class: 'step ' + (i < idx ? 'done' : i === idx ? 'now' : '') }, t(s)))),
        h('a', { href: '#/quotes/' + o.quote.id }, t('messages'))),
      staffBox,
      h('div', { class: 'card' }, table([[t('stage'), (e) => t(e.stage)], [t('note'), (e) => e.note], ['', (e) => e.created_at]], o.events)));
  }

  async function invoicesView() {
    const list = await api('GET', '/api/invoices');
    const cols = [[t('number'), (r) => r.number], [t('amount'), (r) => money(r.amountCents, r.currency)], [t('due'), (r) => r.dueDate],
      [t('status'), (r) => badge(r.status, { paid: 'ok', open: 'warn', void: 'bad' })]];
    if (isStaff()) cols.push(['', (r) => r.status === 'open'
      ? h('button', { class: 'secondary', onclick: withErr(async (e) => { e.stopPropagation(); await api('PUT', `/api/invoices/${r.id}/status`, { status: 'paid' }); route(); }) }, t('markPaid')) : '']);
    shell('invoices', h('div', { class: 'card' }, table(cols, list)));
  }

  async function adminView() {
    const list = await api('GET', '/api/admin/users?status=pending');
    shell('admin', h('div', { class: 'card' }, h('p', { class: 'err' }),
      table([[t('fullName'), (r) => r.fullName], [t('email'), (r) => r.email], [t('company'), (r) => r.company],
        ['', (r) => h('button', { onclick: withErr(async () => { await api('POST', `/api/admin/users/${r.id}/approve`); route(); }) }, t('approve'))]], list)));
  }

  // ---------- 3D sign calculator (step-by-step wizard with live 3D preview) ----------
  let preview3dLoading = null;
  function loadPreview3D() {
    if (window.Preview3D) return Promise.resolve(window.Preview3D);
    if (!preview3dLoading) {
      preview3dLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/vendor/preview3d.js';
        s.onload = () => resolve(window.Preview3D);
        s.onerror = () => { preview3dLoading = null; reject(new Error('3D preview could not be loaded')); };
        document.head.append(s);
      });
    }
    return preview3dLoading;
  }

  const STEPS = ['design', 'size', 'material', 'light', 'mounting', 'quote'];

  async function calculatorView() {
    const o = await api('GET', '/api/calculator/options');
    const storeKey = 'wizard:' + state.user.id;
    const pick = (list, key, fallback) => (list.some((x) => x.key === key) ? key : fallback);
    const defaults = {
      step: 0, type: o.types[0], text: 'AB', font: o.fonts[0].key, heightCm: 30, depthCm: 5, widthCm: 100, lbHeightCm: 50,
      quantity: 1, faceMaterial: o.materials[0].key, sideMaterial: o.materials[Math.min(4, o.materials.length - 1)].key,
      painted: false, lightColor: o.lightColors[0] && o.lightColors[0].key, mounting: o.mountingOptions[0] && o.mountingOptions[0].key,
      installation: false, title: '',
    };
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch { stored = {}; }
    const W = Object.assign({}, defaults, stored);
    // Never trust stored values: re-validate against what the server offers now.
    if (!o.types.includes(W.type)) W.type = defaults.type;
    W.font = pick(o.fonts, W.font, defaults.font);
    W.faceMaterial = pick(o.materials, W.faceMaterial, defaults.faceMaterial);
    W.sideMaterial = pick(o.materials, W.sideMaterial, defaults.sideMaterial);
    W.lightColor = pick(o.lightColors, W.lightColor, defaults.lightColor);
    W.mounting = pick(o.mountingOptions, W.mounting, defaults.mounting);
    W.step = Math.min(Math.max(Number(W.step) || 0, 0), STEPS.length - 1);
    W.text = String(W.text || '').slice(0, 40);

    const isLetters = () => W.type !== 'lightbox';
    const isLit = () => W.type !== 'flat_letters';
    const lettersCount = () => Math.max(1, W.text.replace(/\s/g, '').length);
    const colorOf = (list, key) => (list.find((x) => x.key === key) || {}).color;
    const labelOf = (list, key) => (list.find((x) => x.key === key) || {}).label || '';
    const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
    let night = false, pv = null, E = null, estTimer = 0, estError = '';

    const input = () => ({
      type: W.type, quantity: Math.max(1, Math.round(num(W.quantity, 1))), depthCm: num(W.depthCm, 5),
      faceMaterial: W.faceMaterial, sideMaterial: W.sideMaterial, painted: !!W.painted, installation: !!W.installation,
      mounting: W.mounting, text: isLetters() ? W.text : undefined, font: isLetters() ? W.font : undefined,
      ...(isLit() ? { lightColor: W.lightColor } : {}),
      ...(isLetters() ? { letters: lettersCount(), heightCm: num(W.heightCm, 30) }
        : { widthCm: num(W.widthCm, 100), lightboxHeightCm: num(W.lbHeightCm, 50) }),
    });
    const previewSpec = () => ({
      type: W.type, text: W.text || 'AB', font: W.font, heightCm: num(W.heightCm, 30), depthCm: num(W.depthCm, 5),
      widthCm: num(W.widthCm, 100), lbHeightCm: num(W.lbHeightCm, 50), night,
      faceColor: colorOf(o.materials, W.faceMaterial), sideColor: colorOf(o.materials, W.sideMaterial),
      lit: isLit(), lightColor: colorOf(o.lightColors, W.lightColor),
    });

    const stamp = h('span', { class: 'muted' });
    const save = () => {
      localStorage.setItem(storeKey, JSON.stringify(W));
      stamp.textContent = `${t('savedAuto')} ${new Date().toTimeString().slice(0, 5)}`;
    };

    const stepper = h('div', { class: 'wz-steps', role: 'tablist' });
    const panel = h('div', { class: 'card wz-panel' });
    const summary = h('div', { class: 'card wz-summary' });
    const previewEl = h('div', { class: 'wz-canvas' }, h('p', { class: 'muted wz-loading' }, t('previewLoading')));

    // ----- estimate (debounced) -----
    const refreshEstimate = () => {
      clearTimeout(estTimer);
      estTimer = setTimeout(async () => {
        try { E = await api('POST', '/api/calculator/estimate', input()); estError = ''; }
        catch (e) { E = null; estError = o.showEstimate ? e.message : ''; }
        renderSummary();
        if (STEPS[W.step] === 'quote') renderPanel();
      }, 300);
    };
    const changed = () => {
      save(); renderSummary();
      if (pv) pv.update(previewSpec()).catch(() => {});
      if (o.showEstimate) refreshEstimate();
    };

    // ----- widgets -----
    const numInput = (key, min, step) => {
      const i = h('input', { type: 'number', min, step: step || 'any', value: W[key] });
      i.addEventListener('input', () => { W[key] = i.value === '' ? '' : Number(i.value); changed(); });
      return i;
    };
    const selectOf = (key, list) => {
      const s = h('select', {}, ...list.map((x) => h('option', { value: x.key, selected: x.key === W[key] }, x.label)));
      s.addEventListener('change', () => { W[key] = s.value; changed(); });
      return s;
    };
    const checkbox = (key, label) => {
      const c = h('input', { type: 'checkbox', checked: !!W[key] });
      c.addEventListener('change', () => { W[key] = c.checked; changed(); });
      return h('label', { class: 'check' }, c, ' ', label);
    };
    const swatch = (hex) => { const s = h('span', { class: 'swatch' }); s.style.background = hex; return s; };

    // ----- steps -----
    function renderPanel() {
      const step = STEPS[W.step];
      const body = [];
      if (step === 'design') {
        body.push(h('div', { class: 'cards' }, ...o.types.map((k) => {
          const b = h('button', { type: 'button', class: 'opt' + (W.type === k ? ' on' : '') }, t(k));
          b.addEventListener('click', () => { W.type = k; changed(); renderPanel(); });
          return b;
        })));
        if (isLetters()) {
          const txt = h('input', { maxlength: 40, value: W.text, placeholder: 'AB' });
          const count = h('p', { class: 'muted' }, `${t('letters')}: ${lettersCount()}`);
          txt.addEventListener('input', () => {
            W.text = txt.value.slice(0, 40);
            count.textContent = `${t('letters')}: ${lettersCount()}`;
            changed();
          });
          body.push(field(t('yourText'), txt), field(t('font'), selectOf('font', o.fonts)), count);
        } else body.push(h('p', { class: 'muted' }, t('lightboxNote')));
      } else if (step === 'size') {
        if (isLetters()) body.push(field(t('heightCm'), numInput('heightCm', 2)));
        else body.push(field(t('widthCm'), numInput('widthCm', 10)), field(t('lbHeightCm'), numInput('lbHeightCm', 10)));
        body.push(field(t('depthCm'), numInput('depthCm', 0.5)), field(t('quantity'), numInput('quantity', 1, 1)));
      } else if (step === 'material') {
        body.push(field(t('faceMaterial'), selectOf('faceMaterial', o.materials)), field(t('sideMaterial'), selectOf('sideMaterial', o.materials)),
          checkbox('painted', t('painted')));
      } else if (step === 'light') {
        if (!isLit()) body.push(h('p', { class: 'muted' }, t('noLight')));
        else body.push(h('div', { class: 'cards' }, ...o.lightColors.map((l) => {
          const b = h('button', { type: 'button', class: 'opt' + (W.lightColor === l.key ? ' on' : '') }, swatch(l.color), ' ', l.label);
          b.addEventListener('click', () => { W.lightColor = l.key; night = true; changed(); renderPanel(); syncNight(); });
          return b;
        })));
      } else if (step === 'mounting') {
        body.push(field(t('mounting'), selectOf('mounting', o.mountingOptions)), checkbox('installation', t('installation')));
      } else {
        const title = h('input', { maxlength: 150, value: W.title, placeholder: t('quoteTitle') });
        title.addEventListener('input', () => { W.title = title.value; save(); });
        if (o.showEstimate) body.push(estimateTable());
        else body.push(h('p', { class: 'muted' }, t('noEstimate')));
        if (!isStaff()) {
          body.push(h('p', { class: 'err', role: 'alert' }), field(t('quoteTitle'), title),
            h('button', { type: 'button', onclick: withErr(async () => {
              const q = await api('POST', '/api/quotes', { title: W.title || (isLetters() ? W.text : t(W.type)) || t(W.type), description: '', calc: input() });
              localStorage.removeItem(storeKey);
              go('#/quotes/' + q.id);
            }) }, t('requestWithEstimate')), ' ');
        }
        body.push(h('button', { type: 'button', class: 'secondary', onclick: printSpec }, t('specSheet')), ' ',
          h('button', { type: 'button', class: 'secondary', onclick: () => {
            Object.assign(W, defaults); localStorage.removeItem(storeKey); changed(); renderStepper(); renderPanel();
          } }, t('reset')));
      }
      const nav = h('div', { class: 'row wz-nav' },
        h('button', { type: 'button', class: 'secondary', disabled: W.step === 0, onclick: () => go_(W.step - 1) }, t('backBtn')),
        W.step < STEPS.length - 1 ? h('button', { type: 'button', onclick: () => go_(W.step + 1) }, t('next') + ' › ') : '');
      panel.replaceChildren(h('h3', {}, `${W.step + 1}/${STEPS.length} · ${t('step_' + step)}`), ...body, nav);
    }
    function go_(i) { W.step = Math.min(Math.max(i, 0), STEPS.length - 1); save(); renderStepper(); renderPanel(); }
    function renderStepper() {
      stepper.replaceChildren(...STEPS.map((s, i) => {
        const b = h('button', { type: 'button', role: 'tab', class: 'wz-step' + (i === W.step ? ' on' : i < W.step ? ' done' : '') },
          `${i + 1}. ${t('step_' + s)}`);
        b.addEventListener('click', () => go_(i));
        return b;
      }));
    }

    function estimateTable() {
      if (estError) return h('p', { class: 'err' }, estError);
      if (!E) return h('p', { class: 'muted' }, '…');
      const rows = [];
      const line = (label, value, cls) => h('tr', { class: cls || '' }, h('td', {}, label), h('td', {}, value));
      if (E.breakdown) {
        for (const b of E.breakdown) rows.push(line(t(b.key), money(b.cents, E.currency)));
        rows.push(line(t('cost'), money(E.costCents, E.currency), 'total'), line(t('margin'), E.marginPercent + '%'));
      }
      rows.push(line(t('excVat'), money(E.sellCents, E.currency), 'total'), line(t('vat'), money(E.vatCents, E.currency)),
        line(t('incVat'), money(E.totalInclVatCents, E.currency), 'total'));
      return h('div', {}, h('table', {}, h('tbody', {}, ...rows)), E.minimumApplied ? h('p', { class: 'muted' }, t('minApplied')) : '');
    }

    function specRows() {
      const r = [[t('signType'), t(W.type)]];
      if (isLetters()) r.push([t('yourText'), W.text || '—'], [t('font'), labelOf(o.fonts, W.font)], [t('letters'), lettersCount()],
        [t('heightCm'), num(W.heightCm, 30)]);
      else r.push([t('widthCm'), num(W.widthCm, 100)], [t('lbHeightCm'), num(W.lbHeightCm, 50)]);
      r.push([t('depthCm'), num(W.depthCm, 5)], [t('quantity'), Math.max(1, Math.round(num(W.quantity, 1)))],
        [t('faceMaterial'), labelOf(o.materials, W.faceMaterial)], [t('sideMaterial'), labelOf(o.materials, W.sideMaterial)],
        [t('painted'), W.painted ? '✓' : '—'],
        [t('lightColor'), isLit() ? labelOf(o.lightColors, W.lightColor) : '—'],
        [t('mounting'), labelOf(o.mountingOptions, W.mounting)], [t('installation'), W.installation ? '✓' : '—']);
      if (E && E.approx) r.push([t('overallSize'), `${E.approx.widthCm} × ${E.approx.heightCm} cm`]);
      if (E && o.showEstimate) r.push([t('excVat'), money(E.sellCents, E.currency)], [t('incVat'), money(E.totalInclVatCents, E.currency)]);
      return r;
    }
    function renderSummary() {
      summary.replaceChildren(h('h3', {}, t('summary')),
        h('table', {}, h('tbody', {}, ...specRows().map(([k, v]) => h('tr', {}, h('td', { class: 'muted' }, k), h('td', {}, String(v)))))));
    }

    function printSpec() {
      const sheet = h('div', { class: 'spec-sheet' }, h('h1', {}, state.brand), h('h2', {}, t('specSheet')),
        h('p', {}, new Date().toLocaleDateString(state.lang)),
        h('table', {}, h('tbody', {}, ...specRows().map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, String(v)))))));
      if (pv) { try { sheet.append(h('img', { src: pv.snapshot(), alt: '' })); } catch { /* preview not ready */ } }
      document.body.append(sheet);
      const done = () => { sheet.remove(); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      window.print();
    }

    // ----- preview controls -----
    const dayBtn = h('button', { type: 'button', class: 'secondary' });
    const syncNight = () => { dayBtn.textContent = night ? t('night') : t('day'); };
    dayBtn.addEventListener('click', () => { night = !night; syncNight(); if (pv) pv.update({ ...previewSpec(), keepCamera: true }); });
    syncNight();
    const viewBtn = (v, label) => h('button', { type: 'button', class: 'secondary', onclick: () => pv && pv.view(v) }, label);
    const tools = h('div', { class: 'row wz-tools' }, viewBtn('front', t('front')), viewBtn('side', t('sideView')), viewBtn('back', t('backView')), dayBtn, stamp);

    renderStepper(); renderPanel(); renderSummary(); save();
    shell('calculator',
      h('div', { class: 'top' }, h('h2', {}, t('calculator'))),
      stepper,
      h('div', { class: 'wz-grid' }, h('div', {}, h('div', { class: 'card' }, tools, previewEl), summary), panel));
    state.cleanup = () => { clearTimeout(estTimer); if (pv) pv.dispose(); pv = null; };

    loadPreview3D().then((P) => {
      if (!previewEl.isConnected) return;
      previewEl.replaceChildren();
      pv = P.create(previewEl);
      return pv.update(previewSpec());
    }).catch((e) => { previewEl.replaceChildren(h('p', { class: 'err' }, e.message)); });
    if (o.showEstimate) refreshEstimate();
  }

  async function pricingView() {
    const cfg = await api('GET', '/api/calculator/config');
    const area = h('textarea', { rows: 28, class: 'code', spellcheck: 'false' });
    area.value = JSON.stringify(cfg, null, 2);
    const msg = h('p', { class: 'msg' });
    shell('pricing', h('div', { class: 'card' }, h('h2', {}, t('pricingSettings')), h('p', { class: 'muted' }, t('settingsHelp')),
      area, h('p', { class: 'err', role: 'alert' }), msg,
      h('button', { onclick: withErr(async () => {
        msg.textContent = '';
        let body;
        try { body = JSON.parse(area.value); } catch { throw new Error('Invalid JSON'); }
        await api('PUT', '/api/calculator/config', body);
        msg.textContent = t('saved');
      }) }, t('saveSettings'))));
  }

  // ---------- Router ----------
  const PUBLIC = { login: loginView, register: registerView, forgot: forgotView };
  async function route() {
    const [, name = 'dashboard', id] = (location.hash || '#/dashboard').split('/');
    try {
      if (!state.user) {
        try { state.user = (await api('GET', '/api/auth/me')).user; } catch { /* not logged in */ }
      }
      if (!state.user) return (PUBLIC[name] || loginView)();
      if (PUBLIC[name]) return go('#/dashboard');
      const views = { dashboard: dashboardView, quotes: () => (id ? quoteDetailView(id) : quotesView()),
        orders: () => (id ? orderDetailView(id) : ordersView()), invoices: invoicesView, admin: adminView,
        calculator: calculatorView, pricing: pricingView };
      await (views[name] || dashboardView)();
    } catch (e) {
      mount(h('div', { class: 'card login' }, h('p', { class: 'err' }, e.message), h('a', { href: '#/dashboard' }, t('back'))));
    }
  }

  window.addEventListener('hashchange', route);
  fetch('/api/config').then((r) => r.json()).then((c) => { state.brand = c.brandName; document.title = c.brandName; }).catch(() => {}).finally(() => setLang(state.lang));
})();
