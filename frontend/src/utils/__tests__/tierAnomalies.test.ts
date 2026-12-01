// Unit test Bagian 2 brief Wasup (1 Des 2026): peringatan tarif tidak
// wajar di Katalog + status kolom harga per hari (tambahan Andi).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectTierAnomalies,
  buildTierAnomalyMessage,
  tierColumnStatusText,
  formatIDR,
  computeItemRentalPrice,
} from '../formatters.js';
import type { ItemDayRates, PackageDaysDetection } from '../formatters.js';

function tiers(overrides: Partial<ItemDayRates>): ItemDayRates {
  return {
    price_per_day: 20_000,
    day2_rate: 20_000,
    day3_rate: 20_000,
    day4_rate: 20_000,
    day5_rate: 20_000,
    extra_day_rate: 20_000,
    ...overrides,
  };
}

// ===== (a)/(b)/(c) -- bukti lapangan =====

test('Wasup: 15.000 lalu 0/7.500/15.000/22.500/30.000 -- menanjak (a) terdeteksi', () => {
  const wasup = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 15_000, day5_rate: 22_500, extra_day_rate: 30_000 });
  const reasons = detectTierAnomalies(wasup);
  assert.ok(reasons.includes('increasing'), 'harus terdeteksi menanjak');
  const msg = buildTierAnomalyMessage(wasup);
  assert.ok(msg, 'harus ada pesan');
  for (const n of [2, 3, 4, 5, 6] as const) {
    assert.ok(msg!.includes(formatIDR(computeItemRentalPrice(wasup, n))), `pesan harus menyebut total ${n} hari`);
  }
});

test('Borneo (data dikoreksi koordinator): 45.000/0/0/45.000/67.500/90.000 -- (a) menangkap, (c) TIDAK', () => {
  const borneo = tiers({ price_per_day: 45_000, day2_rate: 0, day3_rate: 0, day4_rate: 45_000, day5_rate: 67_500, extra_day_rate: 90_000 });
  const reasons = detectTierAnomalies(borneo);
  assert.ok(reasons.includes('increasing'), '(a) harus menangkap Borneo');
  assert.ok(!reasons.includes('zero_gap'), '(c) TIDAK boleh menangkap Borneo -- nol di awal sebelum nilai positif pertama adalah pola paket normal, tidak bisa dibedakan dari paket 3 hari sungguhan');
});

test('Gorpcore-style: tarif lanjutan lebih mahal dari hari pertama (b), tanpa menanjak/zero_gap', () => {
  const gorpcore = tiers({ price_per_day: 25_000, day2_rate: 500_000, day3_rate: 500_000, day4_rate: 500_000, day5_rate: 400_000, extra_day_rate: 375_000 });
  const reasons = detectTierAnomalies(gorpcore);
  assert.deepEqual(reasons, ['above_day1']);
});

test('Malano-style: satu tarif (hari ke-6) jauh di atas hari pertama', () => {
  const malano = tiers({ price_per_day: 250_000, day2_rate: 250_000, day3_rate: 250_000, day4_rate: 250_000, day5_rate: 250_000, extra_day_rate: 600_000 });
  assert.ok(detectTierAnomalies(malano).includes('above_day1'));
});

test('Lubang nol di EKOR (koreksi koordinator #6): 15.000/10.000/10.000/0/0 -- zero_gap EKOR, bukan increasing/above_day1', () => {
  const ekorNol = tiers({ price_per_day: 15_000, day2_rate: 15_000, day3_rate: 10_000, day4_rate: 10_000, day5_rate: 0, extra_day_rate: 0 });
  assert.deepEqual(detectTierAnomalies(ekorNol), ['zero_gap']);
  const msg = buildTierAnomalyMessage(ekorNol);
  assert.ok(msg!.includes('hari ke-5 dan seterusnya Rp0: sewa lebih lama tidak menambah biaya'), msg ?? 'null');
  assert.ok(!msg!.toLowerCase().includes('salah ketik'), 'tidak boleh menuduh "salah ketik" untuk kasus yang bisa disengaja');
  assert.ok(msg!.startsWith('Periksa tarif alat ini:'));
});

test('Lubang nol di TENGAH (koreksi koordinator #3): 15.000/0/15.000/15.000/15.000 -- zero_gap TENGAH, kalimat beda dari ekor', () => {
  const tengahNol = tiers({ price_per_day: 15_000, day2_rate: 15_000, day3_rate: 0, day4_rate: 15_000, day5_rate: 15_000, extra_day_rate: 15_000 });
  assert.deepEqual(detectTierAnomalies(tengahNol), ['zero_gap']);
  const msg = buildTierAnomalyMessage(tengahNol);
  assert.ok(msg!.includes('hari ke-3 Rp0, padahal hari sebelum dan sesudahnya berbayar'), msg ?? 'null');
  assert.ok(!msg!.includes('dan seterusnya'), 'lubang tengah tidak boleh memakai kalimat ekor');
});

