import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { apiFetch } from '../lib/api';
import { isDocumentVisible } from '../utils/visibility';
import { subscribeToIdleChange } from '../utils/idle';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Penanda paket (migration 065, Paket Alat Tahap 2) -- null untuk alat
// lepas, pola sama booking_items Tahap 1.
export type BookingRequestItem = {
  item_id: string;
  quantity: number;
  name: string;
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- LIVE
  // dari katalog lewat join `items(...)` di bawah, BUKAN snapshot. Kalau
  // alat diedit setelah pesanan masuk, baris ini ikut berubah (sama
  // prinsip `name` di atas, yang juga live bukan snapshot).
  variant: string | null;
  size: string | null;
  color: string | null;
  bundle_id: string | null;
  bundle_instance_id: string | null;
  bundle_name: string | null;
  bundle_quantity: number | null;
};

// Barang Jual di Pesanan Online (migration 089, brief 3 Des 2026) --
// snapshot nama/harga/qty/subtotal, TERPISAH dari BookingRequestItem
// (alat sewa).
export type BookingRequestSaleItem = { sale_item_id: string | null; name: string; price: number; quantity: number; subtotal: number };

export type BookingRequest = {
  id: string;
  status: 'menunggu' | 'dikonfirmasi' | 'ditolak' | 'kedaluwarsa';
  customer_name: string;
  customer_phone: string;
  note: string | null;
  start_date: string;
  end_date: string;
  estimated_price: number;
  expires_at: string;
  created_at: string;
  confirmation_token: string;
  items: BookingRequestItem[];
  sale_items: BookingRequestSaleItem[];
  // Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
  // SELALU terisi (payment_method wajib saat pesan, lihat
  // bookingRequests.ts), bukan opsional -- tapi tetap diketik nullable
  // untuk baris dari sebelum migration 037 (kalau pernah ada).
  payment_method: 'transfer' | 'qris' | 'cash' | null;
};

type RawRow = {
  id: string;
  status: BookingRequest['status'];
  customer_name: string;
  customer_phone: string;
  note: string | null;
  start_date: string;
  end_date: string;
  estimated_price: number;
  expires_at: string;
  created_at: string;
  confirmation_token: string;
  payment_method: 'transfer' | 'qris' | 'cash' | null;
  booking_request_items: {
    item_id: string;
    quantity: number;
    items: { name: string; variant: string | null; size: string | null; color: string | null } | null;
    bundle_id: string | null;
    bundle_instance_id: string | null;
    bundle_name: string | null;
    bundle_quantity: number | null;
  }[];
  booking_request_sale_items: { sale_item_id: string | null; name: string; price: number; quantity: number; subtotal: number }[];
};

// Exported supaya backend/src/lib/__tests__/bookingRequestsPendingParity.test.ts
// bisa membandingkannya byte-demi-byte dengan SELECT_FIELDS endpoint
// Express (routes/bookingRequestsPending.ts, optimasi log tahap 2b,
// 1 Jan 2027) -- drift kolom ketahuan lewat test, bukan diam-diam mencong.
export const SELECT_FIELDS =
  'id, status, customer_name, customer_phone, note, start_date, end_date, estimated_price, expires_at, created_at, confirmation_token, payment_method, booking_request_items(item_id, quantity, items(name, variant, size, color), bundle_id, bundle_instance_id, bundle_name, bundle_quantity), booking_request_sale_items(sale_item_id, name, price, quantity, subtotal)';

function mapRow(row: RawRow): BookingRequest {
  return {
    id: row.id,
    status: row.status,
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    note: row.note,
    start_date: row.start_date,
    end_date: row.end_date,
    estimated_price: row.estimated_price,
    expires_at: row.expires_at,
    created_at: row.created_at,
    confirmation_token: row.confirmation_token,
    payment_method: row.payment_method,
    items: (row.booking_request_items ?? []).map((bri) => ({
      item_id: bri.item_id,
      quantity: bri.quantity,
      name: bri.items?.name ?? 'Alat',
      variant: bri.items?.variant ?? null,
      size: bri.items?.size ?? null,
      color: bri.items?.color ?? null,
      bundle_id: bri.bundle_id,
      bundle_instance_id: bri.bundle_instance_id,
      bundle_name: bri.bundle_name,
      bundle_quantity: bri.bundle_quantity,
    })),
    sale_items: (row.booking_request_sale_items ?? []).map((s) => ({
      sale_item_id: s.sale_item_id,
      name: s.name,
      price: s.price,
      quantity: s.quantity,
      subtotal: s.subtotal,
    })),
  };
}

