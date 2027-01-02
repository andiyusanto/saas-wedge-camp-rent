// Cari nomor transaksi di Riwayat tanpa terikat rentang tanggal (brief 2
// Jan 2027, research/keputusan/2026-12-21-riwayat-cari-nomor-tanpa-
// rentang-januari.md, peminta Varisha) -- fungsi MURNI yang memutuskan
// apakah isi kolom Cari "jelas nomor transaksi" (SWL-YYYYMMDD-N untuk
// sewa/generate_booking_number_sql migration 090, JL-YYYYMMDD-N untuk
// Jual Cepat/generate_sale_number_sql migration 081), toleran huruf
// kecil dan spasi di sekitar tanda hubung (mis. "swl - 20261220 - 12").
//
// PENTING: deteksi ini SENGAJA ketat (tanggal 8 digit + tanda hubung +
// urutan digit) supaya tidak salah mengira nomor WA/nama pelanggan
// sebagai nomor transaksi -- kalau tidak cocok pola ini, null
// dikembalikan dan pencarian teks BIASA (nama/kode) di HistoryScreen.tsx
// TIDAK berubah perilakunya sama sekali (brief poin 3).
export type TransactionNumberQuery =
  | { kind: 'booking'; normalized: string }
  | { kind: 'sale'; normalized: string }
  // Tanpa awalan (mis. "20261220-12") -- brief poin 1 contoh eksplisit,
  // bisa jadi sewa ATAU penjualan, dicari di KEDUA tabel.
  | { kind: 'ambiguous'; normalized: string };

const FULL_PATTERN = /^(SWL|JL)-(\d{8})-(\d+)$/;
const SUFFIX_ONLY_PATTERN = /^(\d{8})-(\d+)$/;

export function detectTransactionNumberQuery(raw: string): TransactionNumberQuery | null {
  const compact = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!compact) return null;

  const fullMatch = compact.match(FULL_PATTERN);
  if (fullMatch) {
    const [, prefix, date, seq] = fullMatch;
    return {
      kind: prefix === 'SWL' ? 'booking' : 'sale',
      normalized: `${prefix}-${date}-${seq}`,
    };
  }

  const suffixMatch = compact.match(SUFFIX_ONLY_PATTERN);
  if (suffixMatch) {
    return { kind: 'ambiguous', normalized: compact };
  }

  return null;
}
