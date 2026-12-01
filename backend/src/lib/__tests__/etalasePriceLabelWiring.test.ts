// Membuktikan bug yang ditemukan saat mengerjakan Bagian 5 brief Wasup
// (1 Des 2026): priceLabelHtml() di routes/etalase.ts (Bagian 1, commit
// 000608a) membaca `page.min_rental_days` -- field yang TIDAK PERNAH
// ADA di PublicPageData/get_public_page() (lolos tsc sebelumnya karena
// dev server jalan lewat tsx tanpa type-check runtime). Akibatnya
// minRentalDays SELALU undefined/null di production, terlepas dari
// pengaturan business sungguhan -- kasus yang BUTUH min_rental_days
// (day2..extra semua 0, tanpa konfirmasi lain) selalu salah jatuh ke
// 'ambiguous' ("/ sewa") padahal seharusnya 'package' ("/ N hari").
//
// Diperbaiki: min_rental_days SUDAH tersedia server-side lewat
// get_public_ordering_page() (dipanggil paralel di handleTokoRequest(),
// sebelumnya cuma dipakai untuk Boolean(orderingData)) -- sekarang
// diteruskan sebagai parameter renderPage(..., minRentalDays) eksplisit,
// BUKAN dibaca dari `page`. Test ini merender HALAMAN SUNGGUHAN lewat
// renderPage() (diekspor) dengan parameter itu diisi vs dibiarkan default
// null (meniru get_public_ordering_page gagal/null) untuk MEMBUKTIKAN
// parameter itu benar-benar memengaruhi HTML, bukan cuma lewat unit test
// derivePriceLabel terisolasi (yang tidak akan menangkap bug salur-data
// ini sama sekali -- bug-nya ada di PEMANGGILAN renderPage, bukan di
// fungsi murninya).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData, PublicItem } from '../../routes/etalase.js';

// Dummy SEBELUM import dinamis -- pola autoEndDateParity.test.ts (import
// statis mengevaluasi lib/supabaseClient.ts lebih dulu dari statement
// apa pun di file ini, lewat hoisting ESM).
process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage } = await import('../../routes/etalase.js');

function fixtureItem(overrides: Partial<PublicItem>): PublicItem {
  return {
    id: 'item-1',
    name: 'Tes Wiring MinRentalDays',
    category: null,
    price_per_day: 10_000,
    day2_rate: 0,
    day3_rate: 0,
    day4_rate: 0,
    day5_rate: 0,
    extra_day_rate: 0,
    image_url: null,
    variant: null,
    size: null,
    color: null,
    ...overrides,
  };
}

function fixturePage(items: PublicItem[]): PublicPageData {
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

const req = {} as unknown as import('express').Request;

test('min_rental_days=2 diteruskan ke renderPage -> label "/ 2 hari" (kasus yang TIDAK bisa benar tanpa fix ini)', () => {
  const html = renderPage(fixturePage([fixtureItem({})]), 'toko-uji', req, false, 2);
  assert.ok(html.includes('/ 2 hari'), 'harus menampilkan label paket 2 hari');
  assert.ok(!html.includes('/ sewa'), 'tidak boleh jatuh ke label ambigu kalau min_rental_days sungguhan ada');
});

test('minRentalDays TIDAK diisi (default null, meniru get_public_ordering_page gagal/null) -> label ambigu "/ sewa" (perilaku AMAN, bukan error)', () => {
  const html = renderPage(fixturePage([fixtureItem({})]), 'toko-uji', req);
  assert.ok(html.includes('/ sewa'), 'tanpa min_rental_days, data day2..extra semua 0 memang tidak bisa dipastikan panjang paketnya');
  assert.ok(!html.includes('/ 2 hari'));
});

test('alat flat (day2_rate != 0) tidak terpengaruh minRentalDays sama sekali', () => {
  const flatItem = fixtureItem({ day2_rate: 10_000, day3_rate: 10_000, day4_rate: 10_000, day5_rate: 10_000, extra_day_rate: 10_000 });
  const withMin = renderPage(fixturePage([flatItem]), 'toko-uji', req, false, 2);
  const withoutMin = renderPage(fixturePage([flatItem]), 'toko-uji', req, false, null);
  for (const html of [withMin, withoutMin]) {
    assert.ok(html.includes('10.000') && html.includes('/hari'), 'alat flat tetap "Rp.../hari" biasa');
    assert.ok(!html.includes('/ 2 hari') && !html.includes('/ sewa'), 'alat flat tidak pernah terpengaruh minRentalDays');
  }
});
