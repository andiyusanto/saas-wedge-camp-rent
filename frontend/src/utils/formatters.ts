export function formatIDR(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

// Gabungan varian/ukuran/warna alat (items.variant/size/color, migration
// 015) -- brief 24 Des 2026, lanjutan Kalender Ketersediaan -- disamakan
// urutan+pemisah dengan pola yang SUDAH ADA di backend/src/routes/etalase.ts
// (`[item.variant, item.size, item.color].filter(Boolean).join(' · ')`),
// supaya satu alat tampil SAMA di seluruh layar (Kalender, Ubah Alat,
// Transaksi Aktif, struk, Laporan), bukan urutan/pemisah baru yang beda.
// Bagian kosong/whitespace-saja dilewati; ketiganya kosong -> string
// kosong (pemanggil TIDAK merender baris sama sekali, identik tampilan
// sebelum fitur ini).
export function formatItemDetails(
  variant: string | null | undefined,
  size: string | null | undefined,
  color: string | null | undefined,
): string {
  return [variant, size, color].filter((v) => (v ?? '').trim()).join(' · ');
}

// Brief 2 Jan 2027 (susun varian/ukuran/warna) -- versi baris-per-baris dari
// formatItemDetails() di atas, KHUSUS untuk tampilan mobile daftar pilih
// alat/komponen paket/barang jual di NewBookingModal.tsx/UbahAlatModal.tsx
// (label biasa "Varian: X", bukan huruf besar semua, satu atribut satu
// baris, atribut kosong DILEWATI total -- tidak ada baris kosong). Tidak
// menggantikan formatItemDetails() (tetap dipakai apa adanya untuk struk/
// tampilan desktop yang sudah ada) -- keduanya baca field yang sama, cuma
// bentuk outputnya beda (satu baris gabungan vs array per baris).
export function formatItemAttributeLines(
  variant: string | null | undefined,
  size: string | null | undefined,
  color: string | null | undefined,
): string[] {
  return [
    variant && variant.trim() ? `Varian: ${variant}` : null,
    size && size.trim() ? `Ukuran: ${size}` : null,
    color && color.trim() ? `Warna: ${color}` : null,
  ].filter((v): v is string => v !== null);
}

// Nama hari singkat Indonesia, indeks SAMA PERSIS dengan Date.getDay()
// (0 = Minggu). Dipakai formatDateIndo() di bawah.
const DAY_NAMES_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// Format tanggal diseragamkan dd-mm-yyyy (keputusan Andi 10 Nov 2026) —
// RAKIT MANUAL dari angka, sengaja TIDAK lewat Intl.DateTimeFormat/
// toLocaleDateString: Intl id-ID bisa memakai "/" atau nama bulan dan
// hasilnya bisa beda antar runtime/browser, sedangkan date picker bawaan
// (input type="date") juga sudah ambigu (format ikut bahasa perangkat) —
// tampilan lain di aplikasi tidak boleh ikut ambigu juga.
export function formatDateIndo(dateStr: string, withDay: boolean = true): string {
  if (!dateStr) return '-';
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (isNaN(date.getTime())) return dateStr;

  const formatted = `${pad2(day)}-${pad2(month)}-${year}`;
  return withDay ? `${DAY_NAMES_ID[date.getDay()]}, ${formatted}` : formatted;
}

// Sama alasan rakit manual seperti formatDateIndo() di atas. Tanpa nama
// hari (konsisten dengan perilaku lama) — format "dd-mm-yyyy HH:mm", jam
// 24 jam.
export function formatDateTimeIndo(isoString: string): string {
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  const dateStr = `${pad2(date.getDate())}-${pad2(date.getMonth() + 1)}-${date.getFullYear()}`;
  const timeStr = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return `${dateStr} ${timeStr}`;
}

// Ingatkan via WhatsApp (brief 1 Des 2026) -- label jujur "WA pengingat
// dibuka {waktu relatif} oleh {nama}" (BUKAN "terkirim", Sewalog tidak
// bisa memastikan itu). >=7 hari jatuh balik ke tanggal absolut
// (formatDateTimeIndo) supaya tidak menampilkan "X hari yang lalu" yang
// semakin tidak informatif untuk rentang lama.
export function formatRelativeTime(isoString: string): string {
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'baru saja';
  if (diffMin < 60) return `${diffMin} menit lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} hari lalu`;
  return formatDateTimeIndo(isoString);
}

// Dipakai buat auto-generate slug Etalase Online dari nama usaha
// (EtalaseOnlineScreen.tsx) — vendor tetap bisa edit manual sesudahnya.
// Keunikan slug-nya sendiri dijaga di level database (unique constraint,
// migration 019), bukan di sini.
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // lepas diakritik (mis. "é" -> "e")
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Pakai Date lokal browser, pola sama seperti todayStr() — device vendor
// fisik ada di WIB, jadi tidak perlu offset manual seperti versi backend
// (backend/src/lib/dates.ts) yang jalan di server, mungkin beda zona.
export function addDaysStr(dateStr: string, amount: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + amount);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export type RentalDayMode = 'per_malam' | 'per_hari_kalender';

// Isi otomatis tanggal kembali sesuai min/maks hari (brief 23 Nov 2026) --
// SATU helper, rumus SAMA dengan validasi min/maks yang sudah ada
// (NewBookingModal.tsx sebelumnya menghitung nights = per_malam ? N :
// N-1 inline, dua kali -- diekstrak ke sini supaya tidak diduplikasi lagi
// saat Etalase (routes/etalase.ts, runtime JS terpisah, salinan sendiri)
// ikut disamakan). days = JUMLAH HARI (bukan malam) yang mau dicapai.
export function endDateForDays(startDate: string, days: number, mode: RentalDayMode | null): string {
  const nights = mode === 'per_malam' ? days : days - 1;
  return addDaysStr(startDate, Math.max(nights, mode === 'per_malam' ? 1 : 0));
}

// Keputusan isi otomatis tanggal kembali (brief Wasup 1 Des 2026, bagian
// 4 -- revisi dari versi 23 Nov 2026 yang SELALU menimpa begitu max ada,
// walau min juga ada). SATU fungsi murni dipakai Catat Transaksi
// (NewBookingModal.tsx) DAN disalin manual ke Etalase (routes/etalase.ts,
// runtime JS terpisah, lihat autoEndDateParity.test.ts) -- supaya kedua
// sisi WAJIB sepakat lewat test yang sama, bukan diverifikasi "kelihatan
// sama" secara manual.
//
// Prioritas: (a) HANYA max (tanpa min) -- PERILAKU LAMA dipertahankan
// apa adanya, SELALU ditimpa ulang ke mulai+max tiap Mulai Sewa berubah.
// (b) min DAN max -- BARU: isi ke mulai+MIN (bukan lagi max), KECUALI
// currentEndDate sudah terisi dan masih valid di rentang [min, max],
// yang dipertahankan apa adanya. (c) hanya min / tidak ada keduanya --
// pertahankan currentEndDate kalau masih valid, isi ulang ke batas itu
// kalau tidak valid/kosong -- TAPI "valid" di sini SEKARANG konsisten
// memakai minEnd yang SUDAH memperhitungkan min_rental_days (endDateForDays
// kalau min ada), BUKAN cuma batas dasar mode (besok/hari-sama) seperti
// versi 23 Nov. Versi lama membandingkan currentEndDate terhadap batas
// dasar mode SAJA (mengabaikan min untuk pengecekan validitas, min cuma
// dipakai untuk nilai pengisi ulang) -- celah nyata: tanggal kembali yang
// sudah diisi bisa "dipertahankan" walau sebenarnya kurang dari
// min_rental_days dari Mulai Sewa (akan ditolak server). Ditemukan+
// dikoreksi koordinator 1 Des 2026 saat review Bagian 4 -- lihat kasus
// min=3 di test (mulai 7 Des, currentEnd 8 Des -> sekarang diisi ulang ke
// 9 Des, bukan dipertahankan di 8 Des).
//
// startDate kosong (date input yang dikosongkan pengguna) mengembalikan
// endDate kosong TANPA memanggil endDateForDays() sama sekali -- hitungan
// itu akan menghasilkan NaN/Invalid Date kalau dipaksakan pada string
// kosong (pemanggil TETAP wajib menjaga currentEndDate miliknya sendiri,
// lihat guard di titik panggil).
export function deriveAutoEndDate(
  startDate: string,
  currentEndDate: string,
  minRentalDays: number | null,
  maxRentalDays: number | null,
  mode: RentalDayMode | null,
): { endDate: string; minEnd: string; maxEnd: string | null } {
  if (!startDate) return { endDate: '', minEnd: '', maxEnd: null };

  const basicMin = mode === 'per_malam' ? addDaysStr(startDate, 1) : startDate;
  const minEnd = minRentalDays != null ? endDateForDays(startDate, minRentalDays, mode) : basicMin;
  const maxEnd = maxRentalDays != null ? endDateForDays(startDate, maxRentalDays, mode) : null;

  if (maxRentalDays != null && minRentalDays == null) {
    return { endDate: maxEnd as string, minEnd, maxEnd };
  }
  if (minRentalDays != null && maxRentalDays != null) {
    const stillValid = !!currentEndDate && currentEndDate >= minEnd && currentEndDate <= (maxEnd as string);
    return { endDate: stillValid ? currentEndDate : minEnd, minEnd, maxEnd };
  }
  const stillValid = !!currentEndDate && currentEndDate >= minEnd;
  return { endDate: stillValid ? currentEndDate : minEnd, minEnd, maxEnd };
}

// Cara hitung durasi sewa jadi pengaturan per rental (migration 049,
// keputusan Andi 2 Nov 2026) — `mode` WAJIB diisi eksplisit oleh
// pemanggil (tidak ada default diam-diam), supaya tidak ada pemanggil
// baru yang lupa dan diam-diam memakai perilaku lama.
//
// 'per_hari_kalender' = perilaku lama (inklusif, ambil & kembali hari
// sama = 1 hari). 'per_malam' = jumlah malam murni (ambil=kembali hari
// sama TIDAK VALID — dicegah di level form/API sebelum sampai sini,
// fungsi ini tidak menolak, cuma menghitung).
//
// `mode` yang dipakai HARUS snapshot yang tersimpan di baris transaksi
// (bookings.rental_day_mode, null untuk baris lama = diperlakukan
// 'per_hari_kalender'), BUKAN pengaturan businesses.rental_day_mode
// yang SEDANG berlaku — supaya nota/struk/denda transaksi lama tidak
// pernah berubah kalau vendor ganti pengaturan ini belakangan. Satu-
// satunya pengecualian: transaksi BARU yang sedang diisi di Catat
// Transaksi (NewBookingModal) belum punya snapshot sama sekali, jadi
// memakai pengaturan LIVE business saat itu (itu snapshot yang akan
// dibuat begitu disimpan).
//
// Pakai Date lokal browser (perangkat vendor sudah WIB), bukan
// toISOString/UTC — lihat catatan di backend/src/lib/dates.ts soal
// jebakan pergeseran tanggal serupa.
export function rentalDays(start: string, end: string, mode: RentalDayMode | null): number {
  const ms = new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime();
  const nights = Math.round(ms / 86_400_000);
  return mode === 'per_malam' ? Math.max(1, nights) : Math.max(1, nights + 1);
}

// Label lama sewa "2H1M" (bagian E, migration 072, brief 23 Nov 2026) --
// SATU helper, dipakai di struk WA/Nota A4/struk thermal/ringkasan Catat
// Transaksi/Transaksi Aktif/Riwayat (brief eksplisit: jangan diduplikasi).
// Murni TEKS -- tidak menyentuh harga/denda/stok sama sekali, dan harga
// tetap selalu "/hari" di katalog/tarif bertingkat (tidak disentuh style
// ini). style null (baris lama/belum diatur) ditafsirkan 'hari', sama
// pola rental_day_mode (migration 049) -- regresi: tampilan identik
// sebelum fitur ini ada. 'hari_malam' CUMA berarti sesuatu untuk mode
// per_malam (N malam -> N+1 hari, mis. 1 malam = "2H1M") -- dipanggil
// dengan style 'hari' untuk rental per_hari_kalender di semua call site
// (keputusan koordinator: rental_day_mode='per_hari_kalender' tidak
// pernah melihat pengaturan ini).
export type DurationLabelStyle = 'hari' | 'hari_malam' | null;

// rentalDayMode WAJIB diperiksa DI SINI (bukan tiap call site) --
// snapshot duration_label_style tetap bisa 'hari_malam' walau rental
// belakangan pindah ke rental_day_mode='per_hari_kalender' (owner pernah
// memilih 2H1M, lalu ganti mode) -- "N+1H/NM" cuma bermakna untuk sewa
// per MALAM, jadi dipaksa 'hari' kalau mode bukan 'per_malam', terlepas
// dari nilai style yang tersimpan (catatan review koordinator 23 Nov
// 2026). Satu titik pemeriksaan ini mencegah kalau-kalau yang sama harus
// diulang di 6+ tempat pemakaian (struk WA/Nota/thermal/ringkasan Catat
// Transaksi/Transaksi Aktif/Riwayat).
// Label "2H1M" (brief 23 Nov 2026, lalu diperluas 24 Nov 2026 untuk
// per_hari_kalender -- Wasup: "1 kali sewa = 2 hari 1 malam" meski
// rentalDayMode mereka per_hari_kalender, bukan per_malam) -- dua rumus
// BEDA sengaja karena makna `days` beda per mode: di per_malam, `days`
// SUDAH berarti jumlah malam (ambil Sabtu/kembali Minggu = 1), jadi
// "N+1 hari N malam". Di per_hari_kalender (termasuk null, baris lama),
// `days` berarti jumlah hari KALENDER (ambil & kembali hari sama = 1),
// jadi "N hari N-1 malam" -- 1 hari tidak punya malam sama sekali, tetap
// "1 hari" biasa (bukan "1H0M"). Harga/denda/stok TIDAK membaca fungsi
// ini sama sekali -- murni teks tampilan.
export function formatRentalDuration(days: number, style: DurationLabelStyle, rentalDayMode: RentalDayMode | null): string {
  if (style === 'hari_malam') {
    if (rentalDayMode === 'per_malam') return `${days + 1}H${days}M`;
    if (days >= 2) return `${days}H${days - 1}M`;
  }
  return `${days} hari`;
}

// Harga bertingkat per-hari (migration 034, diadaptasi dari Bilbo-Outdoors
// src/pricing.ts — TAPI semantik beda sengaja, lihat komentar migrasinya:
// ini TARIF PER HARI itu sendiri, bukan total kumulatif ala Bilbo).
// price_per_day = tarif hari ke-1, day2Rate..day5Rate = tarif hari ke-2..5,
// extraDayRate = tarif tiap hari ke-6 dst. Total sewa N hari = jumlah
// tarif hari 1..min(N,5) + maks(0,N-5) x extraDayRate. Alat flat (semua
// tingkat sama dengan price_per_day) otomatis jadi N x harga flat.
//
// Salinannya di backend (backend/src/lib/pricing.ts) JUGA dipakai untuk
// denda keterlambatan bertingkat (backend/src/lib/penalty.ts
// computeTieredLateFee) — booking_items.*_at_booking (migration 034)
// menyimpan snapshot tarif ini per baris, diisi server-side saat
// transaksi dibuat (bukan dari sini/frontend).
export type ItemDayRates = {
  price_per_day: number;
  day2_rate: number;
  day3_rate: number;
  day4_rate: number;
  day5_rate: number;
  extra_day_rate: number;
};

function dailyRateForDay(rates: ItemDayRates, day: number): number {
  switch (day) {
    case 1:
      return rates.price_per_day;
    case 2:
      return rates.day2_rate;
    case 3:
      return rates.day3_rate;
    case 4:
      return rates.day4_rate;
    case 5:
      return rates.day5_rate;
    default:
      return rates.extra_day_rate;
  }
}

export function computeItemRentalPrice(rates: ItemDayRates, days: number): number {
  if (days <= 0) return 0;
  let total = 0;
  for (let day = 1; day <= Math.min(days, 5); day++) total += dailyRateForDay(rates, day);
  if (days > 5) total += (days - 5) * rates.extra_day_rate;
  return total;
}

// Template "Paket N hari" (Tahap 1, brief 2026-11 — tombol per-alat di
// ItemsScreen.tsx) -- diekstrak jadi fungsi murni (brief Pilih Skema
// Sewa 24 Nov 2026) supaya bisa dipakai ULANG oleh bulk-apply "Skema
// Sewa Kamu" DAN diuji paritas terhadap perilaku lama sebelum refactor.
// Hari 2..N = 0 (sudah termasuk harga paket di `price_per_day`), hari
// setelah paket (termasuk "hari ke-6 dst") = `overRate` -- SELALU
// diisi eksplisit (bukan dibiarkan kosong), pola fix 10 Nov 2026: field
// kosong akan mewarisi tingkat sebelumnya yang baru diisi 0, membuat
// hari setelah paket diam-diam gratis untuk paket < 5 hari.
export function computePackageTierRates(
  overRate: number,
  n: 2 | 3 | 4 | 5,
): { day2_rate: number; day3_rate: number; day4_rate: number; day5_rate: number; extra_day_rate: number } {
  return {
    day2_rate: 0,
    day3_rate: n >= 3 ? 0 : overRate,
    day4_rate: n >= 4 ? 0 : overRate,
    day5_rate: n >= 5 ? 0 : overRate,
    extra_day_rate: overRate,
  };
}

// Denda Rp0 Bagian B (brief 30 Nov 2026, koreksi koordinator) -- deteksi
// MURNI dari data tarif (TIDAK PERNAH menebak dari nama alat): sebuah
// alat "berharga paket" kalau day2_rate sungguhan 0 (computePackageTierRates
// SELALU membuat hari ke-2 jadi 0 untuk SEMUA paket >=2 hari) -- day2_rate
// bukan 0 berarti alat flat/bertingkat NORMAL, bukan pola paket sama
// sekali, kembalikan null (tidak ada peringatan apa pun).
//
// Panjang paket (N) lebih dipercaya dari `minRentalDays` TERSIMPAN
// (skema Paket business, migration 054) kalau ada -- fallback ke hitung
// 0 beruntun mulai day2 (day2, day3, day4, day5) kalau business tidak
// punya skema Paket eksplisit (bisa saja alat ini diatur manual tanpa
// skema Paket formal di Kelola Usaha).
//
// `certain` (koreksi koordinator, brief denda Rp0 lanjutan 30 Nov 2026)
// -- false kalau N cuma TEBAKAN dari hitung 0 beruntun yang kebetulan
// sampai mentok di day5 TANPA ada tarif lewat paket yang mengkonfirmasi
// (day2..day5 DAN extra_day_rate semuanya 0, tanpa min_rental_days) --
// kasus ini TIDAK BOLEH ditulis "terdeteksi harga paket 5 hari" (klaim
// presisi palsu) karena bisa saja alat ini sebenarnya tidak berpaket
// sama sekali, cuma kebetulan semua tingkatnya 0 (mis. rental yang
// belum pernah mengisi harga bertingkat apa pun).
export type PackageDaysDetection = { days: number; certain: boolean };

export function detectPackageDaysFromTiers(
  tiers: ItemDayRates,
  minRentalDays: number | null,
): PackageDaysDetection | null {
  if (tiers.day2_rate !== 0) return null;
  if (minRentalDays !== null && minRentalDays >= 2) return { days: minRentalDays, certain: true };
  const seq: [number, number][] = [
    [2, tiers.day3_rate],
    [3, tiers.day4_rate],
    [4, tiers.day5_rate],
  ];
  for (const [prevDay, rate] of seq) {
    if (rate !== 0) return { days: prevDay, certain: true };
  }
  // day2..day5 semua 0 -- day5 (N=5) dianggap pasti HANYA kalau
  // extra_day_rate mengkonfirmasi (terisi, bukan ikut 0) -- kalau
  // extra_day_rate JUGA 0, N sungguhan tidak diketahui.
  return { days: 5, certain: tiers.extra_day_rate !== 0 };
}

// Tarif "lewat paket" (hari ke-(N+1)) untuk panjang paket N yang
// SUDAH terdeteksi di atas -- day2..day5 kalau N<5, extra_day_rate
// kalau N>=5 (computePackageTierRates menyamakan day(N+1)..day5 DENGAN
// extra_day_rate, jadi membaca kolom mana pun di antaranya untuk N
// yang sama selalu konsisten).
export function tierAfterPackageDays(tiers: ItemDayRates, days: number): number {
  if (days <= 1) return tiers.day2_rate;
  if (days === 2) return tiers.day3_rate;
  if (days === 3) return tiers.day4_rate;
  if (days === 4) return tiers.day5_rate;
  return tiers.extra_day_rate;
}

// Peringatan tarif tidak wajar di Katalog (brief Wasup 1 Des 2026,
// Bagian 2) -- tiga pola independen, dipakai dengan NILAI YANG SUDAH
// DIRESOLVE (fullResolvedTiers, kosong sudah mewarisi tingkat
// sebelumnya), BUKAN tierRaw mentah -- supaya field kosong tidak
// dianggap 0 (koreksi koordinator). Urutan yang dibandingkan: day2,
// day3, day4, day5, extra_day_rate (price_per_day/hari-1 dibandingkan
// terpisah untuk (b), tidak ikut masuk rentetan (a)/(c)).
export type TierAnomalyReason = 'increasing' | 'above_day1' | 'zero_gap';

export function detectTierAnomalies(tiers: ItemDayRates): TierAnomalyReason[] {
  const seq = [tiers.day2_rate, tiers.day3_rate, tiers.day4_rate, tiers.day5_rate, tiers.extra_day_rate];
  const reasons: TierAnomalyReason[] = [];

  // (a) Tarif menanjak di antara hari SETELAH hari pertama -- SETIAP
  // pasangan berurutan di `seq` (termasuk day2->day3), kedua nilai > 0,
  // dan nilai berikutnya > nilai sebelumnya. Wasup: 0/7.500/15.000/
  // 22.500/30.000 -- day3(7.500)<day4(15.000)<day5(22.500)<extra(30.000)
  // semuanya naik & positif -> trigger. Tidak trigger pada paket normal
  // (lanjutan RATA, bukan naik) atau tarif menurun/flat.
  for (let i = 0; i < seq.length - 1; i++) {
    if (seq[i] > 0 && seq[i + 1] > 0 && seq[i + 1] > seq[i]) {
      reasons.push('increasing');
      break;
    }
  }

  // (b) Ada tarif hari lanjutan yang LEBIH MAHAL dari hari pertama --
  // Gorpcore (day5=375.000 > price_per_day=25.000), Malano (day6=600.000
  // > price_per_day=250.000). Independen dari (a). Guard price_per_day>0
  // (koreksi koordinator 1 Des 2026) -- form alat BARU yang "Sewa /Hari"
  // belum/baru diisi 0 akan membuat SETIAP tier lain (positif apa pun)
  // tampak "di atas hari pertama" secara keliru; tanpa baseline yang
  // valid, perbandingan ini tidak bermakna sama sekali.
  if (tiers.price_per_day > 0 && seq.some((v) => v > tiers.price_per_day)) {
    reasons.push('above_day1');
  }

  // (c) Tarif Rp0 SETELAH tarif positif mana pun di `seq` -- termasuk di
  // EKOR (mis. 15.000/10.000/10.000/0/0: zero_gap di day5 & extra).
  // Nol di AWAL (sebelum nilai positif pertama muncul di `seq`) adalah
  // pola paket normal (hari-hari gratis termasuk paket) dan TIDAK
  // trigger -- Borneo (45.000/0/0/45.000/67.500/90.000, h1=45.000 lalu
  // seq=[0,0,45.000,67.500,90.000]) juga TIDAK trigger lewat (c) karena
  // dua nol itu mendahului nilai positif pertama di seq (day4=45.000) --
  // (c) sengaja tidak bisa membedakannya dari paket 3 hari sungguhan;
  // yang menangkap Borneo adalah (a) (day4<day5<extra, naik & positif).
  if (findZeroGap(seq) !== null) {
    reasons.push('zero_gap');
  }

  return reasons;
}

// Posisi+jenis lubang nol -- dipisah dari detectTierAnomalies supaya
// buildTierAnomalyMessage bisa menulis kalimat yang BERBEDA untuk EKOR
// (semua nol dari situ sampai akhir -- "sewa lebih lama tidak menambah
// biaya", bisa jadi DISENGAJA) vs TENGAH (ada tarif berbayar lagi
// SETELAH nol itu -- lebih mencurigakan, "padahal hari sebelum dan
// sesudahnya berbayar"). dayNumber: index 0(day2)..4(extra) -> 2..6.
type ZeroGapInfo = { dayNumber: number; kind: 'middle' | 'tail' };

function findZeroGap(seq: number[]): ZeroGapInfo | null {
  const firstPositiveIndex = seq.findIndex((v) => v > 0);
  if (firstPositiveIndex === -1) return null;
  for (let i = firstPositiveIndex + 1; i < seq.length; i++) {
    if (seq[i] === 0) {
      const isTail = seq.slice(i).every((v) => v === 0);
      return { dayNumber: i + 2, kind: isTail ? 'tail' : 'middle' };
    }
  }
  return null;
}

// Satu kalimat GABUNGAN per alat (koreksi koordinator -- bukan tiga
// kotak terpisah yang bisa menumpuk). null kalau tidak ada anomali sama
// sekali (alat flat, tarif menurun, paket normal N 2-5 dengan lanjutan
// rata -- semuanya tidak memicu detectTierAnomalies di atas).
//
// Teks SENGAJA "Periksa tarif alat ini:" (BUKAN "mungkin salah ketik")
// -- koreksi koordinator 1 Des 2026: Rp0 di ekor bisa DISENGAJA (alat
// memang gratis setelah hari tertentu), jadi klaim "salah ketik" untuk
// SEMUA kasus menyesatkan. Total ditulis berpasangan "N hari RpX" (bukan
// deret bergaris miring) supaya tidak perlu menghitung sendiri bagian
// mana cocok dengan bagian mana.
export function buildTierAnomalyMessage(tiers: ItemDayRates): string | null {
  const reasons = detectTierAnomalies(tiers);
  if (reasons.length === 0) return null;
  const parts: string[] = [];
  if (reasons.includes('increasing')) {
    const totals = ([2, 3, 4, 5, 6] as const).map((n) => `${n} hari ${formatIDR(computeItemRentalPrice(tiers, n))}`).join(', ');
    parts.push(`tarif tiap hari dijumlahkan, totalnya jadi ${totals}`);
  }
  if (reasons.includes('above_day1')) {
    parts.push('ada tarif hari lanjutan yang lebih mahal dari hari pertama');
  }
  const seq = [tiers.day2_rate, tiers.day3_rate, tiers.day4_rate, tiers.day5_rate, tiers.extra_day_rate];
  const zeroGap = findZeroGap(seq);
  if (zeroGap) {
    parts.push(
      zeroGap.kind === 'tail'
        ? `hari ke-${zeroGap.dayNumber} dan seterusnya Rp0: sewa lebih lama tidak menambah biaya`
        : `hari ke-${zeroGap.dayNumber} Rp0, padahal hari sebelum dan sesudahnya berbayar`,
    );
  }
  return `Periksa tarif alat ini: ${parts.join('; ')}.`;
}

// Status pendek di bawah tiap kolom Hari ke-2..6 (tambahan brief Wasup,
// diminta Andi 1 Des 2026) -- murni dari NILAI MENTAH (kosong/null =
// belum diisi) + nilai HASIL resolve (kosong mewarisi tingkat
// sebelumnya), bukan dari tierRaw/resolvedTiers yang sudah tercampur.
// `rawValue===0` ARTINYA diketik eksplisit 0 oleh user (beda dari
// kosong yang KEBETULAN meresolve ke 0 lewat warisan -- dua kalimat
// beda, lihat test).
export type TierColumnKey = 'day2' | 'day3' | 'day4' | 'day5' | 'extra';

const TIER_COLUMN_DAY_NUMBER: Record<TierColumnKey, number> = { day2: 2, day3: 3, day4: 4, day5: 5, extra: 6 };
const TIER_COLUMN_PREV_LABEL: Record<TierColumnKey, string> = {
  day2: 'hari ke-1',
  day3: 'hari ke-2',
  day4: 'hari ke-3',
  day5: 'hari ke-4',
  extra: 'hari ke-5',
};

export function tierColumnStatusText(
  key: TierColumnKey,
  rawValue: number | null,
  resolvedValue: number,
  packageDetection: PackageDaysDetection | null,
): string | null {
  if (rawValue !== null) {
    // Diisi eksplisit -- nilai > 0 tidak butuh status apa pun.
    if (rawValue !== 0) return null;
    // 0 eksplisit: "Termasuk paket" kalau kolom ini ADA DI DALAM rentang
    // hari gratis paket yang terdeteksi PASTI (dayNumber <= N) --
    // selain itu (ambigu, atau di luar rentang paket -- itu konsep
    // "tarif lewat paket" yang beda, sudah ditangani peringatan "denda
    // Rp0" terpisah) tetap "Gratis".
    const dayNumber = TIER_COLUMN_DAY_NUMBER[key];
    const includedInPackage =
      packageDetection !== null && packageDetection.certain && dayNumber <= packageDetection.days;
    return includedInPackage ? 'Termasuk paket' : 'Gratis';
  }
  // Kosong -- mewarisi tingkat sebelumnya (resolveTiers di pemanggil).
  if (resolvedValue === 0) return `Ikut ${TIER_COLUMN_PREV_LABEL[key]}: gratis`;
  return `Ikut ${TIER_COLUMN_PREV_LABEL[key]}: ${formatIDR(resolvedValue)}`;
}

// Label harga Etalase (brief Wasup 1 Des 2026, Bagian 1) -- salinan
// SATU-KE-SATU dari backend/src/lib/pricing.ts (paritas diverifikasi
// backend/src/lib/__tests__/priceLabelParity.test.ts), reuse
// detectPackageDaysFromTiers/tierAfterPackageDays/computeItemRentalPrice
// yang SUDAH ADA di file ini (brief denda Rp0). Lihat komentar lengkap
// soal kind 'flat'/'ambiguous'/'package' di salinan backend.
export type PriceLabelInfo =
  | { kind: 'flat' }
  | { kind: 'ambiguous' }
  | { kind: 'package'; days: number; totalForDays: number; extraRate: number | null };

function tierForDayNumber(tiers: ItemDayRates, dayNumber: number): number {
  if (dayNumber <= 1) return tiers.price_per_day;
  if (dayNumber === 2) return tiers.day2_rate;
  if (dayNumber === 3) return tiers.day3_rate;
  if (dayNumber === 4) return tiers.day4_rate;
  if (dayNumber === 5) return tiers.day5_rate;
  return tiers.extra_day_rate;
}

export function derivePriceLabel(tiers: ItemDayRates, minRentalDays: number | null): PriceLabelInfo {
  const detection = detectPackageDaysFromTiers(tiers, minRentalDays);
  if (detection === null) return { kind: 'flat' };
  if (!detection.certain) return { kind: 'ambiguous' };

  const n = detection.days;
  const totalForDays = computeItemRentalPrice(tiers, n);
  const firstAfter = tierAfterPackageDays(tiers, n);
  const restDayNumbers: number[] = [];
  for (let d = n + 1; d <= 6; d++) restDayNumbers.push(d);
  const allEqual = restDayNumbers.every((d) => tierForDayNumber(tiers, d) === firstAfter);
  const extraRate = allEqual && firstAfter > 0 ? firstAfter : null;
  return { kind: 'package', days: n, totalForDays, extraRate };
}

// Bug Bagian 5 brief Wasup (1 Des 2026) -- form "Harga paket sendiri"
// (BundlesScreen.tsx) menulis placeholder "kosong = warisi" tapi SEMUA
// titik yang membaca tarifnya (NewBookingModal.tsx, bundleBookingRequest.ts,
// routes/etalase.ts) memperlakukan kosong (null) sebagai Rp0 lewat
// `?? 0` polos per kolom -- salah, karena resolveTiers() ItemsScreen
// (alat satuan) SUDAH mewarisi tingkat sebelumnya sejak lama, tapi
// paket "sendiri" tidak pernah punya resolver yang sama. SATU fungsi
// murni di sini (+ salinan backend/src/lib/pricing.ts, paritas
// diverifikasi test) dipakai di SEMUA titik itu -- pola PERSIS
// resolveTier()/resolveTiers() di ItemsScreen.tsx: kosong (null)
// mewarisi tingkat sebelumnya yang SUDAH diresolve, 0 eksplisit TETAP
// 0 (tidak ikut `??` karena bukan null/undefined). Terdampak live:
// 6 paket aktif (Bumi 5, Pendaki Santri 1) semua h2..h6 null -- kode
// ini TIDAK mengubah data tersimpan sama sekali, cuma cara membacanya.
export type BundleOwnTiersInput = {
  price_per_day: number | null;
  day2_rate: number | null;
  day3_rate: number | null;
  day4_rate: number | null;
  day5_rate: number | null;
  extra_day_rate: number | null;
};

export function resolveBundleOwnTiers(bundle: BundleOwnTiersInput): ItemDayRates {
  const day1 = bundle.price_per_day ?? 0;
  const day2 = bundle.day2_rate ?? day1;
  const day3 = bundle.day3_rate ?? day2;
  const day4 = bundle.day4_rate ?? day3;
  const day5 = bundle.day5_rate ?? day4;
  const extra = bundle.extra_day_rate ?? day5;
  return { price_per_day: day1, day2_rate: day2, day3_rate: day3, day4_rate: day4, day5_rate: day5, extra_day_rate: extra };
}

// Paket Alat Tahap 1 (brief 15 Nov 2026, migration 064) -- salinan
// frontend dari backend/src/lib/pricing.ts allocateBundlePrice dkk
// (satu definisi per runtime, pola sama computeItemRentalPrice di atas
// -- lihat migration 034). Dipakai NewBookingModal.tsx saat memecah
// paket jadi booking_items per komponen sebelum POST /bookings.
export type BundleComponent = { item_id: string; quantityPerBundle: number; catalogRates: ItemDayRates };

export function combinedComponentRates(components: BundleComponent[]): ItemDayRates {
  const sum = (key: keyof ItemDayRates) =>
    components.reduce((total, c) => total + c.catalogRates[key] * c.quantityPerBundle, 0);
  return {
    price_per_day: sum('price_per_day'),
    day2_rate: sum('day2_rate'),
    day3_rate: sum('day3_rate'),
    day4_rate: sum('day4_rate'),
    day5_rate: sum('day5_rate'),
    extra_day_rate: sum('extra_day_rate'),
  };
}

export function applyBundleDiscount(
  rates: ItemDayRates,
  discountType: 'percent' | 'nominal' | null,
  discountValue: number | null,
): ItemDayRates {
  if (!discountType || !discountValue) return rates;
  // Dibulatkan ke rupiah terdekat per tingkat (koordinator 16 Nov 2026,
  // pola sama backend/src/lib/pricing.ts) -- tarif ganjil × persen bisa
  // desimal.
  const apply = (v: number) =>
    Math.round(discountType === 'percent' ? Math.max(0, v * (1 - discountValue / 100)) : Math.max(0, v - discountValue));
  return {
    price_per_day: apply(rates.price_per_day),
    day2_rate: apply(rates.day2_rate),
    day3_rate: apply(rates.day3_rate),
    day4_rate: apply(rates.day4_rate),
    day5_rate: apply(rates.day5_rate),
    extra_day_rate: apply(rates.extra_day_rate),
  };
}

export type AllocatedComponent = { item_id: string; subtotalPerInstance: number };

export function allocateBundlePrice(components: BundleComponent[], totalPerInstance: number, days: number): AllocatedComponent[] {
  const standalone = components.map((c) => computeItemRentalPrice(c.catalogRates, days) * c.quantityPerBundle);
  const standaloneSum = standalone.reduce((a, b) => a + b, 0);

  if (standaloneSum <= 0) {
    const equal = Math.floor(totalPerInstance / components.length);
    const result = components.map((c) => ({ item_id: c.item_id, subtotalPerInstance: equal }));
    result[0].subtotalPerInstance += totalPerInstance - equal * components.length;
    return result;
  }

  const raw = standalone.map((s) => Math.floor((s / standaloneSum) * totalPerInstance));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const remainder = totalPerInstance - rawSum;

  return components.map((c, i) => ({ item_id: c.item_id, subtotalPerInstance: raw[i] + (i === 0 ? remainder : 0) }));
}

const DEPOSIT_LABEL: Record<string, string> = {
  ktp: 'KTP Asli',
  sim: 'SIM Asli',
  stnk: 'STNK Motor/Mobil',
  paspor: 'Paspor',
  uang: 'Deposit Uang Cash',
  lainnya: 'Jaminan Lainnya',
};

export function depositLabel(type: string): string {
  return DEPOSIT_LABEL[type] ?? type;
}

const FINE_LABEL: Record<string, string> = {
  keterlambatan: 'Denda Keterlambatan',
  kerusakan: 'Denda Kerusakan',
  kehilangan: 'Denda Kehilangan',
};

export function fineLabel(type: string): string {
  return FINE_LABEL[type] ?? type;
}

// subtotal = snapshot booking_items.subtotal (migration 034), dihitung
// SEKALI saat transaksi dibuat lewat computeItemRentalPrice() — bukan
// dihitung ulang dari price_per_day di sini, supaya struk tidak diam-diam
// berubah kalau harga katalog alat ini diedit belakangan. null = baris
// booking_items lama dari SEBELUM migration 034 (tidak di-backfill),
// fallback ke price_per_day * quantity * hari (perilaku lama).
export type ReceiptItem = {
  name: string;
  quantity: number;
  price_per_day: number;
  subtotal?: number | null;
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- opsional,
  // default undefined supaya struk tanpa field ini (construction site lama
  // yang belum diisi) tampil PERSIS seperti sebelum fitur ini ada (regresi).
  // Live dari katalog (lihat buildReceiptData/useHistory.ts), bukan snapshot.
  variant?: string | null;
  size?: string | null;
  color?: string | null;
  bundle_instance_id?: string | null;
  bundle_name?: string | null;
  bundle_quantity?: number | null;
};
export type ReceiptFine = {
  type: string;
  amount: number;
  description?: string | null;
  item_name?: string | null;
};

// Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration 066) --
// tipe TERPISAH dari ReceiptItem (bukan reuse) karena barang jual tidak
// punya tarif per-hari bertingkat, cuma harga satuan flat -- subtotal =
// harga × qty, tidak tergantung jumlah hari sewa sama sekali.
export type ReceiptSaleItem = {
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
};

// Pelunasan + Nota Cetak Ulang (brief 17 Nov 2026, migration 067) --
// riwayat pembayaran APA ADANYA dari booking_payments (termasuk baris
// trigger DP awal dan koreksi/refund negatif), dipakai struk WA/A4/
// thermal buat tampilkan daftar + status LUNAS/sisa.
export type ReceiptPayment = {
  amount: number;
  method: string | null;
  kind: string;
  note: string | null;
  paidAt: string;
};

export type ReceiptData = {
  bookingNumber: string;
  customerName: string;
  customerPhone: string;
  startDate: string;
  endDate: string;
  items: ReceiptItem[];
  saleItems: ReceiptSaleItem[];
  totalPrice: number;
  dpPaid: number;
  depositType: string | null;
  depositNote: string | null;
  depositStatus: 'ditahan' | 'dikembalikan' | null;
  // Jaminan Uang (brief 18 Des 2026) -- nominal deposits.amount, HANYA
  // bermakna kalau depositType === 'uang' dan amount > 0. Opsional,
  // default null/undefined supaya construction site lama (atau jaminan
  // non-uang) tampil PERSIS seperti sebelum field ini ada (regresi).
  depositAmount?: number | null;
  status: string;
  fines: ReceiptFine[];
  businessName: string;
  businessAddress?: string | null;
  businessLogoUrl?: string | null;
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027) -- nomor WA
  // rental (businesses.phone), TERKINI (bukan snapshot per booking --
  // pola sama mapsUrl di atas), ditampilkan di header struk thermal
  // HANYA kalau diisi. TIDAK dipakai di struk WA/Nota A4/gambar Bagikan
  // Nota (sengaja tidak diminta brief), hanya thermal.
  businessPhone?: string | null;
  // Snapshot (migration 049) — null = transaksi dari sebelum fitur ini,
  // ditafsirkan 'per_hari_kalender' oleh rentalDays(). Jangan pernah
  // diisi dari businesses.rental_day_mode yang SEDANG berlaku.
  rentalDayMode: RentalDayMode | null;
  // Snapshot batas jam kembali (migration 062) — null = ikuti jam ambil,
  // tidak ada baris "Kembali paling lambat" ditampilkan.
  returnDeadlineTime?: string | null;
  returnDeadlineNextDay?: boolean | null;
  // Opsional, default kosong/false -- supaya struk yang dibangun dari
  // TrackingScreen.tsx (belum diisi field ini) tetap identik seperti
  // sebelum fitur Pelunasan/Nota Ulang ada (regresi aman).
  payments?: ReceiptPayment[];
  isReprint?: boolean;
  reprintedAt?: string | null;
  // Mulai Sewa + ambil lebih awal (brief 23 Nov 2026) -- opsional, default
  // null/undefined supaya struk tanpa field ini (belum diisi) tetap
  // identik seperti sebelum fitur ini ada. timezone dipakai membaca
  // TANGGAL picked_up_at di zona rental (pola migration 053), bukan UTC.
  pickedUpAt?: string | null;
  timezone?: string | null;
  // Snapshot label lama sewa (migration 072) -- null = 'hari' (regresi).
  durationLabelStyle?: DurationLabelStyle;
  // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- snapshot per
  // transaksi (bookings.discount_*). Opsional, default kosong/0 supaya
  // struk tanpa diskon tampil PERSIS seperti sebelum fitur ini ada
  // (regresi). discount_amount cuma INFORMASI (baris struk) -- total
  // yang sungguhan dibayar tetap totalPrice apa adanya (vendor bisa
  // override manual, baris diskon tetap tampil sesuai snapshot).
  discountTypeName?: string | null;
  discountPercent?: number | null;
  discountAmount?: number;
  // Voucher Pelanggan Setia (migration 090) -- snapshot bookings.
  // voucher_discount_amount, TERPISAH dari baris diskon member di atas.
  // Opsional, default 0/undefined supaya struk tanpa voucher tampil
  // PERSIS seperti sebelum fitur ini ada (regresi).
  voucherDiscountAmount?: number;
  // Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) --
  // snapshot bookings.manual_discount_amount, TERPISAH dari diskon
  // member/voucher di atas. Opsional, default 0/undefined supaya struk
  // tanpa potongan manual tampil PERSIS seperti sebelum fitur ini ada
  // (regresi). Baris struk SELALU cuma "Potongan: -Rp X" TANPA alasan
  // (keputusan koordinator poin 2 -- alasan+nama pencatat hanya tampil
  // di Riwayat, tidak pernah di struk pelanggan) -- manualDiscountReason
  // SENGAJA TIDAK ADA field-nya di sini.
  manualDiscountAmount?: number;
  // Catatan Transaksi (16 Des 2026, migration 095, peminta Varisha
  // Outdoor -- mis. pilihan warna) -- snapshot bookings.note. Opsional,
  // kosong/undefined -> tidak ada baris "Catatan" sama sekali (regresi:
  // struk tanpa catatan PERSIS seperti sebelum fitur ini ada). SENGAJA
  // tampil ke pelanggan (form Catat Transaksi memberi tahu ini).
  note?: string | null;
  // Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
  // snapshot bookings.payment_plan. Opsional, default kosong/undefined
  // supaya struk tanpa field ini tetap identik seperti sebelum fitur
  // ini ada (regresi). Baris "Rencana bayar: X" di struk HANYA tampil
  // kalau diisi DAN transaksi belum LUNAS (lihat computeRemainingBalance)
  // -- sekali sudah ada pembayaran sungguhan, cara bayar RIIL dari
  // riwayat pembayaran (payments) yang relevan, bukan rencana awal.
  paymentPlan?: 'transfer' | 'qris' | 'cash' | null;
  // Gelombang 2 Bagian B (Google Maps, brief 1 Des 2026) -- CALLER yang
  // memutuskan nilai ini (null kalau toggle show_maps_on_receipt mati
  // ATAU maps_url belum diisi), bukan snapshot per booking seperti field
  // lain di atas (maps_url milik public_pages, bisa berubah kapan saja --
  // struk SELALU memakai nilai TERKINI, berbeda dari field2 ber-snapshot
  // di atas). Baris "Lokasi: ..." HANYA tampil di struk WA & Nota A4
  // kalau diisi -- disepakati TIDAK ditampilkan di struk thermal maupun
  // gambar Bagikan Nota (ruang terbatas, URL panjang).
  mapsUrl?: string | null;
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- opsional, default
  // kosong supaya struk tanpa biaya lain tampil PERSIS seperti sebelum
  // fitur ini ada (regresi). Baris terpisah per item, HANYA baris aktif
  // (deleted_at null) yang pernah sampai sini -- caller menyaring.
  extraCharges?: ReceiptExtraCharge[];
  // Baris "Dicatat" (brief 18 Des 2026, permintaan vendor Varisha) --
  // sumber: bookings.created_at. Opsional, default kosong/undefined
  // supaya construction site yang belum diisi (atau jalur lama) tidak
  // menampilkan baris ini sama sekali DAN header "Tanggal Cetak" jatuh
  // balik ke todayStr() lama (lihat formatReceiptPrintedDate) -- regresi
  // aman, bukan crash/blank.
  createdAt?: string | null;
  // Catatan di bawah struk (brief D#23, 2 Jan 2027, peminta Varisha --
  // migration 104). Nilai TERKINI dari businesses.receipt_footer_note
  // (BUKAN snapshot per transaksi -- pola sama mapsUrl di atas). Opsional,
  // kosong/undefined -> tidak ada baris tambahan apa pun (regresi:
  // struk tanpa field ini PERSIS seperti sebelum fitur ini ada). Baris
  // PALING BAWAH di struk WA/Nota A4/thermal/gambar Bagikan Nota.
  receiptFooterNote?: string | null;
};

