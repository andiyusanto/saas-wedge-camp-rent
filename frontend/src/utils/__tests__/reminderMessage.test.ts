// Ingatkan via WhatsApp (brief 1 Des 2026) -- buildReminderMessage() dan
// formatDateTimeInTz() (dipakai juga oleh formatPickedUpEarlyLine, lihat
// regresi di bawah).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReminderMessage, buildCancellationMessage, formatDateTimeInTz, formatPickedUpEarlyLine } from '../formatters.js';
import type { ReceiptItem } from '../formatters.js';

function item(overrides: Partial<ReceiptItem>): ReceiptItem {
  return { name: 'Tenda Dome', quantity: 1, price_per_day: 20_000, ...overrides };
}

test('formatDateTimeInTz: WIB offset +7', () => {
  // 2026-12-05T10:00:00Z + 7 jam = 2026-12-05 17:00 WIB
  const result = formatDateTimeInTz('2026-12-05T10:00:00Z', 'Asia/Jakarta');
  assert.deepEqual(result, { dateStr: '2026-12-05', hh: '17', mm: '00' });
});

test('formatDateTimeInTz: WITA offset +8, menyeberang tengah malam', () => {
  // 2026-12-05T20:00:00Z + 8 jam = 2026-12-06 04:00 WITA
  const result = formatDateTimeInTz('2026-12-05T20:00:00Z', 'Asia/Makassar');
  assert.deepEqual(result, { dateStr: '2026-12-06', hh: '04', mm: '00' });
});

test('formatDateTimeInTz: timezone null -> fallback WIB', () => {
  const result = formatDateTimeInTz('2026-12-05T10:00:00Z', null);
  assert.deepEqual(result, { dateStr: '2026-12-05', hh: '17', mm: '00' });
});

test('buildReminderMessage: kind=telat, denda dicentang', () => {
  const msg = buildReminderMessage('telat', {
    customerName: 'Budi',
    businessName: 'Sewalog Demo',
    items: [item({})],
    dueAt: '2026-12-01T10:00:00Z',
    timezone: 'Asia/Jakarta',
    includeFee: true,
    suggestedLateFee: 25_000,
  });
  assert.match(msg, /Halo Kak Budi/);
  assert.match(msg, /lewat batas kembali/);
  assert.match(msg, /Tenda Dome \(1x\)/);
  assert.match(msg, /Denda keterlambatan berlaku sesuai ketentuan kami \(perkiraan saat ini Rp\s?25\.000\)/);
  assert.doesNotMatch(msg, /Terima kasih sudah sewa/); // bukan pesan jadwal_kembali
});

test('buildReminderMessage: kind=telat, denda TIDAK dicentang -> tanpa kalimat denda', () => {
  const msg = buildReminderMessage('telat', {
    customerName: 'Budi',
    businessName: 'Sewalog Demo',
    items: [item({})],
    dueAt: '2026-12-01T10:00:00Z',
    timezone: 'Asia/Jakarta',
    includeFee: false,
    suggestedLateFee: 25_000,
  });
  assert.doesNotMatch(msg, /Denda keterlambatan/);
});

test('buildReminderMessage: mode tanpa_denda (suggestedLateFee 0 / includeFee false dari caller) -> tanpa kalimat denda', () => {
  const msg = buildReminderMessage('telat', {
    customerName: 'Budi',
    businessName: 'Sewalog Demo',
    items: [item({})],
    dueAt: '2026-12-01T10:00:00Z',
    timezone: 'Asia/Jakarta',
    includeFee: false,
  });
  assert.doesNotMatch(msg, /Denda keterlambatan/);
});

test('buildReminderMessage: kind=jadwal_kembali -> tanpa kalimat denda sama sekali', () => {
  const msg = buildReminderMessage('jadwal_kembali', {
    customerName: 'Siti',
    businessName: 'Sewalog Demo',
    items: [item({})],
    dueAt: '2026-12-05T10:00:00Z',
    timezone: 'Asia/Jakarta',
  });
  assert.match(msg, /Halo Kak Siti/);
  assert.match(msg, /Batas kembali alat sewa/);
  assert.match(msg, /Terima kasih sudah sewa di Sewalog Demo/);
  assert.doesNotMatch(msg, /Denda/);
  assert.doesNotMatch(msg, /lewat batas kembali/); // bukan pesan telat
});

