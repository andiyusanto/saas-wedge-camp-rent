-- Voucher Pelanggan Setia + Batas Maksimal Diskon Member + perbaikan
-- nomor transaksi ke-100 (research/brief-voucher-setia-batas-diskon-2026-12.md).
-- DRAF untuk review koordinator -- BELUM dijalankan di produksi.

-- ----------------------------------------------------------------
-- 1. Pengaturan voucher per rental (businesses) + batas diskon member
--    (customer_types). Default voucher_enabled=false -- rental lama
--    tidak berubah sama sekali.
-- ----------------------------------------------------------------
alter table businesses
  add column if not exists voucher_enabled boolean not null default false,
  add column if not exists voucher_every_n_rentals int,
  add column if not exists voucher_min_rental_value numeric,
  add column if not exists voucher_type text,
  add column if not exists voucher_value numeric,
  add column if not exists voucher_percent_cap numeric,
  add column if not exists voucher_combine_with_member_discount boolean not null default false;

alter table businesses
  add constraint businesses_voucher_type_check
    check (voucher_type is null or voucher_type in ('nominal', 'percent', 'percent_capped')) not valid,
  add constraint businesses_voucher_every_n_check
    check (voucher_every_n_rentals is null or voucher_every_n_rentals >= 1) not valid,
  add constraint businesses_voucher_min_value_check
    check (voucher_min_rental_value is null or voucher_min_rental_value >= 0) not valid,
  add constraint businesses_voucher_value_check
    check (voucher_value is null or voucher_value > 0) not valid,
  add constraint businesses_voucher_percent_cap_check
    check (voucher_percent_cap is null or voucher_percent_cap > 0) not valid,
  -- Aktif wajib punya 3 field inti terisi -- NOT VALID supaya migration
  -- tidak pernah gagal karena baris lama (semuanya voucher_enabled=false).
  add constraint businesses_voucher_enabled_requires_fields_check
    check (
      not voucher_enabled
      or (voucher_every_n_rentals is not null and voucher_type is not null and voucher_value is not null)
    ) not valid,
  -- Koreksi koordinator #2: percent_capped TANPA cap diam-diam jadi
  -- persen biasa -- dicegah di sini, bukan cuma di customer_vouchers.
  add constraint businesses_voucher_percent_capped_requires_cap_check
    check (voucher_type <> 'percent_capped' or voucher_percent_cap is not null) not valid;

alter table customer_types
  add column if not exists discount_max_amount numeric;
alter table customer_types
  add constraint customer_types_discount_max_amount_check
    check (discount_max_amount is null or discount_max_amount >= 0) not valid;

-- Snapshot per booking (pola rental_day_mode 049 / discount_percent 073):
-- batas diskon member & siapa pakai voucher apa, dibekukan saat transaksi
-- dibuat -- mengganti pengaturan tidak mengubah transaksi lama.
alter table bookings
  add column if not exists discount_max_amount numeric,
  add column if not exists voucher_id uuid,
  add column if not exists voucher_discount_amount numeric not null default 0;
alter table bookings
  add constraint bookings_discount_max_amount_check
    check (discount_max_amount is null or discount_max_amount >= 0) not valid,
  add constraint bookings_voucher_discount_amount_check
    check (voucher_discount_amount >= 0) not valid;