export type ReceiptExtraCharge = { name: string; amount: number };

// Jual Cepat (brief 1 Des 2026, research/brief-jual-cepat-2026-12.md)
// -- tipe TERPISAH dari ReceiptData (bukan reuse), sesuai rencana yang
// disetujui koordinator: ReceiptData mewajibkan items/startDate/
// endDate/rentalDayMode/status sewa dkk yang tidak relevan sama sekali
// untuk penjualan tanpa sewa -- memaksakannya lebih berisiko
// (regresi di builder struk sewa yang tebal dengan logika sewa)
// daripada manfaat berbagi tipe. `lines` DIREUSE dari ReceiptSaleItem
// (barang jual tetap flat, tidak ada tarif per-hari di sini juga).
// Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) --
// dibangun DI ATAS Jual Cepat/sales. serviceOrder null/undefined =
// penjualan BIASA, tampilan sama persis seperti sebelum fitur ini ada
// (regresi dijamin by construction -- tidak ada field ini yang dibaca
// tanpa cek null dulu).
export type SaleServiceOrderData = {
  dueDate: string;
  dueTime: string | null;
  itemNote: string | null;
  workStatus: 'dikerjakan' | 'siap_diambil' | 'diambil';
  isPaid: boolean;
};

export type SaleReceiptData = {
  saleNumber: string;
  customerName: string;
  customerPhone: string | null;
  lines: ReceiptSaleItem[];
  // Nullable sejak migration 085: order jasa "Bayar saat ambil" belum
  // punya cara bayar saat diterima (koreksi koordinator -- memaksa
  // staf memilih cara bayar yang belum terjadi akan menampilkan info
  // palsu di struk/Riwayat).
  paymentMethod: 'tunai' | 'transfer' | 'qris' | null;
  totalPrice: number;
  status: 'selesai' | 'dibatalkan';
  businessName: string;
  businessAddress?: string | null;
  businessLogoUrl?: string | null;
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027) -- lihat
  // komentar di ReceiptData.businessPhone, sama persis di sini.
  businessPhone?: string | null;
  createdAt: string;
  // Zona RENTAL (brief 18 Des 2026) -- dipakai formatSaleReceiptDateTime()
  // supaya "Tanggal" struk ikut offset zona rental, bukan browser/UTC.
  // Opsional, default 'Asia/Jakarta' (lihat TZ_LABEL/TZ_OFFSET_HOURS).
  timezone?: string | null;
  isReprint?: boolean;
  reprintedAt?: string | null;
  serviceOrder?: SaleServiceOrderData | null;
  // Potongan Harga Manual (brief Varisha 2, migration 096) -- HANYA
  // Jual Cepat biasa (tanpa serviceOrder, RPC menolak kombinasi
  // keduanya). totalPrice SUDAH net-potongan -- field ini murni untuk
  // baris "Potongan: -Rp X" di struk, kosong/0 = tampilan persis
  // sebelum fitur ini (pola manualDiscountAmount ReceiptData sewa).
  manualDiscountAmount?: number;
  // Catatan di bawah struk (brief D#23, 2 Jan 2027) -- lihat komentar di
  // ReceiptData.receiptFooterNote, sama persis di sini (berlaku untuk
  // Jual Cepat/Tanda Terima Jasa juga).
  receiptFooterNote?: string | null;
};

