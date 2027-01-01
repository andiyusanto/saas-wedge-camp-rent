import { Router } from 'express';
import { createRequestClient } from '../lib/supabaseClient.js';
import { SELECT_FIELDS } from '../lib/bookingRequestsPendingFields.js';
import { getCachedTrackingsBusinessData } from '../lib/trackingsBusinessCache.js';
import { getCachedPendingBusinessId, setCachedPendingBusinessId } from '../lib/bookingRequestsPendingBusinessIdCache.js';

const router = Router();

// Optimasi log tahap 2b (brief biaya Log Ingestion Supabase, 1 Jan 2027)
// -- query ini SEBELUMNYA dijalankan LANGSUNG dari browser lewat
// supabase-js (useBookingRequests.ts), dipoll tiap 180 detik. Query
// SELECT-nya menyisipkan `expires_at=gt.<timestamp SAAT ITU>` di query
// string, yang SELALU beda tiap panggilan -- ini membuat cache preflight
// CORS browser (Access-Control-Max-Age Supabase sudah benar, 3600 detik)
// TIDAK PERNAH bisa dipakai, karena cache preflight di-key per URL
// PERSIS termasuk query string. Akibatnya tiap panggilan browser->Supabase
// kena SATU OPTIONS tambahan (preflight baru), dibuktikan lewat CDP
// Network domain (Playwright biasa tidak menampilkan OPTIONS preflight
// sama sekali di page.on('request')).
//
// Panggilan server-ke-server (Express->Supabase) TIDAK PERNAH kena CORS/
// preflight sama sekali (itu konsep khusus browser) -- jadi memindahkan
// query ini ke sini MENGHILANGKAN OPTIONS-nya TOTAL, bukan cuma
// mengurangi. Interval polling (180 detik) dan semua pemicu refresh sah
// (mount, tab kembali visible, window focus, pasca aksi Konfirmasi/
// Tolak) TIDAK disentuh -- itu logic React di useBookingRequests.ts,
// cuma SUMBER datanya yang pindah dari supabase-js langsung ke endpoint
// ini. checkStillConfirmable()/fetchHistoricalRequests() SENGAJA TIDAK
// dipindah (keputusan koordinator 1 Jan 2027, di luar scope) -- dua
// fungsi itu dipicu klik, bukan polling, jadi tidak ikut membebani
// jumlah request seperti query ini.
//
router.get('/booking-requests/pending', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const supabase = createRequestClient(req);
  const authHeader = req.headers.authorization;

  // Business_id TIDAK PERNAH dipercaya dari client (query param/header) --
  // diresolve lewat RLS (pola PERSIS GET /trackings, backend/src/routes/
  // trackings.ts) supaya endpoint ini otomatis cuma bisa membaca
  // booking_requests milik business SENDIRI, sekalipun dipanggil
  // langsung lewat API tanpa lewat UI.
  //
  // Dicek DUA cache sebelum query fresh (revisi koordinator 1 Jan 2027,
  // setelah ditemukan versi awal endpoint ini selalu query `businesses`
  // tanpa cache -- net saving Supabase-request-count nyaris nol dibanding
  // sebelum endpoint ini ada): (1) cache `trackings.ts` yang SUDAH ADA,
  // gratis kalau /trackings sudah dipanggil di sesi 5 menit yang sama
  // (skenario paling umum -- badge/banner selalu tampil bersama layar yang
  // memanggil /trackings); (2) cache kecil KHUSUS endpoint ini (lihat
  // bookingRequestsPendingBusinessIdCache.ts) kalau /trackings belum
  // pernah dipanggil -- TIDAK PERNAH menulis balik ke cache trackings
  // (bentuknya "lengkap", field lain selain id tidak pernah diisi di sini).
  let businessId = getCachedTrackingsBusinessData(authHeader ?? '')?.business.id ?? null;
  if (!businessId) businessId = getCachedPendingBusinessId(authHeader ?? '');

  if (!businessId) {
    const { data: bizData, error: bizError } = await supabase.from('businesses').select('id').maybeSingle();
    if (bizError || !bizData) {
      res.status(400).json({ error: bizError?.message ?? 'Business tidak ditemukan' });
      return;
    }
    businessId = bizData.id as string;
    setCachedPendingBusinessId(authHeader ?? '', businessId as string);
  }
  const resolvedBusinessId: string = businessId as string;

  // Throttle "paksa expire" (EXPIRE_THROTTLE_MS di useBookingRequests.ts)
  // TETAP state React per-tab di frontend, TIDAK dipindah ke server --
  // kalau dipindah ke sini, throttle-nya jadi per-PROSES Express (dibagi
  // semua staf/semua business), bukan per-sesi staf seperti sekarang.
  // Frontend yang MEMUTUSKAN kapan mengirim `?force=1` (mount awal, tab
  // kembali visible -- dua titik yang sebelumnya memanggil refresh(true)),
  // endpoint ini cuma menjalankan RPC expire kalau parameter itu ada.
  const forceExpire = req.query.force === '1';
  if (forceExpire) {
    await supabase.rpc('expire_stale_booking_requests', { p_business_id: resolvedBusinessId });
  }

  const { data, error: err } = await supabase
    .from('booking_requests')
    .select(SELECT_FIELDS)
    .eq('business_id', resolvedBusinessId)
    .eq('status', 'menunggu')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });

  if (err) {
    res.status(400).json({ error: err.message });
    return;
  }

  res.json({ requests: data ?? [] });
});

export default router;
