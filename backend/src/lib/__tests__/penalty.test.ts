// Unit test batas jam kembali TETAP (migration 062, brief 14 Nov 2026) —
// computeDueAt() dengan returnDeadlineTime/returnDeadlineNextDay. Juga
// Cara hitung denda telat (migration 063, brief 15 Nov 2026) di bagian
// bawah file ini.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDueAt,
  computeLateFee,
  computeTieredLateFee,
  deriveLateFeeZeroReason,
  computeFullDayLateFee,
  computeFullDayLateFeeFlat,
  computeHourlyLateFee,
  fullDayLateDays,
  computeCustomTiersLateFee,
  computeCustomTiersLateFeeFlat,
} from '../penalty.js';
import type { CustomLateFeeTier } from '../penalty.js';
import type { ItemDayRates } from '../pricing.js';

const WIB = 'Asia/Jakarta';
const WITA = 'Asia/Makassar';

test('returnDeadlineTime null -> regresi PERSIS sama (ikut jam ambil/created_at)', () => {
  // Ambil (created_at) Senin 10:00 WIB, end_date Rabu -> due Rabu 10:00 WIB.
  const createdAt = '2026-11-09T03:00:00.000Z'; // 10:00 WIB
  const due = computeDueAt('2026-11-11', createdAt, null, WIB, null, false);
  assert.equal(due.toISOString(), '2026-11-11T03:00:00.000Z'); // Rabu 10:00 WIB
});

test('jam tetap 22:00 -> due end_date pukul 22:00 WIB, tidak peduli jam ambil', () => {
  const createdAt = '2026-11-09T03:00:00.000Z'; // 10:00 WIB (tidak relevan)
  const due = computeDueAt('2026-11-11', createdAt, null, WIB, '22:00', false);
  assert.equal(due.toISOString(), '2026-11-11T15:00:00.000Z'); // 22:00 WIB = 15:00 UTC
});

test('00:00 TANPA hari berikutnya -> end_date+1 00:00 (bukan end_date 00:00)', () => {
  const createdAt = '2026-11-09T00:00:00.000Z'; // 07:00 WIB, jauh dari batas
  const due = computeDueAt('2026-11-11', createdAt, null, WIB, '00:00', false);
  assert.equal(due.toISOString(), '2026-11-11T17:00:00.000Z'); // 2026-11-12 00:00 WIB = 2026-11-11 17:00 UTC
});

test('00:00 DENGAN hari berikutnya=true -> hasil SAMA (tidak dobel jadi +2 hari)', () => {
  const createdAt = '2026-11-09T00:00:00.000Z';
  const dueWithoutNextDay = computeDueAt('2026-11-11', createdAt, null, WIB, '00:00', false);
  const dueWithNextDay = computeDueAt('2026-11-11', createdAt, null, WIB, '00:00', true);
  assert.equal(dueWithoutNextDay.toISOString(), dueWithNextDay.toISOString());
});

test('hari berikutnya 12:00 -> due end_date+1 pukul 12:00 WIB', () => {
  const createdAt = '2026-11-09T00:00:00.000Z';
  const due = computeDueAt('2026-11-11', createdAt, null, WIB, '12:00', true);
  assert.equal(due.toISOString(), '2026-11-12T05:00:00.000Z'); // 2026-11-12 12:00 WIB = 05:00 UTC
});

test('WITA: jam tetap 22:00 dihitung di zona WITA (UTC+8), bukan WIB', () => {
  const createdAt = '2026-11-09T00:00:00.000Z';
  const due = computeDueAt('2026-11-11', createdAt, null, WITA, '22:00', false);
  assert.equal(due.toISOString(), '2026-11-11T14:00:00.000Z'); // 22:00 WITA = 14:00 UTC
});

test('toleransi tetap diterapkan DI ATAS due dari jam tetap (computeDueAt sendiri tidak menyentuh toleransi)', () => {
  // Jam tetap 22:00 WIB (15:00 UTC) tanggal 11; kembali 23:00 WIB (16:00 UTC)
  // tanggal 11 -> 1 jam telat, masih di dalam toleransi 6 jam -> hoursLate
  // dihitung normal oleh hoursLate(), computeDueAt() tidak tahu toleransi.
  const due = computeDueAt('2026-11-11', '2026-11-09T00:00:00.000Z', null, WIB, '22:00', false);
  const returnAt = new Date('2026-11-11T16:00:00.000Z'); // 23:00 WIB
  const diffHours = (returnAt.getTime() - due.getTime()) / (60 * 60 * 1000);
  assert.equal(diffHours, 1);
});

