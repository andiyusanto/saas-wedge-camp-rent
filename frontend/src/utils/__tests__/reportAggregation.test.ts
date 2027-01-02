// Unit test Laporan (Riwayat Transaksi -> tab "Laporan", brief 16 Nov
// 2026). buildMonthlyReport/buildPerAlatReport/clipOccupiedDaysToPeriod
// diuji murni (tanpa Supabase/React) -- fixture HistoryBooking minimal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyReport,
  buildCashReceivedByMonth,
  buildCancelForfeitByMonth,
  buildDailyReport,
  buildCashReceivedByDay,
  buildCancelForfeitByDay,
  buildPaymentMethodByDay,
  buildPerAlatReport,
  buildBarangJualReport,
  buildBarangJualTotals,
  clipOccupiedDaysToPeriod,
  formatKeterpakaianPersen,
  computeTotalKeringanan,
  buildKeringananByCustomerType,
  buildKeringananByStaff,
  buildWaivedFeeByStaff,
} from '../reportAggregation.js';
import type { HistoryBooking, HistoryBookingItem, HistorySaleItem, HistorySale } from '../../hooks/useHistory.js';
import { toDateStrInTz } from '../formatters.js';

function item(overrides: Partial<HistoryBookingItem>): HistoryBookingItem {
  return {
    item_id: 'item-a',
    name: 'Tenda Dome',
    category: null,
    variant: null,
    size: null,
    color: null,
    quantity: 1,
    subtotal: null,
    price_at_booking: 10_000,
    bundle_id: null,
    bundle_instance_id: null,
    bundle_name: null,
    total_units: 5,
    ...overrides,
  };
}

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
    items: [item({})],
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

function saleItem(overrides: Partial<HistorySaleItem>): HistorySaleItem {
  return { sale_item_id: 'baterai', name: 'Baterai AA', quantity: 1, price_at_booking: 10_000, subtotal: 10_000, ...overrides };
}

// Jual Cepat (brief 1 Des 2026) -- fixture HistorySale minimal.
function sale(overrides: Partial<HistorySale>): HistorySale {
  return {
    id: 's1',
    sale_number: 'JL-20260305-01',
    customer_name: null,
    payment_method: 'tunai',
    total_price: 30_000,
    status: 'selesai',
    cancel_reason: null,
    created_at: '2026-03-05',
    lines: [{ sale_item_id: 'baterai', name: 'Baterai AA', quantity: 3, price_at_sale: 10_000, subtotal: 30_000, is_service: false }],
    ...overrides,
  };
}

test('buildMonthlyReport: status batal TIDAK dihitung (caller harus filter sebelum memanggil)', () => {
  const bookings = [
    booking({ id: 'b1', start_date: '2026-03-05', total_price: 100_000, dp_paid: 100_000 }),
    booking({ id: 'b2', start_date: '2026-03-10', total_price: 999_999, status: 'dibatalkan' }),
  ];
  // Pola sama computeHistorySummary -- fungsi TIDAK menyaring status,
  // caller yang filter. Di sini sengaja TIDAK difilter dulu untuk
  // membuktikan: kalau caller lupa filter, booking batal IKUT
  // terhitung (bukti fungsi murni ikut apa adanya) -- jadi caller WAJIB
  // filter, seperti yang akan dilakukan LaporanScreen.tsx.
  const withoutFilter = buildMonthlyReport(bookings, new Map());
  assert.equal(withoutFilter[2].pendapatanSewa, 100_000 + 999_999); // bulan 3 (index 2) -- bukti TANPA filter ikut salah

  const filtered = buildMonthlyReport(bookings.filter((b) => b.status !== 'dibatalkan'), new Map());
  assert.equal(filtered[2].pendapatanSewa, 100_000); // dengan filter -- benar
  assert.equal(filtered[2].jumlahTransaksi, 1);
});

test('buildMonthlyReport: denda telat dan kerusakan/hilang dipisah, totalPemasukan = sewa + keduanya', () => {
  const bookings = [
    booking({
      start_date: '2026-05-01',
      total_price: 50_000,
      penalties: [
        { type: 'keterlambatan', amount: 20_000, item_id: null },
        { type: 'kerusakan', amount: 15_000, item_id: 'item-a' },
        { type: 'kehilangan', amount: 5_000, item_id: 'item-a' },
      ],
    }),
  ];
  const [row] = [buildMonthlyReport(bookings, new Map())[4]];
  assert.equal(row.dendaTelat, 20_000);
  assert.equal(row.dendaKerusakan, 20_000); // kerusakan + kehilangan
  assert.equal(row.totalPemasukan, 50_000 + 20_000 + 20_000);
});

test('buildMonthlyReport: Januari tidak ada pembanding (null), bulan lain dihitung vs bulan sebelumnya', () => {
  const bookings = [
    booking({ id: 'jan', start_date: '2026-01-05', total_price: 100_000 }),
    booking({ id: 'feb', start_date: '2026-02-05', total_price: 150_000 }),
  ];
  const rows = buildMonthlyReport(bookings, new Map());
  assert.equal(rows[0].perubahanPersenVsBulanLalu, null); // Januari
  assert.equal(rows[1].perubahanPersenVsBulanLalu, 50); // (150000-100000)/100000*100
});

test('buildMonthlyReport: rataRata null kalau jumlahTransaksi 0, bukan NaN/Infinity', () => {
  const rows = buildMonthlyReport([], new Map());
  for (const row of rows) {
    assert.equal(row.jumlahTransaksi, 0);
    assert.equal(row.rataRata, null);
  }
});

test('clipOccupiedDaysToPeriod: booking SEPENUHNYA di dalam periode -> hari penuh', () => {
  assert.equal(clipOccupiedDaysToPeriod('2026-03-10', '2026-03-12', '2026-03-01', '2026-03-31'), 3);
});

test('clipOccupiedDaysToPeriod: booking melintasi AWAL periode -- cuma hari di dalam periode dihitung', () => {
  // Booking 28 Feb - 3 Mar, periode Maret (1-31) -- cuma 1,2,3 Mar = 3 hari.
  assert.equal(clipOccupiedDaysToPeriod('2026-02-28', '2026-03-03', '2026-03-01', '2026-03-31'), 3);
});

test('clipOccupiedDaysToPeriod: booking melintasi AKHIR periode -- cuma hari di dalam periode dihitung', () => {
  // Booking 30 Mar - 2 Apr, periode Maret -- cuma 30,31 Mar = 2 hari.
  assert.equal(clipOccupiedDaysToPeriod('2026-03-30', '2026-04-02', '2026-03-01', '2026-03-31'), 2);
});

test('clipOccupiedDaysToPeriod: booking SELURUHNYA di luar periode -> 0', () => {
  assert.equal(clipOccupiedDaysToPeriod('2026-01-01', '2026-01-05', '2026-03-01', '2026-03-31'), 0);
});

test('buildPerAlatReport: keterpakaian dipotong ke periode -- tidak pernah >100%, booking melintasi batas dihitung benar', () => {
  // Alat total_units=2. Booking melintasi SELURUH Februari (28 hari di
  // 2026, bukan kabisat) dari 1 Jan s/d 28 Feb, quantity 2 -- kalau TIDAK
  // dipotong ke periode Februari saja, unit-hari mentahnya (59 hari x 2)
  // akan menghasilkan keterpakaian jauh di atas 100%. Dengan pemotongan,
  // yang dihitung cuma hari di dalam Februari (28 hari) x 2 unit = 56
  // unit-hari, dari denominator (2 unit x 28 hari periode) = 56 ->
  // keterpakaian PERSIS 100%, bukan lebih.
  const b = booking({
    id: 'melintasi',
    start_date: '2026-01-01',
    end_date: '2026-02-28',
    items: [item({ item_id: 'item-a', quantity: 2, total_units: 2 })],
  });
  const activeItems = [{ id: 'item-a', name: 'Tenda Dome', total_units: 2, category: null }];
  const result = buildPerAlatReport([b], activeItems, '2026-02-01', '2026-02-28');
  assert.equal(result.periodDaysCount, 28);
  const row = result.rows.find((r) => r.itemId === 'item-a')!;
  assert.equal(row.keterpakaianPersen, 100);
});

