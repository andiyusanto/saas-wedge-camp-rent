// Validasi key foto penyewa (migration 050) -- SATU helper dipakai
// SEMUA titik yang menerima customer_photo_key dari client (POST
// /bookings, POST /bookings/:id/pickup) dan titik yang membacanya balik
// (GET /bookings/:id/customer-photo), supaya polanya tidak pernah
// drift antar titik (brief foto saat Ambil, 1 Des 2026, Bagian 3).
// Audit privasi 2 Nov 2026: validasi pola key SEBELUM dipakai/dikirim
// ke RPC, jangan cuma percaya migration 050's check constraint sebagai
// satu-satunya penjaga.
export function sanitizeCustomerPhotoKey(businessId: string, key: unknown): string | null {
  const expectedPrefix = `customers/${businessId}/`;
  return typeof key === 'string' && key.startsWith(expectedPrefix) && !key.includes('..') ? key : null;
}
