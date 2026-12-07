// Salinan backend dari computeItemRentalPrice() — lihat
// frontend/src/utils/formatters.ts untuk penjelasan semantik lengkap
// (tarif PER HARI itu sendiri, bukan total kumulatif ala Bilbo) dan
// migrations/034_tiered_daily_pricing.sql untuk alasan kolom. Dipakai
// oleh lib/penalty.ts (denda keterlambatan bertingkat) dan
// lib/demoReset.ts (data demo) — satu definisi per runtime, jaga tetap
// sinkron dengan salinan frontend & scripts/seed-demo.mjs (beda runtime,
// tidak bisa saling import).
export type ItemDayRates = {
  price_per_day: number;
  day2_rate: number;
  day3_rate: number;
  day4_rate: number;
  day5_rate: number;
  extra_day_rate: number;
};

function dailyRateForDay(rates: ItemDayRates, day: number): number {
  switch (day) {
    case 1:
      return rates.price_per_day;
    case 2:
      return rates.day2_rate;
    case 3:
      return rates.day3_rate;
    case 4:
      return rates.day4_rate;
    case 5:
      return rates.day5_rate;
    default:
      return rates.extra_day_rate;
  }
}

export function computeItemRentalPrice(rates: ItemDayRates, days: number): number {
  if (days <= 0) return 0;
  let total = 0;
  for (let day = 1; day <= Math.min(days, 5); day++) total += dailyRateForDay(rates, day);
  if (days > 5) total += (days - 5) * rates.extra_day_rate;
  return total;
}

// Total booking dari tarif SNAPSHOT booking_items.*_at_booking untuk N
// hari (Tahap 2, migration 055 — Ubah Jadwal/Perpanjang, dipakai saat
// jumlah hari berubah). Baris lama (day2_rate_at_booking null, dari
// sebelum migration 034) fallback ke tarif flat price_at_booking * days,
// perilaku sama seperti sebelum harga bertingkat ada.
export type BookingItemRatesSnapshot = {
  quantity: number;
  price_at_booking: number;
  day2_rate_at_booking: number | null;
  day3_rate_at_booking: number | null;
  day4_rate_at_booking: number | null;
  day5_rate_at_booking: number | null;
  extra_day_rate_at_booking: number | null;
};

export function computeBookingTotalPrice(items: BookingItemRatesSnapshot[], days: number): number {
  return items.reduce((sum, bi) => sum + computeBookingItemSubtotal(bi, days), 0);
}

// Subtotal SATU baris booking_items untuk N hari — diekstrak dari
// computeBookingTotalPrice() (Tahap 2, migration 055) supaya tidak ada
// dua tempat yang menduplikasi rumus "day2_rate_at_booking null ->
// fallback flat" yang sama. Dipakai `updateBookingItemSubtotals`
// (Ubah Jadwal/Perpanjang, routes/trackings.ts) dan `mergeBookingItemsForUpdate`
// (Ubah Alat, lib/bookingItems.ts, brief 14 Nov 2026).
// Paket Alat Tahap 1 (brief 15 Nov 2026, migration 064) -- harga paket
// dialokasikan ke tiap komponen supaya booking_items.subtotal tetap
// terisi per baris (struk, denda telat, Perpanjang/Ubah Jadwal semuanya
// baca booking_items, tidak tahu soal "paket" sama sekali). Dipanggil
// SEKALI per instance paket (bundle_quantity dikalikan DI LUAR fungsi
// ini, lihat routes/bookings.ts) -- rates di sini adalah tarif per 1
// instance resep.
export type BundleComponent = {
  item_id: string;
  quantityPerBundle: number;
  catalogRates: ItemDayRates;
};

export type AllocatedComponent = { item_id: string; subtotalPerInstance: number };

// Tarif gabungan komponen per tingkat hari, dipakai basis mode
// 'ikuti_alat' (dengan potongan opsional per tingkat) DAN basis
// proporsi alokasi di kedua mode.
export function combinedComponentRates(components: BundleComponent[]): ItemDayRates {
  const sum = (key: keyof ItemDayRates) =>
    components.reduce((total, c) => total + c.catalogRates[key] * c.quantityPerBundle, 0);
  return {
    price_per_day: sum('price_per_day'),
    day2_rate: sum('day2_rate'),
    day3_rate: sum('day3_rate'),
    day4_rate: sum('day4_rate'),
    day5_rate: sum('day5_rate'),
    extra_day_rate: sum('extra_day_rate'),
  };
}

