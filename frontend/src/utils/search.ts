// Kotak cari Paket & Barang Jual (brief 30 Nov 2026, `research/brief-
// cari-paket-barang-jual-2026-12.md`) -- fungsi murni dipakai Catat
// Transaksi (NewBookingModal.tsx), Ubah Alat (UbahAlatModal.tsx), dan
// Katalog (BundlesScreen.tsx/BarangJualScreen.tsx), supaya aturan
// pencocokan SATU tempat, tidak diduplikasi 4x.

// Trim + lowercase + pecah per spasi, buang token kosong (spasi
// berlebih/leading/trailing tidak menghasilkan token kosong yang lolos
// `includes('')` -- itu akan membuat SEMUA baris selalu "cocok").
export function tokenizeSearchQuery(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

// Query kosong (atau cuma spasi) -> cocok SEMUA (tidak ada kata untuk
// dicocokkan). Selain itu: setiap token WAJIB ketemu sebagai substring
// di SALAH SATU haystack (OR antar-field, mis. nama ATAU nama
// komponen) -- tapi SEMUA token harus lolos (AND antar-kata), supaya
// "tenda biru" tidak mencocokkan "Tenda Dome" + "Kompor Biru" secara
// keliru lewat OR polos.
export function matchesSearchQuery(haystacks: (string | null | undefined)[], query: string): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;
  const normalized = haystacks.map((h) => (h ?? '').toLowerCase());
  return tokens.every((token) => normalized.some((h) => h.includes(token)));
}

// Entry yang SUDAH TERPILIH (`isSelected`) selalu ikut ditampilkan,
// apa pun kata kuncinya -- supaya memilih sesuatu lalu mengetik kata
// kunci lain tidak membuatnya diam-diam hilang dari daftar/form
// sebelum Simpan. Urutan `entries` ASLI dipertahankan (tidak
// memindahkan baris terpilih ke atas) -- cuma menyaring, bukan
// mengurutkan ulang.
export function filterKeepingSelected<T>(
  entries: T[],
  query: string,
  getHaystacks: (entry: T) => (string | null | undefined)[],
  isSelected: (entry: T) => boolean,
): T[] {
  if (tokenizeSearchQuery(query).length === 0) return entries;
  return entries.filter((entry) => isSelected(entry) || matchesSearchQuery(getHaystacks(entry), query));
}
