// Klasifikasi error Supabase/PostgREST: SEMENTARA (boleh dicoba ulang
// otomatis) vs LOGIKA (harus langsung tampil error, retry tidak akan
// pernah berhasil). Dipakai useBusiness.ts refresh() -- brief 28 Des 2026,
// "Gagal Memuat Usaha" sering muncul di HP vendor untuk error jaringan
// sesaat yang sebelumnya langsung dianggap gagal permanen tanpa retry.
//
// PostgrestError (supabase-js v2) berbentuk { message, details, hint, code }.
// Error LOGIKA (jangan retry, hasilnya akan selalu sama):
//   - PGRST116: .maybeSingle()/.single() menemukan LEBIH DARI SATU baris
//     (mis. akun anggota 2 business sekaligus) -- mengulang query tidak
//     akan mengubah jumlah baris di database.
//   - Kode Postgres lain (23xxx constraint, 42xxx syntax/permission) --
//     kesalahan data/skema, bukan gangguan jaringan.
// Error SEMENTARA (boleh retry, bisa saja berhasil di percobaan berikut):
//   - Gagal fetch/jaringan sama sekali -- supabase-js mengisi message dari
//     error asli ("Failed to fetch", "Load failed" di Safari, "NetworkError
//     when attempting to fetch resource" di Firefox) dengan `code` kosong,
//     karena request tidak pernah sampai ke PostgREST untuk dapat kode.
//   - Timeout/dibatalkan (AbortError, "timeout").
//   - PGRST301: JWT expired -- biasanya pulih sendiri setelah Supabase
//     client menyegarkan access token, percobaan berikut sudah pakai token
//     baru. DIKONFIRMASI nyata lewat log Supabase 26 Des 2026 (sampel 34
//     menit): refresh_token terjadi persis sedetik sebelum satu request
//     lain dapat 401 dengan token LAMA, request lain di detik yang sama
//     sudah sukses dengan token baru -- balapan token-refresh vs request
//     yang sedang jalan, bukan dugaan.
//   - 401 (Unauthorized) -- token kedaluwarsa/belum sempat disegarkan,
//     sinyal SAMA dengan PGRST301 di atas, kadang muncul sebagai kode HTTP
//     mentah bukan PGRST301.
//   - Kode HTTP 5xx dari PostgREST (gangguan server sementara, bukan
//     kesalahan query) -- PostgREST kadang mengisi `code` dengan angka
//     status HTTP mentah untuk error yang tidak terstruktur.

export interface RetryableErrorLike {
  code?: string | null;
  message?: string | null;
}

// Pola pesan jaringan/timeout MURNI -- muncul tanpa `code` karena request
// tidak pernah sampai/balik dari PostgREST sama sekali. Dipakai juga oleh
// isNetworkOrTimeoutError()/translateNetworkError() di bawah (brief
// lanjutan 28 Des 2026, pesan error browser mentah ke vendor) -- sengaja
// TIDAK termasuk pola JWT/unauthorized (itu soal sesi/token, bukan murni
// "koneksi terputus" dari sudut pandang vendor).
const NETWORK_MESSAGE_PATTERNS = [
  /failed to fetch/i,
  /load failed/i,
  /network\s*error/i,
  /network request failed/i,
  /timeout/i,
  /timed out/i,
  /aborted/i,
  /fetch failed/i,
  /connection/i,
];

const TRANSIENT_MESSAGE_PATTERNS = [
  ...NETWORK_MESSAGE_PATTERNS,
  /jwt expired/i,
  /invalid jwt/i,
  /unauthorized/i,
];

/** PGRST301 = JWT expired -- sementara, biasanya pulih setelah token refresh
 * (dikonfirmasi lewat log Supabase 26 Des 2026, lihat komentar di atas). */
const TRANSIENT_CODES = new Set(['PGRST301']);

/** PGRST116 = multiple (or no) rows -- murni soal data, retry tidak membantu. */
const LOGIC_CODES = new Set(['PGRST116']);

function isHttp5xxOr401Code(code: string): boolean {
  return /^5\d{2}$/.test(code) || code === '401';
}

/** Kode Postgres/PostgREST (PGRSTxxx, 23xxx, 42xxx, dsb) dianggap error LOGIKA
 * kecuali eksplisit terdaftar sebagai sementara di atas. */
function looksLikeStructuredErrorCode(code: string): boolean {
  return /^(PGRST\d+|[0-9A-Z]{5})$/.test(code);
}

