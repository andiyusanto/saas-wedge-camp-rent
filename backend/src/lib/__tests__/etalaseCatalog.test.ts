import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEtalaseCatalogEmpty } from '../etalaseCatalog.js';

test('kosong total -- semua nol', () => {
  assert.equal(isEtalaseCatalogEmpty({ itemsCount: 0, bundlesCount: 0, saleItemsCount: 0 }), true);
});

test('berisi -- ada minimal 1 alat aktif', () => {
  assert.equal(isEtalaseCatalogEmpty({ itemsCount: 1, bundlesCount: 0, saleItemsCount: 0 }), false);
});

test('berisi -- ada minimal 1 paket aktif, tanpa alat satuan', () => {
  assert.equal(isEtalaseCatalogEmpty({ itemsCount: 0, bundlesCount: 1, saleItemsCount: 0 }), false);
});

test('berisi -- ada minimal 1 barang jual aktif, tanpa alat/paket', () => {
  assert.equal(isEtalaseCatalogEmpty({ itemsCount: 0, bundlesCount: 0, saleItemsCount: 1 }), false);
});

test('berisi -- kombinasi ketiganya', () => {
  assert.equal(isEtalaseCatalogEmpty({ itemsCount: 2, bundlesCount: 1, saleItemsCount: 3 }), false);
});

test('nilai negatif (seharusnya tidak pernah terjadi) tetap dianggap tidak ada isi', () => {
  assert.equal(isEtalaseCatalogEmpty({ itemsCount: -1, bundlesCount: 0, saleItemsCount: 0 }), true);
});
