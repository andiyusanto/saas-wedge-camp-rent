import type { Request, Response, NextFunction } from 'express';

// Brief biaya 26 Des 2026 (poin 6B, Log Ingestion Supabase): middleware
// ringan untuk menghitung jumlah request per kombinasi method+route
// PATTERN (pola Express, mis. "/api/bookings/:id/customer-photo" --
// BUKAN id yang sudah diresolve/mentah) di memori proses -- TANPA
// dependency baru, TANPA tabel DB. Tiap 15 menit dicetak SATU baris
// ringkasan JSON ke log (lalu counter di-reset), supaya bisa dipantau
// manual dari log Render. WAJIB TANPA data pribadi apa pun (user id,
// business id, IP, query string) di baris log ini -- key yang dihitung
// murni "METHOD pattern-rute", tidak pernah menyertakan nilai parameter.
const counts = new Map<string, number>();
const SUMMARY_INTERVAL_MS = 15 * 60_000;

export function requestMetricsMiddleware(req: Request, res: Response, next: NextFunction) {
  res.on('finish', () => {
    // req.route + req.baseUrl baru terisi SETELAH router yang cocok
    // selesai menangani request -- oleh karena itu dibaca di event
    // 'finish' (response sudah dikirim), bukan sebelum next().
    // Request yang tidak cocok rute apa pun (404) dikelompokkan sebagai
    // "unmatched" -- path mentahnya TIDAK dicatat sama sekali, supaya
    // tidak ada kemungkinan bocor fragmen data via URL yang salah ketik.
    const pattern = req.route ? `${req.baseUrl}${req.route.path as string}` : 'unmatched';
    const key = `${req.method} ${pattern}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  next();
}

export function startRequestMetricsLogger(): ReturnType<typeof setInterval> {
  return setInterval(() => {
    const snapshot: Record<string, number> = {};
    for (const [key, count] of counts) snapshot[key] = count;
    counts.clear();
    console.log(JSON.stringify({ type: 'request_metrics_15min', counts: snapshot }));
  }, SUMMARY_INTERVAL_MS);
}
