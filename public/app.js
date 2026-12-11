'use strict';
/* واجهة نقاء — جافاسكريبت خالص بدون أي مكتبات. */

const state = {
  user: null, csrf: null, settings: {}, today: '', statuses: [], methods: [],
  view: 'home', params: {}, services: [], customers: [], orderFilter: '',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function statusPill(status, label) {
  return `<span class="pill ${esc(status)}">${esc(label)}</span>`;
}

function toast(message, isError) {
  const el = $('#toast');
  el.textContent = message;
  el.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = 'toast hidden'; }, 3200);
}

async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  const headers = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = state.csrf || '';
  const res = await fetch(path, {
    method, headers, credentials: 'same-origin',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (res.status === 401) { showLogin(); throw new Error('سجّل الدخول من جديد'); }
  if (!res.ok) throw new Error(data.error || 'حصل خطأ غير متوقع');
  return data;
}

function modal(html) {
  $('#modalCard').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modalCard').innerHTML = ''; }

function setTitle(title, sub) {
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub || '';
  $('#topActions').innerHTML = '';
}

/* ---------------- الدخول ---------------- */
function showLogin() {
  state.user = null;
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  $('#password').value = '';
}

async function boot() {
  try {
    const me = await api('/api/me');
    state.user = me.user; state.csrf = me.csrf; state.today = me.today;
    state.settings = me.settings; state.statuses = me.statuses; state.methods = me.methods;
    enterApp();
  } catch {
    showLogin();
  }
}

function enterApp() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#userName').textContent = state.user.name;
  $('#userRole').textContent = state.user.role === 'admin' ? 'مدير' : 'موظف';
  $('#brandName').textContent = state.settings.name || 'نقاء';
  $$('#nav button[data-admin]').forEach((b) => { b.style.display = state.user.role === 'admin' ? '' : 'none'; });
  go('home');
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginError').textContent = '';
  const btn = $('#loginForm button');
  btn.disabled = true;
  try {
    const res = await api('/api/login', { method: 'POST', body: { username: $('#username').value, password: $('#password').value } });
    state.user = res.user; state.csrf = res.csrf;
    const me = await api('/api/me');
    state.today = me.today; state.settings = me.settings; state.statuses = me.statuses; state.methods = me.methods;
    enterApp();
  } catch (err) {
    $('#loginError').textContent = err.message;
  } finally { btn.disabled = false; }
});

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
  showLogin();
});

$('#menuBtn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

/* ---------------- التنقل ---------------- */
const TITLES = {
  home: ['الرئيسية', 'ملخص شغل اليوم'],
  'new-order': ['أوردر جديد', 'سجّل استلام القطع وحدد موعد التسليم'],
  orders: ['الأوردرات', 'كل الأوردرات وحالاتها'],
  order: ['تفاصيل الأوردر', ''],
  customers: ['العملاء', 'بيانات العملاء وأرصدتهم'],
  customer: ['حساب العميل', ''],
  reports: ['التقارير', 'إيراد ومستحقات حسب اليوم'],
  settings: ['الإعدادات', 'بيانات المغسلة والخدمات'],
};

async function go(view, params = {}) {
  state.view = view;
  state.params = params;
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view || (view === 'order' && b.dataset.view === 'orders') || (view === 'customer' && b.dataset.view === 'customers')));
  $('#sidebar').classList.remove('open');
  const [title, sub] = TITLES[view] || ['', ''];
  setTitle(title, sub);
  $('#view').innerHTML = '<div class="empty">جارٍ التحميل…</div>';
  try {
    if (view === 'home') await renderHome();
    else if (view === 'new-order') await renderNewOrder(params);
    else if (view === 'orders') await renderOrders();
    else if (view === 'order') await renderOrder(params.id);
    else if (view === 'customers') await renderCustomers();
    else if (view === 'customer') await renderCustomer(params.id);
    else if (view === 'reports') await renderReports();
    else if (view === 'settings') await renderSettings();
  } catch (err) {
    $('#view').innerHTML = `<div class="card"><div class="empty"><b>تعذّر التحميل</b>${esc(err.message)}</div></div>`;
  }
}

$('#nav').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (btn) go(btn.dataset.view);
});

