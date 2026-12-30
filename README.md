# Naqaa — laundry management system (Arabic, RTL)

> **Demo login:** this build seeds `admin` / `demo1234` for the demo. Before this system is pointed at a real laundry's data, delete that seed so the generated first-run password is the only way in.

![Sign-in screen](docs/screenshots/login.png)

![Owner dashboard](docs/screenshots/dashboard.png)

[![Live demo](https://img.shields.io/badge/live%20demo-naqaa--laundry.onrender.com-0f766e)](https://naqaa-laundry.onrender.com)
[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933)](https://nodejs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-built--in-003b57)](https://sqlite.org/)

Orders, statuses, printed receipts, monthly customer statements and a daily revenue report for a carpet and blanket laundry — one Node.js process and one SQLite file, with no external libraries.

**Live demo:** [naqaa-laundry.onrender.com](https://naqaa-laundry.onrender.com) — sample data. The free server sleeps, so the first load can take up to a minute.

---

## The problem

A laundry takes orders by phone and on paper: how many pieces, which service, what price, when it was collected, what is still owed. At the end of the month the owner has to reconstruct a customer's whole history from a notebook to say how much they owe.

This system keeps the order as the unit: items, services, prices and discount on one screen, a status flow from pickup to delivery with who changed it and when, a receipt with the order number, and a monthly statement per customer built from orders and payments instead of memory.

---

## What it does

- **New order** — customer (existing or new), items and services with prices, discount, delivery date, note and a deposit.
- **Status flow** — pickup, in progress, ready, delivered, cancelled, with the change log on every order.
- **Printed receipt** — a print/PDF page with the order number, the laundry's details and what remains on the account.
- **Customers** — balance per customer and a monthly statement (opening balance, orders, payments, outstanding), with payment entry.
- **Reports** — daily report (orders, pieces, value, collected, deliveries, receivables, service breakdown) and a monthly summary.
- **Settings** — laundry details, receipt note, services and prices, password change.
- **Roles** — admin (everything, including settings and reverting a status) and staff (orders, customers, payments, reports).
- **Arabic RTL interface** — responsive on phone and laptop.

### Security

- scrypt password hashing with a salt, HttpOnly/SameSite sessions, a CSRF token on every write, login rate limiting.
- Parameterised SQL everywhere, full HTML escaping, CSP and HSTS-friendly headers.
- Every secret comes from the environment; there is no key in the code.
- The tests cover totals, discounts, customer balances, statement month boundaries, status rules, rejected payments, receipt escaping, permissions, CSRF and security headers.

---

## Stack

| Layer | Choice |
| --- | --- |
| Server | Node.js 22.13+, built-in `node:sqlite`, **zero npm dependencies** |
| Front end | Hand-written HTML, CSS and JavaScript, Arabic RTL |
| Storage | One SQLite file |
| Tests | `node:test` |

---

## Run it locally

```bash
npm start            # http://localhost:3000
npm run seed         # demo data (or DEMO_MODE=1 with an empty database)
npm test             # node:test suite
```

The first run creates an admin account: user `admin`, password from `ADMIN_PASSWORD`; if the variable is missing the server generates a random password and prints it once in the log.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (Render sets it) |
| `DB_FILE` | SQLite path (default `data/naqaa.db`) |
| `ADMIN_USER` / `ADMIN_PASSWORD` | First admin account |
| `DEMO_MODE` | `1` loads demo data into an empty database |

---

## Author

**Hady Sleam** — full-stack developer (Node.js, Laravel, SQL).

- GitHub: [@hadysleam-afk](https://github.com/hadysleam-afk)
- Portfolio: [hady-portfolio.pages.dev](https://hady-portfolio.pages.dev)
- LinkedIn: [hady-sleam](https://www.linkedin.com/in/hady-sleam/)

---

## Honest limits

- One branch, one price list; there is no multi-branch or staff-scheduling layer.
- The demo on free hosting has an ephemeral disk, so its data resets on restart — it is a demonstration, not a place for real orders.
- A later customer-facing build for a specific laundry business (self-service order wizard, order tracking, owner dashboard) was made separately and is not part of this repository.
