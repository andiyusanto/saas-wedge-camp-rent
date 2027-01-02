import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectTransactionNumberQuery } from '../transactionNumberSearch';

test('transactionNumberSearch: nomor booking lengkap (SWL-...) terdeteksi kind booking', () => {
  assert.deepEqual(detectTransactionNumberQuery('SWL-20261220-12'), { kind: 'booking', normalized: 'SWL-20261220-12' });
});

test('transactionNumberSearch: nomor penjualan lengkap (JL-...) terdeteksi kind sale', () => {
  assert.deepEqual(detectTransactionNumberQuery('JL-20261220-05'), { kind: 'sale', normalized: 'JL-20261220-05' });
});

test('transactionNumberSearch: huruf kecil tetap terdeteksi (toleran huruf kecil)', () => {
  assert.deepEqual(detectTransactionNumberQuery('swl-20261220-12'), { kind: 'booking', normalized: 'SWL-20261220-12' });
});

test('transactionNumberSearch: spasi di sekitar tanda hubung tetap terdeteksi (toleran spasi)', () => {
  assert.deepEqual(detectTransactionNumberQuery('SWL - 20261220 - 12'), { kind: 'booking', normalized: 'SWL-20261220-12' });
  assert.deepEqual(detectTransactionNumberQuery('  swl-20261220-12  '), { kind: 'booking', normalized: 'SWL-20261220-12' });
});

test('transactionNumberSearch: potongan jelas nomor tanpa awalan -> kind ambiguous, dicari dua tabel', () => {
  assert.deepEqual(detectTransactionNumberQuery('20261220-12'), { kind: 'ambiguous', normalized: '20261220-12' });
});

test('transactionNumberSearch: nama pelanggan biasa -> null (pencarian teks biasa tidak berubah)', () => {
  assert.equal(detectTransactionNumberQuery('Budi Santoso'), null);
});

test('transactionNumberSearch: nomor WA -> null (bukan pola tanggal-dash-urutan)', () => {
  assert.equal(detectTransactionNumberQuery('081234567890'), null);
});

test('transactionNumberSearch: string kosong/spasi saja -> null', () => {
  assert.equal(detectTransactionNumberQuery(''), null);
  assert.equal(detectTransactionNumberQuery('   '), null);
});

test('transactionNumberSearch: awalan tidak dikenal -> null (bukan SWL/JL)', () => {
  assert.equal(detectTransactionNumberQuery('ABC-20261220-12'), null);
});

test('transactionNumberSearch: tanggal kurang dari 8 digit -> null (bukan pola jelas)', () => {
  assert.equal(detectTransactionNumberQuery('SWL-2026122-12'), null);
  assert.equal(detectTransactionNumberQuery('202612-12'), null);
});

test('transactionNumberSearch: tanpa urutan setelah tanda hubung -> null', () => {
  assert.equal(detectTransactionNumberQuery('SWL-20261220-'), null);
  assert.equal(detectTransactionNumberQuery('SWL-20261220'), null);
});

test('transactionNumberSearch: nomor urut 3 digit (>=100) tetap terdeteksi', () => {
  assert.deepEqual(detectTransactionNumberQuery('SWL-20261220-123'), { kind: 'booking', normalized: 'SWL-20261220-123' });
});

test('transactionNumberSearch: potongan "20261220-12" yang diketik dengan spasi tetap ambiguous', () => {
  assert.deepEqual(detectTransactionNumberQuery(' 20261220 - 12 '), { kind: 'ambiguous', normalized: '20261220-12' });
});
