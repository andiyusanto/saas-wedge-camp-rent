import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMapsUrl, extractMapsEmbedSrc } from '../mapsLink';

test('validateMapsUrl: domain Google Maps diterima, lainnya ditolak', () => {
  assert.deepEqual(validateMapsUrl('https://maps.app.goo.gl/abc'), { value: 'https://maps.app.goo.gl/abc', error: null });
  assert.ok(validateMapsUrl('https://evil.com/maps.google.com/').error);
  assert.ok(validateMapsUrl('http://www.google.com/maps').error);
});

test('extractMapsEmbedSrc: iframe valid diterima, non-embed ditolak', () => {
  assert.deepEqual(extractMapsEmbedSrc('<iframe src="https://www.google.com/maps/embed?pb=!1m18"></iframe>'), {
    value: 'https://www.google.com/maps/embed?pb=!1m18',
    error: null,
  });
  assert.ok(extractMapsEmbedSrc('<iframe src="https://evil.com/x"></iframe>').error);
  assert.ok(extractMapsEmbedSrc('bukan html iframe').error);
});
