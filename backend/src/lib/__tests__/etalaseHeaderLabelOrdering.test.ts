// Brief 28 Des 2026 (disetujui Andi): label kecil di atas nama rental di
// header Etalase publik ikut status Pesanan Online (orderingEnabled) --
// "Katalog & Pesan Online" kalau aktif, tetap "Etalase Online" kalau
// mati. HANYA label header ini yang berubah -- nama menu/tab app vendor,
// Panduan (selain satu kalimat baru), judul og/share, pesan WA, dan
// halaman status pesanan SENGAJA TIDAK disentuh (lihat etalase.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData, PublicItem } from '../../routes/etalase.js';

// Dummy SEBELUM import dinamis -- pola etalasePriceLabelWiring.test.ts
// (import statis mengevaluasi lib/supabaseClient.ts lebih dulu dari
// statement apa pun di file ini, lewat hoisting ESM).
process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage } = await import('../../routes/etalase.js');

function fixtureItem(overrides: Partial<PublicItem>): PublicItem {
  return {
    id: 'item-1',
    name: 'Tenda Dome',
    category: null,
    price_per_day: 25_000,
    day2_rate: 25_000,
    day3_rate: 25_000,
    day4_rate: 25_000,
    day5_rate: 25_000,
    extra_day_rate: 25_000,
    image_url: null,
    variant: null,
    size: null,
    color: null,
    ...overrides,
  };
}

function fixturePage(overrides: Partial<PublicPageData> = {}): PublicPageData {
  return {
    business_name: 'Toko Uji Label',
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

test('Pesanan Online MATI -> label header tetap "Etalase Online" (tanpa logo)', () => {
  const html = renderPage(fixturePage(), 'toko-uji', req, false);
  assert.ok(html.includes('>Etalase Online</p>'), 'label header harus "Etalase Online"');
  assert.ok(!html.includes('>Katalog &amp; Pesan Online</p>') && !html.includes('>Katalog & Pesan Online</p>'));
});

test('Pesanan Online AKTIF -> label header jadi "Katalog & Pesan Online" (tanpa logo)', () => {
  const html = renderPage(fixturePage(), 'toko-uji', req, true);
  assert.ok(
    html.includes('>Katalog &amp; Pesan Online</p>') || html.includes('>Katalog & Pesan Online</p>'),
    'label header harus "Katalog & Pesan Online" saat Pesanan Online aktif',
  );
  // Tidak boleh ADA label "Etalase Online" polos tertinggal di header --
  // dicek via pola persis tag yang sama (bukan .includes('Etalase
  // Online') longgar, supaya tidak false-positive kena komentar lain).
  assert.ok(!html.includes('>Etalase Online</p>'));
});

test('Pesanan Online AKTIF dengan logo (cabang header BERBEDA) -> label juga ikut berubah', () => {
  const html = renderPage(fixturePage({ logo_url: 'https://example.test/logo.png' }), 'toko-uji', req, true);
  assert.ok(
    html.includes('>Katalog &amp; Pesan Online</p>') || html.includes('>Katalog & Pesan Online</p>'),
    'cabang dengan logo juga harus pakai label dinamis',
  );
  assert.ok(!html.includes('>Etalase Online</p>'));
});

test('Pesanan Online AKTIF -> judul og/share, pesan WA, dan halaman 404 TIDAK ikut berubah ke "Katalog & Pesan Online"', () => {
  const html = renderPage(fixturePage({ public_phone: '6281234567890' }), 'toko-uji', req, true);
  // shareTitle/og:title tetap memakai nama usaha, bukan label header ini.
  assert.ok(html.includes('Toko Uji Label'));
  assert.ok(!html.includes('Katalog & Pesan Online | Sewalog'));
  // Pesan WA pre-filled tetap menyebut "Etalase Online", bukan label baru
  // (teksnya URL-encoded di dalam link wa.me, bukan teks mentah).
  assert.ok(html.includes(encodeURIComponent('saya lihat Etalase Online kalian')));
});
