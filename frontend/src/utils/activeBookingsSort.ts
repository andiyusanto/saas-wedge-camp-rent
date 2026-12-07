import type { TrackingBooking } from '../hooks/useTrackings';

// Pilihan Urutan + Judul per Tanggal di Transaksi Aktif (brief 7 Des
// 2026, Bumi Adventure) -- murni tampilan (tidak mengubah data/fetch),
// disimpan PER PERANGKAT lewat localStorage (TrackingScreen.tsx), pola
// sama usePrinterSettings.ts/kartu lipat lainnya.
export type ActiveBookingSortMode = 'kembali' | 'mulai' | 'terbaru';

export type ActiveBookingGroup = {
  title: string;
  bookings: TrackingBooking[];
};

// Nama hari LENGKAP (bukan singkatan DAY_NAMES_ID di formatters.ts) +
// nama bulan singkat, keduanya UPPERCASE -- gaya judul seksi "JUMAT, 12
// DES", RAKIT MANUAL dari komponen angka (pola formatDateIndo() di
// formatters.ts), bukan Intl.DateTimeFormat/toLocaleDateString (hindari
// ambiguitas format antar runtime/browser -- alasan yang sama).
const FULL_DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const SHORT_MONTH_NAMES_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export function formatDateGroupTitle(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (isNaN(date.getTime())) return dateStr;
  return `${FULL_DAY_NAMES_ID[date.getDay()]}, ${day} ${SHORT_MONTH_NAMES_ID[month - 1]}`.toUpperCase();
}

function groupByDate(bookings: TrackingBooking[], dateOf: (b: TrackingBooking) => string): ActiveBookingGroup[] {
  const byDate = new Map<string, TrackingBooking[]>();
  for (const b of bookings) {
    const key = dateOf(b);
    const list = byDate.get(key) ?? [];
    list.push(b);
    byDate.set(key, list);
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dateStr, list]) => ({ title: formatDateGroupTitle(dateStr), bookings: list }));
}

// Mode "Kembali terdekat" (DEFAULT) -- booking terlambat dikumpulkan di
// satu seksi paling atas (label ikut lateFeeMode LIVE business, SAMA
// dengan badge kartu/StatCard yang sudah ada -- TrackingScreen.tsx),
// diurutkan paling lama telat dulu. Sisanya (belum telat, status
// 'dipesan' ATAU 'aktif' campur) dikelompokkan per tanggal KEMBALI
// (end_date), diurutkan tanggal terdekat dulu.
function sortByKembaliTerdekat(bookings: TrackingBooking[], lateFeeMode: string): ActiveBookingGroup[] {
  const overdue = bookings.filter((b) => b.is_overdue).sort((a, b) => b.hours_late - a.hours_late);
  const rest = bookings.filter((b) => !b.is_overdue).sort((a, b) => a.end_date.localeCompare(b.end_date));

  const groups: ActiveBookingGroup[] = [];
  if (overdue.length > 0) {
    groups.push({
      title: lateFeeMode === 'tanpa_denda' ? 'Lewat Batas Kembali' : 'Terlambat',
      bookings: overdue,
    });
  }
  groups.push(...groupByDate(rest, (b) => b.end_date));
  return groups;
}

// Mode "Mulai Sewa terdekat" -- booking yang SUDAH diambil (status
// 'aktif', is_pending_pickup===false) dikumpulkan di seksi "Sudah
// Berjalan" paling atas (urutan di dalamnya: start_date terdekat dulu).
// Sisanya ('dipesan', belum diambil) dikelompokkan per tanggal MULAI
// SEWA (start_date) -- TERMASUK yang start_date-nya sudah lewat tapi
// belum diambil (catatan koordinator 7 Des 2026): booking semacam ini
// TETAP tampil di bawah judul tanggalnya sendiri (bukan dibuang/
// digabung ke "Sudah Berjalan"), dan karena groupByDate mengurutkan
// tanggal menaik, tanggal yang sudah lewat otomatis jadi grup PALING
// ATAS di antara seksi 'dipesan' -- tepat setelah "Sudah Berjalan".
function sortByMulaiSewaTerdekat(bookings: TrackingBooking[]): ActiveBookingGroup[] {
  const berjalan = bookings.filter((b) => !b.is_pending_pickup).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const belumDiambil = bookings.filter((b) => b.is_pending_pickup);

  const groups: ActiveBookingGroup[] = [];
  if (berjalan.length > 0) {
    groups.push({ title: 'Sudah Berjalan', bookings: berjalan });
  }
  groups.push(...groupByDate(belumDiambil, (b) => b.start_date));
  return groups;
}

// Mode "Terbaru dicatat" -- SATU daftar flat (tanpa judul seksi per
// tanggal, created_at bukan tanggal kalender yang bermakna dikelompokkan
// per hari), diurutkan created_at TERBARU dulu. `created_at` OPSIONAL di
// tipe (lihat useTrackings.ts) -- selama jeda deploy backend lama/
// frontend baru, field ini bisa absen di SEBAGIAN atau SEMUA baris.
// Booking tanpa created_at diletakkan di AKHIR (bukan dianggap "paling
// lama"/"paling baru" sembarangan) supaya urutan tetap masuk akal tanpa
// crash kalau field ini kosong.
function sortByTerbaruDicatat(bookings: TrackingBooking[]): ActiveBookingGroup[] {
  const sorted = bookings.slice().sort((a, b) => {
    if (!a.created_at && !b.created_at) return 0;
    if (!a.created_at) return 1;
    if (!b.created_at) return -1;
    return b.created_at.localeCompare(a.created_at);
  });
  return [{ title: '', bookings: sorted }];
}

// `lateFeeMode` -- setting LIVE business (dari respons GET /trackings
// level atas, bukan snapshot per booking), SAMA dengan yang dipakai
// label StatCard/filter "Terlambat" yang sudah ada di TrackingScreen.tsx.
export function sortAndGroupActiveBookings(
  bookings: TrackingBooking[],
  mode: ActiveBookingSortMode,
  lateFeeMode: string,
): ActiveBookingGroup[] {
  switch (mode) {
    case 'kembali':
      return sortByKembaliTerdekat(bookings, lateFeeMode);
    case 'mulai':
      return sortByMulaiSewaTerdekat(bookings);
    case 'terbaru':
      return sortByTerbaruDicatat(bookings);
  }
}
