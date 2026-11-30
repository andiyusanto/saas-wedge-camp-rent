import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveSchemeOption,
  settingsForSchemeOption,
  labelForOption,
  describeSchemeMismatch,
  nearestSchemeOption,
  type RentalSchemeSettings,
} from '../rentalScheme';

// Tabel definisi eksplisit (koreksi koordinator poin 5, brief Pilih
// Skema Sewa 24 Nov 2026) -- tiap baris: input setelan -> opsi yang
// HARUS terdeteksi.
const TABLE: { label: string; input: RentalSchemeSettings; expectedKind: string }[] = [
  {
    label: 'per_hari: mode per_hari_kalender, label hari, tanpa min/max',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari', min_rental_days: null, max_rental_days: null },
    expectedKind: 'per_hari',
  },
  {
    label: 'per_hari: label null ditafsirkan sama seperti "hari" (default lama, migration 072)',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: null, min_rental_days: null, max_rental_days: null },
    expectedKind: 'per_hari',
  },
  {
    label: 'per_malam: mode per_malam, label hari, tanpa min/max',
    input: { rental_day_mode: 'per_malam', duration_label_style: 'hari', min_rental_days: null, max_rental_days: null },
    expectedKind: 'per_malam',
  },
  {
    label: 'paket N=3, maksimal kosong (tanpa batas)',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari_malam', min_rental_days: 3, max_rental_days: null },
    expectedKind: 'paket',
  },
  {
    label: 'paket N=3, maksimal = N (hanya paket ini)',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari_malam', min_rental_days: 3, max_rental_days: 3 },
    expectedKind: 'paket',
  },
  {
    label: 'paket N=2 (batas bawah valid)',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari_malam', min_rental_days: 2, max_rental_days: null },
    expectedKind: 'paket',
  },
  // --- Kustom ---
  {
    label: 'kustom: per_malam TAPI punya min_rental_days (kombinasi tidak cocok opsi manapun)',
    input: { rental_day_mode: 'per_malam', duration_label_style: 'hari', min_rental_days: 3, max_rental_days: null },
    expectedKind: 'kustom',
  },
  {
    label: 'kustom: per_hari_kalender + label hari_malam TAPI min_rental_days null (bukan paket sungguhan)',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari_malam', min_rental_days: null, max_rental_days: null },
    expectedKind: 'kustom',
  },
  {
    label: 'kustom: paket N=3 tapi maksimal beda dari N (mis. 5) -- bukan "tanpa batas" atau "hanya paket ini"',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari_malam', min_rental_days: 3, max_rental_days: 5 },
    expectedKind: 'kustom',
  },
  {
    label: 'kustom: min_rental_days = 1 (di bawah ambang paket, brief minimal praktis adalah >=2 hari)',
    input: { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari_malam', min_rental_days: 1, max_rental_days: null },
    expectedKind: 'kustom',
  },
];

for (const row of TABLE) {
  test(`deriveSchemeOption: ${row.label}`, () => {
    assert.equal(deriveSchemeOption(row.input).kind, row.expectedKind);
  });
}

test('settingsForSchemeOption: per_hari menulis setelan yang benar', () => {
  assert.deepEqual(settingsForSchemeOption({ kind: 'per_hari' }), {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari',
    min_rental_days: null,
    max_rental_days: null,
  });
});

test('settingsForSchemeOption: paket N=3 tanpa batas vs hanya paket ini', () => {
  assert.deepEqual(settingsForSchemeOption({ kind: 'paket', days: 3, maxMode: 'tanpa_batas' }), {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari_malam',
    min_rental_days: 3,
    max_rental_days: null,
  });
  assert.deepEqual(settingsForSchemeOption({ kind: 'paket', days: 3, maxMode: 'hanya_paket' }), {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari_malam',
    min_rental_days: 3,
    max_rental_days: 3,
  });
});

// Brief "Keterhubungan kartu Skema Sewa ↔ Pengaturan lanjutan" (24 Nov
// 2026) -- labelForOption dan describeSchemeMismatch.

test('labelForOption: label untuk tiap opsi', () => {
  assert.equal(labelForOption({ kind: 'per_hari' }), 'Per hari');
  assert.equal(labelForOption({ kind: 'per_malam' }), 'Per malam / 24 jam');
  assert.equal(labelForOption({ kind: 'paket', days: 3, maxMode: 'tanpa_batas' }), 'Paket 3 hari');
  assert.equal(labelForOption({ kind: 'kustom' }), 'Skema kustom');
});

