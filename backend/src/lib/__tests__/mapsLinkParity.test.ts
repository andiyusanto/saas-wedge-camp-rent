import test from 'node:test';
import assert from 'node:assert/strict';
import * as backendLib from '../mapsLink.js';
// eslint-disable-next-line import/extensions
import * as frontendLib from '../../../../frontend/src/utils/mapsLink.ts';

const URL_FIXTURES = [
  '',
  'https://maps.app.goo.gl/abc123',
  'https://goo.gl/maps/abc',
  'https://www.google.com/maps/place/x',
  'http://www.google.com/maps/place/x',
  'https://evil.com/maps.google.com/',
  'https://bing.com/maps',
  'javascript:alert(1)',
  'https://www.google.com/maps/place/a b',
];

const EMBED_FIXTURES = [
  '',
  '<iframe src="https://www.google.com/maps/embed?pb=!1m18" width="600"></iframe>',
  "<iframe src='https://www.google.com/maps/embed?pb=!1m18'></iframe>",
  '<iframe src="https://www.google.com/maps/embed?pb=!1m18&amp;z=15"></iframe>',
  '<div>bukan kode sematkan</div>',
  '<iframe src="https://evil.com/phish"></iframe>',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<iframe src="https://www.google.com/maps/place?q=x"></iframe>',
];

test('mapsLink parity: validateMapsUrl identik backend vs frontend', () => {
  for (const raw of URL_FIXTURES) {
    assert.deepEqual(backendLib.validateMapsUrl(raw), frontendLib.validateMapsUrl(raw), `mismatch untuk raw=${JSON.stringify(raw)}`);
  }
});

test('mapsLink parity: extractMapsEmbedSrc identik backend vs frontend', () => {
  for (const raw of EMBED_FIXTURES) {
    assert.deepEqual(backendLib.extractMapsEmbedSrc(raw), frontendLib.extractMapsEmbedSrc(raw), `mismatch untuk raw=${JSON.stringify(raw)}`);
  }
});
