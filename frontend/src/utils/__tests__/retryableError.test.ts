import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isRetryableError,
  shortErrorLabel,
  fetchWithRetry,
  isNetworkOrTimeoutError,
  translateNetworkError,
  isRetryableApiError,
  fetchApiWithRetry,
  translateApiError,
  RETRY_DELAYS_MS,
  MAX_RETRY_ATTEMPTS,
} from '../retryableError.ts';

function neverResolves(signal: AbortSignal): Promise<{ data: null; error: null }> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('The operation was aborted.')));
  });
}

test('isRetryableError: PGRST116 (multiple rows) TIDAK diretry -- error data, bukan jaringan', () => {
  assert.equal(isRetryableError({ code: 'PGRST116', message: 'multiple (or no) rows returned' }), false);
});

test('isRetryableError: PGRST301 (JWT expired) diretry', () => {
  assert.equal(isRetryableError({ code: 'PGRST301', message: 'JWT expired' }), true);
});

test('isRetryableError: 401 diretry (balapan refresh token, log Supabase 26 Des)', () => {
  assert.equal(isRetryableError({ code: '401', message: 'Unauthorized' }), true);
});

test('isRetryableError: 5xx diretry', () => {
  assert.equal(isRetryableError({ code: '503', message: 'Service Unavailable' }), true);
  assert.equal(isRetryableError({ code: '500', message: 'Internal Server Error' }), true);
});

test('isRetryableError: kode constraint/syntax Postgres TIDAK diretry', () => {
  assert.equal(isRetryableError({ code: '23505', message: 'duplicate key value' }), false);
  assert.equal(isRetryableError({ code: '42501', message: 'permission denied' }), false);
});

test('isRetryableError: tanpa code sama sekali (gagal fetch murni) diretry', () => {
  assert.equal(isRetryableError({ code: '', message: 'Failed to fetch' }), true);
  assert.equal(isRetryableError({ code: undefined, message: 'Load failed' }), true);
  assert.equal(isRetryableError({ message: 'NetworkError when attempting to fetch resource.' }), true);
  assert.equal(isRetryableError({ message: 'The operation was aborted.' }), true);
});

test('isRetryableError: tanpa code dan pesan tidak cocok pola apapun tetap diretry (lebih aman)', () => {
  assert.equal(isRetryableError({ code: '', message: 'sesuatu yang aneh dan tidak dikenal' }), true);
});

test('isRetryableError: null/undefined dianggap tidak ada error untuk diretry', () => {
  assert.equal(isRetryableError(null), false);
  assert.equal(isRetryableError(undefined), false);
});

test('shortErrorLabel: menampilkan kode kalau ada, tanpa pesan mentah', () => {
  assert.equal(shortErrorLabel({ code: 'PGRST116', message: 'multiple (or no) rows returned' }), 'Kode: PGRST116');
});

test('shortErrorLabel: "sesi" untuk JWT/unauthorized tanpa code', () => {
  assert.equal(shortErrorLabel({ message: 'JWT expired' }), 'sesi');
  assert.equal(shortErrorLabel({ message: 'Unauthorized' }), 'sesi');
});

test('shortErrorLabel: "jaringan" untuk pola jaringan tanpa code', () => {
  assert.equal(shortErrorLabel({ message: 'Failed to fetch' }), 'jaringan');
});

test('shortErrorLabel: fallback "tidak diketahui" kalau tidak cocok apapun', () => {
  assert.equal(shortErrorLabel({ message: 'xyz' }), 'tidak diketahui');
});

test('shortErrorLabel: string kosong untuk error null', () => {
  assert.equal(shortErrorLabel(null), '');
});

test('fetchWithRetry: sukses di percobaan pertama -- tidak pernah sleep, attempts=1', async () => {
  let sleepCalls = 0;
  const result = await fetchWithRetry(
    async () => ({ data: { ok: true }, error: null }),
    { sleep: async () => { sleepCalls++; } },
  );
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.error, null);
  assert.equal(result.attempts, 1);
  assert.equal(sleepCalls, 0);
});

