// Unit test dithering logo struk thermal (brief 2 Jan 2027) -- murni di
// atas array piksel RGBA, tanpa DOM/canvas sama sekali.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ditherImageData, maxLogoWidthForPaperWidth } from '../thermalLogo.js';

function solidRgba(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    px[i * 4] = r;
    px[i * 4 + 1] = g;
    px[i * 4 + 2] = b;
    px[i * 4 + 3] = a;
  }
  return px;
}

test('maxLogoWidthForPaperWidth: 200 titik untuk 58mm, 288 titik untuk 80mm', () => {
  assert.equal(maxLogoWidthForPaperWidth(58), 200);
  assert.equal(maxLogoWidthForPaperWidth(80), 288);
});

test('ditherImageData: gambar hitam solid -> semua bit 1 (hitam)', () => {
  const px = solidRgba(4, 4, 0, 0, 0);
  const raster = ditherImageData(px, 4, 4);
  assert.equal(raster.widthPx, 4);
  assert.equal(raster.heightPx, 4);
  assert.equal(raster.widthBytes, 1); // ceil(4/8)
  // Semua 16 bit (dalam 4 byte baris, masing2 1 byte) harus bernilai 1 di 4 bit teratas.
  for (let y = 0; y < 4; y++) {
    assert.equal(raster.data[y] & 0b11110000, 0b11110000, `baris ${y} harus semua hitam`);
  }
});

test('ditherImageData: gambar putih solid -> semua bit 0 (putih)', () => {
  const px = solidRgba(4, 4, 255, 255, 255);
  const raster = ditherImageData(px, 4, 4);
  for (let y = 0; y < 4; y++) {
    assert.equal(raster.data[y], 0, `baris ${y} harus semua putih`);
  }
});

test('ditherImageData: logo transparan penuh (alpha=0) dikomposit ke PUTIH, bukan hitam solid', () => {
  const px = solidRgba(4, 4, 0, 0, 0, 0); // warna hitam tapi alpha 0 -> efektif putih
  const raster = ditherImageData(px, 4, 4);
  for (let y = 0; y < 4; y++) {
    assert.equal(raster.data[y], 0, `baris ${y} (transparan) harus dibaca putih, bukan hitam`);
  }
});

test('ditherImageData: widthBytes membulatkan ke atas per 8 piksel (padding byte per baris)', () => {
  const px = solidRgba(10, 1, 0, 0, 0);
  const raster = ditherImageData(px, 10, 1);
  assert.equal(raster.widthBytes, 2); // ceil(10/8) = 2
  assert.equal(raster.data.length, 2); // 1 baris x 2 byte
});

test('ditherImageData: abu-abu 50% menghasilkan campuran hitam/putih (bukan semua 0 atau semua 1)', () => {
  const px = solidRgba(16, 16, 128, 128, 128);
  const raster = ditherImageData(px, 16, 16);
  let blackBits = 0;
  let totalBits = 0;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const byteIdx = y * raster.widthBytes + (x >> 3);
      const bit = (raster.data[byteIdx] >> (7 - (x % 8))) & 1;
      if (bit) blackBits++;
      totalBits++;
    }
  }
  assert.ok(blackBits > 0 && blackBits < totalBits, 'dithering abu-abu harus campuran, bukan seragam');
});
