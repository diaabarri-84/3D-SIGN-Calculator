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
    if (state.user.role === 'admin') links.push(['admin', t('admin')], ['customers', t('customersPricing')], ['profiles', t('profiles')], ['pricing', t('pricingSettings')]);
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

  // ---------- 3D sign calculator (8-step wizard, live 3D preview, saved designs) ----------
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

  const STEPS = ['design', 'profile', 'size', 'housing', 'front', 'light', 'mounting', 'quote'];
  const ralHex = (code) => { const r = (window.RAL || []).find((x) => x.code === code); return r ? r.hex : null; };
  const textOn = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150 ? '#10151f' : '#ffffff'; };

  function ralPicker(current, onPick, extras = []) {
    const grid = h('div', { class: 'ral-grid' });
    const search = h('input', { placeholder: t('searchRal'), maxlength: 4, inputmode: 'numeric' });
    const draw = () => {
      const q = search.value.trim();
      grid.replaceChildren(
        ...extras.map((x) => {
          const b = h('button', { type: 'button', class: 'opt small' + (current === x.value ? ' on' : '') }, x.label);
          b.addEventListener('click', () => { current = x.value; onPick(x.value); draw(); });
          return b;
        }),
        ...window.RAL.filter((r) => !q || r.code.startsWith(q)).map((r) => {
          const b = h('button', { type: 'button', class: 'ral' + (current === r.code ? ' on' : ''), title: 'RAL ' + r.code }, r.code);
          b.style.background = r.hex; b.style.color = textOn(r.hex);
          b.addEventListener('click', () => { current = r.code; onPick(r.code); draw(); });
          return b;
        }));
    };
    search.addEventListener('input', draw); draw();
    return h('div', {}, search, grid, h('p', { class: 'muted' }, t('ralNote')));
  }

  async function calculatorView(designIdParam) {
    const o = await api('GET', '/api/calculator/options');
    const storeKey = 'wizard2:' + state.user.id;
    const first = o.profiles[0];
    const defaults = {
      step: 0, mode: 'text', profileId: first ? first.id : null, family: first ? first.family : 'channel',
      type: first ? first.type : o.types[0], text: 'AB', font: o.fonts[0].key, svgText: null, svgName: '', pdfName: '', pieces: 1,
      heightCm: null, depthCm: first ? first.depthCm : 5, widthCm: null, lbHeightCm: null, quantity: 1,
      faceMaterial: first ? first.faceMaterial : o.materials[0].key, sideMaterial: first ? first.sideMaterial : o.materials[0].key,
      faceRal: null, housingRal: null, lightColor: first ? first.defaultLight : null, mounting: null, beamMm: 20, beamRal: 'letter',
      installation: false, cable: 'standard', remarks: '', designName: '', designId: null,
    };
    const has = (list, key) => list.some((x) => x.key === key);
    const sanitize = (src) => {
      const out = { ...defaults };
      for (const k of Object.keys(defaults)) {
        const v = src ? src[k] : undefined;
        if (v === undefined) continue;
        if (v === null ? defaults[k] === null || k === 'faceRal' || k === 'housingRal' || k === 'lightColor' || k === 'mounting' : typeof v === typeof defaults[k] || defaults[k] === null) out[k] = v;
      }
      // Never trust saved values: re-validate against what the server offers now.
      if (!o.types.includes(out.type)) out.type = defaults.type;
      if (!has(o.fonts, out.font)) out.font = defaults.font;
      if (!has(o.materials, out.faceMaterial)) out.faceMaterial = defaults.faceMaterial;
      if (!has(o.materials, out.sideMaterial)) out.sideMaterial = defaults.sideMaterial;
      if (out.lightColor && !has(o.lightColors, out.lightColor)) out.lightColor = null;
      if (out.mounting && !has(o.mountingOptions, out.mounting)) out.mounting = null;
      if (out.profileId && !o.profiles.some((p) => p.id === out.profileId)) out.profileId = defaults.profileId;
      for (const k of ['faceRal', 'housingRal']) if (out[k] && !ralHex(out[k])) out[k] = null;
      if (out.beamRal !== 'letter' && !ralHex(out.beamRal)) out.beamRal = 'letter';
      if (!['text', 'svg', 'pdf'].includes(out.mode)) out.mode = 'text';
      out.step = Math.min(Math.max(Math.round(Number(out.step)) || 0, 0), STEPS.length - 1);
      out.text = String(out.text || '').slice(0, 40);
      if (typeof out.svgText !== 'string') out.svgText = null;
      if (out.mode === 'svg' && !out.svgText) out.mode = 'text';
      if (typeof out.svgText === 'string' && out.svgText.length > 300000) { out.svgText = null; if (out.mode === 'svg') out.mode = 'text'; }
      for (const k of ['heightCm', 'widthCm', 'lbHeightCm']) if (out[k] !== null && !(Number(out[k]) > 0)) out[k] = null;
      if (!(Number(out.depthCm) > 0)) out.depthCm = defaults.depthCm;
      return out;
    };
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch { stored = {}; }
    let W = sanitize(stored);
    if (designIdParam) {
      try {
        const d = await api('GET', '/api/designs/' + Number(designIdParam));
        W = sanitize({ ...d.spec, svgText: d.svgText, designId: d.id, designName: d.name, step: 0 });
      } catch (e) { /* unknown design: fall back to the draft */ }
    }

    let pdfFile = null, night = false, pv = null, E = null, estTimer = 0, estError = '', svgError = '', designs = [];
    const profileOf = (id) => o.profiles.find((p) => p.id === id);
    const isLetters = () => W.type !== 'lightbox';
    const isLit = () => W.type !== 'flat_letters';
    const faceAcrylic = () => /^acrylic/.test(W.faceMaterial);
    const colorOf = (list, key) => (list.find((x) => x.key === key) || {}).color;
    const labelOf = (list, key) => (list.find((x) => x.key === key) || {}).label || '';
    const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
    const svgMeasure = () => {
      if (W.mode !== 'svg' || !W.svgText || !window.Preview3D) return null;
      try { return window.Preview3D.measureSvg(W.svgText); } catch { return null; }
    };
    const lettersCount = () => {
      if (W.mode === 'svg') { const m = svgMeasure(); return m ? m.pieces : 1; }
      if (W.mode === 'pdf') return Math.max(1, Math.round(num(W.pieces, 1)));
      return Math.max(1, W.text.replace(/\s/g, '').length);
    };
    const sizeReady = () => (isLetters() ? num(W.heightCm, 0) > 0 : num(W.widthCm, 0) > 0 && num(W.lbHeightCm, 0) > 0);

    // What the customer still has to decide (each entry points at the step that fixes it).
    const missing = () => {
      const m = [];
      if (W.mode === 'text' ? !W.text.trim() && isLetters() : W.mode === 'svg' ? !W.svgText : !pdfFile && !W.pdfName) m.push(['design', t('missDesign')]);
      if (!sizeReady()) m.push(['size', isLetters() ? t('missHeight') : t('missSize')]);
      if (!W.housingRal) m.push(['housing', t('missHousing')]);
      if (faceAcrylic() && !W.faceRal) m.push(['front', t('missFront')]);
      if (isLit() && !W.lightColor) m.push(['light', t('missLight')]);
      if (!W.mounting) m.push(['mounting', t('missMounting')]);
      return m;
    };

    const input = () => {
      const base = {
        type: W.type, quantity: Math.max(1, Math.round(num(W.quantity, 1))), depthCm: num(W.depthCm, 5),
        faceMaterial: W.faceMaterial, sideMaterial: W.sideMaterial, painted: !!W.housingRal, installation: !!W.installation,
        mounting: W.mounting || undefined, profileId: W.profileId || undefined, cable: W.cable,
        faceRal: W.faceRal || undefined, housingRal: W.housingRal || undefined,
      };
      if (isLit() && W.lightColor) base.lightColor = W.lightColor;
      if (W.mounting === 'beam') { base.beamMm = W.beamMm; base.beamRal = W.beamRal || undefined; }
      if (isLetters()) {
        base.heightCm = num(W.heightCm, 30);
        const m = svgMeasure();
        if (m) {
          const s = base.heightCm / m.hU, r2 = (x) => Math.round(x * 100) / 100;
          base.shape = { areaCm2: r2(m.areaU2 * s * s), perimeterCm: r2(m.perimU * s), widthCm: Math.ceil(m.wU * s * 100) / 100, heightCm: Math.ceil(m.hU * s * 100) / 100, pieces: m.pieces };
          base.uploadedDesign = true;
        } else { base.letters = lettersCount(); if (W.mode === 'text') { base.text = W.text; base.font = W.font; } }
      } else { base.widthCm = num(W.widthCm, 100); base.lightboxHeightCm = num(W.lbHeightCm, 50); }
      return base;
    };
    const previewSpec = () => {
      const matFace = colorOf(o.materials, W.faceMaterial), matSide = colorOf(o.materials, W.sideMaterial);
      const housing = ralHex(W.housingRal);
      return {
        type: W.type, text: W.text || 'AB', font: W.font, heightCm: num(W.heightCm, 30), depthCm: num(W.depthCm, 5),
        widthCm: num(W.widthCm, 100), lbHeightCm: num(W.lbHeightCm, 50), night,
        svgText: W.mode === 'svg' ? W.svgText : null,
        faceColor: faceAcrylic() ? (ralHex(W.faceRal) || matFace) : (housing || matFace), sideColor: housing || matSide,
        lit: isLit(), lightColor: colorOf(o.lightColors, W.lightColor),
      };
    };

    const stamp = h('span', { class: 'muted' });
    const save = () => {
      try { localStorage.setItem(storeKey, JSON.stringify(W)); } catch { /* quota: draft only lives in memory */ }
      stamp.textContent = `${t('savedAuto')} ${new Date().toTimeString().slice(0, 5)}`;
    };

    const stepper = h('div', { class: 'wz-steps', role: 'tablist' });
    const panel = h('div', { class: 'card wz-panel' });
    const summary = h('div', { class: 'card wz-summary' });
    const bar = h('div', { class: 'card wz-bar' });
    const designsEl = h('div', { class: 'card' });
    const previewEl = h('div', { class: 'wz-canvas' }, h('p', { class: 'muted wz-loading' }, t('previewLoading')));

    const refreshEstimate = () => {
      clearTimeout(estTimer);
      if (!o.showEstimate) return;
      if (!sizeReady()) { E = null; estError = ''; renderSummary(); return; }
      estTimer = setTimeout(async () => {
        try { E = await api('POST', '/api/calculator/estimate', input()); estError = ''; }
        catch (e) { E = null; estError = e.message; }
        renderSummary();
        if (STEPS[W.step] === 'quote') renderPanel();
      }, 300);
    };
    const changed = () => {
      save(); renderSummary(); renderBar();
      if (pv) pv.update(previewSpec()).then(() => renderSummary()).catch((e) => { svgError = e.message; renderPanel(); });
      refreshEstimate();
    };

    // ----- small widgets -----
    const numMm = (key, min, presets) => {
      const cur = W[key] ? Math.round(W[key] * 10) : '';
      const i = h('input', { type: 'number', min, step: 1, value: cur });
      i.addEventListener('input', () => { W[key] = i.value === '' ? null : Number(i.value) / 10; changed(); renderBar(); markTodos(); });
      const row = presets ? h('div', { class: 'cards' }, ...presets.map((p) => {
        const b = h('button', { type: 'button', class: 'opt small' }, String(p));
        b.addEventListener('click', () => { W[key] = p / 10; i.value = p; changed(); markTodos(); });
        return b;
      })) : '';
      return h('div', {}, i, row);
    };
    const selectOf = (key, list, after) => {
      const s = h('select', {}, ...list.map((x) => h('option', { value: x.key, selected: x.key === W[key] }, x.label)));
      s.addEventListener('change', () => { W[key] = s.value; changed(); if (after) after(); });
      return s;
    };
    const checkbox = (key, label) => {
      const c = h('input', { type: 'checkbox', checked: !!W[key] });
      c.addEventListener('change', () => { W[key] = c.checked; changed(); });
      return h('label', { class: 'check' }, c, ' ', label);
    };
    const swatch = (hex) => { const s = h('span', { class: 'swatch' }); s.style.background = hex; return s; };
    const choice = (label, on, fn) => { const b = h('button', { type: 'button', class: 'opt' + (on ? ' on' : '') }, label); b.addEventListener('click', fn); return b; };
    const todoTag = (stepKey) => h('button', { type: 'button', class: 'todo', onclick: () => go_(STEPS.indexOf(stepKey)) }, '• ' + t('stillToChoose'));
    const markTodos = () => {};

    // ----- upload handling (the file is read in the browser only) -----
    async function onFile(file) {
      svgError = '';
      if (!file) return;
      const name = file.name.slice(0, 100), lower = name.toLowerCase();
      if (lower.endsWith('.svg')) {
        if (file.size > 300000) { svgError = t('svgTooBig'); return renderPanel(); }
        const text = await file.text();
        try {
          const P = await loadPreview3D();
          const m = P.measureSvg(text);
          Object.assign(W, { mode: 'svg', svgText: text, svgName: name, pdfName: '' });
          pdfFile = null;
          const mm = Math.round(m.hU * 25.4 / 96); // SVG user units are 1/96 inch
          W.heightCm = Math.max(0.5, mm / 10);
          W.drawnMm = mm;
        } catch (e) { svgError = e.message; return renderPanel(); }
      } else if (lower.endsWith('.pdf')) {
        if (file.size > 5 * 1024 * 1024) { svgError = t('pdfTooBig'); return renderPanel(); }
        pdfFile = file; Object.assign(W, { mode: 'pdf', svgText: null, svgName: '', pdfName: name });
      } else { svgError = t('badFile'); return renderPanel(); }
      changed(); renderPanel();
    }

    // ----- steps -----
    function renderPanel() {
      const step = STEPS[W.step];
      const body = [];
      if (step === 'design') {
        body.push(h('div', { class: 'cards' },
          choice(t('typeText'), W.mode === 'text', () => { W.mode = 'text'; changed(); renderPanel(); }),
          choice(t('uploadDesign'), W.mode !== 'text', () => { const f = h('input', { type: 'file', accept: '.svg,.pdf' }); f.addEventListener('change', () => onFile(f.files[0])); f.click(); })));
        if (W.mode === 'text') {
          if (isLetters()) {
            const txt = h('input', { maxlength: 40, value: W.text, placeholder: 'AB' });
            const count = h('p', { class: 'muted' }, `${t('letters')}: ${lettersCount()}`);
            txt.addEventListener('input', () => { W.text = txt.value.slice(0, 40); count.textContent = `${t('letters')}: ${lettersCount()}`; changed(); });
            body.push(field(t('yourText'), txt), field(t('font'), selectOf('font', o.fonts)), count);
          } else body.push(h('p', { class: 'muted' }, t('lightboxNote')));
        } else {
          body.push(h('p', { class: 'muted' }, t('uploadHint')));
          if (W.mode === 'svg') {
            const sm = svgMeasure();
            const mm = W.drawnMm || (sm ? Math.round(sm.hU * 25.4 / 96) : 0);
            body.push(h('p', {}, '✓ ' + W.svgName),
              h('p', {}, `${t('scaleAsk')} ${Math.round(num(W.heightCm, 0) * 10)} mm. ${t('scaleOk')}`),
              h('div', { class: 'cards' },
                choice(t('acceptScale'), false, () => { renderPanel(); }),
                ...[[1, '1:1'], [10, '1:10'], [20, '1:20']].map(([k, label]) => choice(`${label} (${mm * k} mm)`, false, () => { W.heightCm = (mm * k) / 10; changed(); renderPanel(); }))));
          } else if (W.mode === 'pdf') {
            body.push(h('p', {}, '✓ ' + W.pdfName), h('p', { class: 'muted' }, t('pdfNote')), field(t('pieces'), numPieces()));
          }
          body.push(h('p', { class: 'muted' }, t('fileStays')));
        }
        if (svgError) body.push(h('p', { class: 'err' }, svgError));
      } else if (step === 'profile') {
        const fams = ['channel', 'milled', 'lightbox'].filter((f) => o.profiles.some((p) => p.family === f));
        body.push(h('div', { class: 'cards' }, ...fams.map((f) => choice(t('fam_' + f), W.family === f, () => { W.family = f; renderPanel(); }))));
        body.push(h('div', { class: 'cards profiles' }, ...o.profiles.filter((p) => p.family === W.family).map((p) => {
          const b = h('button', { type: 'button', class: 'opt prof' + (W.profileId === p.id ? ' on' : '') },
            h('span', { class: 'chip' }, swatch(colorOf(o.materials, p.faceMaterial) || '#ddd'), swatch(colorOf(o.materials, p.sideMaterial) || '#999')),
            h('strong', {}, p.name), h('span', { class: 'muted' }, p.description));
          b.addEventListener('click', () => {
            W.profileId = p.id; W.family = p.family; W.type = p.type; W.faceMaterial = p.faceMaterial; W.sideMaterial = p.sideMaterial; W.depthCm = p.depthCm;
            W.lightColor = p.type === 'flat_letters' ? null : (W.lightColor || p.defaultLight || null);
            if (!/^acrylic/.test(p.faceMaterial)) W.faceRal = null;
            changed(); renderPanel();
          });
          return b;
        })));
      } else if (step === 'size') {
        if (isLetters()) body.push(h('label', {}, t('heightMm')), todoOr(W.heightCm, 'size'), numMm('heightCm', 20, [200, 400, 600, 800, 1000]));
        else body.push(h('label', {}, t('widthMm')), numMm('widthCm', 100, [600, 1000, 1500, 2000]), h('label', {}, t('lbHeightMm')), numMm('lbHeightCm', 100, [300, 500, 800, 1000]));
        body.push(h('label', {}, t('depthMm')), numMm('depthCm', 5, [30, 50, 70, 100, 150]), field(t('sets'), qtyStepper()));
      } else if (step === 'housing') {
        body.push(field(t('sideMaterial'), selectOf('sideMaterial', o.materials)), h('label', {}, t('housingColour')), todoOr(W.housingRal, 'housing'),
          ralPicker(W.housingRal, (c) => { W.housingRal = c; changed(); }));
      } else if (step === 'front') {
        if (!faceAcrylic()) body.push(h('p', { class: 'muted' }, t('noSeparateFace')));
        else body.push(field(t('faceMaterial'), selectOf('faceMaterial', o.materials.filter((m) => /^acrylic/.test(m.key)), renderPanel)), h('label', {}, t('faceColour')), todoOr(W.faceRal, 'front'),
          ralPicker(W.faceRal, (c) => { W.faceRal = c; changed(); }));
      } else if (step === 'light') {
        if (!isLit()) body.push(h('p', { class: 'muted' }, t('noLight')));
        else body.push(h('label', {}, t('lightColor')), todoOr(W.lightColor, 'light'),
          h('div', { class: 'cards' }, ...o.lightColors.map((l) => choice([swatch(l.color), ' ' + l.label], W.lightColor === l.key, () => { W.lightColor = l.key; night = true; changed(); renderPanel(); }))),
          h('label', {}, t('lighting')),
          choice(night ? t('ledOn') : t('ledOff'), night, () => { night = !night; syncNight(); if (pv) pv.update({ ...previewSpec(), keepCamera: true }); renderPanel(); }));
      } else if (step === 'mounting') {
        body.push(h('label', {}, t('mounting')), todoOr(W.mounting, 'mounting'),
          h('div', { class: 'cards' }, ...o.mountingOptions.map((m) => choice(m.label, W.mounting === m.key, () => { W.mounting = m.key; changed(); renderPanel(); }))));
        if (W.mounting === 'beam') {
          body.push(h('label', {}, t('beamSection')),
            h('div', { class: 'cards' }, ...[20, 30, 40, 50, 60, 80].map((n) => choice(String(n), W.beamMm === n, () => { W.beamMm = n; changed(); renderPanel(); }))),
            h('label', {}, t('beamColour')),
            ralPicker(W.beamRal, (c) => { W.beamRal = c; changed(); }, [{ value: 'letter', label: t('asLetter') }]));
        }
        body.push(checkbox('installation', t('installation')));
      } else {
        const m = missing();
        if (o.showEstimate) body.push(estimateTable());
        else body.push(h('p', { class: 'muted' }, t('noEstimate')));
        body.push(field(t('cable'), h('div', { class: 'cards' },
          choice(t('cableStd'), W.cable === 'standard', () => { W.cable = 'standard'; changed(); renderPanel(); }),
          choice(t('cableCustom'), W.cable === 'custom', () => { W.cable = 'custom'; changed(); renderPanel(); }))));
        const rem = h('textarea', { rows: 3, maxlength: 1500, placeholder: t('remarksPh') });
        rem.value = W.remarks;
        rem.addEventListener('input', () => { W.remarks = rem.value; save(); });
        body.push(field(t('remarks'), rem), h('p', { class: 'err', role: 'alert' }));
        if (m.length) body.push(h('p', { class: 'todo-box' }, `${t('stillToChoose')}: ${m.map((x) => x[1]).join(', ')}`));
        if (!isStaff()) body.push(requestButton(m));
      }
      panel.replaceChildren(h('p', { class: 'muted' }, `${t('step')} ${W.step + 1}/${STEPS.length}`), h('h3', {}, t('step_' + step)), ...body, navRow());
    }
    const todoOr = (v, stepKey) => (v ? '' : todoTag(stepKey));
    const numPieces = () => { const i = h('input', { type: 'number', min: 1, max: 500, value: W.pieces }); i.addEventListener('input', () => { W.pieces = Math.max(1, Math.round(Number(i.value) || 1)); changed(); }); return i; };
    const qtyStepper = () => {
      const i = h('input', { type: 'number', min: 1, max: 1000, value: W.quantity });
      const set = (n) => { W.quantity = Math.min(1000, Math.max(1, Math.round(n) || 1)); i.value = W.quantity; changed(); };
      i.addEventListener('input', () => set(Number(i.value)));
      return h('div', { class: 'row' }, h('button', { type: 'button', class: 'secondary', onclick: () => set(W.quantity - 1) }, '−'), i, h('button', { type: 'button', class: 'secondary', onclick: () => set(W.quantity + 1) }, '+'));
    };
    const requestButton = (m) => h('button', { type: 'button', disabled: m.length > 0, onclick: withErr(async () => {
      const lines = specRows().map(([k, v]) => `${k}: ${v}`).join('\n');
      let title = (W.designName || (W.mode === 'text' && isLetters() ? W.text : '') || '').trim().slice(0, 150);
      if (title.length < 3) title = t(W.type);
      const q = await api('POST', '/api/quotes', { title, description: (W.remarks ? W.remarks + '\n\n' : '') + lines, calc: input() });
      const attach = async (blob, name) => { const fd = new FormData(); fd.append('file', blob, name); await api('POST', `/api/quotes/${q.id}/files`, fd, true); };
      if (W.mode === 'svg' && W.svgText) await attach(new Blob([W.svgText], { type: 'image/svg+xml' }), (W.svgName || 'design.svg').replace(/[^\w.\- ]/g, '_'));
      if (W.mode === 'pdf' && pdfFile) await attach(pdfFile, W.pdfName.replace(/[^\w.\- ]/g, '_'));
      localStorage.removeItem(storeKey);
      go('#/quotes/' + q.id);
    }) }, o.instantQuotes && o.showEstimate ? t('orderNow') : t('requestWithEstimate'));
    const navRow = () => h('div', { class: 'row wz-nav' },
      h('button', { type: 'button', class: 'secondary', disabled: W.step === 0, onclick: () => go_(W.step - 1) }, t('backBtn')),
      W.step < STEPS.length - 1 ? h('button', { type: 'button', onclick: () => go_(W.step + 1) }, `${t('next')}: ${t('step_' + STEPS[W.step + 1])}`) : '');
    function go_(i) { W.step = Math.min(Math.max(i, 0), STEPS.length - 1); save(); renderStepper(); renderPanel(); }
    function renderStepper() {
      const m = missing().map((x) => x[0]);
      stepper.replaceChildren(...STEPS.map((s, i) => {
        const b = h('button', { type: 'button', role: 'tab', class: 'wz-step' + (i === W.step ? ' on' : s !== 'quote' && s !== 'profile' && !m.includes(s) && i < W.step ? ' done' : '') }, `${i + 1}. ${t('step_' + s)}`);
        b.addEventListener('click', () => go_(i));
        return b;
      }));
    }

    function estimateTable() {
      if (!sizeReady()) return h('p', { class: 'muted' }, t('needSizeForPrice'));
      if (estError) return h('p', { class: 'err' }, estError);
      if (!E) return h('p', { class: 'muted' }, '…');
      const rows = [];
      const line = (label, value, cls) => h('tr', { class: cls || '' }, h('td', {}, label), h('td', {}, value));
      if (E.breakdown) {
        for (const b of E.breakdown) rows.push(line(t(b.key), money(b.cents, E.currency)));
        rows.push(line(t('cost'), money(E.costCents, E.currency), 'total'), line(t('margin'), E.marginPercent + '%'));
      }
      if (E.discountPercent) rows.push(line(t('yourDiscount'), E.discountPercent + '%'));
      rows.push(line(t('excVat'), money(E.sellCents, E.currency), 'total'), line(t('vat'), money(E.vatCents, E.currency)),
        line(t('incVat'), money(E.totalInclVatCents, E.currency), 'total'));
      return h('div', {}, h('table', {}, h('tbody', {}, ...rows)), E.minimumApplied ? h('p', { class: 'muted' }, t('minApplied')) : '');
    }

    function specRows() {
      const p = profileOf(W.profileId);
      const r = [[t('profile'), p ? p.name : t(W.type)]];
      if (isLetters()) {
        if (W.mode === 'text') r.push([t('yourText'), W.text || '—'], [t('font'), labelOf(o.fonts, W.font)]);
        else r.push([t('uploadDesign'), W.svgName || W.pdfName || '—']);
        r.push([t('letters'), lettersCount()], [t('heightMm'), W.heightCm ? Math.round(W.heightCm * 10) : t('stillToChoose')]);
      } else r.push([t('widthMm'), W.widthCm ? Math.round(W.widthCm * 10) : t('stillToChoose')], [t('lbHeightMm'), W.lbHeightCm ? Math.round(W.lbHeightCm * 10) : t('stillToChoose')]);
      r.push([t('depthMm'), Math.round(num(W.depthCm, 5) * 10)], [t('sets'), Math.max(1, Math.round(num(W.quantity, 1)))],
        [t('sideMaterial'), labelOf(o.materials, W.sideMaterial)], [t('housingColour'), W.housingRal ? 'RAL ' + W.housingRal : t('stillToChoose')]);
      if (faceAcrylic()) r.push([t('faceColour'), W.faceRal ? 'RAL ' + W.faceRal : t('stillToChoose')]);
      if (isLit()) r.push([t('lightColor'), W.lightColor ? labelOf(o.lightColors, W.lightColor) : t('stillToChoose')]);
      r.push([t('mounting'), W.mounting ? labelOf(o.mountingOptions, W.mounting) + (W.mounting === 'beam' ? ` ${W.beamMm} mm, ${W.beamRal === 'letter' ? t('asLetter') : 'RAL ' + W.beamRal}` : '') : t('stillToChoose')],
        [t('installation'), W.installation ? '✓' : '—'], [t('cable'), W.cable === 'custom' ? t('cableCustom') : t('cableStd')]);
      const ps = pv && pv.last && W.mode !== 'pdf' && sizeReady() ? pv.size : null; // measured from the 3D model when available
      if (ps && ps.wCm > 0) r.push([t('overallSize'), `${Math.round(ps.wCm * 10)} × ${Math.round(ps.hCm * 10)} mm`]);
      else if (E && E.approx) r.push([t('overallSize'), `${E.approx.widthCm * 10} × ${E.approx.heightCm * 10} mm`]);
      if (E && E.weightKg) r.push([t('weight'), `${E.weightKg} kg`]);
      if (E && o.showEstimate) r.push([t('excVat'), money(E.sellCents, E.currency)], [t('incVat'), money(E.totalInclVatCents, E.currency)]);
      return r;
    }
    function renderSummary() {
      const todo = { [t('stillToChoose')]: true };
      const stepFor = (label) => ({ [t('heightMm')]: 'size', [t('widthMm')]: 'size', [t('lbHeightMm')]: 'size', [t('housingColour')]: 'housing', [t('faceColour')]: 'front', [t('lightColor')]: 'light', [t('mounting')]: 'mounting' })[label];
      const priceBox = o.showEstimate && E ? h('div', { class: 'price-box' }, h('div', { class: 'big' }, money(E.sellCents, E.currency)), h('div', { class: 'muted' }, `${t('excVat')} · ${money(E.totalInclVatCents, E.currency)} ${t('incVat')}`),
        E.discountPercent ? h('div', { class: 'muted' }, `${t('yourDiscount')}: ${E.discountPercent}%`) : '') : '';
      summary.replaceChildren(h('h3', {}, t('summary')), priceBox,
        h('table', {}, h('tbody', {}, ...specRows().map(([k, v]) => h('tr', {}, h('td', { class: 'muted' }, k),
          h('td', {}, todo[v] && stepFor(k) ? todoTag(stepFor(k)) : String(v)))))));
    }
    function renderBar() {
      const m = missing();
      bar.replaceChildren(
        m.length ? h('span', { class: 'todo-box' }, `${t('stillToChoose')}: ${m.map((x) => x[1]).join(', ')}`) : h('span', { class: 'muted' }, '✓ ' + t('allChosen')),
        h('button', { type: 'button', class: 'secondary', onclick: printSpec }, t('specSheet')),
        h('button', { type: 'button', class: 'secondary', onclick: () => { Object.assign(W, sanitize({})); pdfFile = null; localStorage.removeItem(storeKey); E = null; renderAll(); if (pv) pv.update(previewSpec()); } }, t('reset')));
      renderStepper();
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

    // ----- saved designs -----
    async function saveDesign() {
      const name = (W.designName || '').trim() || (W.mode === 'text' && W.text) || t(W.type);
      W.designName = name;
      const { svgText, ...spec } = W;
      const body = { name: name.slice(0, 100), spec, svgText: W.mode === 'svg' ? W.svgText : null };
      if (W.designId) await api('PUT', '/api/designs/' + W.designId, body);
      else W.designId = (await api('POST', '/api/designs', body)).id;
      save(); await loadDesigns();
    }
    async function loadDesigns() {
      try { designs = await api('GET', '/api/designs'); } catch { designs = []; }
      designsEl.replaceChildren(h('h3', {}, t('myDesigns')),
        designs.length ? table([[t('name'), (d) => d.name], [t('updated'), (d) => new Date(d.updatedAt.replace(' ', 'T') + 'Z').toLocaleString(state.lang)],
          ['', (d) => h('span', { class: 'row' },
            h('button', { type: 'button', class: 'secondary', onclick: () => go('#/calculator/' + d.id) }, t('open')),
            h('button', { type: 'button', class: 'secondary', onclick: withErr(async () => { await api('DELETE', '/api/designs/' + d.id); if (W.designId === d.id) W.designId = null; await loadDesigns(); }) }, t('delete')))]], designs)
          : h('p', { class: 'muted' }, t('noDesigns')));
    }

    // ----- preview controls and header -----
    const dayBtn = h('button', { type: 'button', class: 'secondary' });
    const syncNight = () => { dayBtn.textContent = night ? t('night') : t('day'); };
    dayBtn.addEventListener('click', () => { night = !night; syncNight(); if (pv) pv.update({ ...previewSpec(), keepCamera: true }); if (STEPS[W.step] === 'light') renderPanel(); });
    syncNight();
    const viewBtn = (v, label) => h('button', { type: 'button', class: 'secondary', onclick: () => pv && pv.view(v) }, label);
    const tools = h('div', { class: 'row wz-tools' }, viewBtn('front', t('front')), viewBtn('side', t('sideView')), viewBtn('back', t('backView')), viewBtn('persp', t('view3d')), dayBtn);
    const nameInput = h('input', { placeholder: t('designName'), maxlength: 100, value: W.designName });
    nameInput.addEventListener('input', () => { W.designName = nameInput.value; save(); });
    const header = h('div', { class: 'row wz-head' }, h('h2', {}, t('calculator')), stamp, nameInput,
      h('button', { type: 'button', onclick: withErr(saveDesign) }, t('save')),
      h('button', { type: 'button', class: 'secondary', onclick: withErr(async () => {
        await saveDesign();
        const url = location.origin + location.pathname + '#/calculator/' + W.designId;
        try { await navigator.clipboard.writeText(url); stamp.textContent = t('linkCopied'); } catch { prompt(t('copyLink'), url); }
      }) }, t('copyLink')),
      h('button', { type: 'button', class: 'secondary', onclick: () => { W.designId = null; W.designName = ''; nameInput.value = ''; Object.assign(W, sanitize({})); pdfFile = null; localStorage.removeItem(storeKey); renderAll(); if (pv) pv.update(previewSpec()); } }, t('newProject')));

    function renderAll() { renderStepper(); renderPanel(); renderSummary(); renderBar(); save(); }
    renderAll(); loadDesigns();
    shell('calculator', header, h('p', { class: 'err', role: 'alert' }), stepper,
      h('div', { class: 'wz-grid' }, h('div', {}, h('div', { class: 'card' }, tools, previewEl), summary, bar), panel), designsEl);
    state.cleanup = () => { clearTimeout(estTimer); if (pv) pv.dispose(); pv = null; };

    loadPreview3D().then((P) => {
      if (!previewEl.isConnected) return;
      previewEl.replaceChildren();
      pv = P.create(previewEl);
      changed();
      return pv.update(previewSpec());
    }).catch((e) => { previewEl.replaceChildren(h('p', { class: 'err' }, e.message)); });
    refreshEstimate();
  }

  // ---------- Admin: per-customer pricing and profiles ----------
  async function customersView() {
    const list = await api('GET', '/api/admin/companies');
    const box = h('div', {});
    const fld = (label, el) => h('div', {}, h('label', {}, label), el);
    const triple = (val) => { const s = h('select', {}, h('option', { value: '' }, t('useDefault')), h('option', { value: 'yes', selected: val === true }, t('yes')), h('option', { value: 'no', selected: val === false }, t('no'))); return s; };
    const numF = (v, step) => h('input', { type: 'number', step: step || 'any', value: v === undefined ? '' : v, placeholder: t('useDefault') });
    const open = (c) => {
      const p = c.pricing || {};
      const f = { discount: numF(p.discountPercent), margin: numF(p.marginPercent), min: numF(p.minimumOrderCents === undefined ? undefined : p.minimumOrderCents / 100), vat: numF(p.vatPercent),
        show: triple(p.showPrice), instant: triple(p.instantQuotes), note: h('input', { maxlength: 500, value: p.note || '' }) };
      const msg = h('p', { class: 'msg' });
      const n = (el, m = 1) => (el.value === '' ? undefined : Number(el.value) * m);
      const tri = (el) => (el.value === '' ? undefined : el.value === 'yes');
      box.replaceChildren(h('div', { class: 'card' }, h('h3', {}, c.name), h('p', { class: 'muted' }, t('customerHelp')),
        h('div', { class: 'grid2' }, fld(t('discountPct'), f.discount), fld(t('marginPct'), f.margin), fld(t('minOrderEur'), f.min), fld(t('vatPct'), f.vat),
          fld(t('showPriceLbl'), f.show), fld(t('instantLbl'), f.instant)), fld(t('note'), f.note),
        h('p', { class: 'err', role: 'alert' }), msg,
        h('button', { onclick: withErr(async () => {
          const body = { discountPercent: n(f.discount), marginPercent: n(f.margin), minimumOrderCents: n(f.min, 100) === undefined ? undefined : Math.round(n(f.min, 100)),
            vatPercent: n(f.vat), showPrice: tri(f.show), instantQuotes: tri(f.instant), note: f.note.value || undefined };
          for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
          await api('PUT', `/api/admin/companies/${c.id}/pricing`, body); c.pricing = body; msg.textContent = t('saved');
        }) }, t('save')), ' ', h('button', { class: 'secondary', onclick: () => { box.replaceChildren(); } }, t('back'))));
    };
    const summarise = (p) => [p.discountPercent !== undefined ? `−${p.discountPercent}%` : '', p.marginPercent !== undefined ? `${t('marginPct')} ${p.marginPercent}` : '',
      p.vatPercent !== undefined ? `${t('vatPct')} ${p.vatPercent}` : '', p.showPrice === false ? t('priceHidden') : ''].filter(Boolean).join(' · ') || '—';
    shell('customers', h('div', { class: 'card' }, h('h2', {}, t('customersPricing')), table([[t('company'), (c) => c.name], [t('vat'), (c) => c.vatNumber || ''],
      [t('specialTerms'), (c) => summarise(c.pricing || {})], ['', (c) => h('button', { onclick: () => open(c) }, t('edit'))]], list)), box);
  }

  async function profilesView() {
    const [list, cfg] = await Promise.all([api('GET', '/api/admin/profiles'), api('GET', '/api/calculator/config')]);
    const box = h('div', {});
    const matOpts = Object.entries(cfg.materials).map(([k, m]) => ({ key: k, label: m.label }));
    const lightOpts = [{ key: '', label: '—' }, ...Object.entries(cfg.lightColors).map(([k, l]) => ({ key: k, label: l.label }))];
    const sel = (opts, val) => h('select', {}, ...opts.map((x) => h('option', { value: x.key, selected: x.key === val }, x.label)));
    const edit = (p) => {
      p = p || { family: 'channel', name: '', description: '', type: 'led_letters', faceMaterial: matOpts[0].key, sideMaterial: matOpts[0].key, depthCm: 5, defaultLight: '', priceAdjustPercent: 0, active: true, sortOrder: 99 };
      const f = { family: sel(['channel', 'milled', 'lightbox'].map((k) => ({ key: k, label: t('fam_' + k) })), p.family), name: h('input', { value: p.name, maxlength: 60 }),
        description: h('input', { value: p.description, maxlength: 200 }), type: sel(['led_letters', 'flat_letters', 'lightbox'].map((k) => ({ key: k, label: t(k) })), p.type),
        face: sel(matOpts, p.faceMaterial), side: sel(matOpts, p.sideMaterial), depth: h('input', { type: 'number', step: 'any', value: p.depthCm * 10 }),
        light: sel(lightOpts, p.defaultLight || ''), adjust: h('input', { type: 'number', step: 'any', value: p.priceAdjustPercent }), sort: h('input', { type: 'number', value: p.sortOrder }),
        active: h('input', { type: 'checkbox', checked: p.active }) };
      box.replaceChildren(h('div', { class: 'card' }, h('h3', {}, p.id ? p.name : t('newProfile')),
        h('div', { class: 'grid2' }, field(t('family'), f.family), field(t('name'), f.name), field(t('description'), f.description), field(t('signType'), f.type),
          field(t('faceMaterial'), f.face), field(t('sideMaterial'), f.side), field(t('depthMm'), f.depth), field(t('defaultLight'), f.light),
          field(t('priceAdjust'), f.adjust), field(t('sortOrder'), f.sort)), h('label', { class: 'check' }, f.active, ' ', t('active')),
        h('p', { class: 'err', role: 'alert' }),
        h('button', { onclick: withErr(async () => {
          const body = { family: f.family.value, name: f.name.value, description: f.description.value, type: f.type.value, faceMaterial: f.face.value, sideMaterial: f.side.value,
            depthCm: Number(f.depth.value) / 10, defaultLight: f.light.value || null, priceAdjustPercent: Number(f.adjust.value) || 0, active: f.active.checked, sortOrder: Number(f.sort.value) || 0 };
          if (p.id) await api('PUT', '/api/admin/profiles/' + p.id, body); else await api('POST', '/api/admin/profiles', body);
          route();
        }) }, t('save')), ' ',
        p.id ? h('button', { class: 'danger', onclick: withErr(async () => { if (confirm(t('confirmDelete'))) { await api('DELETE', '/api/admin/profiles/' + p.id); route(); } }) }, t('delete')) : ''));
    };
    shell('profiles', h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, t('profiles')), h('button', { onclick: () => edit() }, t('newProfile'))),
      table([[t('family'), (p) => t('fam_' + p.family)], [t('name'), (p) => p.name], [t('signType'), (p) => t(p.type)], [t('priceAdjust'), (p) => p.priceAdjustPercent + '%'],
        [t('active'), (p) => (p.active ? '✓' : '—')], ['', (p) => h('button', { class: 'secondary', onclick: () => edit(p) }, t('edit'))]], list)), box);
  }

  async function pricingView() {
    let cfg = await api('GET', '/api/calculator/config');
    let advanced = false;
    const out = h('div', {});
    const msg = h('p', { class: 'msg' });

    // Money is stored in minor units (öre/cents); the form shows and accepts whole currency units.
    const numIn = (obj, key, money) => {
      const i = h('input', { type: 'number', step: 'any', min: 0, value: money ? obj[key] / 100 : obj[key] });
      i.addEventListener('input', () => { const v = Number(i.value); obj[key] = i.value === '' ? 0 : (money ? Math.round(v * 100) : v); });
      return i;
    };
    const txtIn = (obj, key, max) => { const i = h('input', { maxlength: max || 60, value: obj[key] }); i.addEventListener('input', () => { obj[key] = i.value; }); return i; };
    const colIn = (obj, key) => { const i = h('input', { type: 'color', value: obj[key] || '#cccccc' }); i.addEventListener('input', () => { obj[key] = i.value; }); return i; };
    const chk = (obj, key, label) => { const c = h('input', { type: 'checkbox', checked: !!obj[key] }); c.addEventListener('change', () => { obj[key] = c.checked; }); return h('label', { class: 'check' }, c, ' ', label); };
    const grid = (...kids) => h('div', { class: 'grid2' }, ...kids);
    const f = (label, el) => h('div', {}, h('label', {}, label), el);
    const card = (title, ...kids) => h('div', { class: 'card' }, h('h3', {}, title), ...kids);

    // Editable list for the keyed maps (materials, light colours, mounting options).
    const mapTable = (map, prefix, cols) => {
      const body = h('tbody', {});
      const draw = () => {
        body.replaceChildren(...Object.entries(map).map(([key, row]) => h('tr', {},
          ...cols.map((c) => h('td', {}, c.make(row))),
          h('td', {}, h('button', { type: 'button', class: 'danger', title: t('delete'), onclick: () => { delete map[key]; draw(); } }, '×')))));
      };
      draw();
      return h('div', { class: 'tablewrap' },
        h('table', {}, h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', {}, c.label)), h('th', {}))), body),
        h('button', { type: 'button', class: 'secondary', onclick: () => {
          const key = `${prefix}_${Date.now().toString(36)}`;
          map[key] = Object.fromEntries(cols.flatMap((c) => c.init));
          draw();
        } }, '+ ' + t('ps_add')));
    };

    function form() {
      return h('div', {},
        card(t('ps_general'), grid(
          f(t('ps_currency'), txtIn(cfg, 'currency', 3)), f(t('ps_vat'), numIn(cfg, 'vatPercent')), f(t('ps_margin'), numIn(cfg, 'marginPercent')),
          f(`${t('ps_minOrder')} (${cfg.currency})`, numIn(cfg, 'minimumOrderCents', true)), f(t('ps_waste'), numIn(cfg, 'wasteFactor'))),
        chk(cfg, 'customersSeeEstimate', t('ps_showPrices')), chk(cfg, 'instantQuotes', t('ps_instant'))),
        card(t('ps_materials'), mapTable(cfg.materials, 'mat', [
          { label: t('ps_label'), make: (r) => txtIn(r, 'label'), init: [['label', 'New material']] },
          { label: `${t('ps_pricePerM2')} (${cfg.currency})`, make: (r) => numIn(r, 'costPerM2Cents', true), init: [['costPerM2Cents', 50000]] },
          { label: t('ps_thickness'), make: (r) => numIn(r, 'thicknessMm'), init: [['thicknessMm', 3]] },
          { label: t('ps_density'), make: (r) => numIn(r, 'densityKgM3'), init: [['densityKgM3', 1200]] },
          { label: t('ps_colour'), make: (r) => colIn(r, 'color'), init: [['color', '#f4f4f4']] }])),
        card(t('ps_lights'), mapTable(cfg.lightColors, 'light', [
          { label: t('ps_label'), make: (r) => txtIn(r, 'label'), init: [['label', 'New colour']] },
          { label: t('ps_colour'), make: (r) => colIn(r, 'color'), init: [['color', '#ffffff']] },
          { label: `${t('ps_extraModule')} (${cfg.currency})`, make: (r) => numIn(r, 'extraPerModuleCents', true), init: [['extraPerModuleCents', 0]] }])),
        card(t('ps_mounting'), mapTable(cfg.mountingOptions, 'mount', [
          { label: t('ps_label'), make: (r) => txtIn(r, 'label'), init: [['label', 'New option']] },
          { label: `${t('ps_perLetter')} (${cfg.currency})`, make: (r) => numIn(r, 'perLetterCents', true), init: [['perLetterCents', 0]] },
          { label: `${t('ps_perBox')} (${cfg.currency})`, make: (r) => numIn(r, 'perLightboxCents', true), init: [['perLightboxCents', 0]] }])),
        card(t('ps_labor'), grid(
          f(`${t('ps_rate')} (${cfg.currency})`, numIn(cfg.labor, 'ratePerHourCents', true)), f(t('ps_letterBase'), numIn(cfg.labor, 'letterBaseHours')),
          f(t('ps_per10'), numIn(cfg.labor, 'letterHoursPer10cm')), f(t('ps_boxBase'), numIn(cfg.labor, 'lightboxBaseHours')), f(t('ps_boxPerM2'), numIn(cfg.labor, 'lightboxHoursPerM2')))),
        card(t('ps_led'), grid(
          f(t('ps_spacing'), numIn(cfg.led, 'spacingCm')), f(`${t('ps_module')} (${cfg.currency})`, numIn(cfg.led, 'moduleCostCents', true)), f(t('ps_watts'), numIn(cfg.led, 'wattsPerModule')),
          f(`${t('ps_psu')} (${cfg.currency})`, numIn(cfg.led, 'psuCostPerWattCents', true)), f(t('ps_psuReserve'), numIn(cfg.led, 'psuReserve')),
          f(`${t('ps_strip')} (${cfg.currency})`, numIn(cfg.led, 'lightboxStripCostPerM2Cents', true)), f(t('ps_boxWatts'), numIn(cfg.led, 'lightboxWattsPerM2')))),
        card(t('ps_other'), grid(
          f(`${t('ps_back')} (${cfg.currency})`, numIn(cfg, 'backCostPerM2Cents', true)), f(`${t('ps_paint')} (${cfg.currency})`, numIn(cfg, 'paintCostPerM2Cents', true)),
          f(`${t('ps_instLetter')} (${cfg.currency})`, numIn(cfg.installation, 'perLetterCents', true)), f(`${t('ps_instBox')} (${cfg.currency})`, numIn(cfg.installation, 'lightboxCents', true)),
          f(`${t('ps_frame')} (${cfg.currency})`, numIn(cfg.lightbox, 'frameCostPerMeterCents', true)), f(`${t('ps_print')} (${cfg.currency})`, numIn(cfg.lightbox, 'printCostPerM2Cents', true)))),
        card(t('ps_geometry'), h('p', { class: 'muted' }, t('ps_geometryHelp')), grid(
          f(t('ps_widthF'), numIn(cfg.geometry, 'widthFactor')), f(t('ps_fillF'), numIn(cfg.geometry, 'fillFactor')), f(t('ps_perimF'), numIn(cfg.geometry, 'perimeterFactor')))));
    }

    function jsonView() {
      const area = h('textarea', { rows: 28, class: 'code', spellcheck: 'false' });
      area.value = JSON.stringify(cfg, null, 2);
      return h('div', { class: 'card' }, h('p', { class: 'muted' }, t('settingsHelp')), area,
        h('button', { type: 'button', class: 'secondary', onclick: withErr(async () => {
          try { cfg = JSON.parse(area.value); } catch { throw new Error('Invalid JSON'); }
          advanced = false; render();
        }) }, t('ps_applyJson')));
    }

    function render() {
      out.replaceChildren(
        h('div', { class: 'row' }, h('h2', {}, t('pricingSettings')),
          h('button', { type: 'button', class: 'secondary', onclick: () => { advanced = !advanced; render(); } }, advanced ? t('ps_form') : t('ps_advanced'))),
        h('p', { class: 'muted' }, t('ps_help')),
        advanced ? jsonView() : form(),
        h('p', { class: 'err', role: 'alert' }), msg,
        h('button', { type: 'button', onclick: withErr(async () => {
          msg.textContent = '';
          cfg.currency = String(cfg.currency || '').toUpperCase();
          await api('PUT', '/api/calculator/config', cfg);
          msg.textContent = t('saved');
        }) }, t('saveSettings')));
    }
    render();
    shell('pricing', out);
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
        calculator: () => calculatorView(id), pricing: pricingView, customers: customersView, profiles: profilesView };
      await (views[name] || dashboardView)();
    } catch (e) {
      mount(h('div', { class: 'card login' }, h('p', { class: 'err' }, e.message), h('a', { href: '#/dashboard' }, t('back'))));
    }
  }

  window.addEventListener('hashchange', route);
  fetch('/api/config').then((r) => r.json()).then((c) => { state.brand = c.brandName; document.title = c.brandName; }).catch(() => {}).finally(() => setLang(state.lang));
})();
