import type { HistoryBooking, HistorySale } from '../hooks/useHistory';
import { rentalDays, computeRemainingBalance, toDateStrInTz } from './formatters';
import { itemSubtotal, bookingPenaltyByType } from './historyExport';
import { splitSaleAmountByService } from './saleServiceSplit';

// Laporan (Riwayat Transaksi -> tab "Laporan", brief 16 Nov 2026,
// research/brief-laporan-pemasukan-per-alat-2026-11.md). Fungsi murni
// (tidak menyentuh Supabase/React) supaya bisa diuji lewat `npm test`
// tanpa browser -- lihat __tests__/reportAggregation.test.ts.
//
// Dipanggil HANYA dengan booking yang SUDAH dikecualikan status
// 'dibatalkan' oleh caller (pola sama `computeHistorySummary`,
// historyExport.ts) -- fungsi di sini tidak menyaring status apa pun.

// ----------------------------------------------------------------
// Bagian A: Pemasukan per bulan
// ----------------------------------------------------------------

export type MonthlyReportRow = {
  month: number; // 1-12
  pendapatanSewa: number;
  // Barang vs Jasa (brief Varisha 2, 20 Des 2026) -- pendapatanBarangJual
  // LAMA dipecah jadi dua ("Penjualan Barang" + "Pendapatan Jasa"),
  // sumbernya SAMA (booking_sale_items + Jual Cepat/Order Jasa
  // sale_lines), dibedakan is_service CURRENT per sale_item_id (join
  // `sale_items(is_service)`, bukan snapshot -- lihat useHistory.ts
  // SELECT_FIELDS/mapBooking, pola PERSIS join yang sudah dipakai
  // sale_lines Jual Cepat/HistorySale.lines). pendapatanBarang +
  // pendapatanJasa SELALU = pendapatanBarangJual lama persis (diuji),
  // dipisah dari pendapatanSewa (yang DIBALIK dari b.total_price
  // dikurangi keduanya, bukan dijumlah dobel -- lihat buildMonthlyReport
  // di bawah). totalPemasukan TIDAK berubah rumusnya sama sekali
  // (regresi aman, dihitung dari pendapatanBarang+pendapatanJasa yang
  // kalau dijumlah = nilai lama persis).
  pendapatanBarang: number;
  pendapatanJasa: number;
  dendaTelat: number;
  dendaKerusakan: number;
  totalPemasukan: number;
  sudahDiterima: number;
  piutang: number;
  // Pelunasan (brief 17 Nov 2026) -- NILAI KAS, dikelompokkan per bulan
  // `paid_at` (kapan uang BENAR-BENAR masuk), BUKAN bulan start_date
  // seperti baris lain di tabel ini (nilai transaksi). Dua basis ini
  // SENGAJA beda dan tidak harus sama jumlahnya per bulan -- lihat
  // disclaimer baru di LaporanScreen.tsx.
  uangDiterima: number;
  // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- murni INFORMASI
  // (Σ bookings.discount_amount), TIDAK ikut rumus totalPemasukan apa
  // pun (total_price yang sudah dipakai di atas SUDAH net-diskon kalau
  // vendor menerapkannya saat Simpan, jadi menjumlahkannya lagi di sini
  // akan dobel hitung). Kolom ini cuma muncul di LaporanScreen.tsx kalau
  // ada transaksi berdiskon di bulan itu (diskon=0 -> kolom disembunyikan,
  // regresi aman untuk rental tanpa fitur ini).
  diskon: number;
  // Voucher Pelanggan Setia (migration 090) -- murni INFORMASI, sama
  // pola seperti diskon (Σ bookings.voucher_discount_amount, TIDAK ikut
  // rumus totalPemasukan -- total_price sudah net-voucher). Kolom cuma
  // muncul di LaporanScreen.tsx kalau ada transaksi berisi voucher.
  voucher: number;
  // Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) -- murni
  // INFORMASI, pola PERSIS diskon/voucher di atas (Σ bookings.
  // manual_discount_amount, TIDAK ikut rumus totalPemasukan -- total_price
  // sudah net-potongan). Kolom cuma muncul di LaporanScreen.tsx kalau ada
  // transaksi berpotongan di periode itu.
  potongan: number;
  // Bebaskan denda telat (brief rencana-bayar-bebaskan-denda 24 Nov
  // 2026, migration 077) -- MURNI INFORMASI (berapa kali + berapa
  // nilai saran denda yang dibebaskan), TIDAK ikut rumus totalPemasukan
  // apa pun (denda yang dibebaskan memang tidak pernah tercatat sebagai
  // penalties, jadi tidak pernah ikut dendaTelat di atas -- tidak ada
  // risiko dobel hitung). Kolom cuma muncul di LaporanScreen.tsx kalau
  // ada minimal satu transaksi berisi pembebasan (pola sama diskon).
  dendaDibebaskanJumlah: number;
  dendaDibebaskanNilai: number;
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- BEDA dari Diskon:
  // ini adalah PEMASUKAN sungguhan (ongkir dkk dikenakan ke pelanggan),
  // bukan cuma informasi -- IKUT dijumlah ke totalPemasukan di bawah
  // (koreksi koordinator). Kolom cuma muncul di LaporanScreen.tsx kalau
  // ada transaksi berbiaya-lain di periode (pola sama Diskon).
  biayaLain: number;
  // Jual Cepat (brief 1 Des 2026) -- jumlah penjualan TANPA sewa alat
  // (tabel `sales`, migration 081) di bulan ini, basis sales.created_at
  // (BUKAN bookings.start_date seperti kolom lain di baris ini). Kolom
  // cuma muncul di LaporanScreen.tsx kalau ada minimal satu penjualan di
  // tahun ini (pola sama Barang Jual/Diskon) -- rental tanpa Jual Cepat
  // sama sekali: selalu 0, tidak mengubah tampilan.
  jumlahPenjualan: number;
  // DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- uang
  // sungguhan yang TETAP milik vendor (IKUT totalPemasukan, beda dari
  // Diskon) -- basis bulan `cancel_forfeit_at` (kapan keputusan hangus
  // diambil), BUKAN start_date booking yang dibatalkan. Booking yang
  // dibatalkan TETAP Rp0 di pendapatanSewa (tidak dihitung sebagai nilai
  // transaksi) -- kolom ini murni tambahan terpisah. Kolom cuma muncul
  // di LaporanScreen.tsx kalau ada forfeit di tahun itu (pola Biaya Lain).
  pembatalanHangus: number;
  // Potongan Harga Manual di Jual Cepat (brief Varisha 2, migration 096)
  // -- murni INFORMASI, pola PERSIS potongan (sewa) di atas (Σ
  // sales.manual_discount_amount, TIDAK ikut rumus totalPemasukan --
  // sales.total_price yang sudah dipakai di pendapatanBarang/pendapatanJasa
  // SUDAH net-potongan). Kolom cuma muncul di LaporanScreen.tsx kalau ada
  // penjualan berpotongan di periode itu.
  potonganPenjualan: number;
  // "Transaksi Sewa" / rata-rata per transaksi TIDAK berubah (tetap
  // jumlahTransaksi booking saja) -- jumlahPenjualan dihitung TERPISAH,
  // bukan ditambahkan ke jumlahTransaksi.
  jumlahTransaksi: number;
  rataRata: number | null; // null kalau jumlahTransaksi 0
  // null = tidak ada pembanding (Januari -- bulan sebelumnya di luar
  // tahun yang dipilih, brief minta "pilih tahun" per-tahun, bukan
  // lintas tahun; lihat catatan UI LaporanScreen.tsx).
  perubahanPersenVsBulanLalu: number | null;
};

