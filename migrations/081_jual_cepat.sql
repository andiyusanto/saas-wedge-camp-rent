-- Jual Cepat + Jasa tanpa stok (brief 1 Des 2026,
-- research/brief-jual-cepat-2026-12.md) -- Sewainaja.yk/Campease/RINTIS:
-- penjualan barang/jasa TANPA sewa alat (mis. "refill gas"), terpisah
-- dari transaksi sewa. Aturan "transaksi sewa minimal 1 alat" di
-- POST /bookings TIDAK diubah sama sekali.
--
-- Pola persis migration 066/067/070 -- idempoten, aman dijalankan ulang.

-- ----------------------------------------------------------------
-- 0. sale_items.is_service -- barang jual yang TIDAK punya stok (mis.
--    "Jasa Cuci Tenda"): tidak pernah dikurangi/dikembalikan, tidak
--    pernah "habis", tidak memicu peringatan stok menipis. Default
--    false -- baris lama (semua barang fisik existing) tidak berubah
--    perilakunya.
-- ----------------------------------------------------------------
alter table sale_items add column if not exists is_service boolean not null default false;

-- ----------------------------------------------------------------
-- 1. Tabel sales + sale_lines -- pola PERSIS bookings/booking_sale_items
--    (append-only utk riwayat, penjualan Jasa Cuci Tenda dkk ikut masuk
--    sini saat dijual lewat Jual Cepat, BUKAN lewat booking sewa).
-- ----------------------------------------------------------------
create table if not exists sales (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references businesses(id) on delete cascade,
  sale_number      text not null,
  customer_id      uuid references customers(id) on delete set null,
  customer_name    text,
  payment_method   text not null check (payment_method in ('tunai', 'transfer', 'qris')),
  total_price      numeric not null check (total_price >= 0),
  status           text not null default 'selesai' check (status in ('selesai', 'dibatalkan')),
  cancel_reason    text,
  cancelled_at     timestamptz,
  cancelled_by     uuid references auth.users(id),
  created_by       uuid references auth.users(id),
  created_by_name  text,
  created_at       timestamptz not null default now()
);

create index if not exists sales_business_id_idx on sales (business_id);
create index if not exists sales_business_id_created_at_idx on sales (business_id, created_at);
create index if not exists sales_customer_id_idx on sales (customer_id);

-- Unik per business+nomor -- defense in depth SELAIN advisory lock di
-- generate_sale_number_sql() (koreksi koordinator poin 2): kalaupun ada
-- celah lock yang terlewat, baris kedua dengan nomor sama akan ditolak
-- DB alih-alih diam-diam tersimpan dobel.
create unique index if not exists sales_business_id_sale_number_key on sales (business_id, sale_number);

create table if not exists sale_lines (
  id                 uuid primary key default gen_random_uuid(),
  sale_id            uuid not null references sales(id) on delete cascade,
  sale_item_id       uuid references sale_items(id),
  business_id        uuid not null references businesses(id) on delete cascade,
  name               text not null,
  price_at_sale      numeric not null,
  quantity           int not null check (quantity >= 1),
  subtotal           numeric not null,
  stock_restored_at  timestamptz
);

create index if not exists sale_lines_sale_id_idx on sale_lines (sale_id);
create index if not exists sale_lines_sale_item_id_idx on sale_lines (sale_item_id);

alter table sales enable row level security;
alter table sale_lines enable row level security;

-- SELECT-ONLY untuk member -- satu-satunya jalur tulis adalah RPC
-- SECURITY DEFINER di bawah (pola booking_sale_items 066).
drop policy if exists members_select_sales on sales;
create policy members_select_sales on sales for select using (is_member_of(business_id));
drop policy if exists members_select_sale_lines on sale_lines;
create policy members_select_sale_lines on sale_lines for select using (is_member_of(business_id));