test('buildPerAlatReport: fallback subtotal null -> price_at_booking x quantity x hari, pola InvoiceModal', () => {
  const b = booking({
    start_date: '2026-04-01',
    end_date: '2026-04-03',
    rental_day_mode: 'per_hari_kalender', // 3 hari inklusif
    items: [item({ item_id: 'item-a', quantity: 2, price_at_booking: 10_000, subtotal: null })],
  });
  const activeItems = [{ id: 'item-a', name: 'Tenda Dome', total_units: 5, category: null }];
  const result = buildPerAlatReport([b], activeItems, '2026-04-01', '2026-04-30');
  const row = result.rows.find((r) => r.itemId === 'item-a')!;
  assert.equal(row.pendapatan, 10_000 * 2 * 3); // 60000
});

test('buildPerAlatReport: baris komponen paket memakai subtotal teralokasi (bukan harga katalog)', () => {
  const b = booking({
    start_date: '2026-06-01',
    end_date: '2026-06-02',
    items: [
      item({ item_id: 'tenda', quantity: 1, subtotal: 27_000, bundle_id: 'bundle-1', bundle_instance_id: 'inst-1', bundle_name: 'Tektok' }),
      item({ item_id: 'carrier', quantity: 1, subtotal: 31_500, price_at_booking: 35_000, bundle_id: 'bundle-1', bundle_instance_id: 'inst-1', bundle_name: 'Tektok' }),
    ],
  });
  const activeItems = [
    { id: 'tenda', name: 'Tenda Dome', total_units: 5, category: null },
    { id: 'carrier', name: 'Carrier', total_units: 5, category: null },
  ];
  const result = buildPerAlatReport([b], activeItems, '2026-06-01', '2026-06-30');
  const tendaRow = result.rows.find((r) => r.itemId === 'tenda')!;
  const carrierRow = result.rows.find((r) => r.itemId === 'carrier')!;
  assert.equal(tendaRow.pendapatan, 27_000); // porsi paket, BUKAN harga katalog
  assert.equal(carrierRow.pendapatan, 31_500); // porsi paket, BUKAN 35000 katalog

  assert.equal(result.bundleSummary.length, 1);
  assert.equal(result.bundleSummary[0].bundleName, 'Tektok');
  assert.equal(result.bundleSummary[0].jumlahKaliDipilih, 1);
  assert.equal(result.bundleSummary[0].pendapatan, 27_000 + 31_500);
});

test('buildPerAlatReport: alat aktif yang tidak pernah disewa di periode ikut dilaporkan', () => {
  const b = booking({ items: [item({ item_id: 'item-a' })] });
  const activeItems = [
    { id: 'item-a', name: 'Disewa', total_units: 5, category: null },
    { id: 'item-b', name: 'Tidak Pernah Disewa', total_units: 3, category: null },
  ];
  const result = buildPerAlatReport([b], activeItems, '2026-01-01', '2026-01-31');
  assert.equal(result.itemsNeverRented.length, 1);
  assert.equal(result.itemsNeverRented[0].id, 'item-b');
});

// Format Keterpakaian di Laporan per Alat (brief 17 Nov 2026) -- pembulatan
// ke bilangan bulat sebelumnya membuat alat yang disewa beberapa kali di
// periode Tahun tampil "0%" walau sebenarnya tidak nol.
test('formatKeterpakaianPersen: batas-batas ambang', () => {
  assert.equal(formatKeterpakaianPersen(0), '0%');
  assert.equal(formatKeterpakaianPersen(0.05), '<0,1%');
  assert.equal(formatKeterpakaianPersen(0.1), '0,1%');
  assert.equal(formatKeterpakaianPersen(9.95), '10,0%'); // <10 -> satu desimal, pembulatan 9.95->10.0
  assert.equal(formatKeterpakaianPersen(10), '10%');
});

// Kolom Kategori di Laporan per Alat (brief 17 Nov 2026).

test('buildPerAlatReport: category diambil dari katalog alat aktif', () => {
  const b = booking({ items: [item({ item_id: 'item-a' })] });
  const activeItems = [{ id: 'item-a', name: 'Tenda Dome', total_units: 5, category: 'Tenda' }];
  const result = buildPerAlatReport([b], activeItems, '2026-01-01', '2026-01-31');
  assert.equal(result.rows[0].category, 'Tenda');
});

test('buildPerAlatReport: category fallback "Lainnya" kalau null di katalog', () => {
  const b = booking({ items: [item({ item_id: 'item-a' })] });
  const activeItems = [{ id: 'item-a', name: 'Tenda Dome', total_units: 5, category: null }];
  const result = buildPerAlatReport([b], activeItems, '2026-01-01', '2026-01-31');
  assert.equal(result.rows[0].category, 'Lainnya');
});

// Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender varian/
// ukuran/warna) -- pengelompokan TETAP per item_id, cuma tampilan baru.
test('buildPerAlatReport: variant/size/color diambil dari katalog alat aktif, fallback ke baris booking kalau alat tidak ada di katalog aktif', () => {
  const b = booking({
    items: [
      item({ item_id: 'item-a', variant: 'dari-booking', size: 'dari-booking', color: 'dari-booking' }),
      item({ item_id: 'item-b', name: 'Tenda Lain', variant: 'Snapshot Lama', size: null, color: null }),
    ],
  });
  const activeItems = [
    { id: 'item-a', name: 'Tenda Dome', total_units: 5, category: null, variant: 'Family Series', size: '4 Orang', color: 'Hijau Army' },
  ];
  const result = buildPerAlatReport([b], activeItems, '2026-01-01', '2026-01-31');
  const rowA = result.rows.find((r) => r.itemId === 'item-a');
  const rowB = result.rows.find((r) => r.itemId === 'item-b');
  assert.deepEqual([rowA?.variant, rowA?.size, rowA?.color], ['Family Series', '4 Orang', 'Hijau Army']);
  assert.deepEqual([rowB?.variant, rowB?.size, rowB?.color], ['Snapshot Lama', null, null]);
});

test('buildPerAlatReport: alat tanpa variant/size/color sama sekali -> field null (regresi, identik tampilan sebelum fitur ini)', () => {
  const b = booking({ items: [item({ item_id: 'item-a' })] });
  const activeItems = [{ id: 'item-a', name: 'Tenda Dome', total_units: 5, category: null }];
  const result = buildPerAlatReport([b], activeItems, '2026-01-01', '2026-01-31');
  assert.deepEqual([result.rows[0].variant, result.rows[0].size, result.rows[0].color], [null, null, null]);
});

// Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration 066).

test('buildMonthlyReport: pendapatanBarang dipisah, pendapatanSewa dibalik dari total_price (bukan dijumlah dobel)', () => {
  const b = booking({
    start_date: '2026-03-05',
    end_date: '2026-03-06',
    total_price: 30_000, // sewa 10.000 (item default) + barang jual 20.000
    saleItems: [saleItem({ subtotal: 20_000 })],
  });
  const rows = buildMonthlyReport([b], new Map());
  const march = rows.find((r) => r.month === 3)!;
  assert.equal(march.pendapatanBarang, 20_000);
  assert.equal(march.pendapatanJasa, 0); // saleItem fixture default is_service=false
  assert.equal(march.pendapatanSewa, 10_000); // 30.000 - 20.000
  assert.equal(march.totalPemasukan, 30_000); // rumus TIDAK berubah
});