// Potongan mode 'ikuti_alat' -- PER TINGKAT HARI (bukan ke total akhir
// N-hari sekaligus), supaya konsisten dengan "day-rate adalah satuan
// utama" yang dipakai di seluruh sistem harga bertingkat (034).
export function applyBundleDiscount(
  rates: ItemDayRates,
  discountType: 'percent' | 'nominal' | null,
  discountValue: number | null,
): ItemDayRates {
  if (!discountType || !discountValue) return rates;
  // Dibulatkan ke rupiah terdekat SETIAP TINGKAT (koordinator 16 Nov
  // 2026) -- tarif ganjil × persen bisa desimal (mis. Rp37.665 × 10% =
  // Rp3.766,5). Dibulatkan di sini (bukan di total akhir) supaya total
  // N-hari tetap konsisten dengan tarif per-hari yang ditampilkan.
  const apply = (v: number) =>
    Math.round(discountType === 'percent' ? Math.max(0, v * (1 - discountValue / 100)) : Math.max(0, v - discountValue));
  return {
    price_per_day: apply(rates.price_per_day),
    day2_rate: apply(rates.day2_rate),
    day3_rate: apply(rates.day3_rate),
    day4_rate: apply(rates.day4_rate),
    day5_rate: apply(rates.day5_rate),
    extra_day_rate: apply(rates.extra_day_rate),
  };
}

// Alokasi totalPerInstance (hasil computeItemRentalPrice atas tarif
// paket -- ikuti_alat setelah diskon, atau sendiri -- untuk N hari) ke
// tiap komponen, proporsional terhadap harga KATALOG ASLI mandiri
// komponen itu untuk N hari yang sama. Sisa pembulatan rupiah -> komponen
// PERTAMA (urutan resep), sesuai saran brief.
export function allocateBundlePrice(
  components: BundleComponent[],
  totalPerInstance: number,
  days: number,
): AllocatedComponent[] {
  const standalone = components.map((c) => computeItemRentalPrice(c.catalogRates, days) * c.quantityPerBundle);
  const standaloneSum = standalone.reduce((a, b) => a + b, 0);

  if (standaloneSum <= 0) {
    // Semua komponen Rp0 (jarang, mis. seluruhnya gratis) -- bagi rata.
    const equal = Math.floor(totalPerInstance / components.length);
    const result = components.map((c) => ({ item_id: c.item_id, subtotalPerInstance: equal }));
    result[0].subtotalPerInstance += totalPerInstance - equal * components.length;
    return result;
  }

  const raw = standalone.map((s) => Math.floor((s / standaloneSum) * totalPerInstance));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const remainder = totalPerInstance - rawSum;

  return components.map((c, i) => ({
    item_id: c.item_id,
    subtotalPerInstance: raw[i] + (i === 0 ? remainder : 0),
  }));
}

// Snapshot tarif *_at_booking untuk baris berpenanda paket (koordinator
// 15 Nov 2026) -- BUKAN tarif katalog asli komponen, melainkan tarif
// katalog dikali RASIO alokasi (subtotal paket yang diterima dari klien
// dibagi harga katalog mandiri komponen untuk N hari yang sama). Supaya
// komputeBookingItemSubtotal(ini, N) persis mereproduksi subtotal paket
// yang dialokasikan, dan untuk N+k hari (Perpanjang/Ubah Jadwal) hasilnya
// tetap proporsional terhadap "harga paket", bukan melompat ke harga
// katalog alat satuan. ratio dihitung sekali dari quantity+days+subtotal
// SAAT transaksi dibuat -- fallback ratio=0 kalau katalog komponen Rp0
// (tidak ada basis untuk menghitung rasio, konsisten dengan "gratis").
export function computeBundleComponentRatesSnapshot(
  catalogRates: ItemDayRates,
  quantity: number,
  days: number,
  subtotal: number,
): ItemDayRates {
  const standaloneTotal = quantity * computeItemRentalPrice(catalogRates, days);
  const ratio = standaloneTotal > 0 ? subtotal / standaloneTotal : 0;
  // Dibulatkan ke rupiah terdekat (koordinator 16 Nov 2026) -- rasio ×
  // tarif katalog bisa desimal. Konsekuensi: menjumlahkan tarif
  // terbulatkan ini untuk N hari yang SAMA bisa berselisih dari
  // `subtotal` asli sampai beberapa rupiah (selisih pembulatan per
  // tingkat) -- diterima, karena ini cuma memengaruhi Perpanjang/Ubah
  // Jadwal/denda telat (hari TAMBAHAN di luar transaksi awal), bukan
  // subtotal booking_items.subtotal yang sudah tersimpan terpisah.
  return {
    price_per_day: Math.round(catalogRates.price_per_day * ratio),
    day2_rate: Math.round(catalogRates.day2_rate * ratio),
    day3_rate: Math.round(catalogRates.day3_rate * ratio),
    day4_rate: Math.round(catalogRates.day4_rate * ratio),
    day5_rate: Math.round(catalogRates.day5_rate * ratio),
    extra_day_rate: Math.round(catalogRates.extra_day_rate * ratio),
  };
}