-- ----------------------------------------------------------------
-- 2. generate_sale_number_sql -- format JL-YYYYMMDD-NN, urutan per
--    business per hari zona rental. INTERNAL (tidak di-grant ke
--    siapa pun) -- pola PERSIS generate_booking_number_sql (migration
--    070). Keunikan dijamin DUA lapis (koreksi koordinator poin 2):
--    advisory lock per business di create_quick_sale() SEBELUM fungsi
--    ini dipanggil (serialize penjualan dalam business yang sama,
--    sama seperti create_booking_atomic menyerialkan booking), DAN
--    unique index (business_id, sale_number) di atas sebagai jaring
--    pengaman kalau ada jalur lain yang lupa mengunci.
-- ----------------------------------------------------------------
create or replace function generate_sale_number_sql(p_business_id uuid, p_timezone text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date;
  v_count int;
begin
  v_today := (now() at time zone coalesce(p_timezone, 'Asia/Jakarta'))::date;
  select count(*) into v_count
    from sales
    where business_id = p_business_id
      and (created_at at time zone coalesce(p_timezone, 'Asia/Jakarta'))::date = v_today;
  -- Review koordinator: lpad(...,2,'0') MEMOTONG (bukan melebarkan)
  -- string >2 karakter -- penjualan ke-100 dalam sehari akan jadi '10'
  -- (3 karakter dipotong jadi 2), bentrok unique index dengan nomor
  -- ke-10. Pakai lebar penuh begitu sudah >=100 (temuan sama berlaku
  -- untuk generate_booking_number_sql 070, TIDAK diubah di sini --
  -- dicatat terpisah, bukan scope migration ini).
  return 'JL-' || to_char(v_today, 'YYYYMMDD') || '-' ||
    (case when v_count + 1 < 100 then lpad((v_count + 1)::text, 2, '0') else (v_count + 1)::text end);
end;
$$;

revoke all on function generate_sale_number_sql(uuid, text) from public, anon, authenticated;

-- ----------------------------------------------------------------
-- 3. create_quick_sale -- atomik, member + business_is_writable
--    (penjualan baru = "kerja baru", pola items/sale_items, BUKAN
--    "menyelesaikan transaksi berjalan" seperti pickup/return/cancel).
--    Harga dibaca dari KATALOG SAAT INI di dalam RPC -- TIDAK ADA
--    override harga di v1 (brief eksplisit), payload klien untuk
--    harga diabaikan sepenuhnya. p_created_by_name DIKIRIM Express
--    (nama dari business_members, pola add_booking_payment 067) --
--    BUKAN dibaca dari auth.users.email di dalam RPC (review
--    koordinator: email staf tidak boleh tampil di struk/Riwayat).
-- ----------------------------------------------------------------
create or replace function create_quick_sale(
  p_business_id uuid,
  p_items jsonb,
  p_payment_method text,
  p_created_by_name text,
  p_customer_id uuid default null,
  p_customer_name text default null
)
returns sales
language plpgsql
security definer
set search_path = public
as $$
declare
  v_biz record;
  v_sale sales;
  v_insufficient text;
  v_total numeric;
begin
  if not is_member_of(p_business_id) then
    raise exception 'create_quick_sale: tidak berhak';
  end if;

  if not business_is_writable(p_business_id) then
    raise exception 'create_quick_sale: akun ini hanya-baca';
  end if;

  -- Penjualan baru diserialkan per business -- kunci yang SAMA dipakai
  -- create_booking_atomic (hashtext nama/kolom berbeda, jadi tidak
  -- saling memblokir), cukup untuk menjamin generate_sale_number_sql()
  -- di bawah tidak pernah menghasilkan nomor yang sama dua kali untuk
  -- business ini, dan supaya lock sale_items di bawah konsisten dengan
  -- RPC lain yang menyentuh stok barang jual yang sama.
  perform pg_advisory_xact_lock(hashtext('quick_sale:' || p_business_id::text));

  select timezone into v_biz from businesses where id = p_business_id;

  if p_payment_method not in ('tunai', 'transfer', 'qris') then
    raise exception 'create_quick_sale: cara bayar tidak valid';
  end if;

  if p_items is null or jsonb_typeof(p_items) != 'array' or jsonb_array_length(p_items) < 1 then
    raise exception 'create_quick_sale: minimal satu barang/jasa';
  end if;

  if p_customer_id is not null and not exists (
    select 1 from customers where id = p_customer_id and business_id = p_business_id
  ) then
    raise exception 'create_quick_sale: pelanggan bukan milik usaha ini';
  end if;

  -- Duplikat sale_item_id dalam satu payload -- tolak eksplisit (pola
  -- apply_new_booking_sale_items 066, alasan sama: cek stok per-baris
  -- akan lolos padahal totalnya bisa melebihi stok).
  if (select count(*) from jsonb_array_elements(p_items)) <>
     (select count(distinct x->>'sale_item_id') from jsonb_array_elements(p_items) as x) then
    raise exception 'create_quick_sale: ada sale_item_id duplikat dalam satu permintaan';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
    left join sale_items si on si.id = x.sale_item_id and si.business_id = p_business_id
    where x.sale_item_id is null
       or x.quantity is null
       or x.quantity < 1
       or si.id is null
       or si.deactivated_at is not null
  ) then
    raise exception 'create_quick_sale: ada barang/jasa yang tidak valid/bukan milik usaha ini/nonaktif';
  end if;

  -- Lock SEMUA baris sale_items terkait dulu (diurutkan id --
  -- deterministik, pola apply_new_booking_sale_items), baru cek stok.
  -- Baris is_service dilewati SELURUHNYA dari pengecekan stok (brief
  -- bagian A.3 -- jasa tidak pernah "habis").
  perform 1 from sale_items where id in (
    select (x->>'sale_item_id')::uuid from jsonb_array_elements(p_items) as x
  ) order by id for update;

  select string_agg(si.name, ', ')
  into v_insufficient
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  join sale_items si on si.id = x.sale_item_id
  where si.is_service = false and si.stock < x.quantity;

  if v_insufficient is not null then
    raise exception 'create_quick_sale: stok tidak cukup untuk: %', v_insufficient;
  end if;

  update sale_items si
  set stock = si.stock - x.quantity
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  where si.id = x.sale_item_id and si.is_service = false;

  select coalesce(sum(si.price * x.quantity), 0)
  into v_total
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  join sale_items si on si.id = x.sale_item_id;

  insert into sales (business_id, sale_number, customer_id, customer_name, payment_method, total_price, created_by, created_by_name)
  values (
    p_business_id,
    generate_sale_number_sql(p_business_id, v_biz.timezone),
    p_customer_id,
    nullif(trim(coalesce(p_customer_name, '')), ''),
    p_payment_method,
    v_total,
    auth.uid(),
    nullif(trim(coalesce(p_created_by_name, '')), '')
  )
  returning * into v_sale;

  insert into sale_lines (sale_id, sale_item_id, business_id, name, price_at_sale, quantity, subtotal)
  select
    v_sale.id,
    x.sale_item_id,
    p_business_id,
    si.name,
    si.price,
    x.quantity,
    si.price * x.quantity
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  join sale_items si on si.id = x.sale_item_id;

  return v_sale;