test('buildMonthlyReport: tanpa barang jual, pendapatanSewa = total_price PERSIS seperti sebelum fitur ini (regresi)', () => {
  const b = booking({ start_date: '2026-04-05', end_date: '2026-04-06', total_price: 50_000, saleItems: [] });
  const rows = buildMonthlyReport([b], new Map());
  const april = rows.find((r) => r.month === 4)!;
  assert.equal(april.pendapatanSewa, 50_000);
  assert.equal(april.pendapatanBarang, 0);
  assert.equal(april.pendapatanJasa, 0);
  assert.equal(april.totalPemasukan, 50_000);
});

test('buildBarangJualReport: jumlah terjual + pendapatan digabung per sale_item_id lintas transaksi', () => {
  const b1 = booking({ id: 'b1', start_date: '2026-05-01', saleItems: [saleItem({ sale_item_id: 'baterai', quantity: 2, subtotal: 20_000 })] });
  const b2 = booking({ id: 'b2', start_date: '2026-05-10', saleItems: [saleItem({ sale_item_id: 'baterai', quantity: 1, subtotal: 10_000 })] });
  const rows = buildBarangJualReport([b1, b2], '2026-05-01', '2026-05-31');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].jumlahTransaksi, 2);
  assert.equal(rows[0].jumlahTerjual, 3);
  assert.equal(rows[0].pendapatan, 30_000);
});

test('buildBarangJualReport: booking di luar periode tidak ikut dihitung', () => {
  const inPeriod = booking({ id: 'b1', start_date: '2026-06-10', saleItems: [saleItem({ subtotal: 10_000 })] });
  const outOfPeriod = booking({ id: 'b2', start_date: '2026-07-01', saleItems: [saleItem({ subtotal: 999_000 })] });
  const rows = buildBarangJualReport([inPeriod, outOfPeriod], '2026-06-01', '2026-06-30');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pendapatan, 10_000);
});

test('buildBarangJualReport: tanpa barang jual sama sekali -> array kosong', () => {
  const b = booking({ saleItems: [] });
  const rows = buildBarangJualReport([b], '2026-01-01', '2026-01-31');
  assert.deepEqual(rows, []);
});

test('buildCashReceivedByMonth: dikelompokkan per bulan paid_at, bukan start_date booking manapun', () => {
  const byMonth = buildCashReceivedByMonth([
    { amount: 50_000, paid_at: '2026-11-20T10:00:00Z' },
    { amount: 25_000, paid_at: '2026-11-25T10:00:00Z' },
    { amount: 100_000, paid_at: '2026-12-02T10:00:00Z' },
  ]);
  assert.equal(byMonth.get(11), 75_000);
  assert.equal(byMonth.get(12), 100_000);
  assert.equal(byMonth.get(1), undefined);
});

test('buildCashReceivedByMonth: refund/koreksi (amount negatif) menetralkan di bulan yang sama', () => {
  const byMonth = buildCashReceivedByMonth([
    { amount: 50_000, paid_at: '2026-11-20T10:00:00Z' },
    { amount: -50_000, paid_at: '2026-11-21T10:00:00Z' },
  ]);
  assert.equal(byMonth.get(11), 0);
});

test('buildMonthlyReport: uangDiterima dari payments terpisah -- DP Desember untuk booking Januari tahun DEPAN tetap terhitung di Desember (lintas tahun)', () => {
  // Booking yang start_date-nya TAHUN DEPAN tidak ada di dataset `bookings`
  // tahun ini sama sekali (difilter caller di LaporanScreen.tsx) -- tapi
  // DP-nya yang dibayar BULAN INI (Desember tahun ini) tetap harus masuk
  // "Uang Diterima" Desember, karena paymentsInYear di-fetch TERPISAH
  // berdasarkan paid_at, bukan ikut filter start_date booking.
  const cashByMonth = buildCashReceivedByMonth([{ amount: 75_000, paid_at: '2026-12-15T10:00:00Z' }]);
  const rows = buildMonthlyReport([], cashByMonth);
  assert.equal(rows[11].uangDiterima, 75_000);
  assert.equal(rows[11].jumlahTransaksi, 0); // booking-nya sendiri tidak ada di tahun ini
});

// Bebaskan denda telat (brief rencana-bayar-bebaskan-denda 24 Nov 2026).
test('buildMonthlyReport: denda dibebaskan dihitung sebagai INFORMASI, tidak ikut totalPemasukan', () => {
  const bookings = [
    booking({ id: 'b1', start_date: '2026-05-05', total_price: 100_000, dp_paid: 100_000, late_fee_waived_amount: 20_000, late_fee_waived_reason: 'Pelanggan sudah mengabari' }),
    booking({ id: 'b2', start_date: '2026-05-06', total_price: 50_000, dp_paid: 50_000, late_fee_waived_amount: 15_000, late_fee_waived_reason: 'Cuaca/kendala di jalan' }),
    booking({ id: 'b3', start_date: '2026-05-07', total_price: 50_000, dp_paid: 50_000 }),
  ];
  const rows = buildMonthlyReport(bookings, new Map());
  const mei = rows[4]; // bulan 5 (index 4)
  assert.equal(mei.dendaDibebaskanJumlah, 2);
  assert.equal(mei.dendaDibebaskanNilai, 35_000);
  // totalPemasukan TIDAK berubah oleh pembebasan -- denda yang
  // dibebaskan tidak pernah tercatat sebagai penalties sama sekali.
  assert.equal(mei.totalPemasukan, 200_000);
});

test('buildMonthlyReport: tanpa pembebasan, dendaDibebaskanJumlah/Nilai nol (regresi)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-06-05', total_price: 10_000, dp_paid: 10_000 })];
  const rows = buildMonthlyReport(bookings, new Map());
  assert.equal(rows[5].dendaDibebaskanJumlah, 0);
  assert.equal(rows[5].dendaDibebaskanNilai, 0);
});

// ----------------------------------------------------------------
// Jual Cepat (brief 1 Des 2026) -- buildMonthlyReport param ke-3
// opsional (default []) + buildBarangJualReport param ke-4 opsional.
// ----------------------------------------------------------------

test('buildMonthlyReport: tanpa param sales (default []) -> jumlahPenjualan 0, totalPemasukan identik seperti sebelum fitur ini (regresi)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-07-05', total_price: 50_000, dp_paid: 50_000 })];
  const rows = buildMonthlyReport(bookings, new Map());
  assert.equal(rows[6].jumlahPenjualan, 0);
  assert.equal(rows[6].pendapatanBarang, 0);
  assert.equal(rows[6].pendapatanJasa, 0);
  assert.equal(rows[6].totalPemasukan, 50_000);
});

test('buildMonthlyReport: penjualan Jual Cepat ikut pendapatanBarang + totalPemasukan, jumlahPenjualan dihitung terpisah dari jumlahTransaksi', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-07-05', total_price: 50_000, dp_paid: 50_000 })];
  const sales = [sale({ id: 's1', created_at: '2026-07-10', total_price: 30_000 }), sale({ id: 's2', created_at: '2026-07-20', total_price: 20_000 })];
  const rows = buildMonthlyReport(bookings, new Map(), sales);
  const juli = rows[6];
  assert.equal(juli.jumlahPenjualan, 2);
  assert.equal(juli.pendapatanBarang, 50_000); // sale() fixture lines default is_service=false
  assert.equal(juli.pendapatanJasa, 0);
  assert.equal(juli.totalPemasukan, 50_000 + 50_000);
  // jumlahTransaksi/rataRata TETAP murni booking sewa (brief eksplisit:
  // "Transaksi Sewa / rata-rata per transaksi tidak berubah").
  assert.equal(juli.jumlahTransaksi, 1);
  assert.equal(juli.rataRata, 100_000);
});