test('fetchWithRetry: error LOGIKA (PGRST116) berhenti langsung, tidak pernah sleep', async () => {
  let runCalls = 0;
  let sleepCalls = 0;
  const result = await fetchWithRetry(
    async () => {
      runCalls++;
      return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } };
    },
    { sleep: async () => { sleepCalls++; } },
  );
  assert.equal(runCalls, 1);
  assert.equal(sleepCalls, 0);
  assert.equal(result.attempts, 1);
  assert.equal(result.error?.code, 'PGRST116');
});

test('fetchWithRetry: error SEMENTARA retry sampai sukses, memakai jeda yang diberikan', async () => {
  let runCalls = 0;
  const sleptMs: number[] = [];
  const result = await fetchWithRetry(
    async () => {
      runCalls++;
      if (runCalls < 3) return { data: null, error: { code: '401', message: 'Unauthorized' } };
      return { data: { ok: true }, error: null };
    },
    { sleep: async (ms) => { sleptMs.push(ms); } },
  );
  assert.equal(runCalls, 3);
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.attempts, 3);
  assert.deepEqual(sleptMs, [RETRY_DELAYS_MS[0], RETRY_DELAYS_MS[1]]);
});

test('fetchWithRetry: error SEMENTARA yang terus gagal berhenti setelah MAX_RETRY_ATTEMPTS jeda', async () => {
  let runCalls = 0;
  const sleptMs: number[] = [];
  const result = await fetchWithRetry(
    async () => {
      runCalls++;
      return { data: null, error: { code: '', message: 'Failed to fetch' } };
    },
    { sleep: async (ms) => { sleptMs.push(ms); } },
  );
  // 1 percobaan awal + MAX_RETRY_ATTEMPTS percobaan ulang = total percobaan.
  assert.equal(runCalls, MAX_RETRY_ATTEMPTS + 1);
  assert.equal(result.attempts, MAX_RETRY_ATTEMPTS + 1);
  assert.deepEqual(sleptMs, RETRY_DELAYS_MS);
  assert.ok(result.error);
});

test('fetchWithRetry: request yang menggantung (tidak pernah resolve) dibatalkan via timeout, dianggap error sementara', async () => {
  let runCalls = 0;
  const sleptMs: number[] = [];
  const result = await fetchWithRetry(
    async (signal) => {
      runCalls++;
      return neverResolves(signal);
    },
    { sleep: async (ms) => { sleptMs.push(ms); }, timeoutMs: 20 },
  );
  // Timeout -> AbortSignal -> reject -> diklasifikasikan sementara (pesan
  // "aborted") -> retry sampai MAX_RETRY_ATTEMPTS habis, sama seperti
  // error jaringan biasa.
  assert.equal(runCalls, MAX_RETRY_ATTEMPTS + 1);
  assert.deepEqual(sleptMs, RETRY_DELAYS_MS);
  assert.ok(result.error);
  assert.ok(/aborted/i.test(result.error?.message ?? ''));
});

test('fetchWithRetry: sukses sebelum timeout TIDAK dibatalkan', async () => {
  const result = await fetchWithRetry(
    async () => ({ data: { ok: true }, error: null }),
    { timeoutMs: 20 },
  );
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.attempts, 1);
});

test('fetchWithRetry: isCancelled true SEBELUM percobaan pertama -- berhenti tanpa pernah memanggil run()', async () => {
  let runCalls = 0;
  const result = await fetchWithRetry(
    async () => { runCalls++; return { data: null, error: null }; },
    { isCancelled: () => true },
  );
  assert.equal(runCalls, 0);
  assert.equal(result.cancelled, true);
  assert.equal(result.data, null);
  assert.equal(result.error, null);
});

