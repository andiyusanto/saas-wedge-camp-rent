import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSocialUsername, normalizeSocialOtherUrl } from '../socialLinks';

test('normalizeSocialUsername: kosong -> null tanpa error', () => {
  assert.deepEqual(normalizeSocialUsername('instagram', ''), { value: null, error: null });
});

test('normalizeSocialUsername: @ dibuang, URL diekstrak', () => {
  assert.deepEqual(normalizeSocialUsername('tiktok', '@sewalog.id'), { value: 'sewalog.id', error: null });
  assert.deepEqual(normalizeSocialUsername('instagram', 'https://instagram.com/sewalog.id/'), {
    value: 'sewalog.id',
    error: null,
  });
});

test('normalizeSocialUsername: Facebook profile.php ditolak dengan saran Lainnya', () => {
  const result = normalizeSocialUsername('facebook', 'https://www.facebook.com/profile.php?id=100012345678901');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /Lainnya/);
});

test('normalizeSocialUsername: YouTube /channel/ ditolak dengan saran Lainnya', () => {
  const result = normalizeSocialUsername('youtube', 'https://www.youtube.com/channel/UCabc123xyz');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /Lainnya/);
});

test('normalizeSocialUsername: karakter ilegal ditolak', () => {
  assert.ok(normalizeSocialUsername('instagram', 'user name!').error);
});

test('normalizeSocialOtherUrl: http ditolak, https diterima', () => {
  assert.ok(normalizeSocialOtherUrl('http://linktr.ee/x').error);
  assert.deepEqual(normalizeSocialOtherUrl('https://linktr.ee/x'), { value: 'https://linktr.ee/x', error: null });
});

test('normalizeSocialOtherUrl: spasi/kutip/kurung sudut ditolak', () => {
  assert.ok(normalizeSocialOtherUrl('https://example.com/a b').error);
  assert.ok(normalizeSocialOtherUrl('https://example.com/<x>').error);
});
