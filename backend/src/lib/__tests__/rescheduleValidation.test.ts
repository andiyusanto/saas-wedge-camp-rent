// Unit test untuk validasi input PATCH /bookings/:id/reschedule dan
// /extend (Tahap 2, migration 055) — ditambahkan setelah review -c1
// (10 Nov 2026) menemukan `Number(x) || 0` diam-diam mengubah NaN jadi
// 0 dan menerima nilai minus untuk total_price, dan start_date/end_date
// cuma dicek truthy (bukan format/validitas tanggal sungguhan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidDateStr, validateOptionalTotalPriceAndReason, validateDpPaid, validateExtraCharges, validateManualDiscount } from '../validation.js';

test('isValidDateStr menolak format dan tanggal tidak valid', () => {
  assert.equal(isValidDateStr('2026-11-10'), true);
  assert.equal(isValidDateStr('2026-02-29'), false); // 2026 bukan tahun kabisat
  assert.equal(isValidDateStr('2024-02-29'), true); // 2024 tahun kabisat
  assert.equal(isValidDateStr('2026-13-01'), false); // bulan tidak valid
  assert.equal(isValidDateStr('2026-11-10T00:00:00Z'), false); // bukan format polos
  assert.equal(isValidDateStr('10/11/2026'), false);
  assert.equal(isValidDateStr(''), false);
  assert.equal(isValidDateStr(undefined), false);
  assert.equal(isValidDateStr(null), false);
});

test('validateOptionalTotalPriceAndReason: total_price harus angka >= 0', () => {
  assert.equal(validateOptionalTotalPriceAndReason(undefined, undefined), null); // tidak dikirim = ok
  assert.equal(validateOptionalTotalPriceAndReason(100000, undefined), null);
  assert.equal(validateOptionalTotalPriceAndReason(0, undefined), null);
  assert.notEqual(validateOptionalTotalPriceAndReason(-1, undefined), null); // minus ditolak
  assert.notEqual(validateOptionalTotalPriceAndReason('abc', undefined), null); // NaN ditolak, bukan diam-diam jadi 0
  assert.notEqual(validateOptionalTotalPriceAndReason(NaN, undefined), null);
  assert.notEqual(validateOptionalTotalPriceAndReason(Infinity, undefined), null);
});

test('validateOptionalTotalPriceAndReason: reason maksimal 500 karakter', () => {
  assert.equal(validateOptionalTotalPriceAndReason(undefined, undefined), null);
  assert.equal(validateOptionalTotalPriceAndReason(undefined, 'a'.repeat(500)), null);
  assert.notEqual(validateOptionalTotalPriceAndReason(undefined, 'a'.repeat(501)), null);
});

// Celah ditemukan koordinator 17 Nov 2026 (investigasi "Lebih Rp" di
// Riwayat, brief Pelunasan) -- POST /bookings sebelumnya percaya mentah
// dp_paid tanpa batas atas, bisa membuat booking BARU langsung "lebih
// bayar" sejak lahir.
test('validateDpPaid: tolak dp_paid melebihi total_price', () => {
  assert.notEqual(validateDpPaid(50_000, 45_000), null);
  assert.equal(validateDpPaid(45_000, 45_000), null); // pas sama, boleh (LUNAS sejak awal)
  assert.equal(validateDpPaid(20_000, 45_000), null);
});

test('validateDpPaid: tolak dp_paid negatif', () => {
  assert.notEqual(validateDpPaid(-1, 45_000), null);
});

test('validateDpPaid: dp_paid/total_price kosong dianggap 0 (lolos, perilaku lama)', () => {
  assert.equal(validateDpPaid(undefined, undefined), null);
  assert.equal(validateDpPaid(0, 0), null);
});

// Biaya Lain (Bagian A Gelombang 3, migration 087) -- DP boleh menutup
// ongkir/biaya lain sekaligus, bukan cuma Total Harga sewa+barang.
test('validateDpPaid: extraChargesTotal menaikkan batas atas DP', () => {
  assert.notEqual(validateDpPaid(50_000, 45_000), null); // regresi: tanpa extraCharges, perilaku lama
  assert.equal(validateDpPaid(50_000, 45_000, 10_000), null); // 45000+10000=55000, DP 50000 lolos
  assert.notEqual(validateDpPaid(56_000, 45_000, 10_000), null); // 56000 > 55000, ditolak
  assert.equal(validateDpPaid(55_000, 45_000, 10_000), null); // pas sama, boleh
});

