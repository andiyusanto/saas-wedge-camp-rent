// Mode "Atur sendiri" (migration 084, brief Gelombang 2 Bagian C) --
// pola PERSIS mapPublicPageCheckViolation (publicPageErrors.ts,
// migration 082): menerjemahkan nama CHECK constraint `businesses` yang
// dikutip di pesan error Postgres jadi kalimat jelas, fallback umum
// untuk constraint yang tidak dikenali -- TIDAK PERNAH tampilkan teks
// Postgres mentah ke pengguna. validateIntegerSetting/
// validateCustomLateFeeTiers (businessSettingsValidation.ts) SEHARUSNYA
// sudah menolak nilai tidak valid lebih dulu di form -- ini jaring
// pengaman KEDUA (defense in depth), bukan jalur utama.
const CONSTRAINT_MESSAGES: Record<string, string> = {
  businesses_late_fee_custom_tiers_required_check:
    'Mode "Atur sendiri" butuh minimal 1 tingkat denda yang valid (jam 1-24 naik, persen 1-100 tidak turun) sebelum bisa disimpan.',
  businesses_late_fee_per_hour_required_check: 'Mode "Per jam" butuh nominal Rp/jam lebih dari 0 sebelum bisa disimpan.',
  businesses_late_fee_mode_check: 'Cara hitung denda telat tidak valid.',
  businesses_receipt_footer_note_check:
    'Catatan di bawah struk maksimal 300 karakter dan tidak boleh hanya berisi spasi.',
};

export const GENERIC_BUSINESS_SAVE_ERROR = 'Isian tidak valid, periksa kembali.';

export function mapBusinessCheckViolation(errorMessage: string): string {
  for (const [constraintName, friendlyMessage] of Object.entries(CONSTRAINT_MESSAGES)) {
    if (errorMessage.includes(constraintName)) return friendlyMessage;
  }
  return GENERIC_BUSINESS_SAVE_ERROR;
}
