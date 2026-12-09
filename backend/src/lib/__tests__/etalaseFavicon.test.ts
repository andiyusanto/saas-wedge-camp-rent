// Favicon/ikon tab untuk halaman Etalase publik + status pesanan (brief
// 9 Des 2026) — SEBELUMNYA tidak ada <link rel="icon"> sama sekali di
// routes/etalase.ts, browser menampilkan globe polos. Test ini merender
// HALAMAN SUNGGUHAN lewat renderPage() (diekspor) untuk membuktikan
// faviconUrl() benar-benar sampai ke HTML, bukan cuma unit test fungsi
// murni terisolasi (pola sama etalasePriceLabelWiring.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData, PublicItem } from '../../routes/etalase.js';

// Dummy SEBELUM import dinamis -- pola autoEndDateParity.test.ts (import
// statis mengevaluasi lib/supabaseClient.ts lebih dulu dari statement
// apa pun di file ini, lewat hoisting ESM).
process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage, faviconUrl, FALLBACK_FAVICON } = await import('../../routes/etalase.js');

function fixtureItem(overrides: Partial<PublicItem>): PublicItem {
  return {
    id: 'item-1',
    name: 'Tenda Dome',
    category: null,
    price_per_day: 10_000,
    day2_rate: 10_000,
    day3_rate: 10_000,
    day4_rate: 10_000,
    day5_rate: 10_000,
    extra_day_rate: 10_000,
    image_url: null,
    variant: null,
    size: null,
    color: null,
    ...overrides,
  };
}

function fixturePage(overrides: Partial<PublicPageData>): PublicPageData {
  return {
    business_name: 'Toko Uji Favicon',
    logo_url: null,
    description: null,
    address: null,
    regency_name: null,
    district_name: null,
    timezone: 'Asia/Jakarta',
    operating_hours: null,
    public_phone: null,
    writable: true,
    terms_content: null,
    return_deadline_time: null,
    return_deadline_next_day: null,
    items: [fixtureItem({})],
    bundles: [],
    ...overrides,
  };
}

const req = {} as unknown as import('express').Request;

test('vendor punya logo_url -> <link rel="icon"> memakai logo vendor itu', () => {
  const html = renderPage(fixturePage({ logo_url: 'https://image.sewalog.com/logos/abc/logo.webp' }), 'toko-uji', req);
  assert.ok(
    html.includes('<link rel="icon" href="https://image.sewalog.com/logos/abc/logo.webp" />'),
    'href favicon harus persis logo_url vendor',
  );
});

test('vendor TANPA logo_url -> fallback ke logo Sewalog', () => {
  const html = renderPage(fixturePage({ logo_url: null }), 'toko-uji', req);
  assert.ok(
    html.includes(`<link rel="icon" href="${FALLBACK_FAVICON}" />`),
    'tanpa logo vendor, href favicon harus fallback Sewalog',
  );
});

test('logo_url mengandung karakter berbahaya (quote/ampersand) -> di-escape dengan benar, bukan interpolasi mentah', () => {
  const dangerousUrl = 'https://evil.test/x.webp"><script>alert(1)</script>&foo=bar';
  const html = renderPage(fixturePage({ logo_url: dangerousUrl }), 'toko-uji', req);
  // escapeHtml() yang sudah dipakai di seluruh file ini meng-escape &, <, >, "
  assert.ok(!html.includes(dangerousUrl), 'URL mentah tidak boleh muncul apa adanya di HTML');
  assert.ok(!html.includes('<script>alert(1)</script>'), 'tidak boleh ada tag script lolos tanpa di-escape');
  assert.ok(
    html.includes('href="https://evil.test/x.webp&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;foo=bar"'),
    'value harus lolos escapeHtml() yang sama seperti URL lain di file ini',
  );
});

// faviconUrl() sendiri (dipakai juga oleh halaman status pesanan, yang
// fungsi render-nya tidak diekspor lewat router) -- murni logika pilih
// logo vendor vs fallback, escaping-nya dicek end-to-end lewat renderPage
// di atas.
test('faviconUrl(): logo vendor dipakai apa adanya', () => {
  assert.equal(faviconUrl('https://image.sewalog.com/logos/abc/logo.webp'), 'https://image.sewalog.com/logos/abc/logo.webp');
});

test('faviconUrl(): null/undefined/string kosong -> fallback Sewalog', () => {
  assert.equal(faviconUrl(null), FALLBACK_FAVICON);
  assert.equal(faviconUrl(undefined), FALLBACK_FAVICON);
  assert.equal(faviconUrl(''), FALLBACK_FAVICON);
});
