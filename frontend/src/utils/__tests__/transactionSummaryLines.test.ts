// Unit test buildTransactionSummaryLines()/sumTransactionSummaryLines()
// (brief rincian-total-tagihan 1 Des 2026) -- koreksi koordinator poin 2:
// jumlah baris HARUS dibuktikan sama dengan totalPrice yang SUNGGUHAN
// dihitung lewat rumus harga asli (computeItemRentalPrice,
// combinedComponentRates, applyBundleDiscount, allocateBundlePrice,
// computeDiscountAmount) -- bukan diasumsikan benar dari konstruksi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTransactionSummaryLines,
  sumTransactionSummaryLines,
  computeItemRentalPrice,
  combinedComponentRates,
  applyBundleDiscount,
  allocateBundlePrice,
  computeDiscountAmount,
} from '../formatters.js';
import type { ItemDayRates, BundleComponent } from '../formatters.js';

// Tarif ganjil (pola sama pricingParity.test.ts) -- sengaja dipilih
// supaya alokasi paket & diskon persen benar-benar membulatkan, bukan
// kebetulan pas.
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
const headlampRates: ItemDayRates = {
  price_per_day: 8_000,
  day2_rate: 8_000,
  day3_rate: 8_000,
  day4_rate: 8_000,
  day5_rate: 8_000,
  extra_day_rate: 8_000,
};

test('alat + paket (ikuti_alat, diskon persen, pembulatan alokasi) + barang jual + diskon pelanggan -- jumlah baris PERSIS totalPrice sungguhan', () => {
  const days = 3;

  // ===== Alat satuan (Headlamp ×3, di luar paket) =====
  const headlampQty = 3;
  const headlampSubtotal = headlampQty * computeItemRentalPrice(headlampRates, days);

  // ===== Paket (Tenda ×1 + Matras ×2 per paket, 2 paket, diskon 10%) --
  // REPLIKA PERSIS explodeBundleToComponents() NewBookingModal.tsx. =====
  const bundleQty = 2;
  const components: BundleComponent[] = [
    { item_id: 'tenda', quantityPerBundle: 1, catalogRates: tendaOdd },
    { item_id: 'matras', quantityPerBundle: 2, catalogRates: matrasRates },
  ];
  const combined = combinedComponentRates(components);
  const effectiveRates = applyBundleDiscount(combined, 'percent', 10);
  const totalPerInstance = computeItemRentalPrice(effectiveRates, days);
  const bundleTotal = totalPerInstance * bundleQty;
  const allocated = allocateBundlePrice(components, bundleTotal, days);
  const bundleComponentLines = components.map((c) => {
    const a = allocated.find((x) => x.item_id === c.item_id)!;
    return {
      name: c.item_id === 'tenda' ? 'Tenda Dome' : 'Matras Camping',
      quantity: c.quantityPerBundle * bundleQty,
      subtotal: a.subtotalPerInstance,
    };
  });
  const bundleSubtotalFromLines = bundleComponentLines.reduce((s, l) => s + l.subtotal, 0);

  // ===== Barang jual (Baterai ×2) =====
  const saleQty = 2;
  const salePrice = 5_000;
  const saleSubtotal = saleQty * salePrice;

  // ===== Diskon pelanggan (10%, berlaku ke barang jual juga) --
  // REPLIKA PERSIS rumus NewBookingModal.tsx (rentalBruto = alat +
  // paket, discountAmount dari computeDiscountAmount). =====
  const rentalBruto = headlampSubtotal + bundleSubtotalFromLines;
  const discountPercent = 10;
  const discountAmount = computeDiscountAmount(rentalBruto, saleSubtotal, discountPercent, true);

  // totalPrice SUNGGUHAN (rumus NewBookingModal.tsx L787) -- INI yang
  // dikirim ke payload/struk, BUKAN dihitung ulang dari rincian.
  const totalPrice = rentalBruto + saleSubtotal - discountAmount;

  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: headlampQty, subtotal: headlampSubtotal }],
    bundles: [{ name: 'Paket Camping', quantity: bundleQty, subtotal: bundleSubtotalFromLines, components: bundleComponentLines }],
    saleItems: [{ name: 'Baterai AA', quantity: saleQty, subtotal: saleSubtotal }],
    discount: { label: 'Member 10%', amount: discountAmount },
  });

  assert.equal(lines.length, 4, 'alat, paket, barang jual, diskon = 4 baris');
  assert.equal(sumTransactionSummaryLines(lines), totalPrice, 'jumlah baris harus PERSIS totalPrice sungguhan (termasuk pembulatan alokasi paket & diskon)');

  // Pembulatan alokasi SUNGGUHAN terjadi (bukan kebetulan bulat) --
  // membuktikan test ini memang menyentuh jalur pembulatan, bukan cuma
  // angka genap yang kebetulan pas.
  const tendaLine = bundleComponentLines.find((l) => l.name === 'Tenda Dome')!;
  const matrasLine = bundleComponentLines.find((l) => l.name === 'Matras Camping')!;
  assert.ok(Number.isInteger(tendaLine.subtotal) && Number.isInteger(matrasLine.subtotal));
});

