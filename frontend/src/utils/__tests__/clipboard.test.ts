import test from 'node:test';
import assert from 'node:assert/strict';
import { copyToClipboard } from '../clipboard';

test('copyToClipboard: pakai navigator.clipboard.writeText kalau tersedia di secure context', async () => {
  let written: string | null = null;
  (globalThis as any).navigator = { clipboard: { writeText: async (t: string) => { written = t; } } };
  (globalThis as any).window = { isSecureContext: true };

  const ok = await copyToClipboard('39000');

  assert.equal(ok, true);
  assert.equal(written, '39000');

  delete (globalThis as any).navigator;
  delete (globalThis as any).window;
});

test('copyToClipboard: jatuh ke fallback execCommand kalau navigator.clipboard gagal/tidak ada', async () => {
  (globalThis as any).navigator = {};
  (globalThis as any).window = { isSecureContext: false };

  let appended: any = null;
  let removed: any = null;
  let execCommandCalled = false;
  const fakeTextarea = {
    value: '',
    style: {},
    focus() {},
    select() {},
  };
  (globalThis as any).document = {
    createElement: () => fakeTextarea,
    body: {
      appendChild: (el: any) => { appended = el; },
      removeChild: (el: any) => { removed = el; },
    },
    execCommand: () => {
      execCommandCalled = true;
      return true;
    },
  };

  const ok = await copyToClipboard('7205482555');

  assert.equal(ok, true);
  assert.equal(execCommandCalled, true);
  assert.equal(fakeTextarea.value, '7205482555');
  assert.equal(appended, fakeTextarea);
  assert.equal(removed, fakeTextarea);

  delete (globalThis as any).navigator;
  delete (globalThis as any).window;
  delete (globalThis as any).document;
});

test('copyToClipboard: mengembalikan false kalau tidak ada clipboard API maupun document', async () => {
  (globalThis as any).navigator = {};
  (globalThis as any).window = { isSecureContext: false };
  delete (globalThis as any).document;

  const ok = await copyToClipboard('abc');

  assert.equal(ok, false);

  delete (globalThis as any).navigator;
  delete (globalThis as any).window;
});
