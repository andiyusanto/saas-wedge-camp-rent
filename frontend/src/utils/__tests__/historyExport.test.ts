// Unit test Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration
// 066) -- computeHistorySummary() ikut menjumlahkan pendapatanBarangJual
// TERPISAH dari omset (omset = Σ total_price, yang SUDAH gabungan sewa+
// barang jual sejak fitur ini -- tidak dijumlah dobel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHistorySummary, computeSalesSummary, buildDepositExcelColumns } from '../historyExport.js';
import { buildMonthlyReport } from '../reportAggregation.js';
import type { HistoryBooking, HistorySale } from '../../hooks/useHistory.js';

function booking(overrides: Partial<HistoryBooking>): HistoryBooking {
  return {
    id: 'b1',
    booking_number: 'SWL-1',
    status: 'selesai',
    start_date: '2026-01-10',
    end_date: '2026-01-11',
    total_price: 10_000,
    dp_paid: 10_000,
    customer: null,
    items: [],
    saleItems: [],
    penalties: [],
    payments: [],
    rental_day_mode: 'per_hari_kalender',
    extra_charges: [],
    cancel_settled_at: null,
    cancel_settled_choice: null,
    cancel_forfeit_amount: 0,
    cancel_forfeit_reason: null,
    cancel_forfeit_by_name: null,
    cancel_forfeit_at: null,
    ...overrides,
  };
}

test('computeHistorySummary: pendapatanBarangJual dijumlah terpisah, omset TIDAK dobel-hitung', () => {
  const b = booking({
    total_price: 30_000,
    saleItems: [{ sale_item_id: 'baterai', name: 'Baterai AA', quantity: 2, price_at_booking: 10_000, subtotal: 20_000 }],
  });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.omset, 30_000);
  assert.equal(summary.pendapatanBarangJual, 20_000);
});

test('computeHistorySummary: tanpa barang jual, pendapatanBarangJual=0 (regresi)', () => {
  const b = booking({ total_price: 30_000, saleItems: [] });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.pendapatanBarangJual, 0);
  assert.equal(summary.omset, 30_000);
});

// Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH dari
// omset (pola denda), ikut piutang via computeRemainingBalance.
test('computeHistorySummary: totalBiayaLain dijumlah terpisah, TIDAK ikut omset', () => {
  const b = booking({ total_price: 30_000, dp_paid: 0, extra_charges: [{ name: 'Ongkir antar', amount: 15_000 }] });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.omset, 30_000);
  assert.equal(summary.totalBiayaLain, 15_000);
  assert.equal(summary.piutang, 45_000);
});

test('computeHistorySummary: tanpa biaya lain, totalBiayaLain=0 (regresi)', () => {
  const b = booking({ total_price: 30_000, dp_paid: 30_000 });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.totalBiayaLain, 0);
  assert.equal(summary.piutang, 0);
});

function sale(overrides: Partial<HistorySale>): HistorySale {
  return {
    total_price: 20_000,
    status: 'selesai',
    serviceOrder: null,
    payments: [],
    ...overrides,
  } as HistorySale;
}

test('computeSalesSummary: Jual Cepat biasa dianggap lunas, Order Jasa pakai pembayaran', () => {
  const order = sale({
    total_price: 50_000,
    serviceOrder: { work_status: 'dikerjakan' } as HistorySale['serviceOrder'],
    payments: [{ amount: 10_000 } as HistorySale['payments'][number]],
  });
  const lunasLebih = sale({
    total_price: 30_000,
    serviceOrder: { work_status: 'diambil' } as HistorySale['serviceOrder'],
    payments: [{ amount: 35_000 } as HistorySale['payments'][number]],
  });
  const s = computeSalesSummary([sale({}), order, lunasLebih]);
  assert.equal(s.totalTransaksi, 3);
  assert.equal(s.sudahDiterima, 20_000 + 10_000 + 35_000);
  assert.equal(s.piutang, 40_000);
});

test('computeSalesSummary: kosong = nol', () => {
  assert.deepEqual(computeSalesSummary([]), {
    totalTransaksi: 0,
    sudahDiterima: 0,
    piutang: 0,
    sudahDiterimaBarang: 0,
    sudahDiterimaJasa: 0,
    piutangBarang: 0,
    piutangJasa: 0,
  });
});