test('buildMonthlyReport: penjualan dibatalkan TIDAK dihitung (caller wajib sudah menyaring, dibuktikan ikut salah kalau lupa)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-08-01', total_price: 10_000, dp_paid: 10_000 })];
  const sales = [sale({ id: 's1', created_at: '2026-08-05', total_price: 999_999, status: 'dibatalkan' })];
  const rows = buildMonthlyReport(bookings, new Map(), sales);
  // Fungsi murni tidak menyaring -- kalau caller lupa filter, baris
  // dibatalkan tetap ikut masuk (pola sama test booking batal di atas).
  assert.equal(rows[7].pendapatanBarang, 999_999);
});

test('buildMonthlyReport: penjualan Jual Cepat campuran barang+jasa -- dipisah berdasar is_service CURRENT per baris', () => {
  const sales = [
    sale({
      id: 's1',
      created_at: '2026-09-05',
      total_price: 80_000,
      lines: [
        { sale_item_id: 'baterai', name: 'Baterai AA', quantity: 2, price_at_sale: 10_000, subtotal: 20_000, is_service: false },
        { sale_item_id: 'cuci-tenda', name: 'Jasa Cuci Tenda', quantity: 1, price_at_sale: 60_000, subtotal: 60_000, is_service: true },
      ],
    }),
  ];
  const rows = buildMonthlyReport([], new Map(), sales);
  const sept = rows.find((r) => r.month === 9)!;
  assert.equal(sept.pendapatanBarang, 20_000);
  assert.equal(sept.pendapatanJasa, 60_000);
  assert.equal(sept.pendapatanBarang + sept.pendapatanJasa, 80_000); // MUST sum exactly to the old merged total
  assert.equal(sept.totalPemasukan, 80_000);
});

test('buildMonthlyReport: barang jual DI DALAM transaksi sewa (booking_sale_items) + jasa Jual Cepat -- gabungan lintas sumber tetap konsisten', () => {
  const bookings = [
    booking({
      id: 'b1',
      start_date: '2026-10-05',
      total_price: 40_000, // sewa 10.000 (default item) + barang jual 30.000
      saleItems: [saleItem({ sale_item_id: 'headlamp', name: 'Headlamp', subtotal: 30_000, is_service: false })],
    }),
  ];
  const sales = [
    sale({
      id: 's1',
      created_at: '2026-10-10',
      total_price: 60_000,
      lines: [{ sale_item_id: 'cuci-carrier', name: 'Jasa Cuci Carrier', quantity: 1, price_at_sale: 60_000, subtotal: 60_000, is_service: true }],
    }),
  ];
  const rows = buildMonthlyReport(bookings, new Map(), sales);
  const okt = rows.find((r) => r.month === 10)!;
  assert.equal(okt.pendapatanSewa, 10_000);
  assert.equal(okt.pendapatanBarang, 30_000); // dari booking_sale_items
  assert.equal(okt.pendapatanJasa, 60_000); // dari Jual Cepat is_service=true
  assert.equal(okt.totalPemasukan, 100_000);
});

test('buildCashReceivedByMonth: Uang Diterima Jual Cepat digabung lewat concat (pola brief), bukan dihitung ulang di dalam fungsi', () => {
  const payments = [{ amount: 50_000, paid_at: '2026-09-10' }];
  const salesAsPayments = [{ amount: 30_000, paid_at: '2026-09-15' }];
  const byMonth = buildCashReceivedByMonth([...payments, ...salesAsPayments]);
  assert.equal(byMonth.get(9), 80_000);
});

test('buildBarangJualReport: tanpa param sales (default []) -> identik seperti sebelum fitur ini (regresi)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-03-05', saleItems: [saleItem({})] })];
  const rows = buildBarangJualReport(bookings, '2026-03-01', '2026-03-31');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pendapatan, 10_000);
  assert.equal(rows[0].isService, false);
});

test('buildBarangJualReport: Jual Cepat digabung ke sale_item_id yang SAMA dengan barang jual transaksi sewa', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-03-05', saleItems: [saleItem({ sale_item_id: 'baterai', subtotal: 10_000, quantity: 1 })] })];
  const sales = [sale({ id: 's1', created_at: '2026-03-10' })]; // 30_000, qty 3, sale_item_id 'baterai'
  const rows = buildBarangJualReport(bookings, '2026-03-01', '2026-03-31', sales);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].jumlahTerjual, 4); // 1 (sewa) + 3 (Jual Cepat)
  assert.equal(rows[0].pendapatan, 40_000);
  assert.equal(rows[0].jumlahTransaksi, 2); // 1 booking + 1 sale
});

test('buildBarangJualReport: Jual Cepat dibatalkan tidak dihitung kalau caller sudah menyaring sebelum memanggil', () => {
  const bookings: HistoryBooking[] = [];
  const sales = [sale({ id: 's1', created_at: '2026-03-10' }), sale({ id: 's2', created_at: '2026-03-11', status: 'dibatalkan' })].filter(
    (s) => s.status !== 'dibatalkan',
  );
  const rows = buildBarangJualReport(bookings, '2026-03-01', '2026-03-31', sales);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].jumlahTerjual, 3);
});

test('buildBarangJualReport: barang Jasa (semua baris is_service) diberi label isService=true', () => {
  const bookings: HistoryBooking[] = [];
  const sales = [
    sale({
      id: 's1',
      created_at: '2026-03-10',
      lines: [{ sale_item_id: 'jasa-cuci', name: 'Jasa Cuci Tenda', quantity: 1, price_at_sale: 20_000, subtotal: 20_000, is_service: true }],
    }),
  ];
  const rows = buildBarangJualReport(bookings, '2026-03-01', '2026-03-31', sales);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].isService, true);
});

test('buildBarangJualReport: barang campuran (ada baris non-jasa untuk sale_item_id yang sama) -> isService=false', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-03-05', saleItems: [saleItem({ sale_item_id: 'x', subtotal: 5_000, quantity: 1 })] })];
  const sales = [
    sale({
      id: 's1',
      created_at: '2026-03-10',
      lines: [{ sale_item_id: 'x', name: 'Barang X', quantity: 1, price_at_sale: 5_000, subtotal: 5_000, is_service: false }],
    }),
  ];
  const rows = buildBarangJualReport(bookings, '2026-03-01', '2026-03-31', sales);
  assert.equal(rows[0].isService, false);
});

// Biaya Lain (Bagian A Gelombang 3, migration 087) -- koreksi koordinator:
// PEMASUKAN sungguhan, IKUT totalPemasukan (beda dari Diskon yang murni
// informasi).
test('buildMonthlyReport: biayaLain ikut totalPemasukan', () => {
  const bookings = [
    booking({ id: 'b1', start_date: '2026-05-05', total_price: 100_000, dp_paid: 100_000, extra_charges: [{ name: 'Ongkir antar', amount: 15_000 }] }),
  ];
  const rows = buildMonthlyReport(bookings, new Map());
  const may = rows.find((r) => r.month === 5)!;
  assert.equal(may.biayaLain, 15_000);
  assert.equal(may.totalPemasukan, 115_000);
});

test('buildMonthlyReport: tanpa biaya lain, biayaLain=0 (regresi)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-05-05', total_price: 100_000, dp_paid: 100_000 })];
  const rows = buildMonthlyReport(bookings, new Map());
  const may = rows.find((r) => r.month === 5)!;
  assert.equal(may.biayaLain, 0);
  assert.equal(may.totalPemasukan, 100_000);
});