test('booking lama tanpa snapshot (returnDeadlineTime undefined, dari DB kolom null) -> fallback ke jam ambil, sama seperti null eksplisit', () => {
  const createdAt = '2026-11-09T03:00:00.000Z'; // 10:00 WIB
  // undefined tidak valid secara TS untuk parameter ini (string | null),
  // tapi dari DB baris lama nilainya memang null murni -- disimulasikan
  // langsung dengan null, bukan undefined, karena itulah bentuk data asli.
  const due = computeDueAt('2026-11-11', createdAt, null, WIB, null, false);
  assert.equal(due.toISOString(), '2026-11-11T03:00:00.000Z');
});

test('due <= anchor (ambil 23:00, batas 22:00 di hari yang sama) -> digeser +1 hari, jaring pengaman', () => {
  // picked_up_at 23:00 WIB tanggal 11, end_date = 11 (sewa 1 hari jalan),
  // batas tetap 22:00 -> due mentah 22:00 tgl 11 SUDAH LEWAT dari jam
  // ambil (23:00 tgl 11) -> harus digeser ke 22:00 tgl 12.
  const pickedUpAt = '2026-11-11T16:00:00.000Z'; // 23:00 WIB
  const due = computeDueAt('2026-11-11', '2026-11-11T15:00:00.000Z', pickedUpAt, WIB, '22:00', false);
  assert.equal(due.toISOString(), '2026-11-12T15:00:00.000Z'); // 22:00 WIB tgl 12 = 15:00 UTC tgl 12
  assert.ok(due.getTime() > new Date(pickedUpAt).getTime(), 'due harus setelah jam ambil sungguhan');
});

test('due > anchor (kasus normal) -> TIDAK ikut digeser oleh jaring pengaman', () => {
  const pickedUpAt = '2026-11-09T03:00:00.000Z'; // 10:00 WIB, jauh sebelum due
  const due = computeDueAt('2026-11-11', pickedUpAt, pickedUpAt, WIB, '22:00', false);
  assert.equal(due.toISOString(), '2026-11-11T15:00:00.000Z'); // tetap end_date pukul 22:00, tidak digeser
});

// ============================================================
// Mulai Sewa + ambil lebih awal (brief 23 Nov 2026, migration 072) --
// computeDueAt() TIDAK diubah kodenya sama sekali untuk fitur ini
// (dibuktikan sudah benar lewat pembacaan manual di rencana koordinator)
// -- dua test di bawah ini MENGUNCI pembuktian itu, bukan menguji
// perubahan kode.
// ============================================================

test('ambil lebih awal (Jumat 20:00), mulai Sabtu, kembali Minggu, tanpa Batas Jam Kembali -> due Minggu 20:00 (jam ambil), BUKAN dihitung dari Jumat', () => {
  // picked_up_at Jumat 20 Nov 2026 20:00 WIB = 13:00 UTC. start_date
  // (Sabtu 21) tidak dipakai computeDueAt() sama sekali (fungsi ini
  // cuma menerima end_date) -- diverifikasi tidak relevan di sini.
  const pickedUpAt = '2026-11-20T13:00:00.000Z'; // Jumat 20:00 WIB
  const due = computeDueAt('2026-11-22', pickedUpAt, pickedUpAt, WIB, null, false);
  assert.equal(due.toISOString(), '2026-11-22T13:00:00.000Z'); // Minggu 20:00 WIB
});

test('ambil lebih awal (Jumat malam) + Batas Jam Kembali 22:00 -> due TETAP end_date 22:00, jaring pengaman "due<=anchor" TIDAK salah terpicu', () => {
  // Anchor (picked_up_at) Jumat 20 Nov 20:00 WIB jauh lebih awal dari due
  // mentah (Minggu 22 Nov 22:00 WIB) -- jaring pengaman "due<=anchor,+1
  // hari" (dirancang untuk kasus pickup TELAT di hari yang sama dengan
  // batasnya) tidak boleh ikut salah menggeser due cuma karena anchornya
  // jauh lebih awal dari biasanya.
  const pickedUpAt = '2026-11-20T13:00:00.000Z'; // Jumat 20:00 WIB
  const due = computeDueAt('2026-11-22', pickedUpAt, pickedUpAt, WIB, '22:00', false);
  assert.equal(due.toISOString(), '2026-11-22T15:00:00.000Z'); // Minggu 22:00 WIB = 15:00 UTC
  assert.ok(due.getTime() > new Date(pickedUpAt).getTime());
});

