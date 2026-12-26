import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { subscribeToIdleChange, IDLE_TIMEOUT_MS } from '../idle.ts';

// Tidak ada DOM nyata di runtime test -- stub `document` minimal yang
// menyimpan listener per event supaya bisa dipicu manual, pola sama
// visibility.test.ts tapi dengan addEventListener/removeEventListener
// sungguhan (fungsi, bukan cuma properti).
function withFakeDocument<T>(fn: (fire: (event: string) => void) => T): T {
  const listeners = new Map<string, Set<EventListener>>();
  const fakeDocument = {
    addEventListener(event: string, handler: EventListener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(handler);
    },
    removeEventListener(event: string, handler: EventListener) {
      listeners.get(event)?.delete(handler);
    },
  };
  const original = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = fakeDocument;
  const fire = (event: string) => {
    for (const handler of listeners.get(event) ?? []) {
      (handler as () => void)();
    }
  };
  try {
    return fn(fire);
  } finally {
    (globalThis as { document?: unknown }).document = original;
  }
}

test('subscribeToIdleChange: null kalau document tidak ada sama sekali', () => {
  const original = (globalThis as { document?: unknown }).document;
  delete (globalThis as { document?: unknown }).document;
  try {
    const calls: boolean[] = [];
    const unsubscribe = subscribeToIdleChange((idle) => calls.push(idle));
    assert.equal(typeof unsubscribe, 'function');
    unsubscribe();
    assert.deepEqual(calls, []);
  } finally {
    (globalThis as { document?: unknown }).document = original;
  }
});

test('subscribeToIdleChange: memanggil onIdleChange(true) setelah timeoutMs tanpa interaksi', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    withFakeDocument(() => {
      const calls: boolean[] = [];
      const unsubscribe = subscribeToIdleChange((idle) => calls.push(idle), 10_000);
      assert.deepEqual(calls, []);
      mock.timers.tick(9_999);
      assert.deepEqual(calls, []);
      mock.timers.tick(1);
      assert.deepEqual(calls, [true]);
      unsubscribe();
    });
  } finally {
    mock.timers.reset();
  }
});

test('subscribeToIdleChange: interaksi (pointerdown/keydown/touchstart/scroll) mereset timer sebelum idle', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    withFakeDocument((fire) => {
      const calls: boolean[] = [];
      const unsubscribe = subscribeToIdleChange((idle) => calls.push(idle), 10_000);
      mock.timers.tick(9_000);
      fire('keydown'); // reset timer -- belum sempat idle, tidak ada panggilan
      assert.deepEqual(calls, []);
      mock.timers.tick(9_000);
      assert.deepEqual(calls, []); // total 18s sejak awal, tapi cuma 9s sejak keydown
      mock.timers.tick(1_000);
      assert.deepEqual(calls, [true]);
      unsubscribe();
    });
  } finally {
    mock.timers.reset();
  }
});

test('subscribeToIdleChange: interaksi SETELAH idle memicu onIdleChange(false) sekali, lalu polling normal lagi (timer baru)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    withFakeDocument((fire) => {
      const calls: boolean[] = [];
      const unsubscribe = subscribeToIdleChange((idle) => calls.push(idle), 10_000);
      mock.timers.tick(10_000);
      assert.deepEqual(calls, [true]);

      fire('pointerdown');
      assert.deepEqual(calls, [true, false]);

      // interaksi lanjutan SAAT SUDAH AKTIF tidak memanggil ulang (cuma
      // transisi yang memicu callback, bukan tiap gerakan)
      fire('scroll');
      assert.deepEqual(calls, [true, false]);

      // timer baru berjalan normal lagi setelah interaksi
      mock.timers.tick(10_000);
      assert.deepEqual(calls, [true, false, true]);

      unsubscribe();
    });
  } finally {
    mock.timers.reset();
  }
});

test('subscribeToIdleChange: default timeoutMs adalah IDLE_TIMEOUT_MS (10 menit)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    withFakeDocument(() => {
      const calls: boolean[] = [];
      const unsubscribe = subscribeToIdleChange((idle) => calls.push(idle));
      mock.timers.tick(IDLE_TIMEOUT_MS - 1);
      assert.deepEqual(calls, []);
      mock.timers.tick(1);
      assert.deepEqual(calls, [true]);
      unsubscribe();
    });
  } finally {
    mock.timers.reset();
  }
});

test('subscribeToIdleChange: unsubscribe membuang timer + listener (tidak memicu callback lagi)', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    withFakeDocument((fire) => {
      const calls: boolean[] = [];
      const unsubscribe = subscribeToIdleChange((idle) => calls.push(idle), 5_000);
      unsubscribe();
      mock.timers.tick(10_000);
      fire('scroll');
      assert.deepEqual(calls, []);
    });
  } finally {
    mock.timers.reset();
  }
});
