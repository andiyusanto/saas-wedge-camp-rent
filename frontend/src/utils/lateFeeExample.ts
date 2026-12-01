// Bagian D (brief lanjutan, Tahap 2, 30 Nov 2026) -- satu kalimat contoh
// LIVE di Kelola Usaha (dekat Batas Jam Kembali + Toleransi telat) yang
// menghitung dari NILAI FORM saat ini (belum disimpan), memakai logika
// YANG SAMA dengan backend/src/lib/penalty.ts computeDueAt() (porting
// murni, diuji paritas byte-demi-byte terhadap backend asli -- lihat
// backend/src/lib/__tests__/dueAtExampleParity.test.ts, pola yang sama
// dengan pricingParity.test.ts).
//
// KOREKSI KOORDINATOR (lanjutan Bagian D, 30 Nov 2026) -- versi
// sebelumnya menjangkarkan "jam ambil" contoh ke TANGGAL YANG SAMA
// dengan "janji kembali" contoh (EXAMPLE_END_DATE) -- itu salah:
// jaring pengaman "due tidak boleh <= anchor" (migration 062) jadi
// SELALU terpicu untuk jam tetap <= jam ambil contoh (mis. 12.00),
// padahal pada sewa SUNGGUHAN (ambil di hari TERPISAH, lebih awal dari
// janji kembali) jam tetap seperti itu TIDAK PERNAH memicu jaring
// pengaman sama sekali. Sekarang anchor contoh dipisah ke tanggalnya
// SENDIRI (EXAMPLE_START_DATE, 2 hari sebelum EXAMPLE_END_DATE) --
// skenario realistis "ambil Jumat, kembali Minggu".
//
// Kalimat SELALU menyebut NAMA HARI (Jumat/Minggu/Senin, dihitung dari
// tanggal contoh yang TETAP lewat getUTCDay() -- bukan ditebak/ditulis
// manual) -- bukan label relatif "besoknya"/"lusanya" yang gampang
// disalahartikan.

export const EXAMPLE_START_DATE = '2026-12-04'; // Jumat
export const EXAMPLE_END_DATE = '2026-12-06'; // Minggu (2 hari sewa)
export const EXAMPLE_PICKUP_HOUR = 15;
export const EXAMPLE_PICKUP_MINUTE = 0;

const TZ_OFFSET_HOURS: Record<string, number> = {
  'Asia/Jakarta': 7,
  'Asia/Makassar': 8,
  'Asia/Jayapura': 9,
};

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function tzOffsetMsExample(tz: string | null | undefined): number {
  const hours = (tz && TZ_OFFSET_HOURS[tz]) || 7;
  return hours * 60 * 60 * 1000;
}

