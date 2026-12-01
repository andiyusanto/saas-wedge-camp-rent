import test from 'node:test';
import assert from 'node:assert/strict';
import { mapPublicPageCheckViolation, GENERIC_SAVE_ERROR } from '../publicPageErrors';

const CASES: Array<[string, RegExp]> = [
  ['public_pages_social_instagram_check', /Instagram/],
  ['public_pages_social_tiktok_check', /TikTok/],
  ['public_pages_social_facebook_check', /Facebook/],
  ['public_pages_social_threads_check', /Threads/],
  ['public_pages_social_youtube_check', /YouTube/],
  ['public_pages_social_other_url_check', /Lainnya/],
  ['public_pages_maps_url_check', /Google Maps/],
  ['public_pages_maps_embed_src_check', /Sematkan/],
];

for (const [constraintName, expectedPattern] of CASES) {
  test(`mapPublicPageCheckViolation: ${constraintName} -> pesan jelas, bukan teks Postgres mentah`, () => {
    const rawMessage = `new row for relation "public_pages" violates check constraint "${constraintName}"`;
    const result = mapPublicPageCheckViolation(rawMessage);
    assert.match(result, expectedPattern);
    assert.doesNotMatch(result, /violates check constraint/);
    assert.doesNotMatch(result, /new row for relation/);
  });
}

test('mapPublicPageCheckViolation: constraint tidak dikenal -> fallback umum, bukan teks Postgres', () => {
  const result = mapPublicPageCheckViolation('new row for relation "public_pages" violates check constraint "some_other_check"');
  assert.equal(result, GENERIC_SAVE_ERROR);
});

test('mapPublicPageCheckViolation: pesan tanpa nama constraint sama sekali -> fallback umum', () => {
  const result = mapPublicPageCheckViolation('some unrelated database error');
  assert.equal(result, GENERIC_SAVE_ERROR);
});
