// Terjemahan pesan error auth Supabase ke kalimat Indonesia sederhana
// (brief 12 Des 2026, lanjutan perbaikan pesan daftar) -- pesan mentah
// Supabase (bahasa Inggris, bisa menyebut implementasi internal) TIDAK
// PERNAH ditampilkan langsung ke pengguna. Cocokkan `code` dulu
// (supabase-js v2 mengisi error.code untuk AuthApiError), fallback ke
// pencocokan teks `message` untuk versi lama/kasus tanpa code, fallback
// terakhir pesan generik -- tidak pernah teks mentah lolos ke pengguna.

export interface AuthErrorLike {
  code?: string | null;
  message?: string | null;
}

const GENERIC = 'Terjadi kendala. Coba lagi sebentar lagi.';

function matchesText(message: string, needle: string): boolean {
  return message.toLowerCase().includes(needle.toLowerCase());
}

/**
 * Mengambil angka minimal panjang password dari pesan mentah Supabase
 * (mis. "Password should be at least 6 characters") kalau ada -- supaya
 * teks Indonesia tetap akurat kalau konfigurasi minimal password berubah,
 * tanpa menghardcode angka yang bisa basi.
 */
function extractMinLength(message: string): number | null {
  const match = message.match(/at least (\d+) character/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

export function translateAuthError(err: AuthErrorLike | null | undefined): string {
  if (!err) return GENERIC;
  const code = (err.code ?? '').toLowerCase();
  const message = err.message ?? '';

  switch (code) {
    case 'email_not_confirmed':
      return 'Email belum diaktifkan. Cek inbox atau folder Spam.';
    case 'invalid_credentials':
      return 'Email atau password salah.';
    case 'weak_password': {
      const minLength = extractMinLength(message);
      return minLength
        ? `Password terlalu pendek, minimal ${minLength} karakter.`
        : 'Password terlalu pendek, minimal 6 karakter.';
    }
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Terlalu sering mencoba. Tunggu sebentar lalu coba lagi.';
    case 'same_password':
      return 'Password baru harus beda dari yang lama.';
    case 'user_already_exists':
      return 'Email ini sudah terdaftar. Coba masuk, atau pakai Lupa Password kalau lupa kata sandinya.';
    case 'otp_expired':
      return 'Link reset sudah kedaluwarsa. Minta link baru dari halaman Masuk.';
    case 'validation_failed':
      return 'Isian belum valid, periksa kembali email dan password.';
    default:
      break;
  }

  // Fallback teks mentah -- buat error lama/tanpa code, atau code yang
  // belum dikenal tapi pesannya masih mengandung penanda yang jelas.
  if (matchesText(message, 'email not confirmed')) {
    return 'Email belum diaktifkan. Cek inbox atau folder Spam.';
  }
  if (matchesText(message, 'invalid login credentials')) {
    return 'Email atau password salah.';
  }
  if (matchesText(message, 'password should be at least') || matchesText(message, 'weak password')) {
    const minLength = extractMinLength(message);
    return minLength
      ? `Password terlalu pendek, minimal ${minLength} karakter.`
      : 'Password terlalu pendek, minimal 6 karakter.';
  }
  if (matchesText(message, 'rate limit')) {
    return 'Terlalu sering mencoba. Tunggu sebentar lalu coba lagi.';
  }
  if (matchesText(message, 'new password should be different') || matchesText(message, 'should be different from the old password')) {
    return 'Password baru harus beda dari yang lama.';
  }
  if (matchesText(message, 'already registered') || matchesText(message, 'already exists')) {
    return 'Email ini sudah terdaftar. Coba masuk, atau pakai Lupa Password kalau lupa kata sandinya.';
  }
  if (matchesText(message, 'expired') || (matchesText(message, 'invalid') && matchesText(message, 'session'))) {
    return 'Link reset sudah kedaluwarsa. Minta link baru dari halaman Masuk.';
  }

  return GENERIC;
}

/** Kode error yang menandai sign-in gagal karena email belum dikonfirmasi. */
export function isEmailNotConfirmedError(err: AuthErrorLike | null | undefined): boolean {
  if (!err) return false;
  const code = (err.code ?? '').toLowerCase();
  if (code === 'email_not_confirmed') return true;
  return matchesText(err.message ?? '', 'email not confirmed');
}

/** Kode error yang menandai kombinasi email/password salah saat sign-in. */
export function isInvalidCredentialsError(err: AuthErrorLike | null | undefined): boolean {
  if (!err) return false;
  const code = (err.code ?? '').toLowerCase();
  if (code === 'invalid_credentials') return true;
  return matchesText(err.message ?? '', 'invalid login credentials');
}
