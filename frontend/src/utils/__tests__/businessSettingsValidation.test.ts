import test from 'node:test';
import assert from 'node:assert/strict';
import { validateIntegerSetting, validateCustomLateFeeTiers } from '../businessSettingsValidation';
import type { CustomTierRow } from '../businessSettingsValidation';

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

// ============================================================
// validateCustomLateFeeTiers (migration 084, mode "Atur sendiri") --
// aturan HARUS SAMA PERSIS dengan is_valid_late_fee_custom_tiers()
// (migrations/084_late_fee_custom_tiers.sql), 24 kasus yang sama sudah
// diverifikasi PGlite di sana -- di sini diverifikasi di sisi form.
function row(afterHours: string, percent: string): CustomTierRow {
  return { afterHours, percent };
}

test('validateCustomLateFeeTiers: 1 baris valid diterima', () => {
  const result = validateCustomLateFeeTiers([row('6', '25')]);
  assert.deepEqual(result, { value: [{ after_hours: 6, percent: 25 }], error: null });
});

test('validateCustomLateFeeTiers: 4 baris valid (maks) diterima', () => {
  const result = validateCustomLateFeeTiers([row('3', '25'), row('6', '50'), row('12', '75'), row('24', '100')]);
  assert.equal(result.error, null);
  assert.equal(result.value?.length, 4);
});

test('validateCustomLateFeeTiers: persen SAMA antar baris diterima (non-decreasing, boleh sama)', () => {
  const result = validateCustomLateFeeTiers([row('3', '50'), row('6', '50')]);
  assert.equal(result.error, null);
});

test('validateCustomLateFeeTiers: after_hours/percent di batas 1 dan 24/100 diterima', () => {
  assert.equal(validateCustomLateFeeTiers([row('1', '1')]).error, null);
  assert.equal(validateCustomLateFeeTiers([row('24', '100')]).error, null);
});

test('validateCustomLateFeeTiers: kosong (0 baris terisi) -> ditolak', () => {
  const result = validateCustomLateFeeTiers([]);
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /minimal 1 tingkat/);
});

test('validateCustomLateFeeTiers: baris kosong di akhir ("+ Tambah" belum diisi) diabaikan, bukan error', () => {
  const result = validateCustomLateFeeTiers([row('6', '25'), row('', '')]);
  assert.deepEqual(result, { value: [{ after_hours: 6, percent: 25 }], error: null });
});

test('validateCustomLateFeeTiers: >4 baris terisi -> ditolak', () => {
  const result = validateCustomLateFeeTiers([row('1', '10'), row('2', '20'), row('3', '30'), row('4', '40'), row('5', '50')]);
  assert.match(result.error ?? '', /Maksimal 4 tingkat/);
});

test('validateCustomLateFeeTiers: baris SETENGAH diisi (jam kosong atau persen kosong) -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('', '25')]).error ?? '', /isi jam DAN persen/);
  assert.match(validateCustomLateFeeTiers([row('6', '')]).error ?? '', /isi jam DAN persen/);
});

test('validateCustomLateFeeTiers: after_hours 0 atau 25+ -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('0', '50')]).error ?? '', /jam harus 1-24/);
  assert.match(validateCustomLateFeeTiers([row('25', '50')]).error ?? '', /jam harus 1-24/);
});

test('validateCustomLateFeeTiers: after_hours desimal -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('5.5', '50')]).error ?? '', /angka bulat/);
});

test('validateCustomLateFeeTiers: after_hours tidak naik strict (duplikat atau turun) -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('6', '25'), row('6', '50')]).error ?? '', /urutan naik/);
  assert.match(validateCustomLateFeeTiers([row('12', '50'), row('6', '75')]).error ?? '', /urutan naik/);
});

test('validateCustomLateFeeTiers: percent 0 atau 101+ -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('6', '0')]).error ?? '', /persen harus 1-100/);
  assert.match(validateCustomLateFeeTiers([row('6', '101')]).error ?? '', /persen harus 1-100/);
});

test('validateCustomLateFeeTiers: percent desimal -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('6', '50.5')]).error ?? '', /angka bulat/);
});

test('validateCustomLateFeeTiers: percent turun antar baris -> ditolak', () => {
  assert.match(validateCustomLateFeeTiers([row('6', '75'), row('12', '50')]).error ?? '', /tidak boleh lebih kecil/);
});

test('validateCustomLateFeeTiers: non-angka -> ditolak sebagai "harus angka bulat"', () => {
  assert.match(validateCustomLateFeeTiers([row('abc', '50')]).error ?? '', /angka bulat/);
  assert.match(validateCustomLateFeeTiers([row('6', 'abc')]).error ?? '', /angka bulat/);
});