/* ---------------- الرئيسية ---------------- */
async function renderHome() {
  const d = await api('/api/dashboard');
  const s = d.stats;
  const readyRows = d.ready.length ? d.ready.map((o) => `
    <tr class="click" data-action="open-order" data-id="${o.id}">
      <td><span class="code">${esc(o.code)}</span></td>
      <td>${esc(o.customer_name)}</td>
      <td class="num">${o.pieces}</td>
      <td class="col-hide-mobile">${o.overdue ? '<span class="pill overdue">متأخر</span>' : esc(o.due_at)}</td>
      <td><button class="btn success small" data-action="deliver" data-id="${o.id}">تم التسليم</button></td>
    </tr>`).join('') : '';

  const recentRows = d.recent.map((o) => `
    <tr class="click" data-action="open-order" data-id="${o.id}">
      <td><span class="code">${esc(o.code)}</span></td>
      <td>${esc(o.customer_name)}</td>
      <td>${statusPill(o.status, o.status_label)}</td>
      <td class="num">${money(o.total)}</td>
      <td class="muted small col-hide-mobile">${esc(o.received_at)}</td>
    </tr>`).join('');

  $('#view').innerHTML = `
    <div class="grid stats">
      <div class="stat accent"><div class="label">إيراد اليوم</div><div class="value">${money(s.revenue_today)} <span>ج.م</span></div></div>
      <div class="stat"><div class="label">أوردرات اليوم</div><div class="value">${s.orders_today}</div></div>
      <div class="stat"><div class="label">قطع اليوم</div><div class="value">${s.pieces_today}</div></div>
      <div class="stat"><div class="label">جاهز للتسليم</div><div class="value">${s.ready_count}</div></div>
      <div class="stat ${s.overdue_count ? 'bad' : ''}"><div class="label">أوردرات متأخرة</div><div class="value">${s.overdue_count}</div></div>
      <div class="stat warn"><div class="label">مستحق على العملاء</div><div class="value">${money(s.dues_total)} <span>ج.م</span></div></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-head"><h3>جاهز للتسليم</h3><button class="btn ghost small" data-action="go" data-view="orders">كل الأوردرات</button></div>
        ${readyRows ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>الأوردر</th><th>العميل</th><th class="num">قطع</th><th class="col-hide-mobile">موعد التسليم</th><th></th></tr></thead>
          <tbody>${readyRows}</tbody></table></div>` : '<div class="empty"><b>مفيش أوردرات جاهزة حاليًا</b>اللي يخلص غسيل هيظهر هنا</div>'}
      </div>
      <div class="card">
        <div class="card-head"><h3>آخر الأوردرات</h3></div>
        ${recentRows ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>الأوردر</th><th>العميل</th><th>الحالة</th><th class="num">الإجمالي</th><th>الاستلام</th></tr></thead>
          <tbody>${recentRows}</tbody></table></div>` : '<div class="empty"><b>لسه مفيش أوردرات</b>ابدأ بأوردر جديد</div>'}
      </div>
    </div>

    <div class="form-actions">
      <button class="btn primary" data-action="go" data-view="new-order">＋ أوردر جديد</button>
      <button class="btn ghost" data-action="go" data-view="reports">تقرير اليوم</button>
    </div>`;
}

/* ---------------- أوردر جديد ---------------- */
function addDaysStr(date, days) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function itemRow(services) {
  return `<tr class="item-row">
    <td><select class="item-service">
      <option value="">اختر الخدمة</option>
      ${services.map((s) => `<option value="${s.id}" data-price="${s.price}">${esc(s.name)}</option>`).join('')}
      <option value="custom">خدمة أخرى…</option>
    </select></td>
    <td><input class="item-qty" type="number" min="1" step="1" value="1" inputmode="numeric"></td>
    <td><input class="item-price" type="number" min="0" step="0.5" value="0" inputmode="decimal"></td>
    <td class="line item-line">0.00</td>
    <td><button type="button" class="item-remove" data-action="remove-item" title="حذف">×</button></td>
  </tr>`;
}

