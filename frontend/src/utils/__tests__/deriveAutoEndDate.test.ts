// Unit test deriveAutoEndDate() (brief Wasup 1 Des 2026, bagian 4) --
// paritas dengan Etalase (routes/etalase.ts) diuji terpisah di
// backend/src/lib/__tests__/autoEndDateParity.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveAutoEndDate } from '../formatters.js';

test('min & max: kosong -> isi MIN (bukan lagi MAX, kasus Wasup min=1 max=6)', () => {
  const result = deriveAutoEndDate('2026-12-07', '', 1, 6, 'per_hari_kalender');
  assert.equal(result.endDate, '2026-12-07');
  assert.equal(result.minEnd, '2026-12-07');
  assert.equal(result.maxEnd, '2026-12-12');
});

test('min & max: endDate lama masih valid di [min,max] -> dipertahankan', () => {
  const result = deriveAutoEndDate('2026-12-07', '2026-12-09', 1, 6, 'per_hari_kalender');
  assert.equal(result.endDate, '2026-12-09');
});

test('min & max: endDate lama melebihi max -> diisi ulang ke MIN', () => {
  const result = deriveAutoEndDate('2026-12-07', '2026-12-20', 1, 6, 'per_hari_kalender');
  assert.equal(result.endDate, '2026-12-07');
});

test('min & max: endDate lama di bawah min -> diisi ulang ke MIN', () => {
  const result = deriveAutoEndDate('2026-12-07', '2026-12-06', 1, 6, 'per_hari_kalender');
  assert.equal(result.endDate, '2026-12-07');
});

test('hanya max (tanpa min): perilaku LAMA -- selalu ditimpa ke mulai+max', () => {
  const r1 = deriveAutoEndDate('2026-12-07', '', null, 4, 'per_hari_kalender');
  assert.equal(r1.endDate, '2026-12-10');
  const r2 = deriveAutoEndDate('2026-12-07', '2026-12-08', null, 4, 'per_hari_kalender');
  assert.equal(r2.endDate, '2026-12-10', 'selalu ditimpa walau endDate lama sudah valid');
});

test('hanya min (tanpa max): isi mulai+min kalau kosong/tidak valid, dipertahankan kalau valid', () => {
  const r1 = deriveAutoEndDate('2026-12-07', '', 2, null, 'per_hari_kalender');
  assert.equal(r1.endDate, '2026-12-08');
  const r2 = deriveAutoEndDate('2026-12-07', '2026-12-10', 2, null, 'per_hari_kalender');
  assert.equal(r2.endDate, '2026-12-10');
});

// Koreksi koordinator 1 Des 2026 (review Bagian 4) -- "hanya min" harus
// mengecek validitas terhadap mulai+min, BUKAN cuma batas dasar mode
// (hari sama untuk per_hari_kalender). min=3, currentEnd=mulai+1 hari
// (tidak cukup 3 hari) -> harus diisi ulang ke mulai+3, bukan dipertahankan.
test('hanya min=3: currentEnd yang kurang dari min diisi ulang (BUKAN dipertahankan)', () => {
  const result = deriveAutoEndDate('2026-12-07', '2026-12-08', 3, null, 'per_hari_kalender');
  assert.equal(result.endDate, '2026-12-09');
});

test('tanpa min/max: perilaku dasar mode (per_hari_kalender = hari sama, per_malam = besok)', () => {
  const kalender = deriveAutoEndDate('2026-12-07', '', null, null, 'per_hari_kalender');
  assert.equal(kalender.endDate, '2026-12-07');
  const malam = deriveAutoEndDate('2026-12-07', '', null, null, 'per_malam');
  assert.equal(malam.endDate, '2026-12-08');
});

test('per_malam: min=1 tidak boleh hari sama (minimal 1 malam)', () => {
  const result = deriveAutoEndDate('2026-12-07', '', 1, null, 'per_malam');
  assert.equal(result.endDate, '2026-12-08');
});

test('per_malam: min & max', () => {
  const result = deriveAutoEndDate('2026-12-07', '', 2, 5, 'per_malam');
  assert.equal(result.endDate, '2026-12-09');
  assert.equal(result.maxEnd, '2026-12-12');
});

test('startDate kosong tidak menghitung apa pun (hindari NaN)', () => {
  const result = deriveAutoEndDate('', '2026-12-10', 1, 6, 'per_hari_kalender');
  assert.deepEqual(result, { endDate: '', minEnd: '', maxEnd: null });
});
