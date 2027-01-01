import { createHash } from 'node:crypto';

// Optimasi log tahap 2b lanjutan (revisi koordinator, 1 Jan 2027) -- GET
// /api/booking-requests/pending (routes/bookingRequestsPending.ts) awalnya
// SELALU query `businesses` fresh tiap poll untuk resolve business_id dari
// JWT pemanggil, walau panggilan ini server-ke-server (tanpa OPTIONS), itu
// TETAP terhitung satu request Supabase penuh tiap siklus -- nyaris tidak
// menghemat apa-apa dibanding sebelum endpoint ini ada (OPTIONS+GET dari
// browser vs GET businesses+GET booking_requests dari server, sama-sama ~2).
//
// DICOBA LEBIH DULU: reuse cache `trackingsBusinessCache.ts` (dipakai GET
// /trackings) -- TAPI cache itu bentuknya "lengkap" (business 5 kolom +
// publicPageSlug) khusus kebutuhan /trackings, dan endpoint ini cuma
// butuh `business.id`. Supaya tidak pernah menulis objek SETENGAH JADI ke
// cache trackings (field lain jadi tidak valid/punya makna ganda), cache
// KECIL TERPISAH ini dipakai sebagai fallback KHUSUS untuk endpoint ini --
// bukan duplikasi logic cache, pola key (hash SHA-256 Authorization) dan
// TTL (5 menit) SENGAJA SAMA PERSIS supaya perilaku invalidasi konsisten,
// tapi instance Map-nya terpisah karena bentuk datanya beda.
//
// Urutan baca di bookingRequestsPending.ts: (1) cache trackings (gratis
// kalau /trackings sudah pernah dipanggil di sesi 5 menit yang sama --
// skenario paling umum, badge/banner selalu tampil bersama layar yang
// memanggil /trackings), (2) cache kecil ini (kalau /trackings belum
// pernah dipanggil), (3) query `businesses` fresh -- HANYA hasil (3) yang
// ditulis ke cache kecil ini, TIDAK PERNAH ke cache trackings.
const TTL_MS = 5 * 60_000;

type CacheEntry = { businessId: string; cachedAt: number };

const cache = new Map<string, CacheEntry>();

function keyFor(authHeader: string): string {
  return createHash('sha256').update(authHeader).digest('hex');
}

function sweepExpired(): void {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.cachedAt >= TTL_MS) cache.delete(key);
  }
}

export function getCachedPendingBusinessId(authHeader: string): string | null {
  const key = keyFor(authHeader);
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt >= TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.businessId;
}

export function setCachedPendingBusinessId(authHeader: string, businessId: string): void {
  sweepExpired();
  cache.set(keyFor(authHeader), { businessId, cachedAt: Date.now() });
}
