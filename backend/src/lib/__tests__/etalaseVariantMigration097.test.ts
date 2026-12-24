// Kalender varian/ukuran/warna, Bagian C Etalase (brief 24 Des 2026,
// migration 097) -- isi paket (renderPage) dan halaman status pesanan
// (renderStatusPage) menampilkan detail variant/size/color per
// alat/komponen paket. Field-field ini BELUM dikirim RPC sampai
// migration 097 dijalankan Andi -- test ini membuktikan dua hal:
// (1) kalau field-nya ADA (migration live), detail tampil benar;
// (2) kalau field-nya TIDAK ADA sama sekali di objek data (migration
// belum jalan, deploy-gap), rendering tidak error dan tampilan sama
// seperti sebelum fitur ini ada (regresi aman).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData, PublicItem, PublicBundle, PublicBundleComponent, BookingRequestStatus } from '../../routes/etalase.js';

process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage, renderStatusPage } = await import('../../routes/etalase.js');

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

function component(overrides: Partial<PublicBundleComponent>): PublicBundleComponent {
  return {
    item_id: 'item-1',
    quantity: 1,
    name: 'Tenda Dome',
    image_url: null,
    price_per_day: 20_000,
    day2_rate: 20_000,
    day3_rate: 20_000,
    day4_rate: 20_000,
    day5_rate: 20_000,
    extra_day_rate: 20_000,
    ...overrides,
  };
}

function bundle(components: PublicBundleComponent[]): PublicBundle {
  return {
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
    components,
  };
}

function basePage(items: PublicItem[], bundles: PublicBundle[]): PublicPageData {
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
    bundles,
  };
}

test('kartu Paket -- isi paket menyertakan detail komponen (variant/size/color)', () => {
  const comp = component({ name: 'Tenda Dome', variant: 'Family Series', size: '4 Orang', color: 'Hijau Army' });
  const page = basePage([], [bundle([comp])]);
  const html = renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true);
  assert.match(html, /Isi: Tenda Dome \(Family Series · 4 Orang · Hijau Army\) ×1/);
});

test('kartu Paket -- komponen tanpa variant/size/color, isi paket identik seperti sebelum fitur ini ada (regresi)', () => {
  const comp = component({ name: 'Matras Camping', variant: null, size: null, color: null });
  const page = basePage([], [bundle([comp])]);
  const html = renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true);
  assert.match(html, /Isi: Matras Camping ×1/);
  assert.doesNotMatch(html, /Matras Camping \(/);
});

test('kartu Paket -- deploy-gap aman: field variant/size/color tidak ada sama sekali di objek komponen', () => {
  const comp = component({ name: 'Headlamp LED' });
  // Simulasikan RPC lama (migration 097 belum dijalankan): field-field ini
  // benar-benar hilang dari objek, bukan cuma null.
  delete (comp as Record<string, unknown>).variant;
  delete (comp as Record<string, unknown>).size;
  delete (comp as Record<string, unknown>).color;
  const page = basePage([], [bundle([comp])]);
  assert.doesNotThrow(() => renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true));
  const html = renderPage(page, 'toko-uji-coba', {} as unknown as import('express').Request, true);
  assert.match(html, /Isi: Headlamp LED ×1/);
});

function baseStatus(overrides: Partial<BookingRequestStatus>): BookingRequestStatus {
  return {
    status: 'menunggu',
    order_code: 'ABC123',
    customer_name: 'Budi',
    start_date: '2026-12-25',
    end_date: '2026-12-26',
    estimated_price: 50_000,
    payment_method: 'cash',
    dp_amount: null,
    rejection_reason: null,
    expires_at: '2026-12-26T00:00:00Z',
    accepted_terms_content: null,
    business_name: 'Toko Uji Coba',
    timezone: 'Asia/Jakarta',
    logo_url: null,
    public_phone: null,
    slug: 'toko-uji-coba',
    order_admin_phone_1: null,
    order_admin_phone_2: null,
    order_admin_phone_3: null,
    confirmation_message: null,
    payment_snapshot: null,
    items: [],
    sale_items: [],
    ...overrides,
  };
}

test('halaman status pesanan -- daftar alat menyertakan detail variant/size/color', () => {
  const data = baseStatus({
    items: [{ name: 'Tenda Dome', quantity: 1, bundle_name: null, bundle_instance_id: null, bundle_quantity: null, variant: 'Family Series', size: '4 Orang', color: 'Hijau Army' }],
  });
  const html = renderStatusPage(data, {} as unknown as import('express').Request, 'token-123');
  assert.match(html, /Tenda Dome \(Family Series · 4 Orang · Hijau Army\) × 1/);
});

test('halaman status pesanan -- komponen paket menyertakan detail', () => {
  const data = baseStatus({
    items: [
      { name: 'Tenda Dome', quantity: 1, bundle_name: 'Paket Tektok', bundle_instance_id: 'inst-1', bundle_quantity: 1, variant: null, size: '4 Orang', color: null },
    ],
  });
  const html = renderStatusPage(data, {} as unknown as import('express').Request, 'token-123');
  assert.match(html, /Tenda Dome \(4 Orang\) × 1/);
});

test('halaman status pesanan -- deploy-gap aman: field variant/size/color tidak ada sama sekali di objek item', () => {
  const it: BookingRequestStatus['items'][number] = { name: 'Matras Camping', quantity: 1, bundle_name: null, bundle_instance_id: null, bundle_quantity: null };
  const data = baseStatus({ items: [it] });
  assert.doesNotThrow(() => renderStatusPage(data, {} as unknown as import('express').Request, 'token-123'));
  const html = renderStatusPage(data, {} as unknown as import('express').Request, 'token-123');
  assert.match(html, /Matras Camping × 1/);
  assert.doesNotMatch(html, /Matras Camping \(/);
});
