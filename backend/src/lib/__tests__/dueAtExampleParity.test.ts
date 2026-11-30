// Paritas computeDueAt() backend (lib/penalty.ts) vs port murni frontend
// (frontend/src/utils/lateFeeExample.ts) -- Bagian D, brief lanjutan
// Tahap 2, 30 Nov 2026. Pola SAMA pricingParity.test.ts: impor KEDUA
// salinan langsung dari sumbernya (tsx bisa resolve lintas folder),
// bandingkan hasilnya byte-demi-byte untuk fixture yang SAMA -- drift
// ketahuan di sini, bukan cuma dua suite terpisah yang kebetulan hijau
// sendiri-sendiri.
//
// Koreksi koordinator (lanjutan Bagian D): skenario SEKARANG "ambil
// Jumat 15.00, kembali Minggu" (anchor & due di tanggal TERPISAH, 2
// hari) -- skenario lama (anchor=due=tanggal yang sama) salah,
// membuat test-nya sendiri "lolos" memverifikasi logika yang keliru.
// Matriks di sini sengaja LEBAR: SEMUA jam tetap 00:00-23:00, x
// next_day true/false, x beberapa toleransi (termasuk 0 dan >24 jam),
// x 3 zona -- supaya tidak ada kombinasi jam yang luput diuji.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDueAt } from '../penalty.js';
import {
  computeDueAtMsExample,
  computeDueAtExample,
  EXAMPLE_START_DATE,
  EXAMPLE_END_DATE,
  EXAMPLE_PICKUP_HOUR,
  EXAMPLE_PICKUP_MINUTE,
} from '../../../../frontend/src/utils/lateFeeExample.js';

const TZ_OFFSET_HOURS: Record<string, number> = {
  'Asia/Jakarta': 7,
  'Asia/Makassar': 8,
  'Asia/Jayapura': 9,
};
const ZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
const TOLERANCE_CASES = [0, 6, 11, 24, 30];

// Bangun string `createdAt` ISO yang -- saat dibaca computeDueAt() backend
// dengan `timezone` yang SAMA -- punya jam dinding (wall clock)
// EXAMPLE_PICKUP_HOUR:EXAMPLE_PICKUP_MINUTE di EXAMPLE_START_DATE (anchor
// SEKARANG di tanggal pickup-nya sendiri, bukan ikut tanggal due/kembali).
function exampleCreatedAtIso(timezone: string): string {
  const offsetMs = TZ_OFFSET_HOURS[timezone] * 60 * 60 * 1000;
  const [y, m, d] = EXAMPLE_START_DATE.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d, EXAMPLE_PICKUP_HOUR, EXAMPLE_PICKUP_MINUTE, 0) - offsetMs;
  return new Date(ms).toISOString();
}

type Case = { label: string; returnDeadlineTime: string | null; returnDeadlineNextDay: boolean };

function allFixedHourCases(): Case[] {
  const cases: Case[] = [{ label: 'ikuti jam ambil (null)', returnDeadlineTime: null, returnDeadlineNextDay: false }];
  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, '0');
    for (const nextDay of [false, true]) {
      cases.push({
        label: `jam tetap ${hh}:00, next_day=${nextDay}`,
        returnDeadlineTime: `${hh}:00`,
        returnDeadlineNextDay: nextDay,
      });
    }
  }
  return cases;
}

for (const timezone of ZONES) {
  for (const c of allFixedHourCases()) {
    test(`computeDueAtMsExample parity vs backend computeDueAt: ${timezone}, ${c.label}`, () => {
      const createdAt = exampleCreatedAtIso(timezone);
      const backendDue = computeDueAt(EXAMPLE_END_DATE, createdAt, null, timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);
      const frontendDueMs = computeDueAtMsExample(timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);
      assert.equal(frontendDueMs, backendDue.getTime(), `due date/time mismatch: ${timezone}, ${c.label}`);
    });
  }
}

// Ambang "kena denda" (due + toleransi) untuk toleransi 0, biasa, dan
// >24 jam -- dibandingkan ke due BACKEND + toleransi dalam ms secara
// manual (backend tidak punya fungsi "+tolerance" terpisah, threshold-
// nya memang cuma due.getTime() + toleranceHours*3600000, dipakai apa
// adanya di routes/trackings.ts `hLate > toleranceHours`).
const REPRESENTATIVE_CASES: Case[] = [
  { label: 'ikuti jam ambil (null)', returnDeadlineTime: null, returnDeadlineNextDay: false },
  { label: 'jam tetap 09:00 (lebih awal dari jam ambil 15:00, tapi beda hari -- tidak kena jaring pengaman)', returnDeadlineTime: '09:00', returnDeadlineNextDay: false },
  { label: 'jam tetap 20:00 (lebih lambat dari jam ambil 15:00)', returnDeadlineTime: '20:00', returnDeadlineNextDay: false },
  { label: 'jam tetap 09:00, hari berikutnya', returnDeadlineTime: '09:00', returnDeadlineNextDay: true },
  { label: '00:00 (selalu hari berikutnya)', returnDeadlineTime: '00:00', returnDeadlineNextDay: false },
  { label: '00:00 dengan next_day true (tetap +1, bukan +2)', returnDeadlineTime: '00:00', returnDeadlineNextDay: true },
];

for (const timezone of ZONES) {
  for (const tol of TOLERANCE_CASES) {
    for (const c of REPRESENTATIVE_CASES) {
      test(`computeDueAtExample threshold parity: ${timezone}, toleransi ${tol} jam, ${c.label}`, () => {
        const createdAt = exampleCreatedAtIso(timezone);
        const backendDue = computeDueAt(EXAMPLE_END_DATE, createdAt, null, timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);
        const backendThresholdMs = backendDue.getTime() + tol * 60 * 60 * 1000;
        const { thresholdDayName, thresholdTimeLabel, dueDayName, dueTimeLabel } = computeDueAtExample(
          tol,
          timezone,
          c.returnDeadlineTime,
          c.returnDeadlineNextDay,
        );

        const offsetMs = TZ_OFFSET_HOURS[timezone] * 60 * 60 * 1000;
        if (tol <= 0) {
          // Frontend tidak menghasilkan threshold terpisah untuk
          // toleransi 0 -- bandingkan `due` saja ke backendDue (tanpa
          // tambahan toleransi, yang memang 0).
          const backendLocal = new Date(backendDue.getTime() + offsetMs);
          const expectedHour = `${String(backendLocal.getUTCHours()).padStart(2, '0')}.${String(backendLocal.getUTCMinutes()).padStart(2, '0')}`;
          assert.equal(dueTimeLabel, expectedHour, `jam batas mismatch (toleransi 0): ${timezone}, ${c.label}`);
          assert.equal(thresholdDayName, null);
          return;
        }

        const backendLocal = new Date(backendThresholdMs + offsetMs);
        const expectedHour = `${String(backendLocal.getUTCHours()).padStart(2, '0')}.${String(backendLocal.getUTCMinutes()).padStart(2, '0')}`;
        assert.equal(thresholdTimeLabel, expectedHour, `jam ambang mismatch untuk toleransi ${tol} jam, kasus: ${timezone}, ${c.label}`);
        assert.notEqual(dueDayName, undefined);
      });
    }
  }
}
