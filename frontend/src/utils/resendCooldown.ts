// Countdown 60 detik untuk tombol "Kirim Ulang"/"Kirim ulang email" (brief 2
// Jan 2027) -- pure function supaya testable tanpa fake timer: dihitung dari
// SELISIH WAKTU (lastSentAtMs vs now), bukan counter yang didekremen manual
// tiap detik. Dipakai oleh useResendCooldown.ts (hook, dengan sessionStorage
// supaya refresh halaman tidak mereset hitungan mundur).
export const RESEND_COOLDOWN_SECONDS = 60;

export function remainingCooldownSeconds(
  lastSentAtMs: number | null,
  durationSeconds: number,
  nowMs: number,
): number {
  if (lastSentAtMs === null) return 0;
  const elapsedSeconds = Math.floor((nowMs - lastSentAtMs) / 1000);
  return Math.max(0, durationSeconds - elapsedSeconds);
}
