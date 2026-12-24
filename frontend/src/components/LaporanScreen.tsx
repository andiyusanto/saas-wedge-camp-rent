import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, Package, TrendingDown, TrendingUp } from 'lucide-react';
import { fetchHistoryBookings, fetchPaymentsInYear, fetchHistorySales, fetchCancelForfeitsInYear, fetchHeldMoneyDepositsTotal } from '../hooks/useHistory';
import type { HistoryBooking, HistorySale } from '../hooks/useHistory';
import { useItems } from '../hooks/useItems';
import { formatIDR, formatItemDetails } from '../utils/formatters';
import {
  buildMonthlyReport,
  buildCashReceivedByMonth,
  buildCancelForfeitByMonth,
  buildPerAlatReport,
  buildBarangJualReport,
  buildBarangJualTotals,
  formatKeterpakaianPersen,
} from '../utils/reportAggregation';
import type { MonthlyReportRow, PerAlatReportResult } from '../utils/reportAggregation';
import { downloadLaporanExcel } from '../utils/historyExport';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// Laporan (brief 16 Nov 2026) — tab baru di dalam Riwayat Transaksi,
// owner-only (seluruh HistoryScreen sudah digerbang role==='owner' di
// App.tsx, jadi tidak perlu gerbang tambahan di sini). Dua sub-laporan:
// A. Pemasukan per bulan (pilih tahun), B. Laporan per alat (pilih
// periode bulan/tahun/rentang). Data diambil langsung lewat
// fetchHistoryBookings() (pola sama useHistory.ts, paginasi paralel) —
// TIDAK ada backend/RPC baru, lihat rencana yang disetujui koordinator.
export function LaporanScreen({ businessId, businessTimezone }: { businessId: string; businessTimezone?: string | null }) {
  const [reportTab, setReportTab] = useState<'bulanan' | 'per-alat'>('bulanan');
  const { items: activeItems } = useItems(businessId);

  // Uang jaminan masih ditahan (brief 22 Des 2026, peminta Varisha
  // Outdoor) -- SENGAJA posisi SAAT INI (snapshot booking aktif/telat
  // SEKARANG), bukan terikat filter tahun/bulan A atau periode B di bawah
  // -- ditampilkan di LUAR percabangan reportTab supaya tetap terlihat
  // di kedua sub-tab. Fetch sekali per kunjungan businessId (tidak perlu
  // di-refresh tiap ganti tahun/periode, rumus SAMA PERSIS Excel Riwayat/
  // kartu Transaksi Aktif lewat fetchHeldMoneyDepositsTotal().
  const [heldMoneyDeposits, setHeldMoneyDeposits] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchHeldMoneyDepositsTotal(businessId).then((res) => {
      if (!cancelled && !res.error) setHeldMoneyDeposits(res.total);
    });
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  // ---------------- A. Pemasukan per bulan ----------------
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [monthlyBookings, setMonthlyBookings] = useState<HistoryBooking[]>([]);
  const [monthlyLoading, setMonthlyLoading] = useState(true);
  // "Uang Diterima" (revisi koordinator 17 Nov 2026) -- fetch TERPISAH
  // dari monthlyBookings, difilter paid_at dalam TAHUN yang dipilih
  // secara LANGSUNG (lihat catatan panjang di fetchPaymentsInYear/
  // buildCashReceivedByMonth) -- supaya DP yang dibayar di tahun ini
  // untuk booking tahun depan (kasus umum di akhir tahun) tetap terhitung.
  const [paymentsInYear, setPaymentsInYear] = useState<{ amount: number; paid_at: string }[]>([]);
  // Jual Cepat (brief 1 Des 2026) -- fetch TERPISAH, basis created_at
  // (tanggal penjualan) dalam tahun yang dipilih, pola sama
  // fetchHistoryBookings di atas (bukan ikut start_date booking apa pun).
  const [salesInYear, setSalesInYear] = useState<HistorySale[]>([]);
  // DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- fetch
  // TERPISAH, basis cancel_forfeit_at (bukan start_date booking yang
  // dibatalkan), pola sama paymentsInYear.
  const [cancelForfeitsInYear, setCancelForfeitsInYear] = useState<{ amount: number; cancel_forfeit_at: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    setMonthlyLoading(true);
    Promise.all([
      fetchHistoryBookings(businessId, `${year}-01-01`, `${year}-12-31`, 'start_date'),
      fetchPaymentsInYear(businessId, year, businessTimezone),
      fetchHistorySales(businessId, `${year}-01-01`, `${year}-12-31`, businessTimezone),
      fetchCancelForfeitsInYear(businessId, year, businessTimezone),
    ]).then(([bookingsRes, paymentsRes, salesRes, cancelForfeitsRes]) => {
      if (cancelled) return;
      setMonthlyBookings(bookingsRes.error ? [] : bookingsRes.rows);
      setPaymentsInYear(paymentsRes.error ? [] : paymentsRes.rows);
      setSalesInYear(salesRes.error ? [] : salesRes.rows);
      setCancelForfeitsInYear(cancelForfeitsRes.error ? [] : cancelForfeitsRes.rows);
      setMonthlyLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [businessId, year, businessTimezone]);

  const salesInYearSelesai = useMemo(() => salesInYear.filter((s) => s.status !== 'dibatalkan'), [salesInYear]);

  // "Uang Diterima" (koreksi koordinator: penjualan langsung lunas sekali
  // -- dikelompokkan per tanggal PENJUALAN, bukan basis pembayaran
  // terpisah) -- payments booking SEWA + penjualan Jual Cepat digabung
  // (concat) SEBELUM dipanggil ke buildCashReceivedByMonth(), yang
  // SENDIRI TIDAK diubah sama sekali (tidak ada risiko dobel hitung,
  // penjualan tidak pernah punya baris booking_payments).
  const cashReceivedByMonth = useMemo(() => {
    // Order Jasa (migration 085) -- SATU sale bisa punya beberapa
    // sale_payments (lunas_sekarang/saat_ambil/kurang_bayar/kembalian/
    // koreksi) dengan paid_at MASING-MASING, bukan satu angka di
    // created_at seperti Jual Cepat biasa -- dipetakan dari
    // s.payments, bukan {total_price, created_at}, supaya "bayar saat
    // ambil" baru masuk hitungan saat BENAR-BENAR dilunasi, tidak
    // dobel dengan basis created_at (koreksi koordinator Gelombang 3).
    const salesAsPayments = salesInYearSelesai.flatMap((s) =>
      s.serviceOrder
        ? s.payments.map((p) => ({ amount: p.amount, paid_at: p.paid_at }))
        : [{ amount: s.total_price, paid_at: s.created_at }],
    );
    return buildCashReceivedByMonth([...paymentsInYear, ...salesAsPayments], businessTimezone);
  }, [paymentsInYear, salesInYearSelesai, businessTimezone]);

  const cancelForfeitByMonth = useMemo(
    () => buildCancelForfeitByMonth(cancelForfeitsInYear, businessTimezone),
    [cancelForfeitsInYear, businessTimezone],
  );

  const monthlyRows = useMemo(
    () =>
      buildMonthlyReport(
        monthlyBookings.filter((b) => b.status !== 'dibatalkan'),
        cashReceivedByMonth,
        salesInYearSelesai,
        cancelForfeitByMonth,
        businessTimezone,
      ),
    [monthlyBookings, cashReceivedByMonth, salesInYearSelesai, cancelForfeitByMonth, businessTimezone],
  );
  const hasPenjualanDataMonthly = monthlyRows.some((r) => r.jumlahPenjualan > 0);
  const hasPembatalanHangusDataMonthly = monthlyRows.some((r) => r.pembatalanHangus > 0);
  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- kolom/kartu baru
  // HANYA tampil kalau business ini memang pernah menjual sesuatu di
  // tahun yang dipilih, supaya rental tanpa barang jual sama sekali
  // tampil PERSIS seperti sebelum fitur ini ada (regresi).
  const hasBarangJualDataMonthly = monthlyRows.some((r) => r.pendapatanBarang + r.pendapatanJasa > 0);
  // Barang vs Jasa (brief Varisha 2, 20 Des 2026) -- kolom "Jasa" TERPISAH
  // cuma tampil kalau ADA pendapatan jasa di tahun ini; tanpa jasa sama
  // sekali, tampilan harus persis seperti sebelum fitur ini ada (regresi).
  const hasJasaDataMonthly = monthlyRows.some((r) => r.pendapatanJasa > 0);
  // Biaya Lain (Bagian A Gelombang 3, migration 087).
  const hasBiayaLainDataMonthly = monthlyRows.some((r) => r.biayaLain > 0);
  // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- kolom HANYA tampil
  // kalau ada transaksi berdiskon di tahun ini (pola sama Barang Jual).
  const hasDiscountDataMonthly = monthlyRows.some((r) => r.diskon > 0);
  // Voucher Pelanggan Setia (migration 090) -- kolom HANYA tampil kalau
  // ada transaksi bervoucher di tahun ini (pola sama Diskon).
  const hasVoucherDataMonthly = monthlyRows.some((r) => r.voucher > 0);
  // Potongan Harga Manual (brief 7 Des 2026, migration 092) -- kolom
  // HANYA tampil kalau ada transaksi berpotongan di tahun ini (pola sama
  // Diskon/Voucher).
  const hasManualDiscountDataMonthly = monthlyRows.some((r) => r.potongan > 0);
  // Potongan Harga Manual di Jual Cepat (brief Varisha 2, migration 096)
  // -- kolom TERPISAH dari potongan sisi sewa di atas, HANYA tampil
  // kalau ada penjualan berpotongan di tahun ini.
  const hasManualDiscountPenjualanMonthly = monthlyRows.some((r) => r.potonganPenjualan > 0);
  // Bebaskan denda telat (brief rencana-bayar-bebaskan-denda 24 Nov 2026)
  // -- kolom HANYA tampil kalau pernah ada pembebasan di tahun ini.
  const hasWaivedFeeDataMonthly = monthlyRows.some((r) => r.dendaDibebaskanJumlah > 0);
  const maxTotalPemasukan = Math.max(1, ...monthlyRows.map((r) => r.totalPemasukan));
  const defaultHighlightMonth = year === currentYear ? new Date().getMonth() + 1 : 12;
  const [highlightMonth, setHighlightMonth] = useState(defaultHighlightMonth);
  useEffect(() => setHighlightMonth(defaultHighlightMonth), [year]); // eslint-disable-line react-hooks/exhaustive-deps
  const highlightRow = monthlyRows.find((r) => r.month === highlightMonth);


  // ---------------- B. Laporan per alat ----------------
  type PeriodMode = 'bulan' | 'tahun' | 'rentang';
  const [periodMode, setPeriodMode] = useState<PeriodMode>('bulan');
  const now = new Date();
  const [perAlatYear, setPerAlatYear] = useState(now.getFullYear());
  const [perAlatMonth, setPerAlatMonth] = useState(now.getMonth() + 1);
  const [rangeFrom, setRangeFrom] = useState(`${now.getFullYear()}-01-01`);
  const [rangeTo, setRangeTo] = useState(`${now.getFullYear()}-12-31`);
  const [sortBy, setSortBy] = useState<'pendapatan' | 'keterpakaian' | 'jumlahSewa' | 'kategori'>('pendapatan');

  const { periodStart, periodEnd } = useMemo(() => {
    if (periodMode === 'bulan') {
      const start = `${perAlatYear}-${String(perAlatMonth).padStart(2, '0')}-01`;
      const end = `${perAlatYear}-${String(perAlatMonth).padStart(2, '0')}-${String(lastDayOfMonth(perAlatYear, perAlatMonth)).padStart(2, '0')}`;
      return { periodStart: start, periodEnd: end };
    }
    if (periodMode === 'tahun') {
      return { periodStart: `${perAlatYear}-01-01`, periodEnd: `${perAlatYear}-12-31` };
    }
    return { periodStart: rangeFrom, periodEnd: rangeTo };
  }, [periodMode, perAlatYear, perAlatMonth, rangeFrom, rangeTo]);

  const [perAlatBookings, setPerAlatBookings] = useState<HistoryBooking[]>([]);
  const [perAlatLoading, setPerAlatLoading] = useState(true);
  // Jual Cepat (brief 1 Des 2026) -- penjualan di periode YANG SAMA
  // dengan Bagian B (basis created_at, bukan overlap -- sales tidak
  // punya rentang tanggal sewa untuk "melintasi batas periode").
  const [perAlatSales, setPerAlatSales] = useState<HistorySale[]>([]);

  useEffect(() => {
    let cancelled = false;
    setPerAlatLoading(true);
    // mode 'overlap' (bukan 'start_date') -- keterpakaian perlu tahu
    // booking yang melintasi batas periode (koordinator 16 Nov 2026),
    // lihat clipOccupiedDaysToPeriod() di reportAggregation.ts.
    Promise.all([
      fetchHistoryBookings(businessId, periodStart, periodEnd, 'overlap'),
      fetchHistorySales(businessId, periodStart, periodEnd, businessTimezone),
    ]).then(([bookingsRes, salesRes]) => {
      if (cancelled) return;
      setPerAlatBookings(bookingsRes.error ? [] : bookingsRes.rows);
      setPerAlatSales(salesRes.error ? [] : salesRes.rows.filter((s) => s.status !== 'dibatalkan'));
      setPerAlatLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [businessId, periodStart, periodEnd, businessTimezone]);

  const perAlatResult: PerAlatReportResult = useMemo(() => {
    const activeItemRefs = activeItems.map((i) => ({
      id: i.id,
      name: i.name,
      total_units: i.total_units,
      category: i.category,
      variant: i.variant,
      size: i.size,
      color: i.color,
    }));
    return buildPerAlatReport(
      perAlatBookings.filter((b) => b.status !== 'dibatalkan'),
      activeItemRefs,
      periodStart,
      periodEnd,
    );
  }, [perAlatBookings, activeItems, periodStart, periodEnd]);

  // Barang Jual (habis pakai), v1 -- ringkasan terpisah (jumlah terjual +
  // pendapatan), TANPA konsep keterpakaian/okupansi (tidak relevan untuk
  // barang habis pakai, beda dari alat sewa di atas).
  const barangJualRows = useMemo(
    () => buildBarangJualReport(perAlatBookings.filter((b) => b.status !== 'dibatalkan'), periodStart, periodEnd, perAlatSales),
    [perAlatBookings, periodStart, periodEnd, perAlatSales],
  );
  const barangJualTotals = useMemo(() => buildBarangJualTotals(barangJualRows), [barangJualRows]);

  const sortedRows = useMemo(() => {
    const rows = [...perAlatResult.rows];
    // Urutkan "Kategori" (brief 17 Nov 2026) -- urutan sekunder dalam
    // kategori yang sama pakai Pendapatan (sama seperti default).
    if (sortBy === 'kategori') rows.sort((a, b) => a.category.localeCompare(b.category, 'id') || b.pendapatan - a.pendapatan);
    else if (sortBy === 'pendapatan') rows.sort((a, b) => b.pendapatan - a.pendapatan);
    else if (sortBy === 'keterpakaian') rows.sort((a, b) => b.keterpakaianPersen - a.keterpakaianPersen);
    else rows.sort((a, b) => b.jumlahTransaksi - a.jumlahTransaksi);
    return rows;
  }, [perAlatResult.rows, sortBy]);

  // Satu tombol unduh untuk SELURUH tab Laporan (kedua sheet sekaligus,
  // koordinator 16 Nov 2026) -- kedua dataset (bulanan & per alat) SELALU
  // dimuat terlepas dari sub-tab yang sedang dilihat (lihat dua useEffect
  // di atas, keduanya tidak digerbang reportTab), jadi tidak perlu tombol
  // terpisah per sub-tab.
  const [exporting, setExporting] = useState(false);
  async function handleExport() {
    setExporting(true);
    try {
      await downloadLaporanExcel({ year, monthlyRows, periodStart, periodEnd, perAlatResult, barangJualRows });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      {heldMoneyDeposits > 0 && (
        <div className="bg-[#F9EFE7] p-3 rounded-xl border border-[#A65C2A]/30">
          <p className="text-[10px] text-[#A65C2A] font-semibold uppercase">Uang Jaminan Masih Ditahan — Posisi Saat Ini</p>
          <p className="text-sm font-bold text-[#A65C2A]">{formatIDR(heldMoneyDeposits)}</p>
          <p className="text-[10px] text-[#6E6853] italic mt-0.5">
            Bukan pemasukan, akan dikembalikan ke penyewa — bukan angka tahun/bulan {year} di bawah, posisi hari ini.
          </p>
        </div>
      )}
      <div className="flex gap-2">
        {(['bulanan', 'per-alat'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setReportTab(tab)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              reportTab === tab ? 'bg-[#2B4739] text-[#FBFAF4] shadow-xs' : 'bg-[#F1EEE2] text-[#26302B] border border-[#DBD5C1] hover:bg-[#E6E1D2]'
            }`}
          >
            {tab === 'bulanan' ? 'Pemasukan per Bulan' : 'Laporan per Alat'}
          </button>
        ))}
      </div>

      {reportTab === 'bulanan' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1]">
            <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
              Tahun
              <input
                type="number"
                value={year}
                onChange={(e) => setYear(Number(e.target.value) || currentYear)}
                className="w-28 px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs font-bold"
              />
            </label>
            {/* Dipindah dari header halaman (koordinator 17 Nov 2026) -- gaya
                sekunder (outline), posisi dekat pemilih periode/tahun, pola
                konsisten dengan tombol Unduh Excel di tab Transaksi Riwayat. */}
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || monthlyLoading || perAlatLoading}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-[#2B4739] border border-[#2B4739] hover:bg-[#E8EFEA] font-bold text-xs transition disabled:opacity-50 shrink-0 ml-auto"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Menyiapkan...' : 'Unduh Excel'}</span>
            </button>
          </div>

          {monthlyLoading ? (
            <p className="text-sm text-[#6E6853]">Memuat...</p>
          ) : (
            <>
              {/* Grafik batang SVG sederhana -- tanpa library chart baru. */}
              <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1]">
                <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2 mb-3">
                  <BarChart3 className="w-4 h-4 text-[#2B4739]" />
                  <span>Total Pemasukan per Bulan {year}</span>
                </h3>
                <div className="flex items-end gap-1.5 h-36">
                  {monthlyRows.map((row) => {
                    const heightPct = (row.totalPemasukan / maxTotalPemasukan) * 100;
                    const isHighlighted = row.month === highlightMonth;
                    return (
                      <button
                        key={row.month}
                        type="button"
                        onClick={() => setHighlightMonth(row.month)}
                        className="flex-1 flex flex-col items-center gap-1 group"
                        title={`${MONTH_NAMES[row.month - 1]}: ${formatIDR(row.totalPemasukan)}`}
                      >
                        <div className="w-full flex items-end h-28 rounded-t bg-[#F1EEE2]">
                          <div
                            className={`w-full rounded-t transition ${isHighlighted ? 'bg-[#2B4739]' : 'bg-[#2B4739]/40 group-hover:bg-[#2B4739]/70'}`}
                            style={{ height: `${Math.max(2, heightPct)}%` }}
                          />
                        </div>
                        <span className={`text-[9px] font-bold ${isHighlighted ? 'text-[#2B4739]' : 'text-[#6E6853]'}`}>{MONTH_NAMES[row.month - 1]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {highlightRow && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                    <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Total Pemasukan — {MONTH_NAMES[highlightRow.month - 1]}</p>
                    <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.totalPemasukan)}</p>
                    {highlightRow.perubahanPersenVsBulanLalu == null ? (
                      <p className="text-[10px] text-[#6E6853] italic">Tidak ada pembanding (Januari/tidak ada data bulan lalu)</p>
                    ) : (
                      <p className={`text-[10px] font-bold flex items-center gap-1 ${highlightRow.perubahanPersenVsBulanLalu >= 0 ? 'text-[#2B4739]' : 'text-[#A8412E]'}`}>
                        {highlightRow.perubahanPersenVsBulanLalu >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {highlightRow.perubahanPersenVsBulanLalu.toFixed(1)}% vs bulan lalu
                      </p>
                    )}
                  </div>
                  <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                    <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pendapatan Sewa</p>
                    <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.pendapatanSewa)}</p>
                  </div>
                  {hasBarangJualDataMonthly && (
                    <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                      <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Penjualan Barang</p>
                      <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.pendapatanBarang)}</p>
                    </div>
                  )}
                  {hasJasaDataMonthly && (
                    <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                      <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pendapatan Jasa</p>
                      <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.pendapatanJasa)}</p>
                    </div>
                  )}
                  {hasBiayaLainDataMonthly && (
                    <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                      <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Biaya Lain</p>
                      <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.biayaLain)}</p>
                    </div>
                  )}
                  {hasPembatalanHangusDataMonthly && (
                    <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                      <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pendapatan dari Pembatalan</p>
                      <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.pembatalanHangus)}</p>
                    </div>
                  )}
                  <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                    <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Denda Telat + Rusak/Hilang</p>
                    <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.dendaTelat + highlightRow.dendaKerusakan)}</p>
                  </div>
                  <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                    <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Sudah Diterima / Belum Lunas</p>
                    <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.sudahDiterima)} / {formatIDR(highlightRow.piutang)}</p>
                  </div>
                  <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                    <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Uang Diterima (kas)</p>
                    <p className="text-sm font-bold text-[#26302B]">{formatIDR(highlightRow.uangDiterima)}</p>
                  </div>
                </div>
              )}

              <p className="text-[10px] text-[#6E6853] italic">
                Dua basis berbeda: "Sudah Diterima"/"Belum Lunas" mengikuti bulan transaksinya (tanggal ambil, bisa
                termasuk denda) — sedangkan "Uang Diterima" (brief Pelunasan 17 Nov 2026) mengikuti bulan
                PEMBAYARAN BENAR-BENAR DICATAT (tanggal bayar sungguhan, lewat Catat Pembayaran/pelunasan), jadi
                dua angka ini TIDAK HARUS SAMA per bulan — satu booking boleh membayar DP di bulan berbeda dari
                bulan ia mulai disewa. Transaksi berstatus Dibatalkan tidak dihitung di "Sudah Diterima"/"Belum
                Lunas"/nilai transaksi, tapi pembayarannya tetap muncul di "Uang Diterima" kecuali sudah dicatat
                pengembalian dananya (koreksi/refund) lewat dialog Batalkan. "Pendapatan dari Pembatalan" (DP hangus)
                dikelompokkan per bulan KEPUTUSAN hangus diambil, bukan bulan transaksi yang dibatalkan.
              </p>

              <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] overflow-x-auto">
                <table className="w-full text-xs min-w-[800px]">
                  <thead>
                    <tr className="border-b border-[#DBD5C1] text-left text-[#6E6853]">
                      <th className="p-2.5 font-semibold">Bulan</th>
                      <th className="p-2.5 font-semibold text-right">Pendapatan Sewa</th>
                      {hasBarangJualDataMonthly && <th className="p-2.5 font-semibold text-right">Penjualan Barang</th>}
                      {hasJasaDataMonthly && <th className="p-2.5 font-semibold text-right">Pendapatan Jasa</th>}
                      {hasDiscountDataMonthly && <th className="p-2.5 font-semibold text-right">Diskon</th>}
                      {hasVoucherDataMonthly && <th className="p-2.5 font-semibold text-right">Voucher</th>}
                      {hasManualDiscountDataMonthly && <th className="p-2.5 font-semibold text-right">Potongan</th>}
                      {hasManualDiscountPenjualanMonthly && <th className="p-2.5 font-semibold text-right">Potongan Penjualan</th>}
                      <th className="p-2.5 font-semibold text-right">Denda Telat</th>
                      <th className="p-2.5 font-semibold text-right">Denda Rusak/Hilang</th>
                      {hasBiayaLainDataMonthly && <th className="p-2.5 font-semibold text-right">Biaya Lain</th>}
                      {hasPembatalanHangusDataMonthly && <th className="p-2.5 font-semibold text-right">Pendapatan dari Pembatalan</th>}
                      {hasWaivedFeeDataMonthly && <th className="p-2.5 font-semibold text-right">Denda Dibebaskan</th>}
                      <th className="p-2.5 font-semibold text-right">Total Pemasukan</th>
                      <th className="p-2.5 font-semibold text-right">Sudah Diterima</th>
                      <th className="p-2.5 font-semibold text-right">Belum Lunas</th>
                      <th className="p-2.5 font-semibold text-right">Uang Diterima</th>
                      <th className="p-2.5 font-semibold text-right">Jumlah Transaksi</th>
                      <th className="p-2.5 font-semibold text-right">Rata-rata</th>
                      {hasPenjualanDataMonthly && <th className="p-2.5 font-semibold text-right">Jumlah Penjualan</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyRows.map((row: MonthlyReportRow) => (
                      <tr key={row.month} className={`border-b border-[#E6E1D2] last:border-0 ${row.month === highlightMonth ? 'bg-[#E8EFEA]' : ''}`}>
                        <td className="p-2.5 font-bold text-[#26302B]">{MONTH_NAMES[row.month - 1]}</td>
                        <td className="p-2.5 text-right">{formatIDR(row.pendapatanSewa)}</td>
                        {hasBarangJualDataMonthly && <td className="p-2.5 text-right">{formatIDR(row.pendapatanBarang)}</td>}
                        {hasJasaDataMonthly && <td className="p-2.5 text-right">{formatIDR(row.pendapatanJasa)}</td>}
                        {hasDiscountDataMonthly && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.diskon)}</td>}
                        {hasVoucherDataMonthly && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.voucher)}</td>}
                        {hasManualDiscountDataMonthly && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.potongan)}</td>}
                        {hasManualDiscountPenjualanMonthly && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.potonganPenjualan)}</td>}
                        <td className="p-2.5 text-right">{formatIDR(row.dendaTelat)}</td>
                        <td className="p-2.5 text-right">{formatIDR(row.dendaKerusakan)}</td>
                        {hasBiayaLainDataMonthly && <td className="p-2.5 text-right">{formatIDR(row.biayaLain)}</td>}
                        {hasPembatalanHangusDataMonthly && <td className="p-2.5 text-right">{formatIDR(row.pembatalanHangus)}</td>}
                        {hasWaivedFeeDataMonthly && (
                          <td className="p-2.5 text-right text-[#A65C2A]">
                            {row.dendaDibebaskanJumlah > 0
                              ? `${row.dendaDibebaskanJumlah}x (${formatIDR(row.dendaDibebaskanNilai)})`
                              : '-'}
                          </td>
                        )}
                        <td className="p-2.5 text-right font-bold text-[#26302B]">{formatIDR(row.totalPemasukan)}</td>
                        <td className="p-2.5 text-right">{formatIDR(row.sudahDiterima)}</td>
                        <td className="p-2.5 text-right">{formatIDR(row.piutang)}</td>
                        <td className="p-2.5 text-right font-bold text-[#2B4739]">{formatIDR(row.uangDiterima)}</td>
                        <td className="p-2.5 text-right">{row.jumlahTransaksi}</td>
                        <td className="p-2.5 text-right">{row.rataRata == null ? '-' : formatIDR(row.rataRata)}</td>
                        {hasPenjualanDataMonthly && <td className="p-2.5 text-right">{row.jumlahPenjualan}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1]">
            <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
              Periode
              <select
                value={periodMode}
                onChange={(e) => setPeriodMode(e.target.value as PeriodMode)}
                className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
              >
                <option value="bulan">Bulan</option>
                <option value="tahun">Tahun</option>
                <option value="rentang">Rentang Tanggal</option>
              </select>
            </label>
            {periodMode === 'bulan' && (
              <>
                <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                  Bulan
                  <select
                    value={perAlatMonth}
                    onChange={(e) => setPerAlatMonth(Number(e.target.value))}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                  >
                    {MONTH_NAMES.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                  Tahun
                  <input
                    type="number"
                    value={perAlatYear}
                    onChange={(e) => setPerAlatYear(Number(e.target.value) || now.getFullYear())}
                    className="w-24 px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                  />
                </label>
              </>
            )}
            {periodMode === 'tahun' && (
              <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                Tahun
                <input
                  type="number"
                  value={perAlatYear}
                  onChange={(e) => setPerAlatYear(Number(e.target.value) || now.getFullYear())}
                  className="w-24 px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                />
              </label>
            )}
            {periodMode === 'rentang' && (
              <>
                <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                  Dari
                  <input
                    type="date"
                    value={rangeFrom}
                    onChange={(e) => setRangeFrom(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                  Sampai
                  <input
                    type="date"
                    value={rangeTo}
                    onChange={(e) => setRangeTo(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                  />
                </label>
              </>
            )}
            <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
              Urutkan
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
              >
                <option value="pendapatan">Pendapatan</option>
                <option value="keterpakaian">Keterpakaian</option>
                <option value="jumlahSewa">Jumlah Sewa</option>
                <option value="kategori">Kategori</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || monthlyLoading || perAlatLoading}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-[#2B4739] border border-[#2B4739] hover:bg-[#E8EFEA] font-bold text-xs transition disabled:opacity-50 shrink-0 ml-auto"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Menyiapkan...' : 'Unduh Excel'}</span>
            </button>
          </div>

          <p className="text-[10px] text-[#6E6853] italic">
            Keterpakaian dihitung dari hari kalender ambil s/d kembali yang jatuh DI DALAM periode ini (bukan seluruh
            durasi sewa kalau sewanya melintasi batas periode), dibagi stok alat SAAT INI × jumlah hari periode —
            perubahan stok di tengah periode tidak dihitung ulang. Pendapatan per alat dihitung dari rincian alat;
            bisa sedikit berbeda dari total transaksi di tab Pemasukan per Bulan bila totalnya diubah manual oleh
            vendor.
          </p>

          {perAlatLoading ? (
            <p className="text-sm text-[#6E6853]">Memuat...</p>
          ) : (
            <>
              <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] overflow-x-auto">
                <table className="w-full text-xs min-w-[740px]">
                  <thead>
                    <tr className="border-b border-[#DBD5C1] text-left text-[#6E6853]">
                      <th className="p-2.5 font-semibold">Kategori</th>
                      <th className="p-2.5 font-semibold">Nama Alat</th>
                      <th className="p-2.5 font-semibold text-right">Jumlah Sewa</th>
                      <th className="p-2.5 font-semibold text-right">Total Unit-Hari</th>
                      <th className="p-2.5 font-semibold text-right">Pendapatan</th>
                      <th className="p-2.5 font-semibold text-right">Keterpakaian</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRows.map((row) => (
                      <tr key={row.itemId} className="border-b border-[#E6E1D2] last:border-0">
                        <td className="p-2.5 text-[#6E6853]">{row.category}</td>
                        <td className="p-2.5 font-semibold text-[#26302B]">
                          {row.name}
                          {formatItemDetails(row.variant, row.size, row.color) && (
                            <span className="block text-[10px] font-normal text-[#6E6853]">
                              {formatItemDetails(row.variant, row.size, row.color)}
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-right">{row.jumlahTransaksi}</td>
                        <td className="p-2.5 text-right">{row.totalUnitHari}</td>
                        <td className="p-2.5 text-right font-bold text-[#26302B]">{formatIDR(row.pendapatan)}</td>
                        <td className="p-2.5 text-right">{formatKeterpakaianPersen(row.keterpakaianPersen)}</td>
                      </tr>
                    ))}
                    {sortedRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-4 text-center text-[#6E6853] italic">
                          Tidak ada transaksi pada periode ini.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {perAlatResult.itemsNeverRented.length > 0 && (
                <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1]">
                  <h3 className="text-sm font-bold text-[#26302B] mb-2">Alat Tidak Pernah Disewa di Periode Ini</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {perAlatResult.itemsNeverRented.map((i) => (
                      <span key={i.id} className="px-2 py-1 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-[10px] font-semibold text-[#6E6853]">
                        {i.name}
                        {formatItemDetails(i.variant, i.size, i.color) && ` (${formatItemDetails(i.variant, i.size, i.color)})`}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {perAlatResult.bundleSummary.length > 0 && (
                <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1]">
                  <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2 mb-2">
                    <Package className="w-4 h-4 text-[#2B4739]" />
                    <span>Ringkasan per Paket</span>
                  </h3>
                  <div className="space-y-1.5">
                    {perAlatResult.bundleSummary.map((b) => (
                      <div key={b.bundleName} className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#26302B]">Paket {b.bundleName}</span>
                        <span className="text-[#6E6853]">
                          {b.jumlahKaliDipilih}x dipilih — <strong className="text-[#26302B]">{formatIDR(b.pendapatan)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Barang Jual (habis pakai), v1 (brief 16 Nov 2026) --
                  ringkasan sederhana, TANPA keterpakaian (tidak ada
                  konsep okupansi untuk barang habis pakai). Cuma tampil
                  kalau ada penjualan di periode ini -- regresi aman
                  untuk rental tanpa barang jual sama sekali. */}
              {barangJualRows.length > 0 && (
                <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1]">
                  <h3 className="text-sm font-bold text-[#26302B] mb-2">Penjualan Barang</h3>
                  <div className="space-y-1.5">
                    {barangJualRows.map((r) => (
                      <div key={r.saleItemId} className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#26302B]">
                          {r.name}
                          {r.isService && (
                            <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#2B4739]/10 text-[#2B4739]">Jasa</span>
                          )}
                        </span>
                        <span className="text-[#6E6853]">
                          {r.jumlahTerjual}x terjual — <strong className="text-[#26302B]">{formatIDR(r.pendapatan)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                  {barangJualTotals.totalJasa > 0 && (
                    <div className="mt-3 pt-2 border-t border-[#DBD5C1] space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#26302B]">Total Barang</span>
                        <strong className="text-[#26302B]">{formatIDR(barangJualTotals.totalBarang)}</strong>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#26302B]">Total Jasa</span>
                        <strong className="text-[#26302B]">{formatIDR(barangJualTotals.totalJasa)}</strong>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