// "Uang Diterima" per bulan `paid_at` (brief Pelunasan 17 Nov 2026, revisi
// koordinator 17 Nov 2026) -- `payments` HARUS datang dari fetch
// TERPISAH (`fetchPaymentsInYear()`, useHistory.ts), difilter `paid_at`
// dalam TAHUN yang dipilih secara LANGSUNG -- BUKAN diturunkan dari
// `HistoryBooking.payments` pada booking yang sudah difilter per tahun
// lewat `start_date` (pendekatan SEBELUMNYA, salah: DP yang dibayar di
// tahun N untuk booking yang start_date-nya tahun N+1 -- kasus UMUM di
// akhir tahun, bukan langka -- akan hilang karena bookingnya sendiri
// tidak masuk hitungan tahun N). Baris refund/koreksi (amount negatif)
// ikut dijumlah apa adanya, tanpa filter status booking apa pun -- sudah
// benar secara aritmatika (refund pada booking dibatalkan menetralkan
// payment aslinya di bulan yang sama).
// timezone opsional, default 'Asia/Jakarta' (regresi aman untuk pemanggil
// lama yang belum diperbarui) -- perbaikan bug tanggal dari timestamp UTC
// (brief 18 Des 2026): bulan SEKARANG dibaca dari tanggal di zona RENTAL
// (toDateStrInTz), bukan slice(5,7) mentah dari paid_at UTC (pembayaran
// jam 00.00-06.59 WIB sebelumnya salah masuk bulan sebelumnya).
export function buildCashReceivedByMonth(
  paymentsInYear: { amount: number; paid_at: string }[],
  timezone?: string | null,
): Map<number, number> {
  const byMonth = new Map<number, number>();
  for (const p of paymentsInYear) {
    const month = Number(toDateStrInTz(p.paid_at, timezone).slice(5, 7));
    byMonth.set(month, (byMonth.get(month) ?? 0) + p.amount);
  }
  return byMonth;
}

// DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- pola
// PERSIS buildCashReceivedByMonth di atas, basis cancel_forfeit_at (dari
// fetchCancelForfeitsInYear(), useHistory.ts) BUKAN start_date.
export function buildCancelForfeitByMonth(
  cancelForfeitsInYear: { amount: number; cancel_forfeit_at: string }[],
  timezone?: string | null,
): Map<number, number> {
  const byMonth = new Map<number, number>();
  for (const c of cancelForfeitsInYear) {
    const month = Number(toDateStrInTz(c.cancel_forfeit_at, timezone).slice(5, 7));
    byMonth.set(month, (byMonth.get(month) ?? 0) + c.amount);
  }
  return byMonth;
}

// bookings SUDAH difilter oleh caller ke tahun yang dipilih (start_date
// diawali `${year}-`) DAN dikecualikan 'dibatalkan' -- fungsi ini cuma
// mengelompokkan per bulan dari `start_date`, konsisten Riwayat.
// `uangDiterimaByMonth` dari `buildCashReceivedByMonth()` di atas.
// Barang vs Jasa untuk Jual Cepat (brief Varisha 2, 20 Des 2026) -- satu
// sale punya `manual_discount_amount` (migration 096) yang mengurangi
// `total_price` TOTAL penjualan, bukan per baris. Dialokasikan
// PROPORSIONAL ke goods/services berdasar porsi subtotal BRUTO
// masing-masing (bukan baris terpisah di Laporan -- pilihan paling
// sederhana&jujur: tidak ada baris "potongan" baru di tabel Bagian A,
// dan goods+services tetap persis = total_price net, sama seperti kalau
// digabung satu pendapatanBarangJual). sisanya (bukan goods*rasio)
// dihitung dari pengurangan supaya goods+services SELALU persis net,
// tidak pernah meleset karena pembulatan floating point.
// Diekstrak ke saleServiceSplit.ts (brief 21 Des 2026) supaya kartu
// ringkasan Riwayat (historyExport.ts computeSalesSummary) bisa memakai
// rasio goods/services yang SAMA PERSIS, bukan rumus kedua yang bisa
// diam-diam beda -- perilaku fungsi ini TIDAK berubah sama sekali.
function splitSaleNetByService(s: HistorySale): { netGoods: number; netServices: number } {
  const { goods, services } = splitSaleAmountByService(s, s.total_price);
  return { netGoods: goods, netServices: services };
}

