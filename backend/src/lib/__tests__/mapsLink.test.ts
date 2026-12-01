import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMapsUrl, extractMapsEmbedSrc } from '../mapsLink.js';

test('validateMapsUrl: kosong -> null tanpa error', () => {
  assert.deepEqual(validateMapsUrl(''), { value: null, error: null });
});

test('validateMapsUrl: domain valid diterima', () => {
  for (const url of [
    'https://maps.app.goo.gl/abc123',
    'https://goo.gl/maps/abc',
    'https://google.com/maps/place/x',
    'https://www.google.com/maps/place/x',
    'https://maps.google.com/?q=x',
  ]) {
    assert.deepEqual(validateMapsUrl(url), { value: url, error: null }, url);
  }
});

test('validateMapsUrl: http (bukan https) ditolak', () => {
  assert.ok(validateMapsUrl('http://www.google.com/maps/place/x').error);
});

test('validateMapsUrl: domain palsu yang cuma MENGANDUNG substring host asli ditolak (bukan cek "includes")', () => {
  const result = validateMapsUrl('https://evil.com/maps.google.com/');
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('validateMapsUrl: domain lain ditolak', () => {
  assert.ok(validateMapsUrl('https://bing.com/maps').error);
});

test('validateMapsUrl: javascript scheme ditolak (gagal parse URL https)', () => {
  assert.ok(validateMapsUrl('javascript:alert(1)').error);
});

test('validateMapsUrl: spasi ditolak', () => {
  assert.ok(validateMapsUrl('https://www.google.com/maps/place/a b').error);
});

test('extractMapsEmbedSrc: kosong -> null tanpa error', () => {
  assert.deepEqual(extractMapsEmbedSrc(''), { value: null, error: null });
});

test('extractMapsEmbedSrc: iframe kutip ganda valid', () => {
  const html = '<iframe src="https://www.google.com/maps/embed?pb=!1m18" width="600" height="450"></iframe>';
  assert.deepEqual(extractMapsEmbedSrc(html), {
    value: 'https://www.google.com/maps/embed?pb=!1m18',
    error: null,
  });
});

test('extractMapsEmbedSrc: iframe kutip tunggal valid', () => {
  const html = "<iframe src='https://www.google.com/maps/embed?pb=!1m18' width='600'></iframe>";
  assert.deepEqual(extractMapsEmbedSrc(html), {
    value: 'https://www.google.com/maps/embed?pb=!1m18',
    error: null,
  });
});

test('extractMapsEmbedSrc: &amp; di-decode jadi & sebelum divalidasi', () => {
  const html = '<iframe src="https://www.google.com/maps/embed?pb=!1m18&amp;z=15"></iframe>';
  assert.deepEqual(extractMapsEmbedSrc(html), {
    value: 'https://www.google.com/maps/embed?pb=!1m18&z=15',
    error: null,
  });
});

test('extractMapsEmbedSrc: tanpa tag iframe sama sekali ditolak', () => {
  const result = extractMapsEmbedSrc('<div>bukan kode sematkan</div>');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /tidak dikenali/);
});

test('extractMapsEmbedSrc: src ke domain lain ditolak', () => {
  const result = extractMapsEmbedSrc('<iframe src="https://evil.com/phish"></iframe>');
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('extractMapsEmbedSrc: javascript: scheme ditolak', () => {
  const result = extractMapsEmbedSrc('<iframe src="javascript:alert(1)"></iframe>');
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('extractMapsEmbedSrc: path google.com tapi bukan /maps/embed ditolak', () => {
  const result = extractMapsEmbedSrc('<iframe src="https://www.google.com/maps/place?q=x"></iframe>');
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('extractMapsEmbedSrc: percobaan XSS lewat src dengan kutip ganda disisipkan ditolak', () => {
  const result = extractMapsEmbedSrc('<iframe src="https://www.google.com/maps/embed?pb=\\"><script>alert(1)</script>"></iframe>');
  // Regex berhenti di kutip penutup pertama -- src yang terambil tidak
  // mengandung karakter berbahaya lolos ke penyimpanan (bukan string
  // lengkap "..."><script>...").
  assert.ok(result.error || !result.value?.includes('<script>'));
});

test('extractMapsEmbedSrc: atribut lain sebelum src tidak mengganggu ekstraksi', () => {
  const html = '<iframe width="600" height="450" style="border:0" src="https://www.google.com/maps/embed?pb=!1m18" allowfullscreen></iframe>';
  assert.deepEqual(extractMapsEmbedSrc(html), {
    value: 'https://www.google.com/maps/embed?pb=!1m18',
    error: null,
  });
});
