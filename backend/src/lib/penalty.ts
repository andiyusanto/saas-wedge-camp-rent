import { tzOffsetMs, addDays } from './dates.js';
import { computeItemRentalPrice, type ItemDayRates } from './pricing.js';

const BLOCK_HOURS = 12;
const BLOCK_RATE = 0.5;

// Rumus disepakati: toleransi per-vendor (businesses.late_tolerance_hours),
// lewat itu tiap kelipatan 12 jam kena tambahan 50% harga sewa harian.
// due_at = tanggal end_date, jamnya ikut jam pengambilan barang sungguhan —
// lihat migrations/003_bookings_return_time_and_tolerance.sql &
// migrations/027_booking_picked_up_at.sql.
//
// pickedUpAt (bookings.picked_up_at) dipakai kalau ada — itu jam SUNGGUHAN
// barang diambil fisik, disetel di POST /bookings (kalau langsung 'aktif'
// saat dibuat) atau POST /bookings/:id/pickup (booking yang dipesan duluan,
// diambil belakangan). createdAt (jam booking DICATAT staff) cuma fallback
// untuk baris lama dari sebelum migration 027 ada (picked_up_at null) — buat
// booking yang dipesan duluan lalu diambil berhari-hari kemudian, createdAt
// bisa selisih jauh dari jam ambil sungguhan, itu justru celah yang ditutup
// migration 027 (jangan dijadikan sumber utama lagi kalau picked_up_at ada).
//
// Semua ekstraksi jam sengaja lewat offset WIB tetap (bukan getHours() lokal
// server) — server bisa di-deploy di timezone apa saja, tapi jam ambil barang
// harus dibaca sebagai jam WIB (lihat insiden serupa di lib/dates.ts).
//
// `timezone` (migration 053) = zona rental. Jam ambil dibaca di zona itu,
// jadi batasnya "tanggal kembali, jam yang sama dengan jam ambil" waktu
// setempat. Default WIB = perilaku sebelum 053.
//
// Batas jam kembali TETAP (migration 062, brief 14 Nov 2026) —
// returnDeadlineTime null (default, baris lama) = perilaku di atas TIDAK
// BERUBAH sama sekali. Diisi ("HH:MM") -> due = end_date (+1 hari kalau
// returnDeadlineNextDay) pukul segitu, zona rental, TERLEPAS dari jam
// ambil. "00:00" SELALU dibaca end_date+1 00:00 (tidak pernah dobel
// ditambah lagi walau returnDeadlineNextDay juga true) — lihat migration
// 062 untuk definisi lengkap & alasan dikunci di UI.
export function computeDueAt(
  endDate: string,
  createdAt: string,
  pickedUpAt: string | null = null,
  timezone: string | null = null,
  returnDeadlineTime: string | null = null,
  returnDeadlineNextDay: boolean = false,
): Date {
  const offsetMs = tzOffsetMs(timezone);
  const anchor = pickedUpAt ?? createdAt;
  const anchorMs = new Date(anchor).getTime();

  if (returnDeadlineTime) {
    const [hh, mm] = returnDeadlineTime.split(':').map(Number);
    const isMidnight = hh === 0 && mm === 0;
    const dayOffset = isMidnight || returnDeadlineNextDay ? 1 : 0;
    const [y, m, d] = addDays(endDate, dayOffset).split('-').map(Number);
    let dueAtUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0) - offsetMs;

    // Review -c1 poin 1 (14 Nov 2026): kalau barang BARU diambil setelah
    // jam batas tetap di hari yang sama (mis. ambil jam 23:00, batas
    // 22:00, end_date = hari yang sama) -- due bisa jatuh SEBELUM jam
    // ambil sungguhan, membuat transaksi langsung "terlambat" detik itu
    // juga saat diambil. Geser +1 hari (jam tetap sama) sebagai jaring
    // pengaman -- due TIDAK PERNAH lebih awal dari anchor (jam ambil).
    // Satu kali geser (bukan loop) -- cukup untuk skenario realistis di
    // brief (telat satu hari kalender), bukan klaim menutup kasus anchor
    // yang sudah berhari-hari lewat end_date (di luar cakupan).
    if (dueAtUtcMs <= anchorMs) {
      dueAtUtcMs += 86_400_000;
    }
    return new Date(dueAtUtcMs);
  }

  const anchorLocalMs = anchorMs + offsetMs;
  const anchorLocal = new Date(anchorLocalMs);
  const hours = anchorLocal.getUTCHours();
  const minutes = anchorLocal.getUTCMinutes();
  const seconds = anchorLocal.getUTCSeconds();

  const [y, m, d] = endDate.split('-').map(Number);
  const dueAtUtcMs = Date.UTC(y, m - 1, d, hours, minutes, seconds) - offsetMs;
  return new Date(dueAtUtcMs);
}