// ============================================================
// Cara hitung denda telat (migration 063, brief 15 Nov 2026)
// ============================================================

test('fullDayLateDays: lewat toleransi 1 menit pun sudah 1 hari, tanpa setengah hari', () => {
  assert.equal(fullDayLateDays(0.5 / 60, 0), 1); // 30 detik lewat -> tetap 1 hari (ceil)
  assert.equal(fullDayLateDays(24, 0), 1); // persis 24 jam -> 1 hari
  assert.equal(fullDayLateDays(24.01, 0), 2); // sedikit lewat 24 jam -> 2 hari
  assert.equal(fullDayLateDays(5, 10), 0); // masih di dalam toleransi -> 0
  // Review -c2 (15 Nov 2026) poin batas tambahan -- dicek ulang eksplisit
  // setelah verifikasi live sempat diragukan (tapi ternyata TIDAK ada bug,
  // cuma salah tebak manual di laporan sebelumnya -- lihat catatan di
  // commit): 72,5 jam -> ceil(72.5/24) = ceil(3.0208) = 4 hari, BUKAN 3.
  assert.equal(fullDayLateDays(72.5, 0), 4);
  assert.equal(fullDayLateDays(72, 0), 3); // persis 72 jam (kelipatan genap) -> 3 hari, tanpa dibulatkan naik
});

test('computeFullDayLateFeeFlat: 2 hari telat x tarif flat', () => {
  // Telat 30 jam, toleransi 0 -> ceil(30/24) = 2 hari.
  assert.equal(computeFullDayLateFeeFlat(30, 0, 30000), 60000);
});

test('computeFullDayLateFee (tiered): 2 hari telat, marginal dari computeItemRentalPrice', () => {
  const rates: ItemDayRates = {
    price_per_day: 30000,
    day2_rate: 30000,
    day3_rate: 30000,
    day4_rate: 30000,
    day5_rate: 30000,
    extra_day_rate: 30000,
  };
  // rentDuration 2 hari, telat 30 jam toleransi 0 -> lateDays 2 -> harga(4)-harga(2) = 60000.
  assert.equal(computeFullDayLateFee(30, 0, 2, rates), 60000);
});

test('computeFullDayLateFee: regresi angka live yang sempat diragukan (-c2 15 Nov 2026) -- Tenda Dome 4 Orang', () => {
  // Tarif asli demo: 30rb/20rb/10rb/10rb/10rb (hari 1-5), ekstra 10rb.
  // rentDuration 1 hari (1 malam), telat ~48,0003 jam (verifikasi live:
  // booking sungguhan toleransi 0) -> lateDays = ceil(48.0003/24) = 3
  // (BUKAN 2) -> harga(1+3=4) - harga(1) = (30000+20000+10000+10000) -
  // 30000 = 40000. Nilai ini SAMA PERSIS dengan suggested_late_fee yang
  // dikembalikan GET /trackings pada verifikasi live -- bukti TIDAK ADA
  // off-by-one, cuma salah tebak manual ("3 hari" vs sebenarnya 4 hari
  // untuk kasus telat ~72-73 jam) di laporan verifikasi sebelumnya.
  const tendaDomeRates: ItemDayRates = {
    price_per_day: 30000,
    day2_rate: 20000,
    day3_rate: 10000,
    day4_rate: 10000,
    day5_rate: 10000,
    extra_day_rate: 10000,
  };
  assert.equal(fullDayLateDays(48.0003, 0), 3);
  assert.equal(computeFullDayLateFeeFlat(48.0003, 0, 30000), 3 * 30000); // untuk pembanding tarif FLAT
  assert.equal(computeFullDayLateFee(48.0003, 0, 1, tendaDomeRates), 40000); // tarif bertingkat sungguhan

  // Kasus ~72-73 jam dari verifikasi sebelumnya -> lateDays 4 (bukan 3) ->
  // harga(1+4=5) - harga(1) = 80000 - 30000 = 50000.
  assert.equal(fullDayLateDays(72.03, 0), 4);
  assert.equal(computeFullDayLateFee(72.03, 0, 1, tendaDomeRates), 50000);
});

