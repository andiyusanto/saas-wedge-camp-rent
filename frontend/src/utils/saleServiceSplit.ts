import type { HistorySale } from '../hooks/useHistory';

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
