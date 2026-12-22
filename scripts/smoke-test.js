// Uji alur end-to-end terhadap server yang sedang berjalan.
// Pemakaian: BASE=http://localhost:3000 NB_ADMIN=.. NB_KASIR=.. NB_DAPUR=.. NB_PELAYAN=.. npm test
const BASE = process.env.BASE || 'http://localhost:3000';
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
async function client(user, pw) {
  let cookie = '';
  const call = async (method, path, body, raw) => {
    const r = await fetch(BASE + path, { method, headers: { ...(raw ? { 'content-type': 'text/plain' } : body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body !== undefined ? (raw ? body : JSON.stringify(body)) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let j = null; try { j = await r.json(); } catch {}
    return { s: r.status, j };
  };
  if (user) { const r = await call('POST', '/api/login', { username: user, password: pw }); if (r.s !== 200) throw new Error('login gagal ' + user + ' ' + r.s); }
  return call.bind(null) && Object.assign(call, {});
}
(async () => {
  const E = process.env;
  const guest = await client();
  const menu = (await guest('GET', '/api/menu')).j;
  ok(menu.products.length > 0, 'menu publik tampil');
  const p1 = menu.products[2], p2 = menu.products[9], p1Stock = p1.stock;
  let r = await guest('POST', '/api/orders', { table: 999, order_type: 'dine_in', items: [{ pid: p1.id, qty: 1, options: [{ name: 'Suhu', values: ['Dingin'] }] }] }); ok(r.s === 400, 'meja tidak ada ditolak');
  r = await guest('POST', '/api/orders', { table: 5, order_type: 'dine_in', items: [{ pid: p1.id, qty: 0, options: [{ name: 'Suhu', values: ['Dingin'] }] }] }); ok(r.s === 400, 'qty 0 ditolak');
  r = await guest('POST', '/api/orders', 'x=1', true); ok(r.s === 415, 'content-type non-JSON ditolak (CSRF)');
  r = await guest('POST', '/api/orders', { table: 5, order_type: 'dine_in', note: 'cepat', method: 'qris', items: [{ pid: p1.id, qty: 2, note: 'less sugar', price: 1, options: [{ name: 'Suhu', values: ['Dingin'] }] }, { pid: p2.id, qty: 1, options: [{ name: 'Pedas', values: ['Tidak Pedas'] }] }] });
  ok(r.s === 201, 'pesanan dibuat'); const o = r.j.order;
  r = await guest('GET', '/api/menu'); ok(r.j.products.find((x) => x.id === p1.id).stock === p1Stock - 2, 'stok otomatis berkurang sesuai jumlah pesanan');
  ok(o.sub === p1.price * 2 + p2.price, 'harga dihitung server (harga dari klien diabaikan)');
  ok(o.total === o.sub + o.tax + o.svc && o.status === 'confirmed' && o.pay === 'waiting', 'total, auto-konfirmasi, QRIS=menunggu verifikasi');
  r = await guest('GET', '/api/track?ids=' + o.id); ok(r.j.orders.length === 1, 'pelanggan bisa melacak pesanan lewat id');
  r = await guest('GET', '/api/staff/orders'); ok(r.s === 401, 'daftar staf butuh login');
  r = await guest('GET', '/api/admin/data'); ok(r.s === 401, 'admin API butuh login');
  const dapur = await client('dapur', E.NB_DAPUR), kasir = await client('kasir', E.NB_KASIR), pel = await client('pelayan', E.NB_PELAYAN), adm = await client('admin', E.NB_ADMIN);
  r = await adm('POST', '/api/admin/products', { cat: 1, name: 'Menu Stok Uji', price: 1000, desc: '', emoji: '☕', avail: true, stock: 1, options: [] }); ok(r.s === 201, 'admin: tambah menu dengan stok terbatas');
  r = await guest('GET', '/api/menu'); const stockProduct = r.j.products.find((x) => x.name === 'Menu Stok Uji');
  r = await adm('PUT', '/api/admin/products/' + stockProduct.id, { cat: 1, name: stockProduct.name, price: 1000, desc: 'Perubahan tanpa stok', emoji: '☕', avail: true, options: [] });
  r = await guest('GET', '/api/menu'); ok(r.j.products.find((x) => x.id === stockProduct.id).stock === 1, 'perubahan menu tanpa mengubah stok tidak mereset jumlah stok');
  r = await guest('POST', '/api/orders', { table: 5, order_type: 'dine_in', items: [{ pid: stockProduct.id, qty: 2, options: [] }] }); ok(r.s === 400, 'stok tidak cukup ditolak');
  r = await guest('GET', '/api/menu'); ok(r.j.products.find((x) => x.id === stockProduct.id).stock === 1, 'stok tidak berubah setelah pesanan ditolak');
  r = await guest('POST', '/api/orders', { table: 5, order_type: 'takeaway', items: [{ pid: stockProduct.id, qty: 1, options: [] }] }); ok(r.s === 201 && r.j.order.items[0].qty === 1, 'pesanan terakhir berhasil menggunakan stok tersisa');
  r = await guest('GET', '/api/menu'); ok(r.j.products.find((x) => x.id === stockProduct.id).stock === 0 && !r.j.products.find((x) => x.id === stockProduct.id).avail, 'stok habis menonaktifkan menu otomatis');
  r = await adm('DELETE', '/api/admin/products/' + stockProduct.id, {}); ok(r.s === 200, 'admin: hapus menu stok uji');
  r = await dapur('POST', `/api/staff/orders/${o.id}/status`, { status: 'completed' }); ok(r.s === 403, 'dapur tidak boleh menyelesaikan pesanan');
  r = await dapur('POST', `/api/staff/orders/${o.id}/status`, { status: 'ready' }); ok(r.s === 400, 'urutan status dijaga (tidak boleh lompat)');
  r = await dapur('POST', `/api/staff/orders/${o.id}/status`, { status: 'preparing' }); ok(r.s === 200, 'dapur: disiapkan');
  r = await guest('POST', `/api/track/${o.id}/cancel`, {}); ok(r.s === 400, 'pelanggan tak bisa batal setelah disiapkan');
  r = await dapur('POST', `/api/staff/orders/${o.id}/status`, { status: 'ready' }); ok(r.s === 200, 'dapur: siap');
  r = await dapur('POST', `/api/staff/orders/${o.id}/pay`, { method: 'cash' }); ok(r.s === 403, 'dapur tidak boleh menerima pembayaran');
  r = await kasir('POST', `/api/staff/orders/${o.id}/pay`, { method: 'qris' }); ok(r.s === 200 && r.j.order.pay === 'paid', 'kasir: verifikasi bayar');
  r = await kasir('POST', `/api/staff/orders/${o.id}/pay`, { method: 'qris' }); ok(r.s === 400, 'bayar dua kali ditolak');
  r = await pel('POST', `/api/staff/orders/${o.id}/status`, { status: 'completed' }); ok(r.s === 200, 'pelayan: diantar');
  r = await guest('POST', `/api/track/${o.id}/rating`, { rating: 5 }); ok(r.s === 200 && r.j.rating === 5, 'pelanggan memberi rating setelah pesanan diterima');
  r = await guest('POST', `/api/track/${o.id}/rating`, { rating: 4 }); ok(r.s === 400, 'rating pesanan hanya boleh sekali');
  r = await kasir('GET', '/api/admin/data'); ok(r.s === 403, 'kasir tidak bisa buka API admin');
  r = await adm('GET', '/api/admin/overview'); ok(r.s === 200 && r.j.revenueToday >= o.total, 'ringkasan admin memuat pendapatan hari ini');
  r = await adm('GET', '/api/admin/report?range=7'); ok(r.s === 200 && r.j.count >= 1 && r.j.days.length === 7, 'laporan 7 hari');
  r = await adm('GET', '/api/admin/transactions'); ok(r.j.orders.some((x) => x.id === o.id), 'transaksi tercatat');
  // pesanan kedua: batal oleh pelanggan lalu refund oleh admin
  r = await guest('POST', '/api/orders', { table: 2, order_type: 'takeaway', items: [{ pid: p1.id, qty: 1, options: [{ name: 'Suhu', values: ['Panas'] }] }] }); const o2 = r.j.order;
  r = await guest('GET', '/api/menu'); const stockBeforeCancel = r.j.products.find((x) => x.id === p1.id).stock;
  r = await guest('POST', `/api/track/${o2.id}/cancel`, {}); ok(r.s === 200, 'pelanggan membatalkan pesanan miliknya');
  r = await guest('GET', '/api/menu'); ok(r.j.products.find((x) => x.id === p1.id).stock === stockBeforeCancel + 1, 'stok dikembalikan setelah pesanan dibatalkan');
  r = await kasir('POST', `/api/staff/orders/${o2.id}/status`, { status: 'cancelled' }); ok(r.s === 200, 'pembatalan pesanan yang sama idempoten');
  r = await guest('GET', '/api/menu'); ok(r.j.products.find((x) => x.id === p1.id).stock === stockBeforeCancel + 1, 'stok tidak dikembalikan dua kali');
  const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  r = await adm('POST', '/api/admin/products', { cat: 1, name: 'Menu Uji Jahat', price: 12345, desc: 'x', emoji: '☕', img: true, avail: true, image: 'data:text/html;base64,PHNjcmlwdD4=' }); ok(r.s === 400, 'admin: gambar menu non-gambar ditolak');
  r = await adm('POST', '/api/admin/products', { cat: 1, name: 'Menu Uji', price: 12345, desc: 'x', emoji: '☕', img: true, avail: true, image: IMG }); ok(r.s === 201, 'admin: tambah menu dengan gambar');
  r = await guest('GET', '/api/menu'); ok((r.j.products.find((x) => x.name === 'Menu Uji') || {}).image === IMG, 'gambar menu tampil di menu publik');
  r = await adm('POST', '/api/admin/users', { name: 'Uji', username: 'uji.user', password: 'pass12345', role: 'cashier' }); ok(r.s === 201, 'admin: tambah akun');
  const uji = await client('uji.user', 'pass12345'); ok(!!uji, 'akun baru bisa login');
  r = await uji('POST', '/api/me/password', { current: 'pass12345', next: 'baru123456' }); ok(r.s === 200, 'ganti password sendiri');
  r = await adm('GET', '/api/admin/data'); const u = r.j.users.find((x) => x.username === 'uji.user');
  r = await adm('DELETE', '/api/admin/users/' + u.id, {}); ok(r.s === 200, 'admin: hapus akun uji');
  r = await adm('GET', '/api/menu'); const t = r.j.products.find((x) => x.name === 'Menu Uji'); r = await adm('DELETE', '/api/admin/products/' + t.id, {}); ok(r.s === 200, 'admin: hapus menu uji');
  console.log(`\n${pass} lulus, ${fail} gagal`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