test('computeHourlyLateFee: batas atas AKTIF -> tidak lebih mahal dari "per hari penuh" (contoh brief)', () => {
  // Tenda Dome Rp30rb/hari flat, 2 hari, telat 30 jam toleransi 0,
  // Rp10rb/jam -> raw 300rb, cap (= per hari penuh) 60rb -> hasil 60rb.
  const fullDayFeeTotal = computeFullDayLateFeeFlat(30, 0, 30000);
  const result = computeHourlyLateFee(30, 0, 10000, true, fullDayFeeTotal);
  assert.equal(fullDayFeeTotal, 60000);
  assert.equal(result.hours, 30);
  assert.equal(result.cap, 60000);
  assert.equal(result.capped, true);
  assert.equal(result.fee, 60000); // BUKAN 300.000 -- dibatasi setara per hari penuh
  assert.equal(result.needsManualInput, false);
});

test('computeHourlyLateFee: batas atas DIMATIKAN -> nominal penuh tanpa pembanding', () => {
  const fullDayFeeTotal = computeFullDayLateFeeFlat(30, 0, 30000);
  const result = computeHourlyLateFee(30, 0, 10000, false, fullDayFeeTotal);
  assert.equal(result.fee, 300000);
  assert.equal(result.cap, null);
  assert.equal(result.capped, false);
});

test('computeHourlyLateFee: perHourRate null/0 (seharusnya tidak pernah terjadi, snapshot lama tidak konsisten) -> aman, saran 0 + needsManualInput', () => {
  const resultNull = computeHourlyLateFee(30, 0, null, true, 60000);
  assert.equal(resultNull.fee, 0);
  assert.equal(resultNull.needsManualInput, true);

  const resultZero = computeHourlyLateFee(30, 0, 0, true, 60000);
  assert.equal(resultZero.fee, 0);
  assert.equal(resultZero.needsManualInput, true);
});

test('computeHourlyLateFee: belum telat (di dalam toleransi) -> 0, TIDAK minta isi manual walau perHourRate null', () => {
  const result = computeHourlyLateFee(5, 10, null, true, 0);
  assert.equal(result.hours, 0);
  assert.equal(result.fee, 0);
  assert.equal(result.needsManualInput, false);
});

test('regresi: mode bertahap_12jam (computeLateFee/computeTieredLateFee) TIDAK disentuh oleh fitur mode baru', () => {
  // Sekadar bukti functions lama masih diekspor & berperilaku sama --
  // computeFullDayLateFee/Flat adalah fungsi BARU terpisah, bukan
  // pengganti, lihat lib/penalty.ts.
  assert.equal(computeLateFee(13, 11, 100000), 0.5 * 100000 * Math.ceil((13 - 11) / 12));
  const rates: ItemDayRates = {
    price_per_day: 100000,
    day2_rate: 0,
    day3_rate: 0,
    day4_rate: 0,
    day5_rate: 20000,
    extra_day_rate: 20000,
  };
  assert.equal(typeof computeTieredLateFee(30, 0, 4, rates), 'number');
});

// Perbaikan pembulatan (koordinator 16 Nov 2026) -- tarif ganjil (bukan
// kelipatan ribuan, baru mungkin terjadi sejak step HTML dihapus di
// kolom Rupiah, 16 Nov 2026) × blok setengah hari (BLOCK_RATE 0.5) bisa
// desimal -- dibulatkan ke rupiah terdekat di titik akhir.
test('computeLateFee: tarif ganjil Rp37.665, telat 6 jam (1 blok/setengah hari) -> dibulatkan ke rupiah terdekat', () => {
  // Tanpa pembulatan: 1 blok x 0.5 x 37665 = 18832.5 -> round ke 18833.
  assert.equal(computeLateFee(6, 0, 37_665), 18_833);
  assert.equal(Number.isInteger(computeLateFee(6, 0, 37_665)), true);
});

