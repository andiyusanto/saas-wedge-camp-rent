// Audit pesan Kelola Usaha (brief Gelombang 2 lanjutan, 1 Des 2026) --
// toleransi telat, Ubah Jadwal H-N, dan Paket Minimal/Maksimal Hari Sewa
// SEBELUMNYA silently clamp nilai di luar rentang (mis. Math.max(0, ...))
// tanpa memberi tahu pengguna sama sekali -- Simpan "berhasil" dengan
// nilai yang sudah diam-diam diubah. Fungsi murni di sini menolak nilai
// TERISI yang di luar rentang dengan pesan jelas menyebut field-nya;
// field KOSONG tetap diperlakukan sebagai default/tanpa batas (tidak
// berubah dari perilaku sebelumnya), caller yang menentukan nilai
// default itu sendiri (0 untuk toleransi, null untuk field nullable).
export type IntegerSettingResult = { value: number | null; error: string | null };

export function validateIntegerSetting(raw: string, fieldLabel: string, minAllowed: number): IntegerSettingResult {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null, error: null };

  if (!/^-?\d+$/.test(trimmed)) {
    return { value: null, error: `${fieldLabel} harus berupa angka bulat (tanpa desimal).` };
  }
  const num = Number(trimmed);
  if (num < minAllowed) {
    return { value: null, error: `${fieldLabel} tidak boleh kurang dari ${minAllowed}.` };
  }
  return { value: num, error: null };
}

// Mode "Atur sendiri" (migration 084, brief Gelombang 2 Bagian C) --
// jaring pengaman FORM (bahasa jelas per baris), pola sama
// validateIntegerSetting di atas. Aturan HARUS sama persis dengan
// is_valid_late_fee_custom_tiers() (migrations/084_late_fee_custom_tiers.sql)
// -- kalau salah satu diubah, yang lain wajib ikut, supaya pesan error
// form tidak pernah lebih longgar dari yang sungguhan ditegakkan DB
// (constraint 23514 tetap jadi penegak akhir, lihat publicPageErrors.ts
// untuk pola penerjemahan kode error serupa).
export type CustomTierRow = { afterHours: string; percent: string };
export type CustomTiersValidationResult = { value: { after_hours: number; percent: number }[] | null; error: string | null };

export function validateCustomLateFeeTiers(rows: CustomTierRow[]): CustomTiersValidationResult {
  // Baris yang KEDUA field-nya kosong diabaikan (baris "+ Tambah" yang
  // belum diisi sama sekali) -- bukan error, beda dari baris SETENGAH
  // diisi (salah satu kosong, salah satu terisi) di bawah.
  const nonEmptyRows = rows.filter((r) => r.afterHours.trim() !== '' || r.percent.trim() !== '');
  if (nonEmptyRows.length === 0) {
    return { value: null, error: 'Isi minimal 1 tingkat denda untuk mode "Atur sendiri".' };
  }
  if (nonEmptyRows.length > 4) {
    return { value: null, error: 'Maksimal 4 tingkat denda.' };
  }

  const parsed: { after_hours: number; percent: number }[] = [];
  for (let i = 0; i < nonEmptyRows.length; i++) {
    const row = nonEmptyRows[i];
    const afterHoursTrim = row.afterHours.trim();
    const percentTrim = row.percent.trim();
    if (afterHoursTrim === '' || percentTrim === '') {
      return { value: null, error: `Baris ke-${i + 1}: isi jam DAN persen (jangan setengah).` };
    }
    if (!/^\d+$/.test(afterHoursTrim)) {
      return { value: null, error: `Baris ke-${i + 1}: jam harus angka bulat (tanpa desimal).` };
    }
    if (!/^\d+$/.test(percentTrim)) {
      return { value: null, error: `Baris ke-${i + 1}: persen harus angka bulat (tanpa desimal).` };
    }
    const afterHours = Number(afterHoursTrim);
    const percent = Number(percentTrim);
    if (afterHours < 1 || afterHours > 24) {
      return { value: null, error: `Baris ke-${i + 1}: jam harus 1-24.` };
    }
    if (percent < 1 || percent > 100) {
      return { value: null, error: `Baris ke-${i + 1}: persen harus 1-100.` };
    }
    parsed.push({ after_hours: afterHours, percent });
  }

  // Strict naik (jam) + non-decreasing (persen), urutan baris APA
  // ADANYA (tidak diurutkan ulang diam-diam) -- pola sama DB validator.
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].after_hours <= parsed[i - 1].after_hours) {
      return { value: null, error: `Baris ke-${i + 1}: jam harus lebih besar dari baris sebelumnya (urutan naik).` };
    }
    if (parsed[i].percent < parsed[i - 1].percent) {
      return { value: null, error: `Baris ke-${i + 1}: persen tidak boleh lebih kecil dari baris sebelumnya.` };
    }
  }

  return { value: parsed, error: null };
}
