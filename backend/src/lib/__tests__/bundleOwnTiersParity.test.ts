// Paritas resolveBundleOwnTiers() antara backend (lib/pricing.ts) dan
// frontend (utils/formatters.ts) -- brief Wasup 1 Des 2026, Bagian 5.
// Pola sama pricingParity.test.ts/priceLabelParity.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as backend from '../pricing.js';
import * as frontend from '../../../../frontend/src/utils/formatters.js';
import type { BundleOwnTiersInput } from '../pricing.js';

const cases: { label: string; input: BundleOwnTiersInput }[] = [
  { label: 'Camp A: semua h2..extra null', input: { price_per_day: 90_000, day2_rate: null, day3_rate: null, day4_rate: null, day5_rate: null, extra_day_rate: null } },
  { label: '0 eksplisit tetap 0', input: { price_per_day: 90_000, day2_rate: 0, day3_rate: null, day4_rate: null, day5_rate: null, extra_day_rate: null } },
  { label: 'campuran null/0/positif', input: { price_per_day: 50_000, day2_rate: null, day3_rate: 0, day4_rate: null, day5_rate: 20_000, extra_day_rate: null } },
  { label: 'price_per_day null', input: { price_per_day: null, day2_rate: null, day3_rate: null, day4_rate: null, day5_rate: null, extra_day_rate: null } },
  { label: 'semua terisi penuh', input: { price_per_day: 12_555, day2_rate: 11_000, day3_rate: 9_500, day4_rate: 9_500, day5_rate: 8_000, extra_day_rate: 6_000 } },
];

for (const c of cases) {
  test(`resolveBundleOwnTiers backend vs frontend: ${c.label}`, () => {
    assert.deepEqual(backend.resolveBundleOwnTiers(c.input), frontend.resolveBundleOwnTiers(c.input));
  });
}