async function renderNewOrder(params) {
  const [services, customers] = await Promise.all([api('/api/services'), api('/api/customers')]);
  state.services = services;
  state.customers = customers;
  const due = addDaysStr(state.today, 2);

  $('#view').innerHTML = `
  <form id="newOrderForm" class="grid two" autocomplete="off">
    <div class="card">
      <div class="card-head"><h3>بيانات العميل والاستلام</h3></div>
      <label class="field"><span>العميل</span>
        <select id="orderCustomer">
          <option value="">— اختر عميل —</option>
          ${customers.map((c) => `<option value="${c.id}">${esc(c.name)}${c.phone ? ' — ' + esc(c.phone) : ''}</option>`).join('')}
          <option value="new">＋ عميل جديد</option>
        </select>
      </label>
      <div id="newCustomerFields" class="row two hidden">
        <label class="field"><span>اسم العميل الجديد</span><input id="newCustomerName" placeholder="مثال: أحمد عبد الرحمن"></label>
        <label class="field"><span>التليفون</span><input id="newCustomerPhone" inputmode="tel" placeholder="01001234567"></label>
      </div>
      <div class="row two">
        <label class="field"><span>تاريخ الاستلام</span><input id="orderReceived" type="date" value="${state.today}" max="${state.today}"></label>
        <label class="field"><span>موعد التسليم</span><input id="orderDue" type="date" value="${due}" min="${state.today}"></label>
      </div>
      <label class="field"><span>ملاحظة على الأوردر</span><textarea id="orderNote" placeholder="مثال: بدلة سوداء — عناية خاصة"></textarea></label>

      <div class="card-head" style="margin-top:6px"><h3>الأصناف</h3><button type="button" class="btn ghost small" data-action="add-item">＋ إضافة صنف</button></div>
      <table class="items">
        <thead><tr><th>الخدمة</th><th style="width:76px">العدد</th><th style="width:96px">سعر القطعة</th><th style="width:80px">الإجمالي</th><th></th></tr></thead>
        <tbody id="itemsBody">${itemRow(services)}</tbody>
      </table>
      <p class="muted small">اختار الخدمة والسعر يتحدد تلقائيًا، وتقدر تعدّله لو السعر مختلف.</p>
    </div>

    <div>
      <div class="card" style="margin-bottom:16px">
        <div class="card-head"><h3>الحساب</h3></div>
        <label class="field"><span>خصم (ج.م)</span><input id="orderDiscount" type="number" min="0" step="0.5" value="0" inputmode="decimal"></label>
        <label class="field"><span>دفعة مقدمة (اختياري)</span><input id="orderPaid" type="number" min="0" step="0.5" value="0" inputmode="decimal"></label>
        <div class="summary-box">
          <div><span>عدد القطع</span><b id="sumPieces">0</b></div>
          <div><span>الإجمالي قبل الخصم</span><b id="sumSubtotal">0.00 ج.م</b></div>
          <div><span>الخصم</span><b id="sumDiscount">0.00 ج.م</b></div>
          <div class="grand"><span>الإجمالي</span><b id="sumTotal">0.00 ج.م</b></div>
        </div>
        <div class="form-actions">
          <button class="btn primary" type="submit">حفظ الأوردر</button>
          <button class="btn ghost" type="button" data-action="go" data-view="orders">إلغاء</button>
        </div>
      </div>
      <div class="card">
        <h3>نصيحة سريعة</h3>
        <p class="muted small">بعد الحفظ هتقدر تطبع الإيصال وتسجّل الدفعات، وتغيّر حالة الأوردر من الاستلام لحد التسليم.</p>
      </div>
    </div>
  </form>`;

  $('#orderCustomer').addEventListener('change', (e) => {
    $('#newCustomerFields').classList.toggle('hidden', e.target.value !== 'new');
  });
  $('#itemsBody').addEventListener('change', (e) => {
    if (e.target.classList.contains('item-service')) {
      const opt = e.target.selectedOptions[0];
      const row = e.target.closest('tr');
      if (opt && opt.dataset.price) $('.item-price', row).value = opt.dataset.price;
      recalcOrder();
    }
  });
  $('#newOrderForm').addEventListener('input', recalcOrder);
  $('#newOrderForm').addEventListener('submit', submitNewOrder);
  recalcOrder();
}

function recalcOrder() {
  let pieces = 0, subtotal = 0;
  $$('#itemsBody .item-row').forEach((row) => {
    const qty = Number($('.item-qty', row).value) || 0;
    const price = Number($('.item-price', row).value) || 0;
    const line = Math.round(qty * price * 100) / 100;
    $('.item-line', row).textContent = money(line);
    pieces += qty;
    subtotal += line;
  });
  const discount = Math.min(Number($('#orderDiscount').value) || 0, subtotal);
  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
  $('#sumPieces').textContent = pieces;
  $('#sumSubtotal').textContent = money(subtotal) + ' ج.م';
  $('#sumDiscount').textContent = money(discount) + ' ج.م';
  $('#sumTotal').textContent = money(total) + ' ج.م';
}

async function submitNewOrder(e) {
  e.preventDefault();
  const btn = $('#newOrderForm button[type=submit]');
  btn.disabled = true;
  try {
    const customerValue = $('#orderCustomer').value;
    const items = $$('#itemsBody .item-row').map((row) => {
      const sel = $('.item-service', row);
      const custom = sel.value === 'custom';
      return {
        service_id: custom || !sel.value ? null : Number(sel.value),
        service_name: custom ? 'خدمة أخرى' : (sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : ''),
        qty: Number($('.item-qty', row).value),
        unit_price: Number($('.item-price', row).value),
      };
    }).filter((it) => it.qty > 0 && it.service_name);
    const body = {
      items,
      discount: Number($('#orderDiscount').value) || 0,
      paid_now: Number($('#orderPaid').value) || 0,
      received_at: $('#orderReceived').value,
      due_at: $('#orderDue').value,
      note: $('#orderNote').value,
    };
    if (customerValue === 'new') {
      body.customer = { name: $('#newCustomerName').value, phone: $('#newCustomerPhone').value };
    } else {
      body.customer_id = Number(customerValue);
    }
    const order = await api('/api/orders', { method: 'POST', body });
    toast('تم حفظ الأوردر ' + order.code);
    go('order', { id: order.id });
  } catch (err) {
    toast(err.message, true);
  } finally { btn.disabled = false; }
}