export function hoursLate(dueAt: Date, returnAt: Date): number {
  const diffMs = returnAt.getTime() - dueAt.getTime();
  return diffMs / (60 * 60 * 1000);
}

// Toleransi SENGAJA digeser jadi bagian dari deadline efektif (dikurangkan
// dari hoursLateValue dulu SEBELUM dibagi jadi blok 12-jam), bukan cuma
// gerbang ya/tidak "sudah lewat toleransi?" yang lalu balik hitung dari
// hoursLateValue mentah begitu terlewati. Cara lama itu bikin manfaat
// toleransi lenyap tepat di detik dia terlampaui — mis. toleransi 11 jam,
// telat 13 jam (cuma 2 jam lewat toleransi): hoursLateValue mentah (13) lewat
// BLOCK_HOURS (12) jadi 2 blok (1 hari penuh), padahal yang adil cuma 1 blok
// (setengah hari) karena baru 2 jam yang benar-benar "telat" di luar masa
// toleransi. Insiden serupa persis ditemukan & diperbaiki di Bilbo-Outdoors
// (referensi produk sejenis, owner sama), commit c4b61e0, 2026-08-19 — "the
// tolerance was only used to decide whether hoursLate counted as zero days
// late... the tolerance's benefit evaporated entirely the moment it was
// exceeded". Sewalog kena bug yang sama persis, diperbaiki di sini dengan
// pola yang sama: toleransi menggeser garis mulai hitung, bukan gerbang biner.
// Jumlah blok 12-jam yang sudah lewat toleransi — dipakai BAIK oleh
// computeLateFee() (tarif flat/legacy) MAUPUN computeTieredLateFee() di
// bawah (tarif bertingkat, migration 034+). Diekstrak supaya dua rumus
// itu selalu sepakat soal "berapa hari/blok yang terlambat", cuma beda
// di TARIF per bloknya — lihat komentar migration 034 soal alasan
// pemisahan ini.
function computeLateBlocks(hoursLateValue: number, toleranceHours: number): number {
  const effectiveLateHours = hoursLateValue - toleranceHours;
  if (effectiveLateHours <= 0) return 0;
  return Math.ceil(effectiveLateHours / BLOCK_HOURS);
}

export function computeLateFee(
  hoursLateValue: number,
  toleranceHours: number,
  dailyRate: number,
): number {
  const blocks = computeLateBlocks(hoursLateValue, toleranceHours);
  // Dibulatkan ke rupiah terdekat (koordinator 16 Nov 2026) -- blok ganjil
  // (setengah hari, BLOCK_RATE=0.5) × tarif ganjil bisa desimal (mis.
  // 1 blok × 0.5 × Rp37.665 = Rp18.832,5). Diterima: denda ini cuma
  // SARAN, vendor tetap bisa ubah manual, dan selisihnya ≤ Rp0,5.
  return Math.round(blocks * BLOCK_RATE * dailyRate);
}