// Rencana 2.7/review -c1 (tahap 4, poin 2 & 7): tidak ada realtime
// sama sekali di stack ini — badge/daftar "Pesanan masuk" disegarkan
// lewat polling ringan + saat tab/window kembali fokus, BUKAN websocket.
// Query sendiri JUGA memfilter expires_at > now() di sisi klien (poin 7)
// sebagai lapis kedua — kalau request LAIN sempat expired tapi belum
// sempat ter-flip oleh RPC expire_stale_booking_requests (race antar-
// refresh), badge/daftar tidak ikut menghitungnya sebagai valid.
//
// Update 31 Des 2026 (brief biaya Log Ingestion lanjutan, poin 2 disetujui
// Andi, direvisi dari 120 ke 180 detik di hari yang sama): refresh
// SETELAH aksi (Konfirmasi/Tolak, lihat confirmWithBooking/rejectRequest
// di bawah) dan saat tab kembali terlihat TETAP langsung (tidak
// menunggu interval ini), jadi staf tidak pernah menunggu lebih lama
// untuk MELIHAT efek aksinya sendiri -- yang melambat cuma deteksi
// pesanan baru dari pelanggan LAIN/perangkat lain selagi tab dibiarkan
// diam.
const POLL_INTERVAL_MS = 180_000;

// Brief biaya 26 Des 2026 (Log Ingestion Supabase, sampel log 26 Des
// menunjukkan hook ini dobel traffic -- lihat juga catatan hook dipanggil
// sekali di App.tsx di bawah): expire_stale_booking_requests (migration
// 038) SEBELUMNYA dipanggil di SETIAP refresh (tiap poll 60 detik + tiap
// focus/visibilitychange) -- murah per panggilan, tapi frekuensinya yang
// jadi beban Log Ingestion kalau tab dibiarkan terbuka lama. Sekarang
// DITHROTTLE: cuma dipanggil kalau sudah lewat ~5 menit sejak panggilan
// terakhir (lastExpireAtRef), KECUALI dipaksa (`forceExpire=true`) --
// dipakai utk 2 titik yang brief minta WAJIB tetap langsung expire: mount
// awal (pertama kali hook ini aktif, ref masih 0 jadi otomatis lolos
// throttle) dan saat tab kembali visible (kemungkinan sudah lama
// tersembunyi, wajar langsung dicek, bukan nunggu sampai 5 menit lagi).
// Poll 60 detik & window-focus biasa TETAP memanggil refresh() apa adanya
// (TANPA paksa) -- throttle di dalam refresh() sendiri yang memutuskan
// apakah RPC-nya sungguhan dipanggil kali ini atau dilewati. Filter
// `expires_at > now()` di query SELECT (poin 7 di atas) TIDAK diubah --
// tetap lapis kedua kalau RPC expire belum sempat jalan di antara dua
// pemanggilan yang di-throttle.
const EXPIRE_THROTTLE_MS = 5 * 60_000;

