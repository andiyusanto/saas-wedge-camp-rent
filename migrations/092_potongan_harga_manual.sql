-- Potongan Harga Manual (Rp) -- research/brief-potongan-manual-2026-12.md
-- (7 Des 2026, peminta Bumi Adventure via IG DM: rental kadang memberi
-- potongan Rp5-10rb ke pelanggan tertentu tanpa label Jenis Pelanggan).
--
-- Berbeda dari diskon member (persen, butuh customer_type_id) dan
-- voucher (otomatis per kelipatan N transaksi) -- potongan ini NOMINAL
-- BEBAS yang staf ketik langsung saat Catat Transaksi/Konfirmasi Pesanan
-- Online, untuk pelanggan APA PUN (berlabel atau tidak), alasan WAJIB
-- kalau > 0 (mencegah penyalahgunaan karyawan -- nama pencatat + alasan
-- selalu tercatat & tampil di Riwayat).
--
-- Snapshot per booking (pola late_fee_waived_* migration 077 -- bukan
-- tabel terpisah, satu angka per transaksi, TIDAK diubah DB constraint
-- "alasan wajib" -- divalidasi di Express/RPC saja, pola 077 yang sama).

-- ----------------------------------------------------------------
-- 1. bookings +3 kolom
-- ----------------------------------------------------------------
alter table bookings add column if not exists manual_discount_amount numeric not null default 0
  check (manual_discount_amount >= 0);
alter table bookings add column if not exists manual_discount_reason text;
alter table bookings add column if not exists manual_discount_by_name text;

-- ----------------------------------------------------------------
-- 2. create_booking_atomic -- DROP signature 20-argumen (migration 090)
--    lalu CREATE 22-argumen (+p_manual_discount_amount,
--    +p_manual_discount_reason). Badan disalin PERSIS dari migration 090
--    (bukan ingatan) ditambah:
--    (i) validasi: amount wajib >= 0 dan bulat (pola extra_charges),
--        alasan wajib trim non-kosong kalau amount > 0, maks 100 karakter;
--    (ii) basis = v_bruto_base YANG SAMA dengan diskon member (alat+paket,
--         + barang jual KALAU discount_applies_to_sale_items aktif --
--         REUSE toggle yang sudah ada, bukan toggle baru), diterapkan
--         PALING TERAKHIR setelah diskon member DAN voucher: diklem ke
--         sisa yang masih ada (v_bruto_base - v_discount_amount -
--         v_voucher_discount_amount), supaya total ketiga potongan
--         tidak pernah melebihi bruto;
--    (iii) p_actor_name yang SUDAH ADA dipakai untuk manual_discount_by_name
--         -- tidak perlu parameter baru untuk pencatat;
--    (iv) total_price SENDIRI TETAP trust-the-client seperti sekarang
--         (tidak direkonstruksi dari komponen-komponen ini) -- snapshot
--         ini murni untuk TAMPILAN (baris struk/Riwayat/Laporan), pola
--         persis discount_amount/voucher_discount_amount yang sudah ada.
-- ----------------------------------------------------------------
drop function if exists create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid
);
drop function if exists create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid,
  numeric, text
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
  p_voucher_id uuid default null,
  p_manual_discount_amount numeric default 0,
  p_manual_discount_reason text default null
)
returns table (
  booking_id uuid, booking_number text, status text,
  discount_type_name text, discount_percent int, discount_amount numeric,
  voucher_id uuid, voucher_discount_amount numeric, voucher_issued_milestone int,
  manual_discount_amount numeric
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
  v_manual_discount_amount numeric := 0;
  v_manual_discount_remaining numeric;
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

  -- Potongan Harga Manual (Rp) -- validasi SEBELUM lock (pola sama
  -- biaya lain di atas): nominal wajib >= 0 dan bulat, alasan wajib
  -- trim non-kosong & maks 100 karakter kalau nominal > 0.
  if p_manual_discount_amount is null or p_manual_discount_amount < 0
     or p_manual_discount_amount <> trunc(p_manual_discount_amount) then
    raise exception 'create_booking_atomic: potongan manual tidak valid';
  end if;
  if p_manual_discount_amount > 0 then
    if p_manual_discount_reason is null or length(trim(p_manual_discount_reason)) = 0 then
      raise exception 'create_booking_atomic: alasan potongan manual wajib diisi';
    end if;
    if length(trim(p_manual_discount_reason)) > 100 then
      raise exception 'create_booking_atomic: alasan potongan manual maksimal 100 karakter';
    end if;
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

  -- Bruto alat+paket -- basis diskon member, voucher, DAN potongan
  -- manual (dihitung TANPA KONDISI, lihat migration 087/090). Barang
  -- jual ikut HANYA kalau discount_applies_to_sale_items aktif --
  -- toggle yang SAMA dipakai untuk ketiganya (potongan manual TIDAK
  -- punya toggle sendiri, brief minta reuse).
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

  -- Potongan Harga Manual (Rp) -- SELALU diterapkan TERAKHIR, setelah
  -- diskon member DAN voucher, diklem ke sisa bruto yang masih ada
  -- (tidak pernah membuat total ketiga potongan melebihi v_bruto_base).
  -- Tidak terikat toggle voucher_combine_with_member_discount -- itu
  -- cuma soal member vs voucher, potongan manual independen dari
  -- keduanya (brief: "staf masih bisa kasih potongan apa pun yang
  -- sudah berlaku").
  if p_manual_discount_amount > 0 then
    v_manual_discount_remaining := greatest(0, v_bruto_base - coalesce(v_discount_amount, 0) - v_voucher_discount_amount);
    v_manual_discount_amount := least(p_manual_discount_amount, v_manual_discount_remaining);
    update bookings set
      manual_discount_amount = v_manual_discount_amount,
      manual_discount_reason = trim(p_manual_discount_reason),
      manual_discount_by_name = p_actor_name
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
      select count(*) + 1 into v_seq
        from customer_voucher_rental_counts
        where business_id = p_business_id and customer_id = v_customer_id and revoked_at is null;

      insert into customer_voucher_rental_counts (business_id, customer_id, booking_id, sequence_no)
        values (p_business_id, v_customer_id, v_booking_id, v_seq)
        returning id into v_ledger_id;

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
    p_voucher_id, coalesce(v_voucher_discount_amount, 0), v_voucher_issued_milestone,
    v_manual_discount_amount;
end;
$$;

revoke all on function create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid,
  numeric, text
) from public, anon;
grant execute on function create_booking_atomic(
  uuid, uuid, text, text, text, text, date, date, text,
  numeric, numeric, text, jsonb, jsonb, jsonb, text, boolean, text, jsonb, uuid,
  numeric, text
) to authenticated;
