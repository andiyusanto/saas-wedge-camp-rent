// Unit test Jual Cepat (brief 1 Des 2026) -- generateSaleWhatsAppReceipt()
// struk terpisah dari sewa ("NOTA PENJUALAN"), tanpa tanggal sewa/
// jaminan/status sewa sama sekali.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSaleWhatsAppReceipt, saleReceiptPaymentLabel, formatSaleReceiptDateTime } from '../formatters.js';
import type { SaleReceiptData } from '../formatters.js';
import { buildThermalSaleReceiptDoc } from '../thermalReceipt.js';
import { buildSaleNotaImageLines } from '../notaImage.js';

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

// Bug 18 Des 2026: struk penjualan sebelumnya memakai
// `createdAt.slice(0,10)` dari timestamp UTC -- penjualan jam 00:00-
// 06:59 WIB (yaitu 17:00-23:59 UTC hari sebelumnya) tercetak tanggal
// KEMARIN. formatSaleReceiptDateTime() menghitung dari zona RENTAL
// (formatDateTimeInTz(), bukan slice string UTC).
test('formatSaleReceiptDateTime: 22:00 UTC -> 05.00 WIB keesokan harinya (bukan tanggal UTC)', () => {
  assert.equal(formatSaleReceiptDateTime('2026-12-17T22:00:00Z', 'Asia/Jakarta'), '18 Des 2026, 05.00 WIB');
});

test('formatSaleReceiptDateTime: zona WITA (+8) -> 06.00 WITA, label WITA', () => {
  assert.equal(formatSaleReceiptDateTime('2026-12-17T22:00:00Z', 'Asia/Makassar'), '18 Des 2026, 06.00 WITA');
});

test('formatSaleReceiptDateTime: timezone null/undefined -> default WIB', () => {
  assert.equal(formatSaleReceiptDateTime('2026-12-17T22:00:00Z', null), '18 Des 2026, 05.00 WIB');
  assert.equal(formatSaleReceiptDateTime('2026-12-17T22:00:00Z', undefined), '18 Des 2026, 05.00 WIB');
});

