import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCachedCustomerPhotoUrl,
  setCachedCustomerPhotoUrl,
  invalidateCachedCustomerPhotoUrl,
  clearCustomerPhotoCache,
} from '../customerPhotoCache';

// Brief biaya 26 Des 2026, lalu 31 Des 2026 (usulan c, jendela diperpanjang)
// -- cache memori link presigned foto penyewa. Link presigned sungguhan
// berumur 15 menit (lihat SIGNED_URL_EXPIRY_SECONDS di backend/src/lib/r2.ts);
// cache ini SENGAJA menganggap kedaluwarsa 60 detik lebih awal (margin aman,
// TIDAK ikut membesar) -- jendela pakai-ulang jadi 14 menit, diverifikasi
// lewat mock Date.now.

function withMockedNow<T>(fn: () => T, nowMs: number): T {
  const original = Date.now;
  Date.now = () => nowMs;
  try {
    return fn();
  } finally {
    Date.now = original;
  }
}

test('customerPhotoCache: null kalau belum pernah di-set', () => {
  clearCustomerPhotoCache();
  assert.equal(getCachedCustomerPhotoUrl('b-1'), null);
});

test('customerPhotoCache: dipakai ulang selagi dalam margin aman', () => {
  clearCustomerPhotoCache();
  withMockedNow(() => setCachedCustomerPhotoUrl('b-2', 'https://r2.example/a'), 1_000_000);
  // 10 menit kemudian -- masih di bawah margin (14 menit reuse window)
  const url = withMockedNow(() => getCachedCustomerPhotoUrl('b-2'), 1_000_000 + 10 * 60_000);
  assert.equal(url, 'https://r2.example/a');
});

test('customerPhotoCache: dianggap kedaluwarsa 60 detik SEBELUM umur 15 menit sungguhan habis', () => {
  clearCustomerPhotoCache();
  withMockedNow(() => setCachedCustomerPhotoUrl('b-3', 'https://r2.example/b'), 1_000_000);
  // Tepat di reuse window (14 menit) -- masih valid (>=  belum lewat)
  const stillValid = withMockedNow(() => getCachedCustomerPhotoUrl('b-3'), 1_000_000 + 14 * 60_000 - 1);
  assert.equal(stillValid, 'https://r2.example/b');
  // Sedetik lebih lama -- sudah dianggap kedaluwarsa walau link sungguhan
  // (15 menit) belum habis
  const expired = withMockedNow(() => getCachedCustomerPhotoUrl('b-3'), 1_000_000 + 14 * 60_000 + 1);
  assert.equal(expired, null);
});

test('customerPhotoCache: jendela pakai-ulang tidak berubah lagi kalau cuma dibaca ulang (tidak di-set ulang)', () => {
  // Regresi 31 Des 2026 -- memastikan jendela baru (14 menit) BUKAN cuma
  // perbedaan satu kasus uji, tapi konsisten dipakai di titik batas lain
  // jauh dari nilai lama (4 menit) yang sebelumnya jadi batas.
  clearCustomerPhotoCache();
  withMockedNow(() => setCachedCustomerPhotoUrl('b-9', 'https://r2.example/i'), 0);
  // 6 menit -- dulu (jendela 4 menit) ini sudah kedaluwarsa, sekarang masih valid
  const atSixMinutes = withMockedNow(() => getCachedCustomerPhotoUrl('b-9'), 6 * 60_000);
  assert.equal(atSixMinutes, 'https://r2.example/i');
});

test('customerPhotoCache: entri yang sudah dianggap kedaluwarsa dibuang dari cache (tidak ketinggalan)', () => {
  clearCustomerPhotoCache();
  withMockedNow(() => setCachedCustomerPhotoUrl('b-4', 'https://r2.example/c'), 0);
  withMockedNow(() => getCachedCustomerPhotoUrl('b-4'), 10 * 60_000);
  // Setelah dibuang, re-set dengan url baru harus langsung kepakai lagi
  withMockedNow(() => setCachedCustomerPhotoUrl('b-4', 'https://r2.example/d'), 10 * 60_000);
  const url = withMockedNow(() => getCachedCustomerPhotoUrl('b-4'), 10 * 60_000 + 1000);
  assert.equal(url, 'https://r2.example/d');
});

test('customerPhotoCache: invalidateCachedCustomerPhotoUrl membuang satu entri saja', () => {
  clearCustomerPhotoCache();
  setCachedCustomerPhotoUrl('b-5', 'https://r2.example/e');
  setCachedCustomerPhotoUrl('b-6', 'https://r2.example/f');
  invalidateCachedCustomerPhotoUrl('b-5');
  assert.equal(getCachedCustomerPhotoUrl('b-5'), null);
  assert.equal(getCachedCustomerPhotoUrl('b-6'), 'https://r2.example/f');
});

test('customerPhotoCache: clearCustomerPhotoCache membuang SEMUA entri (logout/ganti business)', () => {
  clearCustomerPhotoCache();
  setCachedCustomerPhotoUrl('b-7', 'https://r2.example/g');
  setCachedCustomerPhotoUrl('b-8', 'https://r2.example/h');
  clearCustomerPhotoCache();
  assert.equal(getCachedCustomerPhotoUrl('b-7'), null);
  assert.equal(getCachedCustomerPhotoUrl('b-8'), null);
});