export function buildMonthlyReport(
  bookingsInYearExcludingCancelled: HistoryBooking[],
  uangDiterimaByMonth: Map<number, number>,
  // Jual Cepat (brief 1 Des 2026) -- opsional, default [] supaya
  // pemanggil yang belum diperbarui (atau rental tanpa Jual Cepat sama
  // sekali) menghasilkan laporan PERSIS seperti sebelum fitur ini ada
  // (regresi). HARUS sudah dikecualikan status 'dibatalkan' oleh
  // pemanggil, basis bulan dari `created_at` (BUKAN start_date -- sales
  // tidak punya konsep itu).
  salesInYearExcludingCancelled: HistorySale[] = [],
  // DP hangus saat batal (Bagian B Gelombang 3, migration 088) --
  // opsional, default Map kosong (regresi aman untuk pemanggil lama/
  // rental tanpa forfeit sama sekali). Dari buildCancelForfeitByMonth().
  cancelForfeitByMonth: Map<number, number> = new Map(),
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) --
  // dipakai HANYA untuk s.created_at (timestamp sungguhan). b.start_date
  // SENGAJA TIDAK disentuh -- itu kolom DATE biasa (tanggal kalender yang
  // dipilih staf), bukan timestamp UTC yang perlu dikonversi zona.
  timezone?: string | null,
): MonthlyReportRow[] {
  const byMonth = new Map<number, HistoryBooking[]>();
  for (const b of bookingsInYearExcludingCancelled) {
    const month = Number(b.start_date.slice(5, 7));
    const list = byMonth.get(month) ?? [];
    list.push(b);
    byMonth.set(month, list);
  }

  const salesByMonth = new Map<number, HistorySale[]>();
  for (const s of salesInYearExcludingCancelled) {
    const month = Number(toDateStrInTz(s.created_at, timezone).slice(5, 7));
    const list = salesByMonth.get(month) ?? [];
    list.push(s);
    salesByMonth.set(month, list);
  }

  const rows: MonthlyReportRow[] = [];
  let prevTotalPemasukan: number | null = null;

  for (let month = 1; month <= 12; month++) {
    const bookings = byMonth.get(month) ?? [];
    let pendapatanSewa = 0;
    let pendapatanBarang = 0;
    let pendapatanJasa = 0;
    let sudahDiterima = 0;
    let piutang = 0;
    let dendaTelat = 0;
    let dendaKerusakan = 0;
    let diskon = 0;
    let voucher = 0;
    let potongan = 0;
    let dendaDibebaskanJumlah = 0;
    let dendaDibebaskanNilai = 0;
    let biayaLain = 0;

    for (const b of bookings) {
      // b.total_price adalah gabungan sewa+barang jual sejak Barang Jual
      // v1 -- pendapatanSewa DIBALIK (dikurangi porsi barang jual), BUKAN
      // dijumlah dobel, supaya totalPemasukan di bawah rumusnya TIDAK
      // berubah sama sekali (rental tanpa barang jual: saleTotal=0,
      // pendapatanSewa=b.total_price PERSIS seperti sebelum fitur ini).
      const saleTotal = b.saleItems.reduce((sum, s) => sum + s.subtotal, 0);
      const bookingGoodsTotal = b.saleItems.reduce((sum, s) => sum + (s.is_service ? 0 : s.subtotal), 0);
      const bookingServicesTotal = b.saleItems.reduce((sum, s) => sum + (s.is_service ? s.subtotal : 0), 0);
      pendapatanSewa += b.total_price - saleTotal;
      pendapatanBarang += bookingGoodsTotal;
      pendapatanJasa += bookingServicesTotal;
      sudahDiterima += b.dp_paid;
      // Pelunasan (brief 17 Nov 2026) -- piutang SEKARANG termasuk denda
      // (computeRemainingBalance), di-clamp 0 PER TRANSAKSI (keputusan
      // koordinator 17 Nov 2026).
      const bookingFinesTotal = b.penalties.reduce((sum, p) => sum + p.amount, 0);
      const bookingExtraChargesTotal = b.extra_charges.reduce((sum, c) => sum + c.amount, 0);
      piutang += Math.max(0, computeRemainingBalance(b.total_price, bookingFinesTotal, b.dp_paid, bookingExtraChargesTotal));
      dendaTelat += bookingPenaltyByType(b, 'keterlambatan');
      dendaKerusakan += bookingPenaltyByType(b, 'kerusakan-kehilangan');
      diskon += b.discount_amount ?? 0;
      voucher += b.voucher_discount_amount ?? 0;
      potongan += b.manual_discount_amount ?? 0;
      biayaLain += bookingExtraChargesTotal;
      if (b.late_fee_waived_amount != null && b.late_fee_waived_amount > 0) {
        dendaDibebaskanJumlah += 1;
        dendaDibebaskanNilai += b.late_fee_waived_amount;
      }
    }

    // Jual Cepat (brief 1 Des 2026) -- ikut masuk pendapatanBarangJual
    // (DITAMBAHKAN ke barang jual dari transaksi sewa, bukan kolom
    // terpisah -- brief eksplisit "Penjualan Barang = barang jual dari
    // transaksi sewa + Jual Cepat") dan totalPemasukan (lewat variabel
    // yang sama). jumlahPenjualan DIHITUNG TERPISAH, tidak ikut
    // jumlahTransaksi/rataRata di bawah (yang tetap murni booking sewa).
    const sales = salesByMonth.get(month) ?? [];
    let potonganPenjualan = 0;
    for (const s of sales) {
      const { netGoods, netServices } = splitSaleNetByService(s);
      pendapatanBarang += netGoods;
      pendapatanJasa += netServices;
      potonganPenjualan += s.manual_discount_amount ?? 0;
    }
    const jumlahPenjualan = sales.length;

    // DP hangus (088) -- basis BULAN FORFEIT (cancel_forfeit_at), bukan
    // bulan `month` loop ini (yang basisnya start_date) -- dibaca
    // LANGSUNG dari map per bulan, bukan dari `bookings` di atas (yang
    // sudah dikecualikan status dibatalkan oleh caller).
    const pembatalanHangus = cancelForfeitByMonth.get(month) ?? 0;

    // Biaya Lain (087) + DP hangus (088) -- PEMASUKAN sungguhan, IKUT
    // totalPemasukan (beda dari Diskon yang murni informasi, sudah net
    // di total_price).
    const totalPemasukan = pendapatanSewa + pendapatanBarang + pendapatanJasa + dendaTelat + dendaKerusakan + biayaLain + pembatalanHangus;
    const jumlahTransaksi = bookings.length;
    const rataRata = jumlahTransaksi > 0 ? totalPemasukan / jumlahTransaksi : null;

    // Januari (month===1): tidak ada pembanding dalam tahun yang sama --
    // prevTotalPemasukan masih null dari inisialisasi di atas.
    const perubahanPersenVsBulanLalu =
      prevTotalPemasukan == null ? null : prevTotalPemasukan === 0 ? null : ((totalPemasukan - prevTotalPemasukan) / prevTotalPemasukan) * 100;

    rows.push({
      month,
      pendapatanSewa,
      pendapatanBarang,
      pendapatanJasa,
      dendaTelat,
      dendaKerusakan,
      totalPemasukan,
      sudahDiterima,
      piutang,
      uangDiterima: uangDiterimaByMonth.get(month) ?? 0,
      diskon,
      voucher,
      potongan,
      dendaDibebaskanJumlah,
      dendaDibebaskanNilai,
      biayaLain,
      pembatalanHangus,
      potonganPenjualan,
      jumlahPenjualan,
      jumlahTransaksi,
      rataRata,
      perubahanPersenVsBulanLalu,
    });

    prevTotalPemasukan = totalPemasukan;
  }

  return rows;
}