// Pelanggan + Member/Diskon (brief 23 Nov 2026, migration 073) -- dipakai
// Perpanjang/Ubah Jadwal/Ubah Alat (routes/trackings.ts) saat total
// DIHITUNG ULANG otomatis (bukan dari input manual vendor): bruto baru
// (dari computeBookingTotalPrice untuk hari BARU) didiskon dengan PERSEN
// SNAPSHOT booking itu (bookings.discount_percent, bukan jenis pelanggan
// yang berlaku SEKARANG -- pola rental_day_mode 049). Rumus SAMA dengan
// create_booking_atomic()/computeDiscountAmount() frontend -- round(bruto
// x persen/100). null/0 -> bruto apa adanya (regresi aman untuk booking
// tanpa diskon).
export function applyDiscountPercentToBruto(bruto: number, discountPercent: number | null): number {
  if (!discountPercent) return bruto;
  return bruto - Math.round((bruto * discountPercent) / 100);
}

// Nominal diskon (bukan net) dari bruto+persen -- dipakai caller yang
// perlu menyimpan ULANG bookings.discount_amount saat Perpanjang/Ubah
// Jadwal/Ubah Alat menghitung ulang total (supaya baris "Diskon ...%: -Rp
// Y" di struk tetap akurat terhadap total yang baru, bukan nominal lama
// dari saat transaksi pertama dibuat).
export function computeDiscountAmountFromPercent(bruto: number, discountPercent: number | null): number {
  if (!discountPercent) return 0;
  return Math.round((bruto * discountPercent) / 100);
}

// Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- PRATINJAU
// voucher untuk booking BARU (dipakai NewBookingModal.tsx/formatters.ts
// sebelum Simpan, rumus SAMA PERSIS blok voucher di create_booking_atomic
// SQL): basis = bruto PENUH kalau rental tidak menggabungkan diskon
// member+voucher, atau SISA setelah diskon member (memberDiscountAmount)
// kalau menggabungkan -- "voucher dari sisa harga". Hasil selalu diklem
// ke [0, basis] -- voucher nominal yang melebihi basis dipotong (clip),
// bukan membuat potongan negatif.
//
// CATATAN (koreksi 7 Des 2026, brief potongan manual): fungsi ini TIDAK
// dipakai di Perpanjang/Ubah Jadwal/Ubah Alat (routes/trackings.ts) --
// komentar versi sebelumnya keliru mengaku begitu. Recompute otomatis di
// ketiga endpoint itu memakai applyFlatDiscountsToBruto() di bawah,
// yang mengambil voucher_discount_amount APA ADANYA dari snapshot
// booking (flat Rp, bukan dihitung ulang dari tipe/persen voucher) --
// lebih sederhana dan tidak butuh query tambahan customer_vouchers/
// businesses LIVE untuk booking yang sudah ada.
export type VoucherType = 'nominal' | 'percent' | 'percent_capped';

export function computeVoucherDiscountAmount(
  bruto: number,
  memberDiscountAmount: number,
  combineWithMemberDiscount: boolean,
  voucherType: VoucherType,
  voucherValue: number,
  voucherPercentCap: number | null
): number {
  const base = combineWithMemberDiscount ? bruto - memberDiscountAmount : bruto;
  let amount: number;
  switch (voucherType) {
    case 'nominal':
      amount = voucherValue;
      break;
    case 'percent':
      amount = Math.round((base * voucherValue) / 100);
      break;
    case 'percent_capped':
      amount = Math.round((base * voucherValue) / 100);
      if (voucherPercentCap != null) amount = Math.min(amount, voucherPercentCap);
      break;
  }
  return Math.max(0, Math.min(amount, base));
}

// Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) + Voucher
// Pelanggan Setia (migration 090) -- dipakai Perpanjang/Ubah Jadwal/Ubah
// Alat (routes/trackings.ts) saat total DIHITUNG ULANG otomatis (bukan
// dari input manual vendor). BEDA dari diskon member (discount_amount,
// yang direkomputasi dari PERSEN snapshot karena memang persentase dari
// bruto) -- voucher_discount_amount dan manual_discount_amount SUDAH
// berupa NOMINAL Rp FLAT sejak dicatat (migration 090/092), jadi
// "tidak diskalakan" di sini artinya diambil APA ADANYA dari snapshot,
// bukan dihitung ulang dari formula (persen/tipe voucher) -- cukup
// dikurangkan dari bruto baru supaya total tetap KONSISTEN dengan baris
// "Voucher Setia: -Rp X" / "Potongan: -Rp X" yang tetap tampil di struk
// apa pun hasil recompute-nya. Diklem ke >= 0 (kedua potongan flat
// bersama tidak boleh membuat total negatif).
//
// Koreksi koordinator (brief potongan manual 2026-12-07): SEBELUM
// perbaikan ini, newTotalPrice di ketiga endpoint itu HANYA memotong
// diskon member (applyDiscountPercentToBruto) dan TIDAK PERNAH
// mengurangi voucher_discount_amount sama sekali -- celah nyata (bukan
// hipotetis): booking berisi voucher yang di-reschedule/diperpanjang/
// diubah alatnya (tanpa vendor mengisi total_price manual) akan
// menghasilkan total yang TIDAK memperhitungkan voucher, padahal baris
// "Voucher Setia: -Rp X" tetap tampil di struk (snapshotnya tidak
// disentuh) -- struk jadi tidak konsisten dengan total yang ditagih.
// Ditutup di sini sekaligus untuk potongan manual (fitur baru ini) supaya
// keduanya tidak mengulangi celah yang sama.
export function applyFlatDiscountsToBruto(
  bruto: number,
  voucherDiscountAmount: number | null,
  manualDiscountAmount: number | null,
): number {
  return Math.max(0, bruto - (voucherDiscountAmount || 0) - (manualDiscountAmount || 0));
}

// Pratinjau Potongan Harga Manual untuk booking BARU (dipakai
// NewBookingModal.tsx/formatters.ts sebelum Simpan) -- rumus SAMA PERSIS
// blok potongan manual di create_booking_atomic SQL (migration 092):
// potongan diterapkan TERAKHIR (setelah diskon member + voucher), diklem
// ke sisa yang masih ada dari brutoBase (supaya ketiga potongan gabungan
// tidak pernah melebihi brutoBase), bukan ke bruto mentah.
export function computeManualDiscountAmount(
  brutoBase: number,
  memberDiscountAmount: number,
  voucherDiscountAmount: number,
  requestedAmount: number,
): number {
  const remaining = Math.max(0, brutoBase - memberDiscountAmount - voucherDiscountAmount);
  return Math.min(Math.max(0, requestedAmount || 0), remaining);
}

export function computeBookingItemSubtotal(item: BookingItemRatesSnapshot, days: number): number {
  if (item.day2_rate_at_booking == null) {
    return item.quantity * item.price_at_booking * days;
  }
  const rates: ItemDayRates = {
    price_per_day: item.price_at_booking,
    day2_rate: item.day2_rate_at_booking,
    day3_rate: item.day3_rate_at_booking!,
    day4_rate: item.day4_rate_at_booking!,
    day5_rate: item.day5_rate_at_booking!,
    extra_day_rate: item.extra_day_rate_at_booking!,
  };
  return item.quantity * computeItemRentalPrice(rates, days);
}

// Salinan backend dari detectPackageDaysFromTiers()/tierAfterPackageDays()
// (frontend/src/utils/formatters.ts, brief denda Rp0 30 Nov 2026) --
// MURNI dari tarif (day2_rate sungguhan 0 = pola paket), TIDAK PERNAH
// menebak dari nama alat. Paritas dengan salinan frontend diverifikasi
// backend/src/lib/__tests__/priceLabelParity.test.ts. Lihat komentar
// lengkap di salinan frontend untuk alasan `certain`/fallback 0 beruntun.
export type PackageDaysDetection = { days: number; certain: boolean };

export function detectPackageDaysFromTiers(tiers: ItemDayRates, minRentalDays: number | null): PackageDaysDetection | null {
  if (tiers.day2_rate !== 0) return null;
  if (minRentalDays !== null && minRentalDays >= 2) return { days: minRentalDays, certain: true };
  const seq: [number, number][] = [
    [2, tiers.day3_rate],
    [3, tiers.day4_rate],
    [4, tiers.day5_rate],
  ];
  for (const [prevDay, rate] of seq) {
    if (rate !== 0) return { days: prevDay, certain: true };
  }
  return { days: 5, certain: tiers.extra_day_rate !== 0 };
}

