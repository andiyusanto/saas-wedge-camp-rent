import type { HistoryBooking, HistorySale, HistoryDepositRow } from '../hooks/useHistory';
import { rentalDays, formatDateIndo, bookingStatusLabel, computeRemainingBalance, PAYMENT_METHOD_LABEL, toDateStrInTz, formatItemDetails } from './formatters';
import { splitSaleAmountByService, splitBookingAmountByCategory } from './saleServiceSplit';
import { sumHeldMoneyDeposits } from './depositSummary';

// Export Excel Riwayat Transaksi — permintaan Andi 29 Okt, dikoreksi 3x
// (lihat commit message). exceljs di-import DINAMIS di buildAndDownload()
// di bawah, BUKAN di top-level file ini, supaya Vite code-split jadi chunk
// terpisah yang cuma diunduh browser saat tombol "Unduh Excel" ditekan —
// tidak menambah ukuran bundle awal. exceljs dipakai (bukan `xlsx` npm)
// karena sudah tidak dirawat dan ber-CVE, sama alasan dengan impor data alat.

export type HistorySummary = {
  totalTransaksi: number;
  omset: number;
  sudahDiterima: number;
  piutang: number;
  totalDendaTelat: number;
  totalDendaKerusakan: number;
  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration 066) --
  // dijumlahkan dari booking_sale_items, TERPISAH dari omset alat sewa
  // (b.total_price sudah SELALU gabungan sewa+barang jual sejak fitur
  // ini, jadi tidak perlu dijumlahkan dobel ke omset).
  pendapatanBarangJual: number;
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH dari
  // omset (seperti denda, bukan ikut disewa/barang jual).
  totalBiayaLain: number;
  // Barang jual DI DALAM transaksi sewa, dipecah sewa/barang/jasa (bug
  // 21 Des 2026: kartu ini sebelumnya melebur barang jual ke "Sewa",
  // tidak sepakat dengan Laporan Bagian A yang sudah memisahkannya sejak
  // b7e8c7e). Pakai rasio booking-level SAMA PERSIS dengan
  // buildMonthlyReport (reportAggregation.ts) lewat
  // splitBookingAmountByCategory() -- sudahDiterimaSewa+Barang+Jasa
  // SELALU persis = sudahDiterima di atas, begitu juga piutang (regresi
  // aman: booking tanpa barang jual sama sekali -> *Sewa=sudahDiterima/
  // piutang, *Barang=*Jasa=0, dijamin oleh jalur pintas
  // splitBookingAmountByCategory itu sendiri).
  sudahDiterimaSewa: number;
  sudahDiterimaBarang: number;
  sudahDiterimaJasa: number;
  piutangSewa: number;
  piutangBarang: number;
  piutangJasa: number;
};

// Kartu ringkasan Riwayat untuk penjualan Jual Cepat/Order Jasa (laporan
// Varisha 17 Des 2026: kartu tetap angka sewa saat filter Jenis =
// Penjualan). Caller WAJIB sudah mengecualikan 'dibatalkan'. Jual Cepat
// biasa tidak punya sale_payments (langsung lunas saat dicatat), jadi
// diterima = total; Order Jasa memakai Σsale_payments, piutang di-clamp 0
// per order (pola computeHistorySummary).
export function computeSalesSummary(salesExcludingCancelled: HistorySale[]): {
  totalTransaksi: number;
  sudahDiterima: number;
  piutang: number;
  // Barang vs Jasa (brief 21 Des 2026, kartu ringkasan Riwayat) --
  // dibagi proporsional per sale lewat `splitSaleAmountByService()`
  // (rasio SAMA PERSIS dengan Laporan, reportAggregation.ts
  // splitSaleNetByService) -- sudahDiterimaBarang+sudahDiterimaJasa
  // SELALU persis = sudahDiterima di atas, begitu juga piutang.
  sudahDiterimaBarang: number;
  sudahDiterimaJasa: number;
  piutangBarang: number;
  piutangJasa: number;
} {
  let sudahDiterima = 0;
  let piutang = 0;
  let sudahDiterimaBarang = 0;
  let sudahDiterimaJasa = 0;
  let piutangBarang = 0;
  let piutangJasa = 0;
  for (const s of salesExcludingCancelled) {
    let paid: number;
    let remaining: number;
    if (s.serviceOrder) {
      paid = s.payments.reduce((sum, p) => sum + p.amount, 0);
      remaining = Math.max(0, s.total_price - paid);
    } else {
      paid = s.total_price;
      remaining = 0;
    }
    sudahDiterima += paid;
    piutang += remaining;
    const paidSplit = splitSaleAmountByService(s, paid);
    sudahDiterimaBarang += paidSplit.goods;
    sudahDiterimaJasa += paidSplit.services;
    const remainingSplit = splitSaleAmountByService(s, remaining);
    piutangBarang += remainingSplit.goods;
    piutangJasa += remainingSplit.services;
  }
  return {
    totalTransaksi: salesExcludingCancelled.length,
    sudahDiterima,
    piutang,
    sudahDiterimaBarang,
    sudahDiterimaJasa,
    piutangBarang,
    piutangJasa,
  };
}

// Diekspor (bukan lokal lagi) supaya reportAggregation.ts (Laporan,
// koordinator 16 Nov 2026) bisa pakai definisi SAMA PERSIS, bukan
// menyalin dua rumus yang bisa diam-diam beda.
export const KERUSAKAN_TYPES = new Set(['kerusakan', 'kehilangan']);

