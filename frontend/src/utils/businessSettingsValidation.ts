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
