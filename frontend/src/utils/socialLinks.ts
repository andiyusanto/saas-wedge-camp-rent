// Salinan frontend dari backend/src/lib/socialLinks.ts (pola "satu
// formula, N runtimes" — lihat CLAUDE.md migration 034/065, pricing.ts/
// formatters.ts) -- dipakai di EtalaseOnlineScreen.tsx untuk pesan error
// lebih awal/jelas SEBELUM Simpan. BUKAN penegak keamanan (jalur tulis
// public_pages langsung dari browser ke Supabase lewat usePublicPage.ts,
// bukan Express) -- penegak sungguhan ada di CHECK constraint DB
// (migration 082, is_valid_social_username/is_safe_url_text).
// Paritas dua salinan ini diverifikasi di socialLinksParity.test.ts.

export type SocialPlatform = 'instagram' | 'tiktok' | 'facebook' | 'threads' | 'youtube';

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{1,50}$/;

const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  threads: 'Threads',
  youtube: 'YouTube',
};

const URL_EXTRACTORS: Record<SocialPlatform, (trimmed: string) => { username: string | null; blocked: boolean }> = {
  instagram: (t) => {
    const m = t.match(/instagram\.com\/([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
  tiktok: (t) => {
    const m = t.match(/tiktok\.com\/@?([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
  facebook: (t) => {
    if (/facebook\.com\/profile\.php/i.test(t)) return { username: null, blocked: true };
    const m = t.match(/facebook\.com\/([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
  threads: (t) => {
    const m = t.match(/threads\.net\/@?([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
  youtube: (t) => {
    if (/youtube\.com\/channel\//i.test(t)) return { username: null, blocked: true };
    const m = t.match(/youtube\.com\/@([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
};

export type NormalizeSocialResult = { value: string | null; error: string | null };

export function normalizeSocialUsername(platform: SocialPlatform, raw: string | null | undefined): NormalizeSocialResult {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return { value: null, error: null };

  const looksLikeUrl = /^https?:\/\//i.test(trimmed) || trimmed.includes(`${platformDomain(platform)}/`);
  let candidate = trimmed;

  if (looksLikeUrl) {
    const { username, blocked } = URL_EXTRACTORS[platform](trimmed);
    if (blocked) {
      return {
        value: null,
        error: `Link ${PLATFORM_LABEL[platform]} ini tidak punya username yang bisa diambil otomatis — pakai kolom "Lainnya" untuk link lengkap.`,
      };
    }
    if (!username) {
      return {
        value: null,
        error: `Tidak bisa mengambil username ${PLATFORM_LABEL[platform]} dari link itu — tempel username saja, atau pakai kolom "Lainnya" untuk link lengkap.`,
      };
    }
    candidate = username;
  } else {
    candidate = candidate.replace(/^@+/, '');
  }

  if (!USERNAME_PATTERN.test(candidate)) {
    return {
      value: null,
      error: `Username ${PLATFORM_LABEL[platform]} cuma boleh huruf, angka, titik, underscore, strip (maks 50 karakter) — atau pakai kolom "Lainnya" untuk link lengkap.`,
    };
  }

  return { value: candidate, error: null };
}

function platformDomain(platform: SocialPlatform): string {
  switch (platform) {
    case 'instagram':
      return 'instagram.com';
    case 'tiktok':
      return 'tiktok.com';
    case 'facebook':
      return 'facebook.com';
    case 'threads':
      return 'threads.net';
    case 'youtube':
      return 'youtube.com';
  }
}

export function normalizeSocialOtherUrl(raw: string | null | undefined): NormalizeSocialResult {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return { value: null, error: null };
  if (!/^https:\/\//i.test(trimmed)) {
    return { value: null, error: 'Link di kolom "Lainnya" wajib diawali https://' };
  }
  if (/[\s<>"']/.test(trimmed)) {
    return { value: null, error: 'Link di kolom "Lainnya" tidak boleh mengandung spasi atau tanda kutip/kurung sudut.' };
  }
  return { value: trimmed, error: null };
}
