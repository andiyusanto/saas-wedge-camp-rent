import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerUnsavedChangesGuard, confirmDiscardUnsavedChanges } from '../unsavedChangesGuard';

test('unsavedChangesGuard: tanpa guard terdaftar, selalu boleh pindah', () => {
  registerUnsavedChangesGuard(null);
  assert.equal(confirmDiscardUnsavedChanges(), true);
});

test('unsavedChangesGuard: guard yang mengembalikan false memblokir pindah', () => {
  registerUnsavedChangesGuard(() => false);
  assert.equal(confirmDiscardUnsavedChanges(), false);
  registerUnsavedChangesGuard(null);
});

test('unsavedChangesGuard: guard yang mengembalikan true mengizinkan pindah', () => {
  registerUnsavedChangesGuard(() => true);
  assert.equal(confirmDiscardUnsavedChanges(), true);
  registerUnsavedChangesGuard(null);
});

test('unsavedChangesGuard: guard TERBARU menggantikan guard sebelumnya (satu guard aktif)', () => {
  registerUnsavedChangesGuard(() => false);
  registerUnsavedChangesGuard(() => true);
  assert.equal(confirmDiscardUnsavedChanges(), true);
  registerUnsavedChangesGuard(null);
});

test('unsavedChangesGuard: unregister (null) mengembalikan ke "selalu boleh"', () => {
  registerUnsavedChangesGuard(() => false);
  registerUnsavedChangesGuard(null);
  assert.equal(confirmDiscardUnsavedChanges(), true);
});
