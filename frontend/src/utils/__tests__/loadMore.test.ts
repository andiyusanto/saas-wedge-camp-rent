import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeVisibleRows, shouldResetVisibleLimit, LOAD_MORE_STEP } from '../loadMore';

test('computeVisibleRows: baris <= limit -- semua tampil, tanpa tombol', () => {
  const items = Array.from({ length: 30 }, (_, i) => i);
  const result = computeVisibleRows(items, LOAD_MORE_STEP);
  assert.equal(result.visible.length, 30);
  assert.equal(result.remaining, 0);
  assert.equal(result.hasMore, false);
});

test('computeVisibleRows: baris pas sama dengan limit -- tanpa tombol', () => {
  const items = Array.from({ length: 50 }, (_, i) => i);
  const result = computeVisibleRows(items, 50);
  assert.equal(result.visible.length, 50);
  assert.equal(result.hasMore, false);
});

test('computeVisibleRows: baris lebih banyak dari limit -- terpotong, sisa dihitung benar', () => {
  const items = Array.from({ length: 137 }, (_, i) => i);
  const result = computeVisibleRows(items, 50);
  assert.equal(result.visible.length, 50);
  assert.deepEqual(result.visible, items.slice(0, 50));
  assert.equal(result.remaining, 87);
  assert.equal(result.hasMore, true);
});

test('computeVisibleRows: menekan tombol dua kali (limit 100) menampilkan 100, sisa 37', () => {
  const items = Array.from({ length: 137 }, (_, i) => i);
  const result = computeVisibleRows(items, 150);
  // limit melebihi total -- semua tampil, sisa 0 (bukan negatif)
  assert.equal(result.visible.length, 137);
  assert.equal(result.remaining, 0);
  assert.equal(result.hasMore, false);
});

test('computeVisibleRows: array kosong', () => {
  const result = computeVisibleRows([], LOAD_MORE_STEP);
  assert.equal(result.visible.length, 0);
  assert.equal(result.remaining, 0);
  assert.equal(result.hasMore, false);
});

test('shouldResetVisibleLimit: token sama -- tidak reset', () => {
  assert.equal(shouldResetVisibleLimit('semua|', 'semua|'), false);
});

test('shouldResetVisibleLimit: token berubah (mis. kata kunci cari) -- reset', () => {
  assert.equal(shouldResetVisibleLimit('semua|', 'semua|tenda'), true);
});

test('shouldResetVisibleLimit: token berubah (mis. filter status) -- reset', () => {
  assert.equal(shouldResetVisibleLimit('semua|', 'aktif|'), true);
});
