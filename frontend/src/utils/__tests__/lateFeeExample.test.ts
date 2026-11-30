// Bagian D (brief lanjutan, Tahap 2, 30 Nov 2026) -- unit test murni
// untuk kalimat contoh Batas Jam Kembali + Toleransi. Paritas byte-
// demi-byte terhadap backend computeDueAt() ada di
// backend/src/lib/__tests__/dueAtExampleParity.test.ts (pola sama
// pricingParity.test.ts) -- file ini cuma menguji perilaku/teks di sisi
// frontend sendiri (nama hari, format kalimat).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDueAtExample, buildDueAtExampleSentence, dateStrToDayName, EXAMPLE_START_DATE, EXAMPLE_END_DATE } from '../lateFeeExample.js';

// Nama hari DITULIS TANGAN (bukan hasil fungsi yang sama) -- koreksi
// koordinator poin 4, supaya salah satu sisi tidak ikut salah diam-diam.
test('EXAMPLE_START_DATE (2026-12-04) = Jumat, EXAMPLE_END_DATE (2026-12-06) = Minggu (ditulis tangan)', () => {
  assert.equal(dateStrToDayName(EXAMPLE_START_DATE), 'Jumat');
  assert.equal(dateStrToDayName(EXAMPLE_END_DATE), 'Minggu');
  assert.equal(dateStrToDayName('2026-12-07'), 'Senin');
});

test('computeDueAtExample: ikuti jam ambil (returnDeadlineTime null), toleransi 11 jam -> due Minggu 15.00, ambang Senin 02.00', () => {
  const r = computeDueAtExample(11, 'Asia/Jakarta', null, false);
  assert.equal(r.dueDayName, 'Minggu');
  assert.equal(r.dueTimeLabel, '15.00');
  assert.equal(r.thresholdDayName, 'Senin');
  assert.equal(r.thresholdTimeLabel, '02.00');
});

test('computeDueAtExample: toleransi 0 -> tidak ada ambang terpisah (null), due = batas itu sendiri', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', null, false);
  assert.equal(r.dueDayName, 'Minggu');
  assert.equal(r.dueTimeLabel, '15.00');
  assert.equal(r.thresholdDayName, null);
  assert.equal(r.thresholdTimeLabel, null);
});

test('computeDueAtExample: jam tetap 12.00 di hari kembali (Minggu) -- TIDAK memicu jaring pengaman (anchor Jumat, bukan Minggu)', () => {
  // Koreksi koordinator -- bug lama: anchor dulu ikut EXAMPLE_END_DATE,
  // jadi 12.00 (< 15.00 anchor lama) salah memicu +1 hari. Sekarang
  // anchor ada di EXAMPLE_START_DATE (Jumat), 2 hari lebih awal --
  // 12.00 Minggu jelas-jelas SETELAH Jumat 15.00, harus due Minggu 12.00
  // persis, BUKAN Senin.
  const r = computeDueAtExample(0, 'Asia/Jakarta', '12:00', false);
  assert.equal(r.dueDayName, 'Minggu');
  assert.equal(r.dueTimeLabel, '12.00');
});

test('computeDueAtExample: jam tetap 09.00 -- juga TIDAK memicu jaring pengaman', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', '09:00', false);
  assert.equal(r.dueDayName, 'Minggu');
  assert.equal(r.dueTimeLabel, '09.00');
});

test('computeDueAtExample: 00:00 -- SELALU +1 hari dari janji kembali (Senin), toleransi 11 -> ambang Senin 11.00', () => {
  const r = computeDueAtExample(11, 'Asia/Jakarta', '00:00', false);
  assert.equal(r.dueDayName, 'Senin');
  assert.equal(r.dueTimeLabel, '00.00');
  assert.equal(r.thresholdDayName, 'Senin');
  assert.equal(r.thresholdTimeLabel, '11.00');
});

test('computeDueAtExample: jam tetap + hari berikutnya (returnDeadlineNextDay true) -> Senin', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', '09:00', true);
  assert.equal(r.dueDayName, 'Senin');
  assert.equal(r.dueTimeLabel, '09.00');
});

test('computeDueAtExample: toleransi >24 jam (30 jam) dari due Minggu 15.00 -> Senin 21.00', () => {
  const r = computeDueAtExample(30, 'Asia/Jakarta', null, false);
  assert.equal(r.dueDayName, 'Minggu');
  assert.equal(r.thresholdDayName, 'Senin');
  assert.equal(r.thresholdTimeLabel, '21.00');
});

test('buildDueAtExampleSentence: format PERSIS contoh koordinator -- "...dengan toleransi 11 jam, kena denda kalau lewat Senin 02.00."', () => {
  const s = buildDueAtExampleSentence(11, 'Asia/Jakarta', null, false, 'bertahap_12jam');
  assert.equal(
    s,
    'Contoh: ambil Jumat 15.00, kembali Minggu. Batasnya Minggu 15.00; dengan toleransi 11 jam, kena denda kalau lewat Senin 02.00.',
  );
});

test('buildDueAtExampleSentence: jam tetap 12.00 -- "Batasnya Minggu 12.00 ..."', () => {
  const s = buildDueAtExampleSentence(11, 'Asia/Jakarta', '12:00', false, 'bertahap_12jam');
  assert.ok(s.startsWith('Contoh: ambil Jumat 15.00, kembali Minggu. Batasnya Minggu 12.00;'));
});

test('buildDueAtExampleSentence: 00:00 -- "Batasnya Senin 00.00"', () => {
  const s = buildDueAtExampleSentence(11, 'Asia/Jakarta', '00:00', false, 'bertahap_12jam');
  assert.ok(s.includes('Batasnya Senin 00.00'));
});

test('buildDueAtExampleSentence: toleransi 0/kosong -- TANPA klausa "dengan toleransi"', () => {
  const s = buildDueAtExampleSentence(0, 'Asia/Jakarta', null, false, 'bertahap_12jam');
  assert.ok(!s.includes('dengan toleransi'));
  assert.ok(s.includes('kena denda begitu lewat jam itu.'));
});

test('buildDueAtExampleSentence: mode tanpa_denda -- "dianggap lewat batas", BUKAN "kena denda"', () => {
  const s = buildDueAtExampleSentence(11, 'Asia/Jakarta', null, false, 'tanpa_denda');
  assert.ok(s.includes('dianggap lewat batas'));
  assert.ok(!s.includes('kena denda'));
});

test('buildDueAtExampleSentence: mode tanpa_denda + toleransi 0 -- tetap konsisten, tanpa "dengan toleransi"', () => {
  const s = buildDueAtExampleSentence(0, 'Asia/Jakarta', null, false, 'tanpa_denda');
  assert.ok(s.includes('dianggap lewat batas begitu lewat jam itu.'));
  assert.ok(!s.includes('dengan toleransi'));
});

test('buildDueAtExampleSentence: toleransi negatif (seharusnya tidak terjadi dari UI, tapi dijaga) diperlakukan sebagai 0', () => {
  const s = buildDueAtExampleSentence(-5, 'Asia/Jakarta', null, false);
  assert.ok(!s.includes('dengan toleransi'));
});

test('buildDueAtExampleSentence: zona WITA (Asia/Makassar) -- format tetap valid', () => {
  const s = buildDueAtExampleSentence(5, 'Asia/Makassar', '18:00', false);
  assert.match(s, /Batasnya Minggu 18\.00; dengan toleransi 5 jam, kena denda kalau lewat Minggu 23\.00\.$/);
});
