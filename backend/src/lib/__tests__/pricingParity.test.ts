// Parita rumus harga paket antara backend (lib/pricing.ts) dan frontend
// (utils/formatters.ts) -- Paket Alat Tahap 2, catatan koordinator 16 Nov
// 2026 ("buat test PARITAS dengan fixture angka yang sama di test
// frontend dan backend"). Dua file itu TIDAK bisa saling import secara
// normal (beda package/workspace), tapi tsx bisa resolve import relatif
// lintas folder langsung dari sumber TS-nya -- test ini sengaja
// mengimpor KEDUA salinan dan membandingkan hasilnya byte-demi-byte,
// supaya drift ketahuan di sini, bukan cuma lewat dua suite test yang
// terpisah tanpa saling bandingkan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as backend from '../pricing.js';
import * as frontend from '../../../../frontend/src/utils/formatters.js';
import type { ItemDayRates, BundleComponent } from '../pricing.js';

const tendaOdd: ItemDayRates = {
  price_per_day: 12_555,
  day2_rate: 12_555,
  day3_rate: 12_555,
  day4_rate: 12_555,
  day5_rate: 12_555,
  extra_day_rate: 12_555,
};

const matrasRates: ItemDayRates = {
  price_per_day: 7_777,
  day2_rate: 7_000,
  day3_rate: 6_500,
  day4_rate: 6_500,
  day5_rate: 6_500,
  extra_day_rate: 6_000,
};

test('combinedComponentRates: backend dan frontend identik', () => {
  const components: BundleComponent[] = [
    { item_id: 'tenda', quantityPerBundle: 1, catalogRates: tendaOdd },
    { item_id: 'matras', quantityPerBundle: 2, catalogRates: matrasRates },
  ];
  assert.deepEqual(backend.combinedComponentRates(components), frontend.combinedComponentRates(components));
});

test('applyBundleDiscount persen pada tarif ganjil Rp12.555: backend dan frontend identik', () => {
  const rates = backend.combinedComponentRates([{ item_id: 'tenda', quantityPerBundle: 1, catalogRates: tendaOdd }]);
  const b = backend.applyBundleDiscount(rates, 'percent', 10);
  const f = frontend.applyBundleDiscount(rates, 'percent', 10);
  assert.deepEqual(b, f);
  assert.equal(b.price_per_day, 11_300); // 12555 * 0.9 = 11299.5 -> round 11300
});

test('applyBundleDiscount nominal Rp12.555: backend dan frontend identik', () => {
  const rates: ItemDayRates = { price_per_day: 50_000, day2_rate: 50_000, day3_rate: 50_000, day4_rate: 50_000, day5_rate: 50_000, extra_day_rate: 50_000 };
  const b = backend.applyBundleDiscount(rates, 'nominal', 12_555);
  const f = frontend.applyBundleDiscount(rates, 'nominal', 12_555);
  assert.deepEqual(b, f);
  assert.equal(b.price_per_day, 37_445);
});

test('allocateBundlePrice tarif ganjil + potongan: backend dan frontend identik, jumlah persis total', () => {
  const components: BundleComponent[] = [
    { item_id: 'tenda', quantityPerBundle: 1, catalogRates: tendaOdd },
    { item_id: 'matras', quantityPerBundle: 2, catalogRates: matrasRates },
  ];
  const combined = backend.combinedComponentRates(components);
  const discounted = backend.applyBundleDiscount(combined, 'percent', 10);
  const days = 3;
  const totalPerInstance = backend.computeItemRentalPrice(discounted, days);

  const allocatedBackend = backend.allocateBundlePrice(components, totalPerInstance, days);
  const allocatedFrontend = frontend.allocateBundlePrice(components, totalPerInstance, days);

  assert.deepEqual(allocatedBackend, allocatedFrontend);
  const sum = allocatedBackend.reduce((a, c) => a + c.subtotalPerInstance, 0);
  assert.equal(sum, totalPerInstance);
});

test('allocateBundlePrice semua komponen Rp0: backend dan frontend identik (bagi rata)', () => {
  const zero: ItemDayRates = { price_per_day: 0, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 };
  const components: BundleComponent[] = [
    { item_id: 'a', quantityPerBundle: 1, catalogRates: zero },
    { item_id: 'b', quantityPerBundle: 1, catalogRates: zero },
    { item_id: 'c', quantityPerBundle: 1, catalogRates: zero },
  ];
  const b = backend.allocateBundlePrice(components, 100, 1);
  const f = frontend.allocateBundlePrice(components, 100, 1);
  assert.deepEqual(b, f);
});

test('computeItemRentalPrice tarif ganjil 3 hari: backend dan frontend identik', () => {
  assert.equal(backend.computeItemRentalPrice(tendaOdd, 3), frontend.computeItemRentalPrice(tendaOdd, 3));
  assert.equal(backend.computeItemRentalPrice(tendaOdd, 3), 37_665);
});

// ============================================================
// Pelanggan + Member/Diskon (brief 23 Nov 2026, migration 073) --
// backend.applyDiscountPercentToBruto() (dipakai Perpanjang/Ubah Jadwal/
// Ubah Alat merecompute total) vs frontend.computeDiscountAmount()
// (dipakai pratinjau di NewBookingModal.tsx sebelum submit) HARUS selalu
// sepakat soal NOMINAL diskon -- bentuknya beda (satu mengembalikan net,
// satu mengembalikan nominal), jadi dibandingkan lewat bruto-net.
// ============================================================

function backendDiscountAmount(bruto: number, percent: number | null): number {
  return bruto - backend.applyDiscountPercentToBruto(bruto, percent);
}