test('generateSaleWhatsAppReceipt: tanggal+jam WIB tampil, bukan tanggal UTC kemarin', () => {
  const text = generateSaleWhatsAppReceipt(sale({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Jakarta' }));
  assert.match(text, /18 Des 2026, 05\.00 WIB/);
});

test('generateSaleWhatsAppReceipt: zona WITA -> jam+label ikut WITA', () => {
  const text = generateSaleWhatsAppReceipt(sale({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Makassar' }));
  assert.match(text, /18 Des 2026, 06\.00 WITA/);
});

test('buildThermalSaleReceiptDoc: tanggal+jam WIB tampil, tetap dalam 32 kolom (58mm), ASCII-only', () => {
  const doc = buildThermalSaleReceiptDoc(sale({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Jakarta' }), 58);
  const dateLine = doc.textLines.find((l) => l.includes('18 Des 2026'));
  assert.ok(dateLine, 'baris tanggal harus ada di struk thermal');
  assert.match(dateLine!, /05\.00 WIB/);
  for (const line of doc.textLines) {
    assert.ok(line.length <= 32, `baris "${line}" melebihi 32 kolom`);
    for (const ch of line) {
      assert.ok(ch.charCodeAt(0) <= 0x7e, `karakter non-ASCII lolos: ${ch}`);
    }
  }
});

test('buildThermalSaleReceiptDoc: zona WITA tetap dalam 32 kolom', () => {
  const doc = buildThermalSaleReceiptDoc(sale({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Makassar' }), 58);
  const dateLine = doc.textLines.find((l) => l.includes('18 Des 2026'));
  assert.ok(dateLine);
  assert.match(dateLine!, /06\.00 WITA/);
  for (const line of doc.textLines) {
    assert.ok(line.length <= 32, `baris "${line}" melebihi 32 kolom`);
  }
});

test('buildSaleNotaImageLines: meta-row Tanggal pakai tanggal+jam zona rental', () => {
  const { lines } = buildSaleNotaImageLines(sale({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Jakarta' }));
  const metaRow = lines.find((l) => l.kind === 'meta-row') as Extract<(typeof lines)[number], { kind: 'meta-row' }>;
  assert.ok(metaRow);
  assert.equal(metaRow.rightValue, '18 Des 2026, 05.00 WIB');
});

test('buildSaleNotaImageLines: zona WITA ikut berubah', () => {
  const { lines } = buildSaleNotaImageLines(sale({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Makassar' }));
  const metaRow = lines.find((l) => l.kind === 'meta-row') as Extract<(typeof lines)[number], { kind: 'meta-row' }>;
  assert.equal(metaRow.rightValue, '18 Des 2026, 06.00 WITA');
});

test('generateSaleWhatsAppReceipt: timezone tidak diisi (legacy) -> default WIB, tidak crash', () => {
  const text = generateSaleWhatsAppReceipt(sale({ createdAt: '2026-12-17T22:00:00Z' }));
  assert.match(text, /18 Des 2026, 05\.00 WIB/);
});

// Potongan Harga Manual di Jual Cepat (brief Varisha 2, migration 096) --
// HANYA Jual Cepat biasa (tanpa serviceOrder, RPC menolak kombinasi
// keduanya). totalPrice SUDAH net-potongan di ketiga surface ini --
// baris "Potongan: -Rp X" murni tambahan tampilan.
test('generateSaleWhatsAppReceipt: potongan > 0 -> baris Potongan tampil, total net', () => {
  const text = generateSaleWhatsAppReceipt(sale({ totalPrice: 15_000, manualDiscountAmount: 5_000 }));
  assert.match(text, /Potongan: -Rp\s?5\.000/);
  assert.match(text, /TOTAL: Rp\s?15\.000/);
});

test('generateSaleWhatsAppReceipt: tanpa potongan (default) -> tanpa baris Potongan (regresi)', () => {
  const text = generateSaleWhatsAppReceipt(sale({}));
  assert.doesNotMatch(text, /Potongan/);
});

test('generateSaleWhatsAppReceipt: manualDiscountAmount=0 eksplisit -> tanpa baris Potongan', () => {
  const text = generateSaleWhatsAppReceipt(sale({ manualDiscountAmount: 0 }));
  assert.doesNotMatch(text, /Potongan/);
});

test('buildThermalSaleReceiptDoc: potongan > 0 -> baris Potongan tampil, ASCII, <=32 kolom', () => {
  const doc = buildThermalSaleReceiptDoc(sale({ totalPrice: 15_000, manualDiscountAmount: 5_000 }), 58);
  const discountLine = doc.textLines.find((l) => l.includes('Potongan'));
  assert.ok(discountLine, 'baris Potongan harus ada di struk thermal');
  assert.match(discountLine!, /5\.000/);
  for (const line of doc.textLines) {
    assert.ok(line.length <= 32, `baris "${line}" melebihi 32 kolom`);
  }
});

test('buildThermalSaleReceiptDoc: tanpa potongan -> tanpa baris Potongan (regresi)', () => {
  const doc = buildThermalSaleReceiptDoc(sale({}), 58);
  assert.ok(!doc.textLines.some((l) => l.includes('Potongan')));
});

test('buildSaleNotaImageLines: potongan > 0 -> summary-row Potongan tampil', () => {
  const { lines } = buildSaleNotaImageLines(sale({ totalPrice: 15_000, manualDiscountAmount: 5_000 }));
  const discountRow = lines.find((l) => l.kind === 'summary-row' && l.label === 'Potongan');
  assert.ok(discountRow, 'summary-row Potongan harus ada');
});

test('buildSaleNotaImageLines: tanpa potongan -> tanpa summary-row Potongan (regresi)', () => {
  const { lines } = buildSaleNotaImageLines(sale({}));
  assert.ok(!lines.some((l) => l.kind === 'summary-row' && l.label === 'Potongan'));
});

// Logo + alamat + WA di struk thermal (brief 2 Jan 2027) -- berlaku juga
// untuk struk Jual Cepat/Tanda Terima Jasa.
test('buildThermalSaleReceiptDoc: alamat+WA rental dicetak di header kalau diisi', () => {
  const doc = buildThermalSaleReceiptDoc(sale({ businessAddress: 'Jl. Contoh No. 1', businessPhone: '081200000000' }), 58);
  const joined = doc.textLines.join('\n');
  assert.match(joined, /Jl\. Contoh No\. 1/);
  assert.match(joined, /WA: 081200000000/);
});

test('buildThermalSaleReceiptDoc: tanpa alamat/WA rental -> tidak ada baris sama sekali (regresi)', () => {
  const doc = buildThermalSaleReceiptDoc(sale({}), 58);
  const joined = doc.textLines.join('\n');
  assert.doesNotMatch(joined, /Jl\./);
  assert.doesNotMatch(joined, /WA:/);
});

test('buildThermalSaleReceiptDoc: logoRaster null -> tidak ada ThermalLine kind raster (regresi byte)', () => {
  const withoutLogo = buildThermalSaleReceiptDoc(sale({}), 58);
  assert.ok(!withoutLogo.lines.some((l) => l.kind === 'raster'));
});

test('buildThermalSaleReceiptDoc: logoRaster diisi -> ThermalLine raster muncul paling awal', () => {
  const raster = { widthPx: 8, heightPx: 1, widthBytes: 1, data: new Uint8Array([0xff]) };
  const doc = buildThermalSaleReceiptDoc(sale({}), 58, raster);
  assert.equal(doc.lines[0]?.kind, 'raster');
});

test('generateSaleWhatsAppReceipt: receiptFooterNote kosong -> tidak ada baris tambahan (regresi)', () => {
  const withNote = generateSaleWhatsAppReceipt(sale({ receiptFooterNote: null }));
  const withoutNote = generateSaleWhatsAppReceipt(sale({}));
  assert.equal(withNote, withoutNote);
});

test('generateSaleWhatsAppReceipt: receiptFooterNote diisi -> tampil di bagian bawah', () => {
  const text = generateSaleWhatsAppReceipt(sale({ receiptFooterNote: 'Maks pengembalian 21.00.' }));
  assert.match(text, /Maks pengembalian 21\.00\./);
});

test('buildThermalSaleReceiptDoc: receiptFooterNote kosong -> tidak ada baris tambahan (regresi)', () => {
  const withNote = buildThermalSaleReceiptDoc(sale({ receiptFooterNote: null }), 58);
  const withoutNote = buildThermalSaleReceiptDoc(sale({}), 58);
  assert.deepEqual(withNote.lines, withoutNote.lines);
  assert.deepEqual(withNote.textLines, withoutNote.textLines);
});

test('buildThermalSaleReceiptDoc: receiptFooterNote diisi -> tampil PALING BAWAH setelah alamat/WA', () => {
  const doc = buildThermalSaleReceiptDoc(
    sale({ businessAddress: 'Jl. Contoh No. 1', businessPhone: '081200000000', receiptFooterNote: 'Maks pengembalian 21.00.' }),
    58,
  );
  const idxAddr = doc.textLines.findIndex((l) => l.includes('Jl. Contoh'));
  const idxNote = doc.textLines.findIndex((l) => l.includes('Maks pengembalian 21.00.'));
  assert.ok(idxAddr >= 0 && idxNote > idxAddr);
});

test('buildThermalSaleReceiptDoc: receiptFooterNote dengan baris baru -> dipertahankan', () => {
  const doc = buildThermalSaleReceiptDoc(sale({ receiptFooterNote: 'Baris pertama\nBaris kedua' }), 58);
  const idxFirst = doc.textLines.findIndex((l) => l.includes('Baris pertama'));
  const idxSecond = doc.textLines.findIndex((l) => l.includes('Baris kedua'));
  assert.ok(idxFirst >= 0 && idxSecond > idxFirst);
});

test('buildSaleNotaImageLines: receiptFooterNote kosong -> tidak ada footer-note (regresi)', () => {
  const withNote = buildSaleNotaImageLines(sale({ receiptFooterNote: null }));
  const withoutNote = buildSaleNotaImageLines(sale({}));
  assert.deepEqual(withNote, withoutNote);
  assert.ok(!withoutNote.lines.some((l) => l.kind === 'footer-note'));
});

test('buildSaleNotaImageLines: receiptFooterNote diisi -> baris footer-note muncul', () => {
  const { lines } = buildSaleNotaImageLines(sale({ receiptFooterNote: 'Maks pengembalian 21.00.' }));
  const footerNote = lines.find((l) => l.kind === 'footer-note');
  assert.ok(footerNote);
  if (footerNote?.kind === 'footer-note') assert.match(footerNote.text, /Maks pengembalian 21\.00\./);
});