-- ----------------------------------------------------------------
-- 2. customer_voucher_rental_counts -- ledger APPEND-ONLY penghitung
--    sewa menuju voucher berikutnya. Satu baris per booking yang
--    DIHITUNG (bukan per voucher). sequence_no monoton per
--    business+customer, dijamin tidak bertabrakan oleh
--    pg_advisory_xact_lock(business_id) yang SUDAH dipegang
--    create_booking_atomic untuk urusan stok -- lock yang sama
--    menyerialkan penghitungan voucher juga, unique index di bawah
--    jaring pengaman kedua.
--
--    Koreksi koordinator #1: sequence_no DIHITUNG ULANG tiap booking
--    baru dari JUMLAH baris ledger yang revoked_at IS NULL milik
--    pelanggan itu (bukan max(sequence_no)+1) -- supaya pembatalan
--    "menghapus" posisinya di hitungan, bukan cuma meninggalkan voucher
--    tercabut sementara nomor urut tetap melompat. Penerbitan ganda
--    dicegah lewat guard kedua di create_booking_atomic: cuma terbit
--    kalau belum ada customer_vouchers berstatus tersedia/terpakai
--    dengan milestone_count = seq itu untuk pelanggan ini (lihat
--    bagian 6) -- defense in depth untuk kasus "voucher di milestone X
--    sudah pernah terbit & terpakai, lalu booking NON-pemicu sebelum X
--    dibatalkan sehingga milestone X kehitung lagi dari booking baru".
-- ----------------------------------------------------------------
create table if not exists customer_voucher_rental_counts (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null references businesses(id) on delete cascade,
  customer_id          uuid not null references customers(id) on delete cascade,
  booking_id           uuid not null references bookings(id) on delete cascade,
  sequence_no          int not null,
  triggered_voucher_id uuid,
  counted_at           timestamptz not null default now(),
  revoked_at           timestamptz
);

create unique index if not exists customer_voucher_rental_counts_booking_id_key
  on customer_voucher_rental_counts (booking_id);
-- TIDAK ada unique (business_id, customer_id, sequence_no) -- koreksi #1
-- sengaja membuat sequence_no BISA berulang antar baris kalau ada
-- pembatalan di antaranya (nomor urut dihitung ulang tiap kali, bukan
-- monoton mentah), unik-nya dijamin di level customer_vouchers lewat
-- guard milestone_count di create_booking_atomic, bukan di sini.
create index if not exists customer_voucher_rental_counts_customer_idx
  on customer_voucher_rental_counts (business_id, customer_id, revoked_at);

alter table customer_voucher_rental_counts enable row level security;
drop policy if exists members_select_customer_voucher_rental_counts on customer_voucher_rental_counts;
create policy members_select_customer_voucher_rental_counts
  on customer_voucher_rental_counts for select using (is_member_of(business_id));

-- ----------------------------------------------------------------
-- 3. customer_vouchers -- satu baris per voucher TERBIT. Pengaturan
--    (bentuk/nilai/batas persen) di-SNAPSHOT saat terbit (kolom
--    voucher_type/voucher_value/voucher_percent_cap di baris ini
--    sendiri) -- mengganti pengaturan businesses tidak pernah
--    mengubah voucher yang sudah ada, pola late_fee_* snapshot.
-- ----------------------------------------------------------------
create table if not exists customer_vouchers (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references businesses(id) on delete cascade,
  customer_id         uuid not null references customers(id) on delete cascade,
  status              text not null default 'tersedia' check (status in ('tersedia', 'terpakai', 'dicabut')),
  voucher_type        text not null check (voucher_type in ('nominal', 'percent', 'percent_capped')),
  voucher_value       numeric not null check (voucher_value > 0),
  voucher_percent_cap numeric check (voucher_percent_cap is null or voucher_percent_cap > 0),
  -- Koreksi koordinator #2 (pola sama businesses di atas).
  constraint customer_vouchers_percent_capped_requires_cap_check
    check (voucher_type <> 'percent_capped' or voucher_percent_cap is not null),
  milestone_count     int not null,
  issued_at           timestamptz not null default now(),
  issued_by_booking_id uuid references bookings(id),
  used_at             timestamptz,
  used_by_booking_id  uuid references bookings(id),
  revoked_at          timestamptz,
  revoked_reason      text
);

create index if not exists customer_vouchers_customer_idx
  on customer_vouchers (business_id, customer_id, status);

alter table customer_vouchers enable row level security;
drop policy if exists members_select_customer_vouchers on customer_vouchers;
create policy members_select_customer_vouchers
  on customer_vouchers for select using (is_member_of(business_id));

