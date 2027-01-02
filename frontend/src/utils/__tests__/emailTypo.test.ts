import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestEmailDomain } from '../emailTypo';

test('suggestEmailDomain: domain sudah benar -- tidak menyarankan apa pun', () => {
  assert.equal(suggestEmailDomain('budi@gmail.com'), null);
  assert.equal(suggestEmailDomain('budi@yahoo.co.id'), null);
  assert.equal(suggestEmailDomain('budi@outlook.com'), null);
});

test('suggestEmailDomain: TLD salah ketik (gmail.cok) -- menyarankan gmail.com', () => {
  assert.equal(suggestEmailDomain('budi@gmail.cok'), 'budi@gmail.com');
});

test('suggestEmailDomain: huruf domain tertukar (gmial.com) -- menyarankan gmail.com', () => {
  assert.equal(suggestEmailDomain('budi@gmial.com'), 'budi@gmail.com');
});

test('suggestEmailDomain: TLD hilang (gmail.co) -- menyarankan gmail.com', () => {
  assert.equal(suggestEmailDomain('budi@gmail.co'), 'budi@gmail.com');
});

test('suggestEmailDomain: domain sama sekali beda (domain bisnis sendiri) -- tidak menyarankan apa pun', () => {
  assert.equal(suggestEmailDomain('budi@rentalkami.com'), null);
  assert.equal(suggestEmailDomain('budi@sewalog.com'), null);
});

test('suggestEmailDomain: email belum lengkap -- tidak menyarankan apa pun', () => {
  assert.equal(suggestEmailDomain(''), null);
  assert.equal(suggestEmailDomain('budi'), null);
  assert.equal(suggestEmailDomain('budi@'), null);
  assert.equal(suggestEmailDomain('@gmail.com'), null);
  assert.equal(suggestEmailDomain('budi@gmail'), null);
});

test('suggestEmailDomain: huruf besar/kecil domain tidak masalah', () => {
  assert.equal(suggestEmailDomain('budi@GMAIL.COM'), null);
  assert.equal(suggestEmailDomain('budi@GMAIL.COK'), 'budi@gmail.com');
});

test('suggestEmailDomain: bagian lokal (sebelum @) dipertahankan apa adanya', () => {
  assert.equal(suggestEmailDomain('Budi.Santoso+uji@gmail.cok'), 'Budi.Santoso+uji@gmail.com');
});

test('suggestEmailDomain: jarak edit terlalu jauh (>2) -- tidak menyarankan apa pun', () => {
  assert.equal(suggestEmailDomain('budi@gmailx123.com'), null);
});

test('suggestEmailDomain: yahoo.co.id salah ketik -- menyarankan yahoo.co.id', () => {
  assert.equal(suggestEmailDomain('budi@yahoo.co.di'), 'budi@yahoo.co.id');
});

test('suggestEmailDomain: spasi di sekitar email diabaikan (trim)', () => {
  assert.equal(suggestEmailDomain('  budi@gmail.cok  '), 'budi@gmail.com');
});
