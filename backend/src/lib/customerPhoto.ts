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

// Foto menyusul (brief E#30, 2 Jan 2027, keputusan
// research/keputusan/2026-12-21-foto-penyewa-menyusul-januari.md) --
// dipakai POST /bookings/:id/customer-photo untuk menambah/mengganti
// foto pada transaksi yang SUDAH tercatat, di luar dialog Catat
// Transaksi/Tandai Barang Diambil. Whitelist eksplisit (bukan "selain
// selesai/dibatalkan") supaya status baru yang mungkin ditambah nanti
// tidak diam-diam ikut diizinkan tanpa ditinjau ulang.
//
// Koreksi koordinator 2 Jan 2027: 'telat' BUKAN "belum dikembalikan,
// lewat batas" -- itu tetap 'aktif' (+ is_overdue dihitung on-the-fly
// dari due date, lihat GET /trackings). 'telat' sebaliknya berarti
// transaksi SUDAH DITUTUP (actual_return_at terisi, sudah pindah ke
// Riwayat) -- disamakan dengan 'selesai', bukan status transaksi
// berjalan. Makanya whitelist di sini cukup dipesan/aktif.
export function canEditCustomerPhotoForStatus(status: string): boolean {
  return status === 'dipesan' || status === 'aktif';
}
