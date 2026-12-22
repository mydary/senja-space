// Koneksi database (libSQL/SQLite), skema, dan data awal.
const url = process.env.TURSO_DATABASE_URL || 'file:local.db';
const { createClient } = url.startsWith('file:') ? require('@libsql/client') : require('@libsql/client/web');
const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','cashier','kitchen','waiter')),
    active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL,
    description TEXT NOT NULL DEFAULT '', emoji TEXT NOT NULL DEFAULT '🍽️', use_image INTEGER NOT NULL DEFAULT 0,
    image TEXT NOT NULL DEFAULT '', options TEXT NOT NULL DEFAULT '[]',
    recommended INTEGER NOT NULL DEFAULT 0, available INTEGER NOT NULL DEFAULT 1, stock INTEGER NOT NULL DEFAULT 100, sort INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS tables (id INTEGER PRIMARY KEY AUTOINCREMENT, no INTEGER NOT NULL UNIQUE, seats INTEGER NOT NULL DEFAULT 2)`,
  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, table_no INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '', subtotal INTEGER NOT NULL, tax INTEGER NOT NULL, service INTEGER NOT NULL, total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', pay_status TEXT NOT NULL DEFAULT 'unpaid', method TEXT, paid_at INTEGER,
    order_type TEXT NOT NULL DEFAULT 'dine_in', rating INTEGER, rated_at INTEGER, discount_percent INTEGER NOT NULL DEFAULT 0, discount_amount INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, product_id INTEGER, name TEXT NOT NULL,
    price INTEGER NOT NULL, qty INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', options TEXT NOT NULL DEFAULT '[]')`,
  `CREATE TABLE IF NOT EXISTS order_status_histories (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, by_user TEXT)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, pay_status)`,
  `CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_hist_order ON order_status_histories(order_id)`,
];

// Hash bcrypt dari kata sandi awal. Segera ganti setelah login pertama.
const SEED_USERS = [
  ['Admin Utama', 'admin', '$2a$10$6WAVSKIWcnPk.HMKMjUGu.xyjteF1c.ztxEWbgppTh6qPjxAzK8DG', 'admin'],
  ['Kasir', 'kasir', '$2a$10$yM.L0TZAef/OT5Qq7RoiI.xBCtTHrqLU7Y4u/ZmLvljnco1sJreKi', 'cashier'],
  ['Dapur', 'dapur', '$2a$10$SjGYow1nE3fqN0.obp37d.lCuK/QWzjDi8IkV5J/BUYpGJHe8hPzW', 'kitchen'],
  ['Pelayan', 'pelayan', '$2a$10$Wqhtr/S.kxAbYrCgEI7ZfOGvyuOsJB2l4yO3LEyB7wd6fz2DGm4ra', 'waiter'],
];
const SEED_CATS = ['Kopi', 'Non-Kopi', 'Makanan Berat', 'Camilan', 'Dessert'];
// [kategori(1-based), nama, harga, emoji, deskripsi, rekomendasi]
const SEED_PRODUCTS = [
  [1, 'Espresso', 18000, '☕', 'Shot tunggal biji pilihan, pekat dan wangi.', 0],
  [1, 'Americano', 22000, '☕', 'Espresso dengan air panas, ringan dan bersih.', 0],
  [1, 'Kopi Susu Signature', 26000, '🥛', 'Signature: espresso, susu segar, gula aren.', 1],
  [1, 'Cappuccino', 28000, '☕', 'Espresso, susu steam, foam tebal.', 1],
  [1, 'Caramel Latte', 30000, '🍮', 'Latte lembut dengan saus karamel.', 1],
  [2, 'Matcha Latte', 29000, '🍵', 'Matcha Jepang dengan susu creamy.', 1],
  [2, 'Cokelat Panas', 25000, '🍫', 'Cokelat pekat, hangat dan manis.', 0],
  [2, 'Es Teh Lemon', 16000, '🍋', 'Teh segar dengan perasan lemon.', 0],
  [2, 'Jus Jeruk', 20000, '🍊', 'Jeruk peras tanpa gula tambahan.', 0],
  [3, 'Nasi Goreng Spesial', 35000, '🍛', 'Nasi goreng rempah, telur mata sapi, kerupuk.', 1],
  [3, 'Mie Goreng Spesial', 33000, '🍜', 'Mie goreng, sayur, ayam suwir dan telur.', 0],
  [3, 'Chicken Katsu Rice', 38000, '🍗', 'Ayam katsu renyah, nasi, saus katsu.', 0],
  [4, 'Kentang Goreng', 22000, '🍟', 'Kentang renyah dengan saus sambal.', 0],
  [4, 'Roti Bakar Cokelat', 20000, '🍞', 'Roti tebal, cokelat dan keju parut.', 0],
  [4, 'Pisang Goreng', 18000, '🍌', 'Pisang kepok goreng, taburan gula.', 0],
  [5, 'Tiramisu Slice', 32000, '🍰', 'Lapisan kopi dan krim mascarpone.', 1],
  [5, 'Es Krim Vanila', 19000, '🍨', 'Dua scoop es krim vanila.', 0],
];
const SEED_SETTINGS = { name: 'Senja Space', tagline: 'Cafe Pelajar', description: 'Tempat singgah di penghujung hari. Seduh kopi, nikmati langit jingga, dan biarkan waktu melambat', address: 'Alamat restoran Anda', tax: '10', service: '5', discount: '0', auto: '1', qris_note: '', qris_image: '' };

