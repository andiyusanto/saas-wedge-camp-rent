-- Biaya Lain (ongkir & lainnya) -- Bagian A brief Gelombang 3
-- (research/brief-gelombang-3-orderjasa-biayalain-dphangus-2026-12.md).
-- Satu atau lebih baris per booking, nama bebas + nominal bebas, TERPISAH
-- dari harga sewa (seperti denda) -- Perpanjang/Ubah Jadwal/Ubah Alat/
-- diskon member TIDAK disentuh.
--
-- Pola persis migration 066/067/085 -- idempoten, aman dijalankan ulang.

-- ----------------------------------------------------------------
-- 1. booking_extra_charges -- SOFT-DELETE dengan jejak (bukan append-
--    only penuh seperti booking_payments -- biaya lain bisa salah input
--    dan perlu dihapus langsung, bukan "dikoreksi" dengan baris baru).
--    Baris TIDAK PERNAH dihapus fisik, cuma ditandai deleted_at/by.
-- ----------------------------------------------------------------
create table if not exists booking_extra_charges (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid not null references bookings(id) on delete cascade,
  business_id      uuid not null references businesses(id) on delete cascade,
  name             text not null,
  amount           numeric not null check (amount > 0),
  created_by       uuid references auth.users(id),
  created_by_name  text,
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  deleted_by       uuid references auth.users(id),
  deleted_by_name  text
);

create index if not exists booking_extra_charges_booking_id_idx on booking_extra_charges (booking_id);
create index if not exists booking_extra_charges_business_id_idx on booking_extra_charges (business_id);

alter table booking_extra_charges enable row level security;

-- SELECT-ONLY untuk member -- satu-satunya jalur tulis adalah RPC
-- SECURITY DEFINER di bawah (pola booking_sale_items 066/service_orders
-- 085), PLUS insert langsung di dalam create_booking_atomic (bagian 3).
drop policy if exists members_select_booking_extra_charges on booking_extra_charges;
create policy members_select_booking_extra_charges on booking_extra_charges for select using (is_member_of(business_id));

-- ----------------------------------------------------------------
-- 2. add_booking_extra_charge -- dipakai kartu Transaksi Aktif +
--    Proses Pengembalian (SETELAH booking sudah ada). Catat Transaksi
--    sendiri memakai jalur ATOMIK di create_booking_atomic (bagian 3),
--    BUKAN RPC ini -- supaya DP/validasi/kegagalan setengah jalan tidak
--    perlu ditangani dua kali. TANPA business_is_writable (pola
--    add_booking_payment/denda -- "menyelesaikan transaksi berjalan",
--    bukan "kerja baru"). Status 'dipesan'/'aktif' -- member boleh;
--    'selesai'/'telat' -- owner-only; 'dibatalkan' -- SELALU ditolak.
--    **Wajib dipanggil Express SEBELUM mengubah status booking ke
--    selesai/telat** di jalur Proses Pengembalian (routes/trackings.ts)
--    -- supaya karyawan yang menambahkan biaya lain saat itu (booking
--    masih 'aktif' di titik panggilan ini) tidak ikut terkena gerbang
--    owner-only yang baru berlaku SETELAH status berubah.
-- ----------------------------------------------------------------
create or replace function add_booking_extra_charge(
  p_booking_id uuid,
  p_name text,
  p_amount numeric,
  p_created_by_name text
)
returns booking_extra_charges
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_row booking_extra_charges;
begin
  -- Lock bookings DULU, baru booking_extra_charges (urutan konsisten
  -- dengan add_booking_payment/delete_booking_extra_charge -- cegah
  -- deadlock, dan mengunci baris sisa-tagihan yang sama sebelum
  -- pembayaran paralel bisa melihat sisa yang belum berubah).
  select id, business_id, status into v_booking from bookings where id = p_booking_id for update;

  if v_booking is null then
    raise exception 'add_booking_extra_charge: transaksi tidak ditemukan';
  end if;

  if not is_member_of(v_booking.business_id) then
    raise exception 'add_booking_extra_charge: tidak berhak';
  end if;

  -- 'dibatalkan' TIDAK BOLEH ditambahkan biaya lain sama sekali (beda
  -- dari hapus, yang masih owner-boleh untuk transaksi tertutup) --
  -- menambah biaya pada transaksi yang sudah batal tidak masuk akal.
  -- 'selesai'/'telat' (transaksi ditutup) -- owner-only, pola hapus.
  if v_booking.status = 'dibatalkan' then
    raise exception 'add_booking_extra_charge: transaksi sudah dibatalkan';
  end if;
  if v_booking.status not in ('dipesan', 'aktif') and not is_owner_of(v_booking.business_id) then
    raise exception 'add_booking_extra_charge: transaksi sudah %, cuma owner yang bisa menambah biaya lain', v_booking.status;
  end if;

  if p_name is null or trim(p_name) = '' then
    raise exception 'add_booking_extra_charge: nama biaya wajib diisi';
  end if;
  if length(trim(p_name)) > 60 then
    raise exception 'add_booking_extra_charge: nama biaya maksimal 60 karakter';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'add_booking_extra_charge: nominal harus lebih dari 0';
  end if;
  if p_amount <> trunc(p_amount) then
    raise exception 'add_booking_extra_charge: nominal harus bilangan bulat';
  end if;

  insert into booking_extra_charges (booking_id, business_id, name, amount, created_by, created_by_name)
  values (p_booking_id, v_booking.business_id, trim(p_name), p_amount, auth.uid(), nullif(trim(coalesce(p_created_by_name, '')), ''))
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function add_booking_extra_charge(uuid, text, numeric, text) from public, anon;
grant execute on function add_booking_extra_charge(uuid, text, numeric, text) to authenticated;