// Denda keterlambatan bertingkat (migration 034) — rumus marginal ala
// Bilbo-Outdoors (server.ts calculate-late: harga(durasi+telat) -
// harga(durasi)) DIGABUNG dengan mekanisme blok 12-jam/50% Sewalog yang
// sudah ada (TIDAK diubah: cara menghitung jumlah blok tetap lewat
// computeLateBlocks() di atas, sama persis seperti computeLateFee()).
//
// Setiap blok = 12 jam = SETENGAH hari telat, pada 50% tarif. 2 blok =
// 1 hari telat penuh (100% tarif hari itu). Jadi:
//   fullLateDays = floor(blocks / 2)   -- jumlah hari telat PENUH
//   hasHalfBlock = blocks % 2 === 1    -- sisa setengah hari (kalau ganjil)
//
// Tarif hari ke-(rentDuration+k) = marginal dari computeItemRentalPrice:
// harga(rentDuration+k) - harga(rentDuration+k-1). Fee untuk fullLateDays
// hari penuh = harga(rentDuration+fullLateDays) - harga(rentDuration)
// (teleskopik, jumlah semua marginal di antaranya). Kalau ada sisa
// setengah blok, tambah 50% dari marginal hari BERIKUTNYA (hari ke
// fullLateDays+1) — pola "50% tarif hari itu" yang sama seperti blok
// biasa, cuma tarifnya sekarang tarif-hari-itu (bisa beda per hari),
// bukan dailyRate flat.
//
// Diverifikasi: untuk item FLAT (semua tingkat = price_per_day), rumus
// ini menghasilkan angka IDENTIK dengan computeLateFee() lama (lihat
// catatan verifikasi di riwayat kerja) — backward-compatible by
// construction, bukan cuma diasumsikan.
export function computeTieredLateFee(
  hoursLateValue: number,
  toleranceHours: number,
  rentDuration: number,
  rates: ItemDayRates,
): number {
  const blocks = computeLateBlocks(hoursLateValue, toleranceHours);
  if (blocks <= 0) return 0;
  const fullLateDays = Math.floor(blocks / 2);
  const hasHalfBlock = blocks % 2 === 1;

  let fee = computeItemRentalPrice(rates, rentDuration + fullLateDays) - computeItemRentalPrice(rates, rentDuration);
  if (hasHalfBlock) {
    const nextDayMarginal =
      computeItemRentalPrice(rates, rentDuration + fullLateDays + 1) -
      computeItemRentalPrice(rates, rentDuration + fullLateDays);
    // Dibulatkan ke rupiah terdekat (koordinator 16 Nov 2026) -- marginal
    // ganjil × 50% bisa desimal, sama alasan computeLateFee() di atas.
    fee += Math.round(BLOCK_RATE * nextDayMarginal);
  }
  return fee;
}

// Untuk tampilan rincian (dialog pengembalian/nota) — jumlah "hari
// telat" dalam satuan yang sama dengan computeTieredLateFee() di atas
// (0.5 per blok ganjil), supaya tarif efektif per-hari yang ditampilkan
// (fee / lateDaysEquivalent) konsisten dengan fee yang sungguhan dipakai.
export function lateDaysEquivalent(hoursLateValue: number, toleranceHours: number): number {
  const blocks = computeLateBlocks(hoursLateValue, toleranceHours);
  return blocks * BLOCK_RATE;
}

// ============================================================
// Cara hitung denda telat (migration 063, brief 15 Nov 2026)
// ============================================================
// Empat mode per rental, snapshot per transaksi (bookings.late_fee_mode,
// null = 'bertahap_12jam', perilaku di atas TIDAK disentuh sama sekali
// oleh kode di bawah ini -- regresi default terjamin by construction).
export type LateFeeMode = 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';

// Jumlah hari telat PENUH (dibulatkan ke ATAS per 24 jam, lewat toleransi
// 1 menit pun sudah 1 hari, TANPA setengah hari seperti mode bertahap) --
// dasar bagi mode "per_hari_24jam" (fee sungguhan) DAN batas atas mode
// "per_jam" (pembanding, lihat computeFullDayLateFee/Flat di bawah).
export function fullDayLateDays(hoursLateValue: number, toleranceHours: number): number {
  const effectiveLateHours = hoursLateValue - toleranceHours;
  return effectiveLateHours <= 0 ? 0 : Math.ceil(effectiveLateHours / 24);
}

