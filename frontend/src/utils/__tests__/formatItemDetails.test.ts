// formatItemDetails() -- brief 24 Des 2026, lanjutan Kalender Ketersediaan
// Varian/Ukuran/Warna -- fungsi bersama dipakai lintas layar supaya satu
// alat tampil SAMA (urutan+pemisah) di Kalender, Ubah Alat, Transaksi
// Aktif, struk, dan Laporan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatItemDetails } from '../formatters.js';

test('formatItemDetails: ketiganya terisi -> digabung "Varian · Ukuran · Warna"', () => {
  assert.equal(formatItemDetails('Dome', '4 orang', 'Hijau'), 'Dome · 4 orang · Hijau');
});

test('formatItemDetails: bagian kosong dilewati (tidak ada pemisah ganda)', () => {
  assert.equal(formatItemDetails(null, '60L', 'Hitam'), '60L · Hitam');
  assert.equal(formatItemDetails('Trekking Series', null, 'Hijau Army'), 'Trekking Series · Hijau Army');
  assert.equal(formatItemDetails('Dewasa', 'Merah', null), 'Dewasa · Merah');
});

test('formatItemDetails: hanya satu terisi -> tanpa pemisah', () => {
  assert.equal(formatItemDetails('Hitam', null, null), 'Hitam');
  assert.equal(formatItemDetails(null, null, 'Merah'), 'Merah');
});

test('formatItemDetails: ketiganya null/undefined/kosong -> string kosong', () => {
  assert.equal(formatItemDetails(null, null, null), '');
  assert.equal(formatItemDetails(undefined, undefined, undefined), '');
  assert.equal(formatItemDetails('', '', ''), '');
  assert.equal(formatItemDetails('  ', '  ', '  '), '');
});