export function isRetryableError(error: RetryableErrorLike | null | undefined): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim();
  const message = error.message ?? '';

  if (code) {
    if (TRANSIENT_CODES.has(code)) return true;
    if (isHttp5xxOr401Code(code)) return true;
    if (LOGIC_CODES.has(code)) return false;
    if (looksLikeStructuredErrorCode(code)) return false;
    // Kode tidak dikenal (bukan format terstruktur) -- anggap sementara,
    // lebih aman mencoba ulang daripada langsung menyerah untuk kasus
    // yang belum pernah terlihat.
    return true;
  }

  // Tanpa code sama sekali: biasanya request tidak pernah sampai ke
  // PostgREST (gagal fetch murni) -- coba cocokkan pola pesan jaringan,
  // tapi tetap anggap sementara walau pesannya tidak cocok pola manapun
  // (lebih aman retry daripada langsung gagal permanen tanpa sinyal jelas).
  for (const pattern of TRANSIENT_MESSAGE_PATTERNS) {
    if (pattern.test(message)) return true;
  }
  return true;
}

/** Kode/label pendek NON-TEKNIS untuk ditampilkan di layar error (tanpa data
 * pribadi, tanpa pesan Postgres mentah) -- brief poin 3: "Kode: PGRST301"
 * atau "jaringan". */
export function shortErrorLabel(error: RetryableErrorLike | null | undefined): string {
  if (!error) return '';
  const code = (error.code ?? '').trim();
  if (code) return `Kode: ${code}`;
  const message = error.message ?? '';
  if (/jwt expired|invalid jwt|unauthorized/i.test(message)) return 'sesi';
  for (const pattern of TRANSIENT_MESSAGE_PATTERNS) {
    if (pattern.test(message)) return 'jaringan';
  }
  return 'tidak diketahui';
}

export const RETRY_DELAYS_MS = [1000, 2000, 4000];
export const MAX_RETRY_ATTEMPTS = RETRY_DELAYS_MS.length;

// Log Supabase 24 jam (termasuk waktu kejadian vendor Yusuf, ~23.05-23.20
// WIB 27 Des 2026) menunjukkan SEMUA request /rest/v1/businesses berstatus
// 200 -- jadi kegagalan sungguhan kemungkinan besar request yang MENGGANTUNG
// di sisi HP (tidak pernah sampai/balik dari server), bukan error server
// yang tercatat. Tanpa batas waktu, request begini membuat satu "percobaan"
// menunggu tanpa batas alih-alih langsung dianggap gagal-sementara dan
// lanjut ke percobaan berikutnya -- maka tiap percobaan dibatasi
// AbortController, dianggap SEMENTARA (sama seperti network/5xx/401) kalau
// kena timeout.
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 12_000;

export interface FetchWithRetryOptions {
  delays?: number[];
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  /** Dicek sebelum tiap percobaan (termasuk yang pertama) -- kalau true,
   * berhenti tanpa mengembalikan data/error (lihat `cancelled: true` di
   * hasil). Dipakai useBusiness.ts supaya invocation refresh() yang sudah
   * "basi" (ada invocation baru setelahnya) tidak terus retry di latar
   * belakang sampai 7+ detik tanpa guna. */
  isCancelled?: () => boolean;
}

