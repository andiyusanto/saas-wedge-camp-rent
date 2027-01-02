import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCustomIndonesianMessage, toFriendlyErrorMessage } from '../friendlyError.js';

describe('looksLikeCustomIndonesianMessage', () => {
  it('mengenali pesan RPC kustom kita sendiri sebagai Indonesia', () => {
    assert.equal(
      looksLikeCustomIndonesianMessage('apply_booking_item_changes: akun ini hanya-baca, tidak bisa mengubah transaksi'),
      true,
    );
    assert.equal(looksLikeCustomIndonesianMessage('Belum ada usaha'), true);
    assert.equal(looksLikeCustomIndonesianMessage('Pilih file dulu.'), true);
    assert.equal(looksLikeCustomIndonesianMessage('Stok tidak cukup untuk alat ini.'), true);
  });

  it('menolak pesan teknis Postgres/JS walau dicampur kata umum', () => {
    assert.equal(
      looksLikeCustomIndonesianMessage('duplicate key value violates unique constraint "bookings_booking_number_key"'),
      false,
    );
    assert.equal(
      looksLikeCustomIndonesianMessage('new row violates row-level security policy for table "bookings"'),
      false,
    );
    assert.equal(
      looksLikeCustomIndonesianMessage('insert or update on table "booking_items" violates foreign key constraint'),
      false,
    );
    assert.equal(looksLikeCustomIndonesianMessage('permission denied for table bookings'), false);
    assert.equal(
      looksLikeCustomIndonesianMessage('JSON object requested, multiple (or no) rows returned'),
      false,
    );
    assert.equal(looksLikeCustomIndonesianMessage('Failed to fetch'), false);
  });

  it('kosong bukan pesan kustom', () => {
    assert.equal(looksLikeCustomIndonesianMessage(''), false);
    assert.equal(looksLikeCustomIndonesianMessage('   '), false);
  });

  it('pesan Inggris tanpa kata Indonesia sama sekali ditolak (bukan teknis, tapi juga bukan Indonesia)', () => {
    assert.equal(looksLikeCustomIndonesianMessage('Something went wrong'), false);
  });
});

describe('toFriendlyErrorMessage', () => {
  it('sesi habis/401 -> kalimat sesi, terlepas dari context', () => {
    assert.equal(toFriendlyErrorMessage({ message: 'HTTP 401', status: 401 }), 'Sesi berakhir, silakan masuk lagi.');
    assert.equal(
      toFriendlyErrorMessage({ message: 'JWT expired', code: 'PGRST301' }),
      'Sesi berakhir, silakan masuk lagi.',
    );
    assert.equal(
      toFriendlyErrorMessage(new Error('invalid JWT signature')),
      'Sesi berakhir, silakan masuk lagi.',
    );
    assert.equal(
      toFriendlyErrorMessage(new Error('Sesi berakhir, silakan masuk lagi.')),
      'Sesi berakhir, silakan masuk lagi.',
    );
  });

  it('jaringan/timeout/5xx -> reuse translateApiError (retryableError.ts), bukan kalimat baru', () => {
    assert.equal(
      toFriendlyErrorMessage({ message: 'Failed to fetch' }, 'load'),
      'Koneksi internet terputus atau lemah. Periksa sinyal atau WiFi, lalu coba lagi.',
    );
    assert.equal(
      toFriendlyErrorMessage({ message: 'Failed to fetch' }, 'save'),
      'Belum tersimpan karena koneksi internet terputus. Data yang kamu isi masih ada, periksa sinyal lalu tekan Simpan lagi.',
    );
    assert.equal(
      toFriendlyErrorMessage({ message: 'Service Unavailable', status: 503 }, 'load'),
      'Koneksi internet terputus atau lemah. Periksa sinyal atau WiFi, lalu coba lagi.',
    );
  });

  it('izin/RLS 42501 -> kalimat izin (juga mencakup akun hanya-baca, sama-sama kode 42501)', () => {
    assert.equal(
      toFriendlyErrorMessage({
        message: 'new row violates row-level security policy for table "bookings"',
        code: '42501',
      }),
      'Kamu tidak punya izin untuk ini, atau akun ini sedang hanya-baca (langganan belum diperpanjang).',
    );
  });

  it('pesan RPC kustom kita sendiri (Indonesia, sengaja) -> tampil apa adanya', () => {
    assert.equal(
      toFriendlyErrorMessage(new Error('apply_booking_item_changes: akun ini hanya-baca, tidak bisa mengubah transaksi')),
      'apply_booking_item_changes: akun ini hanya-baca, tidak bisa mengubah transaksi',
    );
    assert.equal(toFriendlyErrorMessage({ error: 'Belum ada usaha' }), 'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.');
    assert.equal(toFriendlyErrorMessage(new Error('Belum ada usaha')), 'Belum ada usaha');
  });

  it('pesan teknis mentah (bukan jaringan, bukan 42501) -> fallback generik', () => {
    assert.equal(
      toFriendlyErrorMessage({
        message: 'duplicate key value violates unique constraint "bookings_booking_number_key"',
        code: '23505',
      }),
      'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.',
    );
    assert.equal(
      toFriendlyErrorMessage({ message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }),
      'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.',
    );
    assert.equal(
      toFriendlyErrorMessage(new TypeError("Cannot read properties of undefined (reading 'id')")),
      'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.',
    );
  });

  it('kosong/null/undefined -> fallback generik, tidak pernah melempar', () => {
    assert.equal(toFriendlyErrorMessage(null), 'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.');
    assert.equal(toFriendlyErrorMessage(undefined), 'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.');
    assert.equal(toFriendlyErrorMessage(new Error('')), 'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.');
    assert.equal(toFriendlyErrorMessage(''), 'Terjadi kesalahan. Coba lagi, atau hubungi Sewalog kalau terus terjadi.');
  });

  it('string mentah juga diterima (bukan cuma Error/object)', () => {
    assert.equal(
      toFriendlyErrorMessage('apply_package_pricing_to_items: akun hanya-baca'),
      'apply_package_pricing_to_items: akun hanya-baca',
    );
  });
});
