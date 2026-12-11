'use strict';
/* أدوات مشتركة: أرقام، تواريخ القاهرة، تشفير كلمات المرور، تنقية النصوص. */
const crypto = require('node:crypto');

const TZ = 'Africa/Cairo';

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** الوقت الحالي بتوقيت القاهرة: {date:'2026-12-11', time:'17:40:00', stamp:'2026-12-11 17:40:00'} */
function cairoNow(now = new Date()) {
  const p = {};
  for (const part of dateFmt.formatToParts(now)) {
    if (part.type !== 'literal') p[part.type] = part.value;
  }
  const date = `${p.year}-${p.month}-${p.day}`;
  const time = `${p.hour}:${p.minute}:${p.second}`;
  return { date, time, stamp: `${date} ${time}` };
}

function today(now) {
  return cairoNow(now).date;
}

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function isMonth(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

function monthStart(month) {
  return `${month}-01`;
}

function nextMonthStart(month) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/* ---- كلمات المرور: scrypt مع ملح عشوائي لكل مستخدم ---- */
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, saltHex, keyHex] = String(stored).split('$');
    if (algo !== 'scrypt' || !saltHex || !keyHex) return false;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(keyHex, 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** نص نظيف: يقص المسافات ويمنع المحارف التحكمية ويحد الطول. */
function cleanText(value, max = 500) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

function money(n) {
  return round2(n).toFixed(2);
}

module.exports = {
  TZ, round2, cairoNow, today, isDate, isMonth, monthStart, nextMonthStart, addDays,
  hashPassword, verifyPassword, randomToken, escapeHtml, cleanText, money,
};
