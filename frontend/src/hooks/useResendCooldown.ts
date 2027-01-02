import { useCallback, useEffect, useState } from 'react';
import { remainingCooldownSeconds, RESEND_COOLDOWN_SECONDS } from '../utils/resendCooldown';

export { RESEND_COOLDOWN_SECONDS };

// Hook tipis di atas remainingCooldownSeconds() (utils/resendCooldown.ts) --
// dipakai baik untuk resend konfirmasi email (daftar) maupun Lupa Password,
// lewat storageKey berbeda supaya dua konteks itu tidak saling memengaruhi.
function readStoredTimestamp(storageKey: string): number | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    // sessionStorage bisa gagal (private browsing, dsb) -- anggap belum
    // pernah kirim, cooldown tetap jalan di state lokal saja.
    return null;
  }
}

export function useResendCooldown(storageKey: string, durationSeconds: number = RESEND_COOLDOWN_SECONDS) {
  const [lastSentAt, setLastSentAt] = useState<number | null>(() => readStoredTimestamp(storageKey));
  const [remaining, setRemaining] = useState(() =>
    remainingCooldownSeconds(readStoredTimestamp(storageKey), durationSeconds, Date.now()),
  );

  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setInterval(() => {
      setRemaining(remainingCooldownSeconds(lastSentAt, durationSeconds, Date.now()));
    }, 1000);
    return () => clearInterval(timer);
  }, [remaining, lastSentAt, durationSeconds]);

  const start = useCallback(() => {
    const now = Date.now();
    try {
      sessionStorage.setItem(storageKey, String(now));
    } catch {
      // ignore -- cooldown tetap jalan di state lokal untuk sesi ini
    }
    setLastSentAt(now);
    setRemaining(durationSeconds);
  }, [storageKey, durationSeconds]);

  const reset = useCallback(() => {
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setLastSentAt(null);
    setRemaining(0);
  }, [storageKey]);

  return { remaining, start, reset };
}