// Mode "per_hari_24jam" — tarif marginal bertingkat (sama basis
// computeItemRentalPrice seperti computeTieredLateFee), TANPA mekanisme
// blok 12-jam/50%: tiap hari telat = 100% tarif hari itu, tidak ada
// setengah hari.
export function computeFullDayLateFee(
  hoursLateValue: number,
  toleranceHours: number,
  rentDuration: number,
  rates: ItemDayRates,
): number {
  const lateDays = fullDayLateDays(hoursLateValue, toleranceHours);
  if (lateDays <= 0) return 0;
  return computeItemRentalPrice(rates, rentDuration + lateDays) - computeItemRentalPrice(rates, rentDuration);
}

// Sama seperti di atas, untuk baris booking_items lama (snapshot tarif
// bertingkat null, dari sebelum migration 034) — fallback tarif flat,
// pola sama fallback di computeLateFee/computeTieredLateFee.
export function computeFullDayLateFeeFlat(hoursLateValue: number, toleranceHours: number, dailyRate: number): number {
  return fullDayLateDays(hoursLateValue, toleranceHours) * dailyRate;
}

// Mode "per_jam" — SATU angka PER TRANSAKSI (bukan per alat, keputusan
// Andi 15 Nov 2026 v1 — "dikali jumlah alat" ditunda ke v2), dengan batas
// atas OPSIONAL (aktif default) = PERSIS jumlah yang dihasilkan mode
// "per hari penuh" untuk telat sejumlah jam yang sama (dihitung dari
// `fullDayFeeTotal`, dijumlahkan tiap alat oleh pemanggil — lihat
// routes/trackings.ts). Review -c1 poin 3: kalau `perHourRate` null/<=0
// (seharusnya tidak pernah terjadi karena constraint businesses_late_fee_
// per_hour_required_check di migration 063, tapi snapshot booking LAMA
// bisa saja punya data tidak konsisten) -- DIPERLAKUKAN AMAN, balikin 0
// dengan flag `needsManualInput` supaya caller bisa tampilkan "isi
// manual", BUKAN melempar error.
export function computeHourlyLateFee(
  hoursLateValue: number,
  toleranceHours: number,
  perHourRate: number | null,
  capEnabled: boolean,
  fullDayFeeTotal: number,
): { fee: number; hours: number; cap: number | null; capped: boolean; needsManualInput: boolean } {
  const effectiveLateHours = Math.max(0, hoursLateValue - toleranceHours);
  const hours = Math.ceil(effectiveLateHours);

  if (perHourRate == null || perHourRate <= 0) {
    return { fee: 0, hours, cap: null, capped: false, needsManualInput: hours > 0 };
  }

  const rawFee = hours * perHourRate;
  const cap = capEnabled ? fullDayFeeTotal : null;
  // Math.round sebagai jaring pengaman (koordinator 16 Nov 2026) -- hours
  // dan perHourRate sudah integer jadi rawFee selalu bulat di jalur normal,
  // tapi fullDayFeeTotal (cap, dijumlahkan dari beberapa alat oleh
  // pemanggil) bisa saja membawa sisa desimal dari sumber lain.
  const fee = Math.round(cap != null ? Math.min(rawFee, cap) : rawFee);
  return { fee, hours, cap, capped: cap != null && rawFee > cap, needsManualInput: false };
}