end;
$$;

revoke all on function create_quick_sale(uuid, jsonb, text, text, uuid, text) from public, anon;
grant execute on function create_quick_sale(uuid, jsonb, text, text, uuid, text) to authenticated;

-- ----------------------------------------------------------------
-- 4. cancel_quick_sale -- owner-only, alasan wajib, status harus
--    'selesai'. Restore stok baris non-jasa idempoten lewat
--    stock_restored_at (pola restore_sale_item_stock_for_booking 066).
--    TIDAK dicek business_is_writable (pola 044/067 -- membatalkan
--    dianggap "menyelesaikan", bukan "kerja baru").
-- ----------------------------------------------------------------
create or replace function cancel_quick_sale(p_sale_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale record;
begin
  select id, business_id, status into v_sale from sales where id = p_sale_id for update;

  if v_sale is null then
    raise exception 'cancel_quick_sale: penjualan tidak ditemukan';
  end if;

  if not is_owner_of(v_sale.business_id) then
    raise exception 'cancel_quick_sale: hanya owner yang bisa membatalkan';
  end if;

  if p_reason is null or trim(p_reason) = '' then
    raise exception 'cancel_quick_sale: alasan wajib diisi';
  end if;

  if v_sale.status != 'selesai' then
    raise exception 'cancel_quick_sale: penjualan ini sudah %, tidak bisa dibatalkan lagi', v_sale.status;
  end if;

  perform 1 from sale_items where id in (
    select sale_item_id from sale_lines
    where sale_id = p_sale_id and stock_restored_at is null
  ) order by id for update;

  update sale_items si
  set stock = si.stock + sl.quantity
  from sale_lines sl
  where sl.sale_id = p_sale_id
    and sl.stock_restored_at is null
    and si.id = sl.sale_item_id
    and si.is_service = false;

  update sale_lines
  set stock_restored_at = now()
  where sale_id = p_sale_id and stock_restored_at is null;

  update sales
  set status = 'dibatalkan', cancel_reason = p_reason, cancelled_at = now(), cancelled_by = auth.uid()
  where id = p_sale_id;
end;
$$;

revoke all on function cancel_quick_sale(uuid, text) from public, anon;
grant execute on function cancel_quick_sale(uuid, text) to authenticated;

-- ----------------------------------------------------------------
-- 5. Guard is_service di RPC 066 yang menyentuh stok barang jual DI
--    DALAM transaksi sewa -- jasa dipakai di Catat Transaksi/Ubah Alat
--    juga tidak pernah mengurangi/mengembalikan stok (brief bagian
--    A.3). add_sale_item_stock juga ditolak untuk jasa (tidak ada
--    stok yang perlu ditambah).
-- ----------------------------------------------------------------
create or replace function add_sale_item_stock(p_sale_item_id uuid, p_qty int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid;
  v_is_service boolean;
begin
  select business_id, is_service into v_business_id, v_is_service from sale_items where id = p_sale_item_id for update;

  if v_business_id is null then
    raise exception 'add_sale_item_stock: barang tidak ditemukan';
  end if;

  if not is_member_of(v_business_id) then
    raise exception 'add_sale_item_stock: tidak berhak';
  end if;

  if not business_is_writable(v_business_id) then
    raise exception 'add_sale_item_stock: akun ini hanya-baca';
  end if;

  if v_is_service then
    raise exception 'add_sale_item_stock: jasa tidak punya stok';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'add_sale_item_stock: jumlah tidak valid';
  end if;

  update sale_items set stock = stock + p_qty where id = p_sale_item_id;
end;
$$;

create or replace function apply_new_booking_sale_items(p_booking_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_insufficient text;
begin
  select id, business_id, status into v_booking from bookings where id = p_booking_id for update;

  if v_booking is null then
    raise exception 'apply_new_booking_sale_items: transaksi tidak ditemukan';
  end if;

  if not is_member_of(v_booking.business_id) then
    raise exception 'apply_new_booking_sale_items: tidak berhak';
  end if;

  if not business_is_writable(v_booking.business_id) then
    raise exception 'apply_new_booking_sale_items: akun ini hanya-baca';
  end if;

  if exists (select 1 from booking_sale_items where booking_id = p_booking_id) then
    raise exception 'apply_new_booking_sale_items: transaksi ini sudah punya barang jual, pakai Ubah Alat untuk mengubahnya';
  end if;

  if v_booking.status not in ('dipesan', 'aktif') then
    raise exception 'apply_new_booking_sale_items: transaksi berstatus % tidak bisa ditambah barang jual baru', v_booking.status;
  end if;

  if p_items is null or jsonb_typeof(p_items) != 'array' or jsonb_array_length(p_items) < 1 then
    raise exception 'apply_new_booking_sale_items: minimal satu barang';
  end if;

  if (select count(*) from jsonb_array_elements(p_items)) <>
     (select count(distinct x->>'sale_item_id') from jsonb_array_elements(p_items) as x) then
    raise exception 'apply_new_booking_sale_items: ada sale_item_id duplikat dalam satu permintaan';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
    left join sale_items si on si.id = x.sale_item_id and si.business_id = v_booking.business_id
    where x.sale_item_id is null
       or x.quantity is null
       or x.quantity < 1
       or si.id is null
       or si.deactivated_at is not null
  ) then
    raise exception 'apply_new_booking_sale_items: ada barang yang tidak valid/bukan milik usaha ini/nonaktif';
  end if;

  perform 1 from sale_items where id in (
    select (x->>'sale_item_id')::uuid from jsonb_array_elements(p_items) as x
  ) order by id for update;

  -- Jasa (is_service) DILEWATI dari pengecekan+pengurangan stok (brief
  -- bagian A.3) -- satu-satunya baris yang berubah dari versi 066.
  select string_agg(si.name, ', ')
  into v_insufficient
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  join sale_items si on si.id = x.sale_item_id
  where si.is_service = false and si.stock < x.quantity;

  if v_insufficient is not null then
    raise exception 'apply_new_booking_sale_items: stok tidak cukup untuk: %', v_insufficient;
  end if;

  update sale_items si
  set stock = si.stock - x.quantity
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  where si.id = x.sale_item_id and si.is_service = false;

  insert into booking_sale_items (booking_id, sale_item_id, business_id, name, price_at_booking, quantity, subtotal)
  select
    p_booking_id,
    x.sale_item_id,
    v_booking.business_id,
    si.name,
    si.price,
    x.quantity,
    si.price * x.quantity
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  join sale_items si on si.id = x.sale_item_id;
end;
$$;

create or replace function apply_booking_item_and_sale_changes(
  p_booking_id uuid,
  p_new_items jsonb,
  p_new_sale_items jsonb,
  p_new_total_price numeric,
  p_reason text,
  p_changed_by_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_insufficient text;
begin
  perform apply_booking_item_changes(p_booking_id, p_new_items, p_new_total_price, p_reason, p_changed_by_name);

  select id, business_id into v_booking from bookings where id = p_booking_id;

  if p_new_sale_items is null or jsonb_typeof(p_new_sale_items) != 'array' then
    p_new_sale_items := '[]'::jsonb;
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_new_sale_items) as x(sale_item_id uuid, quantity int, name text, price_at_booking numeric)
    where x.sale_item_id is null or x.quantity is null or x.quantity < 0
       or (x.quantity > 0 and (x.name is null or x.price_at_booking is null or x.price_at_booking < 0))
  ) then
    raise exception 'apply_booking_item_and_sale_changes: ada barang jual dengan data tidak valid';
  end if;

  if (select count(*) from jsonb_array_elements(p_new_sale_items)) <>
     (select count(distinct x->>'sale_item_id') from jsonb_array_elements(p_new_sale_items) as x) then
    raise exception 'apply_booking_item_and_sale_changes: ada sale_item_id duplikat dalam satu permintaan';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_new_sale_items) as x(sale_item_id uuid, quantity int, name text, price_at_booking numeric)
    left join sale_items si on si.id = x.sale_item_id and si.business_id = v_booking.business_id
    left join booking_sale_items bsi_existing on bsi_existing.booking_id = p_booking_id and bsi_existing.sale_item_id = x.sale_item_id
    where x.quantity > 0
      and (
        si.id is null
        or (bsi_existing.sale_item_id is null and si.deactivated_at is not null)
      )
  ) then
    raise exception 'apply_booking_item_and_sale_changes: ada barang jual yang tidak valid/bukan milik usaha ini/baru+nonaktif';
  end if;

  perform 1 from sale_items where id in (
    select coalesce(x.sale_item_id, bsi.sale_item_id)
    from jsonb_to_recordset(p_new_sale_items) as x(sale_item_id uuid, quantity int, name text, price_at_booking numeric)
    full outer join booking_sale_items bsi on bsi.sale_item_id = x.sale_item_id and bsi.booking_id = p_booking_id
    where coalesce(x.sale_item_id, bsi.sale_item_id) is not null
  ) order by id for update;

  -- Delta stok cuma dihitung/diterapkan untuk baris NON-JASA (join ke
  -- sale_items.is_service di bawah) -- baris jasa tetap tercatat di
  -- booking_sale_items (nama/harga/qty) tapi tidak pernah menyentuh
  -- kolom stock sama sekali, satu-satunya perubahan dari versi 066.
  with deltas as (
    select
      coalesce(x.sale_item_id, bsi.sale_item_id) as sale_item_id,
      coalesce(x.quantity, 0) - coalesce(bsi.quantity, 0) as delta
    from jsonb_to_recordset(p_new_sale_items) as x(sale_item_id uuid, quantity int, name text, price_at_booking numeric)
    full outer join booking_sale_items bsi on bsi.sale_item_id = x.sale_item_id and bsi.booking_id = p_booking_id
  )
  select string_agg(si.name, ', ')
  into v_insufficient
  from deltas d
  join sale_items si on si.id = d.sale_item_id
  where si.is_service = false and d.delta > 0 and si.stock < d.delta;

  if v_insufficient is not null then
    raise exception 'apply_booking_item_and_sale_changes: stok tidak cukup untuk: %', v_insufficient;
  end if;

  with deltas as (
    select
      coalesce(x.sale_item_id, bsi.sale_item_id) as sale_item_id,
      coalesce(x.quantity, 0) - coalesce(bsi.quantity, 0) as delta
    from jsonb_to_recordset(p_new_sale_items) as x(sale_item_id uuid, quantity int, name text, price_at_booking numeric)
    full outer join booking_sale_items bsi on bsi.sale_item_id = x.sale_item_id and bsi.booking_id = p_booking_id
  )
  update sale_items si
  set stock = si.stock - d.delta
  from deltas d
  where si.id = d.sale_item_id and d.delta != 0 and si.is_service = false;

  delete from booking_sale_items where booking_id = p_booking_id;

  insert into booking_sale_items (booking_id, sale_item_id, business_id, name, price_at_booking, quantity, subtotal)
  select
    p_booking_id,
    x.sale_item_id,
    v_booking.business_id,
    x.name,
    x.price_at_booking,
    x.quantity,
    x.price_at_booking * x.quantity
  from jsonb_to_recordset(p_new_sale_items) as x(sale_item_id uuid, quantity int, name text, price_at_booking numeric)
  where x.quantity > 0;
