// Unit test derivePriceLabel() (brief Wasup 1 Des 2026, Bagian 1) --
// paritas dengan backend diuji terpisah di
// backend/src/lib/__tests__/priceLabelParity.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { derivePriceLabel, computeItemRentalPrice } from '../formatters.js';
import type { ItemDayRates } from '../formatters.js';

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

test('flat/bertingkat normal (day2_rate != 0): kind flat, tampilan tidak berubah', () => {
  assert.deepEqual(derivePriceLabel(tiers({}), null), { kind: 'flat' });
  const bertingkat = tiers({ price_per_day: 15_000, day2_rate: 13_000, day3_rate: 13_000, day4_rate: 13_000, day5_rate: 10_000, extra_day_rate: 10_000 });
  assert.deepEqual(derivePriceLabel(bertingkat, null), { kind: 'flat' });
});

test('Wasup saat ini (min=1): N=2 terdeteksi, extraRate null (tarif setelah N tidak rata/naik)', () => {
  const wasup = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 15_000, day5_rate: 22_500, extra_day_rate: 30_000 });
  const info = derivePriceLabel(wasup, 1);
  assert.equal(info.kind, 'package');
  if (info.kind === 'package') {
    assert.equal(info.days, 2);
    assert.equal(info.totalForDays, computeItemRentalPrice(wasup, 2));
    assert.equal(info.extraRate, null, 'tarif setelah N2 (7.500/15.000/22.500/30.000) tidak rata -- tidak boleh tampilkan satu angka menyesatkan');
  }
});

test('min_rental_days=1 TIDAK memaksa N=1 (cabang >=2 di detectPackageDaysFromTiers tidak terpakai)', () => {
  // day2..extra semuanya 0 kecuali day3 -- kalau min=1 "dipaksakan" jadi N,
  // hasilnya N=1 (salah, brief eksplisit melarang ini).
  const t = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 7_500, day5_rate: 7_500, extra_day_rate: 7_500 });
  const info = derivePriceLabel(t, 1);
  assert.equal(info.kind, 'package');
  if (info.kind === 'package') assert.notEqual(info.days, 1);
});

test('paket normal N=3, lanjutan rata (brief): label "N hari" + extra rate tampil', () => {
  const t = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 0, day4_rate: 5_000, day5_rate: 5_000, extra_day_rate: 5_000 });
  const info = derivePriceLabel(t, null);
  assert.deepEqual(info, { kind: 'package', days: 3, totalForDays: computeItemRentalPrice(t, 3), extraRate: 5_000 });
});

test('"Rp X/hari untuk sewa panjang" tidak pernah tampil kalau X=0 -- diwakili extraRate=null saat firstAfter=0', () => {
  const t = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 });
  const info = derivePriceLabel(t, null);
  assert.equal(info.kind, 'ambiguous', 'semua 0 tanpa min_rental_days>=2 ATAU extra_day_rate -- panjang paket tidak diketahui');
});

test('pola ambigu (semua 0, tanpa min_rental_days>=2): kind ambiguous -- label netral "/ sewa" (dirender pemanggil)', () => {
  const t = tiers({ price_per_day: 10_000, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 });
  assert.deepEqual(derivePriceLabel(t, null), { kind: 'ambiguous' });
});

// ===== Tabel tambahan koreksi koordinator (1 Des 2026) =====

test('min=3, tarif 0/7.500/7.500/7.500/7.500: N=3 (dari min, bukan dari seq), total 3 hari, extraRate 7.500', () => {
  const t = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 7_500, day5_rate: 7_500, extra_day_rate: 7_500 });
  const info = derivePriceLabel(t, 3);
  assert.deepEqual(info, { kind: 'package', days: 3, totalForDays: computeItemRentalPrice(t, 3), extraRate: 7_500 });
});

test('min=2, tarif 0/0/5.000/5.000/5.000: N=2 (dari min), TAPI day3 juga 0 -- extraRate null (tidak rata, day3≠day4)', () => {
  const t = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 0, day4_rate: 5_000, day5_rate: 5_000, extra_day_rate: 5_000 });
  const info = derivePriceLabel(t, 2);
  assert.equal(info.kind, 'package');
  if (info.kind === 'package') {
    assert.equal(info.days, 2);
    assert.equal(info.extraRate, null, 'day3(0) != day4(5.000) -- tidak rata, jangan tampilkan angka menyesatkan');
  }
});

test('min=2, semua nol: N=2 (dari min), label "/ 2 hari" tanpa extra line', () => {
  const t = tiers({ price_per_day: 10_000, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 });
  const info = derivePriceLabel(t, 2);
  assert.deepEqual(info, { kind: 'package', days: 2, totalForDays: computeItemRentalPrice(t, 2), extraRate: null });
});

test('per_malam tidak mengubah apa pun di sini -- derivePriceLabel tidak menerima mode sama sekali (murni tarif+min)', () => {
  const t = tiers({});
  assert.deepEqual(derivePriceLabel(t, null), { kind: 'flat' });
});
