import { createHash } from 'node:crypto';

// Brief biaya Log Ingestion Supabase, 31 Des 2026 (poin 3 disetujui Andi) --
// GET /trackings (routes/trackings.ts) sebelumnya SELALU memanggil Supabase
// dua kali untuk data yang hampir tidak pernah berubah dalam rentang
// beberapa menit: select `businesses` (late_tolerance_hours/timezone/
// reschedule_deadline_days/late_fee_mode) dan RPC `get_public_page_slug`.
// Dua panggilan ini di-cache MEMORI selama 5 menit, per sesi (key = hash
// SHA-256 dari header Authorization request -- BUKAN business_id, karena
// business_id sendiri baru diketahui SETELAH query `businesses` pertama
// berhasil, sebab query itu tidak pakai .eq('id', ...) eksplisit, murni
// bergantung RLS membaca JWT pemanggil. Hash dipakai, bukan token mentah,
// supaya bearer token tidak tersimpan apa adanya sebagai key Map di memori
// proses lebih lama dari masa request itu sendiri).
//
// TIDAK ADA jalur invalidasi eksplisit dari tulisan Express -- dicek
// langsung (grep `.update` ke tabel businesses/public_pages di seluruh
// backend/src/routes), nol endpoint Express yang menulis ke dua tabel ini.
// SEMUA perubahan Kelola Usaha/Etalase Online ditulis LANGSUNG
// frontend->Supabase (bukan lewat Express, lihat CLAUDE.md bagian 6) --
// jadi perubahan setting ini bisa terlihat basi di GET /trackings sampai
// MAKSIMAL 5 menit setelah disimpan. Ini DISENGAJA, bukan oversight --
// kalau nanti ada endpoint Express yang menulis ke `businesses`/
// `public_pages`, WAJIB panggil clearTrackingsBusinessCache() (atau
// invalidasi per-sesi yang lebih presisi) di titik itu.
//
// Cache in-memory PER INSTANCE Render -- multi-instance TIDAK saling
// sinkron, tapi aman karena dibatasi TTL pendek (5 menit), bukan klaim
// konsistensi lintas instance.
const TTL_MS = 5 * 60_000;

export type CachedTrackingsBusinessData = {
  business: {
    id: string;
    late_tolerance_hours: number;
    timezone: string;
    reschedule_deadline_days: number | null;
    late_fee_mode: string;
  };
  publicPageSlug: string | null;
};

type CacheEntry = { data: CachedTrackingsBusinessData; cachedAt: number };

const cache = new Map<string, CacheEntry>();

function keyFor(authHeader: string): string {
  return createHash('sha256').update(authHeader).digest('hex');
}

// Skala pemakaian saat ini sangat kecil (MAU single-digit, brief 31 Des
// 2026) -- sweep penuh tiap kali SET jauh lebih murah daripada risiko
// Map tumbuh tanpa batas seiring token sesi berganti-ganti (key lama yang
// tidak pernah dibaca ulang tidak akan pernah terhapus lewat jalur lazy-
// delete-on-read saja).
function sweepExpired(): void {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.cachedAt >= TTL_MS) cache.delete(key);
  }
}

export function getCachedTrackingsBusinessData(authHeader: string): CachedTrackingsBusinessData | null {
  const entry = cache.get(keyFor(authHeader));
  if (!entry) return null;
  if (Date.now() - entry.cachedAt >= TTL_MS) {
    cache.delete(keyFor(authHeader));
    return null;
  }
  return entry.data;
}

export function setCachedTrackingsBusinessData(authHeader: string, data: CachedTrackingsBusinessData): void {
  sweepExpired();
  cache.set(keyFor(authHeader), { data, cachedAt: Date.now() });
}

// Belum dipanggil dari mana pun (nol jalur tulis Express ke
// businesses/public_pages saat ini) -- disediakan untuk dipakai kalau
// endpoint Express penulis ditambahkan nanti (lihat komentar di atas).
export function clearTrackingsBusinessCache(): void {
  cache.clear();
}
