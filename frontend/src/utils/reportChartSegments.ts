import type { DailyReportRow } from './reportAggregation';

// Grafik batang bertumpuk 5 warna (brief 2 Jan 2027, keputusan
// research/keputusan/2026-12-25-grafik-laporan-5-warna-kandidat.md +
// tambahan 2 Jan 2027) -- dipakai Laporan Per Bulan (12 batang) DAN Per
// Hari (satu batang per hari). Fungsi murni di sini MEMBACA baris yang
// SUDAH DIHITUNG (MonthlyReportRow/DailyReportRow), TIDAK ada rumus
// pemasukan baru -- cuma menyusun ulang kolom yang sudah ada jadi 5
// kelompok warna.

export type ChartSegmentKey = 'sewa' | 'barang' | 'jasa' | 'denda' | 'lainnya';

export const CHART_SEGMENT_ORDER: ChartSegmentKey[] = ['sewa', 'barang', 'jasa', 'denda', 'lainnya'];

export const CHART_SEGMENT_COLORS: Record<ChartSegmentKey, string> = {
  sewa: '#2B4739',
  barang: '#B07D2B',
  jasa: '#4F7F8C',
  denda: '#A8412E',
  lainnya: '#8A8368',
};

export const CHART_SEGMENT_LABELS: Record<ChartSegmentKey, string> = {
  sewa: 'Sewa',
  barang: 'Barang',
  jasa: 'Jasa',
  denda: 'Denda',
  lainnya: 'Lainnya',
};

// Baris sumber minimal yang dibutuhkan -- cocok untuk MonthlyReportRow
// MAUPUN DailyReportRow (keduanya punya field ini dengan nama+arti yang
// sama persis, lihat reportAggregation.ts).
export type ChartSegmentSource = {
  pendapatanSewa: number;
  pendapatanBarang: number;
  pendapatanJasa: number;
  dendaTelat: number;
  dendaKerusakan: number;
  biayaLain: number;
  pembatalanHangus: number;
  totalPemasukan: number;
};

// Denda (telat+rusak/hilang digabung) dan Lainnya (biaya lain+pendapatan
// pembatalan digabung) -- poin 2 brief. Jumlah kelima nilai ini SELALU
// persis sama dengan totalPemasukan baris itu (diverifikasi test,
// poin 2 brief "test wajib") -- karena totalPemasukan di
// buildMonthlyReport/buildDailyReport sendiri dijumlah dari rincian yang
// SAMA PERSIS (lihat reportAggregation.ts).
export function buildChartSegmentValues(row: ChartSegmentSource): Record<ChartSegmentKey, number> {
  return {
    sewa: row.pendapatanSewa,
    barang: row.pendapatanBarang,
    jasa: row.pendapatanJasa,
    denda: row.dendaTelat + row.dendaKerusakan,
    lainnya: row.biayaLain + row.pembatalanHangus,
  };
}

export function sumChartSegmentValues(values: Record<ChartSegmentKey, number>): number {
  return CHART_SEGMENT_ORDER.reduce((sum, key) => sum + values[key], 0);
}

// Warna & legenda HANYA muncul kalau ada datanya di periode itu (poin 2
// brief) -- dihitung lintas SELURUH batang yang sedang ditampilkan (12
// bulan, atau seluruh hari di bulan terpilih), bukan per batang --
// supaya legenda tidak "berkedip" tiap batang kalau satu bulan/hari
// kebetulan nol untuk jenis itu.
export function getVisibleChartSegments(allValues: Record<ChartSegmentKey, number>[]): ChartSegmentKey[] {
  return CHART_SEGMENT_ORDER.filter((key) => allValues.some((v) => v[key] > 0));
}

// Laporan Per Hari (useHistory.ts/reportAggregation.ts) SENGAJA
// menyembunyikan hari tanpa transaksi/uang masuk dari dailyRows -- tapi
// grafik harian WAJIB tetap menampilkan slot untuk SETIAP hari di bulan
// itu (poin 1 brief: "hari tanpa data = batang kosong, tetap punya slot
// -- jangan dihilangkan dari sumbu"). Fungsi ini MENGISI celah tersebut
// murni untuk kebutuhan grafik (nol untuk hari yang tidak ada di
// dailyRows) -- TIDAK mengubah/menduplikasi buildDailyReport() itu
// sendiri, dan TIDAK memengaruhi tampilan kartu/tabel Per Hari yang
// memang sengaja menyembunyikan hari kosong.
export function fillDailyChartDays(
  dailyRows: DailyReportRow[],
  year: number,
  month: number, // 1-12
): (ChartSegmentSource & { date: string })[] {
  const byDate = new Map(dailyRows.map((r) => [r.date, r]));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const result: (ChartSegmentSource & { date: string })[] = [];
  for (let d = 1; d <= lastDay; d++) {
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const row = byDate.get(dateStr);
    result.push(
      row
        ? {
            date: dateStr,
            pendapatanSewa: row.pendapatanSewa,
            pendapatanBarang: row.pendapatanBarang,
            pendapatanJasa: row.pendapatanJasa,
            dendaTelat: row.dendaTelat,
            dendaKerusakan: row.dendaKerusakan,
            biayaLain: row.biayaLain,
            pembatalanHangus: row.pembatalanHangus,
            totalPemasukan: row.totalPemasukan,
          }
        : {
            date: dateStr,
            pendapatanSewa: 0,
            pendapatanBarang: 0,
            pendapatanJasa: 0,
            dendaTelat: 0,
            dendaKerusakan: 0,
            biayaLain: 0,
            pembatalanHangus: 0,
            totalPemasukan: 0,
          },
    );
  }
  return result;
}

// Label sumbu dijarangkan di HP (poin 3 brief): 1, 5, 10, 15, 20, 25,
// hari terakhir bulan itu -- sisanya disembunyikan lewat CSS responsive
// (tetap ada di DOM untuk aksesibilitas/tap-target, cuma label teksnya
// yang disembunyikan di layar sempit).
export function isSparseDailyAxisLabel(day: number, lastDay: number): boolean {
  return day === 1 || day === 5 || day === 10 || day === 15 || day === 20 || day === 25 || day === lastDay;
}