export interface FetchWithRetryResult<T> {
  data: T | null;
  error: RetryableErrorLike | null;
  attempts: number;
  cancelled?: boolean;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Menjalankan `run(signal)` sampai sukses, atau sampai error-nya TIDAK
 * retryable, atau sampai jeda retry habis (default 1s/2s/4s -- lihat
 * RETRY_DELAYS_MS). `run` WAJIB meneruskan `signal` ke query (mis.
 * `.abortSignal(signal)` di supabase-js) supaya timeout per percobaan
 * (default 12 detik, DEFAULT_ATTEMPT_TIMEOUT_MS) benar-benar membatalkan
 * request yang menggantung, bukan cuma berhenti menunggu di sisi klien
 * sementara request aslinya tetap jalan. `sleep` bisa disuntik custom di
 * unit test supaya tidak menunggu beneran.
 */
export async function fetchWithRetry<T>(
  run: (signal: AbortSignal) => Promise<{ data: T | null; error: RetryableErrorLike | null }>,
  options?: FetchWithRetryOptions,
): Promise<FetchWithRetryResult<T>> {
  const delays = options?.delays ?? RETRY_DELAYS_MS;
  const sleep = options?.sleep ?? defaultSleep;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  let attempt = 0;
  for (;;) {
    if (options?.isCancelled?.()) {
      return { data: null, error: null, attempts: attempt, cancelled: true };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let result: { data: T | null; error: RetryableErrorLike | null };
    try {
      result = await run(controller.signal);
    } catch (thrown) {
      // Kalau `run` THROW (bukan mengembalikan {error}) -- mis. abort
      // sungguhan menyebabkan reject, bukan resolve dengan error object --
      // perlakukan sebagai error SEMENTARA (pesan "aborted"/"timeout" cocok
      // pola TRANSIENT_MESSAGE_PATTERNS di atas lewat isRetryableError).
      result = { data: null, error: { code: '', message: thrown instanceof Error ? thrown.message : String(thrown) } };
    } finally {
      clearTimeout(timer);
    }

    if (!result.error || attempt >= delays.length || !isRetryableError(result.error)) {
      return { ...result, attempts: attempt + 1 };
    }
    if (options?.isCancelled?.()) {
      return { data: null, error: null, attempts: attempt + 1, cancelled: true };
    }
    await sleep(delays[attempt]);
    attempt++;
  }
}

// Terjemahan pesan error jaringan/timeout mentah ke kalimat Indonesia
// (brief lanjutan 28 Des 2026) -- vendor melihat teks browser asli
// ("Failed to fetch" Chrome, "Load failed" Safari, "NetworkError when
// attempting to fetch resource" Firefox) tanpa paham maksudnya, baik saat
// MEMUAT data (Kalender/Transaksi Aktif/Riwayat/dst, lihat useApiResource.ts
// dkk) maupun saat MENYIMPAN (Catat Transaksi, Proses Pengembalian, dst).
// Error LAIN (bukan jaringan/timeout -- mis. validasi, constraint database)
// SENGAJA TIDAK disentuh di sini, tetap tampil seperti sebelumnya.

/**
 * True kalau error ini MURNI gagal jaringan/timeout -- TANPA `code` sama
 * sekali (request tidak pernah sampai/balik dari server) DAN pesannya
 * cocok pola browser yang dikenal. Beda dari isRetryableError() di atas:
 * ini TIDAK menganggap kode terstruktur yang tidak dikenal (atau 401/5xx)
 * sebagai jaringan -- itu artinya request SAMPAI ke server, bukan putus
 * koneksi di sisi klien, jadi pesannya tidak boleh disamakan jadi "periksa
 * sinyal/WiFi".
 */
export function isNetworkOrTimeoutError(error: RetryableErrorLike | null | undefined): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim();
  if (code) return false;
  const message = error.message ?? '';
  return NETWORK_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Mengembalikan kalimat Indonesia pengganti untuk error jaringan/timeout,
 * atau `null` kalau error ini BUKAN jaringan/timeout (pemanggil harus
 * menampilkan pesan error aslinya seperti biasa -- fungsi ini sengaja
 * tidak punya fallback generik supaya tidak diam-diam menelan error lain
 * yang justru harus kelihatan apa adanya, mis. pesan validasi).
 *
 * `context: 'save'` TIDAK PERNAH memicu retry otomatis di sisi pemanggil
 * (risiko transaksi dobel) -- ini CUMA mengganti teksnya, staf tetap harus
 * menekan tombol Simpan/dsb lagi secara manual.
 */
const NETWORK_ERROR_TEXT_SAVE =
  'Belum tersimpan karena koneksi internet terputus. Data yang kamu isi masih ada, periksa sinyal lalu tekan Simpan lagi.';
const NETWORK_ERROR_TEXT_LOAD = 'Koneksi internet terputus atau lemah. Periksa sinyal atau WiFi, lalu coba lagi.';

export function translateNetworkError(
  error: RetryableErrorLike | null | undefined,
  context: 'load' | 'save',
): string | null {
  if (!isNetworkOrTimeoutError(error)) return null;
  return context === 'save' ? NETWORK_ERROR_TEXT_SAVE : NETWORK_ERROR_TEXT_LOAD;
}

// --- Retry untuk jalur GET lewat backend Express (apiFetch, lib/api.ts) ---
// Brief lanjutan 28 Des 2026: vendor Yusuf lapor "Gagal memuat: Failed to
// fetch" di tab Transaksi Aktif, jaringan stabil, jam tidak menentu. Log
// Render 24-28 Des TIDAK menunjukkan crash/OOM (restart cuma saat deploy,
// metrics 15-menit tidak putus) -- backend TIDAK pernah benar-benar mati.
// Lebih mungkin: request sedang berjalan TEPAT saat tab/app di latar
// belakang (HP terkunci), lalu browser memutusnya begitu tab aktif lagi.
// Beda dari fetchWithRetry() di atas (dipakai query Supabase langsung,
// shape {data,error}): apiFetch() THROW, bukan return {error} -- jadi
// classifier & loop retry di sini kerja dari Error yang di-throw/catch,
// bukan dari object hasil resolve.
export interface ApiErrorLike {
  message?: string | null;
  status?: number | null;
}

/**
 * True kalau error dari apiFetch() boleh dicoba ulang otomatis: status
 * 5xx (backend/proxy gangguan sementara -- 502/503/504 dkk) ATAU tanpa
 * status sama sekali (network-level throw, request tidak pernah sampai ke
 * backend) yang pesannya cocok pola jaringan/timeout murni. Status 4xx
 * SELALU dianggap error LOGIKA (validasi, 403 otorisasi, dst) -- mengulang
 * tidak akan mengubah hasilnya. 401 TIDAK pernah muncul di sini dengan
 * `status` terisi -- apiFetch() sendiri SUDAH mencoba refresh token+ulang
 * sekali sebelum menyerah (lihat lib/api.ts), dan kalau itu juga gagal dia
 * melempar pesan terminal ("Sesi berakhir...") TANPA `status` -- pesan itu
 * tidak cocok pola jaringan di bawah, jadi otomatis TIDAK diretry di sini
 * juga (benar -- sesi memang sudah mati, mengulang GET tidak akan
 * membantu).
 */
export function isRetryableApiError(error: ApiErrorLike | null | undefined): boolean {
  if (!error) return false;
  if (typeof error.status === 'number') {
    return error.status >= 500 && error.status <= 599;
  }
  const message = error.message ?? '';
  return NETWORK_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}

export interface FetchApiWithRetryResult<T> {
  data: T | null;
  error: Error | null;
  attempts: number;
  cancelled?: boolean;
}

/**
 * Pembungkus retry untuk `run` yang THROW (gaya apiFetch), bukan
 * mengembalikan `{data,error}` (lihat fetchWithRetry di atas untuk gaya
 * Supabase). Timeout per percobaan + backoff sama (RETRY_DELAYS_MS,
 * DEFAULT_ATTEMPT_TIMEOUT_MS) -- HANYA untuk request GET (caller wajib
 * pastikan ini, retry otomatis TIDAK PERNAH dipakai untuk POST/PATCH/
 * DELETE, risiko transaksi dobel).
 */
export async function fetchApiWithRetry<T>(
  run: (signal: AbortSignal) => Promise<T>,
  options?: FetchWithRetryOptions,
): Promise<FetchApiWithRetryResult<T>> {
  const delays = options?.delays ?? RETRY_DELAYS_MS;
  const sleep = options?.sleep ?? defaultSleep;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  let attempt = 0;
  for (;;) {
    if (options?.isCancelled?.()) {
      return { data: null, error: null, attempts: attempt, cancelled: true };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const data = await run(controller.signal);
      clearTimeout(timer);
      return { data, error: null, attempts: attempt + 1 };
    } catch (thrown) {
      clearTimeout(timer);
      const err = thrown instanceof Error ? thrown : new Error(String(thrown));
      const status = (thrown as { status?: number } | null)?.status;
      const errorLike: ApiErrorLike = { message: err.message, status };

      if (attempt >= delays.length || !isRetryableApiError(errorLike)) {
        return { data: null, error: err, attempts: attempt + 1 };
      }
      if (options?.isCancelled?.()) {
        return { data: null, error: null, attempts: attempt + 1, cancelled: true };
      }
      await sleep(delays[attempt]);
      attempt++;
    }
  }
}

/**
 * Terjemahan error akhir (SETELAH retry habis) dari jalur apiFetch ke
 * kalimat Indonesia yang sama dengan translateNetworkError() (fa580fd) --
 * tapi klasifikasinya lebih luas dari isNetworkOrTimeoutError: SELURUH
 * kegagalan yang tadinya dianggap "boleh diretry" (isRetryableApiError --
 * 5xx DENGAN status, atau network/timeout murni TANPA status) tetap
 * dijelaskan sebagai gangguan koneksi/server walau backend SEMPAT
 * membalas (mis. "503 Service Unavailable" dari proxy Render, bukan
 * "Failed to fetch" di sisi klien) -- vendor tidak perlu tahu bedanya,
 * keduanya sama-sama "coba lagi nanti". Error 4xx (validasi/403/404/dst)
 * TIDAK disentuh -- tetap tampil apa adanya seperti sebelum brief ini.
 */
export function translateApiError(error: ApiErrorLike | null | undefined, context: 'load' | 'save'): string | null {
  if (!isRetryableApiError(error)) return null;
  return context === 'save' ? NETWORK_ERROR_TEXT_SAVE : NETWORK_ERROR_TEXT_LOAD;
}