// ----------------------------------------------------------------
// Bagian B: Laporan per alat (+ ringkasan per paket)
// ----------------------------------------------------------------

// Perbandingan string tanggal ISO (YYYY-MM-DD) BOLEH leksikografis --
// urutannya sama persis dengan urutan kronologis untuk format ini,
// tidak perlu parse ke Date untuk sekadar membandingkan.
function laterDateStr(a: string, b: string): string {
  return a > b ? a : b;
}
function earlierDateStr(a: string, b: string): string {
  return a < b ? a : b;
}

function daysBetweenInclusive(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  return Math.round((endMs - startMs) / 86_400_000) + 1;
}

// Keterpakaian harus dipotong ke periode (koordinator 16 Nov 2026) --
// booking yang mulai SEBELUM periode tapi masih berlangsung, atau
// berakhir SESUDAH periode, cuma menyumbang hari yang jatuh DI DALAM
// periode -- supaya keterpakaian tidak pernah >100% dan tidak dobel
// dihitung di bulan/periode lain. "Hari terpakai" = hari KALENDER dari
// tanggal ambil s/d tanggal kembali, INKLUSIF kedua ujungnya -- pola
// SAMA dengan Kalender Ketersediaan (strip per hari kalender, bukan
// per-malam/per jam -- CLAUDE.md bagian 4 & 6, `usedUnitsOn()` juga
// memblokir hari kembali itu sendiri sebagai hari terpakai).
export function clipOccupiedDaysToPeriod(
  bookingStartDate: string,
  bookingEndDate: string,
  periodStart: string,
  periodEnd: string,
): number {
  const clippedStart = laterDateStr(bookingStartDate, periodStart);
  const clippedEnd = earlierDateStr(bookingEndDate, periodEnd);
  if (clippedStart > clippedEnd) return 0;
  return daysBetweenInclusive(clippedStart, clippedEnd);
}

export type ActiveItemRef = {
  id: string;
  name: string;
  total_units: number;
  category: string | null;
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- opsional,
  // default undefined supaya caller lama (belum diisi field ini) tetap
  // identik seperti sebelum fitur ini ada (regresi).
  variant?: string | null;
  size?: string | null;
  color?: string | null;
};