test('Pesan (a) menulis total berpasangan "N hari RpX", bukan deret bergaris miring', () => {
  const wasup = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 15_000, day5_rate: 22_500, extra_day_rate: 30_000 });
  const msg = buildTierAnomalyMessage(wasup)!;
  assert.ok(msg.includes(`2 hari ${formatIDR(computeItemRentalPrice(wasup, 2))}`), msg);
  assert.ok(msg.includes(`3 hari ${formatIDR(computeItemRentalPrice(wasup, 3))}`), msg);
  assert.ok(!msg.includes('/'), 'tidak boleh ada deret bergaris miring di pesan');
});

// ===== Yang TIDAK boleh memicu =====

test('Alat flat: tidak ada anomali', () => {
  assert.deepEqual(detectTierAnomalies(tiers({})), []);
  assert.equal(buildTierAnomalyMessage(tiers({})), null);
});

test('Tarif menurun murni: tidak ada anomali', () => {
  const menurun = tiers({ price_per_day: 20_000, day2_rate: 18_000, day3_rate: 16_000, day4_rate: 16_000, day5_rate: 16_000, extra_day_rate: 14_000 });
  assert.deepEqual(detectTierAnomalies(menurun), []);
});

test('Paket normal N=3, tarif lanjutan rata (bukan naik): tidak ada anomali', () => {
  const paketNormal = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 0, day4_rate: 5_000, day5_rate: 5_000, extra_day_rate: 5_000 });
  assert.deepEqual(detectTierAnomalies(paketNormal), []);
});

test('Paket normal N=2, day2=0 lalu rata: tidak ada anomali', () => {
  const paketN2 = tiers({ price_per_day: 15_000, day2_rate: 0, day3_rate: 7_500, day4_rate: 7_500, day5_rate: 7_500, extra_day_rate: 7_500 });
  assert.deepEqual(detectTierAnomalies(paketN2), []);
});

// ===== Negatif tambahan =====

test('day1 nol tidak menyebabkan above_day1 palsu untuk tier lain yang juga nol', () => {
  assert.deepEqual(detectTierAnomalies(tiers({ price_per_day: 0, day2_rate: 0, day3_rate: 0, day4_rate: 0, day5_rate: 0, extra_day_rate: 0 })), []);
});

// Koreksi koordinator 1 Des 2026 poin 4 -- form alat BARU dengan "Sewa
// /Hari" kosong/0 TAPI tingkat lain sudah terisi (mis. warisan dari
// EMPTY_FORM default 25.000 sebelum price_per_day diketik) TIDAK boleh
// memicu (b) -- price_per_day=0 bukan baseline yang valid.
test('price_per_day=0, tingkat lain positif: (b) TIDAK terpicu (tanpa guard akan selalu true)', () => {
  const t = tiers({ price_per_day: 0, day2_rate: 25_000, day3_rate: 25_000, day4_rate: 25_000, day5_rate: 25_000, extra_day_rate: 25_000 });
  const reasons = detectTierAnomalies(t);
  assert.ok(!reasons.includes('above_day1'), 'price_per_day=0 tidak boleh jadi baseline perbandingan (b)');
});

// ===== tierColumnStatusText (tambahan Andi 1 Des) =====

const certainPackageN2: PackageDaysDetection = { days: 2, certain: true };
const ambiguousPackage: PackageDaysDetection = { days: 5, certain: false };

test('kosong, mewarisi nilai > 0 -> "Ikut hari ke-N: RpX"', () => {
  assert.equal(tierColumnStatusText('day2', null, 20_000, null), `Ikut hari ke-1: ${formatIDR(20_000)}`);
  assert.equal(tierColumnStatusText('day4', null, 7_500, null), `Ikut hari ke-3: ${formatIDR(7_500)}`);
});

test('kosong, mewarisi 0 -> "Ikut hari ke-N: gratis"', () => {
  assert.equal(tierColumnStatusText('day3', null, 0, null), 'Ikut hari ke-2: gratis');
});

test('diisi eksplisit > 0 -> tanpa status (null)', () => {
  assert.equal(tierColumnStatusText('day2', 5_000, 5_000, null), null);
});

test('diisi eksplisit 0, DI DALAM rentang paket pasti (dayNumber <= N) -> "Termasuk paket"', () => {
  assert.equal(tierColumnStatusText('day2', 0, 0, certainPackageN2), 'Termasuk paket');
});

test('diisi eksplisit 0, DI LUAR rentang paket pasti (dayNumber > N) -> "Gratis"', () => {
  assert.equal(tierColumnStatusText('day3', 0, 0, certainPackageN2), 'Gratis');
});

test('diisi eksplisit 0, panjang paket AMBIGU -> tetap "Gratis"', () => {
  assert.equal(tierColumnStatusText('day2', 0, 0, ambiguousPackage), 'Gratis');
});

test('diisi eksplisit 0, tanpa deteksi paket sama sekali -> "Gratis"', () => {
  assert.equal(tierColumnStatusText('extra', 0, 0, null), 'Gratis');
});
