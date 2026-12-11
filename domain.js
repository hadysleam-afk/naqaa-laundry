'use strict';
/* منطق العمل: عملاء، خدمات، أوردرات، حالات، دفعات، كشوف، تقارير. */
const {
  round2, cairoNow, today, isDate, isMonth, monthStart, nextMonthStart, addDays, cleanText, money,
} = require('./lib');

const STATUSES = ['received', 'washing', 'ready', 'delivered', 'cancelled'];
const STATUS_AR = { received: 'مستلم', washing: 'قيد الغسيل', ready: 'جاهز', delivered: 'تم التسليم', cancelled: 'ملغي' };
const METHODS_AR = { cash: 'كاش', instapay: 'إنستا باي', visa: 'فيزا', wallet: 'محفظة' };
const METHOD_KEYS = Object.keys(METHODS_AR);

/* الانتقالات المسموحة: التقدّم خطوة بخطوة للجميع، والرجوع/الإلغاء للمدير فقط. */
const FORWARD = { received: 'washing', washing: 'ready', ready: 'delivered' };
const BACK = { washing: 'received', ready: 'washing', delivered: 'ready' };

class DomainError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (msg, status = 400) => { throw new DomainError(status, msg); };

function createDomain(db, now = () => new Date()) {
  const S = {
    customer: db.prepare('SELECT * FROM customers WHERE id = ?'),
    customersAll: db.prepare('SELECT * FROM customers WHERE active = 1 ORDER BY name'),
    orderById: db.prepare('SELECT * FROM orders WHERE id = ?'),
    items: db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id'),
    events: db.prepare('SELECT e.*, u.name AS user_name FROM order_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.order_id = ? ORDER BY e.id'),
    serviceById: db.prepare('SELECT * FROM services WHERE id = ?'),
    servicesAll: db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY sort, id'),
    insertOrder: db.prepare(`INSERT INTO orders (customer_id, received_at, due_at, status, note, discount, total, pieces, created_by, created_at, updated_at)
      VALUES (?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, ?)`),
    insertItem: db.prepare('INSERT INTO order_items (order_id, service_id, service_name, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)'),
    insertEvent: db.prepare('INSERT INTO order_events (order_id, from_status, to_status, at, user_id, note) VALUES (?, ?, ?, ?, ?, ?)'),
    insertPayment: db.prepare('INSERT INTO payments (customer_id, order_id, amount, method, note, at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    paymentsForCustomer: db.prepare('SELECT p.*, u.name AS user_name FROM payments p LEFT JOIN users u ON u.id = p.user_id WHERE p.customer_id = ? ORDER BY p.at DESC, p.id DESC'),
  };

  const stamp = () => cairoNow(now()).stamp;
  const day = () => cairoNow(now()).date;

  function getSettings() {
    const out = {};
    for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
    return out;
  }

  /* ---------------- العملاء ---------------- */
  function customerBalance(id) {
    const orders = db.prepare("SELECT COALESCE(SUM(total), 0) AS t FROM orders WHERE customer_id = ? AND status != 'cancelled'").get(id).t;
    const paid = db.prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM payments WHERE customer_id = ?').get(id).t;
    return round2(orders - paid);
  }

  function listCustomers(search = '') {
    const term = cleanText(search, 60).toLowerCase();
    const rows = S.customersAll.all();
    const stats = new Map();
    for (const r of db.prepare(`SELECT customer_id, COUNT(*) AS orders, MAX(received_at) AS last_at,
        SUM(CASE WHEN status IN ('received','washing','ready') THEN 1 ELSE 0 END) AS open
        FROM orders WHERE status != 'cancelled' GROUP BY customer_id`).all()) {
      stats.set(r.customer_id, r);
    }
    return rows
      .filter((c) => !term || c.name.toLowerCase().includes(term) || c.phone.includes(term))
      .map((c) => {
        const st = stats.get(c.id) || {};
        return {
          id: c.id, name: c.name, phone: c.phone, notes: c.notes,
          orders_count: st.orders || 0, open_orders: st.open || 0, last_order_at: st.last_at || null,
          balance: customerBalance(c.id),
        };
      });
  }

  function getCustomer(id) {
    const c = S.customer.get(id);
    if (!c) fail('العميل غير موجود', 404);
    return c;
  }

  function createCustomer(input) {
    const name = cleanText(input.name, 80);
    if (name.length < 2) fail('اسم العميل مطلوب');
    const phone = cleanText(input.phone, 25);
    if (phone && !/^[\d+\-\s()]{6,25}$/.test(phone)) fail('رقم التليفون غير صحيح');
    const notes = cleanText(input.notes, 500);
    const info = db.prepare('INSERT INTO customers (name, phone, notes, created_at) VALUES (?, ?, ?, ?)')
      .run(name, phone, notes, stamp());
    return getCustomer(Number(info.lastInsertRowid));
  }

  function updateCustomer(id, input) {
    getCustomer(id);
    const name = cleanText(input.name, 80);
    if (name.length < 2) fail('اسم العميل مطلوب');
    const phone = cleanText(input.phone, 25);
    if (phone && !/^[\d+\-\s()]{6,25}$/.test(phone)) fail('رقم التليفون غير صحيح');
    db.prepare('UPDATE customers SET name = ?, phone = ?, notes = ? WHERE id = ?')
      .run(name, phone, cleanText(input.notes, 500), id);
    return getCustomer(id);
  }

  function deleteCustomer(id) {
    getCustomer(id);
    const open = db.prepare("SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND status IN ('received','washing','ready')").get(id).n;
    if (open) fail('مش ممكن تحذف عميل عنده أوردرات لسه شغالة');
    db.prepare('UPDATE customers SET active = 0 WHERE id = ?').run(id);
    return { ok: true };
  }

  /* ---------------- الخدمات ---------------- */
  function listServices() {
    return S.servicesAll.all().map((s) => ({ ...s, price: round2(s.price) }));
  }

  function saveService(input, id) {
    const name = cleanText(input.name, 60);
    if (name.length < 2) fail('اسم الخدمة مطلوب');
    const price = Number(input.price);
    if (!Number.isFinite(price) || price < 0) fail('سعر الخدمة غير صحيح');
    const unit = cleanText(input.unit, 20) || 'قطعة';
    if (id) {
      const row = S.serviceById.get(id);
      if (!row) fail('الخدمة غير موجودة', 404);
      db.prepare('UPDATE services SET name = ?, price = ?, unit = ? WHERE id = ?').run(name, round2(price), unit, id);
      return S.serviceById.get(id);
    }
    const info = db.prepare('INSERT INTO services (name, price, unit, sort) VALUES (?, ?, ?, ?)')
      .run(name, round2(price), unit, 100);
    return S.serviceById.get(Number(info.lastInsertRowid));
  }

  function deleteService(id) {
    const row = S.serviceById.get(id);
    if (!row) fail('الخدمة غير موجودة', 404);
    db.prepare('UPDATE services SET active = 0 WHERE id = ?').run(id);
    return { ok: true };
  }

  /* ---------------- الأوردرات ---------------- */
  function orderView(order, withDetail = false) {
    const customer = S.customer.get(order.customer_id) || { name: '—', phone: '' };
    const view = {
      ...order,
      status_label: STATUS_AR[order.status] || order.status,
      customer_name: customer.name,
      customer_phone: customer.phone,
      overdue: ['received', 'washing', 'ready'].includes(order.status) && order.due_at < day(),
    };
    if (withDetail) {
      view.items = S.items.all(order.id).map((i) => ({ ...i, unit_price: round2(i.unit_price), line_total: round2(i.line_total) }));
      view.events = S.events.all(order.id);
      view.payments = db.prepare('SELECT p.*, u.name AS user_name FROM payments p LEFT JOIN users u ON u.id = p.user_id WHERE p.order_id = ? ORDER BY p.id').all(order.id);
      view.customer_balance = customerBalance(order.customer_id);
    }
    return view;
  }

  function listOrders({ status = '', search = '', from = '', to = '', customerId = 0 } = {}) {
    const where = ['1 = 1'];
    const params = [];
    if (status && STATUSES.includes(status)) { where.push('o.status = ?'); params.push(status); }
    if (customerId) { where.push('o.customer_id = ?'); params.push(Number(customerId)); }
    if (isDate(from)) { where.push('o.received_at >= ?'); params.push(from); }
    if (isDate(to)) { where.push('o.received_at <= ?'); params.push(to); }
    const term = cleanText(search, 40).toLowerCase();
    if (term) {
      where.push('(LOWER(c.name) LIKE ? OR c.phone LIKE ? OR LOWER(o.code) LIKE ?)');
      params.push(`%${term}%`, `%${term}%`, `%${term}%`);
    }
    const rows = db.prepare(`SELECT o.*, c.name AS customer_name, c.phone AS customer_phone
      FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE o.status WHEN 'ready' THEN 0 WHEN 'received' THEN 1 WHEN 'washing' THEN 2 WHEN 'delivered' THEN 3 ELSE 4 END,
               o.due_at ASC, o.id DESC
      LIMIT 500`).all(...params);
    return rows.map((o) => ({
      ...o,
      status_label: STATUS_AR[o.status] || o.status,
      overdue: ['received', 'washing', 'ready'].includes(o.status) && o.due_at < day(),
    }));
  }

  function getOrder(id) {
    const order = S.orderById.get(id);
    if (!order) fail('الأوردر غير موجود', 404);
    return orderView(order, true);
  }

  function createOrder(input, userId) {
    let customerId = Number(input.customer_id) || 0;
    if (!customerId && input.customer && cleanText(input.customer.name, 80)) {
      customerId = createCustomer(input.customer).id;
    }
    if (!customerId) fail('اختر عميل أو أضف عميل جديد');
    getCustomer(customerId);

    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (!rawItems.length) fail('ضيف صنف واحد على الأقل');
    if (rawItems.length > 40) fail('عدد الأصناف كبير جدًا');

    const items = rawItems.map((it) => {
      const qty = Number(it.qty);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 999) fail('عدد القطع غير صحيح');
      let name = cleanText(it.service_name, 60);
      let serviceId = null;
      let price = Number(it.unit_price);
      if (it.service_id) {
        const svc = S.serviceById.get(Number(it.service_id));
        if (!svc) fail('الخدمة غير موجودة', 404);
        serviceId = svc.id;
        name = name || svc.name;
        if (!Number.isFinite(price)) price = svc.price;
      }
      if (!name) fail('اسم الصنف مطلوب');
      if (!Number.isFinite(price) || price < 0) fail('سعر القطعة غير صحيح');
      price = round2(price);
      return { serviceId, name, qty, price, line: round2(price * qty) };
    });

    const subtotal = round2(items.reduce((sum, it) => sum + it.line, 0));
    let discount = Number(input.discount || 0);
    if (!Number.isFinite(discount) || discount < 0) fail('الخصم غير صحيح');
    discount = round2(discount);
    if (discount > subtotal) fail('الخصم أكبر من الإجمالي');
    const total = round2(subtotal - discount);
    const pieces = items.reduce((sum, it) => sum + it.qty, 0);

    const receivedAt = isDate(input.received_at) ? input.received_at : day();
    const dueAt = isDate(input.due_at) ? input.due_at : addDays(receivedAt, 2);
    if (dueAt < receivedAt) fail('موعد التسليم قبل تاريخ الاستلام');

    const at = stamp();
    const info = S.insertOrder.run(customerId, receivedAt, dueAt, cleanText(input.note, 500),
      discount, total, pieces, userId || null, at, at);
    const orderId = Number(info.lastInsertRowid);
    const code = `L-${String(orderId).padStart(4, '0')}`;
    db.prepare('UPDATE orders SET code = ? WHERE id = ?').run(code, orderId);

    for (const it of items) {
      S.insertItem.run(orderId, it.serviceId, it.name, it.qty, it.price, it.line);
    }
    S.insertEvent.run(orderId, null, 'received', at, userId || null, 'إنشاء الأوردر');

    const paidNow = round2(Number(input.paid_now || 0));
    if (Number.isFinite(paidNow) && paidNow > 0) {
      if (paidNow > total) fail('المدفوع أكبر من إجمالي الأوردر');
      S.insertPayment.run(customerId, orderId, paidNow, 'cash', 'دفعة مع الأوردر', at, userId || null);
    }
    return getOrder(orderId);
  }

  function setOrderStatus(id, status, user, note = '') {
    const order = S.orderById.get(id);
    if (!order) fail('الأوردر غير موجود', 404);
    if (!STATUSES.includes(status)) fail('حالة غير معروفة');
    if (status === order.status) return orderView(order, true);
    const isAdmin = user && user.role === 'admin';
    const allowed = FORWARD[order.status] === status || (isAdmin && (BACK[order.status] === status || status === 'cancelled'));
    if (!allowed) {
      if (order.status === 'delivered') fail('الأوردر اتسلّم خلاص. المدير فقط يقدر يرجّعه.');
      fail(`مش ممكن تنقل الأوردر من «${STATUS_AR[order.status]}» إلى «${STATUS_AR[status]}»`);
    }
    const at = stamp();
    const deliveredAt = status === 'delivered' ? at : null;
    db.prepare('UPDATE orders SET status = ?, updated_at = ?, delivered_at = ? WHERE id = ?')
      .run(status, at, deliveredAt, id);
    S.insertEvent.run(id, order.status, status, at, user ? user.id : null, cleanText(note, 200));
    return getOrder(id);
  }

  function updateOrder(id, input, user) {
    const order = S.orderById.get(id);
    if (!order) fail('الأوردر غير موجود', 404);
    if (order.status === 'delivered' || order.status === 'cancelled') {
      if (!user || user.role !== 'admin') fail('الأوردر مقفول. المدير فقط يقدر يعدّل.');
    }
    const note = input.note === undefined ? order.note : cleanText(input.note, 500);
    const dueAt = isDate(input.due_at) ? input.due_at : order.due_at;
    if (dueAt < order.received_at) fail('موعد التسليم قبل تاريخ الاستلام');
    db.prepare('UPDATE orders SET note = ?, due_at = ?, updated_at = ? WHERE id = ?').run(note, dueAt, stamp(), id);
    return getOrder(id);
  }

  /* ---------------- الدفعات ---------------- */
  function createPayment(input, userId) {
    const customerId = Number(input.customer_id);
    const customer = S.customer.get(customerId);
    if (!customer) fail('العميل غير موجود', 404);
    const amount = round2(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) fail('قيمة الدفعة لازم تكون أكبر من صفر');
    if (amount > 1000000) fail('قيمة الدفعة كبيرة جدًا');
    const method = METHOD_KEYS.includes(input.method) ? input.method : 'cash';
    let orderId = Number(input.order_id) || null;
    if (orderId) {
      const order = S.orderById.get(orderId);
      if (!order || order.customer_id !== customerId) fail('الأوردر مش تابع للعميل ده', 400);
    }
    const at = stamp();
    const info = S.insertPayment.run(customerId, orderId, amount, method, cleanText(input.note, 200), at, userId || null);
    return {
      id: Number(info.lastInsertRowid), customer_id: customerId, order_id: orderId,
      amount, method, method_label: METHODS_AR[method], note: cleanText(input.note, 200), at,
      balance: customerBalance(customerId),
    };
  }

  function deletePayment(id) {
    const row = db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
    if (!row) fail('الدفعة غير موجودة', 404);
    db.prepare('DELETE FROM payments WHERE id = ?').run(id);
    return { ok: true, customer_id: row.customer_id, balance: customerBalance(row.customer_id) };
  }

  function listPayments({ from = '', to = '', customerId = 0 } = {}) {
    const where = ['1 = 1'];
    const params = [];
    if (customerId) { where.push('p.customer_id = ?'); params.push(Number(customerId)); }
    if (isDate(from)) { where.push('substr(p.at, 1, 10) >= ?'); params.push(from); }
    if (isDate(to)) { where.push('substr(p.at, 1, 10) <= ?'); params.push(to); }
    return db.prepare(`SELECT p.*, c.name AS customer_name, u.name AS user_name, o.code AS order_code
      FROM payments p JOIN customers c ON c.id = p.customer_id
      LEFT JOIN users u ON u.id = p.user_id LEFT JOIN orders o ON o.id = p.order_id
      WHERE ${where.join(' AND ')} ORDER BY p.at DESC, p.id DESC LIMIT 500`).all(...params)
      .map((p) => ({ ...p, method_label: METHODS_AR[p.method] || p.method }));
  }

  /* ---------------- كشف الحساب ---------------- */
  function statement(customerId, month) {
    const customer = getCustomer(customerId);
    if (!isMonth(month)) fail('الشهر غير صحيح');
    const start = monthStart(month);
    const end = nextMonthStart(month);
    const openingOrders = db.prepare("SELECT COALESCE(SUM(total),0) AS t FROM orders WHERE customer_id = ? AND status != 'cancelled' AND received_at < ?").get(customerId, start).t;
    const openingPaid = db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE customer_id = ? AND substr(at,1,10) < ?').get(customerId, start).t;
    const opening = round2(openingOrders - openingPaid);
    const orders = db.prepare(`SELECT id, code, received_at, due_at, status, pieces, total FROM orders
      WHERE customer_id = ? AND status != 'cancelled' AND received_at >= ? AND received_at < ?
      ORDER BY received_at, id`).all(customerId, start, end)
      .map((o) => ({ ...o, status_label: STATUS_AR[o.status] }));
    const payments = db.prepare(`SELECT id, amount, method, note, at FROM payments
      WHERE customer_id = ? AND substr(at,1,10) >= ? AND substr(at,1,10) < ? ORDER BY at, id`)
      .all(customerId, start, end)
      .map((p) => ({ ...p, method_label: METHODS_AR[p.method] || p.method }));
    const ordersTotal = round2(orders.reduce((s, o) => s + o.total, 0));
    const paidTotal = round2(payments.reduce((s, p) => s + p.amount, 0));
    return {
      customer: { id: customer.id, name: customer.name, phone: customer.phone },
      month, opening, orders, payments, orders_total: ordersTotal, paid_total: paidTotal,
      closing: round2(opening + ordersTotal - paidTotal),
      pieces: orders.reduce((s, o) => s + o.pieces, 0),
    };
  }

  /* ---------------- الرئيسية والتقارير ---------------- */
  function dashboard() {
    const d = day();
    const ordersToday = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(pieces),0) AS p, COALESCE(SUM(total),0) AS t FROM orders WHERE received_at = ? AND status != 'cancelled'").get(d);
    const revenueToday = db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE substr(at,1,10) = ?').get(d).t;
    const byStatus = {};
    for (const s of STATUSES) byStatus[s] = 0;
    for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status').all()) byStatus[r.status] = r.n;
    const dues = db.prepare("SELECT COALESCE(SUM(total),0) AS t FROM orders WHERE status != 'cancelled'").get().t
      - db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM payments').get().t;
    const ready = listOrders({ status: 'ready' }).slice(0, 12);
    const overdue = listOrders({}).filter((o) => o.overdue).slice(0, 12);
    const recent = db.prepare(`SELECT o.*, c.name AS customer_name FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.status != 'cancelled' ORDER BY o.id DESC LIMIT 8`).all()
      .map((o) => ({ ...o, status_label: STATUS_AR[o.status] }));
    return {
      date: d,
      stats: {
        orders_today: ordersToday.n,
        pieces_today: ordersToday.p,
        orders_value_today: round2(ordersToday.t),
        revenue_today: round2(revenueToday),
        ready_count: byStatus.ready,
        overdue_count: overdue.length,
        dues_total: round2(dues),
        by_status: byStatus,
      },
      ready, overdue, recent,
    };
  }

  function dailyReport(date) {
    const d = isDate(date) ? date : day();
    const orders = db.prepare(`SELECT o.*, c.name AS customer_name FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.received_at = ? AND o.status != 'cancelled' ORDER BY o.id`).all(d);
    const delivered = db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE substr(delivered_at,1,10) = ? AND status = 'delivered'`).get(d).n;
    const payments = listPayments({ from: d, to: d });
    const revenue = round2(payments.reduce((s, p) => s + p.amount, 0));
    const byService = db.prepare(`SELECT i.service_name AS name, SUM(i.qty) AS qty, SUM(i.line_total) AS total
      FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.received_at = ? AND o.status != 'cancelled' GROUP BY i.service_name ORDER BY total DESC`).all(d)
      .map((r) => ({ ...r, total: round2(r.total) }));
    const dues = round2(db.prepare("SELECT COALESCE(SUM(total),0) AS t FROM orders WHERE status != 'cancelled'").get().t
      - db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM payments').get().t);
    return {
      date: d,
      orders_count: orders.length,
      pieces: orders.reduce((s, o) => s + o.pieces, 0),
      orders_total: round2(orders.reduce((s, o) => s + o.total, 0)),
      revenue,
      delivered_count: delivered,
      dues_total: dues,
      by_service: byService,
      payments,
      orders: orders.map((o) => ({ ...o, status_label: STATUS_AR[o.status] })),
    };
  }

  function monthReport(month) {
    if (!isMonth(month)) fail('الشهر غير صحيح');
    const start = monthStart(month);
    const end = nextMonthStart(month);
    const row = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(pieces),0) AS p, COALESCE(SUM(total),0) AS t
      FROM orders WHERE received_at >= ? AND received_at < ? AND status != 'cancelled'`).get(start, end);
    const revenue = db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE substr(at,1,10) >= ? AND substr(at,1,10) < ?').get(start, end).t;
    const days = db.prepare(`SELECT received_at AS date, COUNT(*) AS n, SUM(pieces) AS p, SUM(total) AS t
      FROM orders WHERE received_at >= ? AND received_at < ? AND status != 'cancelled'
      GROUP BY received_at ORDER BY received_at`).all(start, end)
      .map((r) => ({ ...r, t: round2(r.t) }));
    return { month, orders_count: row.n, pieces: row.p, orders_total: round2(row.t), revenue: round2(revenue), days };
  }

  return {
    db, getSettings, listCustomers, getCustomer, createCustomer, updateCustomer, deleteCustomer, customerBalance,
    listServices, saveService, deleteService,
    listOrders, getOrder, createOrder, setOrderStatus, updateOrder,
    createPayment, deletePayment, listPayments, statement,
    dashboard, dailyReport, monthReport,
  };
}

module.exports = { createDomain, DomainError, STATUSES, STATUS_AR, METHODS_AR, METHOD_KEYS, FORWARD, BACK };