// DP hangus saat batal (Bagian B Gelombang 3, migration 088) --
// buildCancelForfeitByMonth() mengelompokkan per bulan cancel_forfeit_at
// (BUKAN start_date booking yang dibatalkan).
test('buildCancelForfeitByMonth: dikelompokkan per bulan cancel_forfeit_at', () => {
  const map = buildCancelForfeitByMonth([
    { amount: 30_000, cancel_forfeit_at: '2026-03-15T10:00:00Z' },
    { amount: 20_000, cancel_forfeit_at: '2026-03-20T10:00:00Z' },
    { amount: 50_000, cancel_forfeit_at: '2026-07-01T10:00:00Z' },
  ]);
  assert.equal(map.get(3), 50_000);
  assert.equal(map.get(7), 50_000);
  assert.equal(map.get(1), undefined);
});

// pembatalanHangus IKUT totalPemasukan (uang sungguhan, beda dari
// Diskon) -- basis bulan cancel_forfeit_at, BUKAN bulan start_date
// booking yang dibatalkan (bisa beda bulan/tahun, sengaja dites dengan
// forfeit di bulan BERBEDA dari booking manapun di dataset).
test('buildMonthlyReport: pembatalanHangus ikut totalPemasukan, basis bulan forfeit', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-05-05', total_price: 100_000, dp_paid: 100_000 })];
  const cancelForfeitByMonth = buildCancelForfeitByMonth([{ amount: 40_000, cancel_forfeit_at: '2026-09-10T10:00:00Z' }]);
  const rows = buildMonthlyReport(bookings, new Map(), [], cancelForfeitByMonth);
  const may = rows.find((r) => r.month === 5)!;
  const sep = rows.find((r) => r.month === 9)!;
  assert.equal(may.pembatalanHangus, 0);
  assert.equal(may.totalPemasukan, 100_000);
  assert.equal(sep.pembatalanHangus, 40_000);
  assert.equal(sep.totalPemasukan, 40_000);
});

test('buildMonthlyReport: tanpa DP hangus, pembatalanHangus=0 (regresi)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-05-05', total_price: 100_000, dp_paid: 100_000 })];
  const rows = buildMonthlyReport(bookings, new Map());
  const may = rows.find((r) => r.month === 5)!;
  assert.equal(may.pembatalanHangus, 0);
  assert.equal(may.totalPemasukan, 100_000);
});

// Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026,
// research/brief-perbaikan-tanggal-utc-2026-12.md) -- buildCashReceivedByMonth/
// buildCancelForfeitByMonth/buildMonthlyReport dapat parameter timezone,
// supaya kejadian dini hari WIB (sebelum jam 7 pagi) tidak jatuh ke bulan/
// tahun SEBELUMNYA hanya karena timestamp mentahnya masih UTC hari kemarin.
test('buildCashReceivedByMonth: pembayaran 1 Des 05.00 WIB (UTC 30 Nov 22.00) masuk Desember, bukan November', () => {
  const byMonthWib = buildCashReceivedByMonth([{ amount: 50_000, paid_at: '2026-11-30T22:00:00Z' }], 'Asia/Jakarta');
  assert.equal(byMonthWib.get(12), 50_000);
  assert.equal(byMonthWib.get(11), undefined);
});

test('buildCashReceivedByMonth: tanpa timezone (default WIB), perilaku sama seperti eksplisit Asia/Jakarta', () => {
  const byMonth = buildCashReceivedByMonth([{ amount: 50_000, paid_at: '2026-11-30T22:00:00Z' }]);
  assert.equal(byMonth.get(12), 50_000);
});

test('buildCashReceivedByMonth: bulan lain (bukan dekat batas) tidak bergeser oleh konversi zona', () => {
  const byMonth = buildCashReceivedByMonth([{ amount: 50_000, paid_at: '2026-06-15T10:00:00Z' }], 'Asia/Jakarta');
  assert.equal(byMonth.get(6), 50_000);
});

test('buildCashReceivedByMonth: WITA (+8) menggeser kejadian yang di WIB masih bulan lama', () => {
  // 2026-11-30T16:30:00Z -> 2026-11-30 23:30 WIB (tetap November),
  // tapi 2026-12-01 00:30 WITA (sudah Desember).
  const byMonthWib = buildCashReceivedByMonth([{ amount: 10_000, paid_at: '2026-11-30T16:30:00Z' }], 'Asia/Jakarta');
  const byMonthWita = buildCashReceivedByMonth([{ amount: 10_000, paid_at: '2026-11-30T16:30:00Z' }], 'Asia/Makassar');
  assert.equal(byMonthWib.get(11), 10_000);
  assert.equal(byMonthWita.get(12), 10_000);
});

test('buildCancelForfeitByMonth: forfeit 1 Jan 03.00 WIB (UTC 31 Des 20.00) masuk tahun baru, bukan Desember tahun lalu', () => {
  const map = buildCancelForfeitByMonth([{ amount: 40_000, cancel_forfeit_at: '2026-12-31T20:00:00Z' }], 'Asia/Jakarta');
  assert.equal(map.get(1), 40_000);
  assert.equal(map.get(12), undefined);
});

test('buildMonthlyReport: penjualan (sales) 1 Des 05.00 WIB masuk Desember, bukan November (timezone param ke-5)', () => {
  const sales = [{ id: 's1', total_price: 60_000, created_at: '2026-11-30T22:00:00Z' } as unknown as HistorySale];
  const rows = buildMonthlyReport([], new Map(), sales, new Map(), 'Asia/Jakarta');
  const nov = rows.find((r) => r.month === 11)!;
  const des = rows.find((r) => r.month === 12)!;
  assert.equal(nov.pendapatanBarang, 0);
  assert.equal(des.pendapatanBarang, 60_000); // tanpa `lines` (fixture minimal) -> fallback seluruhnya ke goods
  assert.equal(des.totalPemasukan, 60_000);
});

test('buildMonthlyReport: tanpa param timezone, penjualan tetap dihitung default WIB (regresi)', () => {
  const sales = [{ id: 's1', total_price: 60_000, created_at: '2026-11-30T22:00:00Z' } as unknown as HistorySale];
  const rows = buildMonthlyReport([], new Map(), sales);
  const des = rows.find((r) => r.month === 12)!;
  assert.equal(des.pendapatanBarang, 60_000);
});

// Potongan Harga Manual di Jual Cepat (brief Varisha 2, migration 096) --
// murni INFORMASI, TIDAK ikut rumus totalPemasukan (total_price sudah
// net-potongan, pola sama potongan sisi sewa).
test('buildMonthlyReport: potonganPenjualan dijumlah per bulan, TIDAK ikut totalPemasukan (total_price sudah net)', () => {
  const sales = [
    { id: 's1', total_price: 15_000, created_at: '2026-12-01', manual_discount_amount: 5_000 } as unknown as HistorySale,
    { id: 's2', total_price: 20_000, created_at: '2026-12-02', manual_discount_amount: 0 } as unknown as HistorySale,
  ];
  const rows = buildMonthlyReport([], new Map(), sales, new Map(), 'Asia/Jakarta');
  const des = rows.find((r) => r.month === 12)!;
  assert.equal(des.potonganPenjualan, 5_000);
  assert.equal(des.pendapatanBarang, 35_000); // tanpa `lines` -> fallback seluruhnya ke goods
  assert.equal(des.totalPemasukan, 35_000);
});

test('buildMonthlyReport: tanpa penjualan berpotongan -> potonganPenjualan 0 (regresi)', () => {
  const sales = [{ id: 's1', total_price: 60_000, created_at: '2026-12-01' } as unknown as HistorySale];
  const rows = buildMonthlyReport([], new Map(), sales);
  const des = rows.find((r) => r.month === 12)!;
  assert.equal(des.potonganPenjualan, 0);
});