const SALE_PAYMENT_METHOD_LABEL: Record<string, string> = {
  tunai: 'Tunai',
  transfer: 'Transfer',
  qris: 'QRIS',
};

// Satu tempat untuk menerjemahkan payment_method NULLABLE (migration
// 085) -- dipakai struk WA/Nota A4/thermal/gambar Nota supaya ketiganya
// selalu sepakat, bukan masing-masing menebak sendiri.
export function saleReceiptPaymentLabel(data: SaleReceiptData): string {
  if (data.paymentMethod) return SALE_PAYMENT_METHOD_LABEL[data.paymentMethod] ?? data.paymentMethod;
  if (data.serviceOrder && !data.serviceOrder.isPaid) return 'Bayar saat ambil';
  return '-';
}

function serviceOrderDueLine(so: SaleServiceOrderData): string {
  return `Janji selesai: ${formatDateIndo(so.dueDate)}${so.dueTime ? ` ${so.dueTime}` : ''}`;
}

// Pola PERSIS generateWhatsAppReceipt -- cuma lebih sederhana karena
// tidak ada tanggal sewa/jaminan/status telat/denda sama sekali (brief
// eksplisit: "tanpa tanggal sewa, jaminan, maupun status sewa"). Judul
// jadi "TANDA TERIMA JASA" kalau order jasa (migration 085).
export function generateSaleWhatsAppReceipt(data: SaleReceiptData): string {
  const linesText = data.lines
    .map((l) => `• ${l.name} (${l.quantity}x) @${formatIDR(l.unitPrice)} = ${formatIDR(l.subtotal)}`)
    .join('\n');
  const so = data.serviceOrder;
  const title = so ? 'TANDA TERIMA JASA' : 'NOTA PENJUALAN';

  return `${data.isReprint ? `*SALINAN -- dicetak ulang ${formatDateIndo(data.reprintedAt ?? '')}*\n` : ''}*${title} - ${data.businessName.toUpperCase()}*
No. Penjualan: *${data.saleNumber}*
---------------------------------------
Pembeli: *${data.customerName || 'Pembeli umum'}*${data.customerPhone ? `\nWhatsApp: ${data.customerPhone}` : ''}
Tanggal: ${formatSaleReceiptDateTime(data.createdAt, data.timezone)}
---------------------------------------
*BARANG/JASA:*
${linesText}
---------------------------------------${so ? `\n${serviceOrderDueLine(so)}${so.itemNote ? `\nCatatan: ${so.itemNote}` : ''}\n---------------------------------------` : ''}
${data.manualDiscountAmount && data.manualDiscountAmount > 0 ? `Potongan: -${formatIDR(data.manualDiscountAmount)}\n` : ''}Cara Bayar: ${saleReceiptPaymentLabel(data)}
*TOTAL: ${formatIDR(data.totalPrice)}*${data.status === 'dibatalkan' ? '\n\n*PENJUALAN INI SUDAH DIBATALKAN*' : ''}
---------------------------------------
${data.businessName}${data.businessAddress ? `\n${data.businessAddress}` : ''}${
    data.receiptFooterNote?.trim() ? `\n\n${data.receiptFooterNote.trim()}` : ''
  }`;
}

