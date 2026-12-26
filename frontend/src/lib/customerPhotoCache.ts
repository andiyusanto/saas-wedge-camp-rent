// Cache link presigned foto penyewa (brief biaya 26 Des 2026, Log Ingestion
// Supabase -- GET /api/bookings/:id/customer-photo jadi sumber terbesar
// kedua di log, 16% dari sampel). Link presigned itu sendiri TETAP berumur
// pendek dari sisi R2/backend (5 menit, lihat SIGNED_URL_EXPIRY_SECONDS di
// backend/src/lib/r2.ts) -- cache ini CUMA memakai ulang link yang SAMA di
// sisi klien selama masih berlaku, tidak pernah menyimpan link secara
// permanen di mana pun (bukan localStorage -- murni memori proses tab ini,
// hilang saat tab ditutup/refresh, dan WAJIB dikosongkan manual saat
// logout/ganti business supaya tidak nyangkut lintas akun).
//
// Margin aman 60 detik sebelum umur 5 menit benar-benar habis -- supaya
// tidak kena race (foto ditampilkan tepat saat link kedaluwarsa di tengah
// render), bukan dipakai sampai detik terakhir.
const SIGNED_URL_LIFETIME_MS = 5 * 60_000;
const SAFETY_MARGIN_MS = 60_000;
const REUSE_WINDOW_MS = SIGNED_URL_LIFETIME_MS - SAFETY_MARGIN_MS;

type CacheEntry = { url: string; fetchedAt: number };

const cache = new Map<string, CacheEntry>();

export function getCachedCustomerPhotoUrl(bookingId: string): string | null {
  const entry = cache.get(bookingId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt >= REUSE_WINDOW_MS) {
    cache.delete(bookingId);
    return null;
  }
  return entry.url;
}

export function setCachedCustomerPhotoUrl(bookingId: string, url: string): void {
  cache.set(bookingId, { url, fetchedAt: Date.now() });
}

// Dipanggil saat <img> gagal dimuat (indikasi link kedaluwarsa lebih cepat
// dari dugaan, atau korup) -- membuang entri cache supaya pemanggil bisa
// minta link baru. Pemanggil bertanggung jawab membatasi ini jadi SEKALI
// (retry tunggal), bukan loop -- lihat CustomerPhotoThumbnail.
export function invalidateCachedCustomerPhotoUrl(bookingId: string): void {
  cache.delete(bookingId);
}

// WAJIB dipanggil saat logout dan saat ganti business -- cache ini di
// memori proses tab (bukan localStorage), tapi tetap bisa nyangkut lintas
// akun/business kalau tab yang sama dipakai bergantian tanpa reload penuh
// (mis. akun demo yang dibagi banyak pengunjung).
export function clearCustomerPhotoCache(): void {
  cache.clear();
}
