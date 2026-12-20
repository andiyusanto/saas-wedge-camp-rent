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

// Foto penyewa (brief lanjutan 20 Des 2026) -- quality lebih tinggi dari
// foto alat biasa (85 vs 80) karena ini dipakai mengenali WAJAH saat ada
// sengketa jaminan (lihat customerPhotoUpload.ts) -- kompresi terlalu
// agresif bisa membuat wajah kabur tepat saat paling dibutuhkan. Dimensi
// TETAP sama (1000px) -- cukup untuk kejelasan wajah di layar HP.
export const CUSTOMER_PHOTO_WEBP_QUALITY = 85;

// Logo usaha -- dimensi MAKS TETAP 512px (sama seperti sebelum fitur ini,
// resize di sisi browser sudah ke 512px, lihat BusinessInfoSection.tsx)
// -- cuma menambah re-encode WebP server-side, bukan mengubah ukurannya.
export const LOGO_MAX_DIMENSION = 512;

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
