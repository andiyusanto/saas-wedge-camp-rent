// Unit test Bagian 5 brief Wasup (1 Des 2026): bug paket "Harga sendiri"
// -- kosong (null) harus mewarisi tingkat sebelumnya, BUKAN dianggap
// Rp0. Paritas dengan backend diuji terpisah di
// backend/src/lib/__tests__/bundleOwnTiersParity.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBundleOwnTiers, computeItemRentalPrice } from '../formatters.js';

test('Camp A: 90.000, h2..extra semuanya null -> 2 hari = 180.000 (bukan 90.000)', () => {
  const resolved = resolveBundleOwnTiers({
    price_per_day: 90_000,
    day2_rate: null,
    day3_rate: null,
    day4_rate: null,
    day5_rate: null,
    extra_day_rate: null,
  });
  assert.deepEqual(resolved, {
    price_per_day: 90_000,
    day2_rate: 90_000,
    day3_rate: 90_000,
    day4_rate: 90_000,
    day5_rate: 90_000,
    extra_day_rate: 90_000,
  });
  assert.equal(computeItemRentalPrice(resolved, 2), 180_000);
});

test('0 eksplisit TETAP 0 (tidak ikut warisan)', () => {
  const resolved = resolveBundleOwnTiers({
    price_per_day: 90_000,
    day2_rate: 0,
    day3_rate: null,
    day4_rate: null,
    day5_rate: null,
    extra_day_rate: null,
  });
  assert.equal(resolved.day2_rate, 0);
  assert.equal(resolved.day3_rate, 0, 'day3 kosong mewarisi day2 YANG SUDAH 0, bukan day1');
  assert.equal(resolved.extra_day_rate, 0);
});

test('Campuran: null, 0, dan positif', () => {
  const resolved = resolveBundleOwnTiers({
    price_per_day: 50_000,
    day2_rate: null, // -> 50.000 (warisan hari 1)
    day3_rate: 0, // eksplisit gratis
    day4_rate: null, // -> 0 (warisan hari 3)
    day5_rate: 20_000, // eksplisit
    extra_day_rate: null, // -> 20.000 (warisan hari 5)
  });
  assert.deepEqual(resolved, {
    price_per_day: 50_000,
    day2_rate: 50_000,
    day3_rate: 0,
    day4_rate: 0,
    day5_rate: 20_000,
    extra_day_rate: 20_000,
  });
});

test('price_per_day null (belum pernah diisi, mis. form baru) -> dianggap 0, bukan error', () => {
  const resolved = resolveBundleOwnTiers({
    price_per_day: null,
    day2_rate: null,
    day3_rate: null,
    day4_rate: null,
    day5_rate: null,
    extra_day_rate: null,
  });
  assert.equal(resolved.price_per_day, 0);
  assert.equal(resolved.extra_day_rate, 0);
});