export type PerAlatReportRow = {
  itemId: string;
  name: string;
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- supaya
  // baris nama-sama (beda varian) bisa dibedakan di tabel Laporan/ekspor.
  // Pengelompokan TETAP per item_id (tidak berubah), ini murni tampilan.
  variant: string | null;
  size: string | null;
  color: string | null;
  category: string; // brief 17 Nov 2026, sama fallback dengan "Peralatan Terlaris Disewa" (HistoryScreen) -- null/kosong -> "Lainnya"
  jumlahTransaksi: number;
  totalUnitHari: number; // TIDAK dipotong -- booking yang MULAI di periode (konsisten sheet "Per Alat" Riwayat yang sudah ada)
  pendapatan: number; // Σ subtotal baris, booking yang MULAI di periode -- BISA beda dari total_price transaksi kalau vendor override manual (lihat catatan UI)
  keterpakaianPersen: number; // dari unit-hari TERPOTONG ke periode, basis total_units SAAT INI
};

export type BundleSummaryRow = {
  bundleName: string;
  jumlahKaliDipilih: number; // distinct bundle_instance_id, booking yang MULAI di periode
  pendapatan: number;
};

export type PerAlatReportResult = {
  rows: PerAlatReportRow[];
  itemsNeverRented: ActiveItemRef[];
  bundleSummary: BundleSummaryRow[];
  periodDaysCount: number;
};

// `bookingsOverlap`: SEMUA booking yang rentangnya bersinggungan dengan
// [periodStart,periodEnd] (fetchHistoryBookings mode 'overlap'), SUDAH
// dikecualikan 'dibatalkan' oleh caller -- dipakai KHUSUS basis
// keterpakaian (perlu tahu booking yang melintasi batas periode).
// `activeItems`: daftar alat AKTIF dari katalog (useItems()) -- dasar
// "alat tidak pernah disewa" dan total_units pembagi keterpakaian.
export function buildPerAlatReport(
  bookingsOverlapExcludingCancelled: HistoryBooking[],
  activeItems: ActiveItemRef[],
  periodStart: string,
  periodEnd: string,
): PerAlatReportResult {
  const periodDaysCount = daysBetweenInclusive(periodStart, periodEnd);

  // Subset "mulai di periode" -- basis jumlahTransaksi/pendapatan/
  // totalUnitHari (tidak terpotong), konsisten semantik Riwayat/sheet
  // "Per Alat" yang sudah ada (Σ total_price Laporan Bulanan ikut basis
  // yang sama).
  const startedInPeriod = bookingsOverlapExcludingCancelled.filter(
    (b) => b.start_date >= periodStart && b.start_date <= periodEnd,
  );

  type Agg = {
    name: string;
    variant: string | null;
    size: string | null;
    color: string | null;
    category: string;
    bookingIds: Set<string>;
    totalUnitHari: number;
    pendapatan: number;
    unitHariClipped: number;
  };
  const byItemId = new Map<string, Agg>();
  const totalUnitsByItemId = new Map<string, number>();
  const categoryByItemId = new Map<string, string>();
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- diambil
  // dari katalog SAAT INI (activeItems) kalau tersedia, pola sama seperti
  // categoryByItemId di atas, fallback ke nilai di baris booking kalau
  // alat sudah tidak ada di activeItems (dihapus/dinonaktifkan).
  const detailByItemId = new Map<string, { variant: string | null; size: string | null; color: string | null }>();
  for (const item of activeItems) {
    totalUnitsByItemId.set(item.id, item.total_units);
    categoryByItemId.set(item.id, item.category ?? 'Lainnya');
    detailByItemId.set(item.id, { variant: item.variant ?? null, size: item.size ?? null, color: item.color ?? null });
  }

  for (const b of startedInPeriod) {
    const days = rentalDays(b.start_date, b.end_date, b.rental_day_mode);
    for (const item of b.items) {
      if (!item.item_id) continue;
      const detail = detailByItemId.get(item.item_id) ?? { variant: item.variant, size: item.size, color: item.color };
      const agg = byItemId.get(item.item_id) ?? {
        name: item.name,
        variant: detail.variant,
        size: detail.size,
        color: detail.color,
        category: categoryByItemId.get(item.item_id) ?? item.category ?? 'Lainnya',
        bookingIds: new Set(),
        totalUnitHari: 0,
        pendapatan: 0,
        unitHariClipped: 0,
      };
      agg.bookingIds.add(b.id);
      agg.totalUnitHari += item.quantity * days;
      agg.pendapatan += itemSubtotal(item, days);
      byItemId.set(item.item_id, agg);
    }
  }

  // Keterpakaian dari SELURUH booking yang bersinggungan (bukan cuma
  // startedInPeriod) -- clip ke periode per booking.
  for (const b of bookingsOverlapExcludingCancelled) {
    const clippedDays = clipOccupiedDaysToPeriod(b.start_date, b.end_date, periodStart, periodEnd);
    if (clippedDays <= 0) continue;
    for (const item of b.items) {
      if (!item.item_id) continue;
      const detail = detailByItemId.get(item.item_id) ?? { variant: item.variant, size: item.size, color: item.color };
      const agg = byItemId.get(item.item_id) ?? {
        name: item.name,
        variant: detail.variant,
        size: detail.size,
        color: detail.color,
        category: categoryByItemId.get(item.item_id) ?? item.category ?? 'Lainnya',
        bookingIds: new Set(),
        totalUnitHari: 0,
        pendapatan: 0,
        unitHariClipped: 0,
      };
      agg.unitHariClipped += item.quantity * clippedDays;
      byItemId.set(item.item_id, agg);
    }
  }

  const rows: PerAlatReportRow[] = [...byItemId.entries()].map(([itemId, agg]) => {
    const totalUnits = totalUnitsByItemId.get(itemId) ?? 0;
    const denominator = totalUnits * periodDaysCount;
    const keterpakaianPersen = denominator > 0 ? (agg.unitHariClipped / denominator) * 100 : 0;
    return {
      itemId,
      name: agg.name,
      variant: agg.variant,
      size: agg.size,
      color: agg.color,
      category: agg.category,
      jumlahTransaksi: agg.bookingIds.size,
      totalUnitHari: agg.totalUnitHari,
      pendapatan: agg.pendapatan,
      keterpakaianPersen,
    };
  });
  rows.sort((a, b) => b.pendapatan - a.pendapatan);

  const rentedItemIds = new Set(byItemId.keys());
  const itemsNeverRented = activeItems.filter((i) => !rentedItemIds.has(i.id));

  // Ringkasan per paket -- basis startedInPeriod juga (sama alasan
  // pendapatan/jumlahTransaksi di atas: "berapa kali dipilih" adalah
  // metrik transaksi, bukan keterpakaian).
  const bundleMap = new Map<string, { bundleName: string; instanceIds: Set<string>; pendapatan: number }>();
  for (const b of startedInPeriod) {
    for (const item of b.items) {
      if (!item.bundle_instance_id || !item.bundle_name) continue;
      const key = item.bundle_name;
      const agg = bundleMap.get(key) ?? { bundleName: item.bundle_name, instanceIds: new Set(), pendapatan: 0 };
      agg.instanceIds.add(item.bundle_instance_id);
      agg.pendapatan += item.subtotal ?? 0;
      bundleMap.set(key, agg);
    }
  }
  const bundleSummary: BundleSummaryRow[] = [...bundleMap.values()]
    .map((agg) => ({ bundleName: agg.bundleName, jumlahKaliDipilih: agg.instanceIds.size, pendapatan: agg.pendapatan }))
    .sort((a, b) => b.pendapatan - a.pendapatan);

  return { rows, itemsNeverRented, bundleSummary, periodDaysCount };
}