-- FK ledger -> voucher ditambah SETELAH tabel voucher ada.
alter table customer_voucher_rental_counts
  add constraint customer_voucher_rental_counts_triggered_voucher_id_fkey
    foreign key (triggered_voucher_id) references customer_vouchers(id);
alter table bookings
  add constraint bookings_voucher_id_fkey
    foreign key (voucher_id) references customer_vouchers(id);

-- ----------------------------------------------------------------
-- 4. reverse_voucher_effects_for_cancelled_booking -- dipanggil Express
--    (routes/trackings.ts, endpoint /cancel) TEPAT SETELAH status
--    booking berhasil 'dibatalkan' (pola restore_sale_item_stock_for_
--    booking 066: non-blocking, retry ringan, idempoten). Dua efek
--    independen, keduanya idempoten:
--    (a) booking ini MEMICU voucher baru & voucher itu BELUM dipakai
--        -> cabut (status='dicabut'). Kalau voucher itu SUDAH dipakai
--        transaksi lain, DIBIARKAN (uang/manfaatnya sudah terpakai,
--        tidak ditarik balik -- diterima sebagai keputusan, dicatat).
--    (b) booking ini MEMAKAI voucher -> kembalikan ke 'tersedia'.
-- ----------------------------------------------------------------
create or replace function reverse_voucher_effects_for_cancelled_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_ledger record;
begin
  select id, business_id, status, voucher_id
    into v_booking
    from bookings where id = p_booking_id for update;

  if v_booking is null then
    raise exception 'reverse_voucher_effects_for_cancelled_booking: transaksi tidak ditemukan';
  end if;
  if not is_member_of(v_booking.business_id) then
    raise exception 'reverse_voucher_effects_for_cancelled_booking: tidak berhak';
  end if;
  if v_booking.status <> 'dibatalkan' then
    raise exception 'reverse_voucher_effects_for_cancelled_booking: transaksi belum dibatalkan';
  end if;

  -- (a) cabut voucher yang DIPICU booking ini, kalau masih 'tersedia'.
  select * into v_ledger from customer_voucher_rental_counts
    where booking_id = p_booking_id for update;

  -- v_ledger.id (bukan "v_ledger is not null") -- ROW IS NOT NULL di
  -- Postgres baru true kalau SEMUA field non-null, dan revoked_at/
  -- triggered_voucher_id bisa legitimately null pada baris yang
  -- memang ketemu -- "v_ledger is not null" akan salah-false di sini.
  if v_ledger.id is not null and v_ledger.revoked_at is null then
    update customer_voucher_rental_counts set revoked_at = now() where id = v_ledger.id;
    if v_ledger.triggered_voucher_id is not null then
      update customer_vouchers
        set status = 'dicabut', revoked_at = now(), revoked_reason = 'transaksi pemicu dibatalkan'
        where id = v_ledger.triggered_voucher_id and status = 'tersedia';
    end if;
  end if;

  -- (b) kembalikan voucher yang DIPAKAI booking ini, kalau masih
  -- tercatat 'terpakai' oleh booking ini (idempoten -- panggilan ulang
  -- tidak menemukan apa pun untuk dikembalikan).
  if v_booking.voucher_id is not null then
    update customer_vouchers
      set status = 'tersedia', used_at = null, used_by_booking_id = null
      where id = v_booking.voucher_id and used_by_booking_id = p_booking_id and status = 'terpakai';
  end if;
end;
$$;

revoke all on function reverse_voucher_effects_for_cancelled_booking(uuid) from public, anon;
grant execute on function reverse_voucher_effects_for_cancelled_booking(uuid) to authenticated;

