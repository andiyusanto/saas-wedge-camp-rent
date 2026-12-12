import test from 'node:test';
import assert from 'node:assert/strict';
import { translateAuthError, isEmailNotConfirmedError, isInvalidCredentialsError } from '../authErrors';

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

test('translateAuthError: rate limit dua code berbeda sama-sama diterjemahkan', () => {
  assert.equal(
    translateAuthError({ code: 'over_email_send_rate_limit', message: 'rate limit exceeded' }),
    'Terlalu sering mencoba. Tunggu sebentar lalu coba lagi.',
  );
  assert.equal(
    translateAuthError({ code: 'over_request_rate_limit', message: 'rate limit exceeded' }),
    'Terlalu sering mencoba. Tunggu sebentar lalu coba lagi.',
  );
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
    'Terlalu sering mencoba. Tunggu sebentar lalu coba lagi.',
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
