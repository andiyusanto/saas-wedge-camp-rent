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
  assert.deepEqual(computeSalesSummary([]), { totalTransaksi: 0, sudahDiterima: 0, piutang: 0 });
});