// Format Keterpakaian di tabel Laporan per Alat (brief 17 Nov 2026) --
// pembulatan ke bilangan bulat sebelumnya membuat alat yang disewa
// beberapa kali di periode Tahun (penyebut besar) tampil "0%" walau
// sebenarnya tidak nol. Ambang TIDAK saling tumpang tindih:
// 0 -> "0%"; (0, 0.1) -> "<0,1%"; [0.1, 10) -> satu desimal, koma
// Indonesia; [10, ...] -> bilangan bulat.
export function formatKeterpakaianPersen(persen: number): string {
  if (persen <= 0) return '0%';
  if (persen < 0.1) return '<0,1%';
  if (persen < 10) {
    const rounded = Math.round(persen * 10) / 10;
    return `${rounded.toFixed(1).replace('.', ',')}%`;
  }
  return `${Math.round(persen)}%`;
}

// ----------------------------------------------------------------
// Bagian B tambahan: ringkasan Barang Jual (habis pakai), v1 (brief 16
// Nov 2026) -- LEBIH SEDERHANA dari buildPerAlatReport: tidak ada
// konsep hari/keterpakaian/okupansi untuk barang habis pakai (bukan
// disewa, dibeli putus), cuma jumlah terjual + pendapatan.
// ----------------------------------------------------------------

