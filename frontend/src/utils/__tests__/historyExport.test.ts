// Unit test Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration
// 066) -- computeHistorySummary() ikut menjumlahkan pendapatanBarangJual
// TERPISAH dari omset (omset = Σ total_price, yang SUDAH gabungan sewa+
// barang jual sejak fitur ini -- tidak dijumlah dobel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHistorySummary, computeSalesSummary } from '../historyExport.js';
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
