// Gelombang 2 (brief lanjutan, 1 Des 2026) — usePublicPage.savePublicPage()
// SEBELUMNYA meneruskan error Postgres mentah (error.message, berisi teks
// seperti `new row for relation "public_pages" violates check constraint
// "public_pages_maps_url_check"`) langsung ke pengguna kalau CHECK
// constraint DB (migration 082) menolak. Fungsi murni di sini memetakan
// nama constraint ke kalimat jelas menyebut field -- fallback umum untuk
// constraint yang tidak dikenali (jangan pernah tampilkan teks Postgres).
const CONSTRAINT_MESSAGES: Record<string, string> = {
  public_pages_social_instagram_check: 'Username Instagram tidak valid — pakai huruf/angka/titik/underscore/strip saja (maks 50 karakter).',
  public_pages_social_tiktok_check: 'Username TikTok tidak valid — pakai huruf/angka/titik/underscore/strip saja (maks 50 karakter).',
  public_pages_social_facebook_check: 'Username Facebook tidak valid — pakai huruf/angka/titik/underscore/strip saja (maks 50 karakter).',
  public_pages_social_threads_check: 'Username Threads tidak valid — pakai huruf/angka/titik/underscore/strip saja (maks 50 karakter).',
  public_pages_social_youtube_check: 'Username YouTube tidak valid — pakai huruf/angka/titik/underscore/strip saja (maks 50 karakter).',
  public_pages_social_other_url_check: 'Link di kolom "Lainnya" tidak valid — wajib diawali https:// dan tanpa spasi/kutip/kurung sudut.',
  public_pages_maps_url_check: 'Link Google Maps tidak valid — wajib link resmi Google Maps (https://).',
  public_pages_maps_embed_src_check: 'Kode Sematkan peta tidak valid — hanya menerima kode resmi dari Google Maps.',
};

export const GENERIC_SAVE_ERROR = 'Isian tidak valid, periksa kembali.';

// Mencari nama constraint yang dikutip di dalam pesan error Postgres
// (mis. `violates check constraint "public_pages_maps_url_check"`) --
// tidak bergantung ke struktur pesan selengkapnya, cuma mencari substring
// nama constraint yang dikenal di mana pun dalam teks errornya. HANYA
// dipanggil untuk errorCode 23514 (check_violation) oleh pemanggil --
// 23505 (unique slug) ditangani terpisah di usePublicPage.ts sendiri
// (butuh akses ke input.slug untuk pesannya, tidak relevan di sini).
export function mapPublicPageCheckViolation(errorMessage: string): string {
  for (const [constraintName, friendlyMessage] of Object.entries(CONSTRAINT_MESSAGES)) {
    if (errorMessage.includes(constraintName)) return friendlyMessage;
  }
  return GENERIC_SAVE_ERROR;
}
