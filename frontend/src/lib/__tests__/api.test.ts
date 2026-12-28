import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Session } from '@supabase/supabase-js';

// Keputusan koordinator 25 Nov 2026: jalur signOut OTOMATIS di apiFetch
// (dipicu 401/token basi setelah refresh juga gagal) harus memakai
// `scope: 'local'` untuk SEMUA akun (bukan cuma akun demo seperti
// App.tsx performLogout()) -- token basi di SATU perangkat tidak
// semestinya ikut mengeluarkan HP/tab lain milik owner/karyawan yang
// sama (atau pengunjung demo lain, kalau akun yang kena kebetulan
// akun demo). Dua kasus wajib dibedakan: 401 dua kali (setelah refresh
// gagal juga) -> signOut DIPANGGIL dengan scope local; error non-auth
// (500/jaringan) -> signOut TIDAK PERNAH dipanggil sama sekali.
//
// `import.meta.env` (fitur Vite) tidak terisi di bawah `node --import
// tsx --test` -- VITE_SUPABASE_URL/KEY diisi lewat process.env SEBELUM
// import dinamis supaya supabaseClient.ts (fallback ditambahkan bareng
// perbaikan ini) membuat client sungguhan, lalu method auth-nya
// di-monkeypatch di sini -- bukan memanggil Supabase project asli.
process.env.VITE_SUPABASE_URL ??= 'https://test.invalid.supabase.co';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??= 'test-anon-key';
// supabase-js RealtimeClient butuh WebSocket global di Node < 22 --
// tidak pernah benar-benar dipakai (apiFetch tidak menyentuh Realtime),
// cuma supaya createClient() tidak melempar error construction.
if (typeof (globalThis as Record<string, unknown>).WebSocket === 'undefined') {
  const { default: WS } = await import('ws');
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = WS;
}

const { supabase } = await import('../supabaseClient');
const { apiFetch, ApiError } = await import('../api');

if (!supabase) throw new Error('supabase client gagal dibuat di test harness -- cek env fallback di atas');

const fakeSession = { access_token: 'stale-token', user: { email: 'x@example.com' } } as unknown as Session;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('apiFetch: 401 dua kali (refresh juga tetap 401) -> signOut dipanggil dengan scope local', async () => {
  const getSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'stale-token' } } }));
  const refreshSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'refreshed-but-still-bad' } } }));
  const signOutMock = mock.fn(async () => ({ error: null }));
  supabase.auth.getSession = getSessionMock as typeof supabase.auth.getSession;
  supabase.auth.refreshSession = refreshSessionMock as typeof supabase.auth.refreshSession;
  supabase.auth.signOut = signOutMock as typeof supabase.auth.signOut;

  const fetchMock = mock.fn(async () => jsonResponse(401, { error: 'jwt expired' }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as typeof fetch;

  try {
    await assert.rejects(() => apiFetch(fakeSession, '/api/whatever'), /Sesi berakhir/);
    assert.equal(fetchMock.mock.callCount(), 2, 'harus fetch, refresh, lalu fetch ULANG sekali (total 2 panggilan fetch)');
    assert.equal(refreshSessionMock.mock.callCount(), 1);
    assert.equal(signOutMock.mock.callCount(), 1, 'signOut wajib dipanggil setelah refresh juga gagal');
    assert.deepEqual(signOutMock.mock.calls[0].arguments, [{ scope: 'local' }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch: error 500 (bukan kegagalan auth) -> signOut TIDAK dipanggil', async () => {
  const getSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'ok-token' } } }));
  const refreshSessionMock = mock.fn(async () => ({ data: { session: null } }));
  const signOutMock = mock.fn(async () => ({ error: null }));
  supabase.auth.getSession = getSessionMock as typeof supabase.auth.getSession;
  supabase.auth.refreshSession = refreshSessionMock as typeof supabase.auth.refreshSession;
  supabase.auth.signOut = signOutMock as typeof supabase.auth.signOut;

  const fetchMock = mock.fn(async () => jsonResponse(500, { error: 'Internal Server Error' }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as typeof fetch;

  try {
    await assert.rejects(() => apiFetch(fakeSession, '/api/whatever'), /Internal Server Error/);
    assert.equal(fetchMock.mock.callCount(), 1, '500 bukan kegagalan auth -- tidak boleh retry/refresh');
    assert.equal(refreshSessionMock.mock.callCount(), 0);
    assert.equal(signOutMock.mock.callCount(), 0, 'signOut tidak boleh dipanggil untuk error non-auth');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch: kegagalan jaringan (fetch reject) -> signOut TIDAK dipanggil', async () => {
  const getSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'ok-token' } } }));
  const refreshSessionMock = mock.fn(async () => ({ data: { session: null } }));
  const signOutMock = mock.fn(async () => ({ error: null }));
  supabase.auth.getSession = getSessionMock as typeof supabase.auth.getSession;
  supabase.auth.refreshSession = refreshSessionMock as typeof supabase.auth.refreshSession;
  supabase.auth.signOut = signOutMock as typeof supabase.auth.signOut;

  const fetchMock = mock.fn(async () => {
    throw new Error('network down');
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as typeof fetch;

  try {
    await assert.rejects(() => apiFetch(fakeSession, '/api/whatever'), /network down/);
    assert.equal(refreshSessionMock.mock.callCount(), 0);
    assert.equal(signOutMock.mock.callCount(), 0, 'kegagalan jaringan murni tidak boleh memicu signOut');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch: 401 pertama tapi refresh berhasil dan retry sukses -> signOut TIDAK dipanggil', async () => {
  const getSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'stale-token' } } }));
  const refreshSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'fresh-token' } } }));
  const signOutMock = mock.fn(async () => ({ error: null }));
  supabase.auth.getSession = getSessionMock as typeof supabase.auth.getSession;
  supabase.auth.refreshSession = refreshSessionMock as typeof supabase.auth.refreshSession;
  supabase.auth.signOut = signOutMock as typeof supabase.auth.signOut;

  let call = 0;
  const fetchMock = mock.fn(async () => {
    call += 1;
    return call === 1 ? jsonResponse(401, { error: 'jwt expired' }) : jsonResponse(200, { ok: true });
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as typeof fetch;

  try {
    const result = await apiFetch<{ ok: boolean }>(fakeSession, '/api/whatever');
    assert.deepEqual(result, { ok: true });
    assert.equal(refreshSessionMock.mock.callCount(), 1);
    assert.equal(signOutMock.mock.callCount(), 0, 'retry sukses setelah refresh tidak boleh memicu signOut');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// Brief lanjutan 28 Des 2026 (retry GET lewat backend/Transaksi Aktif) --
// `ApiError.status` dipakai fetchApiWithRetry (utils/retryableError.ts)
// untuk membedakan 5xx (boleh diretry) dari 4xx (jangan) tanpa membongkar
// teks pesan -- pastikan statusnya benar-benar terbawa sampai ke caller.
test('apiFetch: error non-auth melempar ApiError dengan .status terisi sesuai respons HTTP', async () => {
  const getSessionMock = mock.fn(async () => ({ data: { session: { access_token: 'ok-token' } } }));
  supabase.auth.getSession = getSessionMock as typeof supabase.auth.getSession;

  const fetchMock = mock.fn(async () => jsonResponse(503, { error: 'Service Unavailable' }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as typeof fetch;

  try {
    await apiFetch(fakeSession, '/api/whatever');
    assert.fail('seharusnya melempar error');
  } catch (err) {
    assert.ok(err instanceof ApiError);
    assert.equal((err as InstanceType<typeof ApiError>).status, 503);
    assert.equal((err as Error).message, 'Service Unavailable');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
