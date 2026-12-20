// Unit test reencodeToWebp() (brief foto Etalase lambat/gagal, 20 Des
// 2026) -- memverifikasi PNG besar dikompres jauh lebih kecil sebagai
// WebP, EXIF orientation dihormati (dibuang+diputar fisik, bukan
// diabaikan), dan input JPEG/WebP juga dinormalisasi jadi WebP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  reencodeToWebp,
  ITEM_PHOTO_MAX_DIMENSION,
  CUSTOMER_PHOTO_WEBP_QUALITY,
  LOGO_MAX_DIMENSION,
} from '../imageEncode.js';

async function makePng(width: number, height: number): Promise<Buffer> {
  // Noise acak (bukan warna solid) supaya PNG-nya BENAR-BENAR besar --
  // warna solid terkompresi RLE jadi kecil secara alami, tidak
  // merepresentasikan foto kamera sungguhan (0,5-1,8MB di laporan brief).
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let i = 0; i < raw.length; i++) raw[i] = Math.floor(Math.random() * 256);
  return sharp(raw, { raw: { width, height, channels } }).png({ compressionLevel: 0 }).toBuffer();
}

test('PNG besar (noise, >1MB) -> WebP, ukuran jauh lebih kecil, dimensi di-cap', async () => {
  const png = await makePng(2000, 2000);
  assert.ok(png.length > 1_000_000, `fixture PNG harus >1MB untuk uji ini realistis (dapat ${png.length})`);

  const webp = await reencodeToWebp(png);
  const meta = await sharp(webp).metadata();

  assert.equal(meta.format, 'webp');
  assert.ok(meta.width! <= ITEM_PHOTO_MAX_DIMENSION, `lebar ${meta.width} harus <= ${ITEM_PHOTO_MAX_DIMENSION}`);
  assert.ok(meta.height! <= ITEM_PHOTO_MAX_DIMENSION, `tinggi ${meta.height} harus <= ${ITEM_PHOTO_MAX_DIMENSION}`);
  // Perbandingan nyata dengan laporan brief: 0,5-1,8MB per foto -> harus
  // turun drastis (longgar, bukan angka presisi, supaya tidak flaky).
  assert.ok(webp.length < png.length / 4, `webp (${webp.length}) harus jauh lebih kecil dari png (${png.length})`);
});

test('gambar lebih kecil dari batas -> TIDAK diperbesar (withoutEnlargement)', async () => {
  const small = await sharp({ create: { width: 200, height: 150, channels: 3, background: { r: 10, g: 200, b: 50 } } })
    .png()
    .toBuffer();
  const webp = await reencodeToWebp(small);
  const meta = await sharp(webp).metadata();
  assert.equal(meta.width, 200);
  assert.equal(meta.height, 150);
  assert.equal(meta.format, 'webp');
});

test('EXIF orientation dihormati -- foto landscape ber-tag "putar 90 derajat" keluar sebagai potret fisik', async () => {
  // Buat gambar 100x50 (landscape) lalu tandai EXIF orientation=6 (rotate
  // 90 CW) TANPA memutar piksel aslinya -- kamera HP menyimpan begini,
  // mengandalkan pembaca menghormati tag ini. reencodeToWebp() WAJIB
  // memutar fisik (.rotate()) supaya tampilannya benar di browser yang
  // tidak baca EXIF sendiri saat redimensi ulang.
  const base = await sharp({ create: { width: 100, height: 50, channels: 3, background: { r: 255, g: 0, b: 0 } } })
    .jpeg()
    .toBuffer();
  const tagged = await sharp(base).withMetadata({ orientation: 6 }).toBuffer();
  const taggedMeta = await sharp(tagged).metadata();
  assert.equal(taggedMeta.orientation, 6); // sanity check fixture-nya sendiri

  const webp = await reencodeToWebp(tagged);
  const meta = await sharp(webp).metadata();
  assert.equal(meta.format, 'webp');
  // Dimensi tertukar (50 lebar x 100 tinggi) membuktikan rotasi fisik
  // BENAR-BENAR terjadi, bukan cuma EXIF yang dibuang mentah-mentah.
  assert.equal(meta.width, 50);
  assert.equal(meta.height, 100);
  assert.equal(meta.orientation, undefined); // EXIF sudah dibuang setelah dipakai
});

test('input JPEG dinormalisasi jadi WebP', async () => {
  const jpeg = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 1, g: 2, b: 3 } } })
    .jpeg({ quality: 95 })
    .toBuffer();
  const webp = await reencodeToWebp(jpeg);
  const meta = await sharp(webp).metadata();
  assert.equal(meta.format, 'webp');
});

test('input WebP (dari browser yang sudah benar) tetap diproses ulang jadi WebP, bukan ditolak', async () => {
  const webpInput = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 1, g: 2, b: 3 } } })
    .webp({ quality: 90 })
    .toBuffer();
  const webp = await reencodeToWebp(webpInput);
  const meta = await sharp(webp).metadata();
  assert.equal(meta.format, 'webp');
});

test('quality/maxDimension kustom dihormati', async () => {
  const png = await makePng(1500, 1500);
  const webp = await reencodeToWebp(png, 500, 50);
  const meta = await sharp(webp).metadata();
  assert.ok(meta.width! <= 500);
  assert.ok(meta.height! <= 500);
});

// Brief lanjutan 20 Des 2026 -- foto penyewa & logo usaha dikompres lewat
// konstanta bernama yang sama dipakai uploads.ts (/uploads/customer-photo,
// /uploads/business-logo), bukan angka ditulis ulang di dua tempat.
test('foto penyewa: dimensi default (maxDimension=undefined jatuh ke 1000) tapi quality 85, lebih besar dari quality item 80', async () => {
  const png = await makePng(2000, 2000);
  const customerWebp = await reencodeToWebp(png, undefined, CUSTOMER_PHOTO_WEBP_QUALITY);
  const itemWebp = await reencodeToWebp(png, undefined, 80);
  const meta = await sharp(customerWebp).metadata();

  assert.equal(meta.format, 'webp');
  assert.ok(meta.width! <= ITEM_PHOTO_MAX_DIMENSION);
  assert.ok(meta.height! <= ITEM_PHOTO_MAX_DIMENSION);
  // Quality lebih tinggi untuk wajah -> ukuran file TIDAK LEBIH KECIL dari quality 80.
  assert.ok(customerWebp.length >= itemWebp.length, `quality 85 (${customerWebp.length}) harus >= quality 80 (${itemWebp.length})`);
});

test('logo usaha: dimensi di-cap ke 512px (LOGO_MAX_DIMENSION), bukan 1000px default item', async () => {
  const png = await makePng(2000, 2000);
  const webp = await reencodeToWebp(png, LOGO_MAX_DIMENSION);
  const meta = await sharp(webp).metadata();

  assert.equal(meta.format, 'webp');
  assert.equal(LOGO_MAX_DIMENSION, 512);
  assert.ok(meta.width! <= 512, `lebar ${meta.width} harus <= 512`);
  assert.ok(meta.height! <= 512, `tinggi ${meta.height} harus <= 512`);
});