test('fetchWithRetry: isCancelled true di tengah retry -- berhenti sebelum percobaan berikutnya, tidak sleep lagi', async () => {
  let runCalls = 0;
  let cancelAfter = false;
  const sleptMs: number[] = [];
  const result = await fetchWithRetry(
    async () => {
      runCalls++;
      cancelAfter = true; // "basi" tepat setelah percobaan pertama
      return { data: null, error: { code: '401', message: 'Unauthorized' } };
    },
    {
      isCancelled: () => cancelAfter,
      sleep: async (ms) => { sleptMs.push(ms); },
    },
  );
  assert.equal(runCalls, 1);
  assert.equal(sleptMs.length, 0);
  assert.equal(result.cancelled, true);
});

test('isNetworkOrTimeoutError: pesan Chrome "Failed to fetch" terdeteksi', () => {
  assert.equal(isNetworkOrTimeoutError({ message: 'Failed to fetch' }), true);
});

test('isNetworkOrTimeoutError: pesan Safari "Load failed" terdeteksi', () => {
  assert.equal(isNetworkOrTimeoutError({ message: 'Load failed' }), true);
});

test('isNetworkOrTimeoutError: pesan Firefox "NetworkError when attempting to fetch resource" terdeteksi', () => {
  assert.equal(isNetworkOrTimeoutError({ message: 'NetworkError when attempting to fetch resource.' }), true);
});

test('isNetworkOrTimeoutError: AbortError/timeout terdeteksi', () => {
  assert.equal(isNetworkOrTimeoutError({ message: 'AbortError: The operation was aborted.' }), true);
  assert.equal(isNetworkOrTimeoutError({ message: 'The user aborted a request.' }), true);
  assert.equal(isNetworkOrTimeoutError({ message: 'Request timed out' }), true);
});

test('isNetworkOrTimeoutError: error BER-code (sudah sampai ke server) TIDAK dianggap jaringan', () => {
  assert.equal(isNetworkOrTimeoutError({ code: '23505', message: 'duplicate key value' }), false);
  assert.equal(isNetworkOrTimeoutError({ code: 'PGRST116', message: 'multiple rows' }), false);
  // 401/5xx tetap retryable (isRetryableError) tapi BUKAN "jaringan" murni
  // -- request-nya sampai ke server, bukan putus di sisi klien.
  assert.equal(isNetworkOrTimeoutError({ code: '401', message: 'Unauthorized' }), false);
});

test('isNetworkOrTimeoutError: error validasi/non-jaringan TIDAK terdeteksi', () => {
  assert.equal(isNetworkOrTimeoutError({ message: 'Nama pelanggan wajib diisi' }), false);
  assert.equal(isNetworkOrTimeoutError(null), false);
});

test('translateNetworkError: context "load" -- kalimat memuat data', () => {
  const msg = translateNetworkError({ message: 'Failed to fetch' }, 'load');
  assert.equal(msg, 'Koneksi internet terputus atau lemah. Periksa sinyal atau WiFi, lalu coba lagi.');
});

test('translateNetworkError: context "save" -- kalimat SIMPAN, menegaskan data tidak hilang & TANPA menyuruh retry otomatis', () => {
  const msg = translateNetworkError({ message: 'Load failed' }, 'save');
  assert.equal(
    msg,
    'Belum tersimpan karena koneksi internet terputus. Data yang kamu isi masih ada, periksa sinyal lalu tekan Simpan lagi.',
  );
});

test('translateNetworkError: error non-jaringan mengembalikan null (pemanggil pakai pesan asli)', () => {
  assert.equal(translateNetworkError({ message: 'Nama pelanggan wajib diisi' }, 'save'), null);
  assert.equal(translateNetworkError({ code: '23505', message: 'duplicate key value' }, 'load'), null);
  assert.equal(translateNetworkError(null, 'load'), null);
});

// --- isRetryableApiError / fetchApiWithRetry (apiFetch, gaya throw) ---
// Brief lanjutan 28 Des 2026: Transaksi Aktif/Kalender muat lewat backend
// Express (apiFetch), bukan Supabase langsung -- status HTTP dibawa lewat
// `ApiError.status` (lib/api.ts), BUKAN `code` seperti PostgrestError.

