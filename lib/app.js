// API Senja Space (Express). Dipakai oleh server.js (lokal) dan api/index.js (Vercel).
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db, init } = require('./db');

const isProd = !!process.env.VERCEL || process.env.NODE_ENV === 'production';
const SECRET = process.env.JWT_SECRET || (isProd ? null : 'dev-only-secret-change-me');
const OFF = (Number(process.env.TZ_OFFSET_HOURS) || 7) * 3600 * 1000; // default WIB (UTC+7)
const COOKIE = 'nb_session';
const ROLES = ['admin', 'cashier', 'kitchen', 'waiter'];
const STATUSES = ['pending', 'confirmed', 'preparing', 'ready', 'completed', 'cancelled'];
const METHODS = ['cash', 'qris', 'card'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '700kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
});
// Perlindungan CSRF: permintaan yang mengubah data wajib berformat JSON (tidak bisa dikirim form lintas-situs).
app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.is('application/json'))
    return res.status(415).json({ error: 'Content-Type harus application/json' });
  next();
});

/* ---------- util ---------- */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new HttpError(400, m);
const wrap = (fn) => (req, res, next) => init().then(() => fn(req, res, next)).catch(next);
const q = async (sql, args = []) => (await db.execute({ sql, args })).rows.map((r) => ({ ...r }));
const str = (v, max, { min = 0, label = 'Input' } = {}) => {
  if (typeof v !== 'string') v = v == null ? '' : String(v);
  v = v.trim();
  if (v.length < min) throw bad(`${label} wajib diisi`);
  if (v.length > max) throw bad(`${label} maksimal ${max} karakter`);
  return v;
};
const int = (v, min, max, label = 'Angka') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} harus bilangan bulat ${min}–${max}`);
  return n;
};
const safeOptions = (value) => {
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
};
const safeSelectedOptions = (value) => {
  if (typeof value !== 'string') return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
};
const dayStart = (ts) => Math.floor((ts + OFF) / 864e5) * 864e5 - OFF;
const rl = new Map();
function limit(name, max, windowMs) {
  return (req, res, next) => {
    const k = name + ':' + req.ip, t = Date.now();
    const a = (rl.get(k) || []).filter((x) => t - x < windowMs);
    if (a.length >= max) return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' });
    a.push(t); rl.set(k, a);
    if (rl.size > 5000) rl.clear();
    next();
  };
}

async function getSettings() {
  const rows = await q('SELECT key,value FROM settings');
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { name: s.name || 'Senja Space', tagline: s.tagline == null ? 'Cafe Pelajar' : s.tagline, description: s.description == null ? 'Tempat singgah di penghujung hari. Seduh kopi, nikmati langit jingga, dan biarkan waktu melambat' : s.description, address: s.address || '', tax: Number(s.tax) || 0, service: Number(s.service) || 0,
    discount: Math.min(100, Math.max(0, Number(s.discount) || 0)), auto: s.auto === '1', qris_note: s.qris_note || '', qris_image: s.qris_image || '' };
}

/* ---------- auth ---------- */
function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return o;
}
const setSession = (res, token, maxAge) =>
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${isProd ? '; Secure' : ''}`);
const pub = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role });

async function currentUser(req) {
  const t = cookies(req)[COOKIE];
  if (!t || !SECRET) return null;
  let p; try { p = jwt.verify(t, SECRET); } catch { return null; }
  const r = await q('SELECT id,name,username,role,active FROM users WHERE id=?', [p.id]);
  return r[0] && r[0].active ? r[0] : null;
}
const auth = (...roles) => wrap(async (req, res, next) => {
  const u = await currentUser(req);
  if (!u) throw new HttpError(401, 'Silakan login terlebih dahulu');
  if (roles.length && !roles.includes(u.role)) throw new HttpError(403, 'Anda tidak memiliki akses');
  req.user = u; next();
});

