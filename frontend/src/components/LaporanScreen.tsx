import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, Package, TrendingDown, TrendingUp } from 'lucide-react';
import {
  fetchHistoryBookings,
  fetchPaymentsInYear,
  fetchPaymentsInMonth,
  fetchHistorySales,
  fetchCancelForfeitsInYear,
  fetchCancelForfeitsInMonth,
  fetchHeldMoneyDepositsTotal,
} from '../hooks/useHistory';
import type { HistoryBooking, HistorySale } from '../hooks/useHistory';
import { fetchExpensesInYear, fetchExpensesInMonth } from '../hooks/useExpenses';
import type { ExpenseCategory } from '../hooks/useExpenses';
import { useItems } from '../hooks/useItems';
import { formatIDR, formatItemDetails, formatDateIndo } from '../utils/formatters';
import { DateHint } from './DateHint';
import { computeVisibleRows, shouldResetVisibleLimit, LOAD_MORE_STEP } from '../utils/loadMore';
import {
  buildMonthlyReport,
  buildCashReceivedByMonth,
  buildCancelForfeitByMonth,
  buildCashReceivedByDay,
  buildCancelForfeitByDay,
  buildPaymentMethodByDay,
  buildDailyReport,
  buildPerAlatReport,
  buildBarangJualReport,
  buildBarangJualTotals,
  formatKeterpakaianPersen,
  buildKeringananByCustomerType,
  buildKeringananByStaff,
  buildWaivedFeeByStaff,
  buildExpensesByMonth,
  buildExpensesByDay,
  computeSisa,
} from '../utils/reportAggregation';
import type { MonthlyReportRow, DailyReportRow, PerAlatReportResult } from '../utils/reportAggregation';
import { downloadLaporanExcel } from '../utils/historyExport';
import { ReportStackedBarChart } from './ReportStackedBarChart';
import { buildChartSegmentValues, getVisibleChartSegments, fillDailyChartDays, isSparseDailyAxisLabel } from '../utils/reportChartSegments';
import type { ChartBar } from './ReportStackedBarChart';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTH_NAMES_FULL = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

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
  // Catat Pengeluaran (brief D#21, 2 Jan 2027, migration 106) -- fetch
  // TERPISAH basis expense_date (kolom DATE, bukan timestamp -- tidak
  // perlu konversi zona, lihat buildExpensesByMonth/Day di
  // reportAggregation.ts), murni INFORMASI tambahan, TIDAK ikut rumus
  // totalPemasukan apa pun.
  const [expensesInYear, setExpensesInYear] = useState<{ expense_date: string; category: ExpenseCategory; amount: number; note: string | null }[]>([]);

  useEffect(() => {
    let cancelled = false;
    setMonthlyLoading(true);
    Promise.all([
      fetchHistoryBookings(businessId, `${year}-01-01`, `${year}-12-31`, 'start_date'),
      fetchPaymentsInYear(businessId, year, businessTimezone),
      fetchHistorySales(businessId, `${year}-01-01`, `${year}-12-31`, businessTimezone),
      fetchCancelForfeitsInYear(businessId, year, businessTimezone),
      fetchExpensesInYear(businessId, year),
    ]).then(([bookingsRes, paymentsRes, salesRes, cancelForfeitsRes, expensesRes]) => {
      if (cancelled) return;
      setMonthlyBookings(bookingsRes.error ? [] : bookingsRes.rows);
      setPaymentsInYear(paymentsRes.error ? [] : paymentsRes.rows);
      setSalesInYear(salesRes.error ? [] : salesRes.rows);
      setCancelForfeitsInYear(cancelForfeitsRes.error ? [] : cancelForfeitsRes.rows);
      setExpensesInYear(expensesRes.error ? [] : expensesRes.rows);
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

  const expensesByMonth = useMemo(() => buildExpensesByMonth(expensesInYear), [expensesInYear]);
  const hasExpenseDataMonthly = expensesInYear.length > 0;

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
  // Total Keringanan (brief Laporan diskon & potongan, 2 Jan 2027) --
  // kolom HANYA tampil kalau ada salah satu komponennya di tahun ini
  // (sama gerbang seperti 4 kolom sumbernya digabung).
  const hasKeringananDataMonthly =
    hasDiscountDataMonthly || hasVoucherDataMonthly || hasManualDiscountDataMonthly || hasManualDiscountPenjualanMonthly;

  // Rincian Keringanan (brief Laporan diskon & potongan, 2 Jan 2027) --
  // "periode terpilih" = TAHUN yang dipilih di atas (dataset yang SAMA
  // sudah dimuat untuk monthlyRows, tidak ada fetch baru). Dihitung dari
  // bookings/sales yang SUDAH dikecualikan 'dibatalkan', pola sama
  // monthlyRows di atas.
  const monthlyBookingsExcludingCancelled = useMemo(() => monthlyBookings.filter((b) => b.status !== 'dibatalkan'), [monthlyBookings]);
  const keringananByCustomerTypeYear = useMemo(
    () => buildKeringananByCustomerType(monthlyBookingsExcludingCancelled, salesInYearSelesai),
    [monthlyBookingsExcludingCancelled, salesInYearSelesai],
  );
  const keringananByStaffYear = useMemo(
    () => buildKeringananByStaff(monthlyBookingsExcludingCancelled, salesInYearSelesai),
    [monthlyBookingsExcludingCancelled, salesInYearSelesai],
  );
  const waivedFeeByStaffYear = useMemo(() => buildWaivedFeeByStaff(monthlyBookingsExcludingCancelled), [monthlyBookingsExcludingCancelled]);

  const maxTotalPemasukan = Math.max(1, ...monthlyRows.map((r) => r.totalPemasukan));
  const defaultHighlightMonth = year === currentYear ? new Date().getMonth() + 1 : 12;
  const [highlightMonth, setHighlightMonth] = useState(defaultHighlightMonth);
  useEffect(() => setHighlightMonth(defaultHighlightMonth), [year]); // eslint-disable-line react-hooks/exhaustive-deps
  const highlightRow = monthlyRows.find((r) => r.month === highlightMonth);

  // Grafik batang bertumpuk 5 warna (brief 2 Jan 2027) -- dibangun dari
  // monthlyRows yang SUDAH DIHITUNG (bukan rumus baru), lihat
  // utils/reportChartSegments.ts.
  const monthlySegmentValues = useMemo(() => monthlyRows.map((r) => buildChartSegmentValues(r)), [monthlyRows]);
  const monthlyVisibleSegments = useMemo(() => getVisibleChartSegments(monthlySegmentValues), [monthlySegmentValues]);
  const monthlyChartBars: ChartBar[] = useMemo(
    () =>
      monthlyRows.map((r, i) => ({
        key: String(r.month),
        axisLabel: MONTH_NAMES[r.month - 1],
        tooltipTitle: `${MONTH_NAMES_FULL[r.month - 1]} ${year}`,
        values: monthlySegmentValues[i],
        total: r.totalPemasukan,
      })),
    [monthlyRows, monthlySegmentValues, year],
  );

  // ---------------- A2. Laporan Per Hari (brief 2 Jan 2027) ----------------
  // Pilihan tampilan Per Bulan (sudah ada di atas) / Per Hari -- dua
  // tampilan berbagi tab "bulanan" yang sama (bukan tab ketiga baru),
  // data Per Hari di-fetch TERPISAH/lazy (hanya saat tampilan 'hari'
  // dipilih), bulan default bulan ini (poin 1 brief).
  const [tampilan, setTampilan] = useState<'bulan' | 'hari'>('bulan');
  const now2 = new Date();
  const [hariYear, setHariYear] = useState(now2.getFullYear());
  const [hariMonth, setHariMonth] = useState(now2.getMonth() + 1);
  const [hariBookings, setHariBookings] = useState<HistoryBooking[]>([]);
  const [hariSales, setHariSales] = useState<HistorySale[]>([]);
  const [hariPayments, setHariPayments] = useState<{ amount: number; paid_at: string; method: string | null }[]>([]);
  const [hariCancelForfeits, setHariCancelForfeits] = useState<{ amount: number; cancel_forfeit_at: string }[]>([]);
  // Catat Pengeluaran (brief D#21, 2 Jan 2027) -- versi Per Hari dari
  // expensesInYear di atas, basis expense_date bulan terpilih.
  const [hariExpenses, setHariExpenses] = useState<{ amount: number; expense_date: string }[]>([]);
  const [hariLoading, setHariLoading] = useState(true);
  // Dipakai Unduh Excel (sheet "Per Hari") -- HANYA terisi setelah owner
  // sungguhan membuka tampilan Per Hari minimal sekali (poin 7 brief:
  // sheet cuma dibuat kalau ekspor mencakup data itu).
  const [dailyRowsForExport, setDailyRowsForExport] = useState<DailyReportRow[] | undefined>(undefined);
  const [dailyMonthLabelForExport, setDailyMonthLabelForExport] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (tampilan !== 'hari') return;
    let cancelled = false;
    setHariLoading(true);
    const monthStr = String(hariMonth).padStart(2, '0');
    const lastDay = new Date(Date.UTC(hariYear, hariMonth, 0)).getUTCDate();
    const from = `${hariYear}-${monthStr}-01`;
    const to = `${hariYear}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
    Promise.all([
      fetchHistoryBookings(businessId, from, to, 'start_date'),
      fetchHistorySales(businessId, from, to, businessTimezone),
      fetchPaymentsInMonth(businessId, hariYear, hariMonth, businessTimezone),
      fetchCancelForfeitsInMonth(businessId, hariYear, hariMonth, businessTimezone),
      fetchExpensesInMonth(businessId, hariYear, hariMonth),
    ]).then(([bookingsRes, salesRes, paymentsRes, cancelForfeitsRes, expensesRes]) => {
      if (cancelled) return;
      setHariBookings(bookingsRes.error ? [] : bookingsRes.rows);
      setHariSales(salesRes.error ? [] : salesRes.rows);
      setHariPayments(paymentsRes.error ? [] : paymentsRes.rows);
      setHariCancelForfeits(cancelForfeitsRes.error ? [] : cancelForfeitsRes.rows);
      setHariExpenses(expensesRes.error ? [] : expensesRes.rows);
      setHariLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [businessId, businessTimezone, tampilan, hariYear, hariMonth]);

  const hariSalesSelesai = useMemo(() => hariSales.filter((s) => s.status !== 'dibatalkan'), [hariSales]);

  // Sama seperti cashReceivedByMonth di atas, tapi method-nya DIPERTAHANKAN
  // (poin 4 brief -- rincian cara bayar, hanya untuk Per Hari). Order Jasa
  // (sale_payments, bisa beberapa baris) vs Jual Cepat biasa (satu baris,
  // payment_method top-level) -- pola persis cashReceivedByMonth.
  const hariPaymentsWithMethod = useMemo(() => {
    const salesAsPayments = hariSalesSelesai.flatMap((s) =>
      s.serviceOrder
        ? s.payments.map((p) => ({ amount: p.amount, paid_at: p.paid_at, method: p.method }))
        : [{ amount: s.total_price, paid_at: s.created_at, method: s.payment_method }],
    );
    return [...hariPayments, ...salesAsPayments];
  }, [hariPayments, hariSalesSelesai]);

  const hariCashByDay = useMemo(() => buildCashReceivedByDay(hariPaymentsWithMethod, businessTimezone), [hariPaymentsWithMethod, businessTimezone]);
  const hariMethodByDay = useMemo(() => buildPaymentMethodByDay(hariPaymentsWithMethod, businessTimezone), [hariPaymentsWithMethod, businessTimezone]);
  const hariForfeitByDay = useMemo(() => buildCancelForfeitByDay(hariCancelForfeits, businessTimezone), [hariCancelForfeits, businessTimezone]);
  const hariExpensesByDay = useMemo(() => buildExpensesByDay(hariExpenses), [hariExpenses]);
  const hasExpenseDataHarian = hariExpenses.length > 0;

  const dailyRows = useMemo(
    () =>
      buildDailyReport(
        hariBookings.filter((b) => b.status !== 'dibatalkan'),
        hariYear,
        hariMonth,
        hariCashByDay,
        hariSalesSelesai,
        hariForfeitByDay,
        businessTimezone,
        hariMethodByDay,
      ),
    [hariBookings, hariYear, hariMonth, hariCashByDay, hariSalesSelesai, hariForfeitByDay, businessTimezone, hariMethodByDay],
  );

  useEffect(() => {
    if (tampilan !== 'hari' || hariLoading) return;
    setDailyRowsForExport(dailyRows);
    setDailyMonthLabelForExport(`${MONTH_NAMES_FULL[hariMonth - 1]} ${hariYear}`);
  }, [tampilan, hariLoading, dailyRows, hariMonth, hariYear]);

  // Grafik batang bertumpuk 5 warna (brief 2 Jan 2027) -- BEDA dari
  // dailyRows di atas (yang menyembunyikan hari kosong untuk kartu/
  // tabel): fillDailyChartDays() mengisi SEMUA hari di bulan ini supaya
  // grafik tetap punya slot untuk hari tanpa data (poin 1 brief).
  const hariChartDays = useMemo(() => fillDailyChartDays(dailyRows, hariYear, hariMonth), [dailyRows, hariYear, hariMonth]);
  const hariSegmentValues = useMemo(() => hariChartDays.map((r) => buildChartSegmentValues(r)), [hariChartDays]);
  const hariVisibleSegments = useMemo(() => getVisibleChartSegments(hariSegmentValues), [hariSegmentValues]);
  const lastDayOfHariMonth = useMemo(() => new Date(Date.UTC(hariYear, hariMonth, 0)).getUTCDate(), [hariYear, hariMonth]);
  const hariChartBars: ChartBar[] = useMemo(
    () =>
      hariChartDays.map((r, i) => {
        const day = Number(r.date.slice(8, 10));
        return {
          key: r.date,
          axisLabel: String(day),
          tooltipTitle: formatDateIndo(r.date, true),
          values: hariSegmentValues[i],
          total: r.totalPemasukan,
          // HP: label dijarangkan (poin 3 brief) -- grafik bulanan di
          // atas TIDAK dijarangkan sama sekali (alwaysShowAxisLabel
          // default true di komponennya).
          alwaysShowAxisLabel: isSparseDailyAxisLabel(day, lastDayOfHariMonth),
        };
      }),
    [hariChartDays, hariSegmentValues, lastDayOfHariMonth],
  );
  const [hariSelectedDate, setHariSelectedDate] = useState<string | null>(null);
  useEffect(() => setHariSelectedDate(null), [hariYear, hariMonth]);
  // Tambahan brief C#17b (2 Jan 2027) -- ketuk satu batang hari
  // menampilkan rincian hari ITU (dailyRows sudah punya datanya per hari,
  // bukan rumus baru). dailyRows menyembunyikan hari tanpa data sama
  // sekali (lihat caption di atas), jadi hari kosong yang "diketuk" di
  // hariChartDays (yang mengisi SEMUA slot, termasuk kosong) tidak akan
  // ketemu di sini -- wajar, kartu otomatis balik ke total bulan (null).
  const hariSelectedRow = useMemo(
    () => (hariSelectedDate ? dailyRows.find((r) => r.date === hariSelectedDate) ?? null : null),
    [hariSelectedDate, dailyRows],
  );

  const hasBarangJualDataHarian = dailyRows.some((r) => r.pendapatanBarang + r.pendapatanJasa > 0);
  const hasJasaDataHarian = dailyRows.some((r) => r.pendapatanJasa > 0);
  const hasBiayaLainDataHarian = dailyRows.some((r) => r.biayaLain > 0);
  const hasDiscountDataHarian = dailyRows.some((r) => r.diskon > 0);
  const hasVoucherDataHarian = dailyRows.some((r) => r.voucher > 0);
  const hasManualDiscountDataHarian = dailyRows.some((r) => r.potongan > 0);
  const hasManualDiscountPenjualanHarian = dailyRows.some((r) => r.potonganPenjualan > 0);
  const hasWaivedFeeDataHarian = dailyRows.some((r) => r.dendaDibebaskanJumlah > 0);
  const hasKeringananDataHarian =
    hasDiscountDataHarian || hasVoucherDataHarian || hasManualDiscountDataHarian || hasManualDiscountPenjualanHarian;

  // Rincian Keringanan -- "periode terpilih" untuk tampilan Per Hari =
  // BULAN yang dipilih (dataset yang sama sudah dimuat untuk dailyRows).
  const hariBookingsExcludingCancelled = useMemo(() => hariBookings.filter((b) => b.status !== 'dibatalkan'), [hariBookings]);
  const keringananByCustomerTypeMonth = useMemo(
    () => buildKeringananByCustomerType(hariBookingsExcludingCancelled, hariSalesSelesai),
    [hariBookingsExcludingCancelled, hariSalesSelesai],
  );
  const keringananByStaffMonth = useMemo(
    () => buildKeringananByStaff(hariBookingsExcludingCancelled, hariSalesSelesai),
    [hariBookingsExcludingCancelled, hariSalesSelesai],
  );
  const waivedFeeByStaffMonth = useMemo(() => buildWaivedFeeByStaff(hariBookingsExcludingCancelled), [hariBookingsExcludingCancelled]);

  const hasPembatalanHangusDataHarian = dailyRows.some((r) => r.pembatalanHangus > 0);
  const hasPenjualanDataHarian = dailyRows.some((r) => r.jumlahPenjualan > 0);
  const hariTotalPemasukan = dailyRows.reduce((sum, r) => sum + r.totalPemasukan, 0);
  const hariTotalUangDiterima = dailyRows.reduce((sum, r) => sum + r.uangDiterima, 0);
  const hariTotalPengeluaran = useMemo(() => Array.from(hariExpensesByDay.values()).reduce((sum, v) => sum + v, 0), [hariExpensesByDay]);
  const [expandedDays, setExpandedDays] = useState<Set<string>>(new Set());
  function toggleDay(date: string) {
    setExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }
  function formatMethodBreakdownLine(b: DailyReportRow['diterimaPerMethod']): string {
    const parts: string[] = [];
    if (b.tunai > 0) parts.push(`Tunai ${formatIDR(b.tunai)}`);
    if (b.transfer > 0) parts.push(`Transfer ${formatIDR(b.transfer)}`);
    if (b.qris > 0) parts.push(`QRIS ${formatIDR(b.qris)}`);
    if (b.tidakTercatat > 0) parts.push(`Tidak tercatat ${formatIDR(b.tidakTercatat)}`);
    return parts.join(' · ');
  }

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

  // Tombol "Tampilkan 50 lagi" (keputusan
  // research/keputusan/2027-01-02-muat-lebih-banyak-riwayat.md) -- cuma
  // memotong baris yang TERLIHAT di tabel Laporan per Alat. Ringkasan alat
  // tidak pernah disewa, ringkasan per paket, dan ekspor Excel tetap
  // menghitung semua baris.
  const [visiblePerAlatLimit, setVisiblePerAlatLimit] = useState(LOAD_MORE_STEP);
  const perAlatResetToken = `${periodStart}|${periodEnd}|${sortBy}`;
  const [prevPerAlatResetToken, setPrevPerAlatResetToken] = useState(perAlatResetToken);
  if (shouldResetVisibleLimit(prevPerAlatResetToken, perAlatResetToken)) {
    setPrevPerAlatResetToken(perAlatResetToken);
    setVisiblePerAlatLimit(LOAD_MORE_STEP);
  }

  // Satu tombol unduh untuk SELURUH tab Laporan (kedua sheet sekaligus,
  // koordinator 16 Nov 2026) -- kedua dataset (bulanan & per alat) SELALU
  // dimuat terlepas dari sub-tab yang sedang dilihat (lihat dua useEffect
  // di atas, keduanya tidak digerbang reportTab), jadi tidak perlu tombol
  // terpisah per sub-tab.
  const [exporting, setExporting] = useState(false);
  async function handleExport() {
    setExporting(true);
    try {
      // Rincian Keringanan (brief 2 Jan 2027) -- mengikuti tampilan yang
      // SEDANG AKTIF saat tombol ditekan (pola sama dailyRowsForExport:
      // sheet Per Hari cuma dibuat setelah owner membuka tampilan itu).
      // tampilan==='bulan' -> periode TAHUN, tampilan==='hari' -> periode
      // BULAN yang dipilih.
      const keringanan =
        tampilan === 'hari'
          ? {
              keringananByCustomerType: keringananByCustomerTypeMonth,
              keringananByStaff: keringananByStaffMonth,
              waivedFeeByStaff: waivedFeeByStaffMonth,
              keringananPeriodLabel: `${MONTH_NAMES_FULL[hariMonth - 1]} ${hariYear}`,
            }
          : {
              keringananByCustomerType: keringananByCustomerTypeYear,
              keringananByStaff: keringananByStaffYear,
              waivedFeeByStaff: waivedFeeByStaffYear,
              keringananPeriodLabel: `Tahun ${year}`,
            };
      await downloadLaporanExcel({
        year,
        monthlyRows,
        periodStart,
        periodEnd,
        perAlatResult,
        barangJualRows,
        dailyRows: dailyRowsForExport,
        dailyMonthLabel: dailyMonthLabelForExport,
        ...keringanan,
        expensesInYear,
      });
    } finally {
      setExporting(false);
    }
  }

  // Rincian Keringanan (brief Laporan diskon & potongan, 2 Jan 2027) --
  // kartu ringkas (bukan tabel lebar, poin 5 brief), dipakai DUA kali
  // (tampilan 'bulan' dengan data per tahun, tampilan 'hari' dengan data
  // per bulan) lewat fungsi yang sama supaya markup tidak dobel. Tiap
  // rincian MURNI tampil kalau arraynya terisi (pola sama kolom opsional
  // lain di layar ini).
  function renderKeringananBreakdown(
    byCustomerType: ReturnType<typeof buildKeringananByCustomerType>,
    byStaff: ReturnType<typeof buildKeringananByStaff>,
    byWaivedStaff: ReturnType<typeof buildWaivedFeeByStaff>,
    periodLabel: string,
  ) {
    if (byCustomerType.length === 0 && byStaff.length === 0 && byWaivedStaff.length === 0) return null;
    return (
      <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] space-y-4">
        <h3 className="text-sm font-bold text-[#26302B]">Rincian Diskon & Potongan — {periodLabel}</h3>
        {byCustomerType.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Per Jenis Pelanggan</p>
            {byCustomerType.map((r) => (
              <div key={r.label} className="flex items-center justify-between text-xs bg-white p-2 rounded-lg border border-[#E6E1D2]">
                <span className="font-semibold text-[#26302B]">{r.label}</span>
                <span className="font-bold text-[#A65C2A]">{formatIDR(r.total)}</span>
              </div>
            ))}
          </div>
        )}
        {byStaff.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Potongan Manual per Staf</p>
            {byStaff.map((r) => (
              <div key={r.staffName} className="flex items-center justify-between text-xs bg-white p-2 rounded-lg border border-[#E6E1D2]">
                <span className="font-semibold text-[#26302B]">{r.staffName}</span>
                <span className="font-bold text-[#A65C2A]">{formatIDR(r.total)}</span>
              </div>
            ))}
          </div>
        )}
        {byWaivedStaff.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Denda Telat Dibebaskan per Staf</p>
            {byWaivedStaff.map((r) => (
              <div key={r.staffName} className="flex items-center justify-between text-xs bg-white p-2 rounded-lg border border-[#E6E1D2]">
                <span className="font-semibold text-[#26302B]">{r.staffName}</span>
                <span className="text-[#6E6853]">{r.jumlah}x — <strong className="text-[#A65C2A]">{formatIDR(r.nilai)}</strong></span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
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
          {/* Pilihan tampilan Per Bulan/Per Hari (brief 2 Jan 2027, poin 1). */}
          <div className="flex gap-2">
            {(['bulan', 'hari'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTampilan(t)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  tampilan === t ? 'bg-[#2B4739] text-[#FBFAF4] shadow-xs' : 'bg-[#F1EEE2] text-[#26302B] border border-[#DBD5C1] hover:bg-[#E6E1D2]'
                }`}
              >
                {t === 'bulan' ? 'Per Bulan' : 'Per Hari'}
              </button>
            ))}
          </div>

          {tampilan === 'bulan' && (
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
          )}

          {tampilan === 'bulan' && (monthlyLoading ? (
            <p className="text-sm text-[#6E6853]">Memuat...</p>
          ) : (
            <>
              {/* Grafik batang bertumpuk 5 warna (brief 2 Jan 2027) --
                  menggantikan grafik satu-warna lama, tanpa library chart
                  baru (masih buatan sendiri, pola sama sebelumnya). */}
              <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1]">
                <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2 mb-3">
                  <BarChart3 className="w-4 h-4 text-[#2B4739]" />
                  <span>Total Pemasukan per Bulan {year}</span>
                </h3>
                <ReportStackedBarChart
                  bars={monthlyChartBars}
                  visibleSegments={monthlyVisibleSegments}
                  selectedKey={String(highlightMonth)}
                  onSelectKey={(key) => setHighlightMonth(Number(key))}
                  maxTotalOverride={maxTotalPemasukan}
                />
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
                  {hasKeringananDataMonthly && (
                    <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                      <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Total Diskon & Potongan</p>
                      <p className="text-sm font-bold text-[#A65C2A]">{formatIDR(highlightRow.totalKeringanan)}</p>
                    </div>
                  )}
                  {hasExpenseDataMonthly && (
                    <>
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pengeluaran</p>
                        <p className="text-sm font-bold text-[#A8412E]">{formatIDR(expensesByMonth.get(highlightRow.month) ?? 0)}</p>
                      </div>
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Sisa</p>
                        <p className="text-sm font-bold text-[#26302B]">
                          {formatIDR(computeSisa(highlightRow.totalPemasukan, expensesByMonth.get(highlightRow.month) ?? 0))}
                        </p>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Tambahan brief C#17b (2 Jan 2027) -- pindah ke tampilan
                  Per Hari dengan bulan+tahun bulan terpilih ini otomatis
                  terpilih. Ketuk BATANG saja (tanpa tombol ini) tetap
                  cuma memilih bulan, TIDAK berpindah tampilan. */}
              {highlightRow && (
                <button
                  type="button"
                  onClick={() => {
                    setHariYear(year);
                    setHariMonth(highlightRow.month);
                    setTampilan('hari');
                  }}
                  className="text-xs font-bold text-[#2B4739] hover:underline"
                >
                  Lihat per hari {MONTH_NAMES_FULL[highlightRow.month - 1]} →
                </button>
              )}

              <p className="text-[10px] text-[#6E6853] italic">
                "Sudah Diterima" dan "Belum Lunas" dihitung dari bulan tanggal ambil barang, termasuk denda kalau
                ada. "Uang Diterima" dihitung dari bulan uangnya benar-benar dicatat lewat Catat Pembayaran atau
                pelunasan. Jadi dua angka ini bisa beda per bulan — misalnya DP dibayar bulan ini untuk sewa yang
                baru mulai bulan depan. Transaksi yang dibatalkan tidak dihitung di "Sudah Diterima", "Belum
                Lunas", atau nilai transaksi, tapi uangnya tetap masuk "Uang Diterima" kecuali sudah dicatat
                dikembalikan lewat tombol Batalkan. "Pendapatan dari Pembatalan" dihitung di bulan saat
                pembatalannya diselesaikan, bukan bulan transaksi yang dibatalkan.
              </p>
              {hasKeringananDataMonthly && (
                <p className="text-[10px] text-[#6E6853] italic">
                  "Total Diskon & Potongan" menjumlahkan Diskon Member, Voucher, Potongan Sewa, dan Potongan
                  Penjualan. Angka ini cuma informasi, Total Pemasukan tidak berkurang karenanya karena sudah
                  dihitung bersih di masing-masing transaksi. "Denda Dibebaskan" tidak ikut dihitung di sini,
                  selalu tampil terpisah. Rincian per jenis pelanggan dan per staf ada di bawah tabel.
                </p>
              )}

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
                      {hasKeringananDataMonthly && <th className="p-2.5 font-semibold text-right">Total Diskon & Potongan</th>}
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
                      {hasExpenseDataMonthly && <th className="p-2.5 font-semibold text-right">Pengeluaran</th>}
                      {hasExpenseDataMonthly && <th className="p-2.5 font-semibold text-right">Sisa</th>}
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
                        {hasKeringananDataMonthly && <td className="p-2.5 text-right font-bold text-[#A65C2A]">{formatIDR(row.totalKeringanan)}</td>}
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
                        {hasExpenseDataMonthly && (
                          <td className="p-2.5 text-right text-[#A8412E]">{formatIDR(expensesByMonth.get(row.month) ?? 0)}</td>
                        )}
                        {hasExpenseDataMonthly && (
                          <td className="p-2.5 text-right font-bold text-[#26302B]">
                            {formatIDR(computeSisa(row.totalPemasukan, expensesByMonth.get(row.month) ?? 0))}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {renderKeringananBreakdown(keringananByCustomerTypeYear, keringananByStaffYear, waivedFeeByStaffYear, `Tahun ${year}`)}
            </>
          ))}

          {tampilan === 'hari' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3 bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1]">
                <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                  Bulan
                  <select
                    value={hariMonth}
                    onChange={(e) => setHariMonth(Number(e.target.value))}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs font-bold"
                  >
                    {MONTH_NAMES_FULL.map((m, i) => (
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
                    value={hariYear}
                    onChange={(e) => setHariYear(Number(e.target.value) || now2.getFullYear())}
                    className="w-24 px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs font-bold"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleExport}
                  disabled={exporting || hariLoading || perAlatLoading}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-[#2B4739] border border-[#2B4739] hover:bg-[#E8EFEA] font-bold text-xs transition disabled:opacity-50 shrink-0 ml-auto"
                >
                  <Download className="w-4 h-4" />
                  <span>{exporting ? 'Menyiapkan...' : 'Unduh Excel'}</span>
                </button>
              </div>

              {hariLoading ? (
                <p className="text-sm text-[#6E6853]">Memuat...</p>
              ) : (
                <>
                  {/* Grafik batang bertumpuk 5 warna (brief 2 Jan 2027) --
                      satu batang per hari di bulan ini, SEMUA hari tampil
                      sebagai slot (termasuk yang kosong, poin 1 brief) --
                      beda dari kartu/tabel di bawah yang menyembunyikan
                      hari kosong. Urutan dipindah (tambahan brief C#17b,
                      2 Jan 2027): filter -> grafik -> kartu, SAMA seperti
                      Per Bulan di atas (sebelumnya kartu ada SEBELUM
                      grafik). */}
                  <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1]">
                    <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2 mb-3">
                      <BarChart3 className="w-4 h-4 text-[#2B4739]" />
                      <span>Total Pemasukan per Hari — {MONTH_NAMES_FULL[hariMonth - 1]} {hariYear}</span>
                    </h3>
                    <ReportStackedBarChart
                      bars={hariChartBars}
                      visibleSegments={hariVisibleSegments}
                      selectedKey={hariSelectedDate}
                      onSelectKey={(key) => setHariSelectedDate((prev) => (prev === key ? null : key))}
                    />
                  </div>

                  <p className="text-[10px] text-[#6E6853] italic">
                    Hari tanpa transaksi maupun uang masuk disembunyikan, terbaru di atas. Nilai sewa/denda/biaya
                    lain/diskon/voucher mengikuti Mulai Sewa, Penjualan Barang/Jasa mengikuti tanggal dicatat, "Uang
                    Diterima" (termasuk rincian cara bayar di bawah, untuk mencocokkan laci/QRIS) mengikuti tanggal
                    pembayaran BENAR-BENAR dicatat — dua basis ini tidak harus sama, sama seperti catatan Per Bulan
                    di atas.
                  </p>

                  {/* Kartu ringkasan (tambahan brief C#17b, 2 Jan 2027) --
                      ketuk satu batang hari -> tampilkan rincian hari itu
                      (judul "— {hari}", rincian per kategori, pola sama
                      kartu highlightRow Per Bulan di atas). Ketuk lagi
                      batang yang sama, atau tidak ada pilihan -> kembali
                      ke total SEBULAN (dua kartu ringkas, perilaku lama). */}
                  {hariSelectedRow ? (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">
                          Total Pemasukan — {formatDateIndo(hariSelectedRow.date, true)}
                        </p>
                        <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.totalPemasukan)}</p>
                      </div>
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pendapatan Sewa</p>
                        <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.pendapatanSewa)}</p>
                      </div>
                      {hasBarangJualDataHarian && (
                        <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                          <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Penjualan Barang</p>
                          <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.pendapatanBarang)}</p>
                        </div>
                      )}
                      {hasJasaDataHarian && (
                        <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                          <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pendapatan Jasa</p>
                          <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.pendapatanJasa)}</p>
                        </div>
                      )}
                      {hasBiayaLainDataHarian && (
                        <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                          <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Biaya Lain</p>
                          <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.biayaLain)}</p>
                        </div>
                      )}
                      {hasPembatalanHangusDataHarian && (
                        <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                          <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pendapatan dari Pembatalan</p>
                          <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.pembatalanHangus)}</p>
                        </div>
                      )}
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Denda Telat + Rusak/Hilang</p>
                        <p className="text-sm font-bold text-[#26302B]">
                          {formatIDR(hariSelectedRow.dendaTelat + hariSelectedRow.dendaKerusakan)}
                        </p>
                      </div>
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Sudah Diterima / Belum Lunas</p>
                        <p className="text-sm font-bold text-[#26302B]">
                          {formatIDR(hariSelectedRow.sudahDiterima)} / {formatIDR(hariSelectedRow.piutang)}
                        </p>
                      </div>
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Uang Diterima (kas)</p>
                        <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariSelectedRow.uangDiterima)}</p>
                      </div>
                      {hasKeringananDataHarian && (
                        <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                          <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Total Diskon & Potongan</p>
                          <p className="text-sm font-bold text-[#A65C2A]">{formatIDR(hariSelectedRow.totalKeringanan)}</p>
                        </div>
                      )}
                      {hasExpenseDataHarian && (
                        <>
                          <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pengeluaran</p>
                            <p className="text-sm font-bold text-[#A8412E]">{formatIDR(hariExpensesByDay.get(hariSelectedRow.date) ?? 0)}</p>
                          </div>
                          <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Sisa</p>
                            <p className="text-sm font-bold text-[#26302B]">
                              {formatIDR(computeSisa(hariSelectedRow.totalPemasukan, hariExpensesByDay.get(hariSelectedRow.date) ?? 0))}
                            </p>
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Total Pemasukan — {MONTH_NAMES_FULL[hariMonth - 1]} {hariYear}</p>
                        <p className="text-sm font-bold text-[#26302B]">{formatIDR(hariTotalPemasukan)}</p>
                      </div>
                      <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                        <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Uang Diterima (kas)</p>
                        <p className="text-sm font-bold text-[#2B4739]">{formatIDR(hariTotalUangDiterima)}</p>
                      </div>
                      {hasExpenseDataHarian && (
                        <>
                          <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Pengeluaran</p>
                            <p className="text-sm font-bold text-[#A8412E]">{formatIDR(hariTotalPengeluaran)}</p>
                          </div>
                          <div className="bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1]">
                            <p className="text-[10px] text-[#6E6853] font-semibold uppercase">Sisa</p>
                            <p className="text-sm font-bold text-[#26302B]">{formatIDR(computeSisa(hariTotalPemasukan, hariTotalPengeluaran))}</p>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {dailyRows.length === 0 ? (
                    <p className="text-sm text-[#6E6853] italic">Tidak ada transaksi maupun uang masuk di bulan ini.</p>
                  ) : (
                    <>
                      {/* Tampilan HP: kartu per hari yang bisa dibuka/ditutup (brief poin 5). */}
                      <div className="sm:hidden space-y-2">
                        {dailyRows.map((row) => {
                          const isOpen = expandedDays.has(row.date);
                          const methodLine = formatMethodBreakdownLine(row.diterimaPerMethod);
                          return (
                            <div key={row.date} className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] overflow-hidden">
                              <button
                                type="button"
                                onClick={() => toggleDay(row.date)}
                                className="w-full text-left p-3 flex flex-col gap-1"
                              >
                                <span className="text-xs font-bold text-[#26302B]">{formatDateIndo(row.date, true)}</span>
                                <span className="text-sm font-bold text-[#26302B]">Total Pemasukan: {formatIDR(row.totalPemasukan)}</span>
                                <span className="text-xs font-bold text-[#2B4739]">Uang Diterima: {formatIDR(row.uangDiterima)}</span>
                                {methodLine && <span className="text-[10px] text-[#6E6853]">{methodLine}</span>}
                              </button>
                              {isOpen && (
                                <div className="px-3 pb-3 space-y-1 text-xs border-t border-[#E6E1D2] pt-2">
                                  <div className="flex justify-between"><span className="text-[#6E6853]">Pendapatan Sewa</span><span>{formatIDR(row.pendapatanSewa)}</span></div>
                                  {hasBarangJualDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Penjualan Barang</span><span>{formatIDR(row.pendapatanBarang)}</span></div>}
                                  {hasJasaDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Pendapatan Jasa</span><span>{formatIDR(row.pendapatanJasa)}</span></div>}
                                  {hasDiscountDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Diskon</span><span className="text-[#A65C2A]">{formatIDR(row.diskon)}</span></div>}
                                  {hasVoucherDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Voucher</span><span className="text-[#A65C2A]">{formatIDR(row.voucher)}</span></div>}
                                  {hasManualDiscountDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Potongan</span><span className="text-[#A65C2A]">{formatIDR(row.potongan)}</span></div>}
                                  {hasManualDiscountPenjualanHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Potongan Penjualan</span><span className="text-[#A65C2A]">{formatIDR(row.potonganPenjualan)}</span></div>}
                                  {hasKeringananDataHarian && <div className="flex justify-between font-bold"><span className="text-[#26302B]">Total Diskon & Potongan</span><span className="text-[#A65C2A]">{formatIDR(row.totalKeringanan)}</span></div>}
                                  <div className="flex justify-between"><span className="text-[#6E6853]">Denda Telat</span><span>{formatIDR(row.dendaTelat)}</span></div>
                                  <div className="flex justify-between"><span className="text-[#6E6853]">Denda Rusak/Hilang</span><span>{formatIDR(row.dendaKerusakan)}</span></div>
                                  {hasBiayaLainDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Biaya Lain</span><span>{formatIDR(row.biayaLain)}</span></div>}
                                  {hasPembatalanHangusDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Pendapatan dari Pembatalan</span><span>{formatIDR(row.pembatalanHangus)}</span></div>}
                                  {hasWaivedFeeDataHarian && (
                                    <div className="flex justify-between">
                                      <span className="text-[#6E6853]">Denda Dibebaskan</span>
                                      <span className="text-[#A65C2A]">{row.dendaDibebaskanJumlah > 0 ? `${row.dendaDibebaskanJumlah}x (${formatIDR(row.dendaDibebaskanNilai)})` : '-'}</span>
                                    </div>
                                  )}
                                  <div className="flex justify-between font-bold"><span className="text-[#26302B]">Sudah Diterima</span><span>{formatIDR(row.sudahDiterima)}</span></div>
                                  <div className="flex justify-between"><span className="text-[#6E6853]">Belum Lunas</span><span>{formatIDR(row.piutang)}</span></div>
                                  <div className="flex justify-between"><span className="text-[#6E6853]">Jumlah Transaksi</span><span>{row.jumlahTransaksi}</span></div>
                                  {hasPenjualanDataHarian && <div className="flex justify-between"><span className="text-[#6E6853]">Jumlah Penjualan</span><span>{row.jumlahPenjualan}</span></div>}
                                  <div className="flex justify-between"><span className="text-[#6E6853]">Rata-rata</span><span>{row.rataRata == null ? '-' : formatIDR(row.rataRata)}</span></div>
                                  {hasExpenseDataHarian && (
                                    <div className="flex justify-between"><span className="text-[#6E6853]">Pengeluaran</span><span className="text-[#A8412E]">{formatIDR(hariExpensesByDay.get(row.date) ?? 0)}</span></div>
                                  )}
                                  {hasExpenseDataHarian && (
                                    <div className="flex justify-between font-bold"><span className="text-[#26302B]">Sisa</span><span>{formatIDR(computeSisa(row.totalPemasukan, hariExpensesByDay.get(row.date) ?? 0))}</span></div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Tampilan desktop: tabel penuh (brief poin 5). */}
                      <div className="hidden sm:block bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] overflow-x-auto">
                        <table className="w-full text-xs min-w-[900px]">
                          <thead>
                            <tr className="border-b border-[#DBD5C1] text-left text-[#6E6853]">
                              <th className="p-2.5 font-semibold">Tanggal</th>
                              <th className="p-2.5 font-semibold text-right">Pendapatan Sewa</th>
                              {hasBarangJualDataHarian && <th className="p-2.5 font-semibold text-right">Penjualan Barang</th>}
                              {hasJasaDataHarian && <th className="p-2.5 font-semibold text-right">Pendapatan Jasa</th>}
                              {hasDiscountDataHarian && <th className="p-2.5 font-semibold text-right">Diskon</th>}
                              {hasVoucherDataHarian && <th className="p-2.5 font-semibold text-right">Voucher</th>}
                              {hasManualDiscountDataHarian && <th className="p-2.5 font-semibold text-right">Potongan</th>}
                              {hasManualDiscountPenjualanHarian && <th className="p-2.5 font-semibold text-right">Potongan Penjualan</th>}
                              {hasKeringananDataHarian && <th className="p-2.5 font-semibold text-right">Total Diskon & Potongan</th>}
                              <th className="p-2.5 font-semibold text-right">Denda Telat</th>
                              <th className="p-2.5 font-semibold text-right">Denda Rusak/Hilang</th>
                              {hasBiayaLainDataHarian && <th className="p-2.5 font-semibold text-right">Biaya Lain</th>}
                              {hasPembatalanHangusDataHarian && <th className="p-2.5 font-semibold text-right">Pendapatan dari Pembatalan</th>}
                              {hasWaivedFeeDataHarian && <th className="p-2.5 font-semibold text-right">Denda Dibebaskan</th>}
                              <th className="p-2.5 font-semibold text-right">Total Pemasukan</th>
                              <th className="p-2.5 font-semibold text-right">Sudah Diterima</th>
                              <th className="p-2.5 font-semibold text-right">Belum Lunas</th>
                              <th className="p-2.5 font-semibold text-right">Uang Diterima</th>
                              <th className="p-2.5 font-semibold text-right">Tunai</th>
                              <th className="p-2.5 font-semibold text-right">Transfer</th>
                              <th className="p-2.5 font-semibold text-right">QRIS</th>
                              <th className="p-2.5 font-semibold text-right">Tidak Tercatat</th>
                              <th className="p-2.5 font-semibold text-right">Jumlah Transaksi</th>
                              <th className="p-2.5 font-semibold text-right">Rata-rata</th>
                              {hasPenjualanDataHarian && <th className="p-2.5 font-semibold text-right">Jumlah Penjualan</th>}
                              {hasExpenseDataHarian && <th className="p-2.5 font-semibold text-right">Pengeluaran</th>}
                              {hasExpenseDataHarian && <th className="p-2.5 font-semibold text-right">Sisa</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {dailyRows.map((row) => (
                              <tr key={row.date} className="border-b border-[#E6E1D2] last:border-0">
                                <td className="p-2.5 font-bold text-[#26302B] whitespace-nowrap">{formatDateIndo(row.date, true)}</td>
                                <td className="p-2.5 text-right">{formatIDR(row.pendapatanSewa)}</td>
                                {hasBarangJualDataHarian && <td className="p-2.5 text-right">{formatIDR(row.pendapatanBarang)}</td>}
                                {hasJasaDataHarian && <td className="p-2.5 text-right">{formatIDR(row.pendapatanJasa)}</td>}
                                {hasDiscountDataHarian && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.diskon)}</td>}
                                {hasVoucherDataHarian && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.voucher)}</td>}
                                {hasManualDiscountDataHarian && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.potongan)}</td>}
                                {hasManualDiscountPenjualanHarian && <td className="p-2.5 text-right text-[#A65C2A]">{formatIDR(row.potonganPenjualan)}</td>}
                                {hasKeringananDataHarian && <td className="p-2.5 text-right font-bold text-[#A65C2A]">{formatIDR(row.totalKeringanan)}</td>}
                                <td className="p-2.5 text-right">{formatIDR(row.dendaTelat)}</td>
                                <td className="p-2.5 text-right">{formatIDR(row.dendaKerusakan)}</td>
                                {hasBiayaLainDataHarian && <td className="p-2.5 text-right">{formatIDR(row.biayaLain)}</td>}
                                {hasPembatalanHangusDataHarian && <td className="p-2.5 text-right">{formatIDR(row.pembatalanHangus)}</td>}
                                {hasWaivedFeeDataHarian && (
                                  <td className="p-2.5 text-right text-[#A65C2A]">
                                    {row.dendaDibebaskanJumlah > 0 ? `${row.dendaDibebaskanJumlah}x (${formatIDR(row.dendaDibebaskanNilai)})` : '-'}
                                  </td>
                                )}
                                <td className="p-2.5 text-right font-bold text-[#26302B]">{formatIDR(row.totalPemasukan)}</td>
                                <td className="p-2.5 text-right">{formatIDR(row.sudahDiterima)}</td>
                                <td className="p-2.5 text-right">{formatIDR(row.piutang)}</td>
                                <td className="p-2.5 text-right font-bold text-[#2B4739]">{formatIDR(row.uangDiterima)}</td>
                                <td className="p-2.5 text-right">{row.diterimaPerMethod.tunai > 0 ? formatIDR(row.diterimaPerMethod.tunai) : '-'}</td>
                                <td className="p-2.5 text-right">{row.diterimaPerMethod.transfer > 0 ? formatIDR(row.diterimaPerMethod.transfer) : '-'}</td>
                                <td className="p-2.5 text-right">{row.diterimaPerMethod.qris > 0 ? formatIDR(row.diterimaPerMethod.qris) : '-'}</td>
                                <td className="p-2.5 text-right">{row.diterimaPerMethod.tidakTercatat > 0 ? formatIDR(row.diterimaPerMethod.tidakTercatat) : '-'}</td>
                                <td className="p-2.5 text-right">{row.jumlahTransaksi}</td>
                                <td className="p-2.5 text-right">{row.rataRata == null ? '-' : formatIDR(row.rataRata)}</td>
                                {hasPenjualanDataHarian && <td className="p-2.5 text-right">{row.jumlahPenjualan}</td>}
                                {hasExpenseDataHarian && (
                                  <td className="p-2.5 text-right text-[#A8412E]">{formatIDR(hariExpensesByDay.get(row.date) ?? 0)}</td>
                                )}
                                {hasExpenseDataHarian && (
                                  <td className="p-2.5 text-right font-bold text-[#26302B]">
                                    {formatIDR(computeSisa(row.totalPemasukan, hariExpensesByDay.get(row.date) ?? 0))}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}

                  {renderKeringananBreakdown(
                    keringananByCustomerTypeMonth,
                    keringananByStaffMonth,
                    waivedFeeByStaffMonth,
                    `${MONTH_NAMES_FULL[hariMonth - 1]} ${hariYear}`,
                  )}
                </>
              )}
            </div>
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
                  <DateHint value={rangeFrom} />
                </label>
                <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
                  Sampai
                  <input
                    type="date"
                    value={rangeTo}
                    onChange={(e) => setRangeTo(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                  />
                  <DateHint value={rangeTo} />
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
                    {computeVisibleRows(sortedRows, visiblePerAlatLimit).visible.map((row) => (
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
                {computeVisibleRows(sortedRows, visiblePerAlatLimit).hasMore && (
                  <div className="p-3 border-t border-[#DBD5C1]">
                    <button
                      type="button"
                      onClick={() => setVisiblePerAlatLimit((l) => l + LOAD_MORE_STEP)}
                      className="w-full py-2 rounded-xl bg-white border border-[#DBD5C1] text-sm font-semibold text-[#2B4739]"
                    >
                      Tampilkan {LOAD_MORE_STEP} lagi (sisa {computeVisibleRows(sortedRows, visiblePerAlatLimit).remaining})
                    </button>
                  </div>
                )}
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
