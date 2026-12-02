// Unit test Jual Cepat (brief 1 Des 2026) -- generateSaleWhatsAppReceipt()
// struk terpisah dari sewa ("NOTA PENJUALAN"), tanpa tanggal sewa/
// jaminan/status sewa sama sekali.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSaleWhatsAppReceipt, saleReceiptPaymentLabel } from '../formatters.js';
import type { SaleReceiptData } from '../formatters.js';

function sale(overrides: Partial<SaleReceiptData>): SaleReceiptData {
  return {
    saleNumber: 'JL-20261201-01',
    customerName: '',
    customerPhone: null,
    lines: [{ name: 'Baterai AA', quantity: 2, unitPrice: 5_000, subtotal: 10_000 }],
    paymentMethod: 'tunai',
    totalPrice: 10_000,
    status: 'selesai',
    businessName: 'Demo Rental',
    createdAt: '2026-12-01',
    ...overrides,
  };
}

test('generateSaleWhatsAppReceipt: judul NOTA PENJUALAN, bukan NOTA SEWA', () => {
  const text = generateSaleWhatsAppReceipt(sale({}));
  assert.match(text, /NOTA PENJUALAN/);
  assert.doesNotMatch(text, /NOTA SEWA/);
});

test('generateSaleWhatsAppReceipt: tanpa pelanggan terisi -> "Pembeli umum"', () => {
  const text = generateSaleWhatsAppReceipt(sale({ customerName: '' }));
  assert.match(text, /Pembeli umum/);
});

test('generateSaleWhatsAppReceipt: pelanggan terisi -> nama tampil, bukan "Pembeli umum"', () => {
  const text = generateSaleWhatsAppReceipt(sale({ customerName: 'Budi', customerPhone: '08123' }));
  assert.match(text, /Budi/);
  assert.match(text, /08123/);
  assert.doesNotMatch(text, /Pembeli umum/);
});

test('generateSaleWhatsAppReceipt: total benar, cara bayar tampil label Indonesia', () => {
  const text = generateSaleWhatsAppReceipt(sale({ paymentMethod: 'qris', totalPrice: 10_000 }));
  assert.match(text, /QRIS/);
  assert.match(text, /10\.000/);
});

test('generateSaleWhatsAppReceipt: dibatalkan -> ada penanda eksplisit', () => {
  const text = generateSaleWhatsAppReceipt(sale({ status: 'dibatalkan' }));
  assert.match(text, /SUDAH DIBATALKAN/);
});

test('generateSaleWhatsAppReceipt: selesai -> tanpa penanda dibatalkan', () => {
  const text = generateSaleWhatsAppReceipt(sale({ status: 'selesai' }));
  assert.doesNotMatch(text, /DIBATALKAN/);
});

test('generateSaleWhatsAppReceipt: isReprint -> label SALINAN tampil', () => {
  const text = generateSaleWhatsAppReceipt(sale({ isReprint: true, reprintedAt: '2026-12-05' }));
  assert.match(text, /SALINAN/);
});

test('generateSaleWhatsAppReceipt: tanpa isReprint -> tidak ada label SALINAN (regresi)', () => {
  const text = generateSaleWhatsAppReceipt(sale({}));
  assert.doesNotMatch(text, /SALINAN/);
});

test('generateSaleWhatsAppReceipt: beberapa baris jasa+barang tampil semua', () => {
  const text = generateSaleWhatsAppReceipt(
    sale({
      lines: [
        { name: 'Baterai AA', quantity: 2, unitPrice: 5_000, subtotal: 10_000 },
        { name: 'Jasa Cuci Tenda', quantity: 1, unitPrice: 20_000, subtotal: 20_000 },
      ],
      totalPrice: 30_000,
    }),
  );
  assert.match(text, /Baterai AA/);
  assert.match(text, /Jasa Cuci Tenda/);
  assert.match(text, /30\.000/);
});

// Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) --
// serviceOrder null = regresi, tampilan persis seperti sebelumnya.
test('generateSaleWhatsAppReceipt: order jasa -> judul TANDA TERIMA JASA + janji selesai + catatan', () => {
  const text = generateSaleWhatsAppReceipt(
    sale({
      paymentMethod: null,
      serviceOrder: { dueDate: '2026-12-10', dueTime: '14:00', itemNote: 'Tenda biru, zipper macet', workStatus: 'dikerjakan', isPaid: false },
    }),
  );
  assert.match(text, /TANDA TERIMA JASA/);
  assert.doesNotMatch(text, /NOTA PENJUALAN/);
  assert.match(text, /Janji selesai/);
  assert.match(text, /14:00/);
  assert.match(text, /zipper macet/);
  assert.match(text, /Bayar saat ambil/);
});

test('generateSaleWhatsAppReceipt: penjualan biasa (bukan order jasa) -> judul NOTA PENJUALAN, tanpa Janji selesai (regresi)', () => {
  const text = generateSaleWhatsAppReceipt(sale({}));
  assert.match(text, /NOTA PENJUALAN/);
  assert.doesNotMatch(text, /Janji selesai/);
});

test('saleReceiptPaymentLabel: payment_method terisi -> label Indonesia', () => {
  assert.equal(saleReceiptPaymentLabel(sale({ paymentMethod: 'transfer' })), 'Transfer');
});

test('saleReceiptPaymentLabel: null + order jasa belum lunas -> "Bayar saat ambil"', () => {
  const label = saleReceiptPaymentLabel(
    sale({ paymentMethod: null, serviceOrder: { dueDate: '2026-12-10', dueTime: null, itemNote: null, workStatus: 'siap_diambil', isPaid: false } }),
  );
  assert.equal(label, 'Bayar saat ambil');
});

test('saleReceiptPaymentLabel: null tanpa order jasa -> "-" (fallback aman)', () => {
  assert.equal(saleReceiptPaymentLabel(sale({ paymentMethod: null })), '-');
});
