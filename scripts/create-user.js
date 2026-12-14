// Membuat/mereset akun dari terminal:  npm run create-user -- username "Nama" role password
// role: admin | cashier | kitchen | waiter
const bcrypt = require('bcryptjs');
const { db, init } = require('../lib/db');
(async () => {
  const [username, name, role, password] = process.argv.slice(2);
  if (!username || !name || !role || !password || password.length < 8) { console.log('Pemakaian: npm run create-user -- username "Nama" role password(min 8)'); process.exit(1); }
  await init();
  const h = await bcrypt.hash(password, 10);
  await db.execute({ sql: 'INSERT INTO users (name,username,password_hash,role,created_at) VALUES (?,?,?,?,?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash, name=excluded.name, role=excluded.role, active=1', args: [name, username, h, role, Date.now()] });
  console.log('Akun disimpan:', username, role);
})().catch((e) => { console.error(e.message); process.exit(1); });
