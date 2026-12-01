-- Gelombang 2, Bagian A (Media sosial) + B (Google Maps + footer) +
-- D (Barang Jual di Etalase, Tahap 1 — katalog saja)
-- (brief 1 Des 2026, research/brief-gelombang-2-sosmed-maps-denda-
-- barangjual-2026-12.md + research/catatan-keputusan-gelombang-2-2026-12.md)
--
-- Bagian C (denda "Atur sendiri") TERPISAH di migration 083 (lebih
-- berisiko, butuh sign-off rumus sendiri -- keputusan koordinator).
--
-- Idempoten: seluruh statement di sini aman dijalankan ulang.

-- ----------------------------------------------------------------
-- A. Media sosial -- kolom FLAT (bukan jsonb), owner-only lewat RLS
--    public_pages yang SUDAH ADA sejak migration 019 (seluruh tabel
--    owner-only via is_owner_of(), tidak perlu policy baru).
--
--    PENTING (koreksi koordinator 1 Des 2026): EtalaseOnlineScreen.tsx
--    menulis LANGSUNG ke Supabase lewat usePublicPage.ts
--    (`supabase.from('public_pages').update(...)`), BUKAN lewat Express
--    -- jadi "validasi server-side" di brief TIDAK PUNYA ARTI di Express
--    (tidak ada endpoint yang dilewati), CHECK constraint DB di bawah
--    ini adalah SATU-SATUNYA penegak sungguhan. Frontend tetap
--    menormalisasi untuk UX (pesan error lebih awal/jelas), tapi bukan
--    pengaman keamanan.
-- ----------------------------------------------------------------
alter table public_pages add column if not exists social_instagram text;
alter table public_pages add column if not exists social_tiktok text;
alter table public_pages add column if not exists social_facebook text;
alter table public_pages add column if not exists social_threads text;
alter table public_pages add column if not exists social_youtube text;
alter table public_pages add column if not exists social_other_url text;

-- Username platform: huruf/angka/titik/underscore/strip saja, 1-50
-- karakter. NULL (belum diisi) selalu lolos. Dipakai utuh di kolom
-- lain yang sama bentuknya (bukan khusus sosmed) lewat IMMUTABLE
-- function supaya bisa dipakai di CHECK constraint.
create or replace function is_valid_social_username(v text)
returns boolean
language sql
immutable
as $$
  select v is null or v ~ '^[A-Za-z0-9._-]{1,50}$'
$$;

