import test from 'node:test';
import assert from 'node:assert/strict';
import { validateIntegerSetting } from '../businessSettingsValidation';

test('kosong -> value null, tanpa error (default/tanpa batas)', () => {
  assert.deepEqual(validateIntegerSetting('', 'Toleransi telat', 0), { value: null, error: null });
  assert.deepEqual(validateIntegerSetting('   ', 'Toleransi telat', 0), { value: null, error: null });
});

test('angka bulat valid >= minAllowed diterima', () => {
  assert.deepEqual(validateIntegerSetting('0', 'Toleransi telat', 0), { value: 0, error: null });
  assert.deepEqual(validateIntegerSetting('5', 'Toleransi telat', 0), { value: 5, error: null });
  assert.deepEqual(validateIntegerSetting('1', 'Minimal hari sewa', 1), { value: 1, error: null });
});

test('negatif ditolak dengan pesan menyebut field', () => {
  const result = validateIntegerSetting('-5', 'Toleransi telat', 0);
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /Toleransi telat/);
  assert.match(result.error ?? '', /tidak boleh kurang dari 0/);
});

test('0 ditolak untuk field minAllowed=1 (mis. Minimal/Maksimal hari sewa)', () => {
  const result = validateIntegerSetting('0', 'Minimal hari sewa', 1);
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /Minimal hari sewa/);
  assert.match(result.error ?? '', /tidak boleh kurang dari 1/);
});

test('desimal ditolak dengan pesan jelas (bukan dibulatkan diam-diam)', () => {
  const result = validateIntegerSetting('2.5', 'Toleransi telat', 0);
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /angka bulat/);
});

test('non-angka ditolak', () => {
  const result = validateIntegerSetting('abc', 'Ubah Jadwal H-N', 0);
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /angka bulat/);
});

test('whitespace di sekitar angka valid tetap diterima (trim)', () => {
  assert.deepEqual(validateIntegerSetting('  3  ', 'Toleransi telat', 0), { value: 3, error: null });
});
