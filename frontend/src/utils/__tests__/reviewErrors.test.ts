import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapReviewCheckViolation, GENERIC_REVIEW_SAVE_ERROR } from '../reviewErrors';

test('mapReviewCheckViolation: pesan trigger minimal 50 karakter diterjemahkan jelas', () => {
  const msg = mapReviewCheckViolation('business_reviews: ulasan minimal 50 karakter (sesudah spasi dirapikan)');
  assert.equal(msg, 'Ulasan minimal 50 karakter (sesudah spasi dirapikan) sebelum bisa disimpan.');
});

test('mapReviewCheckViolation: pesan tidak dikenal -> fallback umum, bukan teks Postgres mentah', () => {
  const msg = mapReviewCheckViolation('new row for relation "business_reviews" violates check constraint "xyz"');
  assert.equal(msg, GENERIC_REVIEW_SAVE_ERROR);
});

test('mapReviewCheckViolation: tidak mengandung kata approval/setujui/disetujui/lolos', () => {
  const msg = mapReviewCheckViolation('business_reviews: ulasan minimal 50 karakter (sesudah spasi dirapikan)');
  for (const word of ['approval', 'setujui', 'disetujui', 'lolos']) {
    assert.ok(!msg.toLowerCase().includes(word), `tidak boleh mengandung kata "${word}"`);
  }
});
