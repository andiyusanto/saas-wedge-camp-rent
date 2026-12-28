import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { apiFetch } from '../lib/api';
import { isDocumentVisible } from '../utils/visibility';
import { subscribeToIdleChange } from '../utils/idle';
import { translateNetworkError } from '../utils/retryableError';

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

  const refresh = useCallback(async () => {
    if (!session || !path) {
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const body = await apiFetch<T>(session, path);
      setData(body);
    } catch (err) {
      const message = (err as Error).message;
      // Pesan browser mentah ("Failed to fetch", "Load failed", dsb)
      // diganti kalimat Indonesia (brief lanjutan 28 Des 2026) -- error
      // LAIN (validasi, dsb) tetap tampil apa adanya.
      setError(translateNetworkError({ message }, 'load') ?? message);
    } finally {
      setLoading(false);
    }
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
