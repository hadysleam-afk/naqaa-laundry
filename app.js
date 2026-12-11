'use strict';
/* نقاء — خادم HTTP: مسارات API + صفحة الإيصال + الملفات الثابتة. بدون مكتبات خارجية. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  cairoNow, today, isDate, isMonth, hashPassword, verifyPassword, randomToken, escapeHtml, cleanText, money, addDays,
} = require('./lib');
const { createDomain, DomainError, STATUSES, STATUS_AR, METHODS_AR } = require('./domain');

const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_COOKIE = 'naqaa_sid';
const SESSION_TTL = 12 * 3600 * 1000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (message, status = 400) => { throw new HttpError(status, message); };

function baseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
    "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new HttpError(413, 'الطلب كبير جدًا')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'صيغة الطلب غير صحيحة')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createApp({ db, now = () => new Date() }) {
  const domain = createDomain(db, now);
  const sessions = new Map();
  const loginFails = new Map();
  const LOGIN_MAX = 8, LOGIN_WINDOW = 10 * 60 * 1000;
  const getSettings = domain.getSettings;

  const cleanup = setInterval(() => {
    const t = Date.now();
    for (const [token, s] of sessions) if (s.expires < t) sessions.delete(token);
    for (const [ip, r] of loginFails) if (r.resetAt < t) loginFails.delete(ip);
  }, 10 * 60 * 1000);
  if (cleanup.unref) cleanup.unref();

  function auth(ctx) {
    const token = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expires < Date.now()) { sessions.delete(token); return null; }
    const user = db.prepare('SELECT id, username, name, role, active FROM users WHERE id = ?').get(session.userId);
    if (!user || !user.active) { sessions.delete(token); return null; }
    session.expires = Date.now() + SESSION_TTL;
    ctx.session = session;
    ctx.token = token;
    return user;
  }

  function publicSettings() {
    const s = getSettings();
    return {
      name: s.laundry_name || 'مغسلة نقاء',
      phone: s.laundry_phone || '',
      address: s.laundry_address || '',
      receipt_note: s.receipt_note || '',
    };
  }

  /* ---------------- المسارات ---------------- */
  const routes = [];
  const route = (method, pattern, handler, opts = {}) => routes.push({ method, pattern, handler, ...opts });

  route('POST', /^\/api\/login$/, (ctx) => {
    const ip = String(ctx.req.socket.remoteAddress || 'unknown');
    const rec = loginFails.get(ip);
    if (rec && rec.resetAt > Date.now() && rec.count >= LOGIN_MAX) bad('محاولات دخول كثيرة. جرّب بعد ١٠ دقائق.', 429);
    const username = cleanText(ctx.body.username, 60).toLowerCase();
    const password = String(ctx.body.password || '');
    if (!username || !password) bad('اكتب اسم المستخدم وكلمة المرور');
    const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
    if (!user || !verifyPassword(password, user.pass_hash)) {
      if (!rec || rec.resetAt < Date.now()) loginFails.set(ip, { count: 1, resetAt: Date.now() + LOGIN_WINDOW });
      else rec.count += 1;
      bad('اسم المستخدم أو كلمة المرور غير صحيحة', 401);
    }
    loginFails.delete(ip);
    const token = randomToken(32);
    const csrf = randomToken(24);
    sessions.set(token, { userId: user.id, csrf, expires: Date.now() + SESSION_TTL });
    const secure = String(ctx.req.headers['x-forwarded-proto'] || '').includes('https');
    ctx.res.setHeader('Set-Cookie',
      `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}${secure ? '; Secure' : ''}`);
    return { user: { id: user.id, username: user.username, name: user.name, role: user.role }, csrf };
  }, { public: true });

  route('POST', /^\/api\/logout$/, (ctx) => {
    if (ctx.token) sessions.delete(ctx.token);
    ctx.res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return { ok: true };
  });

  route('GET', /^\/api\/me$/, (ctx) => ({
    user: ctx.user,
    csrf: ctx.session.csrf,
    today: today(now()),
    settings: publicSettings(),
    statuses: STATUSES.map((s) => ({ key: s, label: STATUS_AR[s] })),
    methods: Object.entries(METHODS_AR).map(([key, label]) => ({ key, label })),
  }));

  route('POST', /^\/api\/password$/, (ctx) => {
    const current = String(ctx.body.current_password || '');
    const next = String(ctx.body.new_password || '');
    if (next.length < 8) bad('كلمة المرور الجديدة لازم ٨ حروف على الأقل');
    if (next.length > 200) bad('كلمة المرور طويلة جدًا');
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
    if (!verifyPassword(current, row.pass_hash)) bad('كلمة المرور الحالية غير صحيحة', 401);
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(next), ctx.user.id);
    return { ok: true };
  });

  route('GET', /^\/api\/settings$/, () => publicSettings());
  route('PUT', /^\/api\/settings$/, (ctx) => {
    const s = getSettings();
    const name = cleanText(ctx.body.name, 80) || s.laundry_name || 'مغسلة نقاء';
    const phone = cleanText(ctx.body.phone, 25);
    const address = cleanText(ctx.body.address, 160);
    const note = cleanText(ctx.body.receipt_note, 200);
    for (const [k, v] of Object.entries({ laundry_name: name, laundry_phone: phone, laundry_address: address, receipt_note: note })) {
      db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
    }
    return publicSettings();
  }, { admin: true });

  route('GET', /^\/api\/customers$/, (ctx) => domain.listCustomers(ctx.url.searchParams.get('q') || ''));
  route('POST', /^\/api\/customers$/, (ctx) => domain.createCustomer(ctx.body));
  route('GET', /^\/api\/customers\/(\d+)$/, (ctx) => {
    const id = Number(ctx.params[0]);
    const customer = domain.getCustomer(id);
    return {
      customer: { ...customer, balance: domain.customerBalance(id) },
      orders: domain.listOrders({ customerId: id }),
      payments: domain.listPayments({ customerId: id }),
    };
  });
  route('PUT', /^\/api\/customers\/(\d+)$/, (ctx) => domain.updateCustomer(Number(ctx.params[0]), ctx.body));
  route('DELETE', /^\/api\/customers\/(\d+)$/, (ctx) => domain.deleteCustomer(Number(ctx.params[0])), { admin: true });
  route('GET', /^\/api\/customers\/(\d+)\/statement$/, (ctx) =>
    domain.statement(Number(ctx.params[0]), ctx.url.searchParams.get('month') || today(now()).slice(0, 7)));

  route('GET', /^\/api\/services$/, () => domain.listServices());
  route('POST', /^\/api\/services$/, (ctx) => domain.saveService(ctx.body), { admin: true });
  route('PUT', /^\/api\/services\/(\d+)$/, (ctx) => domain.saveService(ctx.body, Number(ctx.params[0])), { admin: true });
  route('DELETE', /^\/api\/services\/(\d+)$/, (ctx) => domain.deleteService(Number(ctx.params[0])), { admin: true });

  route('GET', /^\/api\/orders$/, (ctx) => domain.listOrders({
    status: ctx.url.searchParams.get('status') || '',
    search: ctx.url.searchParams.get('q') || '',
    from: ctx.url.searchParams.get('from') || '',
    to: ctx.url.searchParams.get('to') || '',
    customerId: ctx.url.searchParams.get('customer_id') || 0,
  }));
  route('POST', /^\/api\/orders$/, (ctx) => domain.createOrder(ctx.body, ctx.user.id));
  route('GET', /^\/api\/orders\/(\d+)$/, (ctx) => domain.getOrder(Number(ctx.params[0])));
  route('PATCH', /^\/api\/orders\/(\d+)$/, (ctx) => domain.updateOrder(Number(ctx.params[0]), ctx.body, ctx.user));
  route('POST', /^\/api\/orders\/(\d+)\/status$/, (ctx) =>
    domain.setOrderStatus(Number(ctx.params[0]), String(ctx.body.status || ''), ctx.user, ctx.body.note || ''));

  route('GET', /^\/api\/payments$/, (ctx) => domain.listPayments({
    from: ctx.url.searchParams.get('from') || '',
    to: ctx.url.searchParams.get('to') || '',
    customerId: ctx.url.searchParams.get('customer_id') || 0,
  }));
  route('POST', /^\/api\/payments$/, (ctx) => domain.createPayment(ctx.body, ctx.user.id));
  route('DELETE', /^\/api\/payments\/(\d+)$/, (ctx) => domain.deletePayment(Number(ctx.params[0])), { admin: true });

  route('GET', /^\/api\/dashboard$/, () => domain.dashboard());
  route('GET', /^\/api\/reports\/daily$/, (ctx) => domain.dailyReport(ctx.url.searchParams.get('date') || today(now())));
  route('GET', /^\/api\/reports\/monthly$/, (ctx) =>
    domain.monthReport(ctx.url.searchParams.get('month') || today(now()).slice(0, 7)));

  /* ---------------- الإيصال (صفحة للطباعة / PDF) ---------------- */
  function receiptPage(order) {
    const s = publicSettings();
    const rows = order.items.map((it) => `
      <tr><td>${escapeHtml(it.service_name)}</td><td class="c">${it.qty}</td>
      <td class="c">${money(it.unit_price)}</td><td class="c">${money(it.line_total)}</td></tr>`).join('');
    const paidOnOrder = (order.payments || []).reduce((sum, p) => sum + p.amount, 0);
    return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>إيصال ${escapeHtml(order.code)} — ${escapeHtml(s.name)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:"Segoe UI",Tahoma,"Cairo",sans-serif;background:#eef2f6;margin:0;padding:24px;color:#0f172a}
  .sheet{max-width:420px;margin:0 auto;background:#fff;border-radius:14px;padding:26px 22px;box-shadow:0 10px 30px rgba(15,23,42,.12)}
  .brand{text-align:center;border-bottom:2px dashed #cbd5e1;padding-bottom:14px;margin-bottom:14px}
  .brand h1{margin:0;font-size:22px;color:#0e7490}
  .brand p{margin:4px 0 0;font-size:12px;color:#64748b}
  .code{display:flex;justify-content:space-between;align-items:center;margin:10px 0 14px;font-size:13px;color:#475569}
  .code b{font-size:20px;color:#0f172a;letter-spacing:1px}
  .meta{font-size:13px;margin-bottom:12px}
  .meta div{display:flex;justify-content:space-between;gap:12px;padding:2px 0}
  .meta span{color:#64748b}
  .meta b{font-weight:600}
  .meta b.d{direction:ltr;font-variant-numeric:tabular-nums}
  table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0 12px}
  th{background:#f1f5f9;color:#475569;font-weight:600;padding:7px 6px;text-align:right}
  td{padding:7px 6px;border-bottom:1px solid #eef2f6}
  .c{text-align:center}
  .totals{font-size:14px;line-height:2;border-top:2px dashed #cbd5e1;padding-top:10px}
  .totals div{display:flex;justify-content:space-between}
  .totals .grand{font-size:18px;font-weight:700;color:#0e7490}
  .due{background:#fff7ed;color:#9a3412;border-radius:10px;padding:10px 12px;margin-top:10px;font-size:14px;display:flex;justify-content:space-between}
  .note{font-size:12px;color:#64748b;margin-top:14px;line-height:1.8;text-align:center}
  .printbar{max-width:420px;margin:0 auto 16px;display:flex;gap:10px;justify-content:center}
  .btn{border:0;border-radius:10px;padding:11px 18px;font:inherit;font-size:14px;cursor:pointer;background:#0e7490;color:#fff}
  .btn.ghost{background:#fff;color:#0e7490;border:1px solid #cbd5e1}
  .sign{display:flex;justify-content:space-between;font-size:12px;color:#64748b;margin-top:22px}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0;max-width:none}.printbar{display:none}}
</style></head>
<body>
<div class="printbar">
  <button class="btn" id="printBtn" type="button">طباعة / حفظ PDF</button>
  <button class="btn ghost" id="closeBtn" type="button">إغلاق</button>
</div>
<div class="sheet">
  <div class="brand">
    <h1>${escapeHtml(s.name)}</h1>
    <p>${escapeHtml(s.phone)}${s.address ? ' — ' + escapeHtml(s.address) : ''}</p>
  </div>
  <div class="code"><span>رقم الأوردر</span><b>${escapeHtml(order.code)}</b></div>
  <div class="meta">
    <div><span>العميل</span><b>${escapeHtml(order.customer_name)}${order.customer_phone ? ' — ' + escapeHtml(order.customer_phone) : ''}</b></div>
    <div><span>تاريخ الاستلام</span><b class="d">${escapeHtml(order.received_at)}</b></div>
    <div><span>موعد التسليم</span><b class="d">${escapeHtml(order.due_at)}</b></div>
    <div><span>الحالة</span><b>${escapeHtml(order.status_label)}</b></div>
    <div><span>عدد القطع</span><b>${order.pieces}</b></div>
  </div>
  <table>
    <thead><tr><th>الخدمة</th><th class="c">العدد</th><th class="c">سعر القطعة</th><th class="c">الإجمالي</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div><span>الإجمالي قبل الخصم</span><span>${money(order.total + order.discount)} ج.م</span></div>
    ${order.discount ? `<div><span>الخصم</span><span>- ${money(order.discount)} ج.م</span></div>` : ''}
    <div class="grand"><span>الإجمالي</span><span>${money(order.total)} ج.م</span></div>
    ${paidOnOrder ? `<div><span>مدفوع مع الأوردر</span><span>${money(paidOnOrder)} ج.م</span></div>` : ''}
  </div>
  <div class="due"><span>المستحق على الحساب</span><b>${money(order.customer_balance)} ج.م</b></div>
  ${order.note ? `<div class="note">ملاحظة: ${escapeHtml(order.note)}</div>` : ''}
  <div class="note">${escapeHtml(s.receipt_note || 'شكرًا لثقتكم — برجاء إحضار الإيصال عند الاستلام.')}</div>
  <div class="sign"><span>توقيع الموظف</span><span>توقيع العميل</span></div>
</div>
<script src="/receipt.js"></script>
</body></html>`;
  }

  route('GET', /^\/receipt\/(\d+)$/, (ctx) => {
    const order = domain.getOrder(Number(ctx.params[0]));
    sendHtml(ctx.res, 200, receiptPage(order));
    return null;
  });

  function statementPage(st) {
    const s = publicSettings();
    const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    const [yy, mm] = st.month.split('-');
    const monthLabel = `${MONTHS[Number(mm) - 1]} ${yy}`;
    const orderRows = st.orders.map((o) => `<tr><td>${escapeHtml(o.code)}</td><td>${escapeHtml(o.received_at)}</td>
      <td class="c">${o.pieces}</td><td class="c">${money(o.total)}</td></tr>`).join('');
    const payRows = st.payments.map((p) => `<tr><td>${escapeHtml(p.at.slice(0, 10))}</td><td>${escapeHtml(p.method_label)}</td>
      <td class="c">${money(p.amount)}</td></tr>`).join('');
    return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>كشف حساب ${escapeHtml(st.customer.name)} — ${monthLabel}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:"Segoe UI",Tahoma,"Cairo",sans-serif;background:#eef2f6;margin:0;padding:24px;color:#0f172a}
  .sheet{max-width:640px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;box-shadow:0 10px 30px rgba(15,23,42,.12)}
  h1{margin:0;font-size:22px;color:#0e7490;text-align:center}
  .sub{text-align:center;color:#64748b;font-size:12.5px;margin:4px 0 18px}
  .who{display:flex;justify-content:space-between;font-size:13.5px;color:#334155;border-top:2px dashed #cbd5e1;border-bottom:2px dashed #cbd5e1;padding:10px 0;margin-bottom:14px}
  table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px}
  th{background:#f1f5f9;color:#475569;padding:7px 6px;text-align:right;font-weight:600}
  td{padding:6px;border-bottom:1px solid #eef2f6}
  .c{text-align:center}
  .totals{font-size:14px;line-height:2}
  .totals div{display:flex;justify-content:space-between}
  .totals .grand{font-size:18px;font-weight:700;color:#0e7490;border-top:1px solid #cbd5e1;margin-top:6px;padding-top:6px}
  .h{font-weight:700;margin:14px 0 6px;font-size:14px}
  .printbar{max-width:640px;margin:0 auto 16px;display:flex;gap:10px;justify-content:center}
  .btn{border:0;border-radius:10px;padding:11px 18px;font:inherit;font-size:14px;cursor:pointer;background:#0e7490;color:#fff}
  .btn.ghost{background:#fff;color:#0e7490;border:1px solid #cbd5e1}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none}.printbar{display:none}}
</style></head>
<body>
<div class="printbar">
  <button class="btn" id="printBtn" type="button">طباعة / حفظ PDF</button>
  <button class="btn ghost" id="closeBtn" type="button">إغلاق</button>
</div>
<div class="sheet">
  <h1>${escapeHtml(s.name)}</h1>
  <div class="sub">كشف حساب شهري — ${monthLabel}</div>
  <div class="who"><span>العميل: <b>${escapeHtml(st.customer.name)}</b></span><span>${escapeHtml(st.customer.phone || '')}</span></div>
  <div class="totals">
    <div><span>رصيد بداية الشهر</span><span>${money(st.opening)} ج.م</span></div>
    <div><span>أوردرات الشهر (${st.orders.length})</span><span>${money(st.orders_total)} ج.م</span></div>
    <div><span>دفعات الشهر (${st.payments.length})</span><span>${money(st.paid_total)} ج.م</span></div>
    <div class="grand"><span>المستحق آخر الشهر</span><span>${money(st.closing)} ج.م</span></div>
  </div>
  <div class="h">الأوردرات</div>
  ${orderRows ? `<table><thead><tr><th>الأوردر</th><th>التاريخ</th><th class="c">قطع</th><th class="c">القيمة</th></tr></thead><tbody>${orderRows}</tbody></table>` : '<p class="sub">لا توجد أوردرات في هذا الشهر.</p>'}
  <div class="h">الدفعات</div>
  ${payRows ? `<table><thead><tr><th>التاريخ</th><th>الطريقة</th><th class="c">المبلغ</th></tr></thead><tbody>${payRows}</tbody></table>` : '<p class="sub">لا توجد دفعات في هذا الشهر.</p>'}
  <div class="sub" style="margin-top:18px">${escapeHtml(s.receipt_note || '')}</div>
</div>
<script src="/receipt.js"></script>
</body></html>`;
  }

  route('GET', /^\/statement\/(\d+)$/, (ctx) => {
    const month = ctx.url.searchParams.get('month') || today(now()).slice(0, 7);
    const st = domain.statement(Number(ctx.params[0]), month);
    sendHtml(ctx.res, 200, statementPage(st));
    return null;
  });

  /* ---------------- الملفات الثابتة ---------------- */
  function serveStatic(ctx, pathname) {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) {
      sendJson(ctx.res, 404, { error: 'غير موجود' });
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        if (pathname !== '/' && !pathname.startsWith('/api')) {
          fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
            if (e2) { sendJson(ctx.res, 404, { error: 'غير موجود' }); return; }
            sendHtml(ctx.res, 200, html.toString('utf8'));
          });
          return;
        }
        sendJson(ctx.res, 404, { error: 'غير موجود' });
        return;
      }
      const ext = path.extname(file).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const isAsset = ext !== '.html';
      ctx.res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': data.length,
        'Cache-Control': isAsset ? 'public, max-age=300' : 'no-store',
      });
      ctx.res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    baseHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    const ctx = { req, res, url, body: {}, user: null, session: null, token: null, params: [] };
    try {
      if (req.method === 'GET' && !url.pathname.startsWith('/api/') && !/^\/(receipt|statement)\//.test(url.pathname)) {
        serveStatic(ctx, url.pathname);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        ctx.body = await readBody(req);
      }
      const matched = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
      if (!matched) { sendJson(res, 404, { error: 'المسار غير موجود' }); return; }
      ctx.params = url.pathname.match(matched.pattern).slice(1);

      if (!matched.public) {
        ctx.user = auth(ctx);
        if (!ctx.user) { sendJson(res, 401, { error: 'سجّل الدخول أولًا' }); return; }
        if (req.method !== 'GET') {
          const csrf = req.headers['x-csrf-token'];
          if (!csrf || csrf !== ctx.session.csrf) { sendJson(res, 403, { error: 'الطلب غير موثوق. حدّث الصفحة وجرّب تاني.' }); return; }
        }
        if (matched.admin && ctx.user.role !== 'admin') {
          sendJson(res, 403, { error: 'الإجراء ده للمدير فقط' });
          return;
        }
      }
      const result = await matched.handler(ctx);
      if (result !== null && result !== undefined && !res.headersSent) sendJson(res, 200, result);
      else if (!res.headersSent) sendJson(res, 204, {});
    } catch (err) {
      const status = err instanceof HttpError || err instanceof DomainError ? err.status : 500;
      const message = status === 500 ? 'حصل خطأ غير متوقع' : err.message;
      if (status === 500) console.error('[naqaa]', err && err.stack ? err.stack : err);
      if (!res.headersSent) sendJson(res, status, { error: message });
      else res.end();
    }
  });

  return server;
}

module.exports = { createApp, HttpError };