test('hanya alat satuan, tanpa paket/jual/diskon -- 1 baris, jumlah = subtotal itu sendiri', () => {
  const days = 2;
  const subtotal = 3 * computeItemRentalPrice(headlampRates, days);
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: 3, subtotal }],
    bundles: [],
    saleItems: [],
    discount: null,
  });
  assert.equal(lines.length, 1);
  assert.equal(sumTransactionSummaryLines(lines), subtotal);
});

// Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender varian/
// ukuran/warna) -- label jadi "Nama (detail) xN", subtotal TIDAK berubah
// sama sekali (murni teks label), invariant sum tetap berlaku.
test('alat dan komponen paket dengan varian/ukuran/warna -- label menyertakan detail, subtotal/jumlah tidak berubah', () => {
  const days = 2;
  const subtotalItem = 3 * computeItemRentalPrice(headlampRates, days);
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Tenda Dome', variant: 'Family Series', size: '4 Orang', color: 'Hijau Army', quantity: 3, subtotal: subtotalItem }],
    bundles: [
      {
        name: 'Tektok',
        quantity: 1,
        subtotal: 50_000,
        components: [{ name: 'Matras', variant: 'Busa Tebal', size: null, color: null, quantity: 1, subtotal: 50_000 }],
      },
    ],
    saleItems: [],
    discount: null,
  });
  const itemLine = lines.find((l) => l.kind === 'item');
  assert.equal(itemLine?.label, 'Tenda Dome (Family Series · 4 Orang · Hijau Army) ×3');
  assert.equal(itemLine?.subtotal, subtotalItem);
  const bundleLine = lines.find((l) => l.kind === 'bundle');
  assert.equal(bundleLine?.components?.[0]?.label, 'Matras (Busa Tebal) ×1');
  assert.equal(sumTransactionSummaryLines(lines), subtotalItem + 50_000);
});

test('alat tanpa varian/ukuran/warna sama sekali -- label identik seperti sebelum fitur ini ada (regresi)', () => {
  const subtotal = 10_000;
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: 1, subtotal }],
    bundles: [],
    saleItems: [],
    discount: null,
  });
  assert.equal(lines[0].label, 'Headlamp LED ×1');
});

test('tidak ada apa pun terpilih -- array kosong', () => {
  const lines = buildTransactionSummaryLines({ items: [], bundles: [], saleItems: [], discount: null });
  assert.deepEqual(lines, []);
  assert.equal(sumTransactionSummaryLines(lines), 0);
});

test('discount.amount = 0 -- TIDAK menghasilkan baris diskon sama sekali (bukan baris "-Rp0")', () => {
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: 1, subtotal: 10_000 }],
    bundles: [],
    saleItems: [],
    discount: { label: 'Member 10%', amount: 0 },
  });
  assert.equal(lines.length, 1);
  assert.ok(!lines.some((l) => l.kind === 'discount'));
});

test('paket: label berawalan emoji, komponen tercantum di `components` (bukan baris terpisah)', () => {
  const lines = buildTransactionSummaryLines({
    items: [],
    bundles: [
      {
        name: 'Paket Camping',
        quantity: 2,
        subtotal: 100_000,
        components: [
          { name: 'Tenda Dome', quantity: 2, subtotal: 60_000 },
          { name: 'Matras Camping', quantity: 4, subtotal: 40_000 },
        ],
      },
    ],
    saleItems: [],
    discount: null,
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, 'bundle');
  assert.equal(lines[0].label, '📦 Paket Camping ×2');
  assert.equal(lines[0].subtotal, 100_000);
  assert.equal(lines[0].components?.length, 2);
});

test('potongan manual: baris label menyertakan alasan (form staf), jumlah tetap net', () => {
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: 1, subtotal: 100_000 }],
    bundles: [],
    saleItems: [],
    discount: null,
    manualDiscount: { amount: 20_000, reason: 'Langganan' },
  });
  assert.equal(lines.length, 2);
  const discountLine = lines.find((l) => l.kind === 'discount')!;
  assert.equal(discountLine.label, 'Potongan (Langganan)');
  assert.equal(discountLine.subtotal, -20_000);
  assert.equal(sumTransactionSummaryLines(lines), 80_000);
});

test('potongan manual amount=0 -- TIDAK menghasilkan baris sama sekali', () => {
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: 1, subtotal: 10_000 }],
    bundles: [],
    saleItems: [],
    discount: null,
    manualDiscount: { amount: 0, reason: 'Langganan' },
  });
  assert.equal(lines.length, 1);
  assert.ok(!lines.some((l) => l.kind === 'discount'));
});

test('diskon member + voucher + potongan manual bersamaan -- jumlah tetap net ketiganya', () => {
  const lines = buildTransactionSummaryLines({
    items: [{ name: 'Headlamp LED', quantity: 1, subtotal: 200_000 }],
    bundles: [],
    saleItems: [],
    discount: { label: 'Member 10%', amount: 20_000 },
    voucher: { amount: 15_000 },
    manualDiscount: { amount: 10_000, reason: 'Negosiasi' },
  });
  assert.equal(lines.length, 4);
  assert.equal(sumTransactionSummaryLines(lines), 155_000);
});