-- ----------------------------------------------------------------
-- 3. delete_booking_extra_charge -- SOFT-DELETE. Booking masih
--    `dipesan`/`aktif` -- member boleh (sama kewenangan menambah).
--    Status lain (selesai/telat/dibatalkan, "transaksi sudah ditutup")
--    -- owner-only, pola Batalkan/Void migration 067.
-- ----------------------------------------------------------------
create or replace function delete_booking_extra_charge(
  p_charge_id uuid,
  p_deleted_by_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_charge_booking_id uuid;
  v_charge record;
  v_booking record;
begin
  -- Baca dulu TANPA lock cuma untuk menemukan booking_id-nya -- lock
  -- SELALU bookings dulu, baru booking_extra_charges (urutan konsisten
  -- dengan add_booking_extra_charge/add_booking_payment).
  select booking_id into v_charge_booking_id from booking_extra_charges where id = p_charge_id;

  if v_charge_booking_id is null then
    raise exception 'delete_booking_extra_charge: biaya tidak ditemukan';
  end if;

  select id, business_id, status into v_booking from bookings where id = v_charge_booking_id for update;

  if not is_member_of(v_booking.business_id) then
    raise exception 'delete_booking_extra_charge: tidak berhak';
  end if;

  select id, booking_id, business_id, deleted_at into v_charge
    from booking_extra_charges where id = p_charge_id for update;

  if v_charge.deleted_at is not null then
    raise exception 'delete_booking_extra_charge: biaya ini sudah dihapus sebelumnya';
  end if;

  if v_booking.status not in ('dipesan', 'aktif') and not is_owner_of(v_booking.business_id) then
    raise exception 'delete_booking_extra_charge: transaksi sudah %, cuma owner yang bisa menghapus biaya lain', v_booking.status;
  end if;

  update booking_extra_charges
  set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = nullif(trim(coalesce(p_deleted_by_name, '')), '')
  where id = p_charge_id;
end;
$$;

revoke all on function delete_booking_extra_charge(uuid, text) from public, anon;
grant execute on function delete_booking_extra_charge(uuid, text) to authenticated;

-- ----------------------------------------------------------------
-- 4. create_booking_atomic -- DROP KEDUA signature (18-arg lama DAN
--    19-arg baru, idempoten) lalu CREATE (BUKAN create or replace --
--    menambah parameter akan mendaftarkan overload kedua, pelajaran
--    073/077). Badan function disalin PERSIS dari migration 084
--    (redefinisi TERAKHIR yang live, BUKAN 077 -- late_fee_custom_tiers
--    WAJIB ikut terbawa), ditambah SATU parameter p_extra_charges dan
--    SATU blok insert booking_extra_charges sebelum return. Validasi
--    tiap baris DI DALAM transaksi yang sama -- baris tidak valid
--    menggagalkan SELURUH booking (bukan sebagian tersimpan), konsisten
--    dengan alat/deposit/barang jual di fungsi yang sama.
-- ----------------------------------------------------------------
drop function if exists create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text
);
drop function if exists create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb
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
  p_extra_charges jsonb default null
)
returns table (
  booking_id uuid, booking_number text, status text,
  discount_type_name text, discount_percent int, discount_amount numeric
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
  v_discount_applies_to_sale_items boolean;
  v_discount_amount numeric;
  v_bruto_items numeric;
  v_bruto_sale numeric;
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

  -- Validasi p_payment_plan DI SINI (defense in depth, pola sama
  -- item_id/bundle_id) -- constraint DB sudah cukup untuk integritas,
  -- tapi pesan error yang jelas lebih berguna daripada bergantung ke
  -- error constraint generik.
  if p_payment_plan is not null and p_payment_plan not in ('transfer', 'qris', 'cash') then
    raise exception 'create_booking_atomic: rencana bayar tidak valid';
  end if;

  -- Biaya Lain (migration 087) -- validasi DI DALAM transaksi yang sama,
  -- SEBELUM apa pun ditulis, supaya baris tidak valid menggagalkan
  -- SELURUH booking (bukan sebagian tersimpan). Express sudah validasi
  -- maks 5 baris/nama<=60 karakter/amount bulat>0 sebagai lapis pertama
  -- -- ini defense in depth kalau RPC dipanggil langsung.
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
         duration_label_style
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
      select ct.name, ct.discount_percent, ct.discount_applies_to_sale_items
        into v_discount_type_name, v_discount_percent, v_discount_applies_to_sale_items
        from customers c
        join customer_types ct on ct.id = c.customer_type_id and ct.deactivated_at is null and ct.business_id = p_business_id
        where c.id = v_customer_id;
    end if;
  else
    insert into customers (business_id, name, phone, address)
      values (p_business_id, p_customer_name, p_customer_phone, p_customer_address)
      returning id into v_customer_id;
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

  if v_discount_percent is not null and v_discount_percent > 0 then
    select coalesce(sum(subtotal), 0) into v_bruto_items
      from booking_items where booking_id = v_booking_id;
    v_bruto_sale := 0;
    if v_discount_applies_to_sale_items then
      select coalesce(sum(subtotal), 0) into v_bruto_sale
        from booking_sale_items where booking_id = v_booking_id;
    end if;
    v_discount_amount := round((v_bruto_items + v_bruto_sale) * v_discount_percent / 100.0);
    update bookings set discount_amount = v_discount_amount where id = v_booking_id;
  end if;

  insert into booking_status_history (booking_id, status, changed_by, changed_by_name)
    values (v_booking_id, p_status, auth.uid(), p_actor_name);

  return query select v_booking_id, v_booking_number, p_status,
    v_discount_type_name, v_discount_percent, coalesce(v_discount_amount, 0);
end;
$$;

revoke all on function create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb
) from public, anon;
grant execute on function create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb
) to authenticated;

