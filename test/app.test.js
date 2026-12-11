'use strict';
/* اختبارات الأجزاء المهمة: الحساب، الحالات، الإيصال، الكشف، التقرير، الأمان. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../db');
const { createApp } = require('../app');
const { hashPassword, cairoNow } = require('../lib');

const FIXED = new Date('2026-12-11T12:00:00Z'); // 2026-12-11 14:00 بتوقيت القاهرة
const TODAY = cairoNow(FIXED).date;

let ctx;

async function startServer() {
  const db = openDb(':memory:');
  const stamp = cairoNow(FIXED).stamp;
  db.prepare("INSERT INTO users (username, name, role, pass_hash, created_at) VALUES ('admin', 'مدير', 'admin', ?, ?)")
    .run(hashPassword('demo1234'), stamp);
  db.prepare("INSERT INTO users (username, name, role, pass_hash, created_at) VALUES ('staff', 'موظف', 'staff', ?, ?)")
    .run(hashPassword('demo1234'), stamp);
  db.prepare("INSERT INTO settings (key, value) VALUES ('laundry_name', 'مغسلة نقاء')").run();
  db.prepare("INSERT INTO services (name, price, unit, sort) VALUES ('غسيل وكوي', 15, 'قطعة', 1)").run();
  db.prepare("INSERT INTO services (name, price, unit, sort) VALUES ('بطانية', 60, 'قطعة', 2)").run();

  const server = createApp({ db, now: () => FIXED });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, server, base };
}

async function login(base, username = 'admin') {
  const res = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'demo1234' }),
  });
  assert.strictEqual(res.status, 200, 'login should succeed');
  const data = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { cookie, csrf: data.csrf, user: data.user };
}

async function call(base, session, method, path, body) {
  const headers = { Cookie: session.cookie };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = session.csrf;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) data = await res.json();
  else data = await res.text();
  return { status: res.status, data };
}

before(async () => { ctx = await startServer(); });
after(() => { ctx.server.close(); });

test('تسجيل الدخول: بيانات غلط مرفوضة، والجلسة تحمي المسارات', async () => {
  const bad = await fetch(ctx.base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'wrong' }),
  });
  assert.strictEqual(bad.status, 401);
  const unauth = await fetch(ctx.base + '/api/orders');
  assert.strictEqual(unauth.status, 401);
});

test('كل طلب كتابة لازم توكن CSRF', async () => {
  const session = await login(ctx.base);
  const res = await fetch(ctx.base + '/api/customers', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: session.cookie },
    body: JSON.stringify({ name: 'بدون توكن' }),
  });
  assert.strictEqual(res.status, 403);
});

test('إنشاء عميل وأوردر: حساب الإجمالي والقطع والخصم', async () => {
  const session = await login(ctx.base);
  const customer = await call(ctx.base, session, 'POST', '/api/customers', { name: 'أحمد عبد الرحمن', phone: '01001234567' });
  assert.strictEqual(customer.status, 200);
  const order = await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: customer.data.id,
    items: [
      { service_id: 1, qty: 6, unit_price: 15 },
      { service_id: 2, qty: 1, unit_price: 60 },
    ],
    discount: 10,
    due_at: '2026-12-13',
    note: 'بدلة سوداء',
  });
  assert.strictEqual(order.status, 200);
  assert.strictEqual(order.data.total, 140); // 90 + 60 - 10
  assert.strictEqual(order.data.pieces, 7);
  assert.match(order.data.code, /^L-\d{4}$/);
  assert.strictEqual(order.data.customer_balance, 140);
  assert.strictEqual(order.data.status, 'received');
});

test('الحساب: الدفعات بتخصم من الرصيد والكشف بيفصل الشهور', async () => {
  const session = await login(ctx.base);
  const customer = await call(ctx.base, session, 'POST', '/api/customers', { name: 'منى سعيد' });
  const id = customer.data.id;
  await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: id, items: [{ service_id: 1, qty: 2, unit_price: 15 }], due_at: '2026-12-15',
  });
  let data = await call(ctx.base, session, 'GET', `/api/customers/${id}`);
  assert.strictEqual(data.data.customer.balance, 30);

  const pay = await call(ctx.base, session, 'POST', '/api/payments', { customer_id: id, amount: 10, method: 'cash' });
  assert.strictEqual(pay.status, 200);
  assert.strictEqual(pay.data.balance, 20);

  const st = await call(ctx.base, session, 'GET', `/api/customers/${id}/statement?month=2026-12`);
  assert.strictEqual(st.data.opening, 0);
  assert.strictEqual(st.data.orders_total, 30);
  assert.strictEqual(st.data.paid_total, 10);
  assert.strictEqual(st.data.closing, 20);

  const jan = await call(ctx.base, session, 'GET', `/api/customers/${id}/statement?month=2027-01`);
  assert.strictEqual(jan.data.opening, 20, 'رصيد بداية الشهر الجديد = المستحق');
  assert.strictEqual(jan.data.closing, 20);
});

test('رفض الدفعة الصفرية أو السالبة', async () => {
  const session = await login(ctx.base);
  const c = await call(ctx.base, session, 'POST', '/api/customers', { name: 'عميل دفعات' });
  for (const amount of [0, -5]) {
    const res = await call(ctx.base, session, 'POST', '/api/payments', { customer_id: c.data.id, amount });
    assert.strictEqual(res.status, 400);
  }
});

test('حالات الأوردر: التقدم خطوة بخطوة، والقفز مرفوض، والرجوع للمدير فقط', async () => {
  const admin = await login(ctx.base);
  const staff = await login(ctx.base, 'staff');
  const c = await call(ctx.base, admin, 'POST', '/api/customers', { name: 'عميل حالات' });
  const o = await call(ctx.base, admin, 'POST', '/api/orders', {
    customer_id: c.data.id, items: [{ service_id: 1, qty: 1, unit_price: 15 }], due_at: '2026-12-12',
  });
  const id = o.data.id;

  const jump = await call(ctx.base, admin, 'POST', `/api/orders/${id}/status`, { status: 'delivered' });
  assert.strictEqual(jump.status, 400, 'القفز من مستلم للتسليم مرفوض');

  let res = await call(ctx.base, staff, 'POST', `/api/orders/${id}/status`, { status: 'washing' });
  assert.strictEqual(res.data.status, 'washing');
  res = await call(ctx.base, staff, 'POST', `/api/orders/${id}/status`, { status: 'ready' });
  assert.strictEqual(res.data.status, 'ready');

  const backByStaff = await call(ctx.base, staff, 'POST', `/api/orders/${id}/status`, { status: 'washing' });
  assert.strictEqual(backByStaff.status, 400, 'الموظف لا يرجّع الحالة');

  res = await call(ctx.base, staff, 'POST', `/api/orders/${id}/status`, { status: 'delivered' });
  assert.strictEqual(res.data.status, 'delivered');
  assert.ok(res.data.delivered_at, 'وقت التسليم يتسجل');
  assert.strictEqual(res.data.events.length, 4);

  const backByAdmin = await call(ctx.base, admin, 'POST', `/api/orders/${id}/status`, { status: 'ready' });
  assert.strictEqual(backByAdmin.status, 200, 'المدير يقدر يرجّع');
  assert.strictEqual(backByAdmin.data.delivered_at, null);
});

test('إلغاء الأوردر يستثنيه من الرصيد ولا يمسحه', async () => {
  const session = await login(ctx.base);
  const c = await call(ctx.base, session, 'POST', '/api/customers', { name: 'عميل إلغاء' });
  const o = await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: c.data.id, items: [{ service_id: 1, qty: 3, unit_price: 15 }], due_at: '2026-12-12',
  });
  const cancelled = await call(ctx.base, session, 'POST', `/api/orders/${o.data.id}/status`, { status: 'cancelled' });
  assert.strictEqual(cancelled.data.status, 'cancelled');
  const data = await call(ctx.base, session, 'GET', `/api/customers/${c.data.id}`);
  assert.strictEqual(data.data.customer.balance, 0, 'الأوردر الملغي مش محسوب');
  const st = await call(ctx.base, session, 'GET', `/api/customers/${c.data.id}/statement?month=2026-12`);
  assert.strictEqual(st.data.orders_total, 0);
});

test('الإيصال: صفحة مطبوعة فيها رقم الأوردر والإجمالي، ومحتاجة تسجيل دخول', async () => {
  const session = await login(ctx.base);
  const c = await call(ctx.base, session, 'POST', '/api/customers', { name: 'عميل الإيصال' });
  const o = await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: c.data.id, items: [{ service_id: 1, qty: 2, unit_price: 15 }], due_at: '2026-12-12',
  });
  const anon = await fetch(`${ctx.base}/receipt/${o.data.id}`);
  assert.strictEqual(anon.status, 401);

  const res = await fetch(`${ctx.base}/receipt/${o.data.id}`, { headers: { Cookie: session.cookie } });
  assert.strictEqual(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes(o.data.code), 'رقم الأوردر ظاهر');
  assert.ok(html.includes('30.00'), 'الإجمالي ظاهر');
  assert.ok(html.includes('عميل الإيصال'));
  assert.ok(html.includes('printBtn'), 'زر الطباعة موجود');
});

test('الإيصال بيهرّب أي HTML جاي من اسم العميل', async () => {
  const session = await login(ctx.base);
  const c = await call(ctx.base, session, 'POST', '/api/customers', { name: '<script>alert(1)</script>' });
  const o = await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: c.data.id, items: [{ service_id: 1, qty: 1, unit_price: 15 }], due_at: '2026-12-12',
  });
  const res = await fetch(`${ctx.base}/receipt/${o.data.id}`, { headers: { Cookie: session.cookie } });
  const html = await res.text();
  assert.ok(!html.includes('<script>alert(1)</script>'), 'السكربت مش موجود خام');
  assert.ok(html.includes('&lt;script&gt;'), 'النص مهرّب');
});

test('التقرير اليومي: عدد الأوردرات والقطع والإيراد والمستحق', async () => {
  const session = await login(ctx.base);
  const c = await call(ctx.base, session, 'POST', '/api/customers', { name: 'عميل التقرير' });
  await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: c.data.id,
    items: [{ service_id: 1, qty: 4, unit_price: 15 }],
    due_at: '2026-12-14',
  });
  await call(ctx.base, session, 'POST', '/api/payments', { customer_id: c.data.id, amount: 25, method: 'instapay' });

  const report = await call(ctx.base, session, 'GET', `/api/reports/daily?date=${TODAY}`);
  assert.strictEqual(report.status, 200);
  assert.ok(report.data.orders_count >= 1);
  assert.ok(report.data.pieces >= 4);
  assert.ok(report.data.revenue >= 25);
  assert.ok(report.data.by_service.some((s) => s.name === 'غسيل وكوي'));
  assert.ok(report.data.dues_total >= 0);
});

test('الرئيسية بتجمع أرقام اليوم', async () => {
  const session = await login(ctx.base);
  const d = await call(ctx.base, session, 'GET', '/api/dashboard');
  assert.strictEqual(d.status, 200);
  assert.strictEqual(d.data.date, TODAY);
  assert.ok(d.data.stats.orders_today >= 1);
  assert.ok(typeof d.data.stats.dues_total === 'number');
});

test('الخدمات: المدير يضيف، الموظف ممنوع', async () => {
  const admin = await login(ctx.base);
  const staff = await login(ctx.base, 'staff');
  const ok = await call(ctx.base, admin, 'POST', '/api/services', { name: 'تنظيف جاف', price: 45 });
  assert.strictEqual(ok.status, 200);
  const denied = await call(ctx.base, staff, 'POST', '/api/services', { name: 'خدمة موظف', price: 5 });
  assert.strictEqual(denied.status, 403);
});

test('تغيير كلمة المرور ثم الدخول بها', async () => {
  const session = await login(ctx.base, 'staff');
  const changed = await call(ctx.base, session, 'POST', '/api/password', { current_password: 'demo1234', new_password: 'newpass1234' });
  assert.strictEqual(changed.status, 200);
  const old = await fetch(ctx.base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'staff', password: 'demo1234' }),
  });
  assert.strictEqual(old.status, 401);
  const fresh = await fetch(ctx.base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'staff', password: 'newpass1234' }),
  });
  assert.strictEqual(fresh.status, 200);
});

test('رؤوس الأمان موجودة على كل رد', async () => {
  const res = await fetch(ctx.base + '/');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
  assert.ok((res.headers.get('content-security-policy') || '').includes("default-src 'self'"));
  const html = await res.text();
  assert.ok(html.includes('هادي سليم'), 'توقيع الفوتر');
});

test('مش ممكن حذف عميل عنده أوردرات شغالة', async () => {
  const session = await login(ctx.base);
  const c = await call(ctx.base, session, 'POST', '/api/customers', { name: 'عميل حذف' });
  await call(ctx.base, session, 'POST', '/api/orders', {
    customer_id: c.data.id, items: [{ service_id: 1, qty: 1, unit_price: 15 }], due_at: '2026-12-20',
  });
  const del = await call(ctx.base, session, 'DELETE', `/api/customers/${c.data.id}`);
  assert.strictEqual(del.status, 400);
});
