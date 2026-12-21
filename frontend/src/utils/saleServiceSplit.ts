import type { HistoryBooking, HistorySale } from '../hooks/useHistory';

// Rasio goods/services SATU sale, dipakai untuk membagi proporsional
// SEGALA angka milik sale itu (total_price net, sudah dibayar, sisa
// tagihan) -- satu fungsi dipakai di reportAggregation.ts (Laporan
// Barang/Jasa, brief Varisha 2 20 Des 2026) DAN historyExport.ts (kartu
// ringkasan Riwayat, brief 21 Des 2026) supaya rumusnya TIDAK PERNAH
// ditulis dua kali. Rasio dihitung dari subtotal BRUTO baris (sebelum
// potongan manual) -- gross=0 (tidak ada lines sama sekali, seharusnya
// tidak mungkin tapi dijaga) dianggap goods 100% (ratio=1), konsisten
// dengan fallback lama splitSaleNetByService sebelum fungsi ini ada.
export function saleGoodsRatio(s: HistorySale): number {
  let grossGoods = 0;
  let grossServices = 0;
  for (const l of s.lines ?? []) {
    if (l.is_service) grossServices += l.subtotal;
    else grossGoods += l.subtotal;
  }
  const grossTotal = grossGoods + grossServices;
  return grossTotal > 0 ? grossGoods / grossTotal : 1;
}

// Membagi SATU angka (net total_price, sudah dibayar, atau sisa tagihan)
// milik sale ini jadi porsi goods/services proporsional -- `services`
// SELALU dihitung dari pengurangan (amount - goods), bukan perkalian
// rasio kedua kalinya, supaya goods+services SELALU persis = amount,
// tidak pernah meleset karena pembulatan floating point (invariant wajib
// di kartu ringkasan Riwayat maupun Laporan).
export function splitSaleAmountByService(s: HistorySale, amount: number): { goods: number; services: number } {
  const goods = amount * saleGoodsRatio(s);
  return { goods, services: amount - goods };
}

// Barang jual DI DALAM transaksi sewa (booking_sale_items) -- BEDA dari
// sale (Jual Cepat/Order Jasa) di atas, yang punya baris `sales` sendiri.
// Porsi sewa/barang/jasa di `total_price` satu booking WAJIB dihitung
// SAMA PERSIS dengan reportAggregation.ts buildMonthlyReport (bug 21 Des
// 2026: kartu Riwayat & Laporan tidak sepakat soal ini) -- barangPortion/
// jasaPortion = Σ subtotal booking_sale_items BRUTO (snapshot harga saat
// booking, is_service dari join sale_items SAAT INI), sewaPortion =
// total_price dikurangi keduanya (menyerap SEMUA diskon/voucher/potongan
// ke sewa, BUKAN dipecah proporsional ke barang/jasa -- begitulah cara
// Laporan menghitungnya; jangan diubah di sini tanpa mengubah Laporan
// juga). Ketiga porsi ini SELALU berjumlah persis total_price.
export function bookingSaleCategoryPortions(b: HistoryBooking): { sewaPortion: number; barangPortion: number; jasaPortion: number } {
  let barangPortion = 0;
  let jasaPortion = 0;
  for (const s of b.saleItems) {
    if (s.is_service) jasaPortion += s.subtotal;
    else barangPortion += s.subtotal;
  }
  const sewaPortion = b.total_price - (barangPortion + jasaPortion);
  return { sewaPortion, barangPortion, jasaPortion };
}

// Membagi SATU angka milik booking ini (dp_paid sudah dibayar, atau sisa
// tagihan) jadi porsi sewa/barang/jasa PROPORSIONAL dengan porsi masing-
// masing kategori di total_price (brief 21 Des 2026, kartu ringkasan
// Riwayat) -- menerapkan rasio dari bookingSaleCategoryPortions() di atas
// ke angka lain, bukan rumus baru. Tanpa barang jual sama sekali (kasus
// paling umum): jalur pintas mengembalikan seluruhnya ke sewa TANPA
// pembagian/pembulatan apa pun -- rental tanpa barang jual di booking
// manapun selalu dapat hasil IDENTIK dengan sebelum fungsi ini ada
// (regresi, poin 4 brief). barang+jasa+sewa SELALU persis = amount (sewa
// dihitung dari sisa pengurangan, bukan perkalian rasio ketiga kalinya,
// pola sama splitSaleAmountByService di atas).
export function splitBookingAmountByCategory(b: HistoryBooking, amount: number): { sewa: number; barang: number; jasa: number } {
  const { barangPortion, jasaPortion } = bookingSaleCategoryPortions(b);
  const saleTotal = barangPortion + jasaPortion;
  if (saleTotal === 0) return { sewa: amount, barang: 0, jasa: 0 };
  // total_price=0 padahal ada barang jual (kasus langka, mis. seluruh
  // transaksi dipotong diskon jadi Rp0) -- pakai saleTotal sebagai
  // penyebut supaya tidak pernah membagi dengan nol.
  const denom = b.total_price !== 0 ? b.total_price : saleTotal;
  const barang = amount * (barangPortion / denom);
  const jasa = amount * (jasaPortion / denom);
  return { sewa: amount - barang - jasa, barang, jasa };
}
