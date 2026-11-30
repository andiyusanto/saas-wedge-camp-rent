import type { RentalDayMode, DurationLabelStyle } from './formatters';

// "Pilih Skema Sewa" (brief 24 Nov 2026) -- memetakan kombinasi setelan
// business SEKARANG ke salah satu dari 3 opsi sederhana di kartu "Skema
// Sewa Kamu", atau `null` ("Skema kustom") kalau kombinasinya tidak
// cocok PERSIS dengan definisi opsi manapun -- owner tetap bisa atur
// manual lewat Pengaturan Lanjutan, TIDAK dipaksa pilih salah satu.
//
// Tabel definisi EKSPLISIT (koreksi koordinator poin 5):
//
// | Opsi        | rental_day_mode    | duration_label_style | min_rental_days | max_rental_days        |
// |-------------|--------------------|-----------------------|-----------------|--------------------------
// | per_hari    | per_hari_kalender  | 'hari' atau null      | null            | null                    |
// | per_malam   | per_malam          | 'hari' atau null      | null            | null                    |
// | paket (N)   | per_hari_kalender  | 'hari_malam'          | N (>=2)         | null ATAU sama dengan N |
// | (lainnya)   | —                  | —                     | —               | —  -> kustom (null)     |

export type RentalSchemeSettings = {
  rental_day_mode: RentalDayMode;
  duration_label_style: DurationLabelStyle;
  min_rental_days: number | null;
  max_rental_days: number | null;
};

export type RentalSchemeOption =
  | { kind: 'per_hari' }
  | { kind: 'per_malam' }
  | { kind: 'paket'; days: number; maxMode: 'tanpa_batas' | 'hanya_paket' }
  | { kind: 'kustom' };

function isPlainHariLabel(style: DurationLabelStyle): boolean {
  return style === 'hari' || style === null;
}

export function deriveSchemeOption(s: RentalSchemeSettings): RentalSchemeOption {
  if (
    s.rental_day_mode === 'per_hari_kalender' &&
    isPlainHariLabel(s.duration_label_style) &&
    s.min_rental_days === null &&
    s.max_rental_days === null
  ) {
    return { kind: 'per_hari' };
  }

  if (
    s.rental_day_mode === 'per_malam' &&
    isPlainHariLabel(s.duration_label_style) &&
    s.min_rental_days === null &&
    s.max_rental_days === null
  ) {
    return { kind: 'per_malam' };
  }

  if (
    s.rental_day_mode === 'per_hari_kalender' &&
    s.duration_label_style === 'hari_malam' &&
    s.min_rental_days !== null &&
    s.min_rental_days >= 2 &&
    (s.max_rental_days === null || s.max_rental_days === s.min_rental_days)
  ) {
    return {
      kind: 'paket',
      days: s.min_rental_days,
      maxMode: s.max_rental_days === null ? 'tanpa_batas' : 'hanya_paket',
    };
  }

  return { kind: 'kustom' };
}

// Field yang ditulis saat opsi dipilih dan Disimpan -- dipakai untuk
// membangun ringkasan "Yang akan diatur: ..." DAN payload Simpan,
// SATU sumber kebenaran supaya ringkasan tidak pernah berbeda dari
// yang sungguhan ditulis ke DB.
export function settingsForSchemeOption(
  option: Exclude<RentalSchemeOption, { kind: 'kustom' }>,
): RentalSchemeSettings {
  if (option.kind === 'per_hari') {
    return { rental_day_mode: 'per_hari_kalender', duration_label_style: 'hari', min_rental_days: null, max_rental_days: null };
  }
  if (option.kind === 'per_malam') {
    return { rental_day_mode: 'per_malam', duration_label_style: 'hari', min_rental_days: null, max_rental_days: null };
  }
  return {
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: 'hari_malam',
    min_rental_days: option.days,
    max_rental_days: option.maxMode === 'hanya_paket' ? option.days : null,
  };
}

// Label singkat untuk satu RentalSchemeOption -- dipakai kartu "Skema
// Sewa Kamu" (RentalSchemeCard) DAN BusinessInfoSection (brief
// keterhubungan 24 Nov 2026, supaya kedua tempat menyebut nama skema
// yang sama persis, bukan dua string berbeda yang bisa melenceng).
export function labelForOption(option: RentalSchemeOption): string {
  if (option.kind === 'per_hari') return 'Per hari';
  if (option.kind === 'per_malam') return 'Per malam / 24 jam';
  if (option.kind === 'paket') return `Paket ${option.days} hari`;
  return 'Skema kustom';
}

