'use strict';
/* بيانات ديمو صغيرة: عملاء وأوردرات بكل الحالات ودفعات، عشان الصور والفيديو. */
const { openDb } = require('./db');
const { hashPassword, cairoNow, addDays } = require('./lib');

function seedDemo(db, now = new Date()) {
  const stamp = cairoNow(now).stamp;
  const day = cairoNow(now).date;
  const at = (d, time = '10:00:00') => `${d} ${time}`;

  const settings = {
    laundry_name: 'مغسلة نقاء',
    laundry_phone: '0100 123 4567',
    laundry_address: 'شارع الجمهورية — بلبيس، الشرقية',
    receipt_note: 'شكرًا لثقتكم — برجاء إحضار الإيصال عند الاستلام.',
  };
  for (const [k, v] of Object.entries(settings)) {
    db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  }

  const users = [
    ['admin', 'مدير المغسلة', 'admin', 'demo1234'],
    ['mohamed', 'محمد — الكاشير', 'staff', 'demo1234'],
  ];
  for (const [username, name, role, pass] of users) {
    const exists = db.prepare('SELECT 1 FROM users WHERE username = ?').get(username);
    if (!exists) {
      db.prepare('INSERT INTO users (username, name, role, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(username, name, role, hashPassword(pass), stamp);
    }
  }

  const services = [
    ['غسيل وكوي', 15, 'قطعة', 1],
    ['كوي فقط', 8, 'قطعة', 2],
    ['تنظيف جاف', 45, 'قطعة', 3],
    ['بطانية', 60, 'قطعة', 4],
    ['مفروشات وأغطية', 35, 'قطعة', 5],
    ['سجادة', 120, 'قطعة', 6],
  ];
  const serviceIds = {};
  for (const [name, price, unit, sort] of services) {
    const exists = db.prepare('SELECT id FROM services WHERE name = ?').get(name);
    if (exists) { serviceIds[name] = exists.id; continue; }
    const info = db.prepare('INSERT INTO services (name, price, unit, sort) VALUES (?, ?, ?, ?)').run(name, price, unit, sort);
    serviceIds[name] = Number(info.lastInsertRowid);
  }

  const customers = [
    ['أحمد عبد الرحمن', '01001234567', 'عميل دائم — يستلم كل خميس'],
    ['منى سعيد', '01122334455', ''],
    ['محمود الشريف', '01233445566', 'بيت ١٢ — شارع النصر'],
    ['سارة إبراهيم', '01099887766', ''],
    ['مصطفى كامل', '01555667788', ''],
    ['هدى فتحي', '01277889900', 'حساب شهري'],
    ['كريم الجزار', '01066554433', ''],
    ['نادية حسن', '01188776655', ''],
  ];
  const customerIds = {};
  for (const [name, phone, notes] of customers) {
    const exists = db.prepare('SELECT id FROM customers WHERE name = ?').get(name);
    if (exists) { customerIds[name] = exists.id; continue; }
    const info = db.prepare('INSERT INTO customers (name, phone, notes, created_at) VALUES (?, ?, ?, ?)')
      .run(name, phone, notes, stamp);
    customerIds[name] = Number(info.lastInsertRowid);
  }

  const adminId = db.prepare('SELECT id FROM users WHERE username = ?').get('admin').id;
  const orders = [
    // [customer, receivedOffset, dueOffset, status, items[[service,qty]], discount, paidNow, note]
    ['أحمد عبد الرحمن', -1, 1, 'ready', [['غسيل وكوي', 6], ['كوي فقط', 3]], 0, 50, 'قمصان مكتب'],
    ['منى سعيد', 0, 2, 'received', [['تنظيف جاف', 2], ['غسيل وكوي', 4]], 0, 0, 'فستان سواريه — عناية خاصة'],
    ['محمود الشريف', -2, 0, 'ready', [['بطانية', 2], ['مفروشات وأغطية', 1]], 10, 100, ''],
    ['سارة إبراهيم', 0, 1, 'washing', [['غسيل وكوي', 10]], 0, 0, ''],
    ['مصطفى كامل', -3, -1, 'ready', [['سجادة', 1]], 0, 0, 'سجادة صالون — متأخرة'],
    ['هدى فتحي', 0, 3, 'received', [['مفروشات وأغطية', 4], ['كوي فقط', 5]], 0, 0, 'حساب شهري'],
    ['كريم الجزار', -1, 0, 'delivered', [['غسيل وكوي', 8]], 0, 120, ''],
    ['نادية حسن', -4, -2, 'delivered', [['بطانية', 1], ['غسيل وكوي', 3]], 5, 100, ''],
    ['أحمد عبد الرحمن', -5, -3, 'delivered', [['تنظيف جاف', 1]], 0, 45, 'بدلة'],
    ['منى سعيد', -6, -4, 'delivered', [['غسيل وكوي', 5]], 0, 0, ''],
    ['محمود الشريف', 0, 4, 'received', [['غسيل وكوي', 3], ['كوي فقط', 2]], 0, 0, ''],
    ['هدى فتحي', -8, -6, 'delivered', [['مفروشات وأغطية', 2]], 0, 70, ''],
  ];

  for (const [cName, recvOff, dueOff, status, items, discount, paidNow, note] of orders) {
    const customerId = customerIds[cName];
    const receivedAt = addDays(day, recvOff);
    const dueAt = addDays(day, dueOff);
    const rows = items.map(([svc, qty]) => {
      const price = db.prepare('SELECT price FROM services WHERE id = ?').get(serviceIds[svc]).price;
      return { serviceId: serviceIds[svc], name: svc, qty, price, line: Math.round(price * qty * 100) / 100 };
    });
    const subtotal = rows.reduce((s, r) => s + r.line, 0);
    const total = Math.round((subtotal - discount) * 100) / 100;
    const pieces = rows.reduce((s, r) => s + r.qty, 0);
    const info = db.prepare(`INSERT INTO orders (customer_id, received_at, due_at, status, note, discount, total, pieces, created_by, created_at, updated_at, delivered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(customerId, receivedAt, dueAt, status, note, discount, total, pieces, adminId, at(receivedAt, '09:15:00'), at(receivedAt, '09:15:00'),
        status === 'delivered' ? at(dueAt, '18:30:00') : null);
    const orderId = Number(info.lastInsertRowid);
    db.prepare('UPDATE orders SET code = ? WHERE id = ?').run(`L-${String(orderId).padStart(4, '0')}`, orderId);
    for (const r of rows) {
      db.prepare('INSERT INTO order_items (order_id, service_id, service_name, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)')
        .run(orderId, r.serviceId, r.name, r.qty, r.price, r.line);
    }
    const flow = ['received', 'washing', 'ready', 'delivered'];
    const upto = flow.indexOf(status);
    db.prepare('INSERT INTO order_events (order_id, from_status, to_status, at, user_id, note) VALUES (?, ?, ?, ?, ?, ?)')
      .run(orderId, null, 'received', at(receivedAt, '09:15:00'), adminId, 'إنشاء الأوردر');
    for (let i = 1; i <= upto; i += 1) {
      db.prepare('INSERT INTO order_events (order_id, from_status, to_status, at, user_id, note) VALUES (?, ?, ?, ?, ?, ?)')
        .run(orderId, flow[i - 1], flow[i], at(addDays(receivedAt, i), '12:00:00'), adminId, '');
    }
    if (paidNow > 0) {
      db.prepare('INSERT INTO payments (customer_id, order_id, amount, method, note, at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(customerId, orderId, paidNow, 'cash', 'دفعة مع الأوردر', at(receivedAt, '09:20:00'), adminId);
    }
  }

  // دفعات شهرية لبعض العملاء
  const monthly = [
    ['منى سعيد', 60, 'instapay', -6],
    ['هدى فتحي', 100, 'cash', -5],
    ['مصطفى كامل', 50, 'cash', -2],
    ['أحمد عبد الرحمن', 40, 'visa', -1],
  ];
  // دفعة النهارده عشان تقرير اليوم يبان فيه إيراد
  db.prepare('INSERT INTO payments (customer_id, order_id, amount, method, note, at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(customerIds['كريم الجزار'], null, 80, 'cash', 'دفعة على الحساب', at(day, '11:20:00'), adminId);

  for (const [cName, amount, method, off] of monthly) {
    db.prepare('INSERT INTO payments (customer_id, order_id, amount, method, note, at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(customerIds[cName], null, amount, method, 'دفعة على الحساب', at(addDays(day, off), '17:40:00'), adminId);
  }

  return { customers: Object.keys(customerIds).length, orders: orders.length };
}

if (require.main === module) {
  const path = require('node:path');
  const dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'naqaa.db');
  const db = openDb(dbFile);
  const result = seedDemo(db);
  console.log(`[naqaa] Seeded ${result.customers} customers and ${result.orders} orders into ${dbFile}`);
}

module.exports = { seedDemo };
