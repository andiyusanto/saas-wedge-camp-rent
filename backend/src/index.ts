import 'dotenv/config';
import { Agent, setGlobalDispatcher } from 'undici';
import express from 'express';
import cors from 'cors';
import availabilityRouter from './routes/availability.js';
import bookingsRouter from './routes/bookings.js';
import trackingsRouter from './routes/trackings.js';
import teamRouter from './routes/team.js';
import uploadsRouter from './routes/uploads.js';
import itemsRouter from './routes/items.js';
import demoRouter from './routes/demo.js';
import etalaseRouter from './routes/etalase.js';
import { warmUpShareCard } from './lib/shareCard.js';
import bookingRequestsRouter from './routes/bookingRequests.js';
import bookingRequestsPendingRouter from './routes/bookingRequestsPending.js';
import pushRouter from './routes/push.js';
import pricingRouter from './routes/pricing.js';
import referralsRouter from './routes/referrals.js';
import adminConfigRouter from './routes/adminConfig.js';
import salesRouter from './routes/sales.js';
import { requestMetricsMiddleware, startRequestMetricsLogger } from './lib/requestMetrics.js';

// Node global fetch (dipakai @supabase/supabase-js) nyimpen koneksi
// keep-alive lebih lama dari idle timeout sisi Supabase/Cloudflare — begitu
// dipakai lagi setelah nganggur sebentar, socket-nya sudah ditutup di
// ujung sana tapi undici masih coba pakai ("TypeError: fetch failed" /
// "other side closed"). Set keep-alive timeout lebih pendek dari idle
// timeout remote-nya supaya socket basi dibuang duluan, bukan dipakai ulang.
setGlobalDispatcher(new Agent({ keepAliveTimeout: 4_000, keepAliveMaxTimeout: 10_000 }));

const app = express();
const port = process.env.PORT ?? 3001;

// Render (dan platform PaaS lain) selalu ada di belakang reverse proxy —
// tanpa ini req.protocol selalu 'http' meski client aslinya akses lewat
// https, yang bikin canonical/og:url di routes/etalase.ts salah kalau
// PUBLIC_BASE_URL tidak diisi manual.
app.set('trust proxy', 1);

app.use(cors({ origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173' }));
// Default 100kb terlalu kecil buat foto ter-resize (base64 nambah ~33%
// ukurannya) — lihat routes/uploads.ts.
app.use(express.json({ limit: '8mb' }));
// Brief biaya 26 Des 2026 (poin 6B) -- dipasang SEBELUM semua router
// supaya res.on('finish') di dalamnya menangkap SETIAP request yang
// benar-benar masuk (termasuk yang 404), lihat lib/requestMetrics.ts.
app.use(requestMetricsMiddleware);
startRequestMetricsLogger();

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api', availabilityRouter);
app.use('/api', bookingsRouter);
app.use('/api', trackingsRouter);
app.use('/api', teamRouter);
app.use('/api', uploadsRouter);
app.use('/api', itemsRouter);
app.use('/api', demoRouter);
app.use('/api', bookingRequestsRouter);
app.use('/api', bookingRequestsPendingRouter);
app.use('/api', pushRouter);
app.use('/api', pricingRouter);
app.use('/api', referralsRouter);
app.use('/api', adminConfigRouter);
app.use('/api', salesRouter);
// Bukan di bawah /api — ini halaman HTML publik (/toko/{slug}), bukan
// endpoint JSON, lihat komentar arsitektur di routes/etalase.ts.
app.use(etalaseRouter);

app.listen(port, () => {
  warmUpShareCard();
  console.log(`Backend jalan di http://localhost:${port}`);
});
