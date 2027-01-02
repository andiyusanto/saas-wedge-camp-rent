// Unit test Barang Jual (habis pakai), v1 (brief 16 Nov 2026) --
// generateWhatsAppReceipt() menampilkan "Barang Jual" terpisah dari
// alat sewa, dan transaksi tanpa barang jual tetap PERSIS seperti
// sebelum fitur ini ada (regresi).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWhatsAppReceipt, detectPackageDaysFromTiers, tierAfterPackageDays, computeRemainingBalance, formatReceiptPrintedDate } from '../formatters.js';
import type { ReceiptData, ReceiptItem, ItemDayRates } from '../formatters.js';

function item(overrides: Partial<ReceiptItem>): ReceiptItem {
  return { name: 'Tenda Dome', quantity: 1, price_per_day: 20_000, subtotal: 20_000, ...overrides };
}

function receipt(overrides: Partial<ReceiptData>): ReceiptData {
  return {
    bookingNumber: 'SWL-001',
    customerName: 'Budi',
    customerPhone: '081234567890',
    startDate: '2026-11-20',
    endDate: '2026-11-21',
    items: [item({})],
    saleItems: [],
    totalPrice: 20_000,
    dpPaid: 10_000,
    depositType: null,
    depositNote: null,
    depositStatus: null,
    status: 'aktif',
    fines: [],
    businessName: 'Sewalog Demo',
    businessAddress: 'Jl. Contoh No. 1',
    businessLogoUrl: null,
    rentalDayMode: 'per_hari_kalender',
    returnDeadlineTime: null,
    returnDeadlineNextDay: null,
    ...overrides,
  };
}

test('generateWhatsAppReceipt: barang jual tampil terpisah, total sewa+barang+tagihan benar', () => {
  const text = generateWhatsAppReceipt(
    receipt({
      items: [item({ subtotal: 20_000 })],
      saleItems: [
        { name: 'Baterai AA', quantity: 2, unitPrice: 10_000, subtotal: 20_000 },
        { name: 'Jas Hujan Plastik', quantity: 1, unitPrice: 15_000, subtotal: 15_000 },
      ],
      totalPrice: 55_000,
    }),
  );
  assert.match(text, /BARANG YANG DIBELI/);
  assert.match(text, /Baterai AA/);
  assert.match(text, /Jas Hujan Plastik/);
  assert.match(text, /Total Harga Sewa.*Rp\s?20\.000/);
  assert.match(text, /Total Barang Jual.*Rp\s?35\.000/);
  assert.match(text, /Total Tagihan.*Rp\s?55\.000/);
});

