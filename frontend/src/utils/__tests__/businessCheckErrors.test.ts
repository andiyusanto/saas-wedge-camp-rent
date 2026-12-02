import test from 'node:test';
import assert from 'node:assert/strict';
import { mapBusinessCheckViolation, GENERIC_BUSINESS_SAVE_ERROR } from '../businessCheckErrors';

test('mapBusinessCheckViolation: businesses_late_fee_custom_tiers_required_check diterjemahkan jelas', () => {
  const msg = mapBusinessCheckViolation(
    'new row for relation "businesses" violates check constraint "businesses_late_fee_custom_tiers_required_check"',
  );
  assert.match(msg, /Mode "Atur sendiri"/);
  assert.doesNotMatch(msg, /violates check constraint/);
});

test('mapBusinessCheckViolation: businesses_late_fee_per_hour_required_check diterjemahkan jelas', () => {
  const msg = mapBusinessCheckViolation(
    'new row for relation "businesses" violates check constraint "businesses_late_fee_per_hour_required_check"',
  );
  assert.match(msg, /Mode "Per jam"/);
});

test('mapBusinessCheckViolation: businesses_late_fee_mode_check diterjemahkan jelas', () => {
  const msg = mapBusinessCheckViolation(
    'new row for relation "businesses" violates check constraint "businesses_late_fee_mode_check"',
  );
  assert.match(msg, /Cara hitung denda telat/);
});

test('mapBusinessCheckViolation: constraint tidak dikenal -> fallback umum, bukan teks Postgres mentah', () => {
  const msg = mapBusinessCheckViolation(
    'new row for relation "businesses" violates check constraint "businesses_some_future_check"',
  );
  assert.equal(msg, GENERIC_BUSINESS_SAVE_ERROR);
  assert.doesNotMatch(msg, /violates check constraint/);
});
