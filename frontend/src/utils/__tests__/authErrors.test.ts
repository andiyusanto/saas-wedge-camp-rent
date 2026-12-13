import test from 'node:test';
import assert from 'node:assert/strict';
import {
  translateAuthError,
  isEmailNotConfirmedError,
  isInvalidCredentialsError,
  isProjectWideRateLimitError,
} from '../authErrors';

test('translateAuthError: null/undefined -> pesan generik', () => {
  assert.equal(translateAuthError(null), 'Terjadi kendala. Coba lagi sebentar lagi.');
  assert.equal(translateAuthError(undefined), 'Terjadi kendala. Coba lagi sebentar lagi.');
});

test('translateAuthError: cocok lewat code dulu, abaikan message mentah', () => {
  assert.equal(
    translateAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed' }),
    'Email belum diaktifkan. Cek inbox atau folder Spam.',
  );
  assert.equal(
    translateAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' }),
    'Email atau password salah.',
  );
  assert.equal(
    translateAuthError({ code: 'same_password', message: 'New password should be different from the old password.' }),
    'Password baru harus beda dari yang lama.',
  );
  assert.equal(
    translateAuthError({ code: 'otp_expired', message: 'Email link is invalid or has expired' }),
    'Link reset sudah kedaluwarsa. Minta link baru dari halaman Masuk.',
  );
  assert.equal(
    translateAuthError({ code: 'validation_failed', message: 'anything' }),
    'Isian belum valid, periksa kembali email dan password.',
  );
  assert.equal(
    translateAuthError({ code: 'user_already_exists', message: 'User already registered' }),
    'Email ini sudah terdaftar. Coba masuk, atau pakai Lupa Password kalau lupa kata sandinya.',
  );
});

test('translateAuthError: weak_password mengutip panjang minimal dari message kalau ada', () => {
  assert.equal(
    translateAuthError({ code: 'weak_password', message: 'Password should be at least 8 characters.' }),
    'Password terlalu pendek, minimal 8 karakter.',
  );
  assert.equal(
    translateAuthError({ code: 'weak_password', message: 'Password is too weak' }),
    'Password terlalu pendek, minimal 6 karakter.',
  );
});

test('translateAuthError: over_email_send_rate_limit per-user DENGAN angka detik -> kutip angkanya', () => {
  // Pesan asli Supabase buat batas resend per-email (60 detik di pengaturan
  // Andi): "For security purposes, you can only request this after N seconds."
  assert.equal(
    translateAuthError({
      code: 'over_email_send_rate_limit',
      message: 'For security purposes, you can only request this after 57 seconds.',
    }),
    'Email baru saja dikirim ke alamat ini. Tunggu 57 detik lalu coba lagi. Cek juga inbox atau folder Spam, mungkin emailnya sudah masuk.',
  );
});

test('translateAuthError: over_email_send_rate_limit per-user TANPA angka -> pesan pendek tanpa angka', () => {
  assert.equal(
    translateAuthError({
      code: 'over_email_send_rate_limit',
      message: 'For security purposes, you can only request this after some time.',
    }),
    'Tunggu sebentar lalu coba lagi.',
  );
});