function addDaysExample(dateStr: string, amount: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + amount * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Dihitung dari kalender (getUTCDay()), BUKAN ditulis manual -- aman
// walau EXAMPLE_START_DATE/EXAMPLE_END_DATE di atas suatu saat diganti.
export function dateStrToDayName(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

// Porting MURNI dari computeDueAt() backend (lib/penalty.ts) -- anchor
// (jam ambil) di EXAMPLE_START_DATE, due/janji-kembali di
// EXAMPLE_END_DATE (TERPISAH, beda dari versi sebelumnya) -- skenario
// "ambil Jumat 15.00, kembali Minggu" yang sama dipakai brief/koordinator
// sendiri. Mengembalikan EPOCH MS (UTC sungguhan), BUKAN objek Date yang
// dibaca lewat getHours() dll -- supaya tidak pernah bergantung timezone
// lingkungan tempat kode ini berjalan (CLAUDE.md bagian 4).
export function computeDueAtMsExample(
  timezone: string | null | undefined,
  returnDeadlineTime: string | null,
  returnDeadlineNextDay: boolean,
): number {
  const offsetMs = tzOffsetMsExample(timezone);
  const [sy, sm, sd] = EXAMPLE_START_DATE.split('-').map(Number);
  const anchorUtcMs = Date.UTC(sy, sm - 1, sd, EXAMPLE_PICKUP_HOUR, EXAMPLE_PICKUP_MINUTE, 0) - offsetMs;

  if (returnDeadlineTime) {
    const [hh, mm] = returnDeadlineTime.split(':').map(Number);
    const isMidnight = hh === 0 && mm === 0;
    const dayOffset = isMidnight || returnDeadlineNextDay ? 1 : 0;
    const [y, m, d] = addDaysExample(EXAMPLE_END_DATE, dayOffset).split('-').map(Number);
    let dueAtUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0) - offsetMs;
    // Jaring pengaman sama persis backend -- due tidak pernah lebih awal
    // dari jam ambil (anchor). Dengan anchor & due di tanggal yang
    // TERPISAH (beda 2 hari), ini HANYA terpicu untuk jam tetap yang
    // sungguhan lebih awal dari jam ambil DI HARI YANG SAMA -- kasus
    // yang sudah tidak relevan lagi di sini karena anchor bukan lagi di
    // EXAMPLE_END_DATE. Dipertahankan tetap ada supaya porting-nya
    // benar-benar IDENTIK dengan backend (diuji paritas).
    if (dueAtUtcMs <= anchorUtcMs) dueAtUtcMs += 86_400_000;
    return dueAtUtcMs;
  }

  // Ikuti jam ambil (default, returnDeadlineTime kosong) -- due = jam
  // ambil itu sendiri, di hari EXAMPLE_END_DATE (janji kembali).
  const [y, m, d] = EXAMPLE_END_DATE.split('-').map(Number);
  return Date.UTC(y, m - 1, d, EXAMPLE_PICKUP_HOUR, EXAMPLE_PICKUP_MINUTE, 0) - offsetMs;
}

function localDateTimeParts(ms: number, offsetMs: number): { dateStr: string; hh: string; mm: string } {
  const d = new Date(ms + offsetMs);
  return {
    dateStr: d.toISOString().slice(0, 10),
    hh: String(d.getUTCHours()).padStart(2, '0'),
    mm: String(d.getUTCMinutes()).padStart(2, '0'),
  };
}

export type DueAtExampleResult = {
  dueDayName: string;
  dueTimeLabel: string; // "HH.MM"
  // null kalau toleransi<=0 -- tidak ada ambang TERPISAH dari batas itu
  // sendiri (lihat buildDueAtExampleSentence).
  thresholdDayName: string | null;
  thresholdTimeLabel: string | null;
};

export function computeDueAtExample(
  toleranceHours: number,
  timezone: string | null | undefined,
  returnDeadlineTime: string | null,
  returnDeadlineNextDay: boolean,
): DueAtExampleResult {
  const offsetMs = tzOffsetMsExample(timezone);
  const dueMs = computeDueAtMsExample(timezone, returnDeadlineTime, returnDeadlineNextDay);
  const due = localDateTimeParts(dueMs, offsetMs);
  const dueDayName = dateStrToDayName(due.dateStr);
  const dueTimeLabel = `${due.hh}.${due.mm}`;

  const tol = Math.max(0, toleranceHours || 0);
  if (tol <= 0) {
    return { dueDayName, dueTimeLabel, thresholdDayName: null, thresholdTimeLabel: null };
  }

  const thresholdMs = dueMs + tol * 60 * 60 * 1000;
  const threshold = localDateTimeParts(thresholdMs, offsetMs);
  return {
    dueDayName,
    dueTimeLabel,
    thresholdDayName: dateStrToDayName(threshold.dateStr),
    thresholdTimeLabel: `${threshold.hh}.${threshold.mm}`,
  };
}

// Migration 084 -- 'custom_tiers' ditambahkan ke union, perilaku sama
// seperti mode lain selain tanpa_denda (verb "kena denda", lihat di
// bawah) -- tidak perlu cabang baru.
export type LateFeeModeForExample = 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';

// Kalimat lengkap, bahasa awam, menyebut NAMA HARI (bukan "besoknya"/
// "lusanya") -- dipakai BusinessInfoSection.tsx. Berlaku SAMA untuk
// rental_day_mode per_malam MAUPUN per_hari_kalender -- kalimat ini
// cuma bicara soal JAM BATAS KEMBALI (computeDueAt), yang tidak pernah
// membaca rental_day_mode sama sekali (lihat backend/src/lib/penalty.ts
// -- computeDueAt() tidak punya parameter itu).
export function buildDueAtExampleSentence(
  toleranceHours: number,
  timezone: string | null | undefined,
  returnDeadlineTime: string | null,
  returnDeadlineNextDay: boolean,
  lateFeeMode: LateFeeModeForExample = 'bertahap_12jam',
): string {
  const { dueDayName, dueTimeLabel, thresholdDayName, thresholdTimeLabel } = computeDueAtExample(
    toleranceHours,
    timezone,
    returnDeadlineTime,
    returnDeadlineNextDay,
  );
  const startDayName = dateStrToDayName(EXAMPLE_START_DATE);
  const endDayName = dateStrToDayName(EXAMPLE_END_DATE);
  const pickupLabel = `${String(EXAMPLE_PICKUP_HOUR).padStart(2, '0')}.${String(EXAMPLE_PICKUP_MINUTE).padStart(2, '0')}`;
  // Koreksi koordinator poin 2 -- mode tanpa_denda tidak "kena denda",
  // cuma "dianggap lewat batas" (status/badge diperhalus, bukan tagihan).
  const verb = lateFeeMode === 'tanpa_denda' ? 'dianggap lewat batas' : 'kena denda';

  const base = `Contoh: ambil ${startDayName} ${pickupLabel}, kembali ${endDayName}. Batasnya ${dueDayName} ${dueTimeLabel}`;

  // Koreksi koordinator poin 2 -- toleransi kosong/0: kalimat TANPA
  // klausa "dengan toleransi", bukan menyebut ambang yang sama dua kali.
  if (thresholdDayName === null || thresholdTimeLabel === null) {
    return `${base}; ${verb} begitu lewat jam itu.`;
  }

  const tol = Math.max(0, toleranceHours || 0);
  return `${base}; dengan toleransi ${tol} jam, ${verb} kalau lewat ${thresholdDayName} ${thresholdTimeLabel}.`;
}