// ============================================================
// Mode "custom_tiers" / "Atur sendiri" (migration 084, brief Gelombang
// 2 Bagian C) — vendor mendefinisikan sendiri maks 4 ambang jam (1-24)
// dengan PERSEN tarif marginal hari berikutnya, bukan 100%/50% tetap
// ala mode bertahap_12jam. Disimpan businesses.late_fee_custom_tiers
// jsonb, divalidasi strict naik (jam) + non-decreasing (persen) oleh
// is_valid_late_fee_custom_tiers() di DB (migration 084) — fungsi di
// sini TIDAK mengulang validasi itu, cuma menghitung dari tiers yang
// sudah valid (snapshot booking yang somehow tidak valid ditangani
// AMAN oleh caller lewat needs_manual_input, pola per_jam).
//
// Rumus (disepakati + koreksi koordinator, brief 1 Des 2026):
// - effectiveLateHours = hoursLateValue - toleranceHours, MENTAH (tanpa
//   ceil/round) — beda dari fullDayLateDays/computeLateBlocks yang
//   langsung membagi ke satuan blok/hari.
// - cycles = ceil(effectiveLateHours / 24) — siklus 24 jam, PENUH per
//   siklus (bukan blok 12 jam ala bertahap_12jam).
// - per siklus ke-i (0-based): hoursInCycle = min(24, effectiveLateHours
//   - i*24). Siklus yang PENUH 24 jam SELALU 100% (tidak pernah
//   "ditawar" ke persen tier tertinggi walau kebetulan tier tertinggi
//   < 100%) — siklus PARSIAL (siklus terakhir, hoursInCycle < 24) pakai
//   persen tier tertinggi yang ambang jamnya <= hoursInCycle (>= MENTAH,
//   BUKAN diceil dulu — 4 jam 59 menit TIDAK memenuhi ambang "5 jam").
// - Tarif per siklus = marginal PER ALAT: computeItemRentalPrice(rates,
//   rentDuration+i+1) - computeItemRentalPrice(rates, rentDuration+i) —
//   pola sama computeTieredLateFee/computeFullDayLateFee, BUKAN tarif
//   flat hari pertama.
// - fee = Σ(marginal_i × persen_i / 100), dibulatkan SEKALI di akhir
//   (pola sama computeLateFee/computeTieredLateFee).
export type CustomLateFeeTier = { after_hours: number; percent: number };

// Persen tier TERTINGGI yang ambangnya sudah terlampaui (>= MENTAH,
// tanpa ceil) oleh hoursInCycle — 0 kalau belum ada ambang yang
// terlampaui sama sekali. `tiers` diasumsikan sudah strict naik by
// after_hours (dijamin is_valid_late_fee_custom_tiers di DB) — kalau
// somehow tidak urut, cari persen TERTINGGI yang ambangnya terpenuhi
// (bukan hanya elemen terakhir), supaya tetap aman walau urutan rusak.
function percentForHoursInCycle(tiers: CustomLateFeeTier[], hoursInCycle: number): number {
  let percent = 0;
  for (const tier of tiers) {
    if (hoursInCycle >= tier.after_hours && tier.percent > percent) {
      percent = tier.percent;
    }
  }
  return percent;
}

function customTiersFeeFraction(hoursLateValue: number, toleranceHours: number, tiers: CustomLateFeeTier[]): number[] {
  const effectiveLateHours = hoursLateValue - toleranceHours;
  if (effectiveLateHours <= 0) return [];
  const cycles = Math.ceil(effectiveLateHours / 24);
  const fractions: number[] = [];
  for (let i = 0; i < cycles; i++) {
    const hoursInCycle = Math.min(24, effectiveLateHours - i * 24);
    const percent = hoursInCycle >= 24 ? 100 : percentForHoursInCycle(tiers, hoursInCycle);
    fractions.push(percent / 100);
  }
  return fractions;
}

export function computeCustomTiersLateFee(
  hoursLateValue: number,
  toleranceHours: number,
  rentDuration: number,
  rates: ItemDayRates,
  tiers: CustomLateFeeTier[],
): number {
  const fractions = customTiersFeeFraction(hoursLateValue, toleranceHours, tiers);
  let fee = 0;
  for (let i = 0; i < fractions.length; i++) {
    const marginal =
      computeItemRentalPrice(rates, rentDuration + i + 1) - computeItemRentalPrice(rates, rentDuration + i);
    fee += marginal * fractions[i];
  }
  return Math.round(fee);
}

