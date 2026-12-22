# Senja Space — Cafe Pelajar
Sistem pemesanan restoran berbasis QR Code (Node.js + Express + SQLite/Turso), siap produksi di Vercel.

Pelanggan memindai QR di meja → memilih menu → memesan → melacak status.
Staf (Admin, Kasir, Dapur, Pelayan) memakai dashboard dengan login sungguhan.

## Struktur
```
api/index.js        entry Serverless Function Vercel (semua /api/*)
lib/app.js          seluruh API (auth, order, admin, laporan)
lib/db.js           skema database + data awal (menu contoh, meja 1-10, 4 akun)
public/index.html   seluruh tampilan (pelanggan + dashboard staf)
public/img/cup.png  gambar kopi utama
server.js           server lokal / VPS
scripts/            create-user.js, smoke-test.js
vercel.json         routing + header keamanan
```

## Menjalankan di komputer sendiri
Butuh Node.js 20+.
```bash
npm install
export JWT_SECRET="isi-string-acak-panjang"     # Windows PowerShell: $env:JWT_SECRET="..."
npm start                                       # http://localhost:3000
```
Tanpa `TURSO_DATABASE_URL`, data disimpan di file `local.db`.
Buka `http://localhost:3000/?meja=1` untuk mencoba sebagai pelanggan di Meja 1, dan `http://localhost:3000/#login` untuk staf.

## Hosting di Vercel (langkah demi langkah)

Vercel bersifat serverless sehingga file SQLite tidak bisa disimpan permanen di sana.
Karena itu database memakai **Turso** (SQLite di cloud, ada paket gratis). Kodenya sama persis.

### 1. Buat database di Turso
1. Daftar di https://turso.tech lalu buat database baru, mis. `senja-space`. Pilih lokasi Singapore (terdekat dengan Indonesia).
2. Ambil dua nilai dari halaman database:
   - **Database URL**, bentuknya `libsql://senja-space-namaanda.turso.io`
   - **Auth Token**: buat lewat tombol *Create Token* (izin read & write).

   (Via terminal: `turso db create senja-space`, `turso db show senja-space --url`, `turso db tokens create senja-space`.)

### 2. Unggah kode ke GitHub
```bash
git init
git add .
git commit -m "Senja Space v1"
git branch -M main
git remote add origin https://github.com/USERNAME/senja-space.git   # buat repo PRIVATE dulu di github.com
git push -u origin main
```
File `.gitignore` sudah mencegah `node_modules`, `.env`, dan `local.db` ikut terunggah.

### 3. Deploy di Vercel
1. Masuk https://vercel.com → **Add New… → Project** → import repo `senja-space`.
2. **Framework Preset: Other**. Biarkan Build Command dan Output Directory kosong.
3. Buka **Environment Variables**, isi:

   | Nama | Nilai |
   |---|---|
   | `JWT_SECRET` | string acak panjang. Buat dengan: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
   | `TURSO_DATABASE_URL` | URL dari langkah 1 |
   | `TURSO_AUTH_TOKEN` | token dari langkah 1 |
   | `TZ_OFFSET_HOURS` | `7` (WIB; 8 untuk WITA, 9 untuk WIT) |
4. Klik **Deploy**. Setelah selesai, buka **Settings → Functions → Function Region** dan pilih **Singapore (sin1)** agar respons cepat, lalu redeploy.

Alternatif tanpa GitHub: `npm i -g vercel`, jalankan `vercel` lalu `vercel --prod` di folder proyek (set env var lewat dashboard).

### 4. Pemakaian pertama
1. Buka `https://domain-anda.vercel.app/api/menu` satu kali. Permintaan pertama otomatis membuat tabel dan 4 akun awal (admin, kasir, dapur, pelayan).
2. Masuk di `https://domain-anda.vercel.app/#login` dengan akun admin, lalu **segera ganti semua password**:
   tombol *Ganti password* (akun sendiri) dan *Pengguna → Reset password* (akun lain).
