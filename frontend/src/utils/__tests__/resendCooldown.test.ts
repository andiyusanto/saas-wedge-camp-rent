import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remainingCooldownSeconds, RESEND_COOLDOWN_SECONDS } from '../resendCooldown';

test('RESEND_COOLDOWN_SECONDS = 60', () => {
  assert.equal(RESEND_COOLDOWN_SECONDS, 60);
});

test('kembali 0 kalau belum pernah kirim (lastSentAtMs null)', () => {
  assert.equal(remainingCooldownSeconds(null, RESEND_COOLDOWN_SECONDS, Date.now()), 0);
});

test('kembali penuh 60 tepat saat dikirim (elapsed 0 detik)', () => {
  const now = 1_000_000;
  assert.equal(remainingCooldownSeconds(now, 60, now), 60);
});

test('berkurang sesuai detik yang berlalu', () => {
  const sentAt = 1_000_000;
  const now = sentAt + 25_000; // 25 detik berlalu
  assert.equal(remainingCooldownSeconds(sentAt, 60, now), 35);
});

test('tidak pernah negatif -- berhenti di 0 setelah durasi lewat', () => {
  const sentAt = 1_000_000;
  const now = sentAt + 90_000; // 90 detik berlalu, durasi cuma 60
  assert.equal(remainingCooldownSeconds(sentAt, 60, now), 0);
});

test('tepat 0 di detik ke-60 (boundary)', () => {
  const sentAt = 1_000_000;
  const now = sentAt + 60_000;
  assert.equal(remainingCooldownSeconds(sentAt, 60, now), 0);
});

test('masih 1 detik sebelum batas (boundary -1)', () => {
  const sentAt = 1_000_000;
  const now = sentAt + 59_000;
  assert.equal(remainingCooldownSeconds(sentAt, 60, now), 1);
});

test('membulatkan ke bawah detik parsial (floor), bukan round', () => {
  const sentAt = 1_000_000;
  const now = sentAt + 1_999; // 1.999 detik -> dianggap baru 1 detik berlalu
  assert.equal(remainingCooldownSeconds(sentAt, 60, now), 59);
});

test('durasi berbeda (bukan 60) dihormati', () => {
  const sentAt = 1_000_000;
  assert.equal(remainingCooldownSeconds(sentAt, 30, sentAt + 10_000), 20);
});