test('isRetryableApiError: 5xx (502/503/504) diretry', () => {
  assert.equal(isRetryableApiError({ status: 502, message: 'Bad Gateway' }), true);
  assert.equal(isRetryableApiError({ status: 503, message: 'Service Unavailable' }), true);
  assert.equal(isRetryableApiError({ status: 504, message: 'Gateway Timeout' }), true);
  assert.equal(isRetryableApiError({ status: 500, message: 'Internal Server Error' }), true);
});

test('isRetryableApiError: 4xx TIDAK diretry (error logika/validasi/otorisasi)', () => {
  assert.equal(isRetryableApiError({ status: 400, message: 'Nama wajib diisi' }), false);
  assert.equal(isRetryableApiError({ status: 403, message: 'Bukan anggota business ini' }), false);
  assert.equal(isRetryableApiError({ status: 404, message: 'Tidak ditemukan' }), false);
  assert.equal(isRetryableApiError({ status: 409, message: 'Stok tidak cukup' }), false);
});

test('isRetryableApiError: tanpa status (network-level throw) -- retryable kalau pesan cocok pola jaringan', () => {
  assert.equal(isRetryableApiError({ message: 'Failed to fetch' }), true);
  assert.equal(isRetryableApiError({ message: 'Load failed' }), true);
  assert.equal(isRetryableApiError({ message: 'The operation was aborted.' }), true);
});

test('isRetryableApiError: pesan terminal sesi ("Sesi berakhir...") TIDAK diretry -- sesi sungguhan sudah mati', () => {
  assert.equal(isRetryableApiError({ message: 'Sesi berakhir, silakan masuk lagi.' }), false);
});

test('isRetryableApiError: null/undefined -- false', () => {
  assert.equal(isRetryableApiError(null), false);
  assert.equal(isRetryableApiError(undefined), false);
});

test('fetchApiWithRetry: sukses di percobaan pertama -- tanpa sleep', async () => {
  let sleepCalls = 0;
  const result = await fetchApiWithRetry(async () => 'ok', {
    sleep: async () => {
      sleepCalls++;
    },
  });
  assert.equal(result.data, 'ok');
  assert.equal(result.error, null);
  assert.equal(result.attempts, 1);
  assert.equal(sleepCalls, 0);
});

test('fetchApiWithRetry: status 4xx (error logika) berhenti SEGERA tanpa retry', async () => {
  let callCount = 0;
  let sleepCalls = 0;
  const err = Object.assign(new Error('Bukan anggota business ini'), { status: 403 });
  const result = await fetchApiWithRetry(
    async () => {
      callCount++;
      throw err;
    },
    { sleep: async () => { sleepCalls++; } },
  );
  assert.equal(callCount, 1);
  assert.equal(sleepCalls, 0);
  assert.equal(result.error?.message, 'Bukan anggota business ini');
  assert.equal(result.attempts, 1);
});

test('fetchApiWithRetry: status 5xx diretry sampai sukses, delay sesuai RETRY_DELAYS_MS', async () => {
  let callCount = 0;
  const delaysUsed: number[] = [];
  const result = await fetchApiWithRetry(
    async () => {
      callCount++;
      if (callCount < 3) {
        throw Object.assign(new Error('Bad Gateway'), { status: 502 });
      }
      return 'recovered';
    },
    {
      sleep: async (ms: number) => {
        delaysUsed.push(ms);
      },
    },
  );
  assert.equal(result.data, 'recovered');
  assert.equal(callCount, 3);
  assert.deepEqual(delaysUsed, [RETRY_DELAYS_MS[0], RETRY_DELAYS_MS[1]]);
});

test('fetchApiWithRetry: 5xx terus-menerus menghabiskan semua retry lalu menyerah', async () => {
  let callCount = 0;
  const result = await fetchApiWithRetry(
    async () => {
      callCount++;
      throw Object.assign(new Error('Service Unavailable'), { status: 503 });
    },
    { sleep: async () => {} },
  );
  assert.equal(callCount, MAX_RETRY_ATTEMPTS + 1);
  assert.equal(result.data, null);
  assert.equal(result.error?.message, 'Service Unavailable');
});