// Barang vs Jasa (brief Varisha 2, 20 Des 2026) -- pemisahan
// pendapatanBarangJual LAMA jadi pendapatanBarang + pendapatanJasa.
test('buildMonthlyReport: Jual Cepat campuran goods+services BERPOTONGAN -- dialokasikan proporsional, jumlah tetap persis total_price net', () => {
  const sales = [
    sale({
      id: 's1',
      created_at: '2026-12-10',
      total_price: 90_000, // bruto 100.000 (75.000 barang + 25.000 jasa) dipotong 10.000
      manual_discount_amount: 10_000,
      lines: [
        { sale_item_id: 'baterai', name: 'Baterai AA', quantity: 3, price_at_sale: 25_000, subtotal: 75_000, is_service: false },
        { sale_item_id: 'cuci-tenda', name: 'Jasa Cuci Tenda', quantity: 1, price_at_sale: 25_000, subtotal: 25_000, is_service: true },
      ],
    }),
  ];
  const rows = buildMonthlyReport([], new Map(), sales, new Map(), 'Asia/Jakarta');
  const des = rows.find((r) => r.month === 12)!;
  // Proporsi bruto 75:25 -> net goods = 90.000 * 0.75 = 67.500, sisanya (22.500) ke jasa.
  assert.equal(des.pendapatanBarang, 67_500);
  assert.equal(des.pendapatanJasa, 22_500);
  // Invarian WAJIB: jumlah keduanya PERSIS = total_price net (bukan bruto).
  assert.equal(des.pendapatanBarang + des.pendapatanJasa, 90_000);
  assert.equal(des.potonganPenjualan, 10_000);
  assert.equal(des.totalPemasukan, 90_000);
});

test('buildMonthlyReport: Jual Cepat 100% jasa -> pendapatanBarang 0, pendapatanJasa = total_price penuh', () => {
  const sales = [
    sale({
      id: 's1',
      created_at: '2026-12-15',
      total_price: 60_000,
      lines: [{ sale_item_id: 'cuci-tenda', name: 'Jasa Cuci Tenda', quantity: 1, price_at_sale: 60_000, subtotal: 60_000, is_service: true }],
    }),
  ];
  const rows = buildMonthlyReport([], new Map(), sales);
  const des = rows.find((r) => r.month === 12)!;
  assert.equal(des.pendapatanBarang, 0);
  assert.equal(des.pendapatanJasa, 60_000);
});

test('buildBarangJualTotals: subtotal Barang/Jasa dijumlah dari badge isService per baris', () => {
  const totals = buildBarangJualTotals([
    { saleItemId: 'baterai', name: 'Baterai AA', jumlahTransaksi: 2, jumlahTerjual: 3, pendapatan: 30_000, isService: false },
    { saleItemId: 'cuci-tenda', name: 'Jasa Cuci Tenda', jumlahTransaksi: 1, jumlahTerjual: 1, pendapatan: 60_000, isService: true },
  ]);
  assert.equal(totals.totalBarang, 30_000);
  assert.equal(totals.totalJasa, 60_000);
});

test('buildBarangJualTotals: tanpa jasa sama sekali -> totalJasa 0 (regresi)', () => {
  const totals = buildBarangJualTotals([
    { saleItemId: 'baterai', name: 'Baterai AA', jumlahTransaksi: 1, jumlahTerjual: 1, pendapatan: 10_000, isService: false },
  ]);
  assert.equal(totals.totalBarang, 10_000);
  assert.equal(totals.totalJasa, 0);
});

// ----------------------------------------------------------------
// Laporan Per Hari (brief 2 Jan 2027, keputusan research/keputusan/
// 2026-12-20-laporan-per-hari-januari.md, peminta Varisha).
// ----------------------------------------------------------------

test('buildCashReceivedByDay: dikelompokkan per TANGGAL PENUH (bukan bulan), refund/koreksi menetralkan di hari yang sama', () => {
  const byDay = buildCashReceivedByDay([
    { amount: 50_000, paid_at: '2026-11-20T10:00:00Z' },
    { amount: 25_000, paid_at: '2026-11-20T15:00:00Z' },
    { amount: -25_000, paid_at: '2026-11-20T16:00:00Z' },
    { amount: 100_000, paid_at: '2026-11-21T10:00:00Z' },
  ]);
  assert.equal(byDay.get('2026-11-20'), 50_000);
  assert.equal(byDay.get('2026-11-21'), 100_000);
  assert.equal(byDay.get('2026-11-22'), undefined);
});

test('buildCancelForfeitByDay: dikelompokkan per tanggal cancel_forfeit_at', () => {
  const byDay = buildCancelForfeitByDay([
    { amount: 12_000, cancel_forfeit_at: '2026-07-10T01:00:00Z' },
    { amount: 8_000, cancel_forfeit_at: '2026-07-10T05:00:00Z' },
  ]);
  assert.equal(byDay.get('2026-07-10'), 20_000);
});

test('buildPaymentMethodByDay: dipisah per cara bayar, null/tidak dikenal jatuh ke tidakTercatat', () => {
  const byDay = buildPaymentMethodByDay([
    { amount: 50_000, paid_at: '2026-07-01T09:00:00Z', method: 'tunai' },
    { amount: 30_000, paid_at: '2026-07-01T10:00:00Z', method: 'transfer' },
    { amount: 20_000, paid_at: '2026-07-01T11:00:00Z', method: 'qris' },
    { amount: 10_000, paid_at: '2026-07-01T12:00:00Z', method: null },
  ]);
  const d = byDay.get('2026-07-01')!;
  assert.equal(d.tunai, 50_000);
  assert.equal(d.transfer, 30_000);
  assert.equal(d.qris, 20_000);
  assert.equal(d.tidakTercatat, 10_000);
});

test('buildDailyReport: hari tanpa transaksi ATAU uang masuk disembunyikan, terbaru di atas', () => {
  const bookings = [
    booking({ id: 'b1', start_date: '2026-07-05', total_price: 50_000, dp_paid: 50_000 }),
    booking({ id: 'b2', start_date: '2026-07-20', total_price: 30_000, dp_paid: 30_000 }),
  ];
  const rows = buildDailyReport(bookings, 2026, 7, new Map());
  assert.equal(rows.length, 2);
  // Terbaru di atas -> 20 Juli sebelum 5 Juli.
  assert.equal(rows[0].date, '2026-07-20');
  assert.equal(rows[1].date, '2026-07-05');
});

test('buildDailyReport: hari dengan uang masuk (paid_at) tapi tanpa transaksi yang MULAI hari itu tetap tampil', () => {
  const cashByDay = buildCashReceivedByDay([{ amount: 75_000, paid_at: '2026-07-12T10:00:00Z' }]);
  const rows = buildDailyReport([], 2026, 7, cashByDay);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2026-07-12');
  assert.equal(rows[0].uangDiterima, 75_000);
  assert.equal(rows[0].jumlahTransaksi, 0);
});

test('buildDailyReport: pembatalanHangus tanpa transaksi/uang masuk lain tetap memunculkan baris hari itu', () => {
  const forfeitByDay = buildCancelForfeitByDay([{ amount: 15_000, cancel_forfeit_at: '2026-07-18T10:00:00Z' }]);
  const rows = buildDailyReport([], 2026, 7, new Map(), [], forfeitByDay);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2026-07-18');
  assert.equal(rows[0].pembatalanHangus, 15_000);
  assert.equal(rows[0].totalPemasukan, 15_000);
});

