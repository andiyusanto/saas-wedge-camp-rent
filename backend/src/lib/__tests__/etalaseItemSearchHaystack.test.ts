// Kalender varian/ukuran/warna, Bagian B Etalase (brief 24 Des 2026) --
// kartu alat di Etalase publik (routes/etalase.ts, data-search) diperluas
// ikut variant/size/color, pola SAMA dengan bundleSearchHaystack yang
// SUDAH ADA (haystack '|||'). Memanggil renderPage() sungguhan (pola
// autoEndDateParity.test.ts/etalaseSearchParity.test.ts) -- bukan
// menyalin ulang teks render secara manual.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData, PublicItem } from '../../routes/etalase.js';

process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage } = await import('../../routes/etalase.js');

function item(overrides: Partial<PublicItem>): PublicItem {
  return {
    id: 'item-1',
    name: 'Tenda Dome',
    category: null,
    price_per_day: 20_000,
    day2_rate: 20_000,
    day3_rate: 20_000,
    day4_rate: 20_000,
    day5_rate: 20_000,
    extra_day_rate: 20_000,
    image_url: null,
    variant: null,
    size: null,
    color: null,
    ...overrides,
  };
}

function basePage(items: PublicItem[]): PublicPageData {
  return {
    business_name: 'Toko Uji Coba',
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
    items,
    bundles: [],
  };
}

test('alat dengan variant/size/color -- data-search mengandung ketiganya, dipisah "|||" (pola bundleSearchHaystack)', () => {
  const page = basePage([item({ name: 'Carrier 60L', variant: 'Trekking Series', size: '60L', color: 'Hijau Army' })]);
  const html = renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true);
  assert.match(html, /data-search="Carrier 60L\|\|\|Trekking Series\|\|\|60L\|\|\|Hijau Army"/);
});

test('alat tanpa variant/size/color sama sekali -- data-search cuma nama, identik seperti sebelum fitur ini ada (regresi)', () => {
  const page = basePage([item({ name: 'Matras Camping' })]);
  const html = renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true);
  assert.match(html, /data-search="Matras Camping"/);
  assert.doesNotMatch(html, /data-search="Matras Camping\|/);
});

test('alat dengan size saja (variant/color kosong) -- "|||" cuma di antara field yang terisi', () => {
  const page = basePage([item({ name: 'Sleeping Bag', size: 'Dewasa' })]);
  const html = renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true);
  assert.match(html, /data-search="Sleeping Bag\|\|\|Dewasa"/);
});
