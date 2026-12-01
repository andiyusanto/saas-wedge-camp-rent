// Google Maps di Etalase Online (brief Gelombang 2, 1 Des 2026, bagian
// B). Dua nilai TERPISAH:
// - maps_url: link "Bagikan" Google Maps (tombol "Buka di Google Maps").
// - maps_embed_src: HANYA atribut `src` dari HTML "Sematkan peta" yang
//   ditempel vendor -- HTML mentah TIDAK PERNAH disimpan.
//
// PENTING (sama seperti socialLinks.ts): EtalaseOnlineScreen.tsx menulis
// langsung ke Supabase (usePublicPage.ts), jadi validasi di sini untuk
// UX, penegak sungguhan ada di CHECK constraint migration 082
// (public_pages_maps_url_check/public_pages_maps_embed_src_check).

export type MapsValidationResult = { value: string | null; error: string | null };

const MAPS_URL_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'google.com', 'www.google.com', 'maps.google.com'];

function hasUnsafeChars(v: string): boolean {
  return /[\s<>"']/.test(v);
}

// maps_url: wajib https:// + host persis salah satu daftar di atas
// (BUKAN cuma "mengandung" -- host harus PERSIS, dicek lewat new URL()
// supaya tidak lolos trik seperti "evil.com/maps.google.com/" yang
// cuma MENGANDUNG substring itu di path, bukan di host).
export function validateMapsUrl(raw: string | null | undefined): MapsValidationResult {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return { value: null, error: null };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { value: null, error: 'Link Google Maps tidak valid.' };
  }
  if (url.protocol !== 'https:') {
    return { value: null, error: 'Link Google Maps wajib diawali https://' };
  }
  if (!MAPS_URL_HOSTS.includes(url.hostname)) {
    return { value: null, error: 'Link itu bukan link Google Maps — salin lewat tombol "Bagikan" di Google Maps.' };
  }
  if (hasUnsafeChars(trimmed)) {
    return { value: null, error: 'Link Google Maps tidak boleh mengandung spasi atau tanda kutip/kurung sudut.' };
  }
  return { value: trimmed, error: null };
}

// Ekstraksi src dari HTML "Sematkan peta" yang ditempel -- terima kutip
// ganda ATAU tunggal (koreksi koordinator 1 Des 2026), lalu decode
// &amp; (HTML attribute biasa di-escape begitu oleh Google) SEBELUM
// divalidasi, supaya "...pb=!1m18&amp;..." tervalidasi sebagai
// "...pb=!1m18&..." yang sesungguhnya.
const IFRAME_SRC_RE = /<iframe[^>]*\ssrc=(?:"([^"]+)"|'([^']+)')/i;

function decodeHtmlEntities(v: string): string {
  return v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

export function extractMapsEmbedSrc(rawHtml: string | null | undefined): MapsValidationResult {
  const trimmed = (rawHtml ?? '').trim();
  if (trimmed === '') return { value: null, error: null };

  const m = trimmed.match(IFRAME_SRC_RE);
  if (!m) {
    return {
      value: null,
      error: 'Kode Sematkan tidak dikenali — pastikan menyalin SELURUH kode HTML dari tombol "Sematkan peta" di Google Maps (harus ada tag <iframe>).',
    };
  }
  const srcRaw = m[1] ?? m[2] ?? '';
  const src = decodeHtmlEntities(srcRaw);

  if (!src.startsWith('https://www.google.com/maps/embed?')) {
    return {
      value: null,
      error: 'Kode Sematkan tidak dikenali — hanya menerima kode resmi dari Google Maps (https://www.google.com/maps/embed?...).',
    };
  }
  if (hasUnsafeChars(src)) {
    return { value: null, error: 'Kode Sematkan mengandung karakter yang tidak diizinkan.' };
  }
  return { value: src, error: null };
}