-- ----------------------------------------------------------------
-- 5. add_booking_payment -- CREATE OR REPLACE badan fungsi SAJA,
--    signature/parameter/RETURNS TIDAK berubah (aman tanpa drop+create)
--    -- sisa LIVE di dalam kunci sekarang ikut menjumlah
--    booking_extra_charges AKTIF (deleted_at is null).
-- ----------------------------------------------------------------
create or replace function add_booking_payment(
  p_booking_id uuid,
  p_amount numeric,
  p_method text,
  p_note text,
  p_kind text,
  p_created_by_name text
)
returns table (payment_id uuid, new_dp_paid numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_penalty_total numeric;
  v_extra_charges_total numeric;
  v_due numeric;
  v_payment_id uuid;
begin
  select id, business_id, total_price, dp_paid, status
    into v_booking
    from bookings
    where id = p_booking_id
    for update;

  if v_booking is null then
    raise exception 'add_booking_payment: transaksi tidak ditemukan';
  end if;

  if not is_member_of(v_booking.business_id) then
    raise exception 'add_booking_payment: tidak berhak';
  end if;

  if p_kind not in ('dp', 'pelunasan', 'pembayaran', 'koreksi') then
    raise exception 'add_booking_payment: kind tidak valid';
  end if;

  if p_kind = 'koreksi' then
    if not is_owner_of(v_booking.business_id) then
      raise exception 'add_booking_payment: koreksi cuma untuk pemilik usaha';
    end if;
    if p_note is null or btrim(p_note) = '' then
      raise exception 'add_booking_payment: koreksi wajib diisi alasan';
    end if;
    if p_amount >= 0 then
      raise exception 'add_booking_payment: koreksi harus bernilai negatif';
    end if;
    if v_booking.dp_paid + p_amount < 0 then
      raise exception 'add_booking_payment: koreksi membuat total dibayar negatif (sudah dibayar Rp%)', v_booking.dp_paid;
    end if;
  else
    if v_booking.status = 'dibatalkan' then
      raise exception 'add_booking_payment: transaksi sudah dibatalkan, cuma koreksi/refund yang diizinkan';
    end if;

    if p_amount <= 0 then
      raise exception 'add_booking_payment: nominal harus lebih dari 0';
    end if;

    select coalesce(sum(amount), 0) into v_penalty_total
      from penalties where booking_id = p_booking_id;

    -- Biaya Lain (migration 087) -- ikut sisa LIVE, pola sama penalties.
    select coalesce(sum(amount), 0) into v_extra_charges_total
      from booking_extra_charges where booking_id = p_booking_id and deleted_at is null;

    v_due := v_booking.total_price + v_penalty_total + v_extra_charges_total - v_booking.dp_paid;

    if p_amount > v_due then
      raise exception 'add_booking_payment: nominal melebihi sisa tagihan (sisa Rp%)', v_due;
    end if;
  end if;

  insert into booking_payments (booking_id, business_id, amount, method, kind, note, created_by, created_by_name)
    values (p_booking_id, v_booking.business_id, p_amount, p_method, p_kind, p_note, auth.uid(), p_created_by_name)
    returning id into v_payment_id;

  update bookings set dp_paid = dp_paid + p_amount where id = p_booking_id;

  return query select v_payment_id, (v_booking.dp_paid + p_amount);
end;
$$;

-- grant/revoke TIDAK diulang -- signature TIDAK berubah dari migration
-- 067, create or replace mempertahankan privilege yang sudah ada.