export function useBookingRequests(businessId: string | null, session: Session | null) {
  const [requests, setRequests] = useState<BookingRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastExpireAtRef = useRef(0);

  // Optimasi log tahap 2b (1 Jan 2027) -- query ini SEBELUMNYA langsung
  // ke supabase-js (rpc expire + SELECT booking_requests), sekarang lewat
  // GET /api/booking-requests/pending (backend/src/routes/
  // bookingRequestsPending.ts) supaya panggilan tidak lagi kena CORS
  // preflight berulang (lihat komentar panjang di file backend itu untuk
  // akar masalahnya). mapRow()/SELECT_FIELDS/tipe RawRow TIDAK berubah --
  // field yang diproses identik, cuma transport datanya pindah.
  //
  // Penting untuk jeda deploy (frontend baru ter-push sebelum backend
  // baru live): kalau fetch gagal (mis. 404 karena endpoint belum ada),
  // JANGAN timpa `requests` jadi [] -- biarkan daftar/badge terakhir yang
  // berhasil dimuat tetap tampil (pola sama useApiResource.ts), cukup set
  // `error` saja. Urutan deploy AMAN: backend dulu, frontend menyusul.
  const refresh = useCallback(
    async (forceExpire = false) => {
      if (!businessId || !session) {
        setRequests([]);
        setLoading(false);
        return;
      }

      // Keputusan throttle SAMA PERSIS seperti sebelumnya (cuma transport-
      // nya yang pindah ke query param `force` alih-alih memanggil RPC
      // langsung dari sini) -- tiap refresh() BUKAN cuma yang forceExpire,
      // tetap berpotensi memicu expire kalau sudah lewat 5 menit sejak
      // panggilan terakhir.
      const now = Date.now();
      const shouldExpire = forceExpire || now - lastExpireAtRef.current >= EXPIRE_THROTTLE_MS;
      if (shouldExpire) lastExpireAtRef.current = now;

      try {
        const body = await apiFetch<{ requests: RawRow[] }>(
          session,
          `/api/booking-requests/pending${shouldExpire ? '?force=1' : ''}`,
        );
        setRequests((body.requests ?? []).map(mapRow));
        setError(null);
      } catch (err) {
        console.error('useBookingRequests refresh', err);
        setError(toFriendlyErrorMessage(err, 'load'));
      }
      setLoading(false);
    },
    [businessId, session],
  );

  // Brief biaya 18 Des 2026: Log Ingestion Supabase membengkak karena
  // polling tetap jalan walau tab tersembunyi. Interval di sini sekarang
  // berhenti total (clearInterval) saat tersembunyi, dan jalan lagi +
  // langsung refresh() sekali begitu terlihat lagi -- pola sama
  // useApiResource.ts. Listener `focus`/`visibilitychange` yang sudah
  // ada tetap memanggil refresh, TAPI sekarang digerbang
  // isDocumentVisible() supaya tidak ikut refresh pas tab baru saja
  // disembunyikan (visibilitychange juga fire ke arah hidden).
  // Brief biaya 26 Des 2026 (poin 5A): berhenti total juga saat pengguna
  // diam >10 menit (utils/idle.ts) -- idleRef independen dari visibility
  // (tab bisa tetap terlihat tapi pengguna diam). Interaksi berikutnya
  // memicu refresh() sekali (tanpa paksa expire -- bukan mount/visible-
  // return, cukup refresh biasa) lalu polling jalan normal lagi.
  const idleRef = useRef(false);
  useEffect(() => {
    refresh(true); // mount awal -- WAJIB expire sekali (brief 26 Des 2026), ref masih 0 jadi lolos throttle dengan sendirinya juga

    function startPolling() {
      if (pollRef.current || idleRef.current || !isDocumentVisible()) return;
      pollRef.current = setInterval(refresh, POLL_INTERVAL_MS);
    }
    function stopPolling() {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }

    if (isDocumentVisible()) startPolling();

    const onFocus = () => {
      if (isDocumentVisible() && !idleRef.current) refresh();
    };
    function onVisibilityChange() {
      if (isDocumentVisible() && !idleRef.current) {
        refresh(true); // tab kembali visible -- WAJIB expire (brief 26 Des 2026), lewati throttle biasa
        startPolling();
      } else {
        stopPolling();
      }
    }

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const unsubscribeIdle = subscribeToIdleChange((idle) => {
      idleRef.current = idle;
      if (idle) {
        stopPolling();
      } else if (isDocumentVisible()) {
        refresh();
        startPolling();
      }
    });
    return () => {
      stopPolling();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribeIdle();
    };
  }, [refresh]);

  // Review -c1 (poin 1a): dipanggil TEPAT SEBELUM membuka modal
  // Konfirmasi — daftar di layar bisa basi (polling 60 detik, atau staff
  // lain sudah memproses dari perangkat lain). Baca ulang SATU baris ini
  // langsung dari DB, bukan percaya state React yang sedang tertampil.
  const checkStillConfirmable = useCallback(async (requestId: string): Promise<{ ok: true } | { ok: false; reason: string }> => {
    if (!supabase) return { ok: false, reason: 'Belum login' };
    const { data, error: err } = await supabase
      .from('booking_requests')
      .select('status, expires_at')
      .eq('id', requestId)
      .maybeSingle();
    if (err || !data) return { ok: false, reason: 'Pesanan tidak ditemukan — mungkin sudah dihapus.' };
    if (data.status !== 'menunggu') return { ok: false, reason: 'Pesanan ini sudah diproses (mungkin oleh staff lain).' };
    if (new Date(data.expires_at) <= new Date()) return { ok: false, reason: 'Pesanan ini sudah kedaluwarsa.' };
    return { ok: true };
  }, []);

  async function confirmWithBooking(requestId: string, bookingId: string): Promise<{ error: string | null }> {
    if (!supabase) return { error: 'Belum login' };
    const { error: err } = await supabase.rpc('confirm_booking_request', {
      p_booking_request_id: requestId,
      p_booking_id: bookingId,
    });
    if (err) {
      console.error('useBookingRequests confirmWithBooking', err);
      return { error: toFriendlyErrorMessage(err, 'save') };
    }
    await refresh();
    return { error: null };
  }

  async function rejectRequest(requestId: string, reason: string): Promise<{ error: string | null }> {
    if (!supabase) return { error: 'Belum login' };
    const { error: err } = await supabase.rpc('reject_booking_request', {
      p_booking_request_id: requestId,
      p_reason: reason || null,
    });
    if (err) {
      console.error('useBookingRequests rejectRequest', err);
      return { error: toFriendlyErrorMessage(err, 'save') };
    }
    await refresh();
    return { error: null };
  }

  // Rencana 2.4 bagian B: pesanan ditolak/kedaluwarsa TIDAK tampil di
  // bagian utama "Pesanan masuk" (cuma yang 'menunggu') — tautan kecil
  // "Lihat pesanan lama" memuat ini sekali saat diklik, bukan ikut
  // di-poll terus-menerus (tidak actionable, murni riwayat).
  async function fetchHistoricalRequests(): Promise<BookingRequest[]> {
    if (!supabase || !businessId) return [];
    const { data } = await supabase
      .from('booking_requests')
      .select(SELECT_FIELDS)
      .eq('business_id', businessId)
      .in('status', ['ditolak', 'kedaluwarsa'])
      .order('created_at', { ascending: false })
      .limit(20);
    return ((data ?? []) as unknown as RawRow[]).map(mapRow);
  }

  return {
    requests,
    pendingCount: requests.length,
    loading,
    error,
    refresh,
    checkStillConfirmable,
    confirmWithBooking,
    rejectRequest,
    fetchHistoricalRequests,
  };
}

// Brief biaya 26 Des 2026 (Log Ingestion Supabase) -- hook ini dulu
// dipanggil DUA KALI terpisah (App.tsx untuk badge Navbar/banner Kalender,
// TrackingScreen.tsx untuk daftar "Pesanan masuk"), masing-masing dengan
// polling+expire_stale_booking_requests SENDIRI -- dobel traffic untuk
// data yang sama persis. Sekarang HANYA dipanggil sekali di App.tsx,
// hasilnya diteruskan ke TrackingScreen lewat prop `bookingRequests` --
// tipe ini dipakai di sana supaya bentuknya selalu sinkron dengan hook
// (bukan diketik ulang manual yang bisa basi kalau hook berubah).
export type UseBookingRequestsResult = ReturnType<typeof useBookingRequests>;
