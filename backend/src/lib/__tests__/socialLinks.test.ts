import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSocialUsername, normalizeSocialOtherUrl, buildSocialLinks } from '../socialLinks.js';

test('normalizeSocialUsername: kosong -> null tanpa error', () => {
  assert.deepEqual(normalizeSocialUsername('instagram', ''), { value: null, error: null });
  assert.deepEqual(normalizeSocialUsername('instagram', '   '), { value: null, error: null });
  assert.deepEqual(normalizeSocialUsername('instagram', null), { value: null, error: null });
});

test('normalizeSocialUsername: username polos diterima apa adanya', () => {
  assert.deepEqual(normalizeSocialUsername('instagram', 'jawa_timur.outdoor-01'), {
    value: 'jawa_timur.outdoor-01',
    error: null,
  });
});

test('normalizeSocialUsername: @ di depan dibuang', () => {
  assert.deepEqual(normalizeSocialUsername('tiktok', '@sewalog.id'), { value: 'sewalog.id', error: null });
});

test('normalizeSocialUsername: URL lengkap diekstrak jadi username', () => {
  assert.deepEqual(normalizeSocialUsername('instagram', 'https://instagram.com/sewalog.id/'), {
    value: 'sewalog.id',
    error: null,
  });
  assert.deepEqual(normalizeSocialUsername('tiktok', 'https://www.tiktok.com/@sewalog.id?lang=id'), {
    value: 'sewalog.id',
    error: null,
  });
  assert.deepEqual(normalizeSocialUsername('threads', 'threads.net/@sewalog.id'), {
    value: 'sewalog.id',
    error: null,
  });
});

test('normalizeSocialUsername: Facebook profile.php ditolak dengan pesan jelas, bukan dibuang diam-diam', () => {
  const result = normalizeSocialUsername('facebook', 'https://www.facebook.com/profile.php?id=100012345678901');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /Lainnya/);
});

test('normalizeSocialUsername: YouTube /channel/ ditolak dengan pesan jelas', () => {
  const result = normalizeSocialUsername('youtube', 'https://www.youtube.com/channel/UCabc123xyz');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /Lainnya/);
});

test('normalizeSocialUsername: YouTube handle @ diterima', () => {
  assert.deepEqual(normalizeSocialUsername('youtube', 'https://youtube.com/@sewalog'), {
    value: 'sewalog',
    error: null,
  });
});

test('normalizeSocialUsername: karakter tidak diizinkan ditolak', () => {
  const result = normalizeSocialUsername('instagram', 'user name!');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /huruf, angka/);
});

test('normalizeSocialUsername: lebih dari 50 karakter ditolak', () => {
  const result = normalizeSocialUsername('instagram', 'a'.repeat(51));
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('normalizeSocialUsername: persis 50 karakter diterima', () => {
  const fifty = 'a'.repeat(50);
  assert.deepEqual(normalizeSocialUsername('instagram', fifty), { value: fifty, error: null });
});

test('normalizeSocialUsername: URL platform lain (bukan domain yang cocok) diperlakukan sebagai username polos, ditolak karena ada slash', () => {
  const result = normalizeSocialUsername('instagram', 'https://example.com/foo');
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('normalizeSocialOtherUrl: kosong -> null', () => {
  assert.deepEqual(normalizeSocialOtherUrl(''), { value: null, error: null });
});

test('normalizeSocialOtherUrl: https valid diterima', () => {
  assert.deepEqual(normalizeSocialOtherUrl('https://linktr.ee/sewalog'), {
    value: 'https://linktr.ee/sewalog',
    error: null,
  });
});

test('normalizeSocialOtherUrl: http (bukan https) ditolak', () => {
  const result = normalizeSocialOtherUrl('http://linktr.ee/sewalog');
  assert.equal(result.value, null);
  assert.match(result.error ?? '', /https:\/\//);
});

test('normalizeSocialOtherUrl: javascript: scheme ditolak', () => {
  const result = normalizeSocialOtherUrl('javascript:alert(1)');
  assert.equal(result.value, null);
  assert.ok(result.error);
});

test('normalizeSocialOtherUrl: spasi/kutip/kurung sudut ditolak', () => {
  assert.ok(normalizeSocialOtherUrl('https://example.com/a b').error);
  assert.ok(normalizeSocialOtherUrl("https://example.com/a'b").error);
  assert.ok(normalizeSocialOtherUrl('https://example.com/a"b').error);
  assert.ok(normalizeSocialOtherUrl('https://example.com/<script>').error);
});

test('buildSocialLinks: kosong semua -> array kosong', () => {
  assert.deepEqual(
    buildSocialLinks({
      social_instagram: null,
      social_tiktok: null,
      social_facebook: null,
      social_threads: null,
      social_youtube: null,
      social_other_url: null,
    }),
    [],
  );
});

test('buildSocialLinks: membangun URL final dari username tersimpan, urutan tetap', () => {
  const links = buildSocialLinks({
    social_instagram: 'sewalog.id',
    social_tiktok: 'sewalog',
    social_facebook: null,
    social_threads: null,
    social_youtube: null,
    social_other_url: 'https://linktr.ee/sewalog',
  });
  assert.deepEqual(links, [
    { platform: 'instagram', label: 'Instagram', url: 'https://instagram.com/sewalog.id' },
    { platform: 'tiktok', label: 'TikTok', url: 'https://tiktok.com/@sewalog' },
    { platform: 'other', label: 'Link lainnya', url: 'https://linktr.ee/sewalog' },
  ]);
});
