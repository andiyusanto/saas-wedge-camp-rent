// Paritas backend↔frontend (pola pricingParity.test.ts) — dua salinan
// normalizeSocialUsername/normalizeSocialOtherUrl (backend/src/lib/
// socialLinks.ts dan frontend/src/utils/socialLinks.ts) WAJIB
// menghasilkan jawaban identik untuk fixture yang sama, supaya pesan
// error yang dilihat vendor di form (frontend) konsisten dengan apa
// yang sungguhan akan ditolak/diterima.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as backendLib from '../socialLinks.js';
// eslint-disable-next-line import/extensions
import * as frontendLib from '../../../../frontend/src/utils/socialLinks.ts';

const USERNAME_FIXTURES: Array<[backendLib.SocialPlatform, string]> = [
  ['instagram', ''],
  ['instagram', 'jawa_timur.outdoor-01'],
  ['instagram', '@sewalog.id'],
  ['instagram', 'https://instagram.com/sewalog.id/'],
  ['tiktok', 'https://www.tiktok.com/@sewalog.id?lang=id'],
  ['facebook', 'https://www.facebook.com/profile.php?id=100012345678901'],
  ['facebook', 'https://facebook.com/sewalog.outdoor'],
  ['youtube', 'https://www.youtube.com/channel/UCabc123xyz'],
  ['youtube', 'https://youtube.com/@sewalog'],
  ['threads', 'threads.net/@sewalog.id'],
  ['instagram', 'user name!'],
  ['instagram', 'a'.repeat(51)],
  ['instagram', 'a'.repeat(50)],
  ['instagram', 'https://example.com/foo'],
];

const URL_FIXTURES = [
  '',
  'https://linktr.ee/sewalog',
  'http://linktr.ee/sewalog',
  'javascript:alert(1)',
  'https://example.com/a b',
  "https://example.com/a'b",
  'https://example.com/a"b',
  'https://example.com/<script>',
];

test('socialLinks parity: normalizeSocialUsername identik backend vs frontend', () => {
  for (const [platform, raw] of USERNAME_FIXTURES) {
    const a = backendLib.normalizeSocialUsername(platform, raw);
    const b = frontendLib.normalizeSocialUsername(platform, raw);
    assert.deepEqual(a, b, `mismatch untuk platform=${platform} raw=${JSON.stringify(raw)}`);
  }
});

test('socialLinks parity: normalizeSocialOtherUrl identik backend vs frontend', () => {
  for (const raw of URL_FIXTURES) {
    const a = backendLib.normalizeSocialOtherUrl(raw);
    const b = frontendLib.normalizeSocialOtherUrl(raw);
    assert.deepEqual(a, b, `mismatch untuk raw=${JSON.stringify(raw)}`);
  }
});
