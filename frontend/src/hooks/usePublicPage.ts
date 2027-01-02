import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { mapPublicPageCheckViolation } from '../utils/publicPageErrors';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Rencana 2.8/2.8b (tahap 4) — kolom pesanan online + cara bayar/DP,
// migration 037. Semuanya owner-only untuk DIUBAH (RLS sudah membatasi
// update ke is_owner_of, migration 019 — kolom baru tunduk policy yang
// sama, tidak perlu policy terpisah).
export type DpMode = 'none' | 'percent' | 'fixed';

// Lebih dari satu rekening bank (brief 17 Nov 2026, migration 069) --
// elemen pertama = rekening utama. Kolom lama (bank_name/
// bank_account_number/bank_account_holder) TIDAK dibaca/ditulis lagi
// dari sini -- disinkronkan dua arah oleh trigger DB
// (sync_bank_accounts_legacy_columns), bukan tanggung jawab frontend.
export type BankAccount = { bank_name: string; account_number: string; account_holder: string };

export type PublicPage = {
  business_id: string;
  published: boolean;
  slug: string | null;
  description: string | null;
  address: string | null;
  regency_id: string | null;
  district_id: string | null; // kecamatan, opsional (migration 052)
  operating_hours: string | null;
  public_phone: string | null;
  accept_online_orders: boolean;
  confirmation_message: string | null;
  pay_transfer_enabled: boolean;
  bank_accounts: BankAccount[] | null;
  pay_qris_enabled: boolean;
  qris_image_url: string | null;
  pay_cash_enabled: boolean;
  dp_mode: DpMode;
  dp_value: number | null;
  // Tahap 5 (migration 046) — batas konfirmasi per-business, jam, 2-72,
  // default 24. Dipakai backend (bookingRequests.ts) mengganti
  // DEFAULT_EXPIRY_HOURS yang dulu hardcoded.
  confirmation_deadline_hours: number;
  current_terms_version_id: string | null;
  // Nomor WA admin untuk Pesanan Online (migration 051), sampai 3,
  // label tetap "Admin 1/2/3" (tidak bisa diganti nama). Admin 1
  // di-coalesce dengan public_phone di get_booking_request_status kalau
  // dikosongkan — DI SINI (form Etalase) nilainya tetap apa adanya
  // (null kalau belum pernah diisi), fallback itu murni logika RPC
  // baca publik, bukan ditulis balik ke kolom ini.
  order_admin_phone_1: string | null;
  order_admin_phone_2: string | null;
  order_admin_phone_3: string | null;
  // Gelombang 2 Bagian A (sosmed) + B (Maps), migration 082 — username
  // saja (link final dibangun backend saat render Etalase, lihat
  // backend/src/lib/socialLinks.ts), owner-only sama seperti kolom lain
  // di tabel ini (RLS public_pages sejak migration 019).
  social_instagram: string | null;
  social_tiktok: string | null;
  social_facebook: string | null;
  social_threads: string | null;
  social_youtube: string | null;
  social_other_url: string | null;
  maps_url: string | null;
  maps_embed_src: string | null;
  show_maps_on_receipt: boolean;
};

export type PublicPageInput = {
  published: boolean;
  slug: string;
  description: string | null;
  address: string | null;
  regency_id: string | null;
  district_id: string | null; // kecamatan, opsional (migration 052)
  operating_hours: string | null;
  public_phone: string | null;
  accept_online_orders: boolean;
  confirmation_message: string | null;
  pay_transfer_enabled: boolean;
  bank_accounts: BankAccount[] | null;
  pay_qris_enabled: boolean;
  qris_image_url: string | null;
  pay_cash_enabled: boolean;
  dp_mode: DpMode;
  dp_value: number | null;
  confirmation_deadline_hours: number;
  order_admin_phone_1: string | null;
  order_admin_phone_2: string | null;
  order_admin_phone_3: string | null;
  social_instagram: string | null;
  social_tiktok: string | null;
  social_facebook: string | null;
  social_threads: string | null;
  social_youtube: string | null;
  social_other_url: string | null;
  maps_url: string | null;
  maps_embed_src: string | null;
  show_maps_on_receipt: boolean;
};

// Syarat & Ketentuan (migration 047) — TIDAK ikut PublicPage/
// PublicPageInput di atas sengaja: ditulis lewat RPC set_rental_terms
// terpisah (versi append-only), bukan lewat update public_pages biasa.
export type RentalTermsVersion = {
  id: string;
  content: string;
};

export type PaymentChangeLog = {
  created_at: string;
  changed_by: string | null;
  changed_by_email: string | null;
};

