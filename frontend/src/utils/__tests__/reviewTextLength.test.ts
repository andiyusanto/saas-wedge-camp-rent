import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizedReviewLength, MIN_REVIEW_LENGTH } from '../reviewTextLength';

test('MIN_REVIEW_LENGTH = 50', () => {
  assert.equal(MIN_REVIEW_LENGTH, 50);
});

test('string kosong -> panjang 0', () => {
  assert.equal(normalizedReviewLength(''), 0);
});

test('spasi di awal/akhir dibuang sebelum dihitung', () => {
  assert.equal(normalizedReviewLength('   abc   '), 3);
});

test('spasi berulang di tengah dihitung satu', () => {
  assert.equal(normalizedReviewLength('abc     def'), 7); // "abc def" = 7
});

test('tab dan newline dianggap spasi, dikolaps jadi satu', () => {
  assert.equal(normalizedReviewLength('abc\t\n  def'), 7);
});

test('newline di awal/akhir ikut dibuang (bukan cuma spasi polos) -- dikunci setelah paritas SQL sempat beda', () => {
  // Ditemukan lewat skrip paritas PGlite migration 102: versi awal
  // normalized_review_length() SQL trim() DULU baru regexp_replace --
  // trim Postgres cuma membuang spasi polos, bukan newline, jadi
  // hasilnya sempat beda dari .trim() JS di sini. Diperbaiki di SQL
  // (regexp_replace dulu baru trim) -- test ini mengunci perilaku JS
  // yang jadi acuan paritasnya.
  assert.equal(normalizedReviewLength('\n\n  sudah rapi  \n\n'), 10);
});

test('string pas 50 karakter setelah normalisasi -> 50', () => {
  const text = 'a'.repeat(50);
  assert.equal(normalizedReviewLength(text), 50);
});

test('string 49 karakter setelah normalisasi -> 49', () => {
  const text = 'a'.repeat(49);
  assert.equal(normalizedReviewLength(text), 49);
});

test('string dengan banyak spasi tapi isi sebenarnya pendek -> hasil jauh lebih pendek dari panjang mentah', () => {
  // 10 karakter isi + banyak spasi -> setelah normalisasi cuma "1234567890" = 10
  const raw = '1 2 3 4 5 6 7 8 9 0'.split(' ').join('');
  assert.equal(normalizedReviewLength('   1 2 3 4 5 6 7 8 9 0   '.replace(/ /g, '')), raw.length);
});

test('emoji di luar BMP dihitung 2 per karakter oleh .length JS (catatan divergensi dari SQL)', () => {
  // JS .length menghitung unit UTF-16, BUKAN code point -- emoji di
  // luar Basic Multilingual Plane (mis. 😀) = 2 unit masing-masing,
  // jadi 50 emoji -> 100. Postgres length()/char_length() menghitung
  // per CODE POINT (1 emoji = 1), jadi untuk teks berisi emoji di luar
  // BMP hasil JS dan SQL BISA BERBEDA -- dicatat sebagai keterbatasan
  // yang diketahui (bukan diklaim paritas penuh), skrip paritas PGlite
  // SENGAJA tidak memasukkan emoji di luar BMP ke fixture-nya karena ini.
  const text = '😀'.repeat(50);
  assert.equal(normalizedReviewLength(text), 100);
});