// toDateStrInTzFrontend: versi ringan toDateStrInTz (backend/src/lib/
// dates.ts) untuk dipakai di frontend -- offset WIB/WITA/WIT dihitung
// manual (Indonesia tanpa DST, CLAUDE.md bagian 4), BUKAN lewat
// toLocaleDateString (tergantung locale/timezone browser, bisa beda dari
// zona RENTAL kalau staf mengakses dari luar zona itu).
const TZ_OFFSET_HOURS: Record<string, number> = {
  'Asia/Jakarta': 7,
  'Asia/Makassar': 8,
  'Asia/Jayapura': 9,
};

// Dipisah dari formatPickedUpEarlyLine() (dulu inline di sana) supaya
// bisa dipakai ulang oleh buildReminderMessage() (Ingatkan via WA, brief
// 1 Des 2026) -- SATU rumus offset zona rental dipakai di MANA PUN ISO
// timestamp (due_at/picked_up_at/dll) perlu ditampilkan sebagai tanggal+
// jam lokal zona rental, bukan zona browser.
export function formatDateTimeInTz(isoString: string, timezone: string | null | undefined): { dateStr: string; hh: string; mm: string } {
  const offsetHours = TZ_OFFSET_HOURS[timezone ?? 'Asia/Jakarta'] ?? 7;
  const localMs = new Date(isoString).getTime() + offsetHours * 3_600_000;
  const local = new Date(localMs);
  const dateStr = `${local.getUTCFullYear()}-${pad2(local.getUTCMonth() + 1)}-${pad2(local.getUTCDate())}`;
  return { dateStr, hh: pad2(local.getUTCHours()), mm: pad2(local.getUTCMinutes()) };
}

// Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026,
// research/brief-perbaikan-tanggal-utc-2026-12.md) -- SATU fungsi murni
// dipakai di SELURUH tempat yang sebelumnya mengambil tanggal lewat
// `isoString.slice(0, 10)`/`slice(5, 7)` langsung dari timestamp UTC
// (created_at/paid_at/cancel_forfeit_at/dll) tanpa konversi zona --
// kejadian 00.00-06.59 WIB jatuh ke tanggal KEMARIN (bahkan bulan/tahun
// sebelumnya kalau pas tanggal 1), karena UTC selalu 7+ jam di belakang
// WIB/WITA/WIT. Pola sama `toDateStrInTz()` backend (`dates.ts`), offset
// manual (Indonesia tanpa DST) -- tapi fungsi TERPISAH, bukan dipanggil
// lintas backend/frontend (keduanya murni, duplikasi kecil ini sengaja).
export function toDateStrInTz(isoString: string, timezone: string | null | undefined): string {
  return formatDateTimeInTz(isoString, timezone).dateStr;
}

// Suffix offset ISO ("+07:00" dst) untuk batas query rentang tanggal/
// tahun (mis. `${year}-01-01T00:00:00${tzOffsetSuffix(tz)}`) -- supaya
// Postgres membandingkan timestamptz terhadap batas zona RENTAL yang
// benar, bukan UTC/WIB tetap kalau rentalnya WITA/WIT (migration 053).
export function tzOffsetSuffix(timezone: string | null | undefined): string {
  const offsetHours = TZ_OFFSET_HOURS[timezone ?? 'Asia/Jakarta'] ?? 7;
  return `+${pad2(offsetHours)}:00`;
}

