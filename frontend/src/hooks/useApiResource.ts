import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { apiFetch } from '../lib/api';
import { isDocumentVisible } from '../utils/visibility';
import { subscribeToIdleChange } from '../utils/idle';
import { fetchApiWithRetry, translateApiError } from '../utils/retryableError';

// Hook-factory generik buat "GET satu resource, lacak loading/error, refresh
// manual + polling opsional" — dulu useAvailability.ts dan useTrackings.ts
// masing-masing nulis ulang pola ini sendiri. Mutasi (POST/DELETE) tetap
// jadi fungsi terpisah per hook (lihat useTrackings.ts) yang manggil
// refresh() sesudahnya — resource GET-nya saja yang digeneralisasi di sini.
export function useApiResource<T>(
  session: Session | null,
  path: string | null,
  options?: { pollMs?: number },
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Generation guard (pola sama useBusiness.ts) -- cegah refresh() yang
  // tumpang tindih (poll berikutnya mulai sebelum retry punya refresh()
  // sebelumnya selesai) saling menimpa state satu sama lain.
  const generationRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!session || !path) {
      setLoading(false);
      return;
    }

    const myGeneration = ++generationRef.current;
    const isStale = () => generationRef.current !== myGeneration;

    setError(null);
    // Retry otomatis (brief lanjutan 28 Des 2026, lanjutan dari retry
    // useBusiness.ts) -- HANYA untuk GET ini, TIDAK PERNAH untuk
    // POST/PATCH/DELETE (lihat useTrackings.ts dkk, tidak disentuh).
    // Transient = jaringan/timeout/5xx (lihat isRetryableApiError);
    // 4xx (termasuk 401 yang sudah dicoba refresh token sekali di dalam
    // apiFetch sendiri) TIDAK diretry -- mengulang tidak mengubah hasil.
    const { data: body, error: fetchError, cancelled } = await fetchApiWithRetry<T>(
      (signal) => apiFetch<T>(session, path, { signal }),
      { isCancelled: isStale },
    );
    if (cancelled || isStale()) return;

    if (fetchError) {
      // Koreksi koordinator 28 Des 2026: log Render 24-28 Des TIDAK
      // menunjukkan backend mati (restart cuma saat deploy, metrics
      // 15-menit tidak putus) -- "Failed to fetch" yang dilaporkan
      // vendor lebih mungkin request yang terputus SELAGI tab/app di
      // latar belakang (HP terkunci), bukan backend sungguhan tidak
      // terjangkau. Kegagalan yang BARU diketahui saat tab tersembunyi
      // TIDAK ditampilkan sebagai error -- data lama (kalau ada) tetap
      // apa adanya, dan listener visibilitychange di bawah (sudah ada
      // sebelum brief ini) akan memuat ulang diam-diam begitu tab aktif
      // lagi, tanpa pernah menunjukkan error dari kegagalan yang
      // terjadi saat tidak aktif.
      if (!isDocumentVisible()) {
        setLoading(false);
        return;
      }
      const message = fetchError.message;
      const status = (fetchError as { status?: number } | null)?.status;
      // Pesan jaringan/5xx mentah diganti kalimat Indonesia (brief
      // lanjutan 28 Des 2026, cakupan lebih luas dari translateNetworkError
      // -- lihat translateApiError) -- error LOGIKA (4xx, dsb) tetap
      // tampil apa adanya.
      setError(translateApiError({ message, status }, 'load') ?? message);
    } else {
      setData(body);
    }
    setLoading(false);
  }, [session, path]);

  useEffect(() => {
    setLoading(true);
    refresh();
  }, [refresh]);

  // Poll ringan sebagai alternatif query-invalidation library — cukup buat
  // layar stok/transaksi tetap segar kalau lebih dari satu staf memakai
  // Sewalog bersamaan, tanpa perlu vendor manual refresh (lihat CLAUDE.md
  // bagian 4 soal risiko data basi -> double-booking).
  //
  // Brief biaya 18 Des 2026: Log Ingestion Supabase membengkak karena
  // polling tetap jalan walau tab tersembunyi (HP terkunci, tab di
  // belakang) -- interval di sini SEKARANG berhenti total (clearInterval,
  // bukan cuma skip fetch-nya) saat `document.visibilityState !== 'visible'`,
  // dan begitu terlihat lagi: refresh() sekali LANGSUNG, baru interval
  // jalan lagi. Nilai pollMs sendiri TIDAK berubah.
  // Brief biaya 26 Des 2026 (poin 5A): selain berhenti saat tab tersembunyi
  // (18 Des 2026), SEKARANG juga berhenti total saat pengguna diam >10
  // menit (lihat utils/idle.ts) -- idleRef dicek di SAMPING visibility,
  // kedua kondisi itu independen (tab bisa terlihat tapi pengguna diam).
  const idleRef = useRef(false);
  useEffect(() => {
    if (!options?.pollMs || !session || !path) return;

    let id: ReturnType<typeof setInterval> | null = null;
    function start() {
      if (id || idleRef.current || !isDocumentVisible()) return;
      id = setInterval(refresh, options!.pollMs!);
    }
    function stop() {
      if (id) {
        clearInterval(id);
        id = null;
      }
    }
    function onVisibilityChange() {
      if (isDocumentVisible() && !idleRef.current) {
        refresh();
        start();
      } else {
        stop();
      }
    }

    if (isDocumentVisible()) start();
    document.addEventListener('visibilitychange', onVisibilityChange);
    const unsubscribeIdle = subscribeToIdleChange((idle) => {
      idleRef.current = idle;
      if (idle) {
        stop();
      } else if (isDocumentVisible()) {
        refresh();
        start();
      }
    });
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribeIdle();
    };
  }, [options?.pollMs, session, path, refresh]);

  return { data, loading, error, refresh };
}
