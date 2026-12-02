-- Barang Jual di Pesanan Online Etalase (Gelombang 4 bagian 1, brief
-- disetujui Andi 3 Des 2026, research/brief-barang-jual-pesanan-online-2026-12.md).
-- Barang jual NON-jasa bisa ditambahkan ke keranjang HANYA kalau sudah
-- ada minimal 1 alat sewa (alat satuan/paket) -- tidak divalidasi
-- terpisah di sini karena p_items (alat) SUDAH WAJIB non-kosong sejak
-- migration 037/065, jadi "ada alat sewa" otomatis true begitu
-- create_booking_request lolos validasi p_items yang sudah ada. Guard
-- eksplisit tetap ditambahkan (defense in depth, brief minta eksplisit).
-- Stok barang jual TIDAK ditahan saat pesanan masuk -- baru berkurang
-- saat Konfirmasi lewat jalur Catat Transaksi yang sudah ada
-- (apply_new_booking_sale_items/create_booking_atomic, TIDAK disentuh
-- migration ini sama sekali).

-- ----------------------------------------------------------------
-- 1. booking_request_sale_items -- pola PERSIS booking_request_items
--    (migration 037): snapshot nama+harga, SELECT-ONLY member, satu-
--    satunya jalur tulis adalah create_booking_request() di bawah.
-- ----------------------------------------------------------------
create table if not exists booking_request_sale_items (
  id                   uuid primary key default gen_random_uuid(),
  booking_request_id   uuid not null references booking_requests(id) on delete cascade,
  business_id          uuid not null references businesses(id),
  sale_item_id         uuid references sale_items(id),
  name                 text not null,
  price                numeric not null,
  quantity             int not null check (quantity >= 1 and quantity <= 10),
  subtotal             numeric not null
);

create index if not exists booking_request_sale_items_request_idx on booking_request_sale_items (booking_request_id);
create index if not exists booking_request_sale_items_business_idx on booking_request_sale_items (business_id);

alter table booking_request_sale_items enable row level security;

drop policy if exists members_select_booking_request_sale_items on booking_request_sale_items;
create policy members_select_booking_request_sale_items on booking_request_sale_items for select using (is_member_of(business_id));

-- ----------------------------------------------------------------
-- 2. create_booking_request -- signature TETAP SAMA untuk p_secret..
--    p_terms_version_id (13 argumen lama), tambah SATU parameter baru
--    p_sale_items jsonb default null sebagai argumen ke-14 (default
--    null supaya PostgREST tetap bisa menyambut panggilan lama 13-named-
--    argumen apa adanya, Etalase lama yang ter-cache browser pelanggan
--    tetap jalan persis seperti sebelum fitur ini). DROP KEDUA
--    signature (13-arg lama, 14-arg baru, idempoten) lalu CREATE --
--    BUKAN create or replace (pelajaran 073/077/085: menambah parameter
--    lewat create or replace mendaftarkan overload kedua, bikin
--    panggilan lama ambigu "function is not unique").
--
--    Badan fungsi disalin PERSIS dari migration 065 (redefinisi
--    TERAKHIR yang live -- diverifikasi tidak ada migration lain yang
--    menyentuh create_booking_request setelahnya, lihat komentar
--    migration 077), ditambah SATU blok validasi barang jual (sebelum
--    INSERT apa pun) dan SATU blok INSERT booking_request_sale_items
--    (setelah INSERT booking_request_items).
-- ----------------------------------------------------------------
drop function if exists create_booking_request(
  text, uuid, text, text, text, date, date, numeric, text, numeric, timestamptz, jsonb, uuid
);
drop function if exists create_booking_request(
  text, uuid, text, text, text, date, date, numeric, text, numeric, timestamptz, jsonb, uuid, jsonb
);