test('translateAuthError: over_email_send_rate_limit cap PROYEK (tanpa penanda per-user) -> tawarkan WA, tanpa angka 100/jam', () => {
  const err = { code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' };
  const result = translateAuthError(err);
  assert.equal(
    result,
    'Pengiriman email sedang ramai. Tunggu beberapa menit lalu coba lagi. Kalau mendesak, chat kami di WhatsApp.',
  );
  assert.ok(!result.includes('100'), 'tidak boleh membocorkan angka batas internal');
  assert.equal(isProjectWideRateLimitError(err), true);
});

test('translateAuthError: over_request_rate_limit (cap per-IP) -> pesan 5 menit, tidak dianggap cap proyek', () => {
  const err = { code: 'over_request_rate_limit', message: 'Request rate limit reached' };
  assert.equal(translateAuthError(err), 'Terlalu banyak percobaan dari perangkat ini. Tunggu 5 menit lalu coba lagi.');
  assert.equal(isProjectWideRateLimitError(err), false);
});

test('isProjectWideRateLimitError: per-user (ada angka atau tidak) BUKAN cap proyek', () => {
  assert.equal(
    isProjectWideRateLimitError({
      code: 'over_email_send_rate_limit',
      message: 'For security purposes, you can only request this after 30 seconds.',
    }),
    false,
  );
  assert.equal(isProjectWideRateLimitError(null), false);
  assert.equal(isProjectWideRateLimitError({ code: 'invalid_credentials', message: 'nope' }), false);
});

test('translateAuthError: fallback pencocokan teks kalau code tidak ada/tidak dikenal', () => {
  assert.equal(
    translateAuthError({ message: 'Invalid login credentials' }),
    'Email atau password salah.',
  );
  assert.equal(
    translateAuthError({ message: 'Email not confirmed' }),
    'Email belum diaktifkan. Cek inbox atau folder Spam.',
  );
  assert.equal(
    translateAuthError({ message: 'Password should be at least 6 characters.' }),
    'Password terlalu pendek, minimal 6 karakter.',
  );
  assert.equal(
    translateAuthError({ message: 'Email rate limit exceeded' }),
    'Pengiriman email sedang ramai. Tunggu beberapa menit lalu coba lagi. Kalau mendesak, chat kami di WhatsApp.',
  );
  assert.equal(
    translateAuthError({ message: 'For security purposes, you can only request this after 12 seconds.' }),
    'Email baru saja dikirim ke alamat ini. Tunggu 12 detik lalu coba lagi. Cek juga inbox atau folder Spam, mungkin emailnya sudah masuk.',
  );
  assert.equal(
    translateAuthError({ message: 'Request rate limit reached' }),
    'Terlalu banyak percobaan dari perangkat ini. Tunggu 5 menit lalu coba lagi.',
  );
  assert.equal(
    translateAuthError({ message: 'New password should be different from the old password.' }),
    'Password baru harus beda dari yang lama.',
  );
  assert.equal(
    translateAuthError({ message: 'User already registered' }),
    'Email ini sudah terdaftar. Coba masuk, atau pakai Lupa Password kalau lupa kata sandinya.',
  );
  assert.equal(
    translateAuthError({ message: 'Token has expired or is invalid' }),
    'Link reset sudah kedaluwarsa. Minta link baru dari halaman Masuk.',
  );
  assert.equal(
    translateAuthError({ message: 'Invalid session' }),
    'Link reset sudah kedaluwarsa. Minta link baru dari halaman Masuk.',
  );
  assert.equal(
    translateAuthError({ message: 'Something totally unrelated happened' }),
    'Terjadi kendala. Coba lagi sebentar lagi.',
  );
});

test('translateAuthError: pesan tidak dikenal -> generik, bukan teks mentah', () => {
  assert.equal(
    translateAuthError({ code: 'some_unknown_code', message: 'Some obscure internal failure XYZ' }),
    'Terjadi kendala. Coba lagi sebentar lagi.',
  );
});

test('isEmailNotConfirmedError / isInvalidCredentialsError: cocok via code atau teks, aman untuk null', () => {
  assert.equal(isEmailNotConfirmedError(null), false);
  assert.equal(isEmailNotConfirmedError({ code: 'email_not_confirmed' }), true);
  assert.equal(isEmailNotConfirmedError({ message: 'Email not confirmed' }), true);
  assert.equal(isEmailNotConfirmedError({ code: 'invalid_credentials' }), false);

  assert.equal(isInvalidCredentialsError(null), false);
  assert.equal(isInvalidCredentialsError({ code: 'invalid_credentials' }), true);
  assert.equal(isInvalidCredentialsError({ message: 'Invalid login credentials' }), true);
  assert.equal(isInvalidCredentialsError({ code: 'email_not_confirmed' }), false);
});