test('generateWhatsAppReceipt: alat dengan varian/ukuran/warna tampil "Nama (detail)", alat tanpa ketiganya identik seperti sebelum fitur ini ada', () => {
  // Lanjutan brief Kalender varian/ukuran/warna (24 Des 2026) -- struk WA
  // ikut menampilkan detail per alat supaya alat bernama sama bisa
  // dibedakan. Regresi: alat TANPA variant/size/color (field tidak diisi
  // sama sekali, sama seperti construction site lama) harus menghasilkan
  // baris PERSIS seperti sebelum fitur ini ada.
  const textWithDetail = generateWhatsAppReceipt(
    receipt({
      items: [item({ name: 'Tenda Dome', variant: 'Family Series', size: '4 orang', color: 'Hijau Army', subtotal: 20_000 })],
      totalPrice: 20_000,
    }),
  );
  assert.match(textWithDetail, /Tenda Dome \(Family Series · 4 orang · Hijau Army\) \(1x\)/);

  const textWithoutDetail = generateWhatsAppReceipt(receipt({ items: [item({})], totalPrice: 20_000 }));
  assert.match(textWithoutDetail, /• Tenda Dome \(1x\) = Rp\s?20\.000/);
  assert.doesNotMatch(textWithoutDetail, /\(Family Series/);
});

test('generateWhatsAppReceipt: tanpa barang jual, Total Tagihan tetap tampil (sama dengan Total Harga Sewa kalau tanpa denda)', () => {
  // Revisi koordinator 17 Nov 2026: "Total Tagihan" SEKARANG SELALU
  // ditampilkan (bukan cuma saat ada barang jual) karena harus
  // mencerminkan sewa+barang+denda -- baris lama yang menegaskan "TIDAK
  // ADA Total Tagihan tanpa barang jual" sudah tidak berlaku lagi.
  const text = generateWhatsAppReceipt(receipt({ saleItems: [], totalPrice: 20_000 }));
  assert.doesNotMatch(text, /BARANG YANG DIBELI/);
  assert.match(text, /Total Harga Sewa.*Rp\s?20\.000/);
  assert.match(text, /Total Tagihan.*Rp\s?20\.000/);
});

test('generateWhatsAppReceipt: Total Tagihan termasuk denda, Rincian Denda muncul SEBELUM Total Tagihan, label Total Dibayar (bukan DP Terbayar)', () => {
  // Bug ditemukan dari Nota reprint Pelunasan (17 Nov 2026): sewa 45rb +
  // denda kerusakan 30rb, dibayar 75rb (DP 20rb + pelunasan 25rb + 30rb)
  // -- Total Tagihan SEBELUMNYA cuma 45rb (tidak termasuk denda), padahal
  // Sisa Tagihan di bawahnya sudah benar menghitung 45rb+30rb-75rb=0
  // (LUNAS) -- pelanggan bisa mengira dia lebih bayar karena 75rb > 45rb.
  const text = generateWhatsAppReceipt(
    receipt({
      items: [item({ subtotal: 45_000 })],
      totalPrice: 45_000,
      dpPaid: 75_000,
      fines: [{ type: 'kerusakan', amount: 30_000, description: 'Tiang patah', item_name: 'Tenda Dome' }],
    }),
  );
  assert.doesNotMatch(text, /DP Terbayar/);
  assert.match(text, /Total Dibayar.*Rp\s?75\.000/);
  assert.match(text, /Total Tagihan.*Rp\s?75\.000/); // 45.000 + 30.000
  assert.match(text, /LUNAS/);
  assert.doesNotMatch(text, /Lebih Bayar/);
  // Rincian Denda harus muncul SEBELUM Total Tagihan, bukan sesudahnya.
  const dendaIdx = text.indexOf('RINCIAN DENDA');
  const totalTagihanIdx = text.indexOf('Total Tagihan');
  assert.ok(dendaIdx >= 0 && dendaIdx < totalTagihanIdx, 'Rincian Denda harus muncul sebelum Total Tagihan');
});

test('generateWhatsAppReceipt: sewa+barang+denda digabung benar ke Total Tagihan', () => {
  const text = generateWhatsAppReceipt(
    receipt({
      items: [item({ subtotal: 20_000 })],
      saleItems: [{ name: 'Baterai AA', quantity: 2, unitPrice: 10_000, subtotal: 20_000 }],
      totalPrice: 40_000, // 20.000 sewa + 20.000 barang jual
      dpPaid: 0,
      fines: [{ type: 'keterlambatan', amount: 15_000, description: null, item_name: null }],
    }),
  );
  assert.match(text, /Total Harga Sewa.*Rp\s?20\.000/);
  assert.match(text, /Total Barang Jual.*Rp\s?20\.000/);
  assert.match(text, /Total Tagihan.*Rp\s?55\.000/); // 20.000 + 20.000 + 15.000
  assert.match(text, /Sisa Tagihan.*Rp\s?55\.000/);
});

// Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026).
test('generateWhatsAppReceipt: "Rencana bayar" tampil kalau diisi dan belum LUNAS', () => {
  const text = generateWhatsAppReceipt(
    receipt({
      items: [item({ subtotal: 20_000 })],
      totalPrice: 20_000,
      dpPaid: 0,
      paymentPlan: 'qris',
    }),
  );
  assert.match(text, /Rencana bayar: QRIS/);
});

test('generateWhatsAppReceipt: "Rencana bayar" TIDAK tampil kalau sudah LUNAS', () => {
  const text = generateWhatsAppReceipt(
    receipt({
      items: [item({ subtotal: 20_000 })],
      totalPrice: 20_000,
      dpPaid: 20_000,
      paymentPlan: 'qris',
    }),
  );
  assert.ok(!text.includes('Rencana bayar'));
});

test('generateWhatsAppReceipt: tanpa paymentPlan, baris "Rencana bayar" tidak muncul (regresi)', () => {
  const text = generateWhatsAppReceipt(receipt({ items: [item({ subtotal: 20_000 })], totalPrice: 20_000, dpPaid: 0 }));
  assert.ok(!text.includes('Rencana bayar'));
});

// ================================================================
// detectPackageDaysFromTiers / tierAfterPackageDays (brief denda Rp0,
// 30 Nov 2026, koreksi koordinator poin 1) -- deteksi MURNI dari tarif,
// tidak pernah dari nama alat.
// ================================================================

function tiers(overrides: Partial<ItemDayRates>): ItemDayRates {
  return { price_per_day: 60_000, day2_rate: 60_000, day3_rate: 60_000, day4_rate: 60_000, day5_rate: 60_000, extra_day_rate: 60_000, ...overrides };
}

test('detectPackageDaysFromTiers: alat FLAT (semua tingkat sama, tidak 0) -> null, tidak ada peringatan', () => {
  assert.equal(detectPackageDaysFromTiers(tiers({}), null), null);
});

test('detectPackageDaysFromTiers: alat bertingkat NORMAL (turun tapi tidak pernah 0) -> null', () => {
  assert.equal(detectPackageDaysFromTiers(tiers({ day2_rate: 50_000, day3_rate: 40_000, day4_rate: 30_000, day5_rate: 20_000, extra_day_rate: 20_000 }), null), null);
});

test('detectPackageDaysFromTiers: form alat BARU (semua tingkat mewarisi price_per_day, tidak 0) -> null', () => {
  assert.equal(detectPackageDaysFromTiers(tiers({ price_per_day: 25_000, day2_rate: 25_000, day3_rate: 25_000, day4_rate: 25_000, day5_rate: 25_000, extra_day_rate: 25_000 }), null), null);
});

test('detectPackageDaysFromTiers: pola paket 3 hari (day2=day3=0, day4 terisi) -> {days:3, certain:true}', () => {
  const t = tiers({ day2_rate: 0, day3_rate: 0, day4_rate: 20_000, day5_rate: 20_000, extra_day_rate: 20_000 });
  assert.deepEqual(detectPackageDaysFromTiers(t, null), { days: 3, certain: true });
  assert.equal(tierAfterPackageDays(t, 3), 20_000); // sudah diisi -> tidak Rp0
});

test('detectPackageDaysFromTiers: SEMUA tingkat 0 TERMASUK extra_day_rate, tanpa min_rental_days -- {days:5, certain:FALSE} (N sungguhan tidak diketahui)', () => {
  // Koreksi koordinator (lanjutan) poin 3 -- kasus Jarum Kompas: tidak
  // ada sinyal apa pun yang mengkonfirmasi N=5 (extra_day_rate juga 0,
  // bukan terisi) -- bisa jadi alat ini TIDAK berpaket sama sekali,
  // cuma kebetulan semua tingkatnya 0. `certain` HARUS false supaya UI
  // tidak mengklaim "terdeteksi harga paket 5 hari" (presisi palsu).
  const t = tiers({ day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 });
  assert.deepEqual(detectPackageDaysFromTiers(t, null), { days: 5, certain: false });
  assert.equal(tierAfterPackageDays(t, 5), 0);
});

test('detectPackageDaysFromTiers: day2..day5 semua 0 TAPI extra_day_rate TERISI -> certain:true (N=5 terkonfirmasi)', () => {
  // Beda dari kasus di atas -- extra_day_rate yang sungguhan diisi
  // (bukan ikut 0) adalah SINYAL NYATA bahwa vendor memang mengatur
  // paket 5 hari dengan tarif lewat paket itu, bukan kebetulan kosong.
  const t = tiers({ day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 15_000 });
  assert.deepEqual(detectPackageDaysFromTiers(t, null), { days: 5, certain: true });
  assert.equal(tierAfterPackageDays(t, 5), 15_000);
});

test('detectPackageDaysFromTiers: min_rental_days tersimpan LEBIH DIPERCAYA daripada hitung 0 beruntun', () => {
  // day2=0 (pola paket ada), day3 KEBETULAN juga 0 (diskon lain, BUKAN
  // bagian paket) -- tanpa min_rental_days, hitung 0 beruntun akan
  // salah menyimpulkan N=3. Dengan min_rental_days=2 tersimpan, N=2
  // dipercaya, tierAfterPackageDays membaca day3 (bukan day4).
  const t = tiers({ day2_rate: 0, day3_rate: 0, day4_rate: 15_000, day5_rate: 15_000, extra_day_rate: 15_000 });
  assert.deepEqual(detectPackageDaysFromTiers(t, 2), { days: 2, certain: true });
  assert.equal(tierAfterPackageDays(t, 2), 0); // day3_rate, bukan day4
});

test('detectPackageDaysFromTiers: min_rental_days 6/7 (paket >5 hari) -> certain:true, days>5', () => {
  // Koreksi koordinator (lanjutan) poin 2 -- N>5 TETAP dilaporkan certain
  // (datanya memang dari min_rental_days tersimpan, bukan tebakan), tapi
  // UI (ItemsScreen) WAJIB menyembunyikan tombol "Isi 50%" untuk kasus
  // ini (computePackageTierRates cuma menerima 2|3|4|5) -- diuji di sana.
  const t = tiers({ day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 });
  assert.deepEqual(detectPackageDaysFromTiers(t, 6), { days: 6, certain: true });
  assert.deepEqual(detectPackageDaysFromTiers(t, 7), { days: 7, certain: true });
});

test('detectPackageDaysFromTiers: day2_rate bukan 0 -> null WALAU min_rental_days tersimpan (bukan pola paket sama sekali)', () => {
  const t = tiers({ day2_rate: 55_000 });
  assert.equal(detectPackageDaysFromTiers(t, 3), null);
});

test('tierAfterPackageDays: N>=5 membaca extra_day_rate', () => {
  const t = tiers({ day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 });
  assert.equal(tierAfterPackageDays(t, 5), 0);
  assert.equal(tierAfterPackageDays(t, 6), 0);
});

// Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH dari
// harga sewa (seperti denda), kosong = regresi.
test('computeRemainingBalance: extraChargesTotal default 0 (regresi, pemanggil lama)', () => {
  assert.equal(computeRemainingBalance(100_000, 0, 50_000), 50_000);
});

test('computeRemainingBalance: extraChargesTotal ditambahkan ke sisa', () => {
  assert.equal(computeRemainingBalance(100_000, 0, 50_000, 15_000), 65_000);
  assert.equal(computeRemainingBalance(100_000, 10_000, 110_000, 15_000), 15_000);
});

test('generateWhatsAppReceipt: biaya lain kosong -> tidak ada baris Biaya Lain (regresi)', () => {
  const text = generateWhatsAppReceipt(receipt({}));
  assert.doesNotMatch(text, /Biaya Lain/);
});

test('generateWhatsAppReceipt: biaya lain tampil sebagai baris terpisah, masuk Total Tagihan & Sisa Tagihan', () => {
  const text = generateWhatsAppReceipt(
    receipt({
      totalPrice: 100_000,
      dpPaid: 0,
      extraCharges: [{ name: 'Ongkir antar', amount: 15_000 }, { name: 'Lainnya', amount: 5_000 }],
    }),
  );
  assert.match(text, /Biaya Lain \(Ongkir antar\): Rp.?15\.000/);
  assert.match(text, /Biaya Lain \(Lainnya\): Rp.?5\.000/);
  assert.match(text, /Total Tagihan: \*Rp.?120\.000\*/);
  assert.match(text, /Sisa Tagihan: Rp.?120\.000/);
});

// Catatan Transaksi (migration 095)
test('struk WA: tanpa catatan -> tidak ada baris "Catatan:" (regresi)', () => {
  for (const note of [undefined, null, '', '  ']) {
    const text = generateWhatsAppReceipt(receipt({ note }));
    assert.ok(!/\nCatatan: /.test(text));
  }
});

test('struk WA: catatan tampil setelah daftar peralatan, di-trim', () => {
  const text = generateWhatsAppReceipt(receipt({ note: '  tenda hijau  ' }));
  assert.match(text, /\nCatatan: tenda hijau\n/);
  assert.ok(text.indexOf('*DAFTAR PERALATAN:*') < text.indexOf('Catatan: tenda hijau'));
  assert.ok(text.indexOf('Catatan: tenda hijau') < text.indexOf('Total Harga Sewa'));
});

// Baris "Dicatat" (brief 18 Des 2026, permintaan vendor Varisha) --
// sumber bookings.created_at, zona rental (bukan browser/UTC).
test('generateWhatsAppReceipt: createdAt terisi -> baris Dicatat tampil dengan jam WIB benar lintas tengah malam', () => {
  const text = generateWhatsAppReceipt(receipt({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Jakarta' }));
  assert.match(text, /Dicatat: 18 Des 2026, 05\.00 WIB/);
});

test('generateWhatsAppReceipt: createdAt terisi dengan zona WITA -> label dan jam benar', () => {
  const text = generateWhatsAppReceipt(receipt({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Makassar' }));
  assert.match(text, /Dicatat: 18 Des 2026, 06\.00 WITA/);
});

test('generateWhatsAppReceipt: createdAt kosong/undefined -> baris Dicatat tidak tampil (regresi)', () => {
  const text = generateWhatsAppReceipt(receipt({}));
  assert.doesNotMatch(text, /Dicatat:/);
});

test('formatReceiptPrintedDate: createdAt terisi -> tanggal diambil dari createdAt (zona rental), bukan todayStr()', () => {
  assert.equal(formatReceiptPrintedDate('2026-12-17T22:00:00Z', 'Asia/Jakarta'), 'Jum, 18-12-2026');
  assert.equal(formatReceiptPrintedDate('2026-12-17T22:00:00Z', 'Asia/Makassar'), 'Jum, 18-12-2026');
});

test('formatReceiptPrintedDate: createdAt kosong/undefined -> fallback ke todayStr() (regresi)', () => {
  const todayLabel = formatReceiptPrintedDate(null, 'Asia/Jakarta');
  assert.match(todayLabel, /^\w+, \d{2}-\d{2}-\d{4}$/);
  assert.equal(formatReceiptPrintedDate(undefined, 'Asia/Jakarta'), formatReceiptPrintedDate(null, 'Asia/Jakarta'));
});

// toDateStrInTz (brief 18 Des 2026, research/brief-perbaikan-tanggal-utc-2026-12.md)
// -- perbaikan bug ".slice(0,10)"/".slice(5,7)" langsung dari timestamp
// UTC tanpa konversi zona (00.00-06.59 WIB jatuh ke tanggal kemarin).
import { toDateStrInTz } from '../formatters.js';

test('toDateStrInTz: 2026-11-30T18:00:00Z -> 2026-12-01 di WIB dan WITA', () => {
  assert.equal(toDateStrInTz('2026-11-30T18:00:00Z', 'Asia/Jakarta'), '2026-12-01');
  assert.equal(toDateStrInTz('2026-11-30T18:00:00Z', 'Asia/Makassar'), '2026-12-01');
});

test('toDateStrInTz: 2026-11-30T16:30:00Z -> 2026-11-30 di WIB, 2026-12-01 di WITA', () => {
  assert.equal(toDateStrInTz('2026-11-30T16:30:00Z', 'Asia/Jakarta'), '2026-11-30');
  assert.equal(toDateStrInTz('2026-11-30T16:30:00Z', 'Asia/Makassar'), '2026-12-01');
});

test('toDateStrInTz: timezone null/undefined default WIB', () => {
  assert.equal(toDateStrInTz('2026-11-30T18:00:00Z', null), '2026-12-01');
  assert.equal(toDateStrInTz('2026-11-30T18:00:00Z', undefined), '2026-12-01');
});

// Nominal jaminan Uang (brief 18 Des 2026) -- deposits.amount tersimpan
// tapi sebelumnya tidak pernah ditampilkan. Baris "Jumlah: Rp X" HANYA
// kalau depositType === 'uang' DAN amount > 0.
test('generateWhatsAppReceipt: jaminan Uang dengan amount -> baris Jumlah tampil', () => {
  const text = generateWhatsAppReceipt(receipt({ depositType: 'uang', depositAmount: 500_000, depositStatus: 'ditahan' }));
  assert.match(text, /Jumlah: \*Rp.?500\.000\*/);
});

test('generateWhatsAppReceipt: jaminan non-uang (KTP) -> tidak ada baris Jumlah walau amount terisi (regresi)', () => {
  const text = generateWhatsAppReceipt(receipt({ depositType: 'ktp', depositAmount: 500_000, depositStatus: 'ditahan' }));
  assert.doesNotMatch(text, /Jumlah:/);
});

test('generateWhatsAppReceipt: jaminan Uang tanpa amount (null/0) -> tidak ada baris Jumlah (regresi)', () => {
  for (const depositAmount of [null, undefined, 0]) {
    const text = generateWhatsAppReceipt(receipt({ depositType: 'uang', depositAmount, depositStatus: 'ditahan' }));
    assert.doesNotMatch(text, /Jumlah:/);
  }
});

test('generateWhatsAppReceipt: tanpa jaminan sama sekali -> tidak ada blok JAMINAN SEWA (regresi)', () => {
  const text = generateWhatsAppReceipt(receipt({ depositType: null, depositAmount: null }));
  assert.doesNotMatch(text, /JAMINAN SEWA/);
});

test('generateWhatsAppReceipt: receiptFooterNote kosong -> tidak ada baris tambahan (regresi)', () => {
  const withNote = generateWhatsAppReceipt(receipt({ receiptFooterNote: null }));
  const withoutNote = generateWhatsAppReceipt(receipt({}));
  assert.equal(withNote, withoutNote);
});

test('generateWhatsAppReceipt: receiptFooterNote diisi -> tampil di bagian bawah', () => {
  const text = generateWhatsAppReceipt(receipt({ receiptFooterNote: 'Maks pengembalian 21.00.' }));
  assert.match(text, /Maks pengembalian 21\.00\./);
  const idxAlamat = text.indexOf('Alamat:');
  const idxNote = text.indexOf('Maks pengembalian 21.00.');
  assert.ok(idxNote > idxAlamat);
});
