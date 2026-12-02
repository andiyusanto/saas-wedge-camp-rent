// Unit test Barang Jual di Pesanan Online (Gelombang 4 bagian 1, brief
// 3 Des 2026) — validateSaleItemRows/mergeDuplicateSaleItems, murni
// tanpa Express/Supabase, pola persis bundleBookingRequest.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSaleItemRows, mergeDuplicateSaleItems, MAX_SALE_ITEMS_PER_REQUEST } from '../saleItemBookingRequest.js';

const SALE_A = '11111111-1111-1111-1111-111111111111';
const SALE_B = '22222222-2222-2222-2222-222222222222';

test('validateSaleItemRows: menerima baris valid', () => {
  const result = validateSaleItemRows([{ sale_item_id: SALE_A, quantity: 2 }]);
  assert.deepEqual(result, [{ sale_item_id: SALE_A, quantity: 2 }]);
});

test('validateSaleItemRows: undefined/null dianggap array kosong (barang jual opsional)', () => {
  assert.deepEqual(validateSaleItemRows(undefined), []);
  assert.deepEqual(validateSaleItemRows(null), []);
});

test('validateSaleItemRows: array kosong eksplisit tetap valid', () => {
  assert.deepEqual(validateSaleItemRows([]), []);
});

test('validateSaleItemRows: menolak bukan array', () => {
  assert.equal(validateSaleItemRows('oops'), null);
  assert.equal(validateSaleItemRows({ sale_item_id: SALE_A, quantity: 1 }), null);
});

test('validateSaleItemRows: menolak sale_item_id bukan UUID', () => {
  assert.equal(validateSaleItemRows([{ sale_item_id: 'not-a-uuid', quantity: 1 }]), null);
});

test('validateSaleItemRows: menolak quantity di luar 1-10', () => {
  assert.equal(validateSaleItemRows([{ sale_item_id: SALE_A, quantity: 0 }]), null);
  assert.equal(validateSaleItemRows([{ sale_item_id: SALE_A, quantity: 11 }]), null);
  assert.equal(validateSaleItemRows([{ sale_item_id: SALE_A, quantity: 2.5 }]), null);
});

test('validateSaleItemRows: menolak lebih dari 10 baris', () => {
  const rows = Array.from({ length: MAX_SALE_ITEMS_PER_REQUEST + 1 }, () => ({ sale_item_id: SALE_A, quantity: 1 }));
  assert.equal(validateSaleItemRows(rows), null);
});

test('validateSaleItemRows: tepat 10 baris masih diterima', () => {
  const rows = Array.from({ length: MAX_SALE_ITEMS_PER_REQUEST }, () => ({ sale_item_id: SALE_A, quantity: 1 }));
  const result = validateSaleItemRows(rows);
  assert.equal(result?.length, 10);
});

test('mergeDuplicateSaleItems: menjumlahkan quantity sale_item_id yang sama', () => {
  const merged = mergeDuplicateSaleItems([
    { sale_item_id: SALE_A, quantity: 3 },
    { sale_item_id: SALE_A, quantity: 2 },
    { sale_item_id: SALE_B, quantity: 1 },
  ]);
  assert.deepEqual(
    merged.sort((a, b) => a.sale_item_id.localeCompare(b.sale_item_id)),
    [
      { sale_item_id: SALE_A, quantity: 5 },
      { sale_item_id: SALE_B, quantity: 1 },
    ],
  );
});

test('mergeDuplicateSaleItems: array kosong tetap array kosong', () => {
  assert.deepEqual(mergeDuplicateSaleItems([]), []);
});