3. Di **Pengaturan**: isi alamat, pajak, layanan, unggah gambar QRIS restoran.
4. Di **Menu**: sesuaikan menu contoh dengan menu asli (harga, opsi pilihan, stok, ketersediaan, rekomendasi). Menu yang sudah ada saat pembaruan stok ini mendapat stok awal 100; sistem mengurangi stok saat pesanan dibuat dan mengembalikannya otomatis saat dibatalkan. Jumlah di keranjang dibatasi stok tersedia, lalu tetap divalidasi ulang saat pesanan dikirim.
5. Di **Meja & QR**: sesuaikan jumlah meja → **Cetak semua QR** → tempel di masing-masing meja.

> Penting: buka halaman admin lewat **domain final** sebelum mencetak QR, karena isi QR mengikuti alamat yang sedang dibuka.
> Jangan mencetak QR dari alamat preview (`...-git-...vercel.app`).

### 5. Domain sendiri (opsional)
Vercel → Project → **Settings → Domains** → tambahkan domain, lalu atur DNS sesuai petunjuk Vercel. HTTPS otomatis.
Setelah domain berganti, **cetak ulang QR**.

## Alur kerja harian
| Peran | Tugas |
|---|---|
| Pelanggan | Pindai QR → pilih menu → Pesan → pantau status. Bayar di kasir (tunai/kartu) atau QRIS. |
| Kasir | Konfirmasi pesanan (bila konfirmasi otomatis dimatikan), terima/verifikasi pembayaran, cetak struk. |
| Dapur | Mulai siapkan → tandai siap. |
| Pelayan | Antar pesanan → tandai sudah diantar. |
| Admin | Menu, kategori, meja & QR, akun pegawai, laporan, pengaturan, ubah status apa pun. |

Dashboard memperbarui data otomatis tiap 5 detik. Notifikasi suara belum ada; toast "Pesanan baru masuk" muncul di layar dapur.

## Operasional
- **Reset password admin yang terlupa** (jalankan di komputer Anda dengan variabel Turso terisi):
  ```bash
  TURSO_DATABASE_URL=libsql://... TURSO_AUTH_TOKEN=... npm run create-user -- admin "Admin Utama" admin PasswordBaru123
  ```
- **Backup**: `turso db shell senja-space .dump > backup.sql` (lakukan rutin, mis. mingguan).
- **Uji otomatis** setelah perubahan: jalankan server lalu `BASE=http://localhost:3000 NB_ADMIN=… NB_KASIR=… NB_DAPUR=… NB_PELAYAN=… npm test`. Uji ini menambah lalu menghapus data uji.

## Keamanan yang sudah diterapkan
- Password di-hash bcrypt; sesi memakai cookie `HttpOnly`, `SameSite=Lax`, `Secure` (di produksi), kedaluwarsa 12 jam.
- Harga dan total dihitung ulang di server; harga dari browser diabaikan.
- Hak akses per peran dicek di server (dapur tidak bisa menerima pembayaran, kasir tidak bisa membuka API admin, dst.), urutan status pesanan dijaga.
- Pembatasan percobaan login dan pembuatan pesanan, validasi semua input, header keamanan + CSP, proteksi CSRF (permintaan ubah-data wajib JSON).
- Pelanggan hanya bisa melihat pesanan miliknya (ID acak 64-bit tersimpan di perangkatnya).

## Batasan yang perlu diketahui
- **Pembayaran QRIS masih manual**: pelanggan membayar ke QRIS restoran, kasir memverifikasi. Pembayaran otomatis (Midtrans/Xendit) belum diintegrasikan.
- Pembatasan percobaan (rate limit) disimpan di memori fungsi, jadi bersifat "sebisanya" di lingkungan serverless.
- Real-time memakai polling 5 detik, bukan WebSocket.
- Paket **Hobby** Vercel menurut ketentuannya diperuntukkan penggunaan pribadi/non-komersial. Untuk usaha yang berjualan, periksa ketentuan terbaru Vercel; kemungkinan perlu paket Pro. Alternatifnya, aplikasi yang sama bisa dijalankan di VPS (`npm start` + PM2 + Nginx) karena `server.js` sudah tersedia.
