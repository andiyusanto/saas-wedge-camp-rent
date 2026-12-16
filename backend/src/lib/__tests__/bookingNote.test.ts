import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBookingNote, BOOKING_NOTE_MAX_LENGTH } from '../validation.js';

test('catatan kosong/undefined/null/spasi -> null tanpa error', () => {
  for (const v of [undefined, null, '', '   ', '\n\t ']) {
    assert.deepEqual(normalizeBookingNote(v), { error: null, note: null });
  }
});

test('catatan di-trim', () => {
  assert.deepEqual(normalizeBookingNote('  tenda hijau, carrier M  '), { error: null, note: 'tenda hijau, carrier M' });
});

test('tepat batas maksimal diterima, lebih ditolak', () => {
  const ok = 'a'.repeat(BOOKING_NOTE_MAX_LENGTH);
  assert.deepEqual(normalizeBookingNote(ok), { error: null, note: ok });
  const tooLong = normalizeBookingNote('a'.repeat(BOOKING_NOTE_MAX_LENGTH + 1));
  assert.equal(tooLong.note, null);
  assert.match(tooLong.error ?? '', /maksimal 500/);
});

test('batas dihitung SETELAH trim', () => {
  const v = '  ' + 'a'.repeat(BOOKING_NOTE_MAX_LENGTH) + '  ';
  assert.equal(normalizeBookingNote(v).error, null);
});

test('bukan teks ditolak', () => {
  for (const v of [123, true, {}, ['a']]) {
    assert.equal(normalizeBookingNote(v).error, 'Catatan harus berupa teks');
  }
});

test('emoji dihitung 1 karakter (paritas char_length Postgres)', () => {
  const v = '🏕'.repeat(BOOKING_NOTE_MAX_LENGTH);
  assert.equal(normalizeBookingNote(v).error, null);
  assert.match(normalizeBookingNote(v + '🏕').error ?? '', /maksimal/);
});
