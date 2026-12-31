import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCachedTrackingsBusinessData,
  setCachedTrackingsBusinessData,
  clearTrackingsBusinessCache,
  type CachedTrackingsBusinessData,
} from '../trackingsBusinessCache';

// Brief biaya Log Ingestion Supabase, 31 Des 2026 (poin 3) -- cache memori
// 5 menit untuk businesses+get_public_page_slug di GET /trackings, keyed
// per hash header Authorization (bukan business_id, lihat komentar di
// trackingsBusinessCache.ts untuk alasannya).

function withMockedNow<T>(fn: () => T, nowMs: number): T {
  const original = Date.now;
  Date.now = () => nowMs;
  try {
    return fn();
  } finally {
    Date.now = original;
  }
}

const sampleData: CachedTrackingsBusinessData = {
  business: {
    id: 'biz-1',
    late_tolerance_hours: 12,
    timezone: 'Asia/Jakarta',
    reschedule_deadline_days: 2,
    late_fee_mode: 'bertahap_12jam',
  },
  publicPageSlug: 'demo-coba-sewalog',
};

test('trackingsBusinessCache: null kalau belum pernah di-set', () => {
  clearTrackingsBusinessCache();
  assert.equal(getCachedTrackingsBusinessData('Bearer token-a'), null);
});

test('trackingsBusinessCache: dipakai ulang selagi dalam TTL (5 menit)', () => {
  clearTrackingsBusinessCache();
  withMockedNow(() => setCachedTrackingsBusinessData('Bearer token-b', sampleData), 1_000_000);
  const hit = withMockedNow(() => getCachedTrackingsBusinessData('Bearer token-b'), 1_000_000 + 3 * 60_000);
  assert.deepEqual(hit, sampleData);
});

test('trackingsBusinessCache: kedaluwarsa TEPAT di TTL 5 menit', () => {
  clearTrackingsBusinessCache();
  withMockedNow(() => setCachedTrackingsBusinessData('Bearer token-c', sampleData), 1_000_000);
  const stillValid = withMockedNow(() => getCachedTrackingsBusinessData('Bearer token-c'), 1_000_000 + 5 * 60_000 - 1);
  assert.deepEqual(stillValid, sampleData);
  const expired = withMockedNow(() => getCachedTrackingsBusinessData('Bearer token-c'), 1_000_000 + 5 * 60_000);
  assert.equal(expired, null);
});

test('trackingsBusinessCache: token berbeda = entri cache terpisah', () => {
  clearTrackingsBusinessCache();
  const dataB: CachedTrackingsBusinessData = { ...sampleData, business: { ...sampleData.business, id: 'biz-2' } };
  setCachedTrackingsBusinessData('Bearer token-x', sampleData);
  setCachedTrackingsBusinessData('Bearer token-y', dataB);
  assert.equal(getCachedTrackingsBusinessData('Bearer token-x')?.business.id, 'biz-1');
  assert.equal(getCachedTrackingsBusinessData('Bearer token-y')?.business.id, 'biz-2');
});

test('trackingsBusinessCache: clearTrackingsBusinessCache membuang SEMUA entri', () => {
  clearTrackingsBusinessCache();
  setCachedTrackingsBusinessData('Bearer token-d', sampleData);
  clearTrackingsBusinessCache();
  assert.equal(getCachedTrackingsBusinessData('Bearer token-d'), null);
});

test('trackingsBusinessCache: entri kedaluwarsa disapu bersih saat set berikutnya (tidak tumbuh tanpa batas)', () => {
  clearTrackingsBusinessCache();
  withMockedNow(() => setCachedTrackingsBusinessData('Bearer token-e', sampleData), 0);
  // 10 menit kemudian -- token-e jelas sudah kedaluwarsa (TTL 5 menit),
  // set token lain seharusnya ikut menyapu entri lama itu dari Map.
  withMockedNow(() => setCachedTrackingsBusinessData('Bearer token-f', sampleData), 10 * 60_000);
  const stillThere = withMockedNow(() => getCachedTrackingsBusinessData('Bearer token-e'), 10 * 60_000);
  assert.equal(stillThere, null);
});
