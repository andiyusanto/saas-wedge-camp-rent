import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabaseClient';

// `import.meta.env?.` -- sama alasan dengan supabaseClient.ts: supaya
// file ini bisa diimpor di unit test (lib/__tests__/api.test.ts) lewat
// `node --import tsx --test`, yang tidak pernah mengisi `import.meta.env`
// sama sekali (fitur Vite). Tidak mengubah nilai efektif di build/dev
// Vite -- `import.meta.env.VITE_API_BASE_URL` di sana sudah diganti
// Vite jadi literal string/undefined saat build, `?.` di depannya tidak
// berpengaruh ke hasil.
export const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL ?? 'http://localhost:3001';

// Error HTTP dari backend Express, dengan `status` dibawa serta (brief
// retry Transaksi Aktif/Kalender lanjutan 28 Des 2026) -- supaya caller
// (fetchApiWithRetry, utils/retryableError.ts) bisa membedakan 5xx
// (transient, boleh dicoba ulang) dari 4xx (logika, jangan diulang)
// tanpa perlu membongkar teks pesan. `.message` TETAP format yang sama
// seperti sebelumnya (`body.error ?? "HTTP ${res.status}"`) supaya
// caller lama yang cuma baca `(err as Error).message` tidak berubah.
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Satu titik masuk buat semua panggilan ke backend Express — dulu tiap
// komponen/hook nulis ulang fetch+Authorization+parse-error sendiri-sendiri
// (7 salinan `const API_BASE_URL = ...` tersebar). Melempar Error di sini
// (bukan return {error}) supaya caller bisa pilih try/catch atau biarkan
// React Query-style hook yang menangkapnya — cocok untuk kedua gaya yang
// dipakai di codebase ini.
//
// Bug "Gagal memuat: JWT expired" (laporan Andi 24 Nov 2026, screenshot HP
// akun demo) -- akar masalahnya `session.access_token` dari PARAMETER ini
// dulu dipakai langsung sebagai token, padahal itu snapshot state React
// yang bisa basi: di HP/PWA yang lama di background (>1 jam), timer
// auto-refresh supabase-js berhenti (dibahas lagi di bawah), dan begitu
// app dibuka lagi komponen langsung fetch dengan token lama SEBELUM
// refresh sempat jalan. Parameter `session` DIBIARKAN ada demi
// kompatibilitas seluruh caller (banyak sekali, mengubah signature-nya
// berisiko regresi luas untuk perbaikan yang sebenarnya tidak perlu itu),
// tapi TIDAK PERNAH lagi dipakai untuk token -- selalu `getSession()` yang
// SELALU memberi access_token segar (supabase-js me-refresh sendiri kalau
// kedaluwarsa, lihat komentar resmi di GoTrueClient.getSession()).
export async function apiFetch<T = unknown>(session: Session, path: string, init?: RequestInit): Promise<T> {
  async function doFetch(token: string) {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
        Authorization: `Bearer ${token}`,
      },
    });
    const body = await res.json().catch(() => ({}));
    return { res, body };
  }

  const { data: sessionData } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  let token = sessionData.session?.access_token ?? session.access_token;
  let { res, body } = await doFetch(token);

  // Review koordinator 24 Nov 2026: regex ini HARUS cuma cocok untuk
  // kegagalan AUTENTIKASI (token basi/tidak valid), BUKAN kegagalan
  // OTORISASI (403 -- bukan anggota, akun hanya-baca, owner-only) atau
  // error lain. Diverifikasi lewat grep seluruh pesan res.status(4xx) di
  // backend/src/routes -- tidak ada satu pun pesan 403 yang mengandung
  // kata jwt/token/expired/invalid, jadi regex ini aman dipakai bersama
  // (bukan menggantikan) cek status 401.
  function isAuthTokenFailure(status: number, errorMessage: unknown): boolean {
    if (status === 401) return true;
    return /jwt|token/i.test(String(errorMessage ?? '')) && /expired|invalid/i.test(String(errorMessage ?? ''));
  }

  // Token basi bisa tetap lolos dari getSession() di atas kalau ditolak
  // backend TEPAT di jendela sebelum refresh otomatis selesai (race,
  // bukan cuma skenario "lama di background") -- refresh SEKALI secara
  // eksplisit lalu ulang permintaan, baru menyerah.
  if (isAuthTokenFailure(res.status, body?.error) && supabase) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) {
      token = refreshed.session.access_token;
      ({ res, body } = await doFetch(token));
    }
  }

  if (!res.ok) {
    if (isAuthTokenFailure(res.status, body?.error)) {
      // Refresh gagal juga -- sesi sungguhan sudah tidak valid (refresh
      // token ikut kedaluwarsa/dicabut). signOut() memicu onAuthStateChange
      // di App.tsx, yang sudah menampilkan AuthScreen (tombol masuk) begitu
      // session jadi null -- tidak perlu UI baru di sini. Error OTORISASI
      // (403, dsb) TIDAK PERNAH masuk sini -- isAuthTokenFailure() di atas
      // sengaja tidak mencocokkan status selain 401.
      //
      // Keputusan koordinator 25 Nov 2026: scope 'local' untuk SEMUA akun
      // di jalur OTOMATIS ini (bukan cuma akun demo seperti App.tsx
      // performLogout()) -- signOut TANPA argumen (default 'global')
      // mencabut refresh token SEMUA sesi akun itu, tapi token basi di
      // SATU perangkat/tab tidak semestinya ikut mengeluarkan perangkat
      // lain milik owner/karyawan yang sama (atau pengunjung demo lain,
      // kalau kebetulan akun demo yang kena). Beda dari tombol Keluar
      // manual (App.tsx) yang TETAP scope default untuk akun asli --
      // jalur ini bukan permintaan logout dari user, murni reaksi token
      // tidak valid di perangkat INI saja.
      //
      // SENGAJA TIDAK memanggil markIntentionalLogout() (brief "Sesi
      // berakhir" 25 Nov 2026, lib/intentionalLogout.ts) -- signOut di
      // sini justru harus dikenali sebagai TAK TERDUGA oleh useAuth.ts,
      // supaya pesan "Sesi berakhir" muncul di AuthScreen.
      await supabase?.auth.signOut({ scope: 'local' });
      throw new Error('Sesi berakhir, silakan masuk lagi.');
    }
    throw new ApiError(body.error ?? `HTTP ${res.status}`, res.status);
  }
  return body as T;
}