test('computeTieredLateFee: marginal ganjil pada setengah blok -> dibulatkan ke rupiah terdekat', () => {
  const rates: ItemDayRates = {
    price_per_day: 37_665,
    day2_rate: 37_665,
    day3_rate: 37_665,
    day4_rate: 37_665,
    day5_rate: 37_665,
    extra_day_rate: 37_665,
  };
  // telat 6 jam toleransi 0 -> 1 blok -> setengah hari -> marginal hari
  // ke-(rentDuration+1) = 37665, fee = round(0.5 * 37665) = 18833.
  const fee = computeTieredLateFee(6, 0, 1, rates);
  assert.equal(fee, 18_833);
  assert.equal(Number.isInteger(fee), true);
});

// ================================================================
// deriveLateFeeZeroReason (brief lanjutan, Tahap 2 Bagian C, 30 Nov 2026)
// ================================================================

function zeroReasonArgs(overrides: Partial<Parameters<typeof deriveLateFeeZeroReason>[0]>) {
  return {
    isOverdue: true,
    suggestedLateFee: 0,
    lateFeeMode: 'bertahap_12jam' as const,
    needsManualInput: false,
    capIsZero: false,
    hasBookingItems: true,
    hasTieredSnapshot: true,
    ...overrides,
  };
}

test('deriveLateFeeZeroReason: belum telat (masih toleransi) -> null, TIDAK PERNAH dianggap denda', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ isOverdue: false })), null);
});

test('deriveLateFeeZeroReason: saran sudah >0 (termasuk sebagian alat Rp0, total tetap >0) -> null, tidak ada alasan ditampilkan', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ suggestedLateFee: 50_000 })), null);
});

test('deriveLateFeeZeroReason: mode tanpa_denda -> "tanpa_denda"', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'tanpa_denda' })), 'tanpa_denda');
});

test('deriveLateFeeZeroReason: mode per_jam, nominal belum diisi -> "per_jam_belum_diisi"', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'per_jam', needsManualInput: true })), 'per_jam_belum_diisi');
});

test('deriveLateFeeZeroReason: mode per_jam, nominal SUDAH diisi, bukan karena cap -> null (tidak ada alasan jelas, jangan menebak)', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'per_jam', needsManualInput: false, capIsZero: false })), null);
});

test('deriveLateFeeZeroReason: mode per_jam, nominal SUDAH diisi TAPI batas per hari (cap) Rp0 -> "per_jam_cap_nol"', () => {
  // Koreksi koordinator poin 2 (lanjutan Bagian C) -- computeHourlyLateFee()
  // fee=min(rawFee,cap); cap=0 -> fee SELALU 0 berapa pun nominal Rp/jam-nya,
  // beda sebab dari "belum diisi" (needsManualInput=false di sini).
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'per_jam', needsManualInput: false, capIsZero: true })), 'per_jam_cap_nol');
});

test('deriveLateFeeZeroReason: bertahap_12jam/per_hari_24jam, snapshot bertingkat ADA (day2_rate_at_booking terisi) -> "tarif_lewat_paket_nol"', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ hasTieredSnapshot: true })), 'tarif_lewat_paket_nol');
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'per_hari_24jam', hasTieredSnapshot: true })), 'tarif_lewat_paket_nol');
});

test('deriveLateFeeZeroReason: snapshot bertingkat TIDAK ADA (booking lama, sebelum migration 034) -> "snapshot_lama"', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ hasTieredSnapshot: false })), 'snapshot_lama');
});

test('deriveLateFeeZeroReason: booking tanpa alat sama sekali (tidak realistis, tapi dijaga aman) -> null', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ hasBookingItems: false })), null);
});

test('deriveLateFeeZeroReason: mode custom_tiers, belum capai ambang pertama -> "custom_tiers_belum_capai_ambang"', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'custom_tiers', customTiersInvalid: false })), 'custom_tiers_belum_capai_ambang');
});

test('deriveLateFeeZeroReason: mode custom_tiers, snapshot tiers tidak valid/hilang -> "custom_tiers_tidak_lengkap"', () => {
  assert.equal(deriveLateFeeZeroReason(zeroReasonArgs({ lateFeeMode: 'custom_tiers', customTiersInvalid: true })), 'custom_tiers_tidak_lengkap');
});

