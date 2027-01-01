// Parita SELECT_FIELDS antara endpoint Express baru
// (routes/bookingRequestsPending.ts, optimasi log tahap 2b, 1 Jan 2027)
// dan hook frontend (hooks/useBookingRequests.ts) yang sekarang memanggil
// endpoint itu -- pola sama pricingParity.test.ts (migration 065):
// mengimpor KEDUA salinan lintas folder lewat tsx dan membandingkan
// string-nya byte-demi-byte, supaya kalau salah satu diubah (mis. nambah
// kolom baru) tanpa yang lain ikut berubah, test ini gagal duluan --
// bukan diam-diam membuat badge/daftar Pesanan Masuk kehilangan field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SELECT_FIELDS as backendSelectFields } from '../bookingRequestsPendingFields.js';
import { SELECT_FIELDS as frontendSelectFields } from '../../../../frontend/src/hooks/useBookingRequests.js';

test('SELECT_FIELDS endpoint Express sama persis dengan SELECT_FIELDS hook frontend', () => {
  assert.strictEqual(backendSelectFields, frontendSelectFields);
});