test('buildDailyReport: bulan/tahun lain tidak ikut tercampur (isolasi per bulan)', () => {
  const bookings = [
    booking({ id: 'juni', start_date: '2026-06-30', total_price: 999_999, dp_paid: 999_999 }),
    booking({ id: 'juli', start_date: '2026-07-01', total_price: 10_000, dp_paid: 10_000 }),
    booking({ id: 'agustus', start_date: '2026-08-01', total_price: 888_888, dp_paid: 888_888 }),
  ];
  const rows = buildDailyReport(bookings, 2026, 7, new Map());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2026-07-01');
  assert.equal(rows[0].totalPemasukan, 10_000);
});

test('buildDailyReport: rincian diterimaPerMethod per hari, hari tanpa data -> breakdown nol', () => {
  const cashByDay = buildCashReceivedByDay([{ amount: 50_000, paid_at: '2026-07-03T10:00:00Z' }]);
  const methodByDay = buildPaymentMethodByDay([{ amount: 50_000, paid_at: '2026-07-03T10:00:00Z', method: 'qris' }]);
  const rows = buildDailyReport([], 2026, 7, cashByDay, [], new Map(), undefined, methodByDay);
  assert.equal(rows[0].diterimaPerMethod.qris, 50_000);
  assert.equal(rows[0].diterimaPerMethod.tunai, 0);
});

test('buildDailyReport: tanpa diterimaPerMethodByDay (default) -> breakdown nol, tidak crash (regresi)', () => {
  const bookings = [booking({ id: 'b1', start_date: '2026-07-05', total_price: 10_000, dp_paid: 10_000 })];
  const rows = buildDailyReport(bookings, 2026, 7, new Map());
  assert.deepEqual(rows[0].diterimaPerMethod, { tunai: 0, transfer: 0, qris: 0, tidakTercatat: 0 });
});

// PARITY WAJIB (poin 3 brief): jumlah SEMUA baris hari di bulan M harus
// PERSIS sama dengan baris bulan M dari buildMonthlyReport, untuk SETIAP
// kolom -- dataset campuran (lintas bulan, DP di bulan berbeda, refund
// negatif, Jual Cepat, order jasa/is_service, forfeit, diskon/voucher/
// potongan/biaya lain/denda dibebaskan/penalti).
test('buildDailyReport PARITY buildMonthlyReport: dataset campuran, jumlah semua hari Juli == baris bulan Juli', () => {
  const bookings = [
    // 2 booking di HARI YANG SAMA (1 Juli) -- membuktikan agregasi per
    // hari menjumlahkan semua booking hari itu, bukan cuma satu.
    booking({
      id: 'b1',
      start_date: '2026-07-01',
      total_price: 100_000,
      dp_paid: 50_000,
      penalties: [{ type: 'keterlambatan', amount: 20_000, item_id: null }],
      extra_charges: [{ name: 'Ongkir', amount: 15_000 }],
      discount_amount: 5_000,
      voucher_discount_amount: 3_000,
      manual_discount_amount: 2_000,
    }),
    booking({
      id: 'b2',
      start_date: '2026-07-01',
      total_price: 80_000,
      dp_paid: 80_000,
      saleItems: [saleItem({ sale_item_id: 'headlamp', name: 'Headlamp', subtotal: 20_000, is_service: false })],
      late_fee_waived_amount: 10_000,
      late_fee_waived_reason: 'Pelanggan sudah mengabari',
    }),
    booking({
      id: 'b3',
      start_date: '2026-07-15',
      total_price: 60_000,
      dp_paid: 60_000,
      penalties: [{ type: 'kerusakan-kehilangan', amount: 25_000, item_id: null }],
    }),
    // Lintas bulan (HARUS tidak ikut ke hitungan Juli sama sekali).
    booking({ id: 'juni', start_date: '2026-06-30', total_price: 999_999, dp_paid: 999_999 }),
    booking({ id: 'agustus', start_date: '2026-08-01', total_price: 888_888, dp_paid: 888_888 }),
  ];

  const sales = [
    sale({ id: 's1', created_at: '2026-07-05T10:00:00+07:00', total_price: 30_000 }),
    sale({
      id: 's2',
      created_at: '2026-07-05T20:00:00+07:00',
      total_price: 20_000,
      manual_discount_amount: 5_000,
      lines: [{ sale_item_id: 'baterai', name: 'Baterai AA', quantity: 2, price_at_sale: 10_000, subtotal: 20_000, is_service: false }],
    }),
    sale({
      id: 's3',
      created_at: '2026-07-20T12:00:00+07:00',
      total_price: 45_000,
      lines: [{ sale_item_id: 'cuci-tenda', name: 'Jasa Cuci Tenda', quantity: 1, price_at_sale: 45_000, subtotal: 45_000, is_service: true }],
    }),
    // Lintas bulan (HARUS tidak ikut).
    sale({ id: 's-juni', created_at: '2026-06-25T10:00:00+07:00', total_price: 777_777 }),
  ];

  const forfeits = [
    { amount: 12_000, cancel_forfeit_at: '2026-07-10T09:00:00+07:00' },
    // Lintas bulan (HARUS tidak ikut).
    { amount: 8_000, cancel_forfeit_at: '2026-06-25T09:00:00+07:00' },
  ];

  const payments = [
    { amount: 50_000, paid_at: '2026-07-01T09:00:00+07:00', method: 'tunai' },
    { amount: -10_000, paid_at: '2026-07-01T14:00:00+07:00', method: 'transfer' }, // refund hari yang sama
    { amount: 80_000, paid_at: '2026-07-01T09:30:00+07:00', method: null },
    { amount: 60_000, paid_at: '2026-07-15T09:00:00+07:00', method: 'qris' },
    // Lintas bulan (HARUS tidak ikut).
    { amount: 99_999, paid_at: '2026-06-20T09:00:00+07:00', method: 'tunai' },
  ];

  const timezone = 'Asia/Jakarta';
  const nonCancelledBookings = bookings; // fixture sudah 'selesai', tidak perlu disaring di sini
  const nonCancelledSales = sales;

  // --- Laporan Bulanan (dataset PENUH, lintas bulan) ---
  const cashByMonth = buildCashReceivedByMonth(payments, timezone);
  const forfeitByMonth = buildCancelForfeitByMonth(forfeits, timezone);
  const monthlyRows = buildMonthlyReport(nonCancelledBookings, cashByMonth, nonCancelledSales, forfeitByMonth, timezone);
  const juli = monthlyRows.find((r) => r.month === 7)!;

  // --- Laporan Per Hari (caller SUDAH menyaring ke bulan Juli saja, pola sungguhan) ---
  const bookingsJuli = nonCancelledBookings.filter((b) => b.start_date.startsWith('2026-07'));
  const salesJuli = nonCancelledSales.filter((s) => toDateStrInTz(s.created_at, timezone).startsWith('2026-07'));
  const paymentsJuli = payments.filter((p) => toDateStrInTz(p.paid_at, timezone).startsWith('2026-07'));
  const forfeitsJuli = forfeits.filter((f) => toDateStrInTz(f.cancel_forfeit_at, timezone).startsWith('2026-07'));
  const cashByDay = buildCashReceivedByDay(paymentsJuli, timezone);
  const forfeitByDay = buildCancelForfeitByDay(forfeitsJuli, timezone);
  const methodByDay = buildPaymentMethodByDay(paymentsJuli, timezone);
  const dailyRows = buildDailyReport(bookingsJuli, 2026, 7, cashByDay, salesJuli, forfeitByDay, timezone, methodByDay);

  // Sanity: baris hari yang diharapkan muncul (1, 5, 10, 15, 20 Juli).
  assert.deepEqual(
    dailyRows.map((r) => r.date).sort(),
    ['2026-07-01', '2026-07-05', '2026-07-10', '2026-07-15', '2026-07-20'],
  );

  const numericColumns: (keyof typeof juli)[] = [
    'pendapatanSewa',
    'pendapatanBarang',
    'pendapatanJasa',
    'dendaTelat',
    'dendaKerusakan',
    'totalPemasukan',
    'sudahDiterima',
    'piutang',
    'uangDiterima',
    'diskon',
    'voucher',
    'potongan',
    'dendaDibebaskanJumlah',
    'dendaDibebaskanNilai',
    'biayaLain',
    'pembatalanHangus',
    'potonganPenjualan',
    'totalKeringanan',
    'jumlahPenjualan',
    'jumlahTransaksi',
  ];
  for (const col of numericColumns) {
    const sumOfDays = dailyRows.reduce((sum, r) => sum + (r[col] as number), 0);
    assert.equal(sumOfDays, juli[col] as number, `kolom ${col} tidak sama: harian=${sumOfDays}, bulanan=${juli[col]}`);
  }

  // Rincian per cara bayar (hanya ada di Per Hari) harus jumlah persis ke uangDiterima bulan itu.
  const totalPerMethod = dailyRows.reduce(
    (sum, r) => sum + r.diterimaPerMethod.tunai + r.diterimaPerMethod.transfer + r.diterimaPerMethod.qris + r.diterimaPerMethod.tidakTercatat,
    0,
  );
  assert.equal(totalPerMethod, juli.uangDiterima);
});

