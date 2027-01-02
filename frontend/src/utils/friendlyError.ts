import { translateApiError, type ApiErrorLike } from './retryableError';

// Pesan error ramah Indonesia untuk titik-titik yang BELUM punya mapper
// per-layar (brief "Rapikan pesan error mentah", 2 Jan 2027, tinjauan
// 28 Des 2026 -- ±34 tempat menampilkan teks Postgres/Supabase/JS bahasa
// Inggris mentah ke vendor). JANGAN dipakai untuk kasus yang SUDAH punya
// mapper check_violation per-layar (publicPageErrors.ts/businessCheckErrors.ts/
// giftErrors.ts/reviewErrors.ts dkk) -- mapper itu lebih spesifik, tetap
// didahulukan, helper ini cuma fallback SETELAHNYA.
//
// Juga JANGAN dipakai untuk layar admin-only (AdminScreen.tsx,
// AdminPaymentModal.tsx, AdminGiftModal.tsx, useAdminBusinesses.ts) --
// keputusan koordinator 2 Jan 2027: pesan teknis mentah di situ justru
// membantu Andi debug, sengaja dibiarkan apa adanya.

export type FriendlyErrorContext = 'load' | 'save';

const SESSION_EXPIRED_TEXT = 'Sesi berakhir, silakan masuk lagi.';
const PERMISSION_TEXT =
  'Kamu tidak punya izin untuk ini, atau akun ini sedang hanya-baca (langganan belum diperpanjang).';
const GENERIC_FALLBACK_TEXT = 'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.';

const PERMISSION_CODE = '42501';
const JWT_EXPIRED_CODES = new Set(['PGRST301']);
const JWT_EXPIRED_MESSAGE_PATTERN = /jwt expired|invalid jwt/i;

// Pola pesan TEKNIS mentah (Postgres/PostgREST/JS bahasa Inggris) --
// dicocokkan DULU sebelum pola Indonesia di bawah, supaya pesan seperti
// "permission denied for table ..." (yang kebetulan tidak membawa `code`
// terstruktur) tidak lolos cuma karena tidak mengandung kata Indonesia.
const TECHNICAL_MESSAGE_PATTERNS: RegExp[] = [
  /violates (row-level security policy|check constraint|foreign key constraint|unique constraint|not-null constraint)/i,
  /duplicate key value violates/i,
  /permission denied for/i,
  /relation ".*" does not exist/i,
  /column ".*" does not exist/i,
  /null value in column/i,
  /invalid input syntax/i,
  /json object requested/i,
  /function .* does not exist/i,
  /syntax error at or near/i,
  /value too long for type/i,
  /out of range/i,
  /failed to fetch/i,
  /network\s*error/i,
  /load failed/i,
  /unexpected token/i,
  /cannot read propert/i,
  /is not a function/i,
  /undefined is not an object/i,
  /^(error|internal server error|bad request|not found)$/i,
];

// Kata penanda kalimat Indonesia biasa -- pesan RPC kustom kita sendiri
// (`raise exception '...'`, lihat mis. migrations/061/066/070/081:
// "akun ini hanya-baca, tidak bisa mengubah transaksi") SELALU memakai
// kata-kata sehari-hari seperti ini. Heuristik sederhana (bukan deteksi
// bahasa penuh) -- cukup untuk membedakan dari pesan Postgres/JS bahasa
// Inggris yang jadi mayoritas kasus di audit ini.
const INDONESIAN_MARKER_PATTERN =
  /\b(tidak|belum|sudah|harus|wajib|silakan|kamu|akun|dulu|data|transaksi|pelanggan|pesanan|gagal|berhasil|terlalu|maksimal|minimal|mohon|periksa|alat|jumlah|hari|dipilih|masih|bisa|untuk|dengan|dari|yang|ini|itu|pada|dan|atau)\b/i;

/**
 * True kalau `message` kemungkinan besar kalimat Indonesia yang SENGAJA
 * ditulis (RPC kustom kita sendiri, atau validasi frontend) -- kalimat
 * begini harus TETAP tampil apa adanya, bukan ditelan fallback generik.
 * Exported supaya aturan ini bisa diuji terpisah (brief poin 2).
 */
export function looksLikeCustomIndonesianMessage(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  if (TECHNICAL_MESSAGE_PATTERNS.some((pattern) => pattern.test(trimmed))) return false;
  return INDONESIAN_MARKER_PATTERN.test(trimmed);
}

function extractMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object') {
    const msg = (error as Record<string, unknown>).message;
    if (typeof msg === 'string') return msg;
  }
  return '';
}

function extractCode(error: unknown): string | null {
  if (error && typeof error === 'object') {
    const code = (error as Record<string, unknown>).code;
    if (typeof code === 'string' && code.trim()) return code.trim();
  }
  return null;
}

function extractStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const status = (error as Record<string, unknown>).status;
    if (typeof status === 'number') return status;
  }
  return null;
}

/**
 * Helper bersama untuk titik-titik yang BELUM punya mapper per-layar --
 * menerjemahkan error teknis mentah (Postgres/Supabase/JS) ke satu
 * kalimat Indonesia sederhana, urut prioritas:
 *   1. Sesi habis/401 -> kalimat sesi.
 *   2. Jaringan/timeout/5xx -> REUSE translateApiError() (retryableError.ts),
 *      TIDAK mengimplementasikan ulang deteksi jaringan.
 *   3. Izin/RLS 42501 (termasuk akun hanya-baca karena policy yang sama --
 *      Postgres tidak membedakan keduanya di level kode error) -> kalimat izin.
 *   4. Pesan RPC kustom kita sendiri (Indonesia, sengaja) -> tampil apa adanya.
 *   5. Sisanya (teknis mentah/tidak dikenal/kosong) -> fallback generik.
 * Detail asli TETAP harus di-console.error oleh pemanggil sebelum
 * memanggil helper ini -- fungsi ini cuma mengembalikan teks tampilan.
 */
export function toFriendlyErrorMessage(error: unknown, context: FriendlyErrorContext = 'save'): string {
  if (!error) return GENERIC_FALLBACK_TEXT;

  const message = extractMessage(error);
  const code = extractCode(error);
  const status = extractStatus(error);

  if (message === SESSION_EXPIRED_TEXT) return SESSION_EXPIRED_TEXT;
  if (status === 401 || (code !== null && JWT_EXPIRED_CODES.has(code)) || JWT_EXPIRED_MESSAGE_PATTERN.test(message)) {
    return SESSION_EXPIRED_TEXT;
  }

  const apiLike: ApiErrorLike = { message, status };
  if (typeof status === 'number' || !code) {
    const translated = translateApiError(apiLike, context);
    if (translated) return translated;
  }

  if (code === PERMISSION_CODE) return PERMISSION_TEXT;

  const trimmed = message.trim();
  if (!trimmed) return GENERIC_FALLBACK_TEXT;

  if (looksLikeCustomIndonesianMessage(trimmed)) return trimmed;

  return GENERIC_FALLBACK_TEXT;
}