export function tierAfterPackageDays(tiers: ItemDayRates, days: number): number {
  if (days <= 1) return tiers.day2_rate;
  if (days === 2) return tiers.day3_rate;
  if (days === 3) return tiers.day4_rate;
  if (days === 4) return tiers.day5_rate;
  return tiers.extra_day_rate;
}

// Label harga Etalase (brief Wasup 1 Des 2026, Bagian 1) -- MURNI dari
// tarif + min_rental_days, BUKAN nama alat/paket. Rendering HTML (format
// IDR, susunan kalimat) tetap di tiap runtime (routes/etalase.ts di
// sini, formatters.ts di frontend) -- fungsi ini cuma KEPUTUSAN
// data: kind + angka mentah yang dibutuhkan.
//
// 'flat' = tidak ada pola paket terdeteksi (day2_rate !== 0) -- alat
// flat ATAU bertingkat normal, tampilan TIDAK berubah dari sebelumnya.
// 'ambiguous' = day2_rate===0 tapi panjang paket TIDAK bisa dipastikan
// (semua tingkat 0 tanpa konfirmasi min_rental_days/extra_day_rate) --
// min_rental_days=1 TIDAK BISA membuat kind='package' dengan days=1,
// karena detectPackageDaysFromTiers mengabaikan minRentalDays<2 sama
// sekali (cabang >=2 SATU-SATUNYA tempat minRentalDays dipakai).
// 'package' = N hari terdeteksi PASTI -- extraRate diisi HANYA kalau
// SEMUA tingkat setelah N (day(N+1)..day5, extra_day_rate) SAMA
// nilainya DAN >0 (kalau tidak rata, null -- jangan tampilkan satu
// angka yang menyesatkan, brief eksplisit).
export type PriceLabelInfo =
  | { kind: 'flat' }
  | { kind: 'ambiguous' }
  | { kind: 'package'; days: number; totalForDays: number; extraRate: number | null };

function tierForDayNumber(tiers: ItemDayRates, dayNumber: number): number {
  if (dayNumber <= 1) return tiers.price_per_day;
  if (dayNumber === 2) return tiers.day2_rate;
  if (dayNumber === 3) return tiers.day3_rate;
  if (dayNumber === 4) return tiers.day4_rate;
  if (dayNumber === 5) return tiers.day5_rate;
  return tiers.extra_day_rate;
}

export function derivePriceLabel(tiers: ItemDayRates, minRentalDays: number | null): PriceLabelInfo {
  const detection = detectPackageDaysFromTiers(tiers, minRentalDays);
  if (detection === null) return { kind: 'flat' };
  if (!detection.certain) return { kind: 'ambiguous' };

  const n = detection.days;
  const totalForDays = computeItemRentalPrice(tiers, n);
  const firstAfter = tierAfterPackageDays(tiers, n);
  const restDayNumbers: number[] = [];
  for (let d = n + 1; d <= 6; d++) restDayNumbers.push(d);
  const allEqual = restDayNumbers.every((d) => tierForDayNumber(tiers, d) === firstAfter);
  const extraRate = allEqual && firstAfter > 0 ? firstAfter : null;
  return { kind: 'package', days: n, totalForDays, extraRate };
}

// Bug Bagian 5 brief Wasup (1 Des 2026) -- salinan 1:1 dari
// frontend/src/utils/formatters.ts (paritas diverifikasi
// bundleOwnTiersParity.test.ts). Lihat komentar lengkap di sana.
export type BundleOwnTiersInput = {
  price_per_day: number | null;
  day2_rate: number | null;
  day3_rate: number | null;
  day4_rate: number | null;
  day5_rate: number | null;
  extra_day_rate: number | null;
};

export function resolveBundleOwnTiers(bundle: BundleOwnTiersInput): ItemDayRates {
  const day1 = bundle.price_per_day ?? 0;
  const day2 = bundle.day2_rate ?? day1;
  const day3 = bundle.day3_rate ?? day2;
  const day4 = bundle.day4_rate ?? day3;
  const day5 = bundle.day5_rate ?? day4;
  const extra = bundle.extra_day_rate ?? day5;
  return { price_per_day: day1, day2_rate: day2, day3_rate: day3, day4_rate: day4, day5_rate: day5, extra_day_rate: extra };
}