/* ---------------- قائمة الأوردرات ---------------- */
async function renderOrders() {
  const filter = state.orderFilter;
  const query = filter && filter !== 'overdue' ? `?status=${filter}` : '';
  let orders = await api('/api/orders' + query);
  if (filter === 'overdue') orders = orders.filter((o) => o.overdue);
  $('#topActions').innerHTML = `<button class="btn primary" data-action="go" data-view="new-order">＋ أوردر جديد</button>`;
  const chips = [{ key: '', label: 'الكل' }].concat(state.statuses.map((s) => ({ key: s.key, label: s.label })))
    .concat([{ key: 'overdue', label: 'متأخرة' }]);
  const rows = orders.map((o) => `
    <tr class="click" data-action="open-order" data-id="${o.id}">
      <td><span class="code">${esc(o.code)}</span></td>
      <td>${esc(o.customer_name)}<div class="muted small">${esc(o.customer_phone || '')}</div></td>
      <td>${statusPill(o.status, o.status_label)}${o.overdue ? ' <span class="pill overdue">متأخر</span>' : ''}</td>
      <td class="num">${o.pieces}</td>
      <td class="num">${money(o.total)}</td>
      <td class="muted small">${esc(o.received_at)}</td>
    </tr>`).join('');
  $('#view').innerHTML = `
    <div class="chips">
      ${chips.map((c) => `<button class="chip ${filter === c.key ? 'active' : ''}" data-action="filter" data-status="${c.key}">${esc(c.label)}</button>`).join('')}
    </div>
    <div class="card">
      ${rows ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>الأوردر</th><th>العميل</th><th>الحالة</th><th class="num">قطع</th><th class="num">الإجمالي</th><th>الاستلام</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<div class="empty"><b>مفيش أوردرات في القسم ده</b>جرّب فلتر تاني أو أضف أوردر جديد</div>'}
    </div>`;
}

/* ---------------- تفاصيل الأوردر ---------------- */
const FLOW = ['received', 'washing', 'ready', 'delivered'];
const NEXT_LABEL = { received: 'ابدأ الغسيل', washing: 'جاهز للتسليم', ready: 'تم التسليم' };

async function renderOrder(id) {
  const o = await api('/api/orders/' + id);
  const idx = FLOW.indexOf(o.status);
  const steps = FLOW.map((s, i) => {
    const label = (state.statuses.find((x) => x.key === s) || {}).label || s;
    const cls = o.status === s ? 'current' : (idx > i ? 'done' : '');
    return `<div class="step ${cls}">${esc(label)}</div>`;
  }).join('');
  const items = o.items.map((it) => `
    <tr><td>${esc(it.service_name)}</td><td class="num">${it.qty}</td>
    <td class="num">${money(it.unit_price)}</td><td class="num">${money(it.line_total)}</td></tr>`).join('');
  const paidOnOrder = o.payments.reduce((s, p) => s + p.amount, 0);
  const next = NEXT_LABEL[o.status];
  const actions = [];
  if (next) actions.push(`<button class="btn primary" data-action="status" data-id="${o.id}" data-status="${FLOW[idx + 1]}">${next}</button>`);
  actions.push(`<button class="btn ghost" data-action="print" data-id="${o.id}">طباعة الإيصال</button>`);
  actions.push(`<button class="btn ghost" data-action="pay" data-customer="${o.customer_id}" data-order="${o.id}" data-amount="${Math.max(0, o.customer_balance)}">تسجيل دفعة</button>`);
  if (state.user.role === 'admin' && o.status !== 'cancelled') {
    actions.push(`<button class="btn danger" data-action="cancel-order" data-id="${o.id}">إلغاء الأوردر</button>`);
  }
  const events = o.events.map((ev) => `
    <div class="kv" style="grid-template-columns:1fr"><div><span>${esc(ev.to_status === 'received' ? 'إنشاء' : (state.statuses.find((s) => s.key === ev.to_status) || {}).label || ev.to_status)}</span><span class="muted small">${esc(ev.at)}${ev.user_name ? ' — ' + esc(ev.user_name) : ''}</span></div></div>`).join('');
  const payments = o.payments.length ? o.payments.map((p) => `
    <tr><td class="num">${money(p.amount)} ج.م</td><td>${esc(p.method_label || p.method)}</td><td class="muted small">${esc(p.at)}</td></tr>`).join('') : '';

  $('#view').innerHTML = `
    <button class="back-link" data-action="go" data-view="orders">→ رجوع لكل الأوردرات</button>
    <div class="grid two">
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="detail-head">
            <div><span class="code">${esc(o.code)}</span> ${statusPill(o.status, o.status_label)} ${o.overdue ? '<span class="pill overdue">متأخر</span>' : ''}</div>
            <div class="muted small">استلام ${esc(o.received_at)} · تسليم ${esc(o.due_at)}</div>
          </div>
          <div class="steps">${steps}</div>
          <div class="form-actions">${actions.join('')}</div>
        </div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>الأصناف</h3></div>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>الخدمة</th><th class="num">العدد</th><th class="num">سعر القطعة</th><th class="num">الإجمالي</th></tr></thead>
            <tbody>${items}</tbody></table></div>
          <div class="totals">
            <div><span>عدد القطع</span><b>${o.pieces}</b></div>
            <div><span>الإجمالي قبل الخصم</span><b>${money(o.total + o.discount)} ج.م</b></div>
            ${o.discount ? `<div><span>الخصم</span><b>- ${money(o.discount)} ج.م</b></div>` : ''}
            <div class="grand"><span>الإجمالي</span><b>${money(o.total)} ج.م</b></div>
            ${paidOnOrder ? `<div><span>مدفوع على الأوردر</span><b>${money(paidOnOrder)} ج.م</b></div>` : ''}
          </div>
          ${o.note ? `<p class="muted small" style="margin-top:10px">ملاحظة: ${esc(o.note)}</p>` : ''}
        </div>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>العميل</h3><button class="btn ghost small" data-action="open-customer" data-id="${o.customer_id}">الحساب</button></div>
          <div class="kv" style="grid-template-columns:1fr">
            <div><span>الاسم</span><b>${esc(o.customer_name)}</b></div>
            <div><span>التليفون</span><b dir="ltr">${esc(o.customer_phone || '—')}</b></div>
            <div><span>المستحق على الحساب</span><b class="${o.customer_balance > 0 ? '' : 'muted'}">${money(o.customer_balance)} ج.م</b></div>
          </div>
        </div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>سجل الحالة</h3></div>
          ${events || '<p class="muted small">—</p>'}
        </div>
        <div class="card">
          <div class="card-head"><h3>دفعات على الأوردر</h3></div>
          ${payments ? `<div class="table-wrap"><table class="data"><tbody>${payments}</tbody></table></div>` : '<p class="muted small">مفيش دفعات مسجلة على الأوردر ده.</p>'}
        </div>
      </div>
    </div>`;
}

