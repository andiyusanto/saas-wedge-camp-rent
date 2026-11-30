// Paritas computeDueAt() backend (lib/penalty.ts) vs port murni frontend
// (frontend/src/utils/lateFeeExample.ts) -- Bagian D, brief lanjutan
// Tahap 2, 30 Nov 2026. Pola SAMA pricingParity.test.ts: impor KEDUA
// salinan langsung dari sumbernya (tsx bisa resolve lintas folder),
// bandingkan hasilnya byte-demi-byte untuk fixture yang SAMA -- drift
// ketahuan di sini, bukan cuma dua suite terpisah yang kebetulan hijau
// sendiri-sendiri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDueAt } from '../penalty.js';
import {
  computeDueAtMsExample,
  computeDueAtExample,
  EXAMPLE_END_DATE,
  EXAMPLE_PICKUP_HOUR,
  EXAMPLE_PICKUP_MINUTE,
} from '../../../../frontend/src/utils/lateFeeExample.js';

const TZ_OFFSET_HOURS: Record<string, number> = {
  'Asia/Jakarta': 7,
  'Asia/Makassar': 8,
  'Asia/Jayapura': 9,
};

// Bangun string `createdAt` ISO yang -- saat dibaca computeDueAt() backend
// dengan `timezone` yang SAMA -- punya jam dinding (wall clock)
// EXAMPLE_PICKUP_HOUR:EXAMPLE_PICKUP_MINUTE di EXAMPLE_END_DATE. Pola
// SAMA PERSIS yang dipakai computeDueAtMsExample() di frontend untuk
// membangun anchor-nya sendiri.
function exampleCreatedAtIso(timezone: string): string {
  const offsetMs = TZ_OFFSET_HOURS[timezone] * 60 * 60 * 1000;
  const [y, m, d] = EXAMPLE_END_DATE.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d, EXAMPLE_PICKUP_HOUR, EXAMPLE_PICKUP_MINUTE, 0) - offsetMs;
  return new Date(ms).toISOString();
}

type Case = {
  label: string;
  timezone: 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura';
  returnDeadlineTime: string | null;
  returnDeadlineNextDay: boolean;
};

const CASES: Case[] = [
  { label: 'ikuti jam ambil (returnDeadlineTime null)', timezone: 'Asia/Jakarta', returnDeadlineTime: null, returnDeadlineNextDay: false },
  { label: 'jam tetap hari yang sama, LEBIH AWAL dari jam ambil (jaring pengaman +1 hari)', timezone: 'Asia/Jakarta', returnDeadlineTime: '10:00', returnDeadlineNextDay: false },
  { label: 'jam tetap hari yang sama, LEBIH LAMBAT dari jam ambil (tidak kena jaring pengaman)', timezone: 'Asia/Jakarta', returnDeadlineTime: '20:00', returnDeadlineNextDay: false },
  { label: 'jam tetap, hari berikutnya (returnDeadlineNextDay true)', timezone: 'Asia/Jakarta', returnDeadlineTime: '09:00', returnDeadlineNextDay: true },
  { label: '00:00 -- SELALU hari berikutnya, walau returnDeadlineNextDay false', timezone: 'Asia/Jakarta', returnDeadlineTime: '00:00', returnDeadlineNextDay: false },
  { label: '00:00 DENGAN returnDeadlineNextDay true -- tetap +1 hari (bukan +2)', timezone: 'Asia/Jakarta', returnDeadlineTime: '00:00', returnDeadlineNextDay: true },
  { label: 'zona WITA (Asia/Makassar)', timezone: 'Asia/Makassar', returnDeadlineTime: '22:00', returnDeadlineNextDay: false },
  { label: 'zona WIT (Asia/Jayapura), hari berikutnya', timezone: 'Asia/Jayapura', returnDeadlineTime: '08:00', returnDeadlineNextDay: true },
];

for (const c of CASES) {
  test(`computeDueAtMsExample parity vs backend computeDueAt: ${c.label}`, () => {
    const createdAt = exampleCreatedAtIso(c.timezone);
    const backendDue = computeDueAt(EXAMPLE_END_DATE, createdAt, null, c.timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);
    const frontendDueMs = computeDueAtMsExample(c.timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);
    assert.equal(frontendDueMs, backendDue.getTime(), `due date/time mismatch untuk kasus: ${c.label}`);
  });
}

// Ambang "kena denda" (due + toleransi) untuk toleransi 0, biasa, dan
// >24 jam (koreksi koordinator Bagian D poin eksplisit) -- dibandingkan
// ke due BACKEND + toleransi dalam ms secara manual (backend tidak
// punya fungsi "+tolerance" terpisah, threshold-nya memang cuma
// due.getTime() + toleranceHours*3600000, dipakai apa adanya di
// routes/trackings.ts `hLate > toleranceHours`).
const TOLERANCE_CASES = [0, 6, 11, 24, 30, 48];

for (const tol of TOLERANCE_CASES) {
  for (const c of CASES) {
    test(`computeDueAtExample threshold parity: toleransi ${tol} jam, ${c.label}`, () => {
      const createdAt = exampleCreatedAtIso(c.timezone);
      const backendDue = computeDueAt(EXAMPLE_END_DATE, createdAt, null, c.timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);
      const backendThresholdMs = backendDue.getTime() + tol * 60 * 60 * 1000;
      const { thresholdHour } = computeDueAtExample(tol, c.timezone, c.returnDeadlineTime, c.returnDeadlineNextDay);

      const offsetMs = TZ_OFFSET_HOURS[c.timezone] * 60 * 60 * 1000;
      const backendLocal = new Date(backendThresholdMs + offsetMs);
      const expectedHour = `${String(backendLocal.getUTCHours()).padStart(2, '0')}.${String(backendLocal.getUTCMinutes()).padStart(2, '0')}`;
      assert.equal(thresholdHour, expectedHour, `jam ambang mismatch untuk toleransi ${tol} jam, kasus: ${c.label}`);
    });
  }
}