test('describeSchemeMismatch: skenario verifikasi brief -- minimal 3->2, maksimal tetap 3 (hanya_paket)', () => {
  // Paket 3 hari tersimpan dengan "hanya paket ini" (max=3), lalu owner
  // mengubah Minimal jadi 2 lewat Pengaturan Lanjutan (max dibiarkan 3)
  // -- max(3) != min(2) dan max != null -> kustom, SATU-SATUNYA field
  // yang beda dari target Paket 3 (hanya_paket) adalah minimal.
  const current: RentalSchemeSettings = {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari_malam',
    min_rental_days: 2,
    max_rental_days: 3,
  };
  const target = settingsForSchemeOption({ kind: 'paket', days: 3, maxMode: 'hanya_paket' });
  assert.equal(deriveSchemeOption(current).kind, 'kustom');
  assert.equal(describeSchemeMismatch(current, target), 'minimal 2 hari');
});

test('describeSchemeMismatch: tanpa beda menghasilkan string kosong', () => {
  const s: RentalSchemeSettings = {
    rental_day_mode: 'per_malam',
    duration_label_style: 'hari',
    min_rental_days: null,
    max_rental_days: null,
  };
  assert.equal(describeSchemeMismatch(s, s), '');
});

test('describeSchemeMismatch: beberapa field beda digabung dengan koma', () => {
  const current: RentalSchemeSettings = {
    rental_day_mode: 'per_malam',
    duration_label_style: 'hari',
    min_rental_days: 5,
    max_rental_days: null,
  };
  const target: RentalSchemeSettings = {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari',
    min_rental_days: null,
    max_rental_days: null,
  };
  assert.equal(describeSchemeMismatch(current, target), 'cara hitung per malam, minimal 5 hari');
});

// Koreksi koordinator 25 Nov 2026: nearestSchemeOption dihitung dari
// setelan TERSIMPAN saja (tidak butuh state radio lokal) -- supaya
// tetap benar sesudah reload/kunjungan baru.

test('nearestSchemeOption: minimal 3->2 dengan maksimal tetap 3 (hanya_paket) -> saran Paket 3 hari, sebab minimal', () => {
  const current: RentalSchemeSettings = {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari_malam',
    min_rental_days: 2,
    max_rental_days: 3,
  };
  const result = nearestSchemeOption(current);
  assert.ok(result);
  assert.deepEqual(result!.option, { kind: 'paket', days: 3, maxMode: 'hanya_paket' });
  assert.equal(result!.mismatch, 'minimal 2 hari');
});

test('nearestSchemeOption: label diubah saja (hari_malam -> hari) dari Paket 3 tanpa_batas -> AMBIGU (sama dekat dengan Per hari lewat field minimal) -> null', () => {
  // current = Paket 3 tanpa_batas dengan label diganti jadi 'hari' saja.
  // Kelihatannya "cuma 1 field beda" dari sudut pandang paket (label),
  // TAPI dari sudut pandang Per hari juga cuma 1 field beda (minimal
  // masih 3, bukan null) -- field label justru COCOK dengan Per hari.
  // Dua kandidat sama-sama diff=1 -> ambigu, SESUAI aturan koordinator
  // poin 4 ("dua kandidat sama dekat -> jangan tampilkan tombol").
  const current: RentalSchemeSettings = {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari',
    min_rental_days: 3,
    max_rental_days: null,
  };
  assert.equal(nearestSchemeOption(current), null);
});

test('nearestSchemeOption: cara hitung durasi diubah saja (per_hari_kalender -> per_malam) dari Paket 3 tanpa_batas -> saran Paket 3 hari, sebab cara hitung', () => {
  const current: RentalSchemeSettings = {
    rental_day_mode: 'per_malam',
    duration_label_style: 'hari_malam',
    min_rental_days: 3,
    max_rental_days: null,
  };
  const result = nearestSchemeOption(current);
  assert.ok(result);
  assert.deepEqual(result!.option, { kind: 'paket', days: 3, maxMode: 'tanpa_batas' });
  assert.equal(result!.mismatch, 'cara hitung per malam');
});

test('nearestSchemeOption: dua field beda sekaligus -> null (pesan kustom generik, bukan saran)', () => {
  const current: RentalSchemeSettings = {
    rental_day_mode: 'per_malam',
    duration_label_style: 'hari',
    min_rental_days: 7,
    max_rental_days: 2,
  };
  assert.equal(nearestSchemeOption(current), null);
});

test('round-trip: settingsForSchemeOption(opt) lalu deriveSchemeOption kembali ke opsi yang sama', () => {
  const options = [
    { kind: 'per_hari' as const },
    { kind: 'per_malam' as const },
    { kind: 'paket' as const, days: 2, maxMode: 'tanpa_batas' as const },
    { kind: 'paket' as const, days: 5, maxMode: 'hanya_paket' as const },
  ];
  for (const opt of options) {
    const settings = settingsForSchemeOption(opt);
    assert.equal(deriveSchemeOption(settings).kind, opt.kind);
  }
});