/* ---------------- العملاء ---------------- */
async function renderCustomers() {
  const list = await api('/api/customers');
  $('#topActions').innerHTML = `<button class="btn primary" data-action="new-customer">＋ عميل جديد</button>`;
  const rows = list.map((c) => `
    <tr class="click" data-action="open-customer" data-id="${c.id}">
      <td><b>${esc(c.name)}</b><div class="muted small">${esc(c.notes || '')}</div></td>
      <td dir="ltr">${esc(c.phone || '—')}</td>
      <td class="num">${c.open_orders}</td>
      <td class="num">${c.orders_count}</td>
      <td class="num"><b class="${c.balance > 0 ? '' : 'muted'}">${money(c.balance)}</b></td>
    </tr>`).join('');
  $('#view').innerHTML = `
    <div class="card">
      <div class="search"><input id="customerSearch" placeholder="ابحث بالاسم أو التليفون…"></div>
      <div class="table-wrap"><table class="data" id="customersTable">
        <thead><tr><th>العميل</th><th>التليفون</th><th class="num">أوردرات شغالة</th><th class="num">إجمالي الأوردرات</th><th class="num">المستحق</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5"><div class="empty"><b>مفيش عملاء لسه</b>أضف أول عميل</div></td></tr>'}</tbody>
      </table></div>
    </div>`;
  $('#customerSearch').addEventListener('input', (e) => {
    const term = e.target.value.trim().toLowerCase();
    $$('#customersTable tbody tr').forEach((tr) => {
      tr.style.display = !term || tr.textContent.toLowerCase().includes(term) ? '' : 'none';
    });
  });
}

async function renderCustomer(id) {
  const month = state.params.month || state.today.slice(0, 7);
  const [data, st] = await Promise.all([api('/api/customers/' + id), api(`/api/customers/${id}/statement?month=${month}`)]);
  const c = data.customer;
  const orders = data.orders.map((o) => `
    <tr class="click" data-action="open-order" data-id="${o.id}">
      <td><span class="code">${esc(o.code)}</span></td>
      <td class="muted small">${esc(o.received_at)}</td>
      <td>${statusPill(o.status, o.status_label)}</td>
      <td class="num">${o.pieces}</td>
      <td class="num">${money(o.total)}</td>
    </tr>`).join('');
  const stOrders = st.orders.map((o) => `<tr><td><span class="code">${esc(o.code)}</span></td><td class="muted small">${esc(o.received_at)}</td><td class="num">${o.pieces}</td><td class="num">${money(o.total)}</td></tr>`).join('');
  const stPayments = st.payments.map((p) => `<tr><td class="muted small">${esc(p.at.slice(0, 10))}</td><td>${esc(p.method_label)}</td><td class="num">${money(p.amount)}</td></tr>`).join('');
  $('#topActions').innerHTML = `
    <button class="btn primary" data-action="pay" data-customer="${c.id}" data-amount="${Math.max(0, c.balance)}">＋ تسجيل دفعة</button>
    <button class="btn ghost" data-action="edit-customer" data-id="${c.id}">تعديل البيانات</button>`;
  $('#view').innerHTML = `
    <div class="grid two">
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="detail-head"><div><h3>${esc(c.name)}</h3><p class="muted small" dir="ltr">${esc(c.phone || '—')}</p></div>
            <div style="text-align:left"><div class="muted small">المستحق على الحساب</div><div style="font-size:24px;font-weight:800">${money(c.balance)} <span class="muted small">ج.م</span></div></div>
          </div>
          ${c.notes ? `<p class="muted small">${esc(c.notes)}</p>` : ''}
        </div>
        <div class="card">
          <div class="card-head"><h3>أوردرات العميل</h3></div>
          ${orders ? `<div class="table-wrap"><table class="data"><thead><tr><th>الأوردر</th><th>الاستلام</th><th>الحالة</th><th class="num">قطع</th><th class="num">الإجمالي</th></tr></thead><tbody>${orders}</tbody></table></div>` : '<div class="empty"><b>مفيش أوردرات</b></div>'}
        </div>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>كشف حساب شهري</h3><input type="month" id="statementMonth" value="${month}" style="width:150px"></div>
          <div class="summary-box">
            <div><span>رصيد بداية الشهر</span><b>${money(st.opening)} ج.م</b></div>
            <div><span>أوردرات الشهر (${st.orders.length})</span><b>${money(st.orders_total)} ج.م</b></div>
            <div><span>دفعات الشهر (${st.payments.length})</span><b>${money(st.paid_total)} ج.م</b></div>
            <div class="grand"><span>المستحق آخر الشهر</span><b>${money(st.closing)} ج.م</b></div>
          </div>
          ${stOrders ? `<div class="table-wrap" style="margin-top:12px"><table class="data"><thead><tr><th>أوردر</th><th>التاريخ</th><th class="num">قطع</th><th class="num">قيمة</th></tr></thead><tbody>${stOrders}</tbody></table></div>` : '<p class="muted small" style="margin-top:10px">مفيش أوردرات في الشهر ده.</p>'}
          ${stPayments ? `<div class="table-wrap" style="margin-top:12px"><table class="data"><thead><tr><th>دفعة</th><th>الطريقة</th><th class="num">المبلغ</th></tr></thead><tbody>${stPayments}</tbody></table></div>` : ''}
          <div class="form-actions"><button class="btn ghost small" data-action="print-statement" data-id="${c.id}" data-month="${month}">طباعة الكشف</button></div>
        </div>
      </div>
    </div>`;
  $('#statementMonth').addEventListener('change', (e) => {
    state.params.month = e.target.value;
    renderCustomer(id);
  });
}