test('buildReminderMessage: paket dikelompokkan, barang jual tidak pernah dilibatkan (hanya `items` yang dipakai, bukan sale_items)', () => {
  const msg = buildReminderMessage('telat', {
    customerName: 'Rina',
    businessName: 'Sewalog Demo',
    items: [
      item({ name: 'Tenda Dome', quantity: 1, bundle_instance_id: 'inst-1', bundle_name: 'Paket Camping', bundle_quantity: 2 }),
      item({ name: 'Matras', quantity: 2, bundle_instance_id: 'inst-1', bundle_name: 'Paket Camping', bundle_quantity: 2 }),
    ],
    dueAt: '2026-12-01T10:00:00Z',
    timezone: 'Asia/Jakarta',
    includeFee: false,
  });
  assert.match(msg, /Paket Camping x2/);
  assert.match(msg, /- Tenda Dome \(1x\)/);
  assert.match(msg, /- Matras \(2x\)/);
});

test('buildReminderMessage: zona WITA, jam tersaji sesuai offset +8', () => {
  const msg = buildReminderMessage('jadwal_kembali', {
    customerName: 'Andi',
    businessName: 'Sewalog Balikpapan',
    items: [item({})],
    dueAt: '2026-12-05T16:00:00Z', // +8 = 2026-12-06 00:00 WITA
    timezone: 'Asia/Makassar',
  });
  assert.match(msg, /pukul 00:00/);
});

test('buildReminderMessage: nama dengan karakter khusus tampil apa adanya (encoding URL ditangani getWhatsAppShareUrl, bukan di sini)', () => {
  const msg = buildReminderMessage('telat', {
    customerName: "O'Brien & Tan",
    businessName: 'Sewalog Demo',
    items: [item({})],
    dueAt: '2026-12-01T10:00:00Z',
    timezone: 'Asia/Jakarta',
    includeFee: false,
  });
  assert.match(msg, /Halo Kak O'Brien & Tan/);
});

test('REGRESI: formatPickedUpEarlyLine tetap identik setelah refactor ke formatDateTimeInTz', () => {
  // Sama persis start_date -> baris tidak muncul.
  assert.equal(formatPickedUpEarlyLine('2026-11-20', '2026-11-20T03:00:00Z', 'Asia/Jakarta'), null);
  // Diambil lebih awal -> baris muncul dengan tanggal+jam WIB yang benar.
  const line = formatPickedUpEarlyLine('2026-11-21', '2026-11-20T15:30:00Z', 'Asia/Jakarta');
  assert.match(line ?? '', /^Diambil: .*22:30$/);
  // pickedUpAt null -> null (tanpa timezone pun).
  assert.equal(formatPickedUpEarlyLine('2026-11-20', null, 'Asia/Jakarta'), null);
});

// DP hangus saat batal (Bagian B Gelombang 3, migration 088) --
// buildCancellationMessage(): kalimat DP cuma muncul kalau
// cancelForfeitAmount > 0.
test('buildCancellationMessage: tanpa forfeit -> tanpa kalimat DP', () => {
  const msg = buildCancellationMessage({ customerName: 'Budi', businessName: 'Sewalog Demo', cancelForfeitAmount: 0 });
  assert.match(msg, /Halo Kak Budi, pesanan Anda di Sewalog Demo telah dibatalkan\./);
  assert.doesNotMatch(msg, /DP/);
});

test('buildCancellationMessage: dengan forfeit -> kalimat DP tampil dengan nominal', () => {
  const msg = buildCancellationMessage({ customerName: 'Budi', businessName: 'Sewalog Demo', cancelForfeitAmount: 50_000 });
  assert.match(msg, /DP Rp.?50\.000 tidak dapat dikembalikan/);
});