// isService (Jual Cepat, brief 1 Des 2026) -- true kalau SEMUA baris
// agregat untuk sale_item_id ini berasal dari barang bertanda jasa
// (is_service, hanya pernah muncul lewat Jual Cepat -- barang jual DI
// DALAM transaksi sewa tidak pernah mengirim is_service sama sekali,
// jadi baris itu tidak pernah menaikkan penghitung jasa). false (default)
// untuk barang biasa, regresi aman untuk rental tanpa Jual Cepat.
export type BarangJualReportRow = {
  saleItemId: string;
  name: string;
  jumlahTransaksi: number;
  jumlahTerjual: number;
  pendapatan: number;
  isService: boolean;
};

// Terima dataset yang SAMA dengan buildPerAlatReport (overlap set) --
// cuma disaring ke "mulai di periode" di sini juga, konsisten semantik
// jumlahTransaksi/pendapatan di atas (metrik transaksi, bukan okupansi
// yang memang tidak ada untuk barang jual). `salesInPeriodExcludingCancelled`
// (Jual Cepat, opsional, default []) -- sudah difilter TANGGAL PENJUALAN
// (created_at) dalam [periodStart, periodEnd] oleh pemanggil, status
// 'selesai' saja (dibatalkan tidak dihitung, sesuai brief).
export function buildBarangJualReport(
  bookingsOverlapExcludingCancelled: HistoryBooking[],
  periodStart: string,
  periodEnd: string,
  salesInPeriodExcludingCancelled: HistorySale[] = [],
): BarangJualReportRow[] {
  const startedInPeriod = bookingsOverlapExcludingCancelled.filter(
    (b) => b.start_date >= periodStart && b.start_date <= periodEnd,
  );

  type Agg = { name: string; bookingIds: Set<string>; jumlahTerjual: number; pendapatan: number; serviceCount: number; totalLineCount: number };
  const bySaleItemId = new Map<string, Agg>();
  for (const b of startedInPeriod) {
    for (const s of b.saleItems) {
      const agg = bySaleItemId.get(s.sale_item_id) ?? { name: s.name, bookingIds: new Set(), jumlahTerjual: 0, pendapatan: 0, serviceCount: 0, totalLineCount: 0 };
      agg.bookingIds.add(b.id);
      agg.jumlahTerjual += s.quantity;
      agg.pendapatan += s.subtotal;
      agg.totalLineCount += 1;
      bySaleItemId.set(s.sale_item_id, agg);
    }
  }

  // Jual Cepat -- digabung ke peta YANG SAMA per sale_item_id (barang
  // yang sama bisa terjual lewat transaksi sewa MAUPUN Jual Cepat,
  // keduanya harus dijumlah jadi satu baris, bukan dua baris terpisah).
  for (const s of salesInPeriodExcludingCancelled) {
    for (const l of s.lines) {
      if (!l.sale_item_id) continue;
      const agg = bySaleItemId.get(l.sale_item_id) ?? { name: l.name, bookingIds: new Set(), jumlahTerjual: 0, pendapatan: 0, serviceCount: 0, totalLineCount: 0 };
      agg.bookingIds.add(s.id);
      agg.jumlahTerjual += l.quantity;
      agg.pendapatan += l.subtotal;
      agg.totalLineCount += 1;
      if (l.is_service) agg.serviceCount += 1;
      bySaleItemId.set(l.sale_item_id, agg);
    }
  }

  return [...bySaleItemId.entries()]
    .map(([saleItemId, agg]) => ({
      saleItemId,
      name: agg.name,
      jumlahTransaksi: agg.bookingIds.size,
      jumlahTerjual: agg.jumlahTerjual,
      pendapatan: agg.pendapatan,
      isService: agg.serviceCount > 0 && agg.serviceCount === agg.totalLineCount,
    }))
    .sort((a, b) => b.pendapatan - a.pendapatan);
}

// Total Barang / Total Jasa (brief Varisha 2, 20 Des 2026) -- subtotal di
// bawah daftar Bagian B, murni Σ pendapatan per baris dibagi isService
// (badge per-baris yang SUDAH ADA) -- TIDAK melibatkan alokasi potongan
// proporsional seperti Bagian A (granularitas per sale_item_id di sini,
// bukan per sale, jadi potongan Jual Cepat tetap melebur apa adanya di
// `pendapatan` masing-masing baris seperti sebelum fitur split ini).
export function buildBarangJualTotals(rows: BarangJualReportRow[]): { totalBarang: number; totalJasa: number } {
  let totalBarang = 0;
  let totalJasa = 0;
  for (const r of rows) {
    if (r.isService) totalJasa += r.pendapatan;
    else totalBarang += r.pendapatan;
  }
  return { totalBarang, totalJasa };
}