const TZ_LABEL: Record<string, string> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
};

const SHORT_MONTH_NAMES_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

// Bug 18 Des 2026: tanggal struk Jual Cepat/Order Jasa sebelumnya cuma
// `data.createdAt.slice(0,10)` dari timestamp UTC -- penjualan jam
// 00:00-06:59 WIB tercetak TANGGAL KEMARIN (potongan string UTC, bukan
// tanggal lokal zona rental). SATU helper "18 Des 2026, 14.32 WIB" dari
// formatDateTimeInTz() yang SAMA dipakai buildReminderMessage/
// formatPickedUpEarlyLine -- offset zona RENTAL, bukan browser/UTC.
export function formatSaleReceiptDateTime(isoString: string, timezone: string | null | undefined): string {
  const { dateStr, hh, mm } = formatDateTimeInTz(isoString, timezone);
  const [year, month, day] = dateStr.split('-').map(Number);
  const label = TZ_LABEL[timezone ?? 'Asia/Jakarta'] ?? 'WIB';
  return `${day} ${SHORT_MONTH_NAMES_ID[month - 1]} ${year}, ${hh}.${mm} ${label}`;
}

// Header Nota A4 "Tanggal Cetak" (brief Dicatat 18 Des 2026, diminta
// vendor Varisha) -- SEKARANG sumbernya bookings.created_at (zona
// rental), bukan todayStr() browser saat modal dibuka. createdAt
// kosong/undefined (construction site lama yang belum diisi field ini)
// -- fallback PERSIS ke perilaku lama (todayStr()), regresi aman.
export function formatReceiptPrintedDate(createdAt: string | null | undefined, timezone: string | null | undefined): string {
  if (!createdAt) return formatDateIndo(todayStr());
  const { dateStr } = formatDateTimeInTz(createdAt, timezone);
  return formatDateIndo(dateStr);
}

// Baris "Diambil: {tanggal jam}" (brief 23 Nov 2026 bagian A) -- CUMA
// tampil kalau TANGGAL picked_up_at (di zona rental) berbeda dari
// start_date. Sama kalau diambil tepat waktu -> baris tidak muncul,
// supaya struk lama/transaksi yang diambil normal tampil PERSIS seperti
// sebelum fitur ini ada. SATU helper, dipakai struk WA/Nota A4/thermal.
export function formatPickedUpEarlyLine(startDate: string, pickedUpAt: string | null | undefined, timezone: string | null | undefined): string | null {
  if (!pickedUpAt) return null;
  const { dateStr: pickedUpDateStr, hh, mm } = formatDateTimeInTz(pickedUpAt, timezone);
  if (pickedUpDateStr === startDate) return null;
  return `Diambil: ${formatDateIndo(pickedUpDateStr)} ${hh}:${mm}`;
}

// Pelunasan (brief 17 Nov 2026) -- SATU sumber "sisa tagihan" dipakai di
// kartu Transaksi Aktif, Riwayat, Nota/struk, ekspor, dan Laporan. Rumus
// = sewa+barang jual (totalPrice SUDAH gabungan sejak migration 066) +
// denda - total dibayar. paidTotal HARUS selalu booking.dp_paid (cache
// yang disinkronkan trigger/RPC add_booking_payment) -- BUKAN Σ
// booking_payments dihitung ulang di tempat lain, supaya angka ini
// selalu sinkron dengan sisa tagihan yang divalidasi RPC saat pelunasan
// (catatan koordinator 17 Nov 2026). SENGAJA TIDAK di-clamp ke 0 --
// kalau hasilnya negatif ("lebih bayar", mis. setelah Ubah Alat/Ubah
// Jadwal mengurangi total setelah sudah dibayar), pemanggil yang
// menentukan tampilannya sendiri (lihat remainingLabel di bawah),
// supaya vendor sadar ada uang yang mesti dikembalikan/dikoreksi,
// bukan diam-diam disembunyikan jadi "LUNAS".
// extraChargesTotal (Biaya Lain, Bagian A Gelombang 3, migration 087) --
// default 0 supaya pemanggil lama (kalau ada yang belum diperbarui)
// tetap identik perilakunya (regresi aman). TERPISAH dari harga sewa
// (seperti denda) -- Perpanjang/Ubah Jadwal/Ubah Alat/diskon member
// tidak pernah menyentuhnya.
export function computeRemainingBalance(totalPrice: number, penaltiesTotal: number, paidTotal: number, extraChargesTotal = 0): number {
  return totalPrice + penaltiesTotal + extraChargesTotal - paidTotal;
}

// Pelanggan + Member/Diskon (brief 23 Nov 2026) -- PRATINJAU diskon di
// form Catat Transaksi/Perpanjang/Ubah Alat SEBELUM submit. Sumber
// kebenaran SUNGGUHAN tetap create_booking_atomic() (migration 073) yang
// menghitung ulang dari baris booking_items/booking_sale_items yang
// SUDAH tersimpan -- helper ini murni untuk menampilkan angka yang sama
// di layar sebelum disimpan, rumusnya SENGAJA sesederhana mungkin (SUM x
// persen/100 dibulatkan) supaya gampang dicocokkan manual terhadap hasil
// RPC (bukan 2 implementasi rumus harga terpisah seperti
// computeItemRentalPrice).
export function computeDiscountAmount(brutoRental: number, brutoSaleItems: number, percent: number, appliesToSaleItems: boolean): number {
  const bruto = brutoRental + (appliesToSaleItems ? brutoSaleItems : 0);
  return Math.round((bruto * percent) / 100);
}

// Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- salinan
// PERSIS backend/src/lib/pricing.ts computeVoucherDiscountAmount(), lihat
// komentar di sana untuk rumus lengkap. HANYA dipakai NewBookingModal.tsx
// untuk pratinjau booking BARU sebelum submit -- Perpanjang/Ubah
// Jadwal/Ubah Alat (backend routes/trackings.ts) TIDAK pernah menghitung
// ulang voucher dari rumus ini, cuma mengurangkan snapshot flat apa
// adanya lewat applyFlatDiscountsToBruto() (koreksi 7 Des 2026, brief
// potongan manual -- komentar versi sebelumnya keliru mengaku dipakai di
// ketiga endpoint itu).
export type VoucherType = 'nominal' | 'percent' | 'percent_capped';

export function computeVoucherDiscountAmount(
  bruto: number,
  memberDiscountAmount: number,
  combineWithMemberDiscount: boolean,
  voucherType: VoucherType,
  voucherValue: number,
  voucherPercentCap: number | null
): number {
  const base = combineWithMemberDiscount ? bruto - memberDiscountAmount : bruto;
  let amount: number;
  switch (voucherType) {
    case 'nominal':
      amount = voucherValue;
      break;
    case 'percent':
      amount = Math.round((base * voucherValue) / 100);
      break;
    case 'percent_capped':
      amount = Math.round((base * voucherValue) / 100);
      if (voucherPercentCap != null) amount = Math.min(amount, voucherPercentCap);
      break;
  }
  return Math.max(0, Math.min(amount, base));
}

// Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) -- salinan
// PERSIS backend/src/lib/pricing.ts computeManualDiscountAmount(). Dipakai
// NewBookingModal.tsx untuk pratinjau sebelum submit -- diterapkan
// TERAKHIR (setelah diskon member + voucher), diklem ke sisa brutoBase
// supaya ketiga potongan gabungan tidak pernah melebihi brutoBase.
// Paritas dengan salinan backend diverifikasi pricingParity.test.ts.
export function computeManualDiscountAmount(
  brutoBase: number,
  memberDiscountAmount: number,
  voucherDiscountAmount: number,
  requestedAmount: number,
): number {
  const remaining = Math.max(0, brutoBase - memberDiscountAmount - voucherDiscountAmount);
  return Math.min(Math.max(0, requestedAmount || 0), remaining);
}