-- Teks bebas yang diizinkan jadi bagian URL (social_other_url/maps_url/
-- maps_embed_src) -- tolak spasi (termasuk newline/tab) dan karakter
-- yang bisa dipakai memecah keluar dari atribut HTML/konteks lain
-- (< > " '), terlepas dari escapeHtml() yang SUDAH ADA di titik
-- render (pertahanan berlapis, bukan pengganti escapeHtml).
create or replace function is_safe_url_text(v text)
returns boolean
language sql
immutable
as $$
  select v is null or (
    v !~ '\s'
    and position('<' in v) = 0
    and position('>' in v) = 0
    and position('''' in v) = 0
    and position('"' in v) = 0
  )
$$;

-- Fungsi plain LANGUAGE sql IMMUTABLE, tanpa SECURITY DEFINER, murni
-- baca nilai yang dikirim writer sendiri (tidak membuka akses ke data
-- lain apa pun) -- revoke dari public lalu grant eksplisit ke
-- authenticated (satu-satunya role yang bisa menulis public_pages,
-- lewat RLS owner-only) supaya tetap minimal, bukan karena ada risiko
-- nyata kalau dibiarkan default.
revoke all on function is_valid_social_username(text) from public;
grant execute on function is_valid_social_username(text) to authenticated;
revoke all on function is_safe_url_text(text) from public;
grant execute on function is_safe_url_text(text) to authenticated;

alter table public_pages drop constraint if exists public_pages_social_instagram_check;
alter table public_pages add constraint public_pages_social_instagram_check
  check (is_valid_social_username(social_instagram));
alter table public_pages drop constraint if exists public_pages_social_tiktok_check;
alter table public_pages add constraint public_pages_social_tiktok_check
  check (is_valid_social_username(social_tiktok));
alter table public_pages drop constraint if exists public_pages_social_facebook_check;
alter table public_pages add constraint public_pages_social_facebook_check
  check (is_valid_social_username(social_facebook));
alter table public_pages drop constraint if exists public_pages_social_threads_check;
alter table public_pages add constraint public_pages_social_threads_check
  check (is_valid_social_username(social_threads));
alter table public_pages drop constraint if exists public_pages_social_youtube_check;
alter table public_pages add constraint public_pages_social_youtube_check
  check (is_valid_social_username(social_youtube));

alter table public_pages drop constraint if exists public_pages_social_other_url_check;
alter table public_pages add constraint public_pages_social_other_url_check
  check (social_other_url is null or (social_other_url ~ '^https://' and is_safe_url_text(social_other_url)));

-- ----------------------------------------------------------------
-- B. Google Maps -- maps_url (tombol "Buka di Google Maps", dipakai di
--    Etalase/status pesanan/Nota opsional), maps_embed_src (HANYA src
--    hasil ekstraksi dari HTML "Sematkan peta" yang ditempel -- HTML
--    mentah TIDAK PERNAH disimpan, ekstraksi+validasi terjadi di
--    frontend/backend lib sebelum sampai sini, kolom ini sudah berisi
--    string src final), show_maps_on_receipt (toggle Nota, default
--    mati).
-- ----------------------------------------------------------------
alter table public_pages add column if not exists maps_url text;
alter table public_pages add column if not exists maps_embed_src text;
alter table public_pages add column if not exists show_maps_on_receipt boolean not null default false;

alter table public_pages drop constraint if exists public_pages_maps_url_check;
alter table public_pages add constraint public_pages_maps_url_check
  check (
    maps_url is null or (
      maps_url ~ '^https://(maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.)?google\.com)/'
      and is_safe_url_text(maps_url)
    )
  );

alter table public_pages drop constraint if exists public_pages_maps_embed_src_check;
alter table public_pages add constraint public_pages_maps_embed_src_check
  check (
    maps_embed_src is null or (
      maps_embed_src ~ '^https://www\.google\.com/maps/embed\?'
      and is_safe_url_text(maps_embed_src)
    )
  );

-- ----------------------------------------------------------------
-- 1. get_public_page -- tambah 8 key Bagian A+B (sosmed + maps) dan 1
--    key Bagian D (sale_items). Field lama (termasuk 'bundles' dari
--    migration 065) TIDAK berubah -- diverifikasi curl anon diff-key
--    sebelum/sesudah migration ini dijalankan.
-- ----------------------------------------------------------------
create or replace function get_public_page(p_slug text)
returns json
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  result json;
begin
  select json_build_object(
    'business_name', b.name,
    'logo_url', b.logo_url,
    'description', pp.description,
    'address', pp.address,
    'regency_name', r.name,
    'district_name', d.name,
    'timezone', b.timezone,
    'operating_hours', pp.operating_hours,
    'public_phone', pp.public_phone,
    'writable', business_is_writable(pp.business_id),
    'terms_content', rtv.content,
    'terms_version_id', pp.current_terms_version_id,
    'return_deadline_time', b.return_deadline_time,
    'return_deadline_next_day', b.return_deadline_next_day,
    'social_instagram', pp.social_instagram,
    'social_tiktok', pp.social_tiktok,
    'social_facebook', pp.social_facebook,
    'social_threads', pp.social_threads,
    'social_youtube', pp.social_youtube,
    'social_other_url', pp.social_other_url,
    'maps_url', pp.maps_url,
    'maps_embed_src', pp.maps_embed_src,
    'show_maps_on_receipt', pp.show_maps_on_receipt,
    'items', (
      select coalesce(json_agg(
        json_build_object(
          'id', i.id,
          'name', i.name,
          'category', i.category,
          'price_per_day', i.price_per_day,
          'day2_rate', i.day2_rate,
          'day3_rate', i.day3_rate,
          'day4_rate', i.day4_rate,
          'day5_rate', i.day5_rate,
          'extra_day_rate', i.extra_day_rate,
          'image_url', i.image_url,
          'variant', i.variant,
          'size', i.size,
          'color', i.color
        )
        order by i.name
      ), '[]'::json)
      from items i
      where i.business_id = pp.business_id
        and i.deactivated_at is null
    ),
    'bundles', (
      select coalesce(json_agg(
        json_build_object(
          'id', bn.id,
          'name', bn.name,
          'image_url', bn.image_url,
          'description', bn.description,
          'category', bn.category,
          'pricing_mode', bn.pricing_mode,
          'price_per_day', bn.price_per_day,
          'day2_rate', bn.day2_rate,
          'day3_rate', bn.day3_rate,
          'day4_rate', bn.day4_rate,
          'day5_rate', bn.day5_rate,
          'extra_day_rate', bn.extra_day_rate,
          'discount_type', bn.discount_type,
          'discount_value', bn.discount_value,
          'components', (
            select coalesce(json_agg(
              json_build_object(
                'item_id', bi.item_id,
                'quantity', bi.quantity,
                'name', ci.name,
                'image_url', ci.image_url,
                'price_per_day', ci.price_per_day,
                'day2_rate', ci.day2_rate,
                'day3_rate', ci.day3_rate,
                'day4_rate', ci.day4_rate,
                'day5_rate', ci.day5_rate,
                'extra_day_rate', ci.extra_day_rate
              )
              order by bi.item_id
            ), '[]'::json)
            from bundle_items bi
            join items ci on ci.id = bi.item_id
            where bi.bundle_id = bn.id
          )
        )
        order by bn.name
      ), '[]'::json)
      from bundles bn
      where bn.business_id = pp.business_id
        and bn.deactivated_at is null
        and not exists (
          select 1 from bundle_items bi2
          join items ci2 on ci2.id = bi2.item_id
          where bi2.bundle_id = bn.id
            and ci2.deactivated_at is not null
        )
    ),
    -- Bagian D (brief Gelombang 2) -- barang jual AKTIF saja, katalog
    -- murni (TANPA keranjang/tombol Pilih, lihat Express/frontend).
    -- `stock` SENGAJA null untuk jasa (is_service=true) -- jasa tidak
    -- punya konsep stok sama sekali, bukan "stok 0 selalu tersedia".
    'sale_items', (
      select coalesce(json_agg(
        json_build_object(
          'id', si.id,
          'name', si.name,
          'price', si.price,
          'image_url', si.image_url,
          'is_service', si.is_service,
          'in_stock', (si.is_service or si.stock > 0),
          'stock', case when si.is_service then null else si.stock end
        )
        order by si.name
      ), '[]'::json)
      from sale_items si
      where si.business_id = pp.business_id
        and si.deactivated_at is null
    )
  )
  into result
  from public_pages pp
  join businesses b on b.id = pp.business_id
  left join regencies r on r.id = pp.regency_id
  left join districts d on d.id = pp.district_id
  left join rental_terms_versions rtv on rtv.id = pp.current_terms_version_id
  where pp.slug = p_slug
    and pp.published = true;

  return result;
end;
$$;

grant execute on function get_public_page(text) to anon, authenticated;

-- ----------------------------------------------------------------
-- 2. get_booking_request_status -- tambah key 'maps_url' saja (sosmed
--    tidak relevan di halaman status pesanan). Field lama utuh.
-- ----------------------------------------------------------------
create or replace function get_booking_request_status(p_token uuid)
returns json
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  result json;
begin
  select json_build_object(
    'status', case when br.status = 'menunggu' and br.expires_at <= now() then 'kedaluwarsa' else br.status end,
    'order_code', upper(left(br.id::text, 6)),
    'customer_name', br.customer_name,
    'start_date', br.start_date,
    'end_date', br.end_date,
    'estimated_price', br.estimated_price,
    'payment_method', br.payment_method,
    'dp_amount', br.dp_amount,
    'rejection_reason', br.rejection_reason,
    'expires_at', br.expires_at,
    'business_name', b.name,
    'timezone', b.timezone,
    'logo_url', b.logo_url,
    'public_phone', pp.public_phone,
    'slug', pp.slug,
    'order_admin_phone_1', coalesce(pp.order_admin_phone_1, pp.public_phone),
    'order_admin_phone_2', pp.order_admin_phone_2,
    'order_admin_phone_3', pp.order_admin_phone_3,
    'confirmation_message', pp.confirmation_message,
    'accepted_terms_content', rtv.content,
    'payment_snapshot', case when br.status = 'dikonfirmasi' then br.payment_snapshot else null end,
    'return_deadline_time', b.return_deadline_time,
    'return_deadline_next_day', b.return_deadline_next_day,
    'maps_url', pp.maps_url,
    'items', (
      select coalesce(json_agg(
        json_build_object(
          'name', i.name,
          'quantity', bri.quantity,
          'bundle_name', bri.bundle_name,
          'bundle_instance_id', bri.bundle_instance_id,
          'bundle_quantity', bri.bundle_quantity
        )
      ), '[]'::json)
      from booking_request_items bri
      join items i on i.id = bri.item_id
      where bri.booking_request_id = br.id
    )
  )
  into result
  from booking_requests br
  join businesses b on b.id = br.business_id
  left join public_pages pp on pp.business_id = br.business_id
  left join rental_terms_versions rtv on rtv.id = br.terms_version_id
  where br.confirmation_token = p_token;

  return result; -- null kalau token tidak ada — caller balikin 404
end;
$$;

revoke all on function get_booking_request_status(uuid) from public;
revoke all on function get_booking_request_status(uuid) from authenticated;
grant execute on function get_booking_request_status(uuid) to anon;