// Diekstrak dari HistoryScreen.tsx (dulu dihitung inline cuma untuk
// StatCard) supaya satu fungsi yang sama dipakai di layar DAN di export —
// kalau datasetnya sama (tanpa filter status/pencarian), angkanya DIJAMIN
// identik secara struktural, bukan dua salinan rumus yang bisa diam-diam
// beda. Parameter HARUS sudah dikecualikan 'dibatalkan' oleh caller (sama
// seperti nonCancelled di HistoryScreen) — fungsi ini sendiri tidak
// menyaring status apa pun, supaya caller yang menentukan dataset mana
// yang dipakai (layar: date-only; export: date+status+search).
export function computeHistorySummary(bookingsExcludingCancelled: HistoryBooking[]): HistorySummary {
  let omset = 0;
  let sudahDiterima = 0;
  let piutang = 0;
  let totalDendaTelat = 0;
  let totalDendaKerusakan = 0;
  let pendapatanBarangJual = 0;
  let totalBiayaLain = 0;
  let sudahDiterimaSewa = 0;
  let sudahDiterimaBarang = 0;
  let sudahDiterimaJasa = 0;
  let piutangSewa = 0;
  let piutangBarang = 0;
  let piutangJasa = 0;

  for (const b of bookingsExcludingCancelled) {
    omset += b.total_price;
    sudahDiterima += b.dp_paid;
    const bookingFines = b.penalties.reduce((sum, p) => sum + p.amount, 0);
    const bookingExtraCharges = b.extra_charges.reduce((sum, c) => sum + c.amount, 0);
    // Pelunasan (brief 17 Nov 2026) -- piutang SEKARANG termasuk denda
    // (computeRemainingBalance), di-clamp 0 PER TRANSAKSI (keputusan
    // koordinator 17 Nov 2026) -- "lebih bayar" di satu transaksi tidak
    // boleh mengurangi piutang transaksi lain yang masih nunggak. Biaya
    // Lain (migration 087) ikut, sama seperti denda.
    const bookingRemaining = Math.max(0, computeRemainingBalance(b.total_price, bookingFines, b.dp_paid, bookingExtraCharges));
    piutang += bookingRemaining;
    for (const p of b.penalties) {
      if (p.type === 'keterlambatan') totalDendaTelat += p.amount;
      else if (KERUSAKAN_TYPES.has(p.type)) totalDendaKerusakan += p.amount;
    }
    for (const s of b.saleItems) pendapatanBarangJual += s.subtotal;
    totalBiayaLain += bookingExtraCharges;

    const paidSplit = splitBookingAmountByCategory(b, b.dp_paid);
    sudahDiterimaSewa += paidSplit.sewa;
    sudahDiterimaBarang += paidSplit.barang;
    sudahDiterimaJasa += paidSplit.jasa;
    const remainingSplit = splitBookingAmountByCategory(b, bookingRemaining);
    piutangSewa += remainingSplit.sewa;
    piutangBarang += remainingSplit.barang;
    piutangJasa += remainingSplit.jasa;
  }

  return {
    totalTransaksi: bookingsExcludingCancelled.length,
    omset,
    sudahDiterima,
    piutang,
    totalDendaTelat,
    totalDendaKerusakan,
    pendapatanBarangJual,
    totalBiayaLain,
    sudahDiterimaSewa,
    sudahDiterimaBarang,
    sudahDiterimaJasa,
    piutangSewa,
    piutangBarang,
    piutangJasa,
  };
}

export function itemSubtotal(item: HistoryBooking['items'][number], days: number): number {
  return item.subtotal ?? item.price_at_booking * item.quantity * days;
}

export function bookingPenaltyByType(b: HistoryBooking, type: 'keterlambatan' | 'kerusakan-kehilangan'): number {
  return b.penalties
    .filter((p) => (type === 'keterlambatan' ? p.type === 'keterlambatan' : KERUSAKAN_TYPES.has(p.type)))
    .reduce((sum, p) => sum + p.amount, 0);
}

type PerAlatRow = {
  name: string;
  jumlahTransaksi: number;
  totalUnit: number;
  totalUnitHari: number;
  pendapatan: number;
  dendaKerusakan: number;
};

function buildPerAlatRows(bookingsExcludingCancelled: HistoryBooking[]): PerAlatRow[] {
  const map = new Map<string, PerAlatRow & { bookingIds: Set<string> }>();

  for (const b of bookingsExcludingCancelled) {
    const days = rentalDays(b.start_date, b.end_date, b.rental_day_mode);
    for (const item of b.items) {
      const key = item.item_id ?? item.name;
      const existing = map.get(key);
      const pendapatan = itemSubtotal(item, days);
      const dendaKerusakan = b.penalties
        .filter((p) => KERUSAKAN_TYPES.has(p.type) && p.item_id === item.item_id && item.item_id !== null)
        .reduce((sum, p) => sum + p.amount, 0);
      // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) --
      // digabung ke nama supaya baris bernama sama (beda varian) bisa
      // dibedakan di sheet Excel, sama pola dropdown ReturnModal/
      // AddFineModal. Pengelompokan TETAP per item_id (key di atas tidak
      // berubah).
      const detail = formatItemDetails(item.variant, item.size, item.color);
      const nameWithDetail = detail ? `${item.name} (${detail})` : item.name;

      if (existing) {
        existing.totalUnit += item.quantity;
        existing.totalUnitHari += item.quantity * days;
        existing.pendapatan += pendapatan;
        existing.dendaKerusakan += dendaKerusakan;
        existing.bookingIds.add(b.id);
      } else {
        map.set(key, {
          name: nameWithDetail,
          jumlahTransaksi: 0,
          totalUnit: item.quantity,
          totalUnitHari: item.quantity * days,
          pendapatan,
          dendaKerusakan,
          bookingIds: new Set([b.id]),
        });
      }
    }
  }

  return [...map.values()]
    .map(({ bookingIds, ...rest }) => ({ ...rest, jumlahTransaksi: bookingIds.size }))
    .sort((a, b) => b.pendapatan - a.pendapatan);
}

// Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- lebih sederhana
// dari buildPerAlatRows: tidak ada konsep hari/keterpakaian untuk barang
// habis pakai, cuma jumlah terjual + pendapatan per barang.
type SaleItemRow = { name: string; jumlahTerjual: number; pendapatan: number };

function buildSaleItemRows(bookingsExcludingCancelled: HistoryBooking[]): SaleItemRow[] {
  const map = new Map<string, SaleItemRow>();
  for (const b of bookingsExcludingCancelled) {
    for (const s of b.saleItems) {
      const key = s.sale_item_id;
      const existing = map.get(key);
      if (existing) {
        existing.jumlahTerjual += s.quantity;
        existing.pendapatan += s.subtotal;
      } else {
        map.set(key, { name: s.name, jumlahTerjual: s.quantity, pendapatan: s.subtotal });
      }
    }
  }
  return [...map.values()].sort((a, b) => b.pendapatan - a.pendapatan);
}

// Jaminan uang (Rp) di sheet "Transaksi" (brief 22 Des 2026, peminta
// Varisha Outdoor) -- murni kolom turunan, TIDAK mengubah DB apa pun.
// Booking dengan LEBIH DARI SATU baris deposits (kasus: ganti jenis
// jaminan saat Ambil, migration 062) ditangani dengan PILIHAN EKSPLISIT
// (dilaporkan ke koordinator, bukan diam-diam): "Jenis Jaminan"
// menggabungkan SEMUA jenis yang pernah tercatat dipisah koma (tanpa
// duplikat), "Jaminan Uang (Rp)" MENJUMLAHKAN seluruh baris bertipe
// 'uang' -- konsisten dengan sumHeldMoneyDeposits() di atas yang juga
// menjumlahkan (bukan mengambil satu baris saja), supaya kolom ini dan
// baris Ringkasan "Uang jaminan masih ditahan" di bawah selalu sepakat.
const DEPOSIT_TYPE_LABEL_EXPORT: Record<string, string> = {
  ktp: 'KTP',
  sim: 'SIM',
  stnk: 'STNK',
  paspor: 'Paspor',
  uang: 'Uang',
  lainnya: 'Lainnya',
};