-- ----------------------------------------------------------------
-- 5. Perbaikan bug nomor transaksi ke-100 (Bagian F) -- lpad(...,2,'0')
--    MEMOTONG angka >=100 jadi 2 digit ("00"), bukan melebarkannya,
--    dan deterministik (v_count tidak berubah antar percobaan retry
--    create_booking_atomic) sehingga transaksi ke-100 sehari GAGAL
--    total, bukan cuma salah tampilan. Pola sama generate_sale_number_
--    sql (migration 081). Signature TIDAK berubah -- create or replace
--    aman, fungsi INTERNAL (revoke dari semua, tidak perlu grant ulang).
-- ----------------------------------------------------------------
create or replace function generate_booking_number_sql(p_business_id uuid, p_timezone text)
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
    from bookings
    where business_id = p_business_id
      and (created_at at time zone coalesce(p_timezone, 'Asia/Jakarta'))::date = v_today;
  return 'SWL-' || to_char(v_today, 'YYYYMMDD') || '-' ||
    (case when v_count + 1 < 100 then lpad((v_count + 1)::text, 2, '0') else (v_count + 1)::text end);
end;
$$;

-- ----------------------------------------------------------------
-- 6. create_booking_atomic -- DROP signature 19-argumen (migration 087)
--    lalu CREATE 20-argumen (+p_voucher_id). Badan disalin PERSIS dari
--    migration 087 (bukan ingatan) ditambah:
--    (i) voucher_combine_with_member_discount dibaca dari v_biz;
--    (ii) lookup+lock customer_vouchers kalau p_voucher_id diisi,
--         exception kalau bukan milik pelanggan/business ini atau
--         status != 'tersedia' (errcode P0409 -- dua panggilan paralel
--         pada voucher yang sama: SATU menang lewat FOR UPDATE, yang
--         lain melihat status sudah berubah setelah lock dilepas);
--    (iii) exception kalau voucher_combine=false TAPI diskon member
--         DAN voucher sama-sama hendak dipakai pada panggilan yang sama
--         (Express/staf WAJIB kirim cuma salah satu lewat
--         p_apply_customer_discount/p_voucher_id -- dipaksa di sini,
--         bukan cuma dipercaya UI, karena setting combine bisa berubah
--         antara pratinjau dan submit);
--    (iv) discount_amount member di-klem ke discount_max_amount
--         (customer_types, snapshot ke bookings.discount_max_amount);
--    (v) voucher_discount_amount dihitung dari BASIS yang sesuai mode
--         gabung (voucher dari SISA harga kalau gabung, dari bruto utuh
--         kalau tidak), diklem supaya total potongan <= bruto;
--    (vi) voucher ditandai 'terpakai' + bookings.voucher_id/
--         voucher_discount_amount diisi;
--    (vii) penghitungan voucher BARU (ledger + penerbitan kalau kelipatan
--         N tercapai) untuk booking ini sendiri, SETELAH booking_items
--         ada (butuh bruto_items untuk cek nilai minimal).
-- ----------------------------------------------------------------
drop function if exists create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb
);
drop function if exists create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid
);