// Barang vs Jasa (brief 21 Des 2026, kartu ringkasan Riwayat) -- rasio
// SAMA PERSIS dengan Laporan (reportAggregation.ts splitSaleNetByService,
// lihat pricingParity-style cek di reportAggregation.test.ts). Invariant
// wajib di SETIAP kasus: goods+services harus selalu persis = angka lama
// (sebelum dipecah), tidak pernah meleset karena pembulatan.
function line(overrides: Partial<HistorySale['lines'][number]>): HistorySale['lines'][number] {
  return { line_id: 'l1', sale_item_id: 'si1', name: 'Barang', quantity: 1, price_at_sale: 0, subtotal: 0, is_service: false, ...overrides };
}

test('computeSalesSummary: Jual Cepat barang-saja -> semua masuk Barang, Jasa=0', () => {
  const s = sale({ total_price: 40_000, lines: [line({ subtotal: 40_000, is_service: false })] });
  const summary = computeSalesSummary([s]);
  assert.equal(summary.sudahDiterimaBarang, 40_000);
  assert.equal(summary.sudahDiterimaJasa, 0);
  assert.equal(summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeSalesSummary: Jual Cepat jasa-saja -> semua masuk Jasa, Barang=0', () => {
  const s = sale({ total_price: 40_000, lines: [line({ subtotal: 40_000, is_service: true })] });
  const summary = computeSalesSummary([s]);
  assert.equal(summary.sudahDiterimaJasa, 40_000);
  assert.equal(summary.sudahDiterimaBarang, 0);
  assert.equal(summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeSalesSummary: Jual Cepat campur barang+jasa -> proporsional, jumlah persis net', () => {
  const s = sale({
    total_price: 90_000, // net, tanpa potongan
    lines: [line({ subtotal: 60_000, is_service: false }), line({ line_id: 'l2', subtotal: 30_000, is_service: true })],
  });
  const summary = computeSalesSummary([s]);
  // rasio 60/90 : 30/90 -> goods=60.000, jasa=30.000 (sama persis karena total_price=gross, tanpa potongan)
  assert.equal(summary.sudahDiterimaBarang, 60_000);
  assert.equal(summary.sudahDiterimaJasa, 30_000);
  assert.equal(summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeSalesSummary: campur barang+jasa dengan potongan manual -> goods+services tetap persis = net', () => {
  // gross 60.000 (barang) + 30.000 (jasa) = 90.000, potongan manual 15.000 -> total_price net = 75.000
  const s = sale({
    total_price: 75_000,
    lines: [line({ subtotal: 60_000, is_service: false }), line({ line_id: 'l2', subtotal: 30_000, is_service: true })],
    manual_discount_amount: 15_000,
  });
  const summary = computeSalesSummary([s]);
  assert.equal(summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
  assert.equal(summary.sudahDiterima, 75_000);
  // proporsional: barang = 75.000 * (60.000/90.000) = 50.000, jasa = 25.000
  assert.equal(summary.sudahDiterimaBarang, 50_000);
  assert.equal(summary.sudahDiterimaJasa, 25_000);
});

test('computeSalesSummary: Order Jasa "bayar saat ambil" belum lunas -> paid & sisa ikut dipecah proporsional, jumlah tetap persis', () => {
  // campur barang+jasa, baru dibayar sebagian (mis. DP), sisanya piutang
  const s = sale({
    total_price: 100_000,
    serviceOrder: { work_status: 'dikerjakan' } as HistorySale['serviceOrder'],
    payments: [{ amount: 40_000 } as HistorySale['payments'][number]],
    lines: [line({ subtotal: 70_000, is_service: false }), line({ line_id: 'l2', subtotal: 30_000, is_service: true })],
  });
  const summary = computeSalesSummary([s]);
  assert.equal(summary.sudahDiterima, 40_000);
  assert.equal(summary.piutang, 60_000);
  // invariant: goods+services SELALU persis = angka lama, untuk paid MAUPUN piutang
  assert.equal(summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
  assert.equal(summary.piutangBarang + summary.piutangJasa, summary.piutang);
  // rasio 70/100 diterapkan ke paid (40rb) dan ke sisa (60rb)
  assert.equal(summary.sudahDiterimaBarang, 28_000);
  assert.equal(summary.sudahDiterimaJasa, 12_000);
  assert.equal(summary.piutangBarang, 42_000);
  assert.equal(summary.piutangJasa, 18_000);
});

test('computeSalesSummary: campuran beberapa sale -> invariant tetap berlaku di agregat', () => {
  const goodsOnly = sale({ total_price: 40_000, lines: [line({ subtotal: 40_000, is_service: false })] });
  const servicesOnly = sale({ total_price: 20_000, lines: [line({ subtotal: 20_000, is_service: true })] });
  const mixedOrder = sale({
    total_price: 100_000,
    serviceOrder: { work_status: 'dikerjakan' } as HistorySale['serviceOrder'],
    payments: [{ amount: 40_000 } as HistorySale['payments'][number]],
    lines: [line({ subtotal: 70_000, is_service: false }), line({ line_id: 'l2', subtotal: 30_000, is_service: true })],
  });
  const summary = computeSalesSummary([goodsOnly, servicesOnly, mixedOrder]);
  assert.equal(summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
  assert.equal(summary.piutangBarang + summary.piutangJasa, summary.piutang);
});

// Barang jual DI DALAM transaksi sewa (bug 21 Des 2026: kartu Riwayat
// vs Laporan tidak sepakat) -- computeHistorySummary() sekarang memisah
// sudahDiterima/piutang jadi sewa/barang/jasa, rasionya WAJIB sama persis
// dengan reportAggregation.ts buildMonthlyReport (barangPortion/
// jasaPortion = Σ subtotal booking_sale_items bruto, sewaPortion =
// total_price - keduanya -- diskon/voucher/potongan SELALU diserap ke
// sewa, tidak pernah dipecah proporsional ke barang/jasa, apa pun nilai
// toggle discount_applies_to_sale_items).
function saleItem(overrides: Partial<HistoryBooking['saleItems'][number]>): HistoryBooking['saleItems'][number] {
  return { sale_item_id: 'si1', name: 'Baterai AA', quantity: 1, price_at_booking: 0, subtotal: 0, is_service: false, ...overrides };
}

test('computeHistorySummary: sewa TANPA barang jual sama sekali -> *Barang=*Jasa=0, *Sewa=angka lama persis (regresi)', () => {
  const b = booking({ total_price: 50_000, dp_paid: 30_000, saleItems: [] });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.sudahDiterimaSewa, 30_000);
  assert.equal(summary.sudahDiterimaBarang, 0);
  assert.equal(summary.sudahDiterimaJasa, 0);
  assert.equal(summary.piutangSewa, 20_000);
  assert.equal(summary.piutangBarang, 0);
  assert.equal(summary.piutangJasa, 0);
  // Invariant (a): sewa+barang+jasa = angka total lama persis.
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
  assert.equal(summary.piutangSewa + summary.piutangBarang + summary.piutangJasa, summary.piutang);
});

test('computeHistorySummary: sewa+barang (lunas penuh) -> barang = subtotal bruto, sewa = sisa', () => {
  // sewa katalog 70.000 + barang jual bruto 30.000 = total_price 100.000 (tanpa diskon).
  const b = booking({
    total_price: 100_000,
    dp_paid: 100_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.sudahDiterimaSewa, 70_000);
  assert.equal(summary.sudahDiterimaBarang, 30_000);
  assert.equal(summary.sudahDiterimaJasa, 0);
  assert.equal(summary.piutangSewa, 0);
  assert.equal(summary.piutangBarang, 0);
  assert.equal(summary.piutangJasa, 0);
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeHistorySummary: sewa+jasa (lunas penuh) -> jasa = subtotal bruto, sewa = sisa', () => {
  const b = booking({
    total_price: 80_000,
    dp_paid: 80_000,
    saleItems: [saleItem({ sale_item_id: 'cuci', name: 'Jasa Cuci Tenda', subtotal: 25_000, is_service: true })],
  });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.sudahDiterimaSewa, 55_000);
  assert.equal(summary.sudahDiterimaBarang, 0);
  assert.equal(summary.sudahDiterimaJasa, 25_000);
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeHistorySummary: sewa+barang DENGAN diskon member berlaku ke barang jual -> diskon tetap diserap ke sewa, barang tetap bruto', () => {
  // Katalog: sewa 70.000 + barang jual bruto 30.000 = 100.000. Diskon
  // member 10% berlaku ke SEMUA (discount_applies_to_sale_items=true) ->
  // total_price net 90.000. booking_sale_items.subtotal TETAP snapshot
  // bruto (30.000, tidak ikut dipotong per baris -- migration 034/073).
  const b = booking({
    total_price: 90_000,
    dp_paid: 90_000,
    discount_amount: 10_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.sudahDiterimaBarang, 30_000);
  assert.equal(summary.sudahDiterimaSewa, 60_000);
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeHistorySummary: sewa+barang TANPA diskon berlaku ke barang jual -> hasil formula sama (diskon cuma mengubah total_price, bukan rumus)', () => {
  // Katalog: sewa 70.000 didiskon 10% jadi 63.000 (discount_applies_to_sale_items=false)
  // + barang jual bruto 30.000 (tidak ikut diskon) = total_price 93.000.
  const b = booking({
    total_price: 93_000,
    dp_paid: 93_000,
    discount_amount: 7_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.sudahDiterimaBarang, 30_000);
  assert.equal(summary.sudahDiterimaSewa, 63_000);
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
});

test('computeHistorySummary: DP parsial (dp_paid < total_price) dengan barang jual -> dp_paid & sisa tagihan dipecah proporsional rasio total_price yang sama', () => {
  // sewa 70.000 + barang 30.000 = total_price 100.000, DP baru 40.000
  // (sisa 60.000, tanpa denda/biaya lain).
  const b = booking({
    total_price: 100_000,
    dp_paid: 40_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const summary = computeHistorySummary([b]);
  assert.equal(summary.sudahDiterimaBarang, 12_000); // 40.000 * 30/100
  assert.equal(summary.sudahDiterimaSewa, 28_000);
  assert.equal(summary.piutangBarang, 18_000); // 60.000 * 30/100
  assert.equal(summary.piutangSewa, 42_000);
  // Invariant (a) untuk kedua angka (sudah dibayar DAN sisa tagihan).
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
  assert.equal(summary.piutangSewa + summary.piutangBarang + summary.piutangJasa, summary.piutang);
});

test('computeHistorySummary: campuran beberapa booking (tanpa/barang/jasa/dp parsial) -> invariant (a) tetap berlaku di agregat', () => {
  const noSale = booking({ id: 'b1', total_price: 50_000, dp_paid: 50_000, saleItems: [] });
  const goodsOnly = booking({
    id: 'b2',
    total_price: 100_000,
    dp_paid: 100_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const servicesOnly = booking({
    id: 'b3',
    total_price: 80_000,
    dp_paid: 80_000,
    saleItems: [saleItem({ sale_item_id: 'cuci', subtotal: 25_000, is_service: true })],
  });
  const partialDp = booking({
    id: 'b4',
    total_price: 100_000,
    dp_paid: 40_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const summary = computeHistorySummary([noSale, goodsOnly, servicesOnly, partialDp]);
  assert.equal(summary.sudahDiterimaSewa + summary.sudahDiterimaBarang + summary.sudahDiterimaJasa, summary.sudahDiterima);
  assert.equal(summary.piutangSewa + summary.piutangBarang + summary.piutangJasa, summary.piutang);
});

// Invariant (b): untuk booking yang LUNAS PENUH (dp_paid = total_price,
// jadi "sudah diterima" = "pendapatan" transaksi itu persis), Barang/Jasa
// kartu Riwayat (computeHistorySummary) untuk periode tertentu WAJIB sama
// persis dengan Penjualan Barang/Pendapatan Jasa Laporan Bagian A
// (buildMonthlyReport) untuk dataset booking yang sama di bulan itu --
// dua rumus ini TIDAK BOLEH diam-diam beda (bug asal brief ini).
test('invariant (b): kartu Riwayat Barang/Jasa (booking lunas penuh) = Laporan pendapatanBarang/pendapatanJasa bulan yang sama', () => {
  const bulanFeb = '2026-02';
  const b1 = booking({
    id: 'b1',
    start_date: `${bulanFeb}-05`,
    end_date: `${bulanFeb}-07`,
    total_price: 100_000,
    dp_paid: 100_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false })],
  });
  const b2 = booking({
    id: 'b2',
    start_date: `${bulanFeb}-12`,
    end_date: `${bulanFeb}-13`,
    total_price: 80_000,
    dp_paid: 80_000,
    saleItems: [saleItem({ sale_item_id: 'cuci', subtotal: 25_000, is_service: true })],
  });
  const b3 = booking({
    id: 'b3',
    start_date: `${bulanFeb}-20`,
    end_date: `${bulanFeb}-21`,
    total_price: 93_000,
    dp_paid: 93_000,
    discount_amount: 7_000,
    saleItems: [saleItem({ subtotal: 30_000, is_service: false }), saleItem({ sale_item_id: 'cuci2', subtotal: 10_000, is_service: true })],
  });
  const bookingsInYear = [b1, b2, b3];

  const cardSummary = computeHistorySummary(bookingsInYear);
  const laporanRows = buildMonthlyReport(bookingsInYear, new Map());
  const febRow = laporanRows.find((r) => r.month === 2)!;

  assert.equal(cardSummary.sudahDiterimaBarang, febRow.pendapatanBarang);
  assert.equal(cardSummary.sudahDiterimaJasa, febRow.pendapatanJasa);
  // Dua rumus itu sama-sama menyerap diskon ke sewa, bukan ke barang/jasa.
  assert.equal(cardSummary.sudahDiterimaSewa, febRow.pendapatanSewa);
});

// Jaminan uang di sheet Excel "Transaksi" (brief 22 Des 2026, peminta
// Varisha Outdoor) -- buildDepositExcelColumns() murni (tanpa exceljs),
// dipakai langsung oleh downloadHistoryExcel().
test('buildDepositExcelColumns: tanpa deposit sama sekali -> regresi, kolom baru cuma "-"', () => {
  const cols = buildDepositExcelColumns([], 'aktif');
  assert.deepEqual(cols, { jenisJaminan: '-', jaminanUang: null, statusJaminan: '-' });
});

test('buildDepositExcelColumns: 1 deposit KTP, booking aktif -> jenis KTP, jaminan uang null, status Ditahan', () => {
  const cols = buildDepositExcelColumns([{ type: 'ktp', amount: null, status: 'ditahan' }], 'aktif');
  assert.deepEqual(cols, { jenisJaminan: 'KTP', jaminanUang: null, statusJaminan: 'Ditahan' });
});

test('buildDepositExcelColumns: 1 deposit uang, booking dipesan (belum diambil) -> status "Rencana saat ambil"', () => {
  const cols = buildDepositExcelColumns([{ type: 'uang', amount: 500000, status: 'ditahan' }], 'dipesan');
  assert.deepEqual(cols, { jenisJaminan: 'Uang', jaminanUang: 500000, statusJaminan: 'Rencana saat ambil' });
});

test('buildDepositExcelColumns: deposit uang sudah dikembalikan, booking selesai -> status Dikembalikan', () => {
  const cols = buildDepositExcelColumns([{ type: 'uang', amount: 500000, status: 'dikembalikan' }], 'selesai');
  assert.deepEqual(cols, { jenisJaminan: 'Uang', jaminanUang: 500000, statusJaminan: 'Dikembalikan' });
});

test('buildDepositExcelColumns: >1 deposit (ganti jenis jaminan saat Ambil) -> jenis digabung koma, uang dijumlahkan', () => {
  const cols = buildDepositExcelColumns(
    [
      { type: 'ktp', amount: null, status: 'dikembalikan' },
      { type: 'uang', amount: 300000, status: 'ditahan' },
      { type: 'uang', amount: 200000, status: 'ditahan' },
    ],
    'aktif',
  );
  assert.deepEqual(cols, { jenisJaminan: 'KTP, Uang', jaminanUang: 500000, statusJaminan: 'Ditahan' });
});
