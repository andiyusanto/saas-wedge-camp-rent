import type { BankAccount, DpMode, PublicPage } from '../hooks/usePublicPage';

// Bar-perubahan-belum-disimpan Etalase (brief 2 Jan 2027, opsi (b)
// disetujui Andi — BUKAN opsi (a) auto-save-on-toggle). Dirty-check
// SUNGGUHAN (bukan flag "pernah disentuh" sekali pakai): potret state
// form SEKARANG dibandingkan dengan potret data TERSIMPAN terakhir,
// field demi field. Kedua sisi perbandingan WAJIB dibangun dari fungsi
// MURNI yang sama persis ini, supaya urutan/bentuk field tidak bisa
// diam-diam berbeda antara "nilai dari DB" dan "nilai dari form".
//
// TIDAK termasuk: termsContent (disimpan lewat RPC set_rental_terms
// terpisah, tombol Simpan sendiri, bar ini cuma untuk form public_pages
// utama), dan embedPasteRaw (buffer tempel sementara, bukan field
// public_pages -- dicek terpisah di EtalaseOnlineScreen.tsx: textarea
// berisi apa pun = dirty, independen dari snapshot ini).
export type EtalaseSnapshot = {
  published: boolean;
  slug: string;
  description: string;
  address: string;
  regencyId: string;
  districtId: string;
  operatingHours: string;
  publicPhone: string;
  acceptOnlineOrders: boolean;
  confirmationMessage: string;
  payTransferEnabled: boolean;
  bankAccounts: BankAccount[];
  payQrisEnabled: boolean;
  qrisImageUrl: string;
  payCashEnabled: boolean;
  dpMode: DpMode;
  dpValue: number | null;
  confirmationDeadlineHours: string;
  orderAdminPhone1: string;
  orderAdminPhone2: string;
  orderAdminPhone3: string;
  socialInstagram: string;
  socialTiktok: string;
  socialFacebook: string;
  socialThreads: string;
  socialYoutube: string;
  socialOtherUrl: string;
  mapsUrl: string;
  mapsEmbedSrc: string | null;
  showMapsOnReceipt: boolean;
};

// Cermin PERSIS dari efek sinkron setXxx(...) di EtalaseOnlineScreen.tsx
// (cabang `page` terisi) -- kalau efek itu berubah, fungsi ini WAJIB ikut
// diperbarui supaya savedSnapshotRef tetap akurat.
export function snapshotFromPage(page: PublicPage): EtalaseSnapshot {
  return {
    published: page.published,
    slug: page.slug ?? '',
    description: page.description ?? '',
    address: page.address ?? '',
    regencyId: page.regency_id ?? '',
    districtId: page.district_id ?? '',
    operatingHours: page.operating_hours ?? '',
    publicPhone: page.public_phone ?? '',
    acceptOnlineOrders: page.accept_online_orders,
    confirmationMessage: page.confirmation_message ?? '',
    payTransferEnabled: page.pay_transfer_enabled,
    bankAccounts: page.bank_accounts ?? [],
    payQrisEnabled: page.pay_qris_enabled,
    qrisImageUrl: page.qris_image_url ?? '',
    payCashEnabled: page.pay_cash_enabled,
    dpMode: page.dp_mode,
    dpValue: page.dp_value,
    confirmationDeadlineHours: String(page.confirmation_deadline_hours),
    orderAdminPhone1: page.order_admin_phone_1 ?? '',
    orderAdminPhone2: page.order_admin_phone_2 ?? '',
    orderAdminPhone3: page.order_admin_phone_3 ?? '',
    socialInstagram: page.social_instagram ?? '',
    socialTiktok: page.social_tiktok ?? '',
    socialFacebook: page.social_facebook ?? '',
    socialThreads: page.social_threads ?? '',
    socialYoutube: page.social_youtube ?? '',
    socialOtherUrl: page.social_other_url ?? '',
    mapsUrl: page.maps_url ?? '',
    mapsEmbedSrc: page.maps_embed_src ?? null,
    showMapsOnReceipt: page.show_maps_on_receipt,
  };
}

// Cermin PERSIS dari cabang `page === null` (belum pernah disimpan sama
// sekali) di efek sinkron yang sama -- slug/address/publicPhone punya
// default dari Info Usaha, field lain kosong/default "mati".
export function snapshotForNewPage(args: {
  businessName: string;
  businessAddress: string | null;
  businessPhone: string | null;
  slugify: (s: string) => string;
}): EtalaseSnapshot {
  return {
    published: false,
    slug: args.slugify(args.businessName),
    description: '',
    address: args.businessAddress ?? '',
    regencyId: '',
    districtId: '',
    operatingHours: '',
    publicPhone: args.businessPhone ?? '',
    acceptOnlineOrders: false,
    confirmationMessage: '',
    payTransferEnabled: false,
    bankAccounts: [],
    payQrisEnabled: false,
    qrisImageUrl: '',
    payCashEnabled: false,
    dpMode: 'none',
    dpValue: null,
    confirmationDeadlineHours: '24',
    orderAdminPhone1: '',
    orderAdminPhone2: '',
    orderAdminPhone3: '',
    socialInstagram: '',
    socialTiktok: '',
    socialFacebook: '',
    socialThreads: '',
    socialYoutube: '',
    socialOtherUrl: '',
    mapsUrl: '',
    mapsEmbedSrc: null,
    showMapsOnReceipt: false,
  };
}

// Sama isinya, dibungkus JSON.stringify -- aman untuk bentuk data di sini
// (object/array/string/number/boolean/null, tidak ada Date/fungsi/Map),
// pola sama lib/catalogCache.ts.
export function serializeEtalaseSnapshot(snapshot: EtalaseSnapshot): string {
  return JSON.stringify(snapshot);
}