async function seedIfEmpty() {
  const r = await db.execute('SELECT COUNT(*) AS n FROM users');
  if (Number(r.rows[0].n) > 0) return;
  const now = Date.now();
  const st = [];
  for (const [name, username, hash, role] of SEED_USERS)
    st.push({ sql: 'INSERT OR IGNORE INTO users (name,username,password_hash,role,created_at) VALUES (?,?,?,?,?)', args: [name, username, hash, role, now] });
  const c = await db.execute('SELECT COUNT(*) AS n FROM categories');
  if (Number(c.rows[0].n) === 0) {
    SEED_CATS.forEach((n, i) => st.push({ sql: 'INSERT INTO categories (name,sort) VALUES (?,?)', args: [n, i] }));
    SEED_PRODUCTS.forEach((p, i) => {
      const options = p[0] === 1 || p[0] === 2
        ? [{ name: 'Suhu', type: 'single', choices: ['Panas', 'Dingin'] }]
        : p[0] === 3
          ? [{ name: 'Pedas', type: 'single', choices: ['Pedas', 'Tidak Pedas'] }]
          : p[0] === 4
            ? [{ name: 'Rasa', type: 'single', choices: ['Keju', 'Coklat'] }]
            : [];
      st.push({ sql: 'INSERT INTO products (category_id,name,price,emoji,description,recommended,use_image,options,sort) VALUES (?,?,?,?,?,?,?,?,?)', args: [p[0], p[1], p[2], p[3], p[4], p[5], p[0] === 1 ? 1 : 0, JSON.stringify(options), i] });
    });
    for (let i = 1; i <= 10; i++) st.push({ sql: 'INSERT OR IGNORE INTO tables (no,seats) VALUES (?,?)', args: [i, i <= 6 ? 2 : 4] });
    for (const [k, v] of Object.entries(SEED_SETTINGS)) st.push({ sql: 'INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)', args: [k, v] });
  }
  await db.batch(st, 'write');
}

let ready = null;
function init() {
  if (!ready) ready = (async () => {
    await db.batch(SCHEMA, 'write');
    // Migrasi DB lama: tambahkan kolom image bila tabel products sudah terlanjur dibuat tanpa kolom itu.
    try { await db.execute("ALTER TABLE products ADD COLUMN image TEXT NOT NULL DEFAULT ''"); }
    catch (e) { if (!/duplicate|already exists/i.test(String((e && e.message) || e))) throw e; }
    try { await db.execute("ALTER TABLE products ADD COLUMN options TEXT NOT NULL DEFAULT '[]'"); }
    catch (e) { if (!/duplicate|already exists/i.test(String((e && e.message) || e))) throw e; }
    try { await db.execute('ALTER TABLE products ADD COLUMN stock INTEGER NOT NULL DEFAULT 100'); }
    catch (e) { if (!/duplicate|already exists/i.test(String((e && e.message) || e))) throw e; }
    const migrations = [
      "ALTER TABLE order_items ADD COLUMN options TEXT NOT NULL DEFAULT '[]'",
      "ALTER TABLE orders ADD COLUMN order_type TEXT NOT NULL DEFAULT 'dine_in'",
      'ALTER TABLE orders ADD COLUMN rating INTEGER',
      'ALTER TABLE orders ADD COLUMN rated_at INTEGER',
      'ALTER TABLE orders ADD COLUMN discount_percent INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE orders ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0',
    ];
    for (const sql of migrations) {
      try { await db.execute(sql); }
      catch (e) { if (!/duplicate|already exists/i.test(String((e && e.message) || e))) throw e; }
    }
    await db.execute("INSERT OR IGNORE INTO settings (key,value) VALUES ('discount','0')");
    await db.execute({
      sql: "UPDATE products SET options=? WHERE options='[]' AND category_id IN (1,2)",
      args: [JSON.stringify([{ name: 'Suhu', type: 'single', choices: ['Panas', 'Dingin'] }])],
    });
    await db.execute({
      sql: "UPDATE products SET options=? WHERE options='[]' AND category_id=3",
      args: [JSON.stringify([{ name: 'Pedas', type: 'single', choices: ['Pedas', 'Tidak Pedas'] }])],
    });
    await db.execute({
      sql: "UPDATE products SET options=? WHERE options='[]' AND category_id=4",
      args: [JSON.stringify([{ name: 'Rasa', type: 'single', choices: ['Keju', 'Coklat'] }])],
    });
    await seedIfEmpty();
  })().catch(e => { ready = null; throw e; });
  return ready;
}

module.exports = { db, init };
