import sharp from 'sharp';

// Foto Etalase lambat/gagal dimuat (brief 20 Des 2026, laporan nyata
// toko.sewalog.com/mahasakti-outdoor: 165 foto, SEMUA image/png, 81,6MB
// total, 0,5-1,8MB per foto, sebagian 17-48 detik) -- akar masalah:
// frontend (utils/imageResize.ts) minta browser hasilkan WebP lewat
// canvas.toDataURL('image/webp'), tapi Safari diam-diam SUBSTITUSI PNG
// lossless kalau tidak didukung (bukan error, sesuai spesifikasi), dan
// item-image/bundle-image/sale-item-image (routes/uploads.ts) menyimpan
// `decoded.buffer` ASLI apa adanya -- beda dari QRIS (qris-image) yang
// sejak awal SUDAH decode-reencode lewat sharp. Helper ini menyamakan
// item-image/bundle-image/sale-item-image dengan pola QRIS yang sudah
// ada: SELALU WebP di server, terlepas format unggahan asli (PNG lossless
// Safari ikut dikompres ulang di sini, bukan cuma diresize).
//
// `.rotate()` tanpa argumen = baca EXIF Orientation dan putar fisik
// sesuai itu, lalu buang EXIF-nya (standar sharp) -- tanpa ini, foto dari
// kamera HP yang disimpan "miring" + tag EXIF tegak akan tampil terbalik
// di browser yang tidak membaca EXIF sendiri saat redimensi ulang.
export const ITEM_PHOTO_MAX_DIMENSION = 1000;
export const ITEM_PHOTO_WEBP_QUALITY = 80;

export async function reencodeToWebp(
  buffer: Buffer,
  maxDimension = ITEM_PHOTO_MAX_DIMENSION,
  quality = ITEM_PHOTO_WEBP_QUALITY,
): Promise<Buffer> {
  return sharp(buffer)
    .rotate()
    .resize(maxDimension, maxDimension, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality })
    .toBuffer();
}
