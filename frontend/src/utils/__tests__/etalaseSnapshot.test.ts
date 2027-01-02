import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotFromPage, snapshotForNewPage, serializeEtalaseSnapshot } from '../etalaseSnapshot';
import type { PublicPage } from '../../hooks/usePublicPage';

const BASE_PAGE: PublicPage = {
  business_id: 'biz-1',
  published: true,
  slug: 'toko-sewa',
  description: 'Deskripsi',
  address: 'Jl. Contoh',
  regency_id: 'reg-1',
  district_id: 'dist-1',
  operating_hours: '08:00-17:00',
  public_phone: '6281234567890',
  accept_online_orders: false,
  confirmation_message: null,
  pay_transfer_enabled: true,
  bank_accounts: [{ bank_name: 'BCA', account_number: '123', account_holder: 'Andi' }],
  pay_qris_enabled: false,
  qris_image_url: null,
  pay_cash_enabled: true,
  dp_mode: 'none',
  dp_value: null,
  confirmation_deadline_hours: 24,
  current_terms_version_id: null,
  order_admin_phone_1: null,
  order_admin_phone_2: null,
  order_admin_phone_3: null,
  social_instagram: 'tokosewa',
  social_tiktok: null,
  social_facebook: null,
  social_threads: null,
  social_youtube: null,
  social_other_url: null,
  maps_url: null,
  maps_embed_src: null,
  show_maps_on_receipt: false,
};

test('etalaseSnapshot: snapshotFromPage membaca semua field apa adanya (non-null tetap nilainya)', () => {
  const snap = snapshotFromPage(BASE_PAGE);
  assert.equal(snap.published, true);
  assert.equal(snap.slug, 'toko-sewa');
  assert.equal(snap.publicPhone, '6281234567890');
  assert.deepEqual(snap.bankAccounts, [{ bank_name: 'BCA', account_number: '123', account_holder: 'Andi' }]);
  assert.equal(snap.socialInstagram, 'tokosewa');
  assert.equal(snap.confirmationDeadlineHours, '24');
});

test('etalaseSnapshot: snapshotFromPage mengubah null jadi string/array kosong (sama seperti efek sinkron form)', () => {
  const snap = snapshotFromPage({
    ...BASE_PAGE,
    description: null,
    address: null,
    bank_accounts: null,
    social_instagram: null,
    maps_embed_src: null,
  });
  assert.equal(snap.description, '');
  assert.equal(snap.address, '');
  assert.deepEqual(snap.bankAccounts, []);
  assert.equal(snap.socialInstagram, '');
  assert.equal(snap.mapsEmbedSrc, null, 'mapsEmbedSrc tetap null apa adanya (bukan string kosong)');
});

test('etalaseSnapshot: snapshotForNewPage (belum pernah disimpan) pakai default dari Info Usaha', () => {
  const snap = snapshotForNewPage({
    businessName: 'Toko Sewa Andi',
    businessAddress: 'Jl. Usaha',
    businessPhone: '6281111111111',
    slugify: (s) => s.toLowerCase().replace(/\s+/g, '-'),
  });
  assert.equal(snap.published, false);
  assert.equal(snap.slug, 'toko-sewa-andi');
  assert.equal(snap.address, 'Jl. Usaha');
  assert.equal(snap.publicPhone, '6281111111111');
  assert.equal(snap.confirmationDeadlineHours, '24');
  assert.deepEqual(snap.bankAccounts, []);
});

test('etalaseSnapshot: snapshotForNewPage tanpa alamat/telepon Info Usaha -> string kosong (bukan null)', () => {
  const snap = snapshotForNewPage({
    businessName: 'Toko Baru',
    businessAddress: null,
    businessPhone: null,
    slugify: (s) => s.toLowerCase(),
  });
  assert.equal(snap.address, '');
  assert.equal(snap.publicPhone, '');
});

test('etalaseSnapshot: serializeEtalaseSnapshot -- dua snapshot identik menghasilkan string SAMA (dasar perbandingan dirty-check)', () => {
  const a = snapshotFromPage(BASE_PAGE);
  const b = snapshotFromPage({ ...BASE_PAGE });
  assert.equal(serializeEtalaseSnapshot(a), serializeEtalaseSnapshot(b));
});

test('etalaseSnapshot: serializeEtalaseSnapshot -- satu field berbeda menghasilkan string BEDA (dirty-check mendeteksi perubahan)', () => {
  const a = snapshotFromPage(BASE_PAGE);
  const b = snapshotFromPage({ ...BASE_PAGE, accept_online_orders: true });
  assert.notEqual(serializeEtalaseSnapshot(a), serializeEtalaseSnapshot(b));
});
