// Jaminan uang (Rp) yang MASIH DIPEGANG vendor (bug/brief 22 Des 2026,
// peminta Varisha Outdoor): sheet Excel Riwayat, kartu "Jaminan Ditahan"
// (TrackingScreen.tsx) dan kartu Laporan (LaporanScreen.tsx) sebelumnya
// sama sekali tidak menampilkan nominal jaminan uang -- menambahnya di
// tiga tempat berisiko menulis tiga rumus beda yang diam-diam tidak
// sepakat (pola bug yang sama dengan Riwayat vs Laporan barang jual,
// lihat saleServiceSplit.ts) -- jadi SATU rumus di sini dipakai di
// ketiganya.
//
// Definisi "dipegang" (disetujui koordinator): deposit bertipe 'uang',
// statusnya MASIH 'ditahan' (DB tidak pernah diubah oleh fitur ini --
// begitu staf Proses Pengembalian, status deposit jadi 'dikembalikan'
// dan otomatis keluar dari hitungan ini), DAN booking-nya SUDAH DIAMBIL
// FISIK dan belum ditutup/dibatalkan (status 'aktif'/'telat') -- booking
// 'dipesan' (jaminan baru RENCANA, barang+KTP/uang belum sungguhan
// diserahkan, lihat label "Siap Diambil" migration 062 di CLAUDE.md
// bagian 6) dan 'selesai'/'dibatalkan' tidak pernah ikut dihitung.
//
// Caller yang berbeda punya bentuk status booking yang berbeda-beda
// (TrackingBooking tidak punya field `status` literal, cuma
// `is_pending_pickup`/`is_overdue` -- tapi TrackingScreen HANYA pernah
// menampilkan booking berstatus dipesan/aktif/telat, jadi
// `!is_pending_pickup` sudah ekuivalen persis dengan "status in (aktif,
// telat)" untuk dataset itu; HistoryBooking/deposit Excel punya `status`
// literal langsung) -- jadi fungsi ini menerima boolean yang SUDAH
// dihitung caller, bukan tipe booking konkret, supaya satu fungsi bisa
// dipakai kedua bentuk data tanpa duplikasi.
export type HeldDepositLike = { type: string; amount: number | null; status: string };

export function isMoneyDepositHeld(d: HeldDepositLike, bookingHeldPhysically: boolean): boolean {
  return bookingHeldPhysically && d.type === 'uang' && d.status === 'ditahan';
}

// Menjumlahkan SELURUH deposit uang yang dipegang pada sekumpulan
// booking -- `isHeldPhysically(b)` dipanggil sekali per booking (bukan
// per deposit) untuk menurunkan boolean "status in (aktif, telat)" di
// atas dari tipe booking apa pun yang dipunya caller.
export function sumHeldMoneyDeposits<T extends { deposits: HeldDepositLike[] }>(
  bookings: T[],
  isHeldPhysically: (b: T) => boolean,
): number {
  let total = 0;
  for (const b of bookings) {
    const heldPhysically = isHeldPhysically(b);
    for (const d of b.deposits) {
      if (isMoneyDepositHeld(d, heldPhysically)) total += d.amount ?? 0;
    }
  }
  return total;
}
