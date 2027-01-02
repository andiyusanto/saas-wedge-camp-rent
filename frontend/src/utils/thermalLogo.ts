// Logo hitam-putih di struk thermal (research/keputusan/2026-12-24-logo-
// struk-thermal-januari.md, brief 2 Jan 2027). Dipecah jadi dua lapis
// pola yang sama dengan escpos.ts/thermalReceipt.ts:
//   1. ditherImageData() -- MURNI, beroperasi di atas array piksel RGBA
//      biasa (testable tanpa DOM/canvas sama sekali).
//   2. loadLogoRaster() -- memuat <img>, skala, gambar ke <canvas>,
//      lalu panggil ditherImageData() (butuh DOM, diuji lewat Playwright,
//      bukan unit test murni) -- null kalau GAGAL APAPUN SEBABNYA (fetch
//      CORS/offline/404/decode), caller cuma mencetak tanpa logo, TANPA
//      error ke pengguna (keputusan eksplisit, sama pola fetchLogoAsDataUrl
//      di notaImage.ts).
import type { PaperWidth } from './thermalReceipt';

// ±200 titik (58mm) / ±288 titik (80mm) lebar maks, TENGAH (brief poin 2).
export function maxLogoWidthForPaperWidth(paperWidth: PaperWidth): number {
  return paperWidth === 58 ? 200 : 288;
}

export type LogoRaster = {
  widthPx: number;
  heightPx: number;
  widthBytes: number; // ceil(widthPx/8), dipakai header GS v 0
  data: Uint8Array; // 1bpp, MSB-first, tiap baris dipad ke byte (widthBytes*heightPx panjangnya)
};

// Floyd-Steinberg error diffusion -- pola difusi standar (7/16 kanan,
// 3/16 kiri-bawah, 5/16 bawah, 1/16 kanan-bawah). Alpha dikomposit ke
// latar PUTIH (kertas thermal) sebelum threshold, supaya logo PNG
// transparan tidak diam-diam jadi area hitam solid.
export function ditherImageData(pixels: Uint8ClampedArray, width: number, height: number): LogoRaster {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    const a = pixels[i * 4 + 3] / 255;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = luma * a + 255 * (1 - a); // komposit ke putih
  }

  const bits = new Uint8Array(width * height); // 1 = titik hitam

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const oldVal = gray[idx];
      const newVal = oldVal < 128 ? 0 : 255;
      bits[idx] = newVal === 0 ? 1 : 0;
      const err = oldVal - newVal;
      if (x + 1 < width) gray[idx + 1] += (err * 7) / 16;
      if (y + 1 < height) {
        if (x - 1 >= 0) gray[idx + width - 1] += (err * 3) / 16;
        gray[idx + width] += (err * 5) / 16;
        if (x + 1 < width) gray[idx + width + 1] += (err * 1) / 16;
      }
    }
  }

  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!bits[y * width + x]) continue;
      const byteIndex = y * widthBytes + (x >> 3);
      const bitPos = 7 - (x % 8);
      data[byteIndex] |= 1 << bitPos;
    }
  }

  return { widthPx: width, heightPx: height, widthBytes, data };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('gagal memuat gambar logo'));
    img.src = src;
  });
}

// Impure (DOM/canvas) -- null kalau gagal apa pun sebabnya (brief poin 3:
// "Logo gagal diambil/CORS/offline -> struk tetap tercetak TANPA logo,
// TANPA error ke pengguna").
export async function loadLogoRaster(logoDataUrl: string, paperWidth: PaperWidth): Promise<LogoRaster | null> {
  try {
    const maxWidth = maxLogoWidthForPaperWidth(paperWidth);
    const img = await loadImageElement(logoDataUrl);
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const scale = Math.min(1, maxWidth / img.naturalWidth);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return ditherImageData(imageData.data, w, h);
  } catch {
    return null;
  }
}

// Pratinjau wizard (brief poin 5) -- menggambar bits hasil dithering
// balik ke <canvas> (hitam-putih persis apa yang akan dicetak lewat
// RawBT), BUKAN fungsi murni (butuh DOM), dipakai cuma untuk tampilan.
export function drawLogoRasterToCanvas(raster: LogoRaster, canvas: HTMLCanvasElement) {
  canvas.width = raster.widthPx;
  canvas.height = raster.heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imageData = ctx.createImageData(raster.widthPx, raster.heightPx);
  for (let y = 0; y < raster.heightPx; y++) {
    for (let x = 0; x < raster.widthPx; x++) {
      const byteIndex = y * raster.widthBytes + (x >> 3);
      const bitPos = 7 - (x % 8);
      const isBlack = (raster.data[byteIndex] >> bitPos) & 1;
      const v = isBlack ? 0 : 255;
      const pxIdx = (y * raster.widthPx + x) * 4;
      imageData.data[pxIdx] = v;
      imageData.data[pxIdx + 1] = v;
      imageData.data[pxIdx + 2] = v;
      imageData.data[pxIdx + 3] = 255;
    }
  }
  ctx.putImageData(imageData, 0, 0);
}
