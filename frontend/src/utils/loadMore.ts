// Tombol "Tampilkan 50 lagi (sisa N)" (keputusan
// research/keputusan/2027-01-02-muat-lebih-banyak-riwayat.md, 2 Jan 2027)
// -- dipakai Riwayat Transaksi, riwayat transaksi di detail Pelanggan, dan
// Laporan per alat. Murni potong tampilan di frontend (total, kartu
// ringkasan, ekspor Excel, dan hasil cari nomor tetap menghitung SEMUA
// data -- caller yang menjamin itu, fungsi di sini cuma soal baris mana
// yang TERLIHAT). Dipisah jadi fungsi murni (bukan hook) supaya bisa
// diuji tanpa render React -- React test renderer tidak dipakai di
// proyek ini, tes cuma menjalankan fungsi utils/lib murni.

export const LOAD_MORE_STEP = 50;

export type VisibleRowsResult<T> = {
  visible: T[];
  remaining: number;
  hasMore: boolean;
};

// "Potong": baris yang ditampilkan adalah limit baris pertama dari data
// yang SUDAH difilter/diurutkan -- urutan tetap tanggung jawab caller.
export function computeVisibleRows<T>(items: T[], limit: number): VisibleRowsResult<T> {
  const visible = items.slice(0, limit);
  const remaining = Math.max(0, items.length - limit);
  return { visible, remaining, hasMore: remaining > 0 };
}

// "Reset": begitu kata kunci/filter/tanggal/tahun berubah, jumlah
// tampil kembali ke LOAD_MORE_STEP -- token representasi gabungan semua
// nilai filter yang relevan (mis. `${statusFilter}|${searchQuery}`),
// caller membandingkannya ke token render sebelumnya.
export function shouldResetVisibleLimit(prevToken: unknown, nextToken: unknown): boolean {
  return prevToken !== nextToken;
}
