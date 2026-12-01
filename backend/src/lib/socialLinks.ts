// Media sosial di Etalase Online (brief Gelombang 2, 1 Des 2026,
// research/brief-gelombang-2-sosmed-maps-denda-barangjual-2026-12.md
// bagian A). Disimpan sebagai USERNAME SAJA (bukan URL) — link final
// dibangun di `buildSocialLinks()` dari nilai yang sudah tersimpan di
// DB, tidak pernah dari input mentah pengguna secara langsung.
//
// PENTING: EtalaseOnlineScreen.tsx menulis LANGSUNG ke Supabase lewat
// usePublicPage.ts (bukan lewat Express) — jadi normalisasi di sini
// (dipakai juga oleh frontend, salinan identik) adalah untuk UX (pesan
// error lebih awal/jelas), BUKAN benteng keamanan. Penegak sungguhan
// ada di CHECK constraint migration 082 (is_valid_social_username/
// is_safe_url_text) yang berlaku di DB terlepas dari jalur tulisnya.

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
    // profile.php?id=... TIDAK punya username sama sekali — jangan
    // diam-diam dibuang (koreksi koordinator 1 Des 2026), tandai
    // blocked supaya pemanggil kasih pesan "pakai kolom Lainnya".
    if (/facebook\.com\/profile\.php/i.test(t)) return { username: null, blocked: true };
    const m = t.match(/facebook\.com\/([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
  threads: (t) => {
    const m = t.match(/threads\.net\/@?([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
  youtube: (t) => {
    // /channel/UC... adalah ID, bukan handle @username — sama seperti
    // profile.php Facebook, tidak bisa diambil otomatis.
    if (/youtube\.com\/channel\//i.test(t)) return { username: null, blocked: true };
    const m = t.match(/youtube\.com\/@([A-Za-z0-9._-]+)/i);
    return { username: m ? m[1] : null, blocked: false };
  },
};

export type NormalizeSocialResult = { value: string | null; error: string | null };

// Normalisasi SATU field username platform: trim, buang '@' di depan,
// kalau yang ditempel URL lengkap (match salah satu domain platform di
// atas) ambil usernamenya — else anggap input itu sendiri sebagai
// username. Hasil divalidasi ke USERNAME_PATTERN.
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

// social_other_url: URL https:// penuh, disimpan apa adanya (BUKAN
// dipotong jadi username) -- validasi minimal: wajib https://, dan
// tanpa spasi/kutip/kurung sudut (defense berlapis, escapeHtml() di
// titik render tetap wajib dan TIDAK digantikan oleh validasi ini).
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

export type SocialPageFields = {
  social_instagram: string | null;
  social_tiktok: string | null;
  social_facebook: string | null;
  social_threads: string | null;
  social_youtube: string | null;
  social_other_url: string | null;
};

export type SocialLink = { platform: SocialPlatform | 'other'; label: string; url: string };

// Link FINAL dibangun di sini, dari username yang SUDAH tersimpan di DB
// (parameter `page` berasal dari get_public_page(), bukan dari input
// pengguna langsung) -- dipakai backend/src/routes/etalase.ts untuk
// merender ikon header & footer.
export function buildSocialLinks(page: SocialPageFields): SocialLink[] {
  const links: SocialLink[] = [];
  if (page.social_instagram) links.push({ platform: 'instagram', label: 'Instagram', url: `https://instagram.com/${page.social_instagram}` });
  if (page.social_tiktok) links.push({ platform: 'tiktok', label: 'TikTok', url: `https://tiktok.com/@${page.social_tiktok}` });
  if (page.social_facebook) links.push({ platform: 'facebook', label: 'Facebook', url: `https://facebook.com/${page.social_facebook}` });
  if (page.social_threads) links.push({ platform: 'threads', label: 'Threads', url: `https://threads.net/@${page.social_threads}` });
  if (page.social_youtube) links.push({ platform: 'youtube', label: 'YouTube', url: `https://youtube.com/@${page.social_youtube}` });
  if (page.social_other_url) links.push({ platform: 'other', label: 'Link lainnya', url: page.social_other_url });
  return links;
}