export function buildDepositExcelColumns(
  deposits: HistoryDepositRow[],
  bookingStatus: string,
): { jenisJaminan: string; jaminanUang: number | null; statusJaminan: string } {
  if (deposits.length === 0) return { jenisJaminan: '-', jaminanUang: null, statusJaminan: '-' };
  const jenisJaminan = [...new Set(deposits.map((d) => DEPOSIT_TYPE_LABEL_EXPORT[d.type] ?? d.type))].join(', ');
  const moneyDeposits = deposits.filter((d) => d.type === 'uang');
  const jaminanUang = moneyDeposits.length > 0 ? moneyDeposits.reduce((sum, d) => sum + (d.amount ?? 0), 0) : null;
  // Pola label "Rencana saat ambil" (migration 062, lihat BookingDetailModal.tsx) --
  // booking 'dipesan' belum sungguhan menerima jaminan apa pun walau
  // status kolom deposits.status TETAP 'ditahan' di DB sejak awal.
  const statusJaminan =
    bookingStatus === 'dipesan' ? 'Rencana saat ambil' : deposits.some((d) => d.status === 'ditahan') ? 'Ditahan' : 'Dikembalikan';
  return { jenisJaminan, jaminanUang, statusJaminan };
}

// new Date(Date.UTC(y, m-1, d)) BUKAN new Date(`${s}T00:00:00`) (waktu
// lokal) atau new Date(s) (diparse UTC tapi oleh exceljs dibaca lagi lewat
// getUTCFullYear/dst saat serialisasi ke tanggal Excel) — exceljs
// menyerialkan Date ke serial number Excel dari KOMPONEN UTC objeknya
// (dikonfirmasi lewat baca ulang file hasil generate, lihat verifikasi).
// Date.UTC(y,m-1,d) menghasilkan objek Date yang komponen UTC-nya PERSIS
// y/m/d yang diminta, apa pun timezone browser vendor — satu-satunya
// kombinasi yang terbukti tidak pernah bergeser.
export function excelDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export type HistoryExportFilters = {
  from: string;
  to: string;
  statusFilter: string;
  searchQuery: string;
  // true = sheet "Penjualan" ditaruh PALING DEPAN (filter Jenis =
  // Penjualan di layar, laporan Varisha 17 Des 2026). Opsional, default
  // urutan lama.
  salesFirst?: boolean;
};

const STATUS_LABEL_FOR_FILTER: Record<string, string> = {
  semua: 'Semua',
  dipesan: 'Siap Diambil',
  aktif: 'Sedang Disewa',
  telat: 'Terlambat',
  selesai: 'Selesai',
  dibatalkan: 'Dibatalkan',
};

// Laporan (brief 16 Nov 2026) — 2 sheet baru dalam SATU file terpisah
// dari export Riwayat di atas (keputusan koordinator: tombol Unduh
// Excel di tab Laporan terpisah dari tombol Riwayat yang sudah ada).
// Nama sheet persis permintaan brief: "Laporan Bulanan" & "Laporan per
// Alat".
import type {
  MonthlyReportRow,
  PerAlatReportResult,
  BarangJualReportRow,
  DailyReportRow,
  KeringananByCustomerTypeRow,
  KeringananByStaffRow,
  WaivedFeeByStaffRow,
} from './reportAggregation';
import { buildBarangJualTotals } from './reportAggregation';
import { EXPENSE_CATEGORY_LABEL } from '../hooks/useExpenses';
import type { ExpenseCategory } from '../hooks/useExpenses';