// Brief "Keterhubungan kartu Skema Sewa ↔ Pengaturan lanjutan" (24 Nov
// 2026): saat setelan SEKARANG (business, raw) sudah tidak cocok lagi
// dengan suatu opsi TARGET yang sebelumnya cocok -- sebutkan field mana
// yang berbeda, dari nilai CURRENT (bukan target), supaya pesannya
// menjelaskan "apa yang kamu ubah", bukan "apa yang seharusnya".
// Sengaja bukan algoritma "cari opsi terdekat" baru -- cuma diff 4
// field yang sudah ada lewat RentalSchemeSettings, dipasangkan dengan
// deriveSchemeOption/settingsForSchemeOption yang SUDAH ADA.
function mismatchedFields(current: RentalSchemeSettings, target: RentalSchemeSettings): string[] {
  const parts: string[] = [];
  if (current.rental_day_mode !== target.rental_day_mode) {
    parts.push(`cara hitung ${current.rental_day_mode === 'per_malam' ? 'per malam' : 'per hari kalender'}`);
  }
  if (!isPlainHariLabel(current.duration_label_style) !== !isPlainHariLabel(target.duration_label_style)) {
    parts.push(`label ${current.duration_label_style === 'hari_malam' ? 'hari-malam' : 'hari'}`);
  }
  if (current.min_rental_days !== target.min_rental_days) {
    parts.push(`minimal ${current.min_rental_days ?? 'tanpa batas'} hari`);
  }
  if (current.max_rental_days !== target.max_rental_days) {
    parts.push(`maksimal ${current.max_rental_days ?? 'tanpa batas'} hari`);
  }
  return parts;
}

export function describeSchemeMismatch(current: RentalSchemeSettings, target: RentalSchemeSettings): string {
  return mismatchedFields(current, target).join(', ');
}

// Koreksi koordinator (brief keterhubungan, 25 Nov 2026): `describeSchemeMismatch`
// sendiri butuh TARGET -- tapi begitu kartu "Skema Sewa Kamu" dibuka
// FRESH (reload/perangkat baru), tidak ada lagi "radio yang masih
// terpilih sejak mount" untuk dipakai sebagai target (itu cuma ada
// selama sesi komponen yang sama). `nearestSchemeOption()` menghitung
// target itu LANGSUNG dari setelan TERSIMPAN -- murni memilih opsi
// dengan jumlah field berbeda PALING SEDIKIT dari 4 kandidat (per_hari,
// per_malam, paket N tanpa_batas, paket N hanya_paket, N dibatasi 2-5),
// dipasangkan dengan settingsForSchemeOption + mismatchedFields yang
// SUDAH ADA -- bukan algoritma pencarian baru, cuma loop kecil di atas
// fungsi murni yang sudah ada. Cuma mengembalikan saran kalau selisihnya
// TEPAT 1 field DAN tidak ada kandidat lain yang sama dekatnya (null
// kalau ambigu atau terlalu jauh -- dibiarkan pakai pesan kustom generik).
//
// N diambil dari max_rental_days DULU, baru min_rental_days kalau max
// null (SENGAJA dibalik dari draf pertama "min dulu") -- kasus nyata
// paling umum adalah owner mengedit Minimal lewat Pengaturan Lanjutan
// (field itu yang ada di sana) sementara Maksimal "hanya paket ini"
// tertinggal di nilai paket ASLI; memakai Maksimal sebagai N membuat
// candidate {N, hanya_paket} cocok PERSIS di 3 field (mode/label/max),
// cuma beda di minimal -- hasilnya pemenang tunggal yang jelas. Memakai
// Minimal sebagai N di skenario itu menghasilkan SERI (candidate N=min
// tanpa_batas vs hanya_paket sama-sama cuma beda 1 field dari Maksimal
// yang sekarang tidak cocok dengan keduanya). Untuk paket "tanpa
// batas"/"terima lebih lama" (max_rental_days null), prioritas ini
// otomatis jatuh ke min_rental_days lewat `??` -- tidak perlu cabang
// terpisah. Diverifikasi lewat
// kasus uji di rentalScheme.test.ts, bukan asumsi.
export function nearestSchemeOption(
  settings: RentalSchemeSettings,
): { option: Exclude<RentalSchemeOption, { kind: 'kustom' }>; mismatch: string } | null {
  const rawN = settings.max_rental_days ?? settings.min_rental_days ?? 2;
  const n = Math.min(5, Math.max(2, rawN));
  const candidates: Exclude<RentalSchemeOption, { kind: 'kustom' }>[] = [
    { kind: 'per_hari' },
    { kind: 'per_malam' },
    { kind: 'paket', days: n, maxMode: 'tanpa_batas' },
    { kind: 'paket', days: n, maxMode: 'hanya_paket' },
  ];

  let best: { option: Exclude<RentalSchemeOption, { kind: 'kustom' }>; diff: string[] } | null = null;
  let tie = false;
  for (const candidate of candidates) {
    const diff = mismatchedFields(settings, settingsForSchemeOption(candidate));
    if (best === null || diff.length < best.diff.length) {
      best = { option: candidate, diff };
      tie = false;
    } else if (diff.length === best.diff.length) {
      tie = true;
    }
  }

  if (!best || best.diff.length !== 1 || tie) return null;
  return { option: best.option, mismatch: best.diff.join(', ') };
}
