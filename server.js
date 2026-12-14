// Server lokal / VPS: menyajikan folder public + API.
const path = require('path');
const express = require('express');
const app = require('./lib/app');
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const root = express();
root.use((req, res, next) => { if (!req.path.startsWith('/api')) res.setHeader('Content-Security-Policy', CSP); next(); });
root.use(app);
root.use(express.static(path.join(__dirname, 'public')));
const port = process.env.PORT || 3000;
root.listen(port, () => console.log(`Senja Space berjalan di http://localhost:${port}`));