// ============================================================
// Mode "custom_tiers" / "Atur sendiri" (migration 084, brief Gelombang
// 2 Bagian C) -- computeCustomTiersLateFee/Flat.
// ============================================================
test('computeCustomTiersLateFee: belum telat (effectiveLateHours <= 0) -> 0', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 5, percent: 50 }];
  const rates: ItemDayRates = { price_per_day: 30000, day2_rate: 30000, day3_rate: 30000, day4_rate: 30000, day5_rate: 30000, extra_day_rate: 30000 };
  assert.equal(computeCustomTiersLateFee(10, 10, 1, rates, tiers), 0); // pas toleransi
  assert.equal(computeCustomTiersLateFee(5, 10, 1, rates, tiers), 0); // belum lewat toleransi
});

test('computeCustomTiersLateFee: ambang jam MENTAH, inklusif >=, TANPA ceil -- 4j59m < 5j (0%), 5j00m = 5j (50%), 5j01m masih 50% (siklus sama)', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 5, percent: 50 }];
  const rates: ItemDayRates = { price_per_day: 40000, day2_rate: 40000, day3_rate: 40000, day4_rate: 40000, day5_rate: 40000, extra_day_rate: 40000 };
  // Toleransi 0, rentDuration 1 -- marginal hari ke-2 = 40000.
  assert.equal(computeCustomTiersLateFee(4 + 59 / 60, 0, 1, rates, tiers), 0); // 4j59m: belum capai ambang 5j
  assert.equal(computeCustomTiersLateFee(5, 0, 1, rates, tiers), 20000); // persis 5j: 50% x 40000
  assert.equal(computeCustomTiersLateFee(5 + 1 / 60, 0, 1, rates, tiers), 20000); // 5j01m: masih siklus sama, masih 50%
});

test('computeCustomTiersLateFee: siklus 24 jam PENUH selalu 100%, terlepas dari tier tertinggi yang terpenuhi', () => {
  // Tier tertinggi cuma 60% di jam 20 -- siklus yang genap 24 jam tetap 100%.
  const tiers: CustomLateFeeTier[] = [{ after_hours: 6, percent: 25 }, { after_hours: 20, percent: 60 }];
  const rates: ItemDayRates = { price_per_day: 50000, day2_rate: 50000, day3_rate: 50000, day4_rate: 50000, day5_rate: 50000, extra_day_rate: 50000 };
  // 24j00m -- 1 siklus PENUH (hoursInCycle=24) -> 100% x marginal hari-2 (50000).
  assert.equal(computeCustomTiersLateFee(24, 0, 1, rates, tiers), 50000);
});

test('computeCustomTiersLateFee: 24j01m -> 2 siklus (siklus 1 penuh 100%, siklus 2 cuma 0,01 jam -> 0%, belum capai tier manapun)', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 6, percent: 25 }];
  const rates: ItemDayRates = { price_per_day: 50000, day2_rate: 50000, day3_rate: 50000, day4_rate: 50000, day5_rate: 50000, extra_day_rate: 50000 };
  // Siklus 1 (jam 0-24): 100% x marginal hari-2 (50000). Siklus 2 (jam 24-24.0167):
  // hoursInCycle = 0.0167, belum capai ambang 6 jam -> 0% x marginal hari-3 (0).
  assert.equal(computeCustomTiersLateFee(24 + 1 / 60, 0, 1, rates, tiers), 50000);
});

test('computeCustomTiersLateFee: multi-tier, siklus parsial pakai tier tertinggi yang terpenuhi (bukan tier pertama)', () => {
  const tiers: CustomLateFeeTier[] = [
    { after_hours: 3, percent: 25 },
    { after_hours: 6, percent: 50 },
    { after_hours: 12, percent: 75 },
  ];
  const rates: ItemDayRates = { price_per_day: 100000, day2_rate: 100000, day3_rate: 100000, day4_rate: 100000, day5_rate: 100000, extra_day_rate: 100000 };
  assert.equal(computeCustomTiersLateFee(3, 0, 1, rates, tiers), 25000); // tepat 3j -> 25%
  assert.equal(computeCustomTiersLateFee(6, 0, 1, rates, tiers), 50000); // tepat 6j -> 50%
  assert.equal(computeCustomTiersLateFee(12, 0, 1, rates, tiers), 75000); // tepat 12j -> 75%
  assert.equal(computeCustomTiersLateFee(23.99, 0, 1, rates, tiers), 75000); // masih < 24j penuh -> tier tertinggi (75%)
});

