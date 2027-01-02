import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChartSegmentValues,
  sumChartSegmentValues,
  getVisibleChartSegments,
  fillDailyChartDays,
  isSparseDailyAxisLabel,
  CHART_SEGMENT_ORDER,
} from '../reportChartSegments.js';
import type { ChartSegmentSource } from '../reportChartSegments.js';
import type { DailyReportRow } from '../reportAggregation.js';

function row(overrides: Partial<ChartSegmentSource> = {}): ChartSegmentSource {
  return {
    pendapatanSewa: 0,
    pendapatanBarang: 0,
    pendapatanJasa: 0,
    dendaTelat: 0,
    dendaKerusakan: 0,
    biayaLain: 0,
    pembatalanHangus: 0,
    totalPemasukan: 0,
    ...overrides,
  };
}

test('buildChartSegmentValues -- jumlah 5 segmen SAMA PERSIS dengan totalPemasukan baris itu (poin 2 brief)', () => {
  const r = row({
    pendapatanSewa: 1_900_000,
    pendapatanBarang: 150_000,
    pendapatanJasa: 25_000,
    dendaTelat: 40_000,
    dendaKerusakan: 10_000,
    biayaLain: 15_000,
    pembatalanHangus: 25_000,
    totalPemasukan: 1_900_000 + 150_000 + 25_000 + 40_000 + 10_000 + 15_000 + 25_000,
  });
  const values = buildChartSegmentValues(r);
  assert.equal(sumChartSegmentValues(values), r.totalPemasukan);
  assert.equal(values.sewa, 1_900_000);
  assert.equal(values.barang, 150_000);
  assert.equal(values.jasa, 25_000);
  assert.equal(values.denda, 50_000); // telat + kerusakan digabung
  assert.equal(values.lainnya, 40_000); // biayaLain + pembatalanHangus digabung
});

test('buildChartSegmentValues -- baris nol (hari/bulan tanpa transaksi) menghasilkan semua segmen nol', () => {
  const values = buildChartSegmentValues(row());
  assert.equal(sumChartSegmentValues(values), 0);
  for (const key of CHART_SEGMENT_ORDER) assert.equal(values[key], 0);
});

test('buildChartSegmentValues -- parity acak beberapa kombinasi (fuzz kecil)', () => {
  const cases: ChartSegmentSource[] = [
    row({ pendapatanSewa: 500_000, totalPemasukan: 500_000 }),
    row({ dendaTelat: 12_000, dendaKerusakan: 8_000, totalPemasukan: 20_000 }),
    row({ biayaLain: 5_000, pembatalanHangus: 30_000, totalPemasukan: 35_000 }),
    row({
      pendapatanSewa: 105_000,
      pendapatanBarang: 30_000,
      pendapatanJasa: 25_000,
      dendaKerusakan: 25_000,
      totalPemasukan: 185_000,
    }),
  ];
  for (const c of cases) {
    assert.equal(sumChartSegmentValues(buildChartSegmentValues(c)), c.totalPemasukan);
  }
});

test('getVisibleChartSegments -- hanya segmen yang ada datanya di SELURUH batang (bukan per batang)', () => {
  const values = [
    buildChartSegmentValues(row({ pendapatanSewa: 100, totalPemasukan: 100 })),
    buildChartSegmentValues(row({ pendapatanBarang: 50, totalPemasukan: 50 })),
    buildChartSegmentValues(row()), // bulan/hari kosong -- tidak mempengaruhi
  ];
  const visible = getVisibleChartSegments(values);
  assert.deepEqual(visible, ['sewa', 'barang']);
});

test('getVisibleChartSegments -- semua nol menghasilkan array kosong', () => {
  const values = [buildChartSegmentValues(row()), buildChartSegmentValues(row())];
  assert.deepEqual(getVisibleChartSegments(values), []);
});

test('getVisibleChartSegments -- urutan tetap mengikuti CHART_SEGMENT_ORDER', () => {
  const values = [
    buildChartSegmentValues(
      row({
        pendapatanSewa: 1,
        pendapatanBarang: 1,
        pendapatanJasa: 1,
        dendaTelat: 1,
        biayaLain: 1,
        totalPemasukan: 5,
      }),
    ),
  ];
  assert.deepEqual(getVisibleChartSegments(values), ['sewa', 'barang', 'jasa', 'denda', 'lainnya']);
});

function dailyRow(date: string, overrides: Partial<DailyReportRow> = {}): DailyReportRow {
  return {
    date,
    pendapatanSewa: 0,
    pendapatanBarang: 0,
    pendapatanJasa: 0,
    dendaTelat: 0,
    dendaKerusakan: 0,
    totalPemasukan: 0,
    sudahDiterima: 0,
    piutang: 0,
    uangDiterima: 0,
    diskon: 0,
    voucher: 0,
    potongan: 0,
    dendaDibebaskanJumlah: 0,
    dendaDibebaskanNilai: 0,
    biayaLain: 0,
    pembatalanHangus: 0,
    potonganPenjualan: 0,
    jumlahTransaksi: 0,
    jumlahPenjualan: 0,
    rataRata: null,
    diterimaPerMethod: { tunai: 0, transfer: 0, qris: 0, tidakTercatat: 0 },
    ...overrides,
  };
}

test('fillDailyChartDays -- mengisi SEMUA hari di bulan itu, hari yang tidak ada di dailyRows jadi nol (bukan dihilangkan)', () => {
  const dailyRows = [
    dailyRow('2027-01-18', { pendapatanSewa: 105_000, totalPemasukan: 105_000 }),
    dailyRow('2027-01-02', { pendapatanSewa: 70_000, pendapatanBarang: 30_000, pendapatanJasa: 25_000, pembatalanHangus: 25_000, totalPemasukan: 150_000 }),
  ];
  const filled = fillDailyChartDays(dailyRows, 2027, 1);
  assert.equal(filled.length, 31); // Januari = 31 hari, SEMUA tampil, bukan cuma 2 yang ada transaksi
  assert.equal(filled[0].date, '2027-01-01');
  assert.equal(filled[30].date, '2027-01-31');
  const day18 = filled.find((r) => r.date === '2027-01-18')!;
  assert.equal(day18.totalPemasukan, 105_000);
  const day1 = filled.find((r) => r.date === '2027-01-01')!;
  assert.equal(day1.totalPemasukan, 0); // tidak ada di dailyRows -- nol, BUKAN hilang dari array
  const day2 = filled.find((r) => r.date === '2027-01-02')!;
  assert.equal(day2.totalPemasukan, 150_000);
});

test('fillDailyChartDays -- bulan Februari tahun kabisat tetap 29 hari', () => {
  const filled = fillDailyChartDays([], 2028, 2);
  assert.equal(filled.length, 29);
});

test('isSparseDailyAxisLabel -- hanya 1/5/10/15/20/25/hari terakhir yang true', () => {
  const lastDay = 31;
  const expectedTrue = [1, 5, 10, 15, 20, 25, 31];
  for (let d = 1; d <= lastDay; d++) {
    assert.equal(isSparseDailyAxisLabel(d, lastDay), expectedTrue.includes(d), `day ${d}`);
  }
});

test('isSparseDailyAxisLabel -- hari terakhir bulan pendek (28) tetap tampil walau bukan kelipatan 5', () => {
  assert.equal(isSparseDailyAxisLabel(28, 28), true);
  assert.equal(isSparseDailyAxisLabel(27, 28), false);
});
