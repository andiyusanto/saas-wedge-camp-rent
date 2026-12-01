// Paritas derivePriceLabel() antara backend (lib/pricing.ts) dan
// frontend (utils/formatters.ts) -- brief Wasup 1 Des 2026, Bagian 1.
// Pola sama pricingParity.test.ts: impor KEDUA salinan, bandingkan hasil
// byte-demi-byte untuk fixture yang sama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as backend from '../pricing.js';
import * as frontend from '../../../../frontend/src/utils/formatters.js';
import type { ItemDayRates } from '../pricing.js';

function tiers(overrides: Partial<ItemDayRates>): ItemDayRates {
  return {
    price_per_day: 20_000,
    day2_rate: 20_000,
    day3_rate: 20_000,
    day4_rate: 20_000,
    day5_rate: 20_000,
    extra_day_rate: 20_000,
    ...overrides,
  };
}

const cases: { label: string; tiers: ItemDayRates; min: number | null }[] = [
  { label: 'flat', tiers: tiers({}), min: null },
  { label: 'bertingkat normal', tiers: tiers({ price_per_day: 15_000, day2_rate: 13_000, day3_rate: 13_000, day4_rate: 13_000, day5_rate: 10_000, extra_day_rate: 10_000 }), min: null },
  { label: 'Wasup min=1', tiers: tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 15_000, day5_rate: 22_500, extra_day_rate: 30_000 }), min: 1 },
  { label: 'paket normal N3 rata', tiers: tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 0, day4_rate: 5_000, day5_rate: 5_000, extra_day_rate: 5_000 }), min: null },
  { label: 'ambigu semua nol', tiers: tiers({ price_per_day: 10_000, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 }), min: null },
  { label: 'min=3, 0/7500/7500/7500/7500', tiers: tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 7_500, day5_rate: 7_500, extra_day_rate: 7_500 }), min: 3 },
  { label: 'min=2, 0/0/5000/5000/5000', tiers: tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 0, day4_rate: 5_000, day5_rate: 5_000, extra_day_rate: 5_000 }), min: 2 },
  { label: 'min=2, semua nol', tiers: tiers({ price_per_day: 10_000, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 }), min: 2 },
  { label: 'Gorpcore-style tarif ganjil', tiers: { price_per_day: 25_000, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 375_000 }, min: null },
];

for (const c of cases) {
  test(`derivePriceLabel backend vs frontend: ${c.label}`, () => {
    assert.deepEqual(backend.derivePriceLabel(c.tiers, c.min), frontend.derivePriceLabel(c.tiers, c.min));
  });
}

test('detectPackageDaysFromTiers backend vs frontend identik untuk fixture ganjil', () => {
  const t: ItemDayRates = { price_per_day: 12_555, day2_rate: 0, day3_rate: 0, day4_rate: 6_333, day5_rate: 6_333, extra_day_rate: 6_333 };
  assert.deepEqual(backend.detectPackageDaysFromTiers(t, null), frontend.detectPackageDaysFromTiers(t, null));
});
