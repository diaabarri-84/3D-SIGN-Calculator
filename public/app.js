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
  const mount = (...nodes) => { clearInterval(state.poll); root.replaceChildren(...nodes); };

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

  // ---------- 3D sign calculator ----------
  async function calculatorView() {
    const o = await api('GET', '/api/calculator/options');
    const num = (v) => (v === '' ? undefined : Number(v));
    const f = {
      type: h('select', {}, ...o.types.map((k) => h('option', { value: k }, t(k)))),
      letters: h('input', { type: 'number', min: 1, step: 1, value: 10 }),
      heightCm: h('input', { type: 'number', min: 2, step: 'any', value: 30 }),
      widthCm: h('input', { type: 'number', min: 10, step: 'any', value: 100 }),
      lbHeightCm: h('input', { type: 'number', min: 10, step: 'any', value: 50 }),
      depthCm: h('input', { type: 'number', min: 0.5, step: 'any', value: 5 }),
      quantity: h('input', { type: 'number', min: 1, step: 1, value: 1 }),
      faceMaterial: h('select', {}, ...o.materials.map((m) => h('option', { value: m.key }, m.label))),
      sideMaterial: h('select', {}, ...o.materials.map((m) => h('option', { value: m.key }, m.label))),
      painted: h('input', { type: 'checkbox' }),
      installation: h('input', { type: 'checkbox' }),
    };
    if (o.materials.length > 1) f.sideMaterial.selectedIndex = Math.min(4, o.materials.length - 1);
    const rows = {
      letters: field(t('letters'), f.letters), heightCm: field(t('heightCm'), f.heightCm),
      widthCm: field(t('widthCm'), f.widthCm), lbHeightCm: field(t('lbHeightCm'), f.lbHeightCm),
    };
    const syncType = () => {
      const lb = f.type.value === 'lightbox';
      rows.letters.classList.toggle('hidden', lb); rows.heightCm.classList.toggle('hidden', lb);
      rows.widthCm.classList.toggle('hidden', !lb); rows.lbHeightCm.classList.toggle('hidden', !lb);
    };
    f.type.addEventListener('change', syncType); syncType();

    const input = () => {
      const lb = f.type.value === 'lightbox';
      return {
        type: f.type.value, quantity: num(f.quantity.value) || 1, depthCm: num(f.depthCm.value),
        faceMaterial: f.faceMaterial.value, sideMaterial: f.sideMaterial.value,
        painted: f.painted.checked, installation: f.installation.checked,
        ...(lb ? { widthCm: num(f.widthCm.value), lightboxHeightCm: num(f.lbHeightCm.value) }
          : { letters: num(f.letters.value), heightCm: num(f.heightCm.value) }),
      };
    };
    const result = h('div', { class: 'card hidden' });
    const line = (label, value, cls) => h('tr', { class: cls || '' }, h('td', {}, label), h('td', {}, value));
    const calc = withErr(async () => {
      if (!o.showEstimate) { result.classList.remove('hidden'); result.replaceChildren(h('p', {}, t('noEstimate'))); return; }
      const e = await api('POST', '/api/calculator/estimate', input());
      const rowsOut = [];
      if (e.breakdown) {
        for (const b of e.breakdown) rowsOut.push(line(t(b.key), money(b.cents, e.currency)));
        rowsOut.push(line(t('cost'), money(e.costCents, e.currency), 'total'), line(t('margin'), e.marginPercent + '%'));
      }
      rowsOut.push(line(t('excVat'), money(e.sellCents, e.currency), 'total'), line(t('vat'), money(e.vatCents, e.currency)),
        line(t('incVat'), money(e.totalInclVatCents, e.currency), 'total'));
      result.classList.remove('hidden');
      result.replaceChildren(h('table', {}, h('tbody', {}, ...rowsOut)), e.minimumApplied ? h('p', { class: 'muted' }, t('minApplied')) : '');
    });

    const title = h('input', { maxlength: 150, placeholder: t('quoteTitle') });
    const request = !isStaff() ? h('div', { class: 'card' }, h('p', { class: 'err', role: 'alert' }),
      field(t('quoteTitle'), title),
      h('button', { onclick: withErr(async () => {
        const q = await api('POST', '/api/quotes', { title: title.value || t(f.type.value), description: '', calc: input() });
        go('#/quotes/' + q.id);
      }) }, t('requestWithEstimate'))) : null;

    shell('calculator', h('div', { class: 'card' }, h('h2', {}, t('calculator')),
      h('form', { onsubmit: calc },
        field(t('signType'), f.type), rows.letters, rows.heightCm, rows.widthCm, rows.lbHeightCm,
        field(t('depthCm'), f.depthCm), field(t('quantity'), f.quantity),
        field(t('faceMaterial'), f.faceMaterial), field(t('sideMaterial'), f.sideMaterial),
        h('label', { class: 'check' }, f.painted, ' ', t('painted')),
        h('label', { class: 'check' }, f.installation, ' ', t('installation')),
        h('p', { class: 'err', role: 'alert' }), h('button', { type: 'submit' }, t('calculate')))),
    result, request);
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