// Rincian di atas "Total Tagihan Sewa" (brief 1 Des 2026, Catat
// Transaksi) -- MURNI penyusun tampilan dari angka yang SUDAH dihitung
// form (selectedEntries/explodedBundles/selectedSaleEntries/
// discountAmount di NewBookingModal.tsx) -- TIDAK ADA rumus harga baru
// di sini sama sekali. Paket = SATU baris ringkas (totalForAllInstances
// -- sudah dipotong proporsional kalau ada komponen yang di-override/
// dihapus, lihat explodeBundleToComponents), detail komponennya cuma
// dibawa di `components` untuk expand opsional per paket, TIDAK ikut
// dijumlah terpisah (sudah termasuk di subtotal baris paket itu sendiri).
//
// TIDAK ADA parameter "disesuaikan manual" -- NewBookingModal.tsx tidak
// pernah punya field override total (beda dari Ubah Jadwal/Ubah Alat),
// jadi skenario itu TIDAK BISA terjadi di form ini (koreksi koordinator
// 1 Des 2026, dihapus dari rencana awal supaya tidak jadi kode mati).
export type TransactionSummaryLine = {
  kind: 'item' | 'bundle' | 'sale' | 'discount' | 'extra_charge';
  label: string;
  // Positif untuk alat/paket/barang jual, NEGATIF untuk diskon --
  // SUM seluruh baris (termasuk diskon) = totalPrice form, dibuktikan
  // lewat test terhadap payload sungguhan, bukan diasumsikan dari
  // konstruksi (koreksi koordinator poin 2).
  subtotal: number;
  components?: { label: string; subtotal: number }[];
};

export function buildTransactionSummaryLines(params: {
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- opsional,
  // default undefined supaya pemanggil lama (belum diisi field ini) tetap
  // identik (label tanpa detail, invariant sum tidak berubah sama sekali
  // -- detail murni teks label, tidak pernah mengubah subtotal).
  items: { name: string; variant?: string | null; size?: string | null; color?: string | null; quantity: number; subtotal: number }[];
  bundles: {
    name: string;
    quantity: number;
    subtotal: number;
    components: { name: string; variant?: string | null; size?: string | null; color?: string | null; quantity: number; subtotal: number }[];
  }[];
  saleItems: { name: string; quantity: number; subtotal: number }[];
  discount: { label: string; amount: number } | null;
  // Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- baris
  // TERPISAH dari diskon member (keduanya bisa nonzero bersamaan kalau
  // rental ini menggabungkan), OPSIONAL/default null -- tidak mengubah
  // invariant sum untuk pemanggil lama yang belum tahu soal voucher.
  voucher?: { amount: number } | null;
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- OPSIONAL, default
  // [] supaya pemanggil lama (tanpa biaya lain) tetap identik perilakunya
  // (invariant sumTransactionSummaryLines===totalPrice SEWA+BARANG-DISKON
  // tetap berlaku tanpa parameter ini). Kalau diisi, jumlah baris menjadi
  // totalPrice + Σbiaya lain -- caller (NewBookingModal.tsx) yang
  // membandingkan ke kotak Total yang SUDAH termasuk biaya lain.
  extraCharges?: { name: string; amount: number }[];
  // Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) -- baris
  // TERPISAH dari diskon member/voucher, OPSIONAL/default null. Label
  // ini TAMPIL DI FORM STAF SAJA (ringkasan sebelum Simpan) jadi BOLEH
  // menyertakan alasan -- beda dari struk pelanggan (WA/Nota/thermal/
  // gambar) yang SELALU cuma "Potongan" tanpa alasan (keputusan
  // koordinator poin 2, lihat ReceiptData.manualDiscountAmount).
  manualDiscount?: { amount: number; reason: string } | null;
}): TransactionSummaryLine[] {
  const lines: TransactionSummaryLine[] = [];
  for (const it of params.items) {
    const detail = formatItemDetails(it.variant, it.size, it.color);
    const name = detail ? `${it.name} (${detail})` : it.name;
    lines.push({ kind: 'item', label: `${name} ×${it.quantity}`, subtotal: it.subtotal });
  }
  for (const b of params.bundles) {
    lines.push({
      kind: 'bundle',
      label: `📦 ${b.name} ×${b.quantity}`,
      subtotal: b.subtotal,
      components: b.components.map((c) => {
        const detail = formatItemDetails(c.variant, c.size, c.color);
        const name = detail ? `${c.name} (${detail})` : c.name;
        return { label: `${name} ×${c.quantity}`, subtotal: c.subtotal };
      }),
    });
  }
  for (const s of params.saleItems) {
    lines.push({ kind: 'sale', label: `${s.name} (jual) ×${s.quantity}`, subtotal: s.subtotal });
  }
  if (params.discount && params.discount.amount > 0) {
    lines.push({ kind: 'discount', label: `Diskon ${params.discount.label}`, subtotal: -params.discount.amount });
  }
  if (params.voucher && params.voucher.amount > 0) {
    lines.push({ kind: 'discount', label: 'Voucher setia', subtotal: -params.voucher.amount });
  }
  if (params.manualDiscount && params.manualDiscount.amount > 0) {
    lines.push({
      kind: 'discount',
      label: `Potongan (${params.manualDiscount.reason})`,
      subtotal: -params.manualDiscount.amount,
    });
  }
  for (const c of params.extraCharges ?? []) {
    lines.push({ kind: 'extra_charge', label: `Biaya Lain (${c.name})`, subtotal: c.amount });
  }
  return lines;
}

export function sumTransactionSummaryLines(lines: TransactionSummaryLine[]): number {
  return lines.reduce((sum, l) => sum + l.subtotal, 0);
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  tunai: 'Tunai',
  transfer: 'Transfer',
  qris: 'QRIS',
};

// Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
// vocabulary 'transfer'/'qris'/'cash' SAMA PERSIS booking_requests.
// payment_method (migration 037) dan bookings.payment_plan (077) --
// SENGAJA map label TERPISAH dari PAYMENT_METHOD_LABEL di atas, yang
// vocabulary-nya 'tunai' (dp_method/booking_payments.method) -- dua
// field beda arti (rencana vs pembayaran sungguhan sudah terjadi),
// jangan dicampur jadi satu map walau labelnya mirip.
export const PAYMENT_PLAN_LABEL: Record<string, string> = {
  transfer: 'Transfer Bank',
  qris: 'QRIS',
  cash: 'Tunai saat ambil',
};

export const PAYMENT_KIND_LABEL: Record<string, string> = {
  dp: 'DP',
  pelunasan: 'Pelunasan',
  pembayaran: 'Pembayaran',
  koreksi: 'Koreksi/Refund',
};

const BOOKING_STATUS_LABEL: Record<string, string> = {
  dipesan: 'Siap Diambil',
  aktif: 'Sedang Disewa',
  telat: 'TERLAMBAT',
  selesai: 'Selesai',
  dibatalkan: 'Dibatalkan',
};

export function bookingStatusLabel(status: string): string {
  return BOOKING_STATUS_LABEL[status] ?? status;
}

// Kelompokkan baris struk ber-bundle_instance_id sama jadi satu grup
// "Paket X ×N" (dipakai struk WA di atas, dan bisa dipakai tampilan
// lain, mis. InvoiceModal.tsx/TrackingScreen.tsx) -- baris tanpa
// penanda tetap satu grup sendiri-sendiri (bundleName null).
export type ReceiptItemGroup = { bundleName: string | null; bundleQuantity: number | null; items: ReceiptItem[] };

export function groupReceiptItemsByBundle(items: ReceiptItem[]): ReceiptItemGroup[] {
  const groups: ReceiptItemGroup[] = [];
  const instanceIndex = new Map<string, number>();
  for (const item of items) {
    if (item.bundle_instance_id) {
      const existingIdx = instanceIndex.get(item.bundle_instance_id);
      if (existingIdx != null) {
        groups[existingIdx].items.push(item);
        continue;
      }
      instanceIndex.set(item.bundle_instance_id, groups.length);
      groups.push({ bundleName: item.bundle_name ?? null, bundleQuantity: item.bundle_quantity ?? null, items: [item] });
    } else {
      groups.push({ bundleName: null, bundleQuantity: null, items: [item] });
    }
  }
  return groups;
}