create function create_booking_atomic(
  p_business_id uuid,
  p_customer_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_address text,
  p_customer_photo_key text,
  p_start_date date,
  p_end_date date,
  p_status text,
  p_total_price numeric,
  p_dp_paid numeric,
  p_dp_method text,
  p_items jsonb,
  p_deposit jsonb,
  p_sale_items jsonb,
  p_actor_name text,
  p_apply_customer_discount boolean default true,
  p_payment_plan text default null,
  p_extra_charges jsonb default null,
  p_voucher_id uuid default null
)
returns table (
  booking_id uuid, booking_number text, status text,
  discount_type_name text, discount_percent int, discount_amount numeric,
  voucher_id uuid, voucher_discount_amount numeric, voucher_issued_milestone int
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_biz record;
  v_customer_id uuid;
  v_booking_id uuid;
  v_booking_number text;
  v_picked_up_at timestamptz;
  v_attempt int;
  v_item record;
  v_day date;
  v_loop_start date;
  v_used int;
  v_item_row record;
  v_bundle_id uuid;
  v_bundle_count int;
  v_discount_type_name text;
  v_discount_percent int;
  v_discount_max_amount numeric;
  v_discount_applies_to_sale_items boolean;
  v_discount_amount numeric;
  v_bruto_items numeric;
  v_bruto_sale numeric;
  v_bruto_base numeric;
  v_voucher record;
  v_voucher_discount_amount numeric := 0;
  v_voucher_base numeric;
  v_voucher_issued_milestone int;
  v_qualifies boolean;
  v_seq int;
  v_ledger_id uuid;
  v_new_voucher_id uuid;
begin
  if not is_member_of(p_business_id) then
    raise exception 'create_booking_atomic: tidak berhak';
  end if;
  if not business_is_writable(p_business_id) then
    raise exception 'create_booking_atomic: akun hanya-baca';
  end if;

  if p_status not in ('dipesan', 'aktif') then
    raise exception 'create_booking_atomic: status tidak valid';
  end if;
  v_picked_up_at := case when p_status = 'aktif' then now() else null end;

  if p_payment_plan is not null and p_payment_plan not in ('transfer', 'qris', 'cash') then
    raise exception 'create_booking_atomic: rencana bayar tidak valid';
  end if;

  if p_extra_charges is not null and jsonb_typeof(p_extra_charges) != 'array' then
    raise exception 'create_booking_atomic: biaya lain tidak valid';
  end if;
  if p_extra_charges is not null and jsonb_array_length(p_extra_charges) > 5 then
    raise exception 'create_booking_atomic: maksimal 5 biaya lain';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_extra_charges) as x(name text, amount numeric)
    where x.name is null or trim(x.name) = '' or length(trim(x.name)) > 60
       or x.amount is null or x.amount <= 0 or x.amount <> trunc(x.amount)
  ) then
    raise exception 'create_booking_atomic: ada biaya lain dengan nama/nominal tidak valid';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_business_id::text));

  select timezone, rental_day_mode, min_rental_days, max_rental_days,
         return_deadline_time, return_deadline_next_day,
         late_fee_mode, late_fee_per_hour, late_fee_per_hour_cap_enabled,
         late_fee_custom_tiers,
         duration_label_style,
         voucher_enabled, voucher_every_n_rentals, voucher_min_rental_value,
         voucher_type, voucher_value, voucher_percent_cap,
         voucher_combine_with_member_discount
    into v_biz
    from businesses where id = p_business_id;

  for v_bundle_id in
    select distinct (x.bundle_id)
    from jsonb_to_recordset(p_items) as x(bundle_id uuid)
    where x.bundle_id is not null
  loop
    select count(*) into v_bundle_count from bundles where id = v_bundle_id and business_id = p_business_id;
    if v_bundle_count = 0 then
      raise exception 'create_booking_atomic: paket tidak ditemukan/bukan milik usaha ini';
    end if;
  end loop;

  v_loop_start := case
    when p_status = 'aktif' then least(p_start_date, (v_picked_up_at at time zone v_biz.timezone)::date)
    else p_start_date
  end;

  for v_item in
    select x.item_id, sum(x.quantity)::int as qty
    from jsonb_to_recordset(p_items) as x(item_id uuid, quantity int)
    group by x.item_id
  loop
    select id, name, total_units, readiness_hours into v_item_row
      from items where id = v_item.item_id and business_id = p_business_id and deactivated_at is null;
    if v_item_row is null then
      raise exception 'create_booking_atomic: alat tidak ditemukan, nonaktif, atau bukan milik usaha ini';
    end if;

    v_day := v_loop_start;
    while v_day <= p_end_date loop
      v_used := used_units_on_sql(p_business_id, v_item.item_id, v_day, v_item_row.readiness_hours, v_biz.timezone);
      if v_used + v_item.qty > v_item_row.total_units then
        raise exception 'Alat "%" tidak cukup pada % (sisa %, diminta %)',
          v_item_row.name, v_day, v_item_row.total_units - v_used, v_item.qty
          using errcode = 'P0409';
      end if;
      v_day := v_day + 1;
    end loop;
  end loop;

  if p_customer_id is not null then
    select id into v_customer_id from customers where id = p_customer_id and business_id = p_business_id;
    if v_customer_id is null then
      raise exception 'create_booking_atomic: data pelanggan tidak ditemukan';
    end if;

    if p_apply_customer_discount then
      select ct.name, ct.discount_percent, ct.discount_max_amount, ct.discount_applies_to_sale_items
        into v_discount_type_name, v_discount_percent, v_discount_max_amount, v_discount_applies_to_sale_items
        from customers c
        join customer_types ct on ct.id = c.customer_type_id and ct.deactivated_at is null and ct.business_id = p_business_id
        where c.id = v_customer_id;
    end if;
  else
    insert into customers (business_id, name, phone, address)
      values (p_business_id, p_customer_name, p_customer_phone, p_customer_address)
      returning id into v_customer_id;
  end if;

  -- Voucher yang hendak DIPAKAI -- lock + validasi SEKARANG (sebelum
  -- insert booking), supaya exception tidak meninggalkan baris
  -- setengah jalan. Tidak ditandai 'terpakai' sampai booking berhasil
  -- dibuat (lihat bawah, setelah v_booking_id ada).
  if p_voucher_id is not null then
    if v_customer_id is null then
      raise exception 'create_booking_atomic: voucher cuma untuk pelanggan bernama';
    end if;
    select * into v_voucher from customer_vouchers where id = p_voucher_id for update;
    if v_voucher is null or v_voucher.business_id <> p_business_id or v_voucher.customer_id <> v_customer_id then
      raise exception 'create_booking_atomic: voucher tidak ditemukan/bukan milik pelanggan ini';
    end if;
    if v_voucher.status <> 'tersedia' then
      raise exception 'create_booking_atomic: voucher sudah terpakai atau dicabut' using errcode = 'P0409';
    end if;
    if not v_biz.voucher_combine_with_member_discount
       and p_apply_customer_discount and v_discount_percent is not null and v_discount_percent > 0 then
      raise exception 'create_booking_atomic: rental ini tidak menggabungkan diskon member dengan voucher -- pilih salah satu';
    end if;
  end if;

  for v_attempt in 1..5 loop
    v_booking_number := generate_booking_number_sql(p_business_id, v_biz.timezone);
    begin
      insert into bookings (
        business_id, customer_id, customer_photo_key, booking_number,
        start_date, end_date, status, picked_up_at,
        total_price, dp_paid, dp_method,
        rental_day_mode, min_rental_days, max_rental_days,
        return_deadline_time, return_deadline_next_day,
        late_fee_mode, late_fee_per_hour, late_fee_per_hour_cap_enabled,
        late_fee_custom_tiers,
        duration_label_style,
        discount_type_name, discount_percent,
        payment_plan
      ) values (
        p_business_id, v_customer_id, p_customer_photo_key, v_booking_number,
        p_start_date, p_end_date, p_status, v_picked_up_at,
        p_total_price, p_dp_paid, p_dp_method,
        v_biz.rental_day_mode, v_biz.min_rental_days, v_biz.max_rental_days,
        v_biz.return_deadline_time, v_biz.return_deadline_next_day,
        v_biz.late_fee_mode, v_biz.late_fee_per_hour, v_biz.late_fee_per_hour_cap_enabled,
        v_biz.late_fee_custom_tiers,
        v_biz.duration_label_style,
        v_discount_type_name, v_discount_percent,
        p_payment_plan
      ) returning id into v_booking_id;
      exit;
    exception when unique_violation then
      if v_attempt = 5 then
        raise exception 'create_booking_atomic: gagal membuat nomor booking unik setelah 5 percobaan';
      end if;
    end;
  end loop;

  insert into booking_items (
    booking_id, item_id, quantity, price_at_booking, subtotal,
    day2_rate_at_booking, day3_rate_at_booking, day4_rate_at_booking,
    day5_rate_at_booking, extra_day_rate_at_booking,
    bundle_id, bundle_instance_id, bundle_name, bundle_quantity
  )
  select v_booking_id, x.item_id, x.quantity, x.price_at_booking, x.subtotal,
    x.day2_rate_at_booking, x.day3_rate_at_booking, x.day4_rate_at_booking,
    x.day5_rate_at_booking, x.extra_day_rate_at_booking,
    x.bundle_id, x.bundle_instance_id, x.bundle_name, x.bundle_quantity
  from jsonb_to_recordset(p_items) as x(
    item_id uuid, quantity int, price_at_booking numeric, subtotal numeric,
    day2_rate_at_booking numeric, day3_rate_at_booking numeric, day4_rate_at_booking numeric,
    day5_rate_at_booking numeric, extra_day_rate_at_booking numeric,
    bundle_id uuid, bundle_instance_id uuid, bundle_name text, bundle_quantity int
  );

  if p_deposit is not null then
    insert into deposits (booking_id, type, amount, note, status)
    values (
      v_booking_id,
      p_deposit->>'type',
      case when p_deposit->>'type' = 'uang' then (p_deposit->>'amount')::numeric else null end,
      p_deposit->>'note',
      'ditahan'
    );
  end if;

  if p_sale_items is not null and jsonb_array_length(p_sale_items) > 0 then
    perform apply_new_booking_sale_items(v_booking_id, p_sale_items);
  end if;

  if p_extra_charges is not null and jsonb_array_length(p_extra_charges) > 0 then
    insert into booking_extra_charges (booking_id, business_id, name, amount, created_by, created_by_name)
    select v_booking_id, p_business_id, trim(x.name), x.amount, auth.uid(), p_actor_name
    from jsonb_to_recordset(p_extra_charges) as x(name text, amount numeric);
  end if;

  -- Bruto alat+paket -- basis diskon member DAN voucher (dan basis cek
  -- "nilai sewa minimal" voucher di bawah). Dihitung TANPA KONDISI
  -- (beda dari migration 087 yang cuma menghitung di dalam cabang
  -- diskon member) karena voucher butuh angka ini walau pelanggan
  -- tidak punya jenis diskon sama sekali.
  select coalesce(sum(subtotal), 0) into v_bruto_items
    from booking_items where booking_id = v_booking_id;

  v_bruto_sale := 0;
  if coalesce(v_discount_applies_to_sale_items, false) then
    select coalesce(sum(subtotal), 0) into v_bruto_sale
      from booking_sale_items where booking_id = v_booking_id;
  end if;
  v_bruto_base := v_bruto_items + v_bruto_sale;

  if v_discount_percent is not null and v_discount_percent > 0 then
    v_discount_amount := round(v_bruto_base * v_discount_percent / 100.0);
    if v_discount_max_amount is not null then
      v_discount_amount := least(v_discount_amount, v_discount_max_amount);
    end if;
    v_discount_amount := least(v_discount_amount, v_bruto_base);
    update bookings set discount_amount = v_discount_amount, discount_max_amount = v_discount_max_amount
      where id = v_booking_id;
  end if;

  -- Voucher dipakai -- basis gabung: "diskon member dulu, voucher dari
  -- sisa harga" kalau rental ini menggabungkan; basis bruto PENUH kalau
  -- tidak (poin (iii) di atas sudah memastikan cuma satu yang nonzero
  -- dalam mode tidak-gabung).
  if p_voucher_id is not null then
    v_voucher_base := v_bruto_base - coalesce(v_discount_amount, 0) * (case when v_biz.voucher_combine_with_member_discount then 1 else 0 end);

    case v_voucher.voucher_type
      when 'nominal' then
        v_voucher_discount_amount := v_voucher.voucher_value;
      when 'percent' then
        v_voucher_discount_amount := round(v_voucher_base * v_voucher.voucher_value / 100.0);
      when 'percent_capped' then
        v_voucher_discount_amount := round(v_voucher_base * v_voucher.voucher_value / 100.0);
        if v_voucher.voucher_percent_cap is not null then
          v_voucher_discount_amount := least(v_voucher_discount_amount, v_voucher.voucher_percent_cap);
        end if;
    end case;
    v_voucher_discount_amount := greatest(0, least(v_voucher_discount_amount, v_voucher_base));

    update customer_vouchers set status = 'terpakai', used_at = now(), used_by_booking_id = v_booking_id
      where id = p_voucher_id;
    update bookings set voucher_id = p_voucher_id, voucher_discount_amount = v_voucher_discount_amount
      where id = v_booking_id;
  end if;

  -- Penghitungan voucher BARU dari transaksi ini (Bagian B) -- cuma
  -- pelanggan bernama, cuma kalau fitur aktif, cuma kalau nilai sewa
  -- (bruto alat+paket, TANPA denda/barang jual/biaya lain) memenuhi
  -- batas minimal (null = tanpa batas). "Dihitung saat dicatat"
  -- (bukan saat ambil/selesai) -- satu-satunya titik atomik yang sudah
  -- ada, pembatalan ditangani terpisah lewat
  -- reverse_voucher_effects_for_cancelled_booking (bagian 4).
  if v_biz.voucher_enabled and v_customer_id is not null then
    v_qualifies := v_biz.voucher_min_rental_value is null or v_bruto_items >= v_biz.voucher_min_rental_value;
    if v_qualifies then
      -- Koreksi koordinator #1: seq = jumlah baris ledger yang MASIH
      -- berlaku (revoked_at is null) untuk pelanggan ini, + 1 -- bukan
      -- max(sequence_no)+1 mentah. Dijalankan DI DALAM
      -- pg_advisory_xact_lock(business_id) yang sudah dipegang di atas
      -- (koreksi #3) -- menyerialkan seluruh booking business ini,
      -- jadi dua transaksi paralel pelanggan sama tidak bisa membaca
      -- count yang sama (count+insert terjadi sebelum lock dilepas).
      select count(*) + 1 into v_seq
        from customer_voucher_rental_counts
        where business_id = p_business_id and customer_id = v_customer_id and revoked_at is null;

      insert into customer_voucher_rental_counts (business_id, customer_id, booking_id, sequence_no)
        values (p_business_id, v_customer_id, v_booking_id, v_seq)
        returning id into v_ledger_id;

      -- Guard kedua (koreksi #1): cuma terbit kalau milestone seq ini
      -- BELUM pernah punya voucher tersedia/terpakai untuk pelanggan
      -- ini -- mencegah penerbitan dobel saat seq lama "kehitung lagi"
      -- akibat pembatalan booking non-pemicu di antaranya.
      if v_seq % v_biz.voucher_every_n_rentals = 0
         and not exists (
           select 1 from customer_vouchers
           where business_id = p_business_id and customer_id = v_customer_id
             and milestone_count = v_seq and status in ('tersedia', 'terpakai')
         )
      then
        insert into customer_vouchers (
          business_id, customer_id, voucher_type, voucher_value, voucher_percent_cap,
          milestone_count, issued_by_booking_id
        ) values (
          p_business_id, v_customer_id, v_biz.voucher_type, v_biz.voucher_value, v_biz.voucher_percent_cap,
          v_seq, v_booking_id
        ) returning id into v_new_voucher_id;

        update customer_voucher_rental_counts set triggered_voucher_id = v_new_voucher_id where id = v_ledger_id;
        v_voucher_issued_milestone := v_seq;
      end if;
    end if;
  end if;

  insert into booking_status_history (booking_id, status, changed_by, changed_by_name)
    values (v_booking_id, p_status, auth.uid(), p_actor_name);

  return query select v_booking_id, v_booking_number, p_status,
    v_discount_type_name, v_discount_percent, coalesce(v_discount_amount, 0),
    p_voucher_id, coalesce(v_voucher_discount_amount, 0), v_voucher_issued_milestone;
end;
$$;

revoke all on function create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid
) from public, anon;
grant execute on function create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid
) to authenticated;