/* ---------------- التقارير ---------------- */
async function renderReports() {
  const date = state.params.date || state.today;
  const month = state.params.month || state.today.slice(0, 7);
  const [r, m] = await Promise.all([api('/api/reports/daily?date=' + date), api('/api/reports/monthly?month=' + month)]);
  const services = r.by_service.map((s) => `<tr><td>${esc(s.name)}</td><td class="num">${s.qty}</td><td class="num">${money(s.total)}</td></tr>`).join('');
  const payments = r.payments.map((p) => `<tr><td>${esc(p.customer_name)}</td><td>${esc(p.method_label)}</td><td class="num">${money(p.amount)}</td><td class="muted small">${esc(p.at.slice(11, 16))}</td></tr>`).join('');
  const days = m.days.slice(-14).map((d) => `<tr><td class="muted small">${esc(d.date)}</td><td class="num">${d.n}</td><td class="num">${d.p}</td><td class="num">${money(d.t)}</td></tr>`).join('');
  $('#topActions').innerHTML = '';
  $('#view').innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h3>تقرير يوم</h3><input type="date" id="reportDate" value="${date}" max="${state.today}" style="width:170px"></div>
      <div class="grid stats" style="margin-bottom:8px">
        <div class="stat accent"><div class="label">الإيراد المحصّل</div><div class="value">${money(r.revenue)} <span>ج.م</span></div></div>
        <div class="stat"><div class="label">أوردرات اليوم</div><div class="value">${r.orders_count}</div></div>
        <div class="stat"><div class="label">عدد القطع</div><div class="value">${r.pieces}</div></div>
        <div class="stat"><div class="label">قيمة الأوردرات</div><div class="value">${money(r.orders_total)} <span>ج.م</span></div></div>
        <div class="stat"><div class="label">تم تسليمها</div><div class="value">${r.delivered_count}</div></div>
        <div class="stat warn"><div class="label">مستحق على العملاء</div><div class="value">${money(r.dues_total)} <span>ج.م</span></div></div>
      </div>
    </div>
    <div class="grid two">
      <div class="card">
        <div class="card-head"><h3>تفصيل الخدمات — ${esc(date)}</h3></div>
        ${services ? `<div class="table-wrap"><table class="data"><thead><tr><th>الخدمة</th><th class="num">قطع</th><th class="num">القيمة</th></tr></thead><tbody>${services}</tbody></table></div>` : '<div class="empty"><b>مفيش أوردرات في اليوم ده</b></div>'}
        <div class="card-head" style="margin-top:18px"><h3>الدفعات المحصّلة</h3></div>
        ${payments ? `<div class="table-wrap"><table class="data"><thead><tr><th>العميل</th><th>الطريقة</th><th class="num">المبلغ</th><th>الساعة</th></tr></thead><tbody>${payments}</tbody></table></div>` : '<p class="muted small">مفيش دفعات في اليوم ده.</p>'}
      </div>
      <div class="card">
        <div class="card-head"><h3>ملخص شهر</h3><input type="month" id="reportMonth" value="${month}" style="width:150px"></div>
        <div class="summary-box">
          <div><span>أوردرات الشهر</span><b>${m.orders_count}</b></div>
          <div><span>عدد القطع</span><b>${m.pieces}</b></div>
          <div><span>قيمة الأوردرات</span><b>${money(m.orders_total)} ج.م</b></div>
          <div class="grand"><span>المحصّل</span><b>${money(m.revenue)} ج.م</b></div>
        </div>
        ${days ? `<div class="table-wrap" style="margin-top:12px"><table class="data"><thead><tr><th>اليوم</th><th class="num">أوردرات</th><th class="num">قطع</th><th class="num">قيمة</th></tr></thead><tbody>${days}</tbody></table></div>` : ''}
      </div>
    </div>`;
  $('#reportDate').addEventListener('change', (e) => { state.params.date = e.target.value; renderReports(); });
  $('#reportMonth').addEventListener('change', (e) => { state.params.month = e.target.value; renderReports(); });
}

/* ---------------- الإعدادات ---------------- */
async function renderSettings() {
  if (state.user.role !== 'admin') { go('home'); return; }
  const [s, services] = await Promise.all([api('/api/settings'), api('/api/services')]);
  const rows = services.map((sv) => `
    <tr><td>${esc(sv.name)}</td><td class="num">${money(sv.price)}</td><td>${esc(sv.unit)}</td>
    <td><button class="btn ghost small" data-action="edit-service" data-id="${sv.id}">تعديل</button></td></tr>`).join('');
  $('#view').innerHTML = `
    <div class="grid two">
      <div class="card">
        <div class="card-head"><h3>بيانات المغسلة</h3></div>
        <form id="settingsForm">
          <label class="field"><span>اسم المغسلة</span><input name="name" value="${esc(s.name)}"></label>
          <div class="row two">
            <label class="field"><span>التليفون</span><input name="phone" value="${esc(s.phone)}"></label>
            <label class="field"><span>العنوان</span><input name="address" value="${esc(s.address)}"></label>
          </div>
          <label class="field"><span>ملاحظة أسفل الإيصال</span><input name="receipt_note" value="${esc(s.receipt_note)}"></label>
          <div class="form-actions"><button class="btn primary" type="submit">حفظ البيانات</button></div>
        </form>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>الخدمات والأسعار</h3><button class="btn ghost small" data-action="add-service">＋ خدمة</button></div>
          <div class="table-wrap"><table class="data"><thead><tr><th>الخدمة</th><th class="num">السعر</th><th>الوحدة</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>تغيير كلمة المرور</h3></div>
          <form id="passwordForm">
            <label class="field"><span>كلمة المرور الحالية</span><input name="current_password" type="password" autocomplete="current-password"></label>
            <label class="field"><span>كلمة المرور الجديدة</span><input name="new_password" type="password" autocomplete="new-password" minlength="8"></label>
            <div class="form-actions"><button class="btn ghost" type="submit">تغيير</button></div>
          </form>
        </div>
      </div>
    </div>`;
  $('#settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const updated = await api('/api/settings', { method: 'PUT', body: { name: f.get('name'), phone: f.get('phone'), address: f.get('address'), receipt_note: f.get('receipt_note') } });
      state.settings = updated;
      $('#brandName').textContent = updated.name;
      toast('تم حفظ بيانات المغسلة');
    } catch (err) { toast(err.message, true); }
  });
  $('#passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/password', { method: 'POST', body: { current_password: f.get('current_password'), new_password: f.get('new_password') } });
      e.target.reset();
      toast('تم تغيير كلمة المرور');
    } catch (err) { toast(err.message, true); }
  });
}

/* ---------------- نوافذ ---------------- */
function customerModal(customer) {
  const c = customer || { name: '', phone: '', notes: '' };
  modal(`
    <h3>${customer ? 'تعديل بيانات العميل' : 'عميل جديد'}</h3>
    <p class="muted">الاسم والتليفون هيفضلوا مع كل أوردراته وحسابه.</p>
    <form id="customerForm">
      <label class="field"><span>الاسم</span><input name="name" value="${esc(c.name)}" required></label>
      <label class="field"><span>التليفون</span><input name="phone" value="${esc(c.phone)}" inputmode="tel"></label>
      <label class="field"><span>ملاحظات</span><textarea name="notes">${esc(c.notes)}</textarea></label>
      <div class="modal-actions">
        <button class="btn primary" type="submit">حفظ</button>
        <button class="btn ghost" type="button" data-action="close-modal">إلغاء</button>
      </div>
    </form>`);
  $('#customerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { name: f.get('name'), phone: f.get('phone'), notes: f.get('notes') };
    try {
      if (customer) await api('/api/customers/' + customer.id, { method: 'PUT', body });
      else await api('/api/customers', { method: 'POST', body });
      closeModal();
      toast('تم الحفظ');
      if (state.view === 'customer') renderCustomer(customer ? customer.id : 0); else go('customers');
    } catch (err) { toast(err.message, true); }
  });
}

function paymentModal(customerId, orderId, amount) {
  modal(`
    <h3>تسجيل دفعة</h3>
    <p class="muted">الدفعة تخصم من رصيد العميل في كشف الحساب.</p>
    <form id="paymentForm">
      <label class="field"><span>المبلغ (ج.م)</span><input name="amount" type="number" min="0.5" step="0.5" value="${amount ? Number(amount).toFixed(2) : ''}" required inputmode="decimal"></label>
      <label class="field"><span>طريقة الدفع</span><select name="method">${state.methods.map((m) => `<option value="${m.key}">${esc(m.label)}</option>`).join('')}</select></label>
      <label class="field"><span>ملاحظة</span><input name="note" placeholder="مثال: دفعة على الحساب"></label>
      <div class="modal-actions">
        <button class="btn primary" type="submit">تسجيل</button>
        <button class="btn ghost" type="button" data-action="close-modal">إلغاء</button>
      </div>
    </form>`);
  $('#paymentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('/api/payments', { method: 'POST', body: {
        customer_id: customerId, order_id: orderId || null,
        amount: Number(f.get('amount')), method: f.get('method'), note: f.get('note'),
      } });
      closeModal();
      toast('تم تسجيل الدفعة');
      if (state.view === 'customer') renderCustomer(customerId);
      else if (state.view === 'order' && orderId) renderOrder(orderId);
      else go(state.view);
    } catch (err) { toast(err.message, true); }
  });
}

function serviceModal(service) {
  const s = service || { name: '', price: 0, unit: 'قطعة' };
  modal(`
    <h3>${service ? 'تعديل خدمة' : 'خدمة جديدة'}</h3>
    <p class="muted">السعر الافتراضي للقطعة، وتقدر تغيّره في كل أوردر.</p>
    <form id="serviceForm">
      <label class="field"><span>اسم الخدمة</span><input name="name" value="${esc(s.name)}" required></label>
      <div class="row two">
        <label class="field"><span>السعر</span><input name="price" type="number" min="0" step="0.5" value="${Number(s.price)}" required></label>
        <label class="field"><span>الوحدة</span><input name="unit" value="${esc(s.unit)}"></label>
      </div>
      <div class="modal-actions">
        <button class="btn primary" type="submit">حفظ</button>
        <button class="btn ghost" type="button" data-action="close-modal">إلغاء</button>
      </div>
    </form>`);
  $('#serviceForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { name: f.get('name'), price: Number(f.get('price')), unit: f.get('unit') };
    try {
      if (service) await api('/api/services/' + service.id, { method: 'PUT', body });
      else await api('/api/services', { method: 'POST', body });
      closeModal();
      toast('تم الحفظ');
      renderSettings();
    } catch (err) { toast(err.message, true); }
  });
}

/* ---------------- الأحداث ---------------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const id = Number(el.dataset.id || 0);
  try {
    if (action === 'go') go(el.dataset.view);
    else if (action === 'open-order') go('order', { id });
    else if (action === 'open-customer') go('customer', { id });
    else if (action === 'filter') { state.orderFilter = el.dataset.status; renderOrders(); }
    else if (action === 'add-item') { $('#itemsBody').insertAdjacentHTML('beforeend', itemRow(state.services)); recalcOrder(); }
    else if (action === 'remove-item') {
      const rows = $$('#itemsBody .item-row');
      if (rows.length === 1) { toast('لازم صنف واحد على الأقل', true); return; }
      el.closest('tr').remove(); recalcOrder();
    }
    else if (action === 'status') {
      const order = await api('/api/orders/' + id + '/status', { method: 'POST', body: { status: el.dataset.status } });
      toast('الحالة اتغيرت إلى ' + order.status_label);
      renderOrder(id);
    }
    else if (action === 'deliver') {
      e.stopPropagation();
      await api('/api/orders/' + id + '/status', { method: 'POST', body: { status: 'delivered' } });
      toast('تم تسليم الأوردر');
      renderHome();
    }
    else if (action === 'cancel-order') {
      if (!confirm('إلغاء الأوردر؟ مش هيتم احتسابه في الحساب.')) return;
      await api('/api/orders/' + id + '/status', { method: 'POST', body: { status: 'cancelled' } });
      toast('تم إلغاء الأوردر');
      renderOrder(id);
    }
    else if (action === 'print') window.open('/receipt/' + id, '_blank');
    else if (action === 'print-statement') window.open(`/statement/${id}?month=${el.dataset.month}`, '_blank');
    else if (action === 'pay') paymentModal(Number(el.dataset.customer), Number(el.dataset.order || 0), Number(el.dataset.amount || 0));
    else if (action === 'new-customer') customerModal(null);
    else if (action === 'edit-customer') {
      const data = await api('/api/customers/' + id);
      customerModal(data.customer);
    }
    else if (action === 'add-service') serviceModal(null);
    else if (action === 'edit-service') {
      const services = await api('/api/services');
      serviceModal(services.find((s) => s.id === id));
    }
    else if (action === 'close-modal') closeModal();
  } catch (err) { toast(err.message, true); }
});

$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

boot();
