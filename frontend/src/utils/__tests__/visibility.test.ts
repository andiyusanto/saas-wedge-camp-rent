import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDocumentVisible } from '../visibility.ts';

// Tidak ada DOM di runtime test (node:test polos, lihat package.json) --
// stub global `document` minimal, bukan `Document.prototype` (tidak ada).
function withVisibilityState<T>(value: string, fn: () => T): T {
  const originalDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = { visibilityState: value };
  try {
    return fn();
  } finally {
    (globalThis as { document?: unknown }).document = originalDocument;
  }
}

test('isDocumentVisible() -- true saat visibilityState visible', () => {
  withVisibilityState('visible', () => {
    assert.equal(isDocumentVisible(), true);
  });
});

test('isDocumentVisible() -- false saat visibilityState hidden', () => {
  withVisibilityState('hidden', () => {
    assert.equal(isDocumentVisible(), false);
  });
});

test('isDocumentVisible() -- false kalau document tidak ada sama sekali', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;
  delete (globalThis as { document?: unknown }).document;
  try {
    assert.equal(isDocumentVisible(), false);
  } finally {
    (globalThis as { document?: unknown }).document = originalDocument;
  }
});
