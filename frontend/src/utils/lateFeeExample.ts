// Bagian D (brief lanjutan, Tahap 2, 30 Nov 2026) -- satu kalimat contoh
// LIVE di Kelola Usaha (dekat Batas Jam Kembali + Toleransi telat) yang
// menghitung dari NILAI FORM saat ini (belum disimpan), memakai logika
// YANG SAMA dengan backend/src/lib/penalty.ts computeDueAt() (porting
// murni, diuji paritas byte-demi-byte terhadap backend asli -- lihat
// backend/src/lib/__tests__/dueAtExampleParity.test.ts, pola yang sama
// dengan pricingParity.test.ts).
//
// Contoh SELALU memakai tanggal/jam tetap (bukan `new Date()`/zona
// browser) supaya kalimatnya deterministik dan tidak berubah-ubah
// tergantung kapan form dibuka.

export const EXAMPLE_END_DATE = '2026-12-04'; // Jumat, tanggal tetap murni ilustrasi
export const EXAMPLE_PICKUP_HOUR = 15;
export const EXAMPLE_PICKUP_MINUTE = 0;

const TZ_OFFSET_HOURS: Record<string, number> = {
  'Asia/Jakarta': 7,
  'Asia/Makassar': 8,
  'Asia/Jayapura': 9,
};

function tzOffsetMsExample(tz: string | null | undefined): number {
  const hours = (tz && TZ_OFFSET_HOURS[tz]) || 7;
  return hours * 60 * 60 * 1000;
}

function addDaysExample(dateStr: string, amount: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + amount * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Porting MURNI dari computeDueAt() backend (lib/penalty.ts) -- anchor
// (jam ambil) diasumsikan jatuh di EXAMPLE_END_DATE sendiri (skenario
// ilustrasi paling sederhana: "ambil hari ini, janji kembali hari ini
// juga" -- cukup untuk menunjukkan jam batas & efek toleransi, sama
// seperti contoh di brief sendiri "Ambil 15.00 ... kena denda mulai
// lewat 02.00 besoknya"). Mengembalikan EPOCH MS (UTC sungguhan),
// BUKAN objek Date yang dibaca lewat getHours() dll -- supaya tidak
// pernah bergantung timezone lingkungan tempat kode ini berjalan,
// pola sama "jangan pernah baca Date lewat local time server" di
// backend (CLAUDE.md bagian 4).
export function computeDueAtMsExample(
  timezone: string | null | undefined,
  returnDeadlineTime: string | null,
  returnDeadlineNextDay: boolean,
): number {
  const offsetMs = tzOffsetMsExample(timezone);
  const [ey, em, ed] = EXAMPLE_END_DATE.split('-').map(Number);
  const anchorUtcMs = Date.UTC(ey, em - 1, ed, EXAMPLE_PICKUP_HOUR, EXAMPLE_PICKUP_MINUTE, 0) - offsetMs;

  if (returnDeadlineTime) {
    const [hh, mm] = returnDeadlineTime.split(':').map(Number);
    const isMidnight = hh === 0 && mm === 0;
    const dayOffset = isMidnight || returnDeadlineNextDay ? 1 : 0;
    const [y, m, d] = addDaysExample(EXAMPLE_END_DATE, dayOffset).split('-').map(Number);
    let dueAtUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0) - offsetMs;
    // Jaring pengaman sama persis backend -- due tidak pernah lebih awal
    // dari jam ambil (anchor).
    if (dueAtUtcMs <= anchorUtcMs) dueAtUtcMs += 86_400_000;
    return dueAtUtcMs;
  }

  // Ikuti jam ambil (default, returnDeadlineTime kosong) -- due = jam
  // ambil itu sendiri, di hari EXAMPLE_END_DATE.
  return anchorUtcMs;
}

export type DueAtExampleResult = {
  thresholdHour: string; // "HH:MM" lokal, zona rental
  dayOffset: number; // 0 = hari itu juga, 1 = besok, dst
  dayLabel: string;
};

// Ambang "kena denda" = due + toleransi (hoursLate > toleransi persis di
// titik ini, lihat routes/trackings.ts `isOverdue`). Dikembalikan sebagai
// jam lokal + label hari RELATIF terhadap EXAMPLE_END_DATE, supaya
// kalimatnya tetap benar walau toleransi bikin ambangnya mundur berhari-
// hari (toleransi >24 jam).
export function computeDueAtExample(
  toleranceHours: number,
  timezone: string | null | undefined,
  returnDeadlineTime: string | null,
  returnDeadlineNextDay: boolean,
): DueAtExampleResult {
  const dueMs = computeDueAtMsExample(timezone, returnDeadlineTime, returnDeadlineNextDay);
  const thresholdMs = dueMs + Math.max(0, toleranceHours) * 60 * 60 * 1000;
  const offsetMs = tzOffsetMsExample(timezone);
  const localMs = thresholdMs + offsetMs;
  const localDate = new Date(localMs);
  const hh = String(localDate.getUTCHours()).padStart(2, '0');
  const mm = String(localDate.getUTCMinutes()).padStart(2, '0');
  const localDateStr = localDate.toISOString().slice(0, 10);
  const [ey, em, ed] = EXAMPLE_END_DATE.split('-').map(Number);
  const [ly, lm, ld] = localDateStr.split('-').map(Number);
  const dayOffset = Math.round((Date.UTC(ly, lm - 1, ld) - Date.UTC(ey, em - 1, ed)) / 86_400_000);
  const dayLabel = dayOffset <= 0 ? 'hari itu juga' : dayOffset === 1 ? 'besoknya' : dayOffset === 2 ? 'lusanya' : `${dayOffset} hari kemudian`;
  return { thresholdHour: `${hh}.${mm}`, dayOffset, dayLabel };
}

// Kalimat lengkap, bahasa awam -- dipakai BusinessInfoSection.tsx. Jam
// ambil contoh ditulis apa adanya (EXAMPLE_PICKUP_HOUR:EXAMPLE_PICKUP_MINUTE).
export function buildDueAtExampleSentence(
  toleranceHours: number,
  timezone: string | null | undefined,
  returnDeadlineTime: string | null,
  returnDeadlineNextDay: boolean,
): string {
  const { thresholdHour, dayLabel } = computeDueAtExample(toleranceHours, timezone, returnDeadlineTime, returnDeadlineNextDay);
  const pickupLabel = `${String(EXAMPLE_PICKUP_HOUR).padStart(2, '0')}.${String(EXAMPLE_PICKUP_MINUTE).padStart(2, '0')}`;
  return `Contoh: ambil jam ${pickupLabel}, toleransi ${toleranceHours} jam → kena denda mulai lewat jam ${thresholdHour} ${dayLabel}.`;
}