export function generateWhatsAppReceipt(data: ReceiptData): string {
  const days = rentalDays(data.startDate, data.endDate, data.rentalDayMode);
  const itemsText = groupReceiptItemsByBundle(data.items)
    .map((group) => {
      const line = (i: ReceiptItem) => {
        const detail = formatItemDetails(i.variant, i.size, i.color);
        const name = detail ? `${i.name} (${detail})` : i.name;
        return `• ${name} (${i.quantity}x) = ${formatIDR(i.subtotal ?? i.price_per_day * i.quantity * days)}`;
      };
      if (!group.bundleName) return group.items.map(line).join('\n');
      const header = `• Paket ${group.bundleName}${group.bundleQuantity && group.bundleQuantity > 1 ? ` x${group.bundleQuantity}` : ''}`;
      return [header, ...group.items.map((i) => `   - ${line(i).slice(2)}`)].join('\n');
    })
    .join('\n');

  const totalFines = data.fines.reduce((sum, f) => sum + f.amount, 0);
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH dari
  // harga sewa (seperti denda), kosong = regresi.
  const extraCharges = data.extraCharges ?? [];
  const extraChargesTotal = extraCharges.reduce((sum, c) => sum + c.amount, 0);
  // Pelunasan (brief 17 Nov 2026) -- sisa tagihan SEKARANG termasuk
  // denda (lihat computeRemainingBalance), tidak lagi cuma totalPrice-
  // dpPaid seperti sebelumnya.
  const remaining = computeRemainingBalance(data.totalPrice, totalFines, data.dpPaid, extraChargesTotal);
  // Perbaikan bug tampilan (koordinator 17 Nov 2026, ditemukan dari Nota
  // reprint Pelunasan): "Total Tagihan" SEBELUMNYA cuma data.totalPrice
  // (sewa+barang jual), tidak pernah termasuk denda -- padahal "Sisa
  // Pembayaran"/LUNAS di bawahnya SUDAH termasuk denda (computeRemaining
  // Balance), jadi dua angka itu tidak nyambung dan pelanggan bisa
  // mengira salah hitung/lebih bayar. totalTagihan di sini SEKARANG
  // SELALU = data.totalPrice + totalFines (data.totalPrice tetap angka
  // akhir sewa+barang jual yang dipercaya -- bisa diedit manual vendor,
  // TIDAK dihitung ulang dari jumlah item di sini, pola yang sama
  // seperti sebelumnya). Biaya Lain (migration 087) ikut ditambahkan,
  // sama seperti denda.
  const totalTagihan = data.totalPrice + totalFines + extraChargesTotal;

  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- terpisah dari
  // alat sewa, tidak tergantung jumlah hari.
  const saleItemsText = data.saleItems
    .map((s) => `• ${s.name} (${s.quantity}x) @${formatIDR(s.unitPrice)} = ${formatIDR(s.subtotal)}`)
    .join('\n');
  const saleItemsTotal = data.saleItems.reduce((sum, s) => sum + s.subtotal, 0);
  const rentalSubtotal = data.items.reduce(
    (sum, i) => sum + (i.subtotal ?? i.price_per_day * i.quantity * days),
    0,
  );

  // Rincian Denda (brief 17 Nov 2026: dipindah ke SEBELUM Total Tagihan,
  // sebelumnya muncul setelah Jaminan Sewa di bagian bawah struk --
  // isi/itemisasinya TIDAK berubah, cuma posisinya).
  let finesText = '';
  if (data.fines.length > 0) {
    finesText =
      `*RINCIAN DENDA:*\n` +
      data.fines
        .map(
          (f) =>
            `• [${fineLabel(f.type)}${f.item_name ? ` - ${f.item_name}` : ''}] ${f.description ?? ''}: ${formatIDR(f.amount)}`,
        )
        .join('\n') +
      `\nTotal Denda: *${formatIDR(totalFines)}*`;
  }

  const paymentsText = (data.payments ?? [])
    .map(
      (p) =>
        `• ${formatDateIndo(toDateStrInTz(p.paidAt, data.timezone))} ${PAYMENT_KIND_LABEL[p.kind] ?? p.kind}${p.method ? ` (${PAYMENT_METHOD_LABEL[p.method] ?? p.method})` : ''}: ${formatIDR(p.amount)}`,
    )
    .join('\n');

  return `${data.isReprint ? `*SALINAN -- dicetak ulang ${formatDateIndo(data.reprintedAt ?? '')}*\n` : ''}*NOTA SEWA - ${data.businessName.toUpperCase()}*
Kode Booking: *${data.bookingNumber}*${data.createdAt ? `\nDicatat: ${formatSaleReceiptDateTime(data.createdAt, data.timezone)}` : ''}
---------------------------------------
Penyewa: *${data.customerName}*
WhatsApp: ${data.customerPhone}
Mulai Sewa: ${formatDateIndo(data.startDate)}${
    formatPickedUpEarlyLine(data.startDate, data.pickedUpAt, data.timezone) ? `\n${formatPickedUpEarlyLine(data.startDate, data.pickedUpAt, data.timezone)}` : ''
  }
Tanggal Kembali: ${formatDateIndo(data.endDate)} (${formatRentalDuration(days, data.durationLabelStyle ?? null, data.rentalDayMode)})${
    data.returnDeadlineTime
      ? `\nKembali paling lambat: ${formatDateIndo(
          data.returnDeadlineNextDay || data.returnDeadlineTime === '00:00' ? addDaysStr(data.endDate, 1) : data.endDate,
        )}, ${data.returnDeadlineTime}`
      : ''
  }${data.mapsUrl ? `\nLokasi: ${data.mapsUrl}` : ''}

*DAFTAR PERALATAN:*
${itemsText}
${
  saleItemsText
    ? `\n*BARANG YANG DIBELI:*\n${saleItemsText}`
    : ''
}${data.note?.trim() ? `\nCatatan: ${data.note.trim()}` : ''}

---------------------------------------
Total Harga Sewa: *${formatIDR(rentalSubtotal)}*
${
  data.discountAmount && data.discountAmount > 0
    ? `Diskon ${data.discountTypeName ?? ''} ${data.discountPercent ?? 0}%: -${formatIDR(data.discountAmount)}\n`
    : ''
}${
  data.voucherDiscountAmount && data.voucherDiscountAmount > 0
    ? `Voucher Setia: -${formatIDR(data.voucherDiscountAmount)}\n`
    : ''
}${
  data.manualDiscountAmount && data.manualDiscountAmount > 0
    ? `Potongan: -${formatIDR(data.manualDiscountAmount)}\n`
    : ''
}${saleItemsText ? `Total Barang Jual: *${formatIDR(saleItemsTotal)}*\n` : ''}${
  finesText ? `${finesText}\n` : ''
}${extraCharges.length > 0 ? `${extraCharges.map((c) => `Biaya Lain (${c.name}): ${formatIDR(c.amount)}`).join('\n')}\n` : ''}Total Tagihan: *${formatIDR(totalTagihan)}*
Total Dibayar: ${formatIDR(data.dpPaid)}
${data.paymentPlan && remaining > 0 ? `Rencana bayar: ${PAYMENT_PLAN_LABEL[data.paymentPlan]}\n` : ''}${
  paymentsText
    ? `\n*RIWAYAT PEMBAYARAN:*\n${paymentsText}\n`
    : ''
}${
  remaining > 0
    ? `*Sisa Tagihan: ${formatIDR(remaining)}*`
    : remaining < 0
      ? `*Lebih Bayar: ${formatIDR(Math.abs(remaining))}*`
      : `*LUNAS*`
}
${
  data.depositType
    ? `\n*JAMINAN SEWA:*\nTipe: *${depositLabel(data.depositType)}*${
        data.depositType === 'uang' && data.depositAmount && data.depositAmount > 0
          ? `\nJumlah: *${formatIDR(data.depositAmount)}*`
          : ''
      }\nCatatan Jaminan: ${data.depositNote || '-'}\nStatus Jaminan: *${
        // Brief 15 Nov 2026: booking 'dipesan' belum sungguhan menerima
        // jaminan (barang+KTP belum diserahkan) -- jangan sebut "DITAHAN"
        // sebelum dikonfirmasi lewat dialog Ambil.
        data.depositStatus === 'dikembalikan'
          ? 'SUDAH DIKEMBALIKAN'
          : data.status === 'dipesan'
            ? 'AKAN DIMINTA SAAT AMBIL'
            : 'DITAHAN DI KASIR'
      }*`
    : ''
}

Status Sewa: *${BOOKING_STATUS_LABEL[data.status] ?? data.status}*

Terima kasih telah menyewa di ${data.businessName}!
${data.businessAddress ? `Alamat: ${data.businessAddress}` : ''}${
    data.receiptFooterNote?.trim() ? `\n\n${data.receiptFooterNote.trim()}` : ''
  }`;
}

// Ingatkan via WhatsApp (brief 1 Des 2026, research/brief-ingatkan-via-
// wa-2026-12.md) -- SATU fungsi dua jenis (usul koordinator, disetujui):
// greeting/daftar alat/penutup dibagikan, bagian tengah beda per `kind`.
// `dueAt` SELALU dipakai untuk KEDUA jenis (bukan end_date/
// return_deadline_time dirakit sendiri) -- sumber kebenaran yang SAMA
// dengan kartu Transaksi Aktif & perhitungan denda (sudah memuat Batas
// Jam Kembali migration 062, jaring "+1 hari", ambil lebih awal
// migration 072, zona rental), diverifikasi `GET /trackings` SELALU
// mengembalikan `due_at` untuk booking aktif apa pun (bukan cuma yang
// overdue) -- tidak perlu fallback menebak.
export type ReminderKind = 'telat' | 'jadwal_kembali';
export type ReminderData = {
  customerName: string;
  businessName: string;
  items: ReceiptItem[];
  dueAt: string;
  timezone: string | null;
  // Bagian A (kind='telat') saja -- diabaikan untuk 'jadwal_kembali'.
  includeFee?: boolean;
  suggestedLateFee?: number;
};

export function buildReminderMessage(kind: ReminderKind, data: ReminderData): string {
  const { dateStr, hh, mm } = formatDateTimeInTz(data.dueAt, data.timezone);
  const dueText = `${formatDateIndo(dateStr)} pukul ${hh}:${mm}`;

  const itemsText = groupReceiptItemsByBundle(data.items)
    .map((group) => {
      const line = (i: ReceiptItem) => `• ${i.name} (${i.quantity}x)`;
      if (!group.bundleName) return group.items.map(line).join('\n');
      const header = `• Paket ${group.bundleName}${group.bundleQuantity && group.bundleQuantity > 1 ? ` x${group.bundleQuantity}` : ''}`;
      return [header, ...group.items.map((i) => `   - ${i.name} (${i.quantity}x)`)].join('\n');
    })
    .join('\n');

  const greeting = `Halo Kak ${data.customerName}, mengingatkan dari ${data.businessName}.`;

  if (kind === 'telat') {
    const feeText =
      data.includeFee && data.suggestedLateFee != null
        ? `\nDenda keterlambatan berlaku sesuai ketentuan kami (perkiraan saat ini ${formatIDR(data.suggestedLateFee)}).`
        : '';
    return `${greeting}

Alat berikut sudah lewat batas kembali (${dueText}):
${itemsText}

Mohon segera dikembalikan ya Kak.${feeText}

Terima kasih.`;
  }

  return `${greeting}

Batas kembali alat sewa Kakak adalah ${dueText}:
${itemsText}

Terima kasih sudah sewa di ${data.businessName}.`;
}

// DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- tombol
// opsional "Kirim info pembatalan via WA". Kalimat DP hangus HANYA
// muncul kalau cancelForfeitAmount > 0 -- murni teks, TIDAK ada riwayat/
// audit terpisah untuk klik tombol ini (beda dari booking_reminders 083)
// -- alasan pembatalan & siapa/kapan hangus sudah tercatat lewat
// booking_status_history/kolom snapshot cancel_forfeit_* sendiri.
export function buildCancellationMessage(data: {
  customerName: string;
  businessName: string;
  cancelForfeitAmount: number;
}): string {
  const greeting = `Halo Kak ${data.customerName}, pesanan Anda di ${data.businessName} telah dibatalkan.`;
  const forfeitText =
    data.cancelForfeitAmount > 0
      ? `\n\nSesuai ketentuan kami, DP ${formatIDR(data.cancelForfeitAmount)} tidak dapat dikembalikan.`
      : '';
  return `${greeting}${forfeitText}

Terima kasih.`;
}

export function getWhatsAppShareUrl(phone: string, text: string): string {
  let cleanPhone = phone.replace(/\D/g, '');
  if (cleanPhone.startsWith('0')) {
    cleanPhone = '62' + cleanPhone.slice(1);
  }
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
}

// Opsi B Tahap 2, tweak label (brief 17 Nov 2026, koordinator) -- label
// "Telat, N unit terkunci ..." di kartu alat Kalender. N = TOTAL UNIT
// (jumlah quantity booking_items item ini), BUKAN jumlah transaksi -- satu
// transaksi bisa menyewa lebih dari 1 unit alat yang sama. Nama penyewa
// unik (fallback ke kode booking kalau nama kosong), diurutkan end_date
// PALING LAMA dulu, dipotong jadi "A, B +K lainnya" kalau lebih dari 2 nama
// supaya tidak memanjang di HP.
export function formatOverdueLabel(bookings: { booking_number: string | null; customer_name: string | null; end_date: string; quantity: number }[]): string {
  const totalQuantity = bookings.reduce((sum, b) => sum + b.quantity, 0);
  const sorted = [...bookings].sort((a, b) => a.end_date.localeCompare(b.end_date));

  const names: string[] = [];
  const seen = new Set<string>();
  for (const b of sorted) {
    const name = b.customer_name?.trim() || b.booking_number || 'Tanpa nama';
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }

  const namesText = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2} lainnya`;

  return `Telat, ${totalQuantity} unit terkunci sampai dikembalikan · ${namesText}`;
}