test('computeCustomTiersLateFee: toleransi menggeser garis mulai (pola sama computeLateBlocks), tanpa ceil duluan', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 5, percent: 50 }];
  const rates: ItemDayRates = { price_per_day: 40000, day2_rate: 40000, day3_rate: 40000, day4_rate: 40000, day5_rate: 40000, extra_day_rate: 40000 };
  // Telat mentah 11 jam, toleransi 6 jam -> effectiveLateHours = 5 -> 50%.
  assert.equal(computeCustomTiersLateFee(11, 6, 1, rates, tiers), 20000);
  // Telat mentah 10.99 jam, toleransi 6 jam -> effectiveLateHours = 4.99, belum capai 5j -> 0.
  assert.equal(computeCustomTiersLateFee(10.99, 6, 1, rates, tiers), 0);
});

test('computeCustomTiersLateFee: per-alat marginal independen -- dua alat tarif beda menghasilkan fee beda, bukan dikali jumlah alat flat', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 1, percent: 100 }];
  const ratesMahal: ItemDayRates = { price_per_day: 100000, day2_rate: 80000, day3_rate: 80000, day4_rate: 80000, day5_rate: 80000, extra_day_rate: 80000 };
  const ratesMurah: ItemDayRates = { price_per_day: 10000, day2_rate: 8000, day3_rate: 8000, day4_rate: 8000, day5_rate: 8000, extra_day_rate: 8000 };
  // 24j penuh, rentDuration 1 -- marginal hari-2 masing-masing alat.
  assert.equal(computeCustomTiersLateFee(24, 0, 1, ratesMahal, tiers), 80000);
  assert.equal(computeCustomTiersLateFee(24, 0, 1, ratesMurah, tiers), 8000);
});

test('computeCustomTiersLateFeeFlat: fallback snapshot lama (tarif bertingkat null) -- dailyRate flat per siklus', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 6, percent: 25 }, { after_hours: 12, percent: 50 }];
  // 24j penuh (100%) + belum ada siklus ke-2 -> 1 x dailyRate.
  assert.equal(computeCustomTiersLateFeeFlat(24, 0, 30000, tiers), 30000);
  // 6 jam tepat -> 25% x dailyRate, dibulatkan.
  assert.equal(computeCustomTiersLateFeeFlat(6, 0, 30000, tiers), 7500);
  // Belum telat -> 0.
  assert.equal(computeCustomTiersLateFeeFlat(3, 0, 30000, tiers), 0);
});

test('computeCustomTiersLateFee: pembulatan rupiah SEKALI di akhir, bukan per siklus (tarif ganjil)', () => {
  const tiers: CustomLateFeeTier[] = [{ after_hours: 5, percent: 33 }];
  const rates: ItemDayRates = { price_per_day: 37665, day2_rate: 37665, day3_rate: 37665, day4_rate: 37665, day5_rate: 37665, extra_day_rate: 37665 };
  // 5 jam -> 33% x 37665 = 12429.45 -> round sekali = 12429.
  assert.equal(computeCustomTiersLateFee(5, 0, 1, rates, tiers), 12429);
});

// ============================================================
// REGRESI -- 4 mode lama (bertahap_12jam, per_hari_24jam, per_jam,
// tanpa_denda) TIDAK BOLEH berubah sama sekali akibat penambahan mode
// custom_tiers di atas. Spot-check ulang beberapa kasus sudah ada di
// atas file ini -- blok ini cuma menegaskan fungsi² lama masih
// diekspor & berfungsi identik, tidak diam² "digeser" perilakunya.
// ============================================================
test('REGRESI: computeLateFee (bertahap_12jam) tidak terpengaruh penambahan custom_tiers', () => {
  assert.equal(computeLateFee(13, 11, 30000), 15000); // 2 jam lewat toleransi -> 1 blok (50%) x 30000
});

test('REGRESI: computeFullDayLateFee (per_hari_24jam) tidak terpengaruh penambahan custom_tiers', () => {
  const rates: ItemDayRates = { price_per_day: 30000, day2_rate: 30000, day3_rate: 30000, day4_rate: 30000, day5_rate: 30000, extra_day_rate: 30000 };
  assert.equal(computeFullDayLateFee(30, 0, 2, rates), 60000);
});

test('REGRESI: computeHourlyLateFee (per_jam) tidak terpengaruh penambahan custom_tiers', () => {
  const result = computeHourlyLateFee(10, 0, 5000, true, 100000);
  assert.equal(result.fee, 50000);
  assert.equal(result.needsManualInput, false);
});