test('validateExtraCharges: array valid diterima', () => {
  const result = validateExtraCharges([{ name: 'Ongkir antar', amount: 15000 }, { name: 'Lainnya', amount: 5000 }]);
  assert.equal(result.error, null);
  assert.deepEqual(result.charges, [{ name: 'Ongkir antar', amount: 15000 }, { name: 'Lainnya', amount: 5000 }]);
});

test('validateExtraCharges: undefined/null -> array kosong, tanpa error', () => {
  assert.deepEqual(validateExtraCharges(undefined), { error: null, charges: [] });
  assert.deepEqual(validateExtraCharges(null), { error: null, charges: [] });
});

test('validateExtraCharges: bukan array -> ditolak', () => {
  assert.notEqual(validateExtraCharges({ name: 'x', amount: 1 }).error, null);
});

test('validateExtraCharges: lebih dari 5 baris -> ditolak', () => {
  const sixRows = Array.from({ length: 6 }, (_, i) => ({ name: `Biaya ${i}`, amount: 1000 }));
  assert.notEqual(validateExtraCharges(sixRows).error, null);
});

test('validateExtraCharges: nama kosong atau >60 karakter -> ditolak', () => {
  assert.notEqual(validateExtraCharges([{ name: '', amount: 1000 }]).error, null);
  assert.notEqual(validateExtraCharges([{ name: '  ', amount: 1000 }]).error, null);
  assert.notEqual(validateExtraCharges([{ name: 'x'.repeat(61), amount: 1000 }]).error, null);
  assert.equal(validateExtraCharges([{ name: 'x'.repeat(60), amount: 1000 }]).error, null);
});

test('validateExtraCharges: amount <=0, desimal, atau bukan angka -> ditolak', () => {
  assert.notEqual(validateExtraCharges([{ name: 'Ongkir', amount: 0 }]).error, null);
  assert.notEqual(validateExtraCharges([{ name: 'Ongkir', amount: -5000 }]).error, null);
  assert.notEqual(validateExtraCharges([{ name: 'Ongkir', amount: 1000.5 }]).error, null);
  assert.notEqual(validateExtraCharges([{ name: 'Ongkir', amount: 'abc' }]).error, null);
});

test('validateExtraCharges: nama di-trim', () => {
  const result = validateExtraCharges([{ name: '  Ongkir antar  ', amount: 1000 }]);
  assert.equal(result.charges[0].name, 'Ongkir antar');
});

// ============================================================
// Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) --
// validateManualDiscount(), validasi Express SEBELUM memanggil
// create_booking_atomic (defense-in-depth, pola sama validateExtraCharges).
// ============================================================

test('validateManualDiscount: tidak dikirim sama sekali -> lolos, amount 0 (regresi booking tanpa potongan)', () => {
  const { error, amount, reason } = validateManualDiscount(undefined, undefined);
  assert.equal(error, null);
  assert.equal(amount, 0);
  assert.equal(reason, null);
});

test('validateManualDiscount: 0 eksplisit -> lolos tanpa alasan', () => {
  const { error, amount, reason } = validateManualDiscount(0, null);
  assert.equal(error, null);
  assert.equal(amount, 0);
  assert.equal(reason, null);
});

test('validateManualDiscount: negatif ditolak', () => {
  assert.equal(validateManualDiscount(-5, 'Promo').error, 'Potongan harus bilangan bulat 0 atau lebih');
});

test('validateManualDiscount: desimal ditolak', () => {
  assert.equal(validateManualDiscount(10.5, 'Promo').error, 'Potongan harus bilangan bulat 0 atau lebih');
});

test('validateManualDiscount: > 0 tanpa alasan ditolak', () => {
  assert.equal(validateManualDiscount(10000, undefined).error, 'Alasan potongan wajib diisi kalau nominal lebih dari 0');
  assert.equal(validateManualDiscount(10000, '   ').error, 'Alasan potongan wajib diisi kalau nominal lebih dari 0');
});

test('validateManualDiscount: alasan > 100 karakter ditolak', () => {
  assert.equal(validateManualDiscount(10000, 'x'.repeat(101)).error, 'Alasan potongan maksimal 100 karakter');
});

test('validateManualDiscount: nominal + alasan wajar lolos, alasan di-trim', () => {
  const { error, amount, reason } = validateManualDiscount(10000, '  Negosiasi  ');
  assert.equal(error, null);
  assert.equal(amount, 10000);
  assert.equal(reason, 'Negosiasi');
});
