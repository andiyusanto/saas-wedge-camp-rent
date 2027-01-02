// Peringatan salah ketik domain email saat daftar (brief email/ANTRE 2 Jan
// 2027, keputusan Andi 21 Des 2026 -- lihat
// research/keputusan/2026-12-21-alur-daftar-email-januari.md poin 2).
// NON-BLOCKING: cuma saran, staf tetap bisa mengabaikan dan lanjut daftar
// dengan email aslinya apa adanya.

const COMMON_EMAIL_DOMAINS = [
  'gmail.com',
  'yahoo.com',
  'yahoo.co.id',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
] as const;

const MAX_SUGGEST_DISTANCE = 2;

// Jarak edit Levenshtein standar (insert/delete/substitute, masing-masing
// biaya 1) -- implementasi iteratif dua baris, cukup untuk string sependek
// nama domain.
function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prevRow = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const currRow = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      currRow.push(Math.min(currRow[j - 1] + 1, prevRow[j] + 1, prevRow[j - 1] + cost));
    }
    prevRow = currRow;
  }
  return prevRow[b.length];
}

// Mengembalikan email lengkap yang disarankan (mis. "budi@gmail.com") kalau
// domain yang diketik MIRIP (jarak edit <= 2) dengan salah satu domain umum
// TAPI belum persis sama -- null kalau domain sudah tepat, tidak mirip domain
// umum mana pun, atau emailnya belum lengkap (belum ada "@"/domain kosong).
export function suggestEmailDomain(email: string): string | null {
  const trimmed = email.trim();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return null;

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1).toLowerCase();
  if (!domain.includes('.')) return null;

  if ((COMMON_EMAIL_DOMAINS as readonly string[]).includes(domain)) return null;

  let best: { domain: string; distance: number } | null = null;
  for (const candidate of COMMON_EMAIL_DOMAINS) {
    const distance = levenshteinDistance(domain, candidate);
    if (distance > 0 && distance <= MAX_SUGGEST_DISTANCE && (!best || distance < best.distance)) {
      best = { domain: candidate, distance };
    }
  }

  return best ? `${local}@${best.domain}` : null;
}
