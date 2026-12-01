import type { Session } from '@supabase/supabase-js';
import { apiFetch } from '../lib/api';
import { resizeImageToDataUrl } from './imageResize';

// Fungsi request MURNI (brief Wasup 1 Des 2026, Bagian 3, koreksi
// koordinator poin 13: "ekstrak paling banyak fungsi request upload
// murni" -- TIDAK menyentuh state React, dipakai NewBookingModal.tsx
// (Catat Transaksi) dan PickupConfirmModal.tsx (Tandai Barang Diambil)
// supaya logikanya TIDAK drift, tanpa refactor state kedua komponen itu
// sendiri. Sama persis alur lama: resize dulu, lalu POST ke
// /api/uploads/customer-photo (R2 privat, lihat lib/r2.ts) -- "berhasil"
// di sini HANYA berarti key R2 didapat, BUKAN klaim "tersimpan ke
// booking" (itu baru benar setelah respons endpoint pickup/POST
// /bookings sendiri berhasil).
export async function uploadCustomerPhoto(
  session: Session,
  businessId: string,
  file: File,
): Promise<{ key: string; previewDataUrl: string }> {
  const dataUrl = await resizeImageToDataUrl(file);
  const body = await apiFetch<{ key: string }>(session, '/api/uploads/customer-photo', {
    method: 'POST',
    body: JSON.stringify({ businessId, image: dataUrl }),
  });
  return { key: body.key, previewDataUrl: dataUrl };
}