create function create_booking_request(
  p_secret text,
  p_business_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_note text,
  p_start_date date,
  p_end_date date,
  p_estimated_price numeric,
  p_payment_method text,
  p_dp_amount numeric,
  p_expires_at timestamptz,
  p_items jsonb,
  p_terms_version_id uuid default null,
  p_sale_items jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  expected_secret text;
  page record;
  biz record;
  new_id uuid;
  total_qty int;
  bad_item_count int;
  bad_bundle_count int;
  inconsistent_instance_count int;
  today_wib date;
  rental_days int;
  total_sale_qty int;
  bad_sale_item_count int;
  distinct_sale_item_count int;
begin
  select value into expected_secret from private_config where key = 'booking_request_secret';
  if expected_secret is null or p_secret is distinct from expected_secret then
    raise exception 'create_booking_request: secret tidak valid';
  end if;

  select * into page from public_pages where business_id = p_business_id;
  if page is null or page.published is not true or page.accept_online_orders is not true then
    raise exception 'create_booking_request: etalase/pesanan online tidak aktif untuk business ini';
  end if;

  if not business_is_writable(p_business_id) then
    raise exception 'create_booking_request: toko ini sedang tidak menerima pesanan baru';
  end if;

  if page.current_terms_version_id is not null
     and p_terms_version_id is distinct from page.current_terms_version_id then
    raise exception 'create_booking_request: syarat telah diperbarui';
  end if;

  select * into biz from businesses where id = p_business_id;
  if biz.rental_day_mode = 'per_malam' and p_start_date = p_end_date then
    raise exception 'create_booking_request: ambil dan kembali tidak boleh di hari yang sama';
  end if;

  rental_days := case when biz.rental_day_mode = 'per_malam'
    then (p_end_date - p_start_date)
    else (p_end_date - p_start_date) + 1
  end;

  if biz.min_rental_days is not null and rental_days < biz.min_rental_days then
    raise exception 'create_booking_request: minimal sewa % hari', biz.min_rental_days;
  end if;

  if biz.max_rental_days is not null and rental_days > biz.max_rental_days then
    raise exception 'create_booking_request: maksimal sewa % hari', biz.max_rental_days;
  end if;

  if p_payment_method is null or (
    (p_payment_method = 'transfer' and page.pay_transfer_enabled is not true) or
    (p_payment_method = 'qris' and page.pay_qris_enabled is not true) or
    (p_payment_method = 'cash' and page.pay_cash_enabled is not true)
  ) then
    raise exception 'create_booking_request: cara bayar tidak diaktifkan vendor ini';
  end if;

  today_wib := (now() at time zone coalesce(biz.timezone, 'Asia/Jakarta'))::date;
  if p_start_date < today_wib then
    raise exception 'create_booking_request: tanggal ambil sudah lewat';
  end if;

  if p_expires_at <= now() or p_expires_at > now() + interval '7 days' then
    raise exception 'create_booking_request: expires_at di luar rentang wajar';
  end if;

  if char_length(p_customer_name) < 1 or char_length(p_customer_name) > 100
     or char_length(p_customer_phone) < 1 or char_length(p_customer_phone) > 30
     or (p_note is not null and char_length(p_note) > 500) then
    raise exception 'create_booking_request: panjang field tidak valid';
  end if;

  if jsonb_array_length(p_items) = 0 then
    raise exception 'create_booking_request: minimal satu alat';
  end if;

  select coalesce(sum((elem->>'quantity')::int), 0) into total_qty
  from jsonb_array_elements(p_items) as elem;
  if total_qty < 1 or total_qty > 20 then
    raise exception 'create_booking_request: total jumlah alat di luar batas (1-20)';
  end if;

  select count(*) into bad_item_count
  from jsonb_array_elements(p_items) as elem
  where not exists (
    select 1 from items i
    where i.id = (elem->>'item_id')::uuid
      and i.business_id = p_business_id
      and i.deactivated_at is null
  ) or (elem->>'quantity')::int < 1 or (elem->>'quantity')::int > 20;
  if bad_item_count > 0 then
    raise exception 'create_booking_request: ada alat tidak valid/tidak aktif/qty di luar batas';
  end if;

  select count(*) into bad_bundle_count
  from jsonb_array_elements(p_items) as elem
  where elem ? 'bundle_id'
    and elem->>'bundle_id' is not null
    and not exists (
      select 1 from bundles bn
      where bn.id = (elem->>'bundle_id')::uuid
        and bn.business_id = p_business_id
    );
  if bad_bundle_count > 0 then
    raise exception 'create_booking_request: ada paket yang tidak valid/bukan milik usaha ini';
  end if;

  select count(*) into inconsistent_instance_count
  from (
    select elem->>'bundle_instance_id' as instance_id,
           count(distinct elem->>'bundle_id') as distinct_bundle_ids,
           count(distinct elem->>'bundle_name') as distinct_names,
           count(distinct elem->>'bundle_quantity') as distinct_qtys
    from jsonb_array_elements(p_items) as elem
    where elem ? 'bundle_instance_id' and elem->>'bundle_instance_id' is not null
    group by elem->>'bundle_instance_id'
  ) grouped
  where distinct_bundle_ids > 1 or distinct_names > 1 or distinct_qtys > 1;
  if inconsistent_instance_count > 0 then
    raise exception 'create_booking_request: komposisi paket tidak konsisten';
  end if;

  -- Barang Jual di Pesanan Online (migration 089) -- validasi DI DALAM
  -- transaksi yang sama, SEBELUM insert apa pun. "Ada alat sewa" sudah
  -- otomatis true di titik ini (p_items lolos cek non-kosong di atas) --
  -- guard eksplisit di bawah murni defense in depth, tidak pernah
  -- sungguhan false kalau sampai sini, tapi tetap ditegakkan sesuai
  -- permintaan brief.
  if p_sale_items is not null and jsonb_array_length(p_sale_items) > 0 then
    if total_qty < 1 then
      raise exception 'create_booking_request: barang jual tidak bisa dipesan tanpa alat sewa';
    end if;

    if jsonb_array_length(p_sale_items) > 10 then
      raise exception 'create_booking_request: maksimal 10 baris barang jual per pesanan';
    end if;

    select coalesce(sum((elem->>'quantity')::int), 0) into total_sale_qty
    from jsonb_array_elements(p_sale_items) as elem;
    if total_sale_qty < 1 or total_sale_qty > 10 then
      raise exception 'create_booking_request: total jumlah barang jual di luar batas (1-10)';
    end if;

    select count(*) into bad_sale_item_count
    from jsonb_array_elements(p_sale_items) as elem
    where not exists (
      select 1 from sale_items si
      where si.id = (elem->>'sale_item_id')::uuid
        and si.business_id = p_business_id
        and si.deactivated_at is null
        and si.is_service = false
    ) or (elem->>'quantity')::int < 1 or (elem->>'quantity')::int > 10;
    if bad_sale_item_count > 0 then
      raise exception 'create_booking_request: ada barang jual tidak valid/tidak aktif/jasa/qty di luar batas';
    end if;

    select count(distinct elem->>'sale_item_id') into distinct_sale_item_count
    from jsonb_array_elements(p_sale_items) as elem;
    if distinct_sale_item_count <> jsonb_array_length(p_sale_items) then
      raise exception 'create_booking_request: ada barang jual duplikat';
    end if;
  end if;

  insert into booking_requests (
    business_id, customer_name, customer_phone, note, start_date, end_date,
    estimated_price, payment_method, dp_amount, expires_at,
    terms_version_id, terms_accepted_at
  ) values (
    p_business_id, p_customer_name, p_customer_phone, p_note, p_start_date, p_end_date,
    p_estimated_price, p_payment_method, p_dp_amount, p_expires_at,
    page.current_terms_version_id,
    case when page.current_terms_version_id is not null then now() else null end
  )
  returning id into new_id;

  insert into booking_request_items (
    booking_request_id, item_id, quantity,
    bundle_id, bundle_instance_id, bundle_name, bundle_quantity
  )
  select
    new_id,
    (elem->>'item_id')::uuid,
    (elem->>'quantity')::int,
    nullif(elem->>'bundle_id', '')::uuid,
    nullif(elem->>'bundle_instance_id', '')::uuid,
    elem->>'bundle_name',
    nullif(elem->>'bundle_quantity', '')::int
  from jsonb_array_elements(p_items) as elem;

  if p_sale_items is not null and jsonb_array_length(p_sale_items) > 0 then
    insert into booking_request_sale_items (booking_request_id, business_id, sale_item_id, name, price, quantity, subtotal)
    select new_id, p_business_id, si.id, si.name, si.price, (elem->>'quantity')::int, si.price * (elem->>'quantity')::int
    from jsonb_array_elements(p_sale_items) as elem
    join sale_items si on si.id = (elem->>'sale_item_id')::uuid;
  end if;

  return new_id;
end;
$$;

revoke all on function create_booking_request(
  text, uuid, text, text, text, date, date, numeric, text, numeric, timestamptz, jsonb, uuid, jsonb
) from public, authenticated;
grant execute on function create_booking_request(
  text, uuid, text, text, text, date, date, numeric, text, numeric, timestamptz, jsonb, uuid, jsonb
) to anon;

-- ----------------------------------------------------------------
-- 3. get_booking_request_status -- tambah key 'sale_items' saja. Return
--    type TETAP json (bukan RETURNS TABLE), jadi CREATE OR REPLACE aman
--    tanpa risiko overload -- field lama + grant (anon) dipertahankan
--    persis (curl anon diff-key sebelum/sesudah dijalankan Andi).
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
