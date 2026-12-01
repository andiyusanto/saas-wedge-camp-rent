// Gelombang 2 Bagian B (Google Maps, brief 1 Des 2026) — baris "Lokasi:"
// di struk WA HANYA tampil kalau ReceiptData.mapsUrl diisi (caller yang
// memutuskan nilainya, sesuai toggle show_maps_on_receipt + maps_url).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWhatsAppReceipt } from '../formatters.js';
import type { ReceiptData, ReceiptItem } from '../formatters.js';

function item(overrides: Partial<ReceiptItem>): ReceiptItem {
  return { name: 'Tenda Dome', quantity: 1, price_per_day: 20_000, subtotal: 20_000, ...overrides };
}

function receipt(overrides: Partial<ReceiptData>): ReceiptData {
  return {
    bookingNumber: 'SWL-001',
    customerName: 'Budi',
    customerPhone: '081234567890',
    startDate: '2026-11-20',
    endDate: '2026-11-21',
    items: [item({})],
    saleItems: [],
    totalPrice: 20_000,
    dpPaid: 10_000,
    depositType: null,
    depositNote: null,
    depositStatus: null,
    status: 'aktif',
    fines: [],
    businessName: 'Sewalog Demo',
    businessAddress: 'Jl. Contoh No. 1',
    businessLogoUrl: null,
    rentalDayMode: 'per_hari_kalender',
    returnDeadlineTime: null,
    returnDeadlineNextDay: null,
    ...overrides,
  };
}

test('generateWhatsAppReceipt: mapsUrl diisi -> baris Lokasi tampil', () => {
  const text = generateWhatsAppReceipt(receipt({ mapsUrl: 'https://maps.app.goo.gl/abc123' }));
  assert.match(text, /Lokasi: https:\/\/maps\.app\.goo\.gl\/abc123/);
});

test('generateWhatsAppReceipt: mapsUrl kosong/undefined -> tidak ada baris Lokasi (regresi)', () => {
  const text1 = generateWhatsAppReceipt(receipt({}));
  assert.doesNotMatch(text1, /Lokasi:/);
  const text2 = generateWhatsAppReceipt(receipt({ mapsUrl: null }));
  assert.doesNotMatch(text2, /Lokasi:/);
});
