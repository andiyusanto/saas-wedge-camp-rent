// Bug 8 Des 2026: diskon member + voucher dikirim bersamaan ke
// create_booking_atomic saat rental tidak menggabungkan keduanya,
// menghasilkan pesan Postgres mentah. Perbaikan utamanya di
// NewBookingModal.tsx (kirim cuma satu sisi); ini jaring pengaman kalau
// pesan itu somehow masih sampai ke layar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapBookingSubmitError } from '../bookingSubmitErrors.js';

test('menerjemahkan pesan konflik diskon member + voucher', () => {
  const raw = 'create_booking_atomic: rental ini tidak menggabungkan diskon member dengan voucher -- pilih salah satu';
  assert.equal(
    mapBookingSubmitError(raw),
    'Diskon member dan Voucher Setia tidak bisa dipakai bersamaan di rental ini — lepas salah satu centangnya lalu coba lagi.'
  );
});

test('pesan yang tidak dikenali diteruskan apa adanya (sudah kalimat Indonesia dari Express)', () => {
  const alreadyFriendly = 'DP tidak boleh melebihi Total Harga.';
  assert.equal(mapBookingSubmitError(alreadyFriendly), alreadyFriendly);
});

test('pesan stok tidak cukup diteruskan apa adanya', () => {
  const stockMsg = 'Alat "Tenda Dome 4 Orang" tidak cukup pada 2026-12-10 (sisa 1, diminta 2)';
  assert.equal(mapBookingSubmitError(stockMsg), stockMsg);
});
