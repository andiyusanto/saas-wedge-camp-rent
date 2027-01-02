// Unit test encoder ESC/POS minimal (Cetak Printer Thermal v1, brief 16 Nov 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscposBytes, sanitizeAscii, bytesToBase64 } from '../escpos.js';

test('buildEscposBytes diawali init (ESC @)', () => {
  const bytes = buildEscposBytes([{ kind: 'text', text: 'Halo' }]);
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);
});

test('buildEscposBytes diakhiri feed lalu full cut (GS V 1)', () => {
  const bytes = buildEscposBytes([{ kind: 'text', text: 'Halo' }]);
  const tail = Array.from(bytes.slice(-6));
  assert.deepEqual(tail, [0x1b, 0x64, 4, 0x1d, 0x56, 0x01]);
});

test('feed eksplisit mengeluarkan ESC d n', () => {
  const bytes = buildEscposBytes([{ kind: 'feed', lines: 3 }]);
  assert.ok(Array.from(bytes).includes(0x1b));
  const idx = Array.from(bytes).findIndex((b, i) => b === 0x1b && bytes[i + 1] === 0x64 && bytes[i + 2] === 3);
  assert.ok(idx >= 0, 'ESC d 3 tidak ditemukan');
});

test('sanitizeAscii mengganti karakter non-ASCII umum', () => {
  assert.equal(sanitizeAscii('Paket A ×2'), 'Paket A x2');
  assert.equal(sanitizeAscii('“kutip” – strip'), '"kutip" - strip');
  assert.equal(sanitizeAscii('Berhasil ✓'), 'Berhasil OK');
});

test('sanitizeAscii mempertahankan ASCII biasa apa adanya', () => {
  assert.equal(sanitizeAscii('Rp12.555 (2x)'), 'Rp12.555 (2x)');
});

test('bytesToBase64 menghasilkan base64 yang valid untuk bytes non-teks', () => {
  const bytes = new Uint8Array([0x1b, 0x40, 0x00, 0xff]);
  const b64 = bytesToBase64(bytes);
  assert.match(b64, /^[A-Za-z0-9+/]+=*$/);
  assert.equal(Buffer.from(b64, 'base64').length, 4);
});

// Logo hitam-putih di struk thermal (brief 2 Jan 2027) -- raster ESC/POS
// GS v 0.
test('raster line mengeluarkan header GS v 0 m=0 + lebar/tinggi byte + data apa adanya', () => {
  const data = new Uint8Array([0b10101010, 0b11110000]); // widthBytes=1, heightPx=2
  const bytes = Array.from(buildEscposBytes([{ kind: 'raster', widthBytes: 1, heightPx: 2, data }]));
  const idx = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30);
  assert.ok(idx >= 0, 'GS v 0 tidak ditemukan');
  assert.deepEqual(bytes.slice(idx, idx + 8), [0x1d, 0x76, 0x30, 0x00, 1, 0, 2, 0]);
  assert.deepEqual(bytes.slice(idx + 8, idx + 10), [0b10101010, 0b11110000]);
});

test('raster line untuk widthBytes/heightPx besar (>255) memecah jadi byte low/high', () => {
  const data = new Uint8Array(300 * 2); // widthBytes=300, heightPx=2 (data dummy kosong)
  const bytes = Array.from(buildEscposBytes([{ kind: 'raster', widthBytes: 300, heightPx: 2, data }]));
  const idx = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30);
  assert.ok(idx >= 0);
  // 300 = 0x012C -> wL=0x2C, wH=0x01
  assert.deepEqual(bytes.slice(idx, idx + 8), [0x1d, 0x76, 0x30, 0x00, 0x2c, 0x01, 2, 0]);
});

test('raster line diatur TENGAH (ESC a 1) sebelum perintah GS v 0', () => {
  const data = new Uint8Array([0xff]);
  const bytes = Array.from(buildEscposBytes([{ kind: 'raster', widthBytes: 1, heightPx: 1, data }]));
  const alignIdx = bytes.findIndex((b, i) => b === 0x1b && bytes[i + 1] === 0x61 && bytes[i + 2] === 1);
  const rasterIdx = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30);
  assert.ok(alignIdx >= 0 && alignIdx < rasterIdx, 'align tengah harus mendahului raster');
});
