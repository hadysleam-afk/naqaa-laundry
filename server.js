'use strict';
/* نقطة التشغيل: يفتح قاعدة البيانات، ينشئ حساب المدير لو القاعدة جديدة، ويشغّل الخادم. */
const path = require('node:path');
const crypto = require('node:crypto');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { hashPassword, cairoNow } = require('./lib');

const port = Number(process.env.PORT || 3000);
const dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'naqaa.db');
const adminUser = (process.env.ADMIN_USER || 'admin').toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || '';
const demoMode = process.env.DEMO_MODE === '1';

const db = openDb(dbFile);
const hasUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;

if (!hasUsers) {
  let password = adminPassword;
  if (!password) {
    password = crypto.randomBytes(9).toString('base64url');
    console.warn(`[naqaa] First run: admin password is ${password} — set ADMIN_PASSWORD to choose your own.`);
  }
  db.prepare('INSERT INTO users (username, name, role, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(adminUser, 'مدير المغسلة', 'admin', hashPassword(password), cairoNow().stamp);
  console.log(`[naqaa] Admin account created: ${adminUser}`);
}

if (demoMode) {
  const hasData = db.prepare('SELECT COUNT(*) AS n FROM customers').get().n > 0;
  if (!hasData) {
    const { seedDemo } = require('./seed');
    seedDemo(db);
    console.log('[naqaa] Demo data seeded');
  }
}

createApp({ db }).listen(port, '0.0.0.0', () => {
  console.log(`[naqaa] Running on http://localhost:${port}`);
});