// Fallback flat untuk baris booking_items lama (snapshot tarif
// bertingkat null, dari sebelum migration 034) — pola sama
// computeFullDayLateFeeFlat/computeLateFee.
export function computeCustomTiersLateFeeFlat(
  hoursLateValue: number,
  toleranceHours: number,
  dailyRate: number,
  tiers: CustomLateFeeTier[],
): number {
  const fractions = customTiersFeeFraction(hoursLateValue, toleranceHours, tiers);
  let fee = 0;
  for (const fraction of fractions) {
    fee += dailyRate * fraction;
  }
  return Math.round(fee);
}

export type LateFeeZeroReason =
  | 'tanpa_denda'
  | 'tarif_lewat_paket_nol'
  | 'per_jam_belum_diisi'
  | 'per_jam_cap_nol'
  | 'snapshot_lama'
  | 'custom_tiers_tidak_lengkap'
  | 'custom_tiers_belum_capai_ambang';

// Bagian C (brief lanjutan, Tahap 2, 30 Nov 2026) -- alasan saran denda
// Rp0 WALAU sudah telat, MURNI dari nilai yang SUDAH dihitung di jalur
// normal routes/trackings.ts (suggestedLateFee, lateFeeMode,
// lateFeeHourly.needsManualInput, snapshot *_at_booking) -- diekstrak
// jadi fungsi murni di sini supaya testable tanpa Express/Supabase.
// TIDAK ADA rumus denda yang berubah, cuma menjelaskan hasil yang sudah
// ada. "masih dalam toleransi" (belum lewat toleransi) BUKAN telat sama
// sekali -- pemanggil WAJIB pass isOverdue=false untuk kasus itu, bukan
// fungsi ini yang menentukan apa itu telat.
export function deriveLateFeeZeroReason(params: {
  isOverdue: boolean;
  suggestedLateFee: number;
  lateFeeMode: LateFeeMode;
  needsManualInput: boolean;
  // Koreksi koordinator poin 2 (lanjutan Bagian C) -- mode per_jam dengan
  // batas atas AKTIF (migration 063) bisa memangkas fee jadi Rp0 kalau
  // batas per hari (dari tarif alat SAAT transaksi dicatat) itu sendiri
  // Rp0, WALAU nominal Rp/jam sudah diisi (needsManualInput=false) --
  // computeHourlyLateFee() lib/penalty.ts: fee=min(rawFee, cap), cap=0
  // -> fee selalu 0 berapa pun rawFee-nya.
  capIsZero: boolean;
  hasBookingItems: boolean;
  hasTieredSnapshot: boolean;
  // Mode custom_tiers saja — true kalau snapshot booking.late_fee_custom_
  // tiers tidak ada/tidak valid (seharusnya tidak pernah terjadi lewat
  // jalur normal karena constraint DB, tapi booking lama dari SEBELUM
  // migration 084 atau data corrupt somehow ditangani AMAN di sini,
  // pola sama needsManualInput mode per_jam) — diabaikan untuk mode lain.
  customTiersInvalid?: boolean;
}): LateFeeZeroReason | null {
  const { isOverdue, suggestedLateFee, lateFeeMode, needsManualInput, capIsZero, hasBookingItems, hasTieredSnapshot, customTiersInvalid } = params;
  if (!isOverdue || suggestedLateFee !== 0) return null;
  if (lateFeeMode === 'tanpa_denda') return 'tanpa_denda';
  if (lateFeeMode === 'per_jam') {
    if (needsManualInput) return 'per_jam_belum_diisi';
    return capIsZero ? 'per_jam_cap_nol' : null;
  }
  if (lateFeeMode === 'custom_tiers') {
    if (customTiersInvalid) return 'custom_tiers_tidak_lengkap';
    return 'custom_tiers_belum_capai_ambang';
  }
  if (!hasBookingItems) return null;
  return hasTieredSnapshot ? 'tarif_lewat_paket_nol' : 'snapshot_lama';
}