// ----------------------------------------------------------------
// Laporan diskon & potongan (brief 2 Jan 2027, keputusan research/
// keputusan/2026-12-21-laporan-diskon-potongan-januari.md).
// ----------------------------------------------------------------

test('computeTotalKeringanan: jumlah persis 4 kolom (diskon+voucher+potongan+potonganPenjualan)', () => {
  assert.equal(computeTotalKeringanan({ diskon: 5_000, voucher: 3_000, potongan: 2_000, potonganPenjualan: 1_000 }), 11_000);
  assert.equal(computeTotalKeringanan({ diskon: 0, voucher: 0, potongan: 0, potonganPenjualan: 0 }), 0);
});

test('buildMonthlyReport: totalKeringanan = diskon+voucher+potongan+potonganPenjualan, Denda Dibebaskan TIDAK ikut', () => {
  const bookings = [
    booking({
      start_date: '2026-09-01',
      total_price: 100_000,
      discount_amount: 5_000,
      voucher_discount_amount: 3_000,
      manual_discount_amount: 2_000,
      late_fee_waived_amount: 50_000, // TIDAK boleh ikut totalKeringanan
    }),
  ];
  const sales = [sale({ id: 's1', created_at: '2026-09-02T10:00:00+07:00', total_price: 20_000, manual_discount_amount: 1_000 })];
  const row = buildMonthlyReport(bookings, new Map(), sales)[8]; // September
  assert.equal(row.diskon, 5_000);
  assert.equal(row.voucher, 3_000);
  assert.equal(row.potongan, 2_000);
  assert.equal(row.potonganPenjualan, 1_000);
  assert.equal(row.totalKeringanan, 5_000 + 3_000 + 2_000 + 1_000);
  assert.equal(row.dendaDibebaskanNilai, 50_000); // tetap terpisah, tidak ikut totalKeringanan
});

test('buildKeringananByCustomerType: dikelompokkan per discount_type_name snapshot booking, tanpa jenis -> Umum', () => {
  const bookings = [
    booking({ id: 'b1', discount_type_name: 'Member', discount_amount: 5_000, voucher_discount_amount: 2_000 }),
    booking({ id: 'b2', discount_type_name: 'Member', discount_amount: 3_000 }),
    booking({ id: 'b3', discount_type_name: null, manual_discount_amount: 1_000 }), // tanpa jenis -> Umum
    booking({ id: 'b4', discount_type_name: 'Mitra', voucher_discount_amount: 10_000 }),
    booking({ id: 'b5', discount_type_name: 'VIP' }), // tanpa keringanan sama sekali -> tidak tampil
  ];
  const rows = buildKeringananByCustomerType(bookings);
  assert.equal(rows.length, 3); // VIP tidak tampil (total 0)
  const member = rows.find((r) => r.label === 'Member')!;
  assert.equal(member.diskon, 8_000);
  assert.equal(member.voucher, 2_000);
  assert.equal(member.total, 10_000);
  const umum = rows.find((r) => r.label === 'Umum')!;
  assert.equal(umum.potongan, 1_000);
  const mitra = rows.find((r) => r.label === 'Mitra')!;
  assert.equal(mitra.voucher, 10_000);
  // Terurut total terbesar dulu.
  assert.deepEqual(rows.map((r) => r.label), ['Member', 'Mitra', 'Umum']);
});

test('buildKeringananByCustomerType: potongan Jual Cepat (sales) masuk bucket TERPISAH dari Umum (sales tidak punya snapshot jenis pelanggan)', () => {
  const sales = [sale({ id: 's1', manual_discount_amount: 4_000 })];
  const rows = buildKeringananByCustomerType([], sales);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, 'Penjualan (tanpa jenis pelanggan)');
  assert.notEqual(rows[0].label, 'Umum');
  assert.equal(rows[0].potonganPenjualan, 4_000);
});

test('buildKeringananByStaff: dikelompokkan per manual_discount_by_name (booking+sale digabung), kosong -> Tidak tercatat', () => {
  const bookings = [
    booking({ id: 'b1', manual_discount_amount: 5_000, manual_discount_by_name: 'Siti' }),
    booking({ id: 'b2', manual_discount_amount: 2_000, manual_discount_by_name: 'Siti' }),
    booking({ id: 'b3', manual_discount_amount: 1_000, manual_discount_by_name: null }),
    booking({ id: 'b4', manual_discount_amount: 0, manual_discount_by_name: 'Budi' }), // 0 -> tidak tampil
  ];
  const sales = [sale({ id: 's1', manual_discount_amount: 3_000, manual_discount_by_name: 'Siti' })];
  const rows = buildKeringananByStaff(bookings, sales);
  assert.equal(rows.length, 2); // Budi tidak tampil (total 0)
  const siti = rows.find((r) => r.staffName === 'Siti')!;
  assert.equal(siti.potongan, 7_000);
  assert.equal(siti.potonganPenjualan, 3_000);
  assert.equal(siti.total, 10_000);
  const tidakTercatat = rows.find((r) => r.staffName === 'Tidak tercatat')!;
  assert.equal(tidakTercatat.potongan, 1_000);
});

test('buildWaivedFeeByStaff: dikelompokkan per late_fee_waived_by_name, jumlah dihitung per booking (bukan Rp)', () => {
  const bookings = [
    booking({ id: 'b1', late_fee_waived_amount: 10_000, late_fee_waived_by_name: 'Andi' }),
    booking({ id: 'b2', late_fee_waived_amount: 5_000, late_fee_waived_by_name: 'Andi' }),
    booking({ id: 'b3', late_fee_waived_amount: 8_000, late_fee_waived_by_name: null }),
    booking({ id: 'b4', late_fee_waived_amount: null }), // tidak pernah dibebaskan -> tidak tampil
    booking({ id: 'b5', late_fee_waived_amount: 0, late_fee_waived_by_name: 'Budi' }), // 0 -> tidak tampil
  ];
  const rows = buildWaivedFeeByStaff(bookings);
  assert.equal(rows.length, 2);
  const andi = rows.find((r) => r.staffName === 'Andi')!;
  assert.equal(andi.jumlah, 2);
  assert.equal(andi.nilai, 15_000);
  const tidakTercatat = rows.find((r) => r.staffName === 'Tidak tercatat')!;
  assert.equal(tidakTercatat.jumlah, 1);
  assert.equal(tidakTercatat.nilai, 8_000);
});