app.post('/api/login', limit('login', 15, 600000), wrap(async (req, res) => {
  if (!SECRET) throw new HttpError(500, 'Server belum dikonfigurasi: JWT_SECRET belum diisi');
  const username = str(req.body.username, 40, { min: 1, label: 'Username' });
  const password = str(req.body.password, 100, { min: 1, label: 'Password' });
  const r = await q('SELECT * FROM users WHERE username=?', [username]);
  const u = r[0];
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.active) throw new HttpError(401, 'Username atau password salah');
  setSession(res, jwt.sign({ id: u.id }, SECRET, { expiresIn: '12h' }), 43200);
  res.json({ user: pub(u) });
}));
app.post('/api/logout', (req, res) => { setSession(res, '', 0); res.json({ ok: true }); });
app.get('/api/me', wrap(async (req, res) => { const u = await currentUser(req); res.json({ user: u ? pub(u) : null }); }));
app.post('/api/me/password', limit('pw', 10, 600000), auth(), wrap(async (req, res) => {
  const cur = str(req.body.current, 100, { min: 1, label: 'Password lama' });
  const nxt = str(req.body.next, 72, { min: 8, label: 'Password baru' });
  const r = await q('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
  if (!(await bcrypt.compare(cur, r[0].password_hash))) throw bad('Password lama salah');
  await q('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(nxt, 10), req.user.id]);
  res.json({ ok: true });
}));

/* ---------- order mapper ---------- */
async function loadOrders(where = '', args = [], order = 'ORDER BY o.created_at DESC', lim = 300) {
  const rows = await q(`SELECT o.* FROM orders o ${where} ${order} LIMIT ${Number(lim)}`, args);
  if (!rows.length) return [];
  const ids = rows.map((o) => o.id), ph = ids.map(() => '?').join(',');
  const items = await q(`SELECT * FROM order_items WHERE order_id IN (${ph}) ORDER BY id`, ids);
  const hist = await q(`SELECT * FROM order_status_histories WHERE order_id IN (${ph}) ORDER BY id`, ids);
  return rows.map((o) => ({
    id: o.public_id, code: o.code, table: o.table_no, note: o.note, sub: o.subtotal, tax: o.tax, svc: o.service, total: o.total,
    discount: o.discount_amount, discountPercent: o.discount_percent, orderType: o.order_type, rating: o.rating,
    created: o.created_at, status: o.status, pay: o.pay_status, method: o.method, paidAt: o.paid_at,
    items: items.filter((i) => i.order_id === o.id).map((i) => ({ pid: i.product_id, name: i.name, price: i.price, qty: i.qty, note: i.note, options: safeSelectedOptions(i.options) })),
    history: hist.filter((h) => h.order_id === o.id).map((h) => ({ s: h.status, t: h.at })),
  }));
}

/* ---------- publik ---------- */
app.get('/api/menu', wrap(async (req, res) => {
  const [settings, cats, prods] = await Promise.all([
    getSettings(),
    q('SELECT id,name FROM categories ORDER BY sort,id'),
    q('SELECT * FROM products ORDER BY sort,id'),
  ]);
  res.json({
    settings: { name: settings.name, tagline: settings.tagline, description: settings.description, address: settings.address, tax: settings.tax, service: settings.service, discount: settings.discount, qris_note: settings.qris_note, qris_image: settings.qris_image },
    cats: cats.map((c) => ({ id: c.id, name: c.name })),
    products: prods.map((p) => ({ id: p.id, cat: p.category_id, name: p.name, price: p.price, desc: p.description, emoji: p.emoji, img: !!p.use_image, image: p.image || '', options: safeOptions(p.options), rec: !!p.recommended, stock: Number(p.stock), active: !!p.available, avail: !!p.available && Number(p.stock) > 0 })),
  });
}));

app.post('/api/orders', limit('order', 25, 600000), wrap(async (req, res) => {
  const table = int(req.body.table, 1, 9999, 'Nomor meja');
  const note = str(req.body.note, 200);
  const orderType = req.body.order_type === 'takeaway' ? 'takeaway' : req.body.order_type === 'dine_in' ? 'dine_in' : null;
  if (!orderType) throw bad('Pilih Dine In atau Take Away');
  const method = METHODS.includes(req.body.method) ? req.body.method : 'cash';
  const raw = Array.isArray(req.body.items) ? req.body.items : [];
  if (!raw.length || raw.length > 40) throw bad('Keranjang kosong atau terlalu banyak item');
  if (!(await q('SELECT 1 FROM tables WHERE no=?', [table])).length) throw bad('Meja tidak ditemukan. Pindai ulang QR Code di meja Anda.');
  const ids = [...new Set(raw.map((i) => int(i.pid, 1, 1e9, 'ID menu')))];
  const prods = await q(`SELECT * FROM products WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  const items = raw.map((i) => {
    const p = prods.find((x) => x.id === Number(i.pid));
    if (!p) throw bad('Ada menu yang sudah tidak tersedia');
    if (!p.available || Number(p.stock) <= 0) throw bad(`${p.name} sedang habis`);
    const chosen = i.options;
    if (!Array.isArray(chosen)) throw bad(`Pilih opsi untuk ${p.name}`);
    const selected = {};
    for (const group of safeOptions(p.options)) {
      const selection = chosen.find((x) => x && x.name === group.name);
      const values = Array.isArray(selection && selection.values) ? selection.values : [];
      if (group.type === 'single' && values.length !== 1) throw bad(`Pilih satu opsi ${group.name} untuk ${p.name}`);
      if (group.type === 'multi' && values.length < 1) throw bad(`Pilih minimal satu opsi ${group.name} untuk ${p.name}`);
      if (values.some((v) => !group.choices.includes(v))) throw bad(`Opsi ${group.name} tidak valid`);
      if (group.type === 'single') selected[group.name] = values[0];
      else selected[group.name] = values;
    }
    return { pid: p.id, name: p.name, price: p.price, qty: int(i.qty, 1, 20, 'Jumlah'), note: str(i.note, 120), options: JSON.stringify(selected) };
  });
  const s = await getSettings();
  const sub = items.reduce((a, i) => a + i.price * i.qty, 0);
  const discountAmount = Math.round(sub * s.discount / 100);
  const taxable = sub - discountAmount;
  const tax = Math.round(taxable * s.tax / 100), svc = Math.round(taxable * s.service / 100);
  const now = Date.now(), status = s.auto ? 'confirmed' : 'pending', pay = method === 'qris' ? 'waiting' : 'unpaid';
  for (let attempt = 0; attempt < 6; attempt++) {
    const n = Number((await q('SELECT COUNT(*) AS n FROM orders WHERE created_at>=?', [dayStart(now)]))[0].n) + 1 + attempt;
    const code = 'NB-' + new Date(now + OFF).toISOString().slice(2, 10).replace(/-/g, '') + '-' + String(n).padStart(3, '0');
    const pid = crypto.randomBytes(8).toString('hex');
    const sel = '(SELECT id FROM orders WHERE public_id=?)';
    const st = [{ sql: 'INSERT INTO orders (public_id,code,table_no,note,subtotal,tax,service,total,status,pay_status,method,order_type,discount_percent,discount_amount,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      args: [pid, code, table, note, sub, tax, svc, taxable + tax + svc, status, pay, method, orderType, s.discount, discountAmount, now] }];
    items.forEach((i) => st.push({ sql: `INSERT INTO order_items (order_id,product_id,name,price,qty,note,options) VALUES (${sel},?,?,?,?,?,?)`, args: [pid, i.pid, i.name, i.price, i.qty, i.note, i.options] }));
    st.push({ sql: `INSERT INTO order_status_histories (order_id,status,at,by_user) VALUES (${sel},'pending',?,'pelanggan')`, args: [pid, now] });
    if (status === 'confirmed') st.push({ sql: `INSERT INTO order_status_histories (order_id,status,at,by_user) VALUES (${sel},'confirmed',?,'sistem')`, args: [pid, now] });
    const tx = await db.transaction('write');
    try {
      for (const item of items) {
        const result = await tx.execute({
          sql: 'UPDATE products SET stock=stock-? WHERE id=? AND stock>=? AND available=1',
          args: [item.qty, item.pid, item.qty],
        });
        if (!result.rowsAffected) throw bad(`${item.name} stoknya tidak mencukupi`);
      }
      for (const statement of st) await tx.execute(statement);
      await tx.commit();
    } catch (e) {
      await tx.rollback();
      if (/UNIQUE/i.test(String(e.message)) && attempt < 5) continue;
      throw e;
    }
    return res.status(201).json({ order: (await loadOrders('WHERE o.public_id=?', [pid]))[0] });
  }
  throw new HttpError(500, 'Gagal membuat pesanan, coba lagi');
}));

const PID = /^[a-f0-9]{16}$/;
app.get('/api/track', wrap(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter((x) => PID.test(x)).slice(0, 20);
  if (!ids.length) return res.json({ orders: [] });
  res.json({ orders: await loadOrders(`WHERE o.public_id IN (${ids.map(() => '?').join(',')})`, ids) });
}));
app.post('/api/track/:pid/cancel', limit('cancel', 20, 600000), wrap(async (req, res) => {
  if (!PID.test(req.params.pid)) throw bad('Pesanan tidak valid');
  const o = (await q('SELECT * FROM orders WHERE public_id=?', [req.params.pid]))[0];
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan');
  if (!['pending', 'confirmed'].includes(o.status) || o.pay_status === 'paid') throw bad('Pesanan sudah diproses dan tidak bisa dibatalkan. Hubungi kasir.');
  await setStatus(o, 'cancelled', 'pelanggan');
  res.json({ ok: true });
}));
app.post('/api/track/:pid/rating', limit('rating', 20, 600000), wrap(async (req, res) => {
  if (!PID.test(req.params.pid)) throw bad('Pesanan tidak valid');
  const rating = int(req.body.rating, 1, 5, 'Rating');
  const o = (await q('SELECT * FROM orders WHERE public_id=?', [req.params.pid]))[0];
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan');
  if (o.status !== 'completed') throw bad('Rating hanya tersedia setelah pesanan diterima');
  if (o.rating) throw bad('Pesanan sudah diberi rating');
  await q('UPDATE orders SET rating=?, rated_at=? WHERE id=?', [rating, Date.now(), o.id]);
  res.json({ ok: true, rating });
}));

/* ---------- status & pembayaran ---------- */
async function setStatus(o, to, by) {
  const now = Date.now();
  const tx = await db.transaction('write');
  try {
    const cancelled = to === 'cancelled';
    const result = await tx.execute({
      sql: cancelled
        ? "UPDATE orders SET status='cancelled', pay_status=CASE WHEN pay_status='paid' THEN 'refunded' WHEN pay_status='waiting' THEN 'unpaid' ELSE pay_status END WHERE id=? AND status=?"
        : 'UPDATE orders SET status=? WHERE id=? AND status=?',
      args: cancelled ? [o.id, o.status] : [to, o.id, o.status],
    });
    if (!result.rowsAffected) {
      const current = await tx.execute({ sql: 'SELECT status FROM orders WHERE id=?', args: [o.id] });
      if (cancelled && current.rows[0] && current.rows[0].status === 'cancelled') {
        await tx.commit();
        return;
      }
      throw bad('Status pesanan berubah. Muat ulang sebelum mencoba lagi.');
    }
    if (cancelled) {
      const items = await tx.execute({
        sql: 'SELECT product_id, SUM(qty) AS qty FROM order_items WHERE order_id=? AND product_id IS NOT NULL GROUP BY product_id',
        args: [o.id],
      });
      for (const item of items.rows) {
        await tx.execute({
          sql: 'UPDATE products SET stock=stock+? WHERE id=?',
          args: [Number(item.qty), item.product_id],
        });
      }
    }
    await tx.execute({
      sql: 'INSERT INTO order_status_histories (order_id,status,at,by_user) VALUES (?,?,?,?)',
      args: [o.id, to, now, by],
    });
    await tx.commit();
  } catch (e) {
    await tx.rollback();
    throw e;
  }
}
const NEXT = { pending: ['confirmed'], confirmed: ['preparing'], preparing: ['ready'], ready: ['completed'] };
const ROLE_TO = { cashier: ['confirmed', 'cancelled'], kitchen: ['preparing', 'ready'], waiter: ['completed'] };

app.get('/api/staff/orders', auth(), wrap(async (req, res) => {
  const where = `WHERE (o.created_at>=? OR o.status NOT IN ('completed','cancelled') OR (o.pay_status IN ('unpaid','waiting') AND o.status!='cancelled'))`;
  res.json({ orders: await loadOrders(where, [Date.now() - 3 * 864e5], 'ORDER BY o.created_at DESC', 300) });
}));
app.post('/api/staff/orders/:pid/status', auth(), wrap(async (req, res) => {
  const to = req.body.status;
  if (!STATUSES.includes(to)) throw bad('Status tidak valid');
  const o = (await q('SELECT * FROM orders WHERE public_id=?', [req.params.pid]))[0];
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan');
  if (o.status === to) return res.json({ ok: true });
  if (req.user.role !== 'admin') {
    if (!(ROLE_TO[req.user.role] || []).includes(to)) throw new HttpError(403, 'Peran Anda tidak boleh mengubah ke status ini');
    const okFlow = to === 'cancelled' ? !['completed', 'cancelled'].includes(o.status) : (NEXT[o.status] || []).includes(to);
    if (!okFlow) throw bad('Urutan status tidak valid');
  }
  await setStatus(o, to, req.user.username);
  res.json({ ok: true });
}));
app.post('/api/staff/orders/:pid/pay', auth('cashier', 'admin'), wrap(async (req, res) => {
  const method = METHODS.includes(req.body.method) ? req.body.method : null;
  if (!method) throw bad('Metode pembayaran tidak valid');
  const o = (await q('SELECT * FROM orders WHERE public_id=?', [req.params.pid]))[0];
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan');
  if (o.status === 'cancelled') throw bad('Pesanan sudah dibatalkan');
  if (!['unpaid', 'waiting'].includes(o.pay_status)) throw bad('Pesanan sudah dibayar');
  const now = Date.now(), st = [{ sql: "UPDATE orders SET pay_status='paid', method=?, paid_at=? WHERE id=?", args: [method, now, o.id] }];
  if (o.status === 'pending') {
    st.push({ sql: "UPDATE orders SET status='confirmed' WHERE id=?", args: [o.id] });
    st.push({ sql: "INSERT INTO order_status_histories (order_id,status,at,by_user) VALUES (?,'confirmed',?,?)", args: [o.id, now, req.user.username] });
  }
  await db.batch(st, 'write');
  res.json({ order: (await loadOrders('WHERE o.public_id=?', [o.public_id]))[0] });
}));

/* ---------- admin ---------- */
const admin = auth('admin');
app.get('/api/admin/data', admin, wrap(async (req, res) => {
  res.json({
    tables: (await q('SELECT id,no,seats FROM tables ORDER BY no')),
    users: (await q('SELECT id,name,username,role,active FROM users ORDER BY id')).map((u) => ({ ...u, active: !!u.active })),
  });
}));

const catBody = (b) => ({ name: str(b.name, 40, { min: 1, label: 'Nama kategori' }) });
app.post('/api/admin/categories', admin, wrap(async (req, res) => {
  const d = catBody(req.body);
  await q('INSERT INTO categories (name,sort) VALUES (?,(SELECT COALESCE(MAX(sort),0)+1 FROM categories))', [d.name]);
  res.status(201).json({ ok: true });
}));
app.put('/api/admin/categories/:id', admin, wrap(async (req, res) => { await q('UPDATE categories SET name=? WHERE id=?', [catBody(req.body).name, int(req.params.id, 1, 1e9)]); res.json({ ok: true }); }));
app.delete('/api/admin/categories/:id', admin, wrap(async (req, res) => {
  const id = int(req.params.id, 1, 1e9);
  if (Number((await q('SELECT COUNT(*) AS n FROM products WHERE category_id=?', [id]))[0].n)) throw bad('Kategori masih dipakai oleh menu');
  await q('DELETE FROM categories WHERE id=?', [id]); res.json({ ok: true });
}));

async function prodBody(b) {
  const cat = int(b.cat, 1, 1e9, 'Kategori');
  if (!(await q('SELECT 1 FROM categories WHERE id=?', [cat])).length) throw bad('Kategori tidak ditemukan');
  const image = typeof b.image === 'string' ? b.image : '';
  if (image && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 450000)) throw bad('Gambar menu harus PNG/JPEG/WebP maksimal sekitar 300 KB');
  if (b.options !== undefined && !Array.isArray(b.options)) throw bad('Opsi menu tidak valid');
  const optionInput = Array.isArray(b.options) ? b.options : [];
  if (optionInput.length > 10) throw bad('Maksimal 10 grup opsi');
  const options = optionInput.map((g) => {
    if (!g || typeof g !== 'object' || Array.isArray(g)) throw bad('Grup opsi tidak valid');
    return {
      name: str(g.name, 40, { min: 1, label: 'Nama opsi' }),
      type: g.type === 'multi' ? 'multi' : 'single',
      choices: Array.isArray(g.choices) ? g.choices.map((c) => str(c, 40, { min: 1, label: 'Pilihan opsi' })) : [],
    };
  }).filter((g) => g.choices.length);
  if (options.some((g) => g.choices.length > 20)) throw bad('Maksimal 20 pilihan per grup');
  if (new Set(options.map((g) => g.name.toLowerCase())).size !== options.length) throw bad('Nama grup opsi harus unik');
  if (options.some((g) => new Set(g.choices.map((c) => c.toLowerCase())).size !== g.choices.length)) throw bad('Pilihan dalam grup harus unik');
  return { cat, name: str(b.name, 60, { min: 1, label: 'Nama menu' }), price: int(b.price, 0, 100000000, 'Harga'), desc: str(b.desc, 200),
    emoji: str(b.emoji, 8) || '🍽️', img: b.img ? 1 : 0, rec: b.rec ? 1 : 0, avail: b.avail ? 1 : 0,
    stock: b.stock === undefined ? null : int(b.stock, 0, 100000000, 'Stok'), image, options: JSON.stringify(options) };
}
app.post('/api/admin/products', admin, wrap(async (req, res) => {
  const d = await prodBody(req.body);
  await q('INSERT INTO products (category_id,name,price,description,emoji,use_image,image,options,recommended,available,stock,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(sort),0)+1 FROM products))', [d.cat, d.name, d.price, d.desc, d.emoji, d.img, d.image, d.options, d.rec, d.avail, d.stock === null ? 100 : d.stock]);
  res.status(201).json({ ok: true });
}));
app.put('/api/admin/products/:id', admin, wrap(async (req, res) => {
  const d = await prodBody(req.body);
  const id = int(req.params.id, 1, 1e9);
  if (d.stock === null) {
    await q('UPDATE products SET category_id=?,name=?,price=?,description=?,emoji=?,use_image=?,image=?,options=?,recommended=?,available=? WHERE id=?', [d.cat, d.name, d.price, d.desc, d.emoji, d.img, d.image, d.options, d.rec, d.avail, id]);
  } else {
    await q('UPDATE products SET category_id=?,name=?,price=?,description=?,emoji=?,use_image=?,image=?,options=?,recommended=?,available=?,stock=? WHERE id=?', [d.cat, d.name, d.price, d.desc, d.emoji, d.img, d.image, d.options, d.rec, d.avail, d.stock, id]);
  }
  res.json({ ok: true });
}));
app.patch('/api/admin/products/:id/available', admin, wrap(async (req, res) => { await q('UPDATE products SET available=? WHERE id=?', [req.body.avail ? 1 : 0, int(req.params.id, 1, 1e9)]); res.json({ ok: true }); }));
app.delete('/api/admin/products/:id', admin, wrap(async (req, res) => { await q('DELETE FROM products WHERE id=?', [int(req.params.id, 1, 1e9)]); res.json({ ok: true }); }));

app.post('/api/admin/tables', admin, wrap(async (req, res) => {
  const no = int(req.body.no, 1, 9999, 'Nomor meja'), seats = int(req.body.seats, 1, 50, 'Kursi');
  if ((await q('SELECT 1 FROM tables WHERE no=?', [no])).length) throw bad('Nomor meja sudah ada');
  await q('INSERT INTO tables (no,seats) VALUES (?,?)', [no, seats]); res.status(201).json({ ok: true });
}));
app.delete('/api/admin/tables/:id', admin, wrap(async (req, res) => { await q('DELETE FROM tables WHERE id=?', [int(req.params.id, 1, 1e9)]); res.json({ ok: true }); }));

app.post('/api/admin/users', admin, wrap(async (req, res) => {
  const name = str(req.body.name, 60, { min: 1, label: 'Nama' });
  const username = str(req.body.username, 30, { min: 3, label: 'Username' });
  if (!/^[a-zA-Z0-9_.-]+$/.test(username)) throw bad('Username hanya boleh huruf, angka, titik, minus, garis bawah');
  const password = str(req.body.password, 72, { min: 8, label: 'Password' });
  if (!ROLES.includes(req.body.role)) throw bad('Peran tidak valid');
  if ((await q('SELECT 1 FROM users WHERE username=?', [username])).length) throw bad('Username sudah dipakai');
  await q('INSERT INTO users (name,username,password_hash,role,created_at) VALUES (?,?,?,?,?)', [name, username, await bcrypt.hash(password, 10), req.body.role, Date.now()]);
  res.status(201).json({ ok: true });
}));
app.patch('/api/admin/users/:id', admin, wrap(async (req, res) => {
  const id = int(req.params.id, 1, 1e9), b = req.body, self = id === req.user.id;
  const sets = [], args = [];
  if (b.password !== undefined) { sets.push('password_hash=?'); args.push(await bcrypt.hash(str(b.password, 72, { min: 8, label: 'Password' }), 10)); }
  if (b.name !== undefined) { sets.push('name=?'); args.push(str(b.name, 60, { min: 1, label: 'Nama' })); }
  if (b.role !== undefined) { if (self) throw bad('Tidak bisa mengubah peran akun sendiri'); if (!ROLES.includes(b.role)) throw bad('Peran tidak valid'); sets.push('role=?'); args.push(b.role); }
  if (b.active !== undefined) { if (self) throw bad('Tidak bisa menonaktifkan akun sendiri'); sets.push('active=?'); args.push(b.active ? 1 : 0); }
  if (!sets.length) throw bad('Tidak ada perubahan');
  await q(`UPDATE users SET ${sets.join(',')} WHERE id=?`, [...args, id]); res.json({ ok: true });
}));
app.delete('/api/admin/users/:id', admin, wrap(async (req, res) => {
  const id = int(req.params.id, 1, 1e9);
  if (id === req.user.id) throw bad('Tidak bisa menghapus akun sendiri');
  await q('DELETE FROM users WHERE id=?', [id]); res.json({ ok: true });
}));

app.get('/api/admin/settings', admin, wrap(async (req, res) => res.json({ settings: await getSettings() })));
app.put('/api/admin/settings', admin, wrap(async (req, res) => {
  const b = req.body;
  const img = typeof b.qris_image === 'string' ? b.qris_image : '';
  if (img && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 450000)) throw bad('Gambar QRIS harus PNG/JPEG/WebP maksimal sekitar 300 KB');
  const v = { name: str(b.name, 60, { min: 1, label: 'Nama restoran' }), address: str(b.address, 160), tagline: str(b.tagline, 60), description: str(b.description, 300), tax: String(int(b.tax, 0, 100, 'Pajak')), service: String(int(b.service, 0, 100, 'Layanan')), discount: String(int(b.discount, 0, 100, 'Diskon')),
    auto: b.auto ? '1' : '0', qris_note: str(b.qris_note, 300), qris_image: img };
  await db.batch(Object.entries(v).map(([k, val]) => ({ sql: 'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', args: [k, val] })), 'write');
  res.json({ ok: true });
}));

app.get('/api/admin/overview', admin, wrap(async (req, res) => {
  const t0 = dayStart(Date.now());
  const one = async (sql, a = []) => Number((await q(sql, a))[0].n || 0);
  const [rev, cnt, active, occ, waiting, tables] = await Promise.all([
    one("SELECT COALESCE(SUM(total),0) AS n FROM orders WHERE pay_status='paid' AND paid_at>=?", [t0]),
    one('SELECT COUNT(*) AS n FROM orders WHERE created_at>=?', [t0]),
    one("SELECT COUNT(*) AS n FROM orders WHERE status NOT IN ('completed','cancelled')"),
    one("SELECT COUNT(DISTINCT table_no) AS n FROM orders WHERE status NOT IN ('completed','cancelled')"),
    one("SELECT COUNT(*) AS n FROM orders WHERE pay_status='waiting' AND status!='cancelled'"),
    one('SELECT COUNT(*) AS n FROM tables'),
  ]);
  res.json({ revenueToday: rev, ordersToday: cnt, active, occupied: occ, waiting, tables, recent: await loadOrders('', [], 'ORDER BY o.created_at DESC', 8) });
}));
app.get('/api/admin/transactions', admin, wrap(async (req, res) => res.json({ orders: await loadOrders("WHERE o.pay_status='paid'", [], 'ORDER BY o.paid_at DESC', 100) })));
app.get('/api/admin/report', admin, wrap(async (req, res) => {
  const range = req.query.range === 'all' ? 'all' : req.query.range === '30' ? 30 : 7;
  const from = range === 'all' ? 0 : Date.now() - range * 864e5;
  const paid = await q("SELECT COALESCE(SUM(total),0) AS rev, COUNT(*) AS n FROM orders WHERE pay_status='paid' AND paid_at>=?", [from]);
  const top = await q("SELECT i.name, SUM(i.qty) AS qty FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.pay_status='paid' AND o.paid_at>=? GROUP BY i.name ORDER BY qty DESC LIMIT 6", [from]);
  const meth = await q("SELECT method, SUM(total) AS v FROM orders WHERE pay_status='paid' AND paid_at>=? GROUP BY method", [from]);
  const t0 = dayStart(Date.now()) - 6 * 864e5;
  const rows = await q("SELECT paid_at, total FROM orders WHERE pay_status='paid' AND paid_at>=?", [t0]);
  const days = [];
  for (let k = 0; k < 7; k++) {
    const s = t0 + k * 864e5, d = new Date(s + OFF);
    days.push([`${d.getUTCDate()} ${MON[d.getUTCMonth()]}`, rows.filter((r) => r.paid_at >= s && r.paid_at < s + 864e5).reduce((a, r) => a + r.total, 0)]);
  }
  res.json({ revenue: Number(paid[0].rev), count: Number(paid[0].n), top: top.map((t) => [t.name, Number(t.qty)]),
    methods: Object.fromEntries(meth.map((m) => [m.method, Number(m.v)])), days });
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));
app.use((err, req, res, next) => { // eslint-disable-line
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON tidak valid' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Data terlalu besar' });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server' });
});

module.exports = app;
