// Ulasan untuk Sewalog (migration 102, bonus manual +10 hari) -- SATU
// definisi normalisasi, harus identik dengan normalized_review_length()
// SQL (migrations/102_ulasan_min_50_karakter.sql) -- diverifikasi lewat
// skrip PGlite paritas (fixture sama dipakai unit test ini).
export const MIN_REVIEW_LENGTH = 50;

export function normalizedReviewLength(text: string): number {
  return text.trim().replace(/\s+/g, ' ').length;
}