end;
$$;

create or replace function restore_sale_item_stock_for_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
begin
  select business_id, status into v_booking from bookings where id = p_booking_id for update;

  if v_booking is null then
    raise exception 'restore_sale_item_stock_for_booking: transaksi tidak ditemukan';
  end if;

  if not is_member_of(v_booking.business_id) then
    raise exception 'restore_sale_item_stock_for_booking: tidak berhak';
  end if;

  if v_booking.status != 'dibatalkan' then
    raise exception 'restore_sale_item_stock_for_booking: transaksi belum dibatalkan';
  end if;

  perform 1 from sale_items where id in (
    select sale_item_id from booking_sale_items
    where booking_id = p_booking_id and stock_restored_at is null
  ) order by id for update;

  -- Baris jasa tetap ditandai stock_restored_at (idempotensi caller
  -- tidak berubah) tapi TIDAK PERNAH menambah stock (tidak punya stok).
  update sale_items si
  set stock = si.stock + bsi.quantity
  from booking_sale_items bsi
  where bsi.booking_id = p_booking_id
    and bsi.stock_restored_at is null
    and si.id = bsi.sale_item_id
    and si.is_service = false;

  update booking_sale_items
  set stock_restored_at = now()
  where booking_id = p_booking_id and stock_restored_at is null;
end;
$$;

-- Grant/revoke TIDAK berubah dari migration 066 (sudah berlaku,
-- create or replace di atas tidak mereset grant yang sudah ada) --
-- diulang di sini eksplisit supaya migration ini tetap aman dijalankan
-- sendirian di lingkungan yang baru (idempoten).
revoke all on function add_sale_item_stock(uuid, int) from public, anon;
grant execute on function add_sale_item_stock(uuid, int) to authenticated;
revoke all on function apply_new_booking_sale_items(uuid, jsonb) from public, anon;
grant execute on function apply_new_booking_sale_items(uuid, jsonb) to authenticated;
revoke all on function apply_booking_item_and_sale_changes(uuid, jsonb, jsonb, numeric, text, text) from public, anon;
grant execute on function apply_booking_item_and_sale_changes(uuid, jsonb, jsonb, numeric, text, text) to authenticated;
revoke all on function restore_sale_item_stock_for_booking(uuid) from public, anon;
grant execute on function restore_sale_item_stock_for_booking(uuid) to authenticated;