// Belum ada baris sama sekali sampai vendor pertama kali menyimpan lewat
// tab Etalase Online (business_id primary key, tidak dibuat otomatis saat
// signup) — beda dari useBusiness() yang baris businesses-nya sudah pasti
// ada sejak awal.
export function usePublicPage(businessId: string | null) {
  const [page, setPage] = useState<PublicPage | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!supabase || !businessId) {
      setPage(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    const { data } = await supabase
      .from('public_pages')
      .select(
        'business_id, published, slug, description, address, regency_id, district_id, operating_hours, public_phone, accept_online_orders, confirmation_message, pay_transfer_enabled, bank_accounts, pay_qris_enabled, qris_image_url, pay_cash_enabled, dp_mode, dp_value, confirmation_deadline_hours, current_terms_version_id, order_admin_phone_1, order_admin_phone_2, order_admin_phone_3, social_instagram, social_tiktok, social_facebook, social_threads, social_youtube, social_other_url, maps_url, maps_embed_src, show_maps_on_receipt',
      )
      .eq('business_id', businessId)
      .maybeSingle();

    setPage(data ?? null);
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Upsert manual (bukan .upsert()) supaya insert pertama kalinya jelas
  // menyertakan business_id (primary key), dan update sesudahnya tidak
  // perlu mengulang business_id di payload.
  async function savePublicPage(input: PublicPageInput) {
    if (!supabase || !businessId) return { error: 'Belum login' };

    const payload = { business_id: businessId, ...input };
    const { error } = page
      ? await supabase.from('public_pages').update(input).eq('business_id', businessId)
      : await supabase.from('public_pages').insert(payload);

    if (error) {
      // 23505 = unique_violation — satu-satunya constraint unik di tabel
      // ini adalah slug, jadi pesan generiknya aman diasumsikan soal itu.
      if (error.code === '23505') {
        return { error: `Slug "${input.slug}" sudah dipakai usaha lain, coba slug lain.` };
      }
      // 23514 = check_violation — Gelombang 2 (migration 082) menambah
      // CHECK constraint baru untuk sosmed/Maps yang bisa saja lolos
      // validasi frontend (mis. race kondisi form berbeda versi) dan
      // ditolak DB -- JANGAN PERNAH tampilkan error.message Postgres
      // mentah ("violates check constraint ..."), petakan ke kalimat
      // jelas menyebut field (publicPageErrors.ts).
      if (error.code === '23514') {
        return { error: mapPublicPageCheckViolation(error.message) };
      }
      console.error('usePublicPage savePublicPage', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }

    await refresh();
    return { error: null };
  }

  // Cek live sambil ketik (dipanggil debounced dari EtalaseOnlineScreen) —
  // lewat RPC is_slug_available() (migration 022), SECURITY DEFINER, karena
  // RLS public_pages cuma izinkan owner lihat baris miliknya sendiri: tanpa
  // RPC ini, slug yang dipakai business LAIN akan salah kelihatan
  // "tersedia" di sisi klien (baru ketahuan bentrok saat Simpan, lewat
  // unique constraint di savePublicPage() di atas — itu tetap jadi
  // penjaga utama, ini cuma feedback lebih awal).
  async function checkSlugAvailable(slug: string): Promise<{ available: boolean | null; error: string | null }> {
    if (!supabase || !businessId) return { available: null, error: 'Belum login' };
    const { data, error } = await supabase.rpc('is_slug_available', { p_slug: slug, p_business_id: businessId });
    if (error) {
      console.error('usePublicPage checkSlugAvailable', error);
      return { available: null, error: toFriendlyErrorMessage(error, 'load') };
    }
    return { available: data as boolean, error: null };
  }

  // Review -c1 (tahap 4, poin 5): pemberitahuan "info pembayaran terakhir
  // diubah oleh X" — public_page_payment_changes.changed_by cuma auth.uid()
  // (uuid), tidak ada kolom email di tabel itu sendiri (sengaja, lihat
  // migration 037, append-only lewat trigger). Email diambil lewat JOIN
  // CLIENT-SIDE ke business_members.email (snapshot, migration 010) —
  // tidak ada FK langsung changed_by->business_members buat PostgREST
  // embed otomatis, jadi dua query terpisah, bukan satu nested select.
  async function fetchLatestPaymentChange(): Promise<PaymentChangeLog | null> {
    if (!supabase || !businessId) return null;
    const { data: changeRow } = await supabase
      .from('public_page_payment_changes')
      .select('created_at, changed_by')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!changeRow) return null;

    let email: string | null = null;
    if (changeRow.changed_by) {
      const { data: memberRow } = await supabase
        .from('business_members')
        .select('email')
        .eq('business_id', businessId)
        .eq('user_id', changeRow.changed_by)
        .maybeSingle();
      email = memberRow?.email ?? null;
    }

    return { created_at: changeRow.created_at, changed_by: changeRow.changed_by, changed_by_email: email };
  }

  // Syarat & Ketentuan saat ini (migration 047) — dibaca terpisah dari
  // `page` (bukan kolom public_pages, cuma pointer-nya yang ada di
  // sana) lewat join manual ke rental_terms_versions (RLS select-only,
  // owner_select_own_rental_terms_versions). null kalau toko belum
  // pernah isi syarat (current_terms_version_id null).
  async function fetchCurrentTerms(): Promise<RentalTermsVersion | null> {
    if (!supabase || !businessId || !page?.current_terms_version_id) return null;
    const { data } = await supabase
      .from('rental_terms_versions')
      .select('id, content')
      .eq('id', page.current_terms_version_id)
      .maybeSingle();
    return data ?? null;
  }

  // Satu-satunya jalur tulis ke rental_terms_versions/
  // public_pages.current_terms_version_id — RPC set_rental_terms
  // (owner-only, bikin versi baru cuma kalau teks benar-benar berubah).
  async function saveRentalTerms(content: string): Promise<{ error: string | null }> {
    if (!supabase || !businessId) return { error: 'Belum login' };
    const { error } = await supabase.rpc('set_rental_terms', { p_business_id: businessId, p_content: content || null });
    if (error) {
      console.error('usePublicPage saveRentalTerms', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }
    await refresh();
    return { error: null };
  }

  return { page, loading, refresh, savePublicPage, checkSlugAvailable, fetchLatestPaymentChange, fetchCurrentTerms, saveRentalTerms };
}
