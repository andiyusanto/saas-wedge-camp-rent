// Kartu "Ulasan untuk Sewalog" (migration 102) -- pola PERSIS
// mapBusinessCheckViolation (businessCheckErrors.ts)/mapClaimGiftError
// (giftErrors.ts): menerjemahkan pesan `raise exception` Postgres dari
// trigger enforce_review_min_length jadi kalimat jelas, fallback umum
// untuk yang tidak dikenali -- TIDAK PERNAH tampilkan teks Postgres
// mentah ke pengguna. SENGAJA TIDAK memakai kata approval/setujui/
// disetujui/lolos -- proses hadiah tetap manual oleh Andi, bukan
// otomatis.
export const GENERIC_REVIEW_SAVE_ERROR = 'Gagal menyimpan ulasan. Coba lagi beberapa saat lagi.';

const MESSAGE_FRAGMENTS: { fragment: string; friendly: string }[] = [
  {
    fragment: 'ulasan minimal 50 karakter',
    friendly: 'Ulasan minimal 50 karakter (sesudah spasi dirapikan) sebelum bisa disimpan.',
  },
];

export function mapReviewCheckViolation(errorMessage: string): string {
  for (const { fragment, friendly } of MESSAGE_FRAGMENTS) {
    if (errorMessage.includes(fragment)) return friendly;
  }
  return GENERIC_REVIEW_SAVE_ERROR;
}
