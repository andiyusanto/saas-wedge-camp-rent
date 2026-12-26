import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { requestMetricsMiddleware, startRequestMetricsLogger } from '../requestMetrics.ts';

// Brief biaya 26 Des 2026 (poin 6B) -- req/res Express asli tidak dipakai
// di sini (tidak ada server sungguhan di test lib ini), cukup stub
// minimal: req butuh method/route/baseUrl, res butuh bisa emit 'finish'.
function fakeReqRes(method: string, routePath: string | undefined, baseUrl: string) {
  const req = {
    method,
    baseUrl,
    route: routePath ? { path: routePath } : undefined,
  };
  const res = new EventEmitter();
  return { req, res };
}

test('requestMetricsMiddleware: memanggil next() tanpa menunda response', () => {
  const { req, res } = fakeReqRes('GET', '/bookings/:id/customer-photo', '/api');
  let nextCalled = false;
  requestMetricsMiddleware(req as never, res as never, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test('requestMetricsMiddleware + startRequestMetricsLogger: menghitung method+pattern, BUKAN id mentah', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const logSpy = mock.method(console, 'log', () => {});
  try {
    const { req, res } = fakeReqRes('GET', '/bookings/:id/customer-photo', '/api');
    requestMetricsMiddleware(req as never, res as never, () => {});
    res.emit('finish');

    const { req: req2, res: res2 } = fakeReqRes('GET', '/bookings/:id/customer-photo', '/api');
    requestMetricsMiddleware(req2 as never, res2 as never, () => {});
    res2.emit('finish');

    startRequestMetricsLogger();
    mock.timers.tick(15 * 60_000);

    assert.equal(logSpy.mock.calls.length, 1);
    const logged = JSON.parse(logSpy.mock.calls[0].arguments[0] as string);
    assert.equal(logged.type, 'request_metrics_15min');
    assert.equal(logged.counts['GET /api/bookings/:id/customer-photo'], 2);
    // Pastikan tidak ada key yang mengandung sesuatu yang terlihat seperti
    // uuid/id mentah (pola sederhana: tidak ada tanda hubung berulang
    // khas uuid di dalam key manapun).
    for (const key of Object.keys(logged.counts)) {
      assert.equal(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(key), false);
    }
  } finally {
    mock.timers.reset();
    logSpy.mock.restore();
  }
});

test('requestMetricsMiddleware: request tanpa route cocok dikelompokkan sebagai "unmatched" (bukan path mentah)', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const logSpy = mock.method(console, 'log', () => {});
  try {
    const { req, res } = fakeReqRes('GET', undefined, '');
    requestMetricsMiddleware(req as never, res as never, () => {});
    res.emit('finish');

    startRequestMetricsLogger();
    mock.timers.tick(15 * 60_000);

    const logged = JSON.parse(logSpy.mock.calls[0].arguments[0] as string);
    assert.equal(logged.counts['GET unmatched'], 1);
  } finally {
    mock.timers.reset();
    logSpy.mock.restore();
  }
});

test('requestMetricsMiddleware + startRequestMetricsLogger: counter di-reset setelah tiap ringkasan dicetak', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const logSpy = mock.method(console, 'log', () => {});
  try {
    const { req, res } = fakeReqRes('POST', '/bookings/:id/pickup', '/api');
    requestMetricsMiddleware(req as never, res as never, () => {});
    res.emit('finish');

    startRequestMetricsLogger();
    mock.timers.tick(15 * 60_000);
    const first = JSON.parse(logSpy.mock.calls[0].arguments[0] as string);
    assert.equal(first.counts['POST /api/bookings/:id/pickup'], 1);

    // Tiada request baru di 15 menit kedua -- ringkasan kedua harus kosong,
    // BUKAN mengulang hitungan lama.
    mock.timers.tick(15 * 60_000);
    const second = JSON.parse(logSpy.mock.calls[1].arguments[0] as string);
    assert.deepEqual(second.counts, {});
  } finally {
    mock.timers.reset();
    logSpy.mock.restore();
  }
});
