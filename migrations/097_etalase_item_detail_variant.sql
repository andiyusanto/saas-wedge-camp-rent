-- Kalender varian/ukuran/warna, Bagian C Etalase (brief 24 Des 2026,
-- FREEZE EXCEPTION, disetujui Andi) -- items.variant/size/color
-- (migration 015) sudah tampil di Kalender Ketersediaan, Catat Transaksi,
-- Transaksi Aktif, struk, Laporan, dan katalog alat satuan di Etalase
-- (get_public_page sudah mengirim ini sejak migration 082), tapi BELUM
-- untuk: (a) komponen di dalam kartu Paket Etalase, dan (b) alat di
-- halaman status pesanan pelanggan.
--
-- HANYA MENAMBAH 3 key (variant/size/color) ke dua json_build_object
-- yang relevan -- field lama, return type (json, bukan RETURNS TABLE
-- di keduanya -- aman tanpa risiko overload, CREATE OR REPLACE biasa),
-- grant, revoke SAMA PERSIS seperti definisi terakhir. Badan fungsi
-- disalin dari definisi terakhir yang SEBENARNYA (dicek dulu tidak ada
-- migration lebih baru yang menyentuh kedua fungsi ini):
--   - get_public_page: migrations/082_sosmed_maps_barangjual_etalase.sql
--   - get_booking_request_status: migrations/089_barangjual_pesanan_online.sql
-- Nilai live dari items lewat join (BUKAN snapshot) -- items tidak
-- pernah di-hard-delete (cuma deactivated_at), jadi join INNER yang
-- sudah ada untuk `name` di kedua fungsi ini TIDAK PERNAH membuat baris
-- hilang; alat nonaktif tetap tampil dengan variant/size/color apa
-- adanya (sama seperti `name`-nya sendiri tidak hilang kalau nonaktif).

-- ----------------------------------------------------------------
-- 1. get_public_page -- tambah variant/size/color ke KOMPONEN paket
--    saja (top-level items sudah mengirim ini sejak migration 082).
--    Diff dari migration 082: cuma 3 baris ditambahkan di dalam
--    json_build_object komponen bundle, tidak ada yang lain berubah.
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
                'extra_day_rate', ci.extra_day_rate,
                'variant', ci.variant,
                'size', ci.size,
                'color', ci.color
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
-- 2. get_booking_request_status -- tambah variant/size/color ke tiap
--    baris 'items' (alat satuan maupun komponen paket yang sudah
--    dipecah jadi baris per komponen di booking_request_items, lihat
--    migration 065). Diff dari migration 089: cuma 3 baris ditambahkan
--    di dalam json_build_object items, tidak ada yang lain berubah.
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
          'variant', i.variant,
          'size', i.size,
          'color', i.color,
          'quantity', bri.quantity,
          'bundle_name', bri.bundle_name,
          'bundle_instance_id', bri.bundle_instance_id,
          'bundle_quantity', bri.bundle_quantity
        )
      ), '[]'::json)
      from booking_request_items bri
      join items i on i.id = bri.item_id
      where bri.booking_request_id = br.id
    ),
    'sale_items', (
      select coalesce(json_agg(
        json_build_object(
          'name', brsi.name,
          'price', brsi.price,
          'quantity', brsi.quantity,
          'subtotal', brsi.subtotal
        )
        order by brsi.name
      ), '[]'::json)
      from booking_request_sale_items brsi
      where brsi.booking_request_id = br.id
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

revoke all on function get_booking_request_status(uuid) from public, authenticated;
grant execute on function get_booking_request_status(uuid) to anon;
