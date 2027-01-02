// SEO (brief 2 Jan 2027, grup A-B, disetujui Andi) -- Etalase yang
// BENAR-BENAR kosong (nol alat/paket/barang jual aktif) dapat
// <meta name="robots" content="noindex, follow">, Etalase berisi tetap
// "index, follow" seperti sebelumnya. Test ini merender HALAMAN
// SUNGGUHAN lewat renderPage() (pola sama etalaseFavicon.test.ts), bukan
// cuma unit test isEtalaseCatalogEmpty() terisolasi -- supaya perubahan
// di renderPage() yang lupa memakai fungsi itu ketahuan di sini.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData, PublicItem, PublicBundle, PublicSaleItem } from '../../routes/etalase.js';

process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage } = await import('../../routes/etalase.js');

function fixtureItem(overrides: Partial<PublicItem> = {}): PublicItem {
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

function fixtureSaleItem(overrides: Partial<PublicSaleItem> = {}): PublicSaleItem {
  return {
    id: 'sale-1',
    name: 'Baterai AA',
    price: 15_000,
    image_url: null,
    is_service: false,
    in_stock: true,
    stock: 10,
    ...overrides,
  };
}

function fixturePage(overrides: Partial<PublicPageData> = {}): PublicPageData {
  return {
    business_name: 'Toko Uji Robots',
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
    items: [],
    bundles: [],
    sale_items: [],
    ...overrides,
  };
}

const req = {} as unknown as import('express').Request;

test('Etalase benar-benar kosong (tanpa alat/paket/barang jual) -> noindex, follow', () => {
  const html = renderPage(fixturePage({ items: [], bundles: [], sale_items: [] }), 'toko-kosong', req);
  assert.ok(
    html.includes('<meta name="robots" content="noindex, follow" />'),
    'Etalase kosong harus noindex',
  );
});

test('Etalase punya minimal 1 alat aktif -> tetap index, follow', () => {
  const html = renderPage(fixturePage({ items: [fixtureItem()], bundles: [], sale_items: [] }), 'toko-alat', req);
  assert.ok(
    html.includes('<meta name="robots" content="index, follow" />'),
    'Etalase dengan alat harus tetap index, follow',
  );
});

test('Etalase tanpa alat tapi punya paket aktif -> tetap index, follow', () => {
  const bundle: PublicBundle = {
    id: 'bundle-1',
    name: 'Paket Tektok',
    image_url: null,
    description: null,
    category: null,
    pricing_mode: 'ikuti_alat',
    price_per_day: null,
    day2_rate: null,
    day3_rate: null,
    day4_rate: null,
    day5_rate: null,
    extra_day_rate: null,
    discount_type: null,
    discount_value: null,
    components: [
      {
        item_id: 'item-komponen-1',
        quantity: 1,
        name: 'Tenda Dome',
        image_url: null,
        price_per_day: 10_000,
        day2_rate: 10_000,
        day3_rate: 10_000,
        day4_rate: 10_000,
        day5_rate: 10_000,
        extra_day_rate: 10_000,
      },
    ],
  };
  const html = renderPage(fixturePage({ items: [], bundles: [bundle], sale_items: [] }), 'toko-paket', req);
  assert.ok(
    html.includes('<meta name="robots" content="index, follow" />'),
    'Etalase dengan paket (tanpa alat satuan) harus tetap index, follow',
  );
});

test('Etalase tanpa alat/paket tapi punya barang jual aktif -> tetap index, follow', () => {
  const html = renderPage(fixturePage({ items: [], bundles: [], sale_items: [fixtureSaleItem()] }), 'toko-barang-jual', req);
  assert.ok(
    html.includes('<meta name="robots" content="index, follow" />'),
    'Etalase dengan barang jual (tanpa alat/paket) harus tetap index, follow',
  );
});

test('sale_items undefined (backend lama/belum ada migration) diperlakukan sama seperti [] -- tidak crash, noindex kalau items/bundles juga kosong', () => {
  const html = renderPage(fixturePage({ items: [], bundles: [], sale_items: undefined }), 'toko-lama', req);
  assert.ok(
    html.includes('<meta name="robots" content="noindex, follow" />'),
    'sale_items undefined harus dianggap kosong, bukan error',
  );
});