test('fetchApiWithRetry: network error mentah (tanpa status) diretry seperti 5xx', async () => {
  let callCount = 0;
  const result = await fetchApiWithRetry(
    async () => {
      callCount++;
      if (callCount < 2) throw new Error('Failed to fetch');
      return 'ok';
    },
    { sleep: async () => {} },
  );
  assert.equal(result.data, 'ok');
  assert.equal(callCount, 2);
});

test('fetchApiWithRetry: request menggantung -- timeout per percobaan lewat AbortSignal, lanjut ke percobaan berikutnya', async () => {
  let callCount = 0;
  const result = await fetchApiWithRetry(
    async (signal: AbortSignal) => {
      callCount++;
      if (callCount === 1) {
        return new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('The operation was aborted.')));
        });
      }
      return 'ok setelah timeout pertama';
    },
    { timeoutMs: 5, sleep: async () => {} },
  );
  assert.equal(result.data, 'ok setelah timeout pertama');
  assert.equal(callCount, 2);
});

test('fetchApiWithRetry: isCancelled true sebelum percobaan pertama -- tidak pernah memanggil run', async () => {
  let called = false;
  const result = await fetchApiWithRetry(
    async () => {
      called = true;
      return 'ok';
    },
    { isCancelled: () => true },
  );
  assert.equal(called, false);
  assert.equal(result.cancelled, true);
});

test('fetchApiWithRetry: isCancelled true di tengah retry -- berhenti sebelum percobaan berikutnya, tidak sleep lagi', async () => {
  let runCalls = 0;
  let cancelAfter = false;
  const sleptMs: number[] = [];
  const result = await fetchApiWithRetry(
    async () => {
      runCalls++;
      cancelAfter = true; // "basi" tepat setelah percobaan pertama
      throw Object.assign(new Error('Service Unavailable'), { status: 503 });
    },
    {
      isCancelled: () => cancelAfter,
      sleep: async (ms: number) => {
        sleptMs.push(ms);
      },
    },
  );
  assert.equal(runCalls, 1);
  assert.equal(sleptMs.length, 0);
  assert.equal(result.cancelled, true);
});

test('translateApiError: status 5xx -- kalimat jaringan Indonesia (backend/proxy balas error, bukan cuma putus di klien)', () => {
  assert.equal(
    translateApiError({ status: 503, message: 'Service Unavailable' }, 'load'),
    'Koneksi internet terputus atau lemah. Periksa sinyal atau WiFi, lalu coba lagi.',
  );
  assert.equal(
    translateApiError({ status: 502, message: 'Bad Gateway' }, 'save'),
    'Belum tersimpan karena koneksi internet terputus. Data yang kamu isi masih ada, periksa sinyal lalu tekan Simpan lagi.',
  );
});

test('translateApiError: network-level throw tanpa status -- kalimat yang sama', () => {
  assert.equal(
    translateApiError({ message: 'Failed to fetch' }, 'load'),
    'Koneksi internet terputus atau lemah. Periksa sinyal atau WiFi, lalu coba lagi.',
  );
});

test('translateApiError: status 4xx (error logika) -- null, pemanggil pakai pesan asli', () => {
  assert.equal(translateApiError({ status: 400, message: 'Nama wajib diisi' }, 'load'), null);
  assert.equal(translateApiError({ status: 403, message: 'Bukan anggota business ini' }, 'load'), null);
  assert.equal(translateApiError({ status: 404, message: 'Tidak ditemukan' }, 'load'), null);
});

test('translateApiError: pesan terminal sesi -- null (bukan gangguan koneksi, sesi sungguhan sudah mati)', () => {
  assert.equal(translateApiError({ message: 'Sesi berakhir, silakan masuk lagi.' }, 'load'), null);
});

test('translateApiError: null -- null', () => {
  assert.equal(translateApiError(null, 'load'), null);
});
