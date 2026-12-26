// Berhenti polling total saat pengguna benar-benar diam (brief biaya 26
// Des 2026, poin 5A, lanjutan brief 18 Des 2026 soal visibilitychange di
// visibility.ts). Diam = tidak ada pointerdown/keydown/touchstart/scroll
// sama sekali selama IDLE_TIMEOUT_MS. SATU helper ini dipakai bersama oleh
// useApiResource.ts (Kalender & Transaksi Aktif) dan useBookingRequests.ts
// -- bukan logika idle-detection yang disalin/tersebar di 3 tempat.
//
// Ini MURNI soal frekuensi polling DATA, tidak pernah menyentuh form yang
// sedang diisi pengguna atau notifikasi push (sw.js tetap TANPA handler
// fetch/cache apa pun, larangan CLAUDE.md tidak dilanggar).
export const IDLE_TIMEOUT_MS = 10 * 60_000;

const IDLE_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const;

// Berlangganan perubahan status idle. `onIdleChange` dipanggil dengan
// `true` begitu TIDAK ADA interaksi selama `timeoutMs`, dan `false` SEKALI
// tiap kali interaksi baru terjadi SETELAH status sempat idle -- pemanggil
// cuma perlu bereaksi pada TRANSISI (berhenti/mulai lagi polling), bukan
// dipanggil ulang tiap gerakan saat memang sudah aktif. Mengembalikan
// fungsi unsubscribe (membersihkan timer + listener).
export function subscribeToIdleChange(
  onIdleChange: (idle: boolean) => void,
  timeoutMs: number = IDLE_TIMEOUT_MS,
): () => void {
  if (typeof document === 'undefined') return () => {};

  let idle = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function armTimer() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      idle = true;
      onIdleChange(true);
    }, timeoutMs);
  }

  function onInteraction() {
    if (idle) {
      idle = false;
      onIdleChange(false);
    }
    armTimer();
  }

  armTimer();
  for (const ev of IDLE_EVENTS) {
    document.addEventListener(ev, onInteraction, { passive: true });
  }

  return () => {
    if (timer) clearTimeout(timer);
    for (const ev of IDLE_EVENTS) {
      document.removeEventListener(ev, onInteraction);
    }
  };
}
