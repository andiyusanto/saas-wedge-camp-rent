// Unit test sanitizeCustomerPhotoKey() (brief Wasup 1 Des 2026, Bagian 3)
// dan canEditCustomerPhotoForStatus() (brief E#30, foto penyewa
// menyusul, 2 Jan 2027).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCustomerPhotoKey, canEditCustomerPhotoForStatus } from '../customerPhoto.js';

const businessId = 'a8d1e327-5e1a-4d5e-b657-489c93a46e36';

test('key valid milik business ini -> diterima', () => {
  assert.equal(
    sanitizeCustomerPhotoKey(businessId, `customers/${businessId}/abc.jpg`),
    `customers/${businessId}/abc.jpg`,
  );
});

test('key milik business LAIN -> ditolak (null)', () => {
  const otherBusinessId = 'b8d1e327-5e1a-4d5e-b657-489c93a46e36';
  assert.equal(sanitizeCustomerPhotoKey(businessId, `customers/${otherBusinessId}/abc.jpg`), null);
});

test('key mengandung ".." -> ditolak walau prefix cocok', () => {
  assert.equal(sanitizeCustomerPhotoKey(businessId, `customers/${businessId}/../other/abc.jpg`), null);
});

test('prefix MIRIP tapi bukan businessId ini (businessId jadi substring lanjutan) -> ditolak', () => {
  // mis. businessId asli "...46e36", key memakai "...46e36x" (startsWith
  // literal TIDAK akan salah di sini karena prefix penuh "customers/<id>/"
  // menyertakan "/" penutup -- tapi diuji eksplisit supaya regresi
  // ketahuan kalau suatu saat "/" penutup itu dihapus).
  assert.equal(sanitizeCustomerPhotoKey(businessId, `customers/${businessId}x/abc.jpg`), null);
});

test('bukan string (number/null/undefined/object) -> ditolak', () => {
  assert.equal(sanitizeCustomerPhotoKey(businessId, 12345), null);
  assert.equal(sanitizeCustomerPhotoKey(businessId, null), null);
  assert.equal(sanitizeCustomerPhotoKey(businessId, undefined), null);
  assert.equal(sanitizeCustomerPhotoKey(businessId, { key: 'x' }), null);
});

test('string kosong -> ditolak', () => {
  assert.equal(sanitizeCustomerPhotoKey(businessId, ''), null);
});

test('key tanpa prefix sama sekali -> ditolak', () => {
  assert.equal(sanitizeCustomerPhotoKey(businessId, 'items/some-other-path.jpg'), null);
});

test('canEditCustomerPhotoForStatus: dipesan/aktif diizinkan', () => {
  assert.equal(canEditCustomerPhotoForStatus('dipesan'), true);
  assert.equal(canEditCustomerPhotoForStatus('aktif'), true);
});

test('canEditCustomerPhotoForStatus: selesai/telat/dibatalkan ditolak (transaksi sudah ditutup)', () => {
  assert.equal(canEditCustomerPhotoForStatus('selesai'), false);
  assert.equal(canEditCustomerPhotoForStatus('telat'), false);
  assert.equal(canEditCustomerPhotoForStatus('dibatalkan'), false);
});

test('canEditCustomerPhotoForStatus: status tidak dikenal ditolak (whitelist, bukan blacklist)', () => {
  assert.equal(canEditCustomerPhotoForStatus('entah'), false);
  assert.equal(canEditCustomerPhotoForStatus(''), false);
});
