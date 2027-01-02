// Definisi "Etalase berisi" (brief SEO 2 Jan 2027, grup A-B disetujui
// Andi) — dipakai KONSISTEN di dua tempat: (a) renderPage()
// (routes/etalase.ts, meta robots noindex untuk Etalase kosong), dan (b)
// sitemap.xml (cuma menyertakan Etalase yang berisi). Satu fungsi murni
// dipakai di dua tempat, supaya definisi "kosong"/"berisi" tidak pernah
// drift antara keduanya.
//
// "Berisi" = ada minimal satu alat aktif, ATAU satu paket aktif, ATAU
// satu barang jual aktif — tiga angka ini SUDAH masing-masing cuma
// menghitung baris aktif (items.deactivated_at is null, bundle dengan
// semua komponen aktif, sale_items.deactivated_at is null — lihat
// get_public_page() migration 065/082), jadi di sisi renderPage cukup
// .length dari array yang SUDAH dikembalikan get_public_page(); di sisi
// sitemap, hitungan yang sama dipakai dari RPC daftar slug publik.
export function isEtalaseCatalogEmpty(counts: {
  itemsCount: number;
  bundlesCount: number;
  saleItemsCount: number;
}): boolean {
  return counts.itemsCount <= 0 && counts.bundlesCount <= 0 && counts.saleItemsCount <= 0;
}
