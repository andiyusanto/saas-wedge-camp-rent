import { useCallback, useState } from 'react';
import type { ActiveBookingSortMode } from '../utils/activeBookingsSort';

// Pilihan Urutan Transaksi Aktif (brief 7 Des 2026) -- PER PERANGKAT di
// localStorage (try/catch, pola sama usePrinterSettings.ts), bukan ke
// DB/akun. Default 'kembali' (perilaku lama, urutan tanggal kembali
// terdekat) kalau belum pernah diatur atau localStorage tidak tersedia.
const STORAGE_KEY = 'sewalog_active_bookings_sort_v1';
const VALID_MODES: ActiveBookingSortMode[] = ['kembali', 'mulai', 'terbaru'];

function readMode(): ActiveBookingSortMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw && VALID_MODES.includes(raw as ActiveBookingSortMode)) {
      return raw as ActiveBookingSortMode;
    }
  } catch {
    // localStorage tidak tersedia -- jatuh ke default.
  }
  return 'kembali';
}

function writeMode(mode: ActiveBookingSortMode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // gagal disimpan -- pilihan cuma berlaku untuk sesi ini.
  }
}

export function useActiveBookingsSortMode() {
  const [mode, setModeState] = useState<ActiveBookingSortMode>(() => readMode());

  const setMode = useCallback((next: ActiveBookingSortMode) => {
    writeMode(next);
    setModeState(next);
  }, []);

  return { mode, setMode };
}
