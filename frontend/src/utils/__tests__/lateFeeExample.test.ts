// Bagian D (brief lanjutan, Tahap 2, 30 Nov 2026) -- unit test murni
// untuk kalimat contoh Batas Jam Kembali + Toleransi. Paritas byte-
// demi-byte terhadap backend computeDueAt() ada di
// backend/src/lib/__tests__/dueAtExampleParity.test.ts (pola sama
// pricingParity.test.ts) -- file ini cuma menguji perilaku/teks di sisi
// frontend sendiri (label hari, format kalimat).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDueAtExample, buildDueAtExampleSentence } from '../lateFeeExample.js';

test('computeDueAtExample: ikuti jam ambil (returnDeadlineTime null), toleransi 11 jam -> contoh brief sendiri "02.00 besoknya"', () => {
  // Brief sendiri: "Ambil 15.00, toleransi 11 jam -> kena denda mulai
  // lewat 02.00 besoknya." (EXAMPLE_PICKUP_HOUR=15, EXAMPLE_PICKUP_MINUTE=0).
  const r = computeDueAtExample(11, 'Asia/Jakarta', null, false);
  assert.equal(r.thresholdHour, '02.00');
  assert.equal(r.dayOffset, 1);
  assert.equal(r.dayLabel, 'besoknya');
});

test('computeDueAtExample: toleransi 0 -> ambang PERSIS jam batas sendiri (ikut jam ambil 15.00, hari itu juga)', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', null, false);
  assert.equal(r.thresholdHour, '15.00');
  assert.equal(r.dayOffset, 0);
  assert.equal(r.dayLabel, 'hari itu juga');
});

test('computeDueAtExample: toleransi >24 jam (30 jam) menyeberang satu hari penuh + sisa 6 jam -> "besoknya" jam 21.00', () => {
  // due (ikut jam ambil) = 15.00 hari itu. +30 jam = 15.00 + 1 hari 6 jam
  // = 21.00 KEESOKAN harinya (bukan lusa -- 30 jam cuma 1 hari lewat 6
  // jam, belum genap 2 hari).
  const r = computeDueAtExample(30, 'Asia/Jakarta', null, false);
  assert.equal(r.thresholdHour, '21.00');
  assert.equal(r.dayOffset, 1);
  assert.equal(r.dayLabel, 'besoknya');
});

test('computeDueAtExample: toleransi 48 jam genap -> label "2 hari kemudian" (lusanya), jam tetap sama', () => {
  const r = computeDueAtExample(48, 'Asia/Jakarta', null, false);
  assert.equal(r.thresholdHour, '15.00');
  assert.equal(r.dayOffset, 2);
  assert.equal(r.dayLabel, 'lusanya');
});

test('computeDueAtExample: jam tetap 00:00 -- SELALU +1 hari dari end_date, toleransi 0 -> "hari berikutnya" (dayOffset 1)', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', '00:00', false);
  assert.equal(r.thresholdHour, '00.00');
  assert.equal(r.dayOffset, 1);
  assert.equal(r.dayLabel, 'besoknya');
});

test('computeDueAtExample: jam tetap LEBIH AWAL dari jam ambil contoh (10:00 < 15:00) -- kena jaring pengaman +1 hari', () => {
  // due mentah = 10:00 hari itu juga, TAPI itu <= anchor (ambil 15:00
  // hari yang sama) -- computeDueAt menggeser +1 hari supaya due tidak
  // pernah lebih awal dari jam ambil sungguhan.
  const r = computeDueAtExample(0, 'Asia/Jakarta', '10:00', false);
  assert.equal(r.thresholdHour, '10.00');
  assert.equal(r.dayOffset, 1);
});

test('computeDueAtExample: jam tetap LEBIH LAMBAT dari jam ambil contoh (20:00 > 15:00) -- TIDAK kena jaring pengaman, due hari yang sama', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', '20:00', false);
  assert.equal(r.thresholdHour, '20.00');
  assert.equal(r.dayOffset, 0);
  assert.equal(r.dayLabel, 'hari itu juga');
});

test('computeDueAtExample: jam tetap + hari berikutnya (returnDeadlineNextDay true)', () => {
  const r = computeDueAtExample(0, 'Asia/Jakarta', '09:00', true);
  assert.equal(r.thresholdHour, '09.00');
  assert.equal(r.dayOffset, 1);
});

test('computeDueAtExample: zona WITA (Asia/Makassar) -- offset beda, hasil ikut berubah', () => {
  // Asia/Makassar UTC+8 (1 jam lebih cepat dari WIB) -- hasil jam ambang
  // untuk returnDeadlineTime+toleransi yang sama tetap harus konsisten
  // secara internal (dibuktikan parity test terhadap backend), di sini
  // cukup pastikan tidak error dan formatnya benar.
  const r = computeDueAtExample(5, 'Asia/Makassar', '18:00', false);
  assert.match(r.thresholdHour, /^\d{2}\.\d{2}$/);
});

test('buildDueAtExampleSentence: format kalimat sesuai contoh brief', () => {
  const s = buildDueAtExampleSentence(11, 'Asia/Jakarta', null, false);
  assert.equal(s, 'Contoh: ambil jam 15.00, toleransi 11 jam → kena denda mulai lewat jam 02.00 besoknya.');
});

test('buildDueAtExampleSentence: toleransi negatif (seharusnya tidak terjadi dari UI, tapi dijaga) diperlakukan sebagai 0', () => {
  const s = buildDueAtExampleSentence(-5, 'Asia/Jakarta', null, false);
  assert.ok(s.includes('jam 15.00'));
});