export async function downloadLaporanExcel(args: {
  year: number;
  monthlyRows: MonthlyReportRow[];
  periodStart: string;
  periodEnd: string;
  perAlatResult: PerAlatReportResult;
  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- opsional, cuma
  // diisi kalau business punya barang jual sama sekali (rental tanpa
  // barang jual: tidak dikirim, sheet-sheet di bawah TIDAK berubah sama
  // sekali, regresi aman).
  barangJualRows?: BarangJualReportRow[];
  // Laporan Per Hari (brief 2 Jan 2027) -- opsional, cuma diisi kalau
  // owner pernah membuka tampilan Per Hari di sesi ini (lazy-fetch, lihat
  // LaporanScreen.tsx) -- sheet "Per Hari" di bawah cuma dibuat kalau
  // array ini TERISI (poin 7 brief: "HANYA saat ekspor mencakup data
  // itu"), pola sama Penjualan Barang di atas.
  dailyRows?: DailyReportRow[];
  dailyMonthLabel?: string; // "Januari 2027", dipakai nama sheet/judul
  // Rincian Keringanan (brief Laporan diskon & potongan, 2 Jan 2027) --
  // opsional, sheet "Keringanan" di bawah cuma dibuat kalau SALAH SATU
  // dari ketiga array ini terisi (pola sama Penjualan Barang/Per Hari di
  // atas). Label periode dipakai judul catatan di sheet.
  keringananByCustomerType?: KeringananByCustomerTypeRow[];
  keringananByStaff?: KeringananByStaffRow[];
  waivedFeeByStaff?: WaivedFeeByStaffRow[];
  keringananPeriodLabel?: string; // "Tahun 2027" atau "Januari 2027"
  // Catat Pengeluaran (brief D#21, 2 Jan 2027, migration 106) -- opsional,
  // sheet "Pengeluaran" di bawah cuma dibuat kalau ada data (pola sama
  // Penjualan Barang/Per Hari/Diskon & Potongan di atas) -- rental tanpa
  // pengeluaran tercatat sama sekali: tidak ada sheet tambahan, regresi
  // aman. Daftar mentah (bukan agregat), basis TAHUN yang dipilih di
  // Bagian A (args.year).
  expensesInYear?: { expense_date: string; category: ExpenseCategory; amount: number; note: string | null }[];
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  const MONTH_NAMES_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

  // Barang vs Jasa (brief Varisha 2, 20 Des 2026) -- kolom "Pendapatan
  // Jasa" HANYA ditambahkan kalau ada pendapatan jasa di tahun ini,
  // supaya rental tanpa jasa sama sekali tetap dapat sheet PERSIS seperti
  // sebelum fitur ini ada (regresi).
  const hasJasaExport = args.monthlyRows.some((r) => r.pendapatanJasa > 0);

  const bulananSheet = workbook.addWorksheet('Laporan Bulanan');
  bulananSheet.columns = [
    { header: 'Bulan', key: 'month', width: 14 },
    { header: 'Pendapatan Sewa (Rp)', key: 'pendapatanSewa', width: 18 },
    { header: 'Penjualan Barang (Rp)', key: 'pendapatanBarang', width: 18 },
    ...(hasJasaExport ? [{ header: 'Pendapatan Jasa (Rp)', key: 'pendapatanJasa', width: 18 }] : []),
    { header: 'Denda Telat (Rp)', key: 'dendaTelat', width: 16 },
    { header: 'Denda Rusak/Hilang (Rp)', key: 'dendaKerusakan', width: 18 },
    { header: 'Total Pemasukan (Rp)', key: 'totalPemasukan', width: 18 },
    { header: 'Sudah Diterima (Rp)', key: 'sudahDiterima', width: 18 },
    { header: 'Belum Lunas (Rp)', key: 'piutang', width: 16 },
    { header: 'Uang Diterima (Rp)', key: 'uangDiterima', width: 18 },
    { header: 'Jumlah Transaksi', key: 'jumlahTransaksi', width: 16 },
    { header: 'Rata-rata per Transaksi (Rp)', key: 'rataRata', width: 20 },
    { header: 'Perubahan vs Bulan Lalu (%)', key: 'perubahan', width: 20 },
  ];
  bulananSheet.getRow(1).font = { bold: true };
  for (const row of args.monthlyRows) {
    const r = bulananSheet.addRow({
      month: MONTH_NAMES_ID[row.month - 1],
      pendapatanSewa: row.pendapatanSewa,
      pendapatanBarang: row.pendapatanBarang,
      pendapatanJasa: row.pendapatanJasa,
      dendaTelat: row.dendaTelat,
      dendaKerusakan: row.dendaKerusakan,
      totalPemasukan: row.totalPemasukan,
      sudahDiterima: row.sudahDiterima,
      piutang: row.piutang,
      uangDiterima: row.uangDiterima,
      jumlahTransaksi: row.jumlahTransaksi,
      rataRata: row.rataRata ?? 0,
      perubahan: row.perubahanPersenVsBulanLalu == null ? 'Tidak ada pembanding' : `${row.perubahanPersenVsBulanLalu.toFixed(1)}%`,
    });
    const numericKeys = ['pendapatanSewa', 'pendapatanBarang', 'dendaTelat', 'dendaKerusakan', 'totalPemasukan', 'sudahDiterima', 'piutang', 'uangDiterima', 'rataRata'];
    if (hasJasaExport) numericKeys.push('pendapatanJasa');
    for (const key of numericKeys) {
      r.getCell(key).numFmt = '#,##0';
    }
  }
  const note1 = bulananSheet.addRow([
    '"Sudah Diterima"/"Belum Lunas" mengikuti bulan transaksinya (tanggal ambil, termasuk denda) — Transaksi Dibatalkan tidak dihitung. "Uang Diterima" (brief Pelunasan 17 Nov 2026) mengikuti bulan pembayaran BENAR-BENAR dicatat (paid_at), dua basis ini tidak harus sama.',
  ]);
  note1.getCell(1).font = { italic: true, color: { argb: 'FFA65C2A' } };
  bulananSheet.mergeCells(note1.number, 1, note1.number, 12);

  const perAlatSheet = workbook.addWorksheet('Laporan per Alat');
  perAlatSheet.columns = [
    { header: 'Kategori', key: 'category', width: 20 },
    { header: 'Nama Alat', key: 'name', width: 28 },
    { header: 'Jumlah Sewa', key: 'jumlahTransaksi', width: 14 },
    { header: 'Total Unit-Hari', key: 'totalUnitHari', width: 16 },
    { header: 'Pendapatan (Rp)', key: 'pendapatan', width: 18 },
    { header: 'Keterpakaian (%)', key: 'keterpakaian', width: 16 },
  ];
  perAlatSheet.getRow(1).font = { bold: true };
  for (const row of args.perAlatResult.rows) {
    const r = perAlatSheet.addRow({
      category: row.category,
      name: row.name,
      jumlahTransaksi: row.jumlahTransaksi,
      totalUnitHari: row.totalUnitHari,
      pendapatan: row.pendapatan,
      // Format persen Excel 0.0% mengharapkan pecahan dari 1 (bukan 0-100)
      // supaya tetap bisa dihitung, bukan teks (brief 17 Nov 2026).
      keterpakaian: row.keterpakaianPersen / 100,
    });
    r.getCell('pendapatan').numFmt = '#,##0';
    r.getCell('keterpakaian').numFmt = '0.0%';
  }
  perAlatSheet.addRow([]);
  if (args.perAlatResult.itemsNeverRented.length > 0) {
    const headerRow = perAlatSheet.addRow(['Alat Tidak Pernah Disewa di Periode Ini']);
    headerRow.getCell(1).font = { bold: true };
    for (const item of args.perAlatResult.itemsNeverRented) perAlatSheet.addRow([item.name]);
    perAlatSheet.addRow([]);
  }
  if (args.perAlatResult.bundleSummary.length > 0) {
    const headerRow = perAlatSheet.addRow(['Ringkasan per Paket']);
    headerRow.getCell(1).font = { bold: true };
    const subHeaderRow = perAlatSheet.addRow(['Nama Paket', 'Jumlah Kali Dipilih', 'Pendapatan (Rp)']);
    subHeaderRow.font = { bold: true };
    for (const b of args.perAlatResult.bundleSummary) {
      const r = perAlatSheet.addRow([`Paket ${b.bundleName}`, b.jumlahKaliDipilih, b.pendapatan]);
      r.getCell(3).numFmt = '#,##0';
    }
  }
  const note2 = perAlatSheet.addRow(['Keterpakaian dihitung dari hari kalender ambil s/d kembali yang jatuh DI DALAM periode (dipotong kalau sewa melintasi batas periode), dibagi stok alat SAAT INI x jumlah hari periode. Pendapatan per alat dihitung dari rincian alat, bisa sedikit berbeda dari total transaksi bila totalnya diubah manual.']);
  note2.getCell(1).font = { italic: true, color: { argb: 'FFA65C2A' } };
  perAlatSheet.mergeCells(note2.number, 1, note2.number, 5);

  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- sheet TERPISAH,
  // cuma dibuat kalau ADA barang jual di periode ini (rental tanpa
  // barang jual sama sekali: args.barangJualRows kosong/undefined,
  // tidak ada sheet tambahan sama sekali -- regresi aman).
  if (args.barangJualRows && args.barangJualRows.length > 0) {
    const barangJualSheet = workbook.addWorksheet('Penjualan Barang');
    barangJualSheet.columns = [
      { header: 'Nama Barang', key: 'name', width: 28 },
      { header: 'Jenis', key: 'jenis', width: 10 },
      { header: 'Jumlah Transaksi', key: 'jumlahTransaksi', width: 16 },
      { header: 'Jumlah Terjual', key: 'jumlahTerjual', width: 16 },
      { header: 'Pendapatan (Rp)', key: 'pendapatan', width: 18 },
    ];
    barangJualSheet.getRow(1).font = { bold: true };
    for (const row of args.barangJualRows) {
      const r = barangJualSheet.addRow({ ...row, jenis: row.isService ? 'Jasa' : 'Barang' });
      r.getCell('pendapatan').numFmt = '#,##0';
    }
    // Total Barang / Total Jasa (brief Varisha 2, 20 Des 2026) -- subtotal
    // HANYA ditambahkan kalau ada pendapatan jasa (regresi aman untuk
    // rental tanpa jasa sama sekali).
    const { totalBarang, totalJasa } = buildBarangJualTotals(args.barangJualRows);
    if (totalJasa > 0) {
      barangJualSheet.addRow([]);
      const rowBarang = barangJualSheet.addRow({ name: 'Total Barang', pendapatan: totalBarang });
      rowBarang.getCell('name').font = { bold: true };
      rowBarang.getCell('pendapatan').numFmt = '#,##0';
      const rowJasa = barangJualSheet.addRow({ name: 'Total Jasa', pendapatan: totalJasa });
      rowJasa.getCell('name').font = { bold: true };
      rowJasa.getCell('pendapatan').numFmt = '#,##0';
    }
  }

  // Laporan Per Hari (brief 2 Jan 2027) -- sheet TERPISAH, cuma dibuat
  // kalau owner sempat membuka tampilan Per Hari (args.dailyRows
  // terisi) -- poin 7 brief: "HANYA saat ekspor mencakup data itu",
  // pola sama Penjualan Barang di atas. Kolom SAMA dengan Laporan
  // Bulanan + rincian cara bayar (poin 4 brief).
  if (args.dailyRows && args.dailyRows.length > 0) {
    const hariSheet = workbook.addWorksheet('Per Hari');
    hariSheet.columns = [
      { header: 'Tanggal', key: 'date', width: 14 },
      { header: 'Pendapatan Sewa (Rp)', key: 'pendapatanSewa', width: 18 },
      { header: 'Penjualan Barang (Rp)', key: 'pendapatanBarang', width: 18 },
      { header: 'Pendapatan Jasa (Rp)', key: 'pendapatanJasa', width: 18 },
      { header: 'Denda Telat (Rp)', key: 'dendaTelat', width: 16 },
      { header: 'Denda Rusak/Hilang (Rp)', key: 'dendaKerusakan', width: 18 },
      { header: 'Biaya Lain (Rp)', key: 'biayaLain', width: 16 },
      { header: 'Diskon (Rp)', key: 'diskon', width: 14 },
      { header: 'Voucher (Rp)', key: 'voucher', width: 14 },
      { header: 'Denda Dibebaskan (Rp)', key: 'dendaDibebaskanNilai', width: 18 },
      { header: 'Pendapatan dari Pembatalan (Rp)', key: 'pembatalanHangus', width: 22 },
      { header: 'Total Pemasukan (Rp)', key: 'totalPemasukan', width: 18 },
      { header: 'Sudah Diterima (Rp)', key: 'sudahDiterima', width: 18 },
      { header: 'Belum Lunas (Rp)', key: 'piutang', width: 16 },
      { header: 'Uang Diterima (Rp)', key: 'uangDiterima', width: 18 },
      { header: 'Tunai (Rp)', key: 'tunai', width: 16 },
      { header: 'Transfer (Rp)', key: 'transfer', width: 16 },
      { header: 'QRIS (Rp)', key: 'qris', width: 16 },
      { header: 'Tidak Tercatat (Rp)', key: 'tidakTercatat', width: 18 },
      { header: 'Jumlah Transaksi', key: 'jumlahTransaksi', width: 16 },
      { header: 'Jumlah Penjualan', key: 'jumlahPenjualan', width: 16 },
      { header: 'Rata-rata per Transaksi (Rp)', key: 'rataRata', width: 20 },
    ];
    hariSheet.getRow(1).font = { bold: true };
    const numericKeysHari = [
      'pendapatanSewa', 'pendapatanBarang', 'pendapatanJasa', 'dendaTelat', 'dendaKerusakan',
      'biayaLain', 'diskon', 'voucher', 'dendaDibebaskanNilai', 'pembatalanHangus',
      'totalPemasukan', 'sudahDiterima', 'piutang', 'uangDiterima',
      'tunai', 'transfer', 'qris', 'tidakTercatat', 'rataRata',
    ];
    for (const row of args.dailyRows) {
      const r = hariSheet.addRow({
        date: formatDateIndo(row.date),
        pendapatanSewa: row.pendapatanSewa,
        pendapatanBarang: row.pendapatanBarang,
        pendapatanJasa: row.pendapatanJasa,
        dendaTelat: row.dendaTelat,
        dendaKerusakan: row.dendaKerusakan,
        biayaLain: row.biayaLain,
        diskon: row.diskon,
        voucher: row.voucher,
        dendaDibebaskanNilai: row.dendaDibebaskanNilai,
        pembatalanHangus: row.pembatalanHangus,
        totalPemasukan: row.totalPemasukan,
        sudahDiterima: row.sudahDiterima,
        piutang: row.piutang,
        uangDiterima: row.uangDiterima,
        tunai: row.diterimaPerMethod.tunai,
        transfer: row.diterimaPerMethod.transfer,
        qris: row.diterimaPerMethod.qris,
        tidakTercatat: row.diterimaPerMethod.tidakTercatat,
        jumlahTransaksi: row.jumlahTransaksi,
        jumlahPenjualan: row.jumlahPenjualan,
        rataRata: row.rataRata ?? 0,
      });
      for (const key of numericKeysHari) r.getCell(key).numFmt = '#,##0';
    }
    const noteHari = hariSheet.addRow([
      `Sheet ini untuk bulan ${args.dailyMonthLabel ?? ''}. Nilai sewa/denda/biaya lain/diskon/voucher mengikuti Mulai Sewa, Penjualan Barang/Jasa mengikuti tanggal dicatat, Uang Diterima (termasuk rincian cara bayar) mengikuti tanggal pembayaran — dua basis ini tidak harus sama, jumlah seluruh hari di sini sama persis dengan baris bulan ini di Laporan Bulanan.`,
    ]);
    noteHari.getCell(1).font = { italic: true, color: { argb: 'FFA65C2A' } };
    hariSheet.mergeCells(noteHari.number, 1, noteHari.number, 10);
  }

  // Rincian Keringanan (brief Laporan diskon & potongan, 2 Jan 2027) --
  // sheet TERPISAH, cuma dibuat kalau SALAH SATU dari ketiga rincian ada
  // datanya (pola sama Penjualan Barang/Per Hari di atas -- rental tanpa
  // diskon/voucher/potongan/pembebasan sama sekali: tidak ada sheet
  // tambahan, regresi aman).
  const hasKeringananData =
    (args.keringananByCustomerType && args.keringananByCustomerType.length > 0) ||
    (args.keringananByStaff && args.keringananByStaff.length > 0) ||
    (args.waivedFeeByStaff && args.waivedFeeByStaff.length > 0);
  if (hasKeringananData) {
    const keringananSheet = workbook.addWorksheet('Diskon & Potongan');

    if (args.keringananByCustomerType && args.keringananByCustomerType.length > 0) {
      const headerRow = keringananSheet.addRow(['Rincian per Jenis Pelanggan']);
      headerRow.getCell(1).font = { bold: true };
      const subHeader = keringananSheet.addRow(['Jenis Pelanggan', 'Diskon (Rp)', 'Voucher (Rp)', 'Potongan (Rp)', 'Potongan Penjualan (Rp)', 'Total (Rp)']);
      subHeader.font = { bold: true };
      for (const row of args.keringananByCustomerType) {
        const r = keringananSheet.addRow([row.label, row.diskon, row.voucher, row.potongan, row.potonganPenjualan, row.total]);
        for (let c = 2; c <= 6; c++) r.getCell(c).numFmt = '#,##0';
      }
      keringananSheet.addRow([]);
    }

    if (args.keringananByStaff && args.keringananByStaff.length > 0) {
      const headerRow = keringananSheet.addRow(['Rincian Potongan Manual per Staf']);
      headerRow.getCell(1).font = { bold: true };
      const subHeader = keringananSheet.addRow(['Staf', 'Potongan (Rp)', 'Potongan Penjualan (Rp)', 'Total (Rp)']);
      subHeader.font = { bold: true };
      for (const row of args.keringananByStaff) {
        const r = keringananSheet.addRow([row.staffName, row.potongan, row.potonganPenjualan, row.total]);
        for (let c = 2; c <= 4; c++) r.getCell(c).numFmt = '#,##0';
      }
      keringananSheet.addRow([]);
    }

    if (args.waivedFeeByStaff && args.waivedFeeByStaff.length > 0) {
      const headerRow = keringananSheet.addRow(['Denda Telat Dibebaskan per Staf']);
      headerRow.getCell(1).font = { bold: true };
      const subHeader = keringananSheet.addRow(['Staf', 'Jumlah Kali', 'Nilai (Rp)']);
      subHeader.font = { bold: true };
      for (const row of args.waivedFeeByStaff) {
        const r = keringananSheet.addRow([row.staffName, row.jumlah, row.nilai]);
        r.getCell(3).numFmt = '#,##0';
      }
      keringananSheet.addRow([]);
    }

    keringananSheet.getColumn(1).width = 28;
    for (let c = 2; c <= 6; c++) keringananSheet.getColumn(c).width = 20;
    const noteKeringanan = keringananSheet.addRow([
      `Sheet ini untuk periode ${args.keringananPeriodLabel ?? ''}. Semua nilai di sini MURNI INFORMASI (sudah net di Total Pemasukan/harga transaksi masing-masing, tidak dijumlahkan lagi). Denda Dibebaskan TIDAK ikut "Total Diskon & Potongan" di Laporan Bulanan/Per Hari, ditampilkan terpisah di sini.`,
    ]);
    noteKeringanan.getCell(1).font = { italic: true, color: { argb: 'FFA65C2A' } };
    keringananSheet.mergeCells(noteKeringanan.number, 1, noteKeringanan.number, 6);
  }

  // Catat Pengeluaran (brief D#21, 2 Jan 2027) -- sheet TERPISAH, cuma
  // dibuat kalau ada pengeluaran tercatat di tahun yang dipilih (pola
  // sama Diskon & Potongan/Penjualan Barang di atas). Daftar mentah
  // (bukan agregat per bulan) -- sesuai brief "sheet Pengeluaran", murni
  // informasi, tidak ikut rumus Total Pemasukan di sheet mana pun.
  if (args.expensesInYear && args.expensesInYear.length > 0) {
    const pengeluaranSheet = workbook.addWorksheet('Pengeluaran');
    pengeluaranSheet.columns = [
      { header: 'Tanggal', key: 'date', width: 14 },
      { header: 'Kategori', key: 'category', width: 16 },
      { header: 'Nominal (Rp)', key: 'amount', width: 16 },
      { header: 'Catatan', key: 'note', width: 30 },
    ];
    pengeluaranSheet.getRow(1).font = { bold: true };
    const sortedExpenses = [...args.expensesInYear].sort((a, b) => a.expense_date.localeCompare(b.expense_date));
    let totalPengeluaran = 0;
    for (const e of sortedExpenses) {
      totalPengeluaran += e.amount;
      const r = pengeluaranSheet.addRow({
        date: formatDateIndo(e.expense_date),
        category: EXPENSE_CATEGORY_LABEL[e.category],
        amount: e.amount,
        note: e.note ?? '',
      });
      r.getCell('amount').numFmt = '#,##0';
    }
    pengeluaranSheet.addRow([]);
    const totalRow = pengeluaranSheet.addRow({ date: '', category: 'Total', amount: totalPengeluaran, note: '' });
    totalRow.font = { bold: true };
    totalRow.getCell('amount').numFmt = '#,##0';
    const notePengeluaran = pengeluaranSheet.addRow([
      `Sheet ini untuk Tahun ${args.year}. Catat Pengeluaran murni informasi uang keluar (cuci/perbaikan/beli alat/lainnya) -- Sewalog tetap bukan aplikasi akuntansi, tanpa penyusutan/pajak/neraca.`,
    ]);
    notePengeluaran.getCell(1).font = { italic: true, color: { argb: 'FFA65C2A' } };
    pengeluaranSheet.mergeCells(notePengeluaran.number, 1, notePengeluaran.number, 4);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `laporan_${args.year}_${args.periodStart}_${args.periodEnd}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadHistoryExcel(
  allFiltered: HistoryBooking[],
  filters: HistoryExportFilters,
  // Jual Cepat (brief 1 Des 2026) -- opsional, default [] supaya
  // pemanggil yang belum diperbarui (atau rental tanpa Jual Cepat sama
  // sekali) menghasilkan file PERSIS seperti sebelum fitur ini ada
  // (regresi, pola sama Barang Jual/Pembayaran di bawah: sheet "Penjualan"
  // cuma dibuat kalau ada baris).
  allFilteredSales: HistorySale[] = [],
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) --
  // opsional, default 'Asia/Jakarta' (regresi aman untuk pemanggil lama).
  timezone?: string | null,
  // Jaminan uang (brief 22 Des 2026) -- opsional, default Map kosong
  // (regresi aman: kolom baru cuma "-", baris Ringkasan tidak muncul,
  // sama seperti sebelum fitur ini ada). Diambil ON-DEMAND oleh caller
  // (fetchDepositsForBookings, useHistory.ts) cuma saat tombol Unduh
  // Excel ditekan -- TIDAK ikut query paginasi utama Riwayat.
  depositsByBooking: Map<string, HistoryDepositRow[]> = new Map(),
): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();

  const nonCancelledFiltered = allFiltered.filter((b) => b.status !== 'dibatalkan');
  const summary = computeHistorySummary(nonCancelledFiltered);
  const isFilterNarrowed = filters.statusFilter !== 'semua' || filters.searchQuery.trim() !== '';

  // --- Sheet "Transaksi" — SEMUA baris yang terlihat di daftar layar,
  // termasuk dibatalkan (riwayat lengkap, sama seperti tabel di layar).
  const transaksiSheet = workbook.addWorksheet('Transaksi');
  transaksiSheet.columns = [
    { header: 'No. Booking', key: 'booking_number', width: 16 },
    { header: 'Penyewa', key: 'customer_name', width: 22 },
    { header: 'WhatsApp', key: 'customer_phone', width: 16 },
    { header: 'Mulai Sewa', key: 'start_date', width: 14 },
    { header: 'Tanggal Kembali', key: 'end_date', width: 14 },
    { header: 'Alat', key: 'items', width: 32 },
    { header: 'Barang Jual', key: 'sale_items', width: 24 },
    { header: 'Diskon (Rp)', key: 'discount_amount', width: 14 },
    { header: 'Voucher (Rp)', key: 'voucher_discount_amount', width: 14 },
    { header: 'Potongan (Rp)', key: 'manual_discount_amount', width: 14 },
    { header: 'Total Harga (Rp)', key: 'total_price', width: 16 },
    { header: 'Total Tagihan (Rp)', key: 'total_tagihan', width: 16 },
    { header: 'Sudah Dibayar (Rp)', key: 'dp_paid', width: 16 },
    { header: 'Sisa Tagihan (Rp)', key: 'remaining', width: 16 },
    { header: 'Denda Telat (Rp)', key: 'denda_telat', width: 16 },
    { header: 'Denda Kerusakan/Hilang (Rp)', key: 'denda_kerusakan', width: 20 },
    { header: 'Biaya Lain (Rp)', key: 'biaya_lain', width: 16 },
    { header: 'DP Hangus (Rp)', key: 'dp_hangus', width: 16 },
    { header: 'Status', key: 'status', width: 14 },
    // Jaminan (brief 22 Des 2026, peminta Varisha Outdoor) -- 3 kolom
    // baru DI ANTARA Status dan Catatan (Catatan tetap PALING AKHIR
    // supaya posisinya tidak bergeser, pola migration 095 di atas).
    { header: 'Jenis Jaminan', key: 'jenis_jaminan', width: 16 },
    { header: 'Jaminan Uang (Rp)', key: 'jaminan_uang', width: 18 },
    { header: 'Status Jaminan', key: 'status_jaminan', width: 16 },
    // Catatan Transaksi (migration 095) -- kolom PALING AKHIR supaya
    // posisi kolom lama tidak bergeser.
    { header: 'Catatan', key: 'note', width: 32 },
  ];
  transaksiSheet.getRow(1).font = { bold: true };

  for (const b of allFiltered) {
    const depositCols = buildDepositExcelColumns(depositsByBooking.get(b.id) ?? [], b.status);
    const row = transaksiSheet.addRow({
      booking_number: b.booking_number ?? '',
      customer_name: b.customer?.name ?? '',
      customer_phone: b.customer?.phone ?? '',
      start_date: excelDate(b.start_date),
      end_date: excelDate(b.end_date),
      items: b.items.map((i) => `${i.name} (${i.quantity}x)`).join('; '),
      sale_items: b.saleItems.map((s) => `${s.name} (${s.quantity}x)`).join('; '),
      discount_amount: b.discount_amount,
      voucher_discount_amount: b.voucher_discount_amount,
      manual_discount_amount: b.manual_discount_amount,
      total_price: b.total_price,
      // "Total Tagihan" = Total Harga + semua denda -- sumber sama dengan
      // computeRemainingBalance()/Nota, kolom baru DI SAMPING kolom lama
      // (koordinator 17 Nov 2026), bukan menggantikannya.
      total_tagihan:
        b.total_price +
        b.penalties.reduce((sum, p) => sum + p.amount, 0) +
        b.extra_charges.reduce((sum, c) => sum + c.amount, 0),
      dp_paid: b.dp_paid,
      // Pelunasan (brief 17 Nov 2026) -- sisa tagihan termasuk denda +
      // Biaya Lain (migration 087).
      remaining: Math.max(
        0,
        computeRemainingBalance(
          b.total_price,
          b.penalties.reduce((sum, p) => sum + p.amount, 0),
          b.dp_paid,
          b.extra_charges.reduce((sum, c) => sum + c.amount, 0),
        ),
      ),
      denda_telat: bookingPenaltyByType(b, 'keterlambatan'),
      denda_kerusakan: bookingPenaltyByType(b, 'kerusakan-kehilangan'),
      biaya_lain: b.extra_charges.reduce((sum, c) => sum + c.amount, 0),
      // DP hangus saat batal (Bagian B Gelombang 3, migration 088) --
      // cuma relevan untuk baris dibatalkan (else selalu 0, snapshot
      // cancel_forfeit_amount default 0 untuk transaksi yang tidak pernah
      // dibatalkan sama sekali).
      dp_hangus: b.cancel_forfeit_amount,
      status: bookingStatusLabel(b.status),
      jenis_jaminan: depositCols.jenisJaminan,
      jaminan_uang: depositCols.jaminanUang ?? '-',
      status_jaminan: depositCols.statusJaminan,
      note: b.note ?? '',
    });
    // Format tampilan sel diseragamkan dd-mm-yyyy (keputusan Andi 10 Nov
    // 2026) — sel tetap bertipe tanggal Excel sungguhan (bisa diurutkan/
    // difilter), cuma numFmt-nya yang berubah dari dd/mm/yyyy.
    row.getCell('start_date').numFmt = 'dd-mm-yyyy';
    row.getCell('end_date').numFmt = 'dd-mm-yyyy';
    for (const key of ['discount_amount', 'voucher_discount_amount', 'manual_discount_amount', 'total_price', 'total_tagihan', 'dp_paid', 'remaining', 'denda_telat', 'denda_kerusakan', 'biaya_lain', 'dp_hangus']) {
      row.getCell(key).numFmt = '#,##0';
    }
    if (depositCols.jaminanUang !== null) row.getCell('jaminan_uang').numFmt = '#,##0';
  }

  // --- Sheet "Ringkasan" — nonCancelledFiltered, sama aturan StatCard
  // (computeHistorySummary dipakai juga di HistoryScreen.tsx).
  const ringkasanSheet = workbook.addWorksheet('Ringkasan');
  ringkasanSheet.columns = [
    { key: 'label', width: 28 },
    { key: 'value', width: 24 },
  ];
  const addLabelRow = (label: string, value: string | number, numFmt?: string) => {
    const row = ringkasanSheet.addRow([label, value]);
    row.getCell(1).font = { bold: true };
    if (numFmt) row.getCell(2).numFmt = numFmt;
    return row;
  };

  addLabelRow('Periode (tanggal ambil)', `${formatDateIndo(filters.from, false)} – ${formatDateIndo(filters.to, false)}`);
  addLabelRow('Status', STATUS_LABEL_FOR_FILTER[filters.statusFilter] ?? filters.statusFilter);
  addLabelRow('Pencarian', filters.searchQuery.trim() || '(kosong)');
  if (isFilterNarrowed) {
    const noteRow = ringkasanSheet.addRow(['Angka ini hanya untuk transaksi yang cocok dengan filter, bukan seluruh usaha.']);
    noteRow.getCell(1).font = { italic: true, color: { argb: 'FFA65C2A' } };
    ringkasanSheet.mergeCells(noteRow.number, 1, noteRow.number, 2);
  }
  ringkasanSheet.addRow([]);
  addLabelRow('Jumlah Transaksi', summary.totalTransaksi);
  addLabelRow('Omset (Rp)', summary.omset, '#,##0');
  addLabelRow('Sudah Dibayar (Rp)', summary.sudahDiterima, '#,##0');
  addLabelRow('Piutang (Rp)', summary.piutang, '#,##0');
  addLabelRow('Total Denda Keterlambatan (Rp)', summary.totalDendaTelat, '#,##0');
  addLabelRow('Total Denda Kerusakan/Hilang (Rp)', summary.totalDendaKerusakan, '#,##0');
  addLabelRow('Penjualan Barang Jual (Rp)', summary.pendapatanBarangJual, '#,##0');
  if (summary.totalBiayaLain > 0) {
    addLabelRow('Biaya Lain (Rp)', summary.totalBiayaLain, '#,##0');
  }
  // Jaminan uang (brief 22 Des 2026) -- dihitung atas SELURUH booking
  // yang cocok filter ekspor saat ini (allFiltered, sama dataset dengan
  // sheet "Transaksi" di atas), BUKAN cuma nonCancelledFiltered (rumus
  // sumHeldMoneyDeposits() sendiri sudah mensyaratkan status
  // aktif/telat, jadi dibatalkan/selesai/dipesan otomatis tidak ikut
  // terhitung apa pun datasetnya). TIDAK PERNAH ikut Omset/Sudah
  // Dibayar/Piutang di atas -- murni baris informasi terpisah.
  const heldMoneyDeposits = sumHeldMoneyDeposits(
    allFiltered.map((b) => ({ status: b.status, deposits: depositsByBooking.get(b.id) ?? [] })),
    (b) => b.status === 'aktif' || b.status === 'telat',
  );
  addLabelRow('Uang jaminan masih ditahan (bukan pemasukan) (Rp)', heldMoneyDeposits, '#,##0');

  // --- Sheet "Per Alat" — nonCancelledFiltered juga, dikelompokkan per
  // item_id (pola sama seperti "Peralatan Terlaris" di HistoryScreen.tsx).
  const perAlatSheet = workbook.addWorksheet('Per Alat');
  perAlatSheet.columns = [
    { header: 'Nama Alat', key: 'name', width: 28 },
    { header: 'Jumlah Transaksi', key: 'jumlahTransaksi', width: 16 },
    { header: 'Total Unit Disewa', key: 'totalUnit', width: 16 },
    { header: 'Total Unit-Hari', key: 'totalUnitHari', width: 16 },
    { header: 'Pendapatan (Rp)', key: 'pendapatan', width: 18 },
    { header: 'Denda Kerusakan/Hilang (Rp)', key: 'dendaKerusakan', width: 20 },
  ];
  perAlatSheet.getRow(1).font = { bold: true };
  for (const r of buildPerAlatRows(nonCancelledFiltered)) {
    const row = perAlatSheet.addRow(r);
    row.getCell('pendapatan').numFmt = '#,##0';
    row.getCell('dendaKerusakan').numFmt = '#,##0';
  }

  // --- Sheet "Penjualan Barang" (brief 16 Nov 2026) -- cuma dibuat kalau
  // ADA penjualan di periode ini, konsisten dengan sheet-sheet lain yang
  // tetap selalu dibuat tapi kosong kalau tidak relevan, kecuali barang
  // jual memang fitur opsional (rental tanpa barang jual sama sekali
  // tidak perlu sheet kosong di export-nya).
  const saleRows = buildSaleItemRows(nonCancelledFiltered);
  if (saleRows.length > 0) {
    const penjualanSheet = workbook.addWorksheet('Penjualan Barang');
    penjualanSheet.columns = [
      { header: 'Nama Barang', key: 'name', width: 28 },
      { header: 'Jumlah Terjual', key: 'jumlahTerjual', width: 16 },
      { header: 'Pendapatan (Rp)', key: 'pendapatan', width: 18 },
    ];
    penjualanSheet.getRow(1).font = { bold: true };
    for (const r of saleRows) {
      const row = penjualanSheet.addRow(r);
      row.getCell('pendapatan').numFmt = '#,##0';
    }
  }

  // --- Sheet "Pembayaran" (brief 17 Nov 2026, migration 067) -- riwayat
  // booking_payments APA ADANYA dari allFiltered (termasuk dibatalkan --
  // riwayat pembayaran tetap lengkap persis seperti sheet "Transaksi" di
  // atas), cuma dibuat kalau ada minimal satu baris pembayaran (rental
  // yang belum sempat mencatat apa pun: sheet kosong tidak perlu ada).
  const paymentRows = allFiltered.flatMap((b) =>
    b.payments.map((p) => ({
      booking_number: b.booking_number ?? '',
      customer_name: b.customer?.name ?? '',
      paid_at: excelDate(toDateStrInTz(p.paid_at, timezone)),
      kind: p.kind,
      amount: p.amount,
    })),
  );
  if (paymentRows.length > 0) {
    const pembayaranSheet = workbook.addWorksheet('Pembayaran');
    pembayaranSheet.columns = [
      { header: 'No. Booking', key: 'booking_number', width: 16 },
      { header: 'Penyewa', key: 'customer_name', width: 22 },
      { header: 'Tanggal Bayar', key: 'paid_at', width: 14 },
      { header: 'Jenis', key: 'kind', width: 14 },
      { header: 'Nominal (Rp)', key: 'amount', width: 16 },
    ];
    pembayaranSheet.getRow(1).font = { bold: true };
    for (const r of paymentRows) {
      const row = pembayaranSheet.addRow(r);
      row.getCell('paid_at').numFmt = 'dd-mm-yyyy';
      row.getCell('amount').numFmt = '#,##0';
    }
  }

  // --- Sheet "Penjualan" (Jual Cepat, brief 1 Des 2026) -- penjualan
  // TANPA sewa alat, TERPISAH dari sheet "Transaksi" (kolom beda jauh:
  // tanpa tanggal ambil/kembali) -- cuma dibuat kalau ada data (pola
  // sama "Penjualan Barang"/"Pembayaran" di atas). Menampilkan SEMUA
  // status (termasuk dibatalkan) -- riwayat lengkap, pola sama
  // "Transaksi".
  if (allFilteredSales.length > 0) {
    const penjualanJualCepatSheet = workbook.addWorksheet('Penjualan');
    penjualanJualCepatSheet.columns = [
      { header: 'No. Penjualan', key: 'sale_number', width: 20 },
      { header: 'Pembeli', key: 'customer_name', width: 22 },
      { header: 'Tanggal', key: 'created_at', width: 14 },
      { header: 'Barang/Jasa', key: 'lines', width: 32 },
      { header: 'Cara Bayar', key: 'payment_method', width: 14 },
      { header: 'Potongan (Rp)', key: 'manual_discount_amount', width: 14 },
      { header: 'Total (Rp)', key: 'total_price', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
    ];
    penjualanJualCepatSheet.getRow(1).font = { bold: true };
    // exceljs menulis sheet berurutan orderNo -- 0 menaruhnya sebelum
    // semua sheet lain (yang mulai dari 1).
    if (filters.salesFirst) (penjualanJualCepatSheet as unknown as { orderNo: number }).orderNo = 0;
    for (const s of allFilteredSales) {
      const row = penjualanJualCepatSheet.addRow({
        sale_number: s.sale_number,
        customer_name: s.customer_name || 'Pembeli umum',
        created_at: excelDate(toDateStrInTz(s.created_at, timezone)),
        lines: s.lines.map((l) => `${l.name} (${l.quantity}x)`).join('; '),
        payment_method: s.payment_method ? (PAYMENT_METHOD_LABEL[s.payment_method] ?? s.payment_method) : s.serviceOrder && s.serviceOrder.work_status !== 'diambil' ? 'Bayar saat ambil' : '-',
        manual_discount_amount: s.manual_discount_amount,
        total_price: s.total_price,
        status: s.status === 'dibatalkan' ? 'Dibatalkan' : 'Selesai',
      });
      row.getCell('created_at').numFmt = 'dd-mm-yyyy';
      row.getCell('manual_discount_amount').numFmt = '#,##0';
      row.getCell('total_price').numFmt = '#,##0';
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `riwayat-transaksi_${filters.from}_${filters.to}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
