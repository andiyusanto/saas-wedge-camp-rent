import test from 'node:test';
import assert from 'node:assert/strict';
import { mapClaimGiftError } from '../giftErrors';

test('mapClaimGiftError: "tidak ditemukan" diterjemahkan jelas', () => {
  const msg = mapClaimGiftError('claim_subscription_gift: tidak ditemukan');
  assert.match(msg, /tidak ditemukan/);
  assert.match(msg, /Muat ulang/);
});

test('mapClaimGiftError: "tidak berhak" diterjemahkan jelas', () => {
  const msg = mapClaimGiftError('claim_subscription_gift: tidak berhak');
  assert.match(msg, /tidak berhak/);
});

test('mapClaimGiftError: "belum punya baris subscriptions" diterjemahkan jelas', () => {
  const msg = mapClaimGiftError(
    'claim_subscription_gift: business 00000000-0000-0000-0000-000000000001 belum punya baris subscriptions',
  );
  assert.match(msg, /WhatsApp/);
});

test('mapClaimGiftError: pesan tidak dikenal -> fallback umum, bukan teks Postgres mentah', () => {
  const msg = mapClaimGiftError('something completely unexpected from postgres internals');
  assert.equal(msg, 'Gagal mengklaim hadiah. Coba lagi beberapa saat lagi.');
});