const discountParityCases: { bruto: number; percent: number; label: string }[] = [
  { bruto: 100_000, percent: 10, label: 'kasus dasar' },
  { bruto: 2_001, percent: 50, label: 'pembulatan .5 (1000.5 -> 1001)' },
  { bruto: 500_000, percent: 0, label: 'persen 0' },
  { bruto: 500_000, percent: 100, label: 'persen 100' },
  { bruto: 0, percent: 15, label: 'bruto 0' },
  { bruto: 333_333, percent: 33, label: 'angka ganjil' },
];

for (const { bruto, percent, label } of discountParityCases) {
  test(`parity diskon (${label}): backend.applyDiscountPercentToBruto vs frontend.computeDiscountAmount sepakat`, () => {
    const backendAmount = backendDiscountAmount(bruto, percent);
    const frontendAmount = frontend.computeDiscountAmount(bruto, 0, percent, false);
    assert.equal(backendAmount, frontendAmount, `bruto=${bruto} percent=${percent}`);
  });
}

test('parity diskon: toggle barang jual -- frontend.computeDiscountAmount(bruto, saleBruto, persen, true) vs backend dihitung manual dari (bruto+saleBruto)', () => {
  const bruto = 80_000;
  const saleBruto = 20_000;
  const percent = 10;
  const frontendAmount = frontend.computeDiscountAmount(bruto, saleBruto, percent, true);
  const backendAmount = backendDiscountAmount(bruto + saleBruto, percent);
  assert.equal(frontendAmount, backendAmount);
});

// Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- koreksi
// koordinator poin 4: test paritas percent_capped+gabung (basis = bruto
// - diskon member) dan nominal yang melebihi basis (clip ke basis).
const voucherParityCases: {
  label: string;
  bruto: number;
  memberDiscount: number;
  combine: boolean;
  type: backend.VoucherType;
  value: number;
  cap: number | null;
}[] = [
  { label: 'percent_capped + gabung, cap lebih kecil dari persen mentah', bruto: 100_000, memberDiscount: 20_000, combine: true, type: 'percent_capped', value: 50, cap: 10_000 },
  { label: 'percent_capped + gabung, cap tidak kena', bruto: 100_000, memberDiscount: 20_000, combine: true, type: 'percent_capped', value: 10, cap: 50_000 },
  { label: 'nominal melebihi basis (clip ke basis), tidak gabung', bruto: 15_000, memberDiscount: 0, combine: false, type: 'nominal', value: 50_000, cap: null },
  { label: 'nominal melebihi sisa setelah member (clip), gabung', bruto: 100_000, memberDiscount: 90_000, combine: true, type: 'nominal', value: 50_000, cap: null },
  { label: 'percent biasa, tidak gabung', bruto: 333_333, memberDiscount: 0, combine: false, type: 'percent', value: 15, cap: null },
];

for (const c of voucherParityCases) {
  test(`parity voucher (${c.label}): backend vs frontend sepakat`, () => {
    const backendAmount = backend.computeVoucherDiscountAmount(c.bruto, c.memberDiscount, c.combine, c.type, c.value, c.cap);
    const frontendAmount = frontend.computeVoucherDiscountAmount(c.bruto, c.memberDiscount, c.combine, c.type, c.value, c.cap);
    assert.equal(backendAmount, frontendAmount, JSON.stringify(c));
  });
}

test('voucher percent_capped + gabung: basis sisa setelah diskon member, cap diterapkan', () => {
  // bruto 100rb, diskon member 20rb -> sisa 80rb. voucher 50% dari sisa = 40rb, cap 10rb -> 10rb.
  assert.equal(backend.computeVoucherDiscountAmount(100_000, 20_000, true, 'percent_capped', 50, 10_000), 10_000);
});

test('voucher nominal melebihi basis diklem (clip), bukan negatif setelahnya', () => {
  assert.equal(backend.computeVoucherDiscountAmount(15_000, 0, false, 'nominal', 50_000, null), 15_000);
});

test('parity potongan manual: backend.computeManualDiscountAmount vs frontend.computeManualDiscountAmount', () => {
  const cases: Array<[number, number, number, number]> = [
    [100_000, 0, 0, 20_000],
    [100_000, 20_000, 10_000, 50_000], // sisa 70rb, 50rb masih di bawahnya
    [100_000, 50_000, 60_000, 10_000], // member+voucher sudah >= bruto, sisa 0
    [12_555, 0, 0, 5_000],
    [100_000, 0, 0, -5_000], // negatif diklem ke 0
  ];
  for (const [brutoBase, member, voucher, requested] of cases) {
    const backendAmount = backend.computeManualDiscountAmount(brutoBase, member, voucher, requested);
    const frontendAmount = frontend.computeManualDiscountAmount(brutoBase, member, voucher, requested);
    assert.equal(backendAmount, frontendAmount, `beda untuk ${JSON.stringify([brutoBase, member, voucher, requested])}`);
  }
});

test('potongan manual diklem ke sisa setelah member+voucher, tidak pernah melebihi brutoBase gabungan', () => {
  // bruto 100rb, member 20rb + voucher 10rb -> sisa 70rb; minta 50rb, masih di bawah sisa -> 50rb apa adanya.
  assert.equal(backend.computeManualDiscountAmount(100_000, 20_000, 10_000, 50_000), 50_000);
  // sisa cuma 30rb (100rb - 20rb - 10rb) -- minta 50rb, diklem ke 30rb.
  assert.equal(backend.computeManualDiscountAmount(100_000, 20_000, 10_000, 90_000), 70_000);
  assert.equal(backend.computeManualDiscountAmount(100_000, 50_000, 60_000, 10_000), 0);
  assert.equal(backend.computeManualDiscountAmount(100_000, 0, 0, -5_000), 0);
});
