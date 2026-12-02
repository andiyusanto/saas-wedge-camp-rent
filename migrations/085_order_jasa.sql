-- Order Jasa (laundry & reparasi) -- Bagian D brief Gelombang 3
-- (research/brief-gelombang-3-orderjasa-biayalain-dphangus-2026-12.md).
-- Dibangun DI ATAS Jual Cepat/sales (migration 081) -- penjualan biasa
-- (barang langsung lunas dan selesai) TIDAK BERUBAH SAMA SEKALI.
--
-- Pola persis migration 066/067/081 -- idempoten, aman dijalankan ulang.

-- ----------------------------------------------------------------
-- 0. sales.payment_method -- dibuat NOT NULL di migration 081, tapi
--    order jasa "Bayar saat ambil" belum punya cara bayar SAAT order
--    diterima (cara bayarnya baru ditentukan nanti saat Sudah Diambil)
--    -- memaksa staf memilih cara bayar yang belum terjadi akan
--    membuat Riwayat/struk menampilkan cara bayar palsu (koreksi
--    koordinator). Dilonggarkan jadi nullable -- check constraint yang
--    sudah ada (`in ('tunai','transfer','qris')`) otomatis meloloskan
--    NULL tanpa perlu diubah (IN dengan NULL operand = NULL, bukan
--    false, jadi CHECK tidak pernah gagal untuk NULL).
-- ----------------------------------------------------------------
alter table sales alter column payment_method drop not null;

-- ----------------------------------------------------------------
-- 1. service_orders -- 1 baris per sales.id yang merupakan order jasa.
--    Tabel PENDAMPING (bukan kolom campur di sales) -- order jasa punya
--    state-machine (status kerja, janji selesai, harga-bisa-diubah)
--    yang tidak relevan untuk penjualan biasa.
-- ----------------------------------------------------------------
create table if not exists service_orders (
  id            uuid primary key default gen_random_uuid(),
  sale_id       uuid not null unique references sales(id) on delete cascade,
  business_id   uuid not null references businesses(id) on delete cascade,
  work_status   text not null default 'dikerjakan' check (work_status in ('dikerjakan', 'siap_diambil', 'diambil')),
  due_date      date not null,
  due_time      time,
  item_note     text,
  created_at    timestamptz not null default now()
);

create index if not exists service_orders_business_id_work_status_idx on service_orders (business_id, work_status);
create index if not exists service_orders_due_date_idx on service_orders (due_date);

alter table service_orders enable row level security;

drop policy if exists members_select_service_orders on service_orders;
create policy members_select_service_orders on service_orders for select using (is_member_of(business_id));

-- ----------------------------------------------------------------
-- 2. sale_payments -- APPEND-ONLY (pola booking_payments 067), KHUSUS
--    penjualan yang punya service_orders (Jual Cepat biasa TETAP pakai
--    sales.total_price+created_at apa adanya, tidak pernah menulis ke
--    tabel ini). kind: lunas_sekarang (saat terima order, bayar
--    lunas) / saat_ambil (pelunasan penuh waktu Sudah Diambil, order
--    yang sebelumnya "Bayar saat ambil") / kurang_bayar (selisih kalau
--    harga naik SETELAH order sudah lunas, dilunasi saat Sudah
--    Diambil) / koreksi (refund, amount NEGATIF, owner, alasan wajib
--    -- pola add_booking_payment kind='koreksi' 067).
-- ----------------------------------------------------------------
create table if not exists sale_payments (
  id               uuid primary key default gen_random_uuid(),
  sale_id          uuid not null references sales(id) on delete cascade,
  amount           numeric not null,
  method           text check (method in ('tunai', 'transfer', 'qris')),
  kind             text not null check (kind in ('lunas_sekarang', 'saat_ambil', 'kurang_bayar', 'kembalian', 'koreksi')),
  reason           text,
  created_by       uuid references auth.users(id),
  created_by_name  text,
  paid_at          timestamptz not null default now()
);

create index if not exists sale_payments_sale_id_idx on sale_payments (sale_id);

alter table sale_payments enable row level security;

drop policy if exists members_select_sale_payments on sale_payments;
create policy members_select_sale_payments on sale_payments for select using (
  exists (select 1 from sales s where s.id = sale_payments.sale_id and is_member_of(s.business_id))
);

-- ----------------------------------------------------------------
-- 3. Riwayat append-only -- perubahan harga per baris & perubahan
--    status, pola booking_item_changes/booking_reschedules.
-- ----------------------------------------------------------------
create table if not exists service_order_line_price_changes (
  id                 uuid primary key default gen_random_uuid(),
  service_order_id   uuid not null references service_orders(id) on delete cascade,
  sale_line_id       uuid not null references sale_lines(id) on delete cascade,
  old_price          numeric not null,
  new_price          numeric not null,
  reason             text,
  changed_by         uuid references auth.users(id),
  changed_by_name    text,
  changed_at         timestamptz not null default now()
);

create index if not exists service_order_line_price_changes_order_id_idx on service_order_line_price_changes (service_order_id);

create table if not exists service_order_status_history (
  id                 uuid primary key default gen_random_uuid(),
  service_order_id   uuid not null references service_orders(id) on delete cascade,
  old_status         text,
  new_status         text not null,
  changed_by         uuid references auth.users(id),
  changed_by_name    text,
  changed_at         timestamptz not null default now()
);

create index if not exists service_order_status_history_order_id_idx on service_order_status_history (service_order_id);

alter table service_order_line_price_changes enable row level security;
alter table service_order_status_history enable row level security;

drop policy if exists members_select_service_order_line_price_changes on service_order_line_price_changes;
create policy members_select_service_order_line_price_changes on service_order_line_price_changes for select using (
  exists (select 1 from service_orders so where so.id = service_order_line_price_changes.service_order_id and is_member_of(so.business_id))
);
drop policy if exists members_select_service_order_status_history on service_order_status_history;
create policy members_select_service_order_status_history on service_order_status_history for select using (
  exists (select 1 from service_orders so where so.id = service_order_status_history.service_order_id and is_member_of(so.business_id))
);

-- ----------------------------------------------------------------
-- 4. create_quick_sale -- DROP signature LAMA (6 argumen, migration
--    081) eksplisit dulu, baru CREATE dengan parameter ke-7 opsional
--    p_service_order. Menambah parameter lewat create or replace akan
--    mendaftarkan OVERLOAD KEDUA (signature beda = fungsi berbeda di
--    Postgres), bukan replace -- pelajaran migration 073/077 dicatat
--    di CLAUDE.md. Drop+create di sini menjamin HANYA SATU fungsi
--    bernama create_quick_sale yang terdaftar, panggilan lama (6 arg)
--    maupun baru (7 arg, p_service_order punya default null) resolve
--    ke fungsi yang sama.
-- ----------------------------------------------------------------
-- Drop KEDUA signature (lama 6-arg DAN baru 7-arg) sebelum create --
-- idempoten: migration ini dijalankan ulang (atau pernah jalan
-- sebagian) akan menemukan signature baru sudah terdaftar, bukan cuma
-- yang lama.
drop function if exists create_quick_sale(uuid, jsonb, text, text, uuid, text);
drop function if exists create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb);

create function create_quick_sale(
  p_business_id uuid,
  p_items jsonb,
  p_payment_method text,
  p_created_by_name text,
  p_customer_id uuid default null,
  p_customer_name text default null,
  p_service_order jsonb default null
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
  v_has_service boolean;
  v_due_date date;
  v_due_time time;
  v_pay_now boolean;
  v_service_order_id uuid;
  v_pay_later boolean;
begin
  if not is_member_of(p_business_id) then
    raise exception 'create_quick_sale: tidak berhak';
  end if;

  if not business_is_writable(p_business_id) then
    raise exception 'create_quick_sale: akun ini hanya-baca';
  end if;

  perform pg_advisory_xact_lock(hashtext('quick_sale:' || p_business_id::text));

  select timezone into v_biz from businesses where id = p_business_id;

  if p_items is null or jsonb_typeof(p_items) != 'array' or jsonb_array_length(p_items) < 1 then
    raise exception 'create_quick_sale: minimal satu barang/jasa';
  end if;

  if p_customer_id is not null and not exists (
    select 1 from customers where id = p_customer_id and business_id = p_business_id
  ) then
    raise exception 'create_quick_sale: pelanggan bukan milik usaha ini';
  end if;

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

  select bool_or(si.is_service)
  into v_has_service
  from jsonb_to_recordset(p_items) as x(sale_item_id uuid, quantity int)
  join sale_items si on si.id = x.sale_item_id;

  -- Order jasa cuma masuk akal kalau keranjang punya minimal satu jasa
  -- (brief bagian D.1) -- tolak eksplisit alih-alih diam-diam membuat
  -- service_orders untuk penjualan barang murni.
  if p_service_order is not null then
    if not coalesce(v_has_service, false) then
      raise exception 'create_quick_sale: order jasa butuh minimal satu jasa di keranjang';
    end if;

    v_due_date := (p_service_order->>'due_date')::date;
    if v_due_date is null then
      raise exception 'create_quick_sale: janji selesai wajib diisi';
    end if;

    v_due_time := case when p_service_order->>'due_time' is not null and p_service_order->>'due_time' != ''
      then (p_service_order->>'due_time')::time else null end;

    v_pay_now := coalesce((p_service_order->>'pay_now')::boolean, false);
  end if;

  -- cara bayar WAJIB terisi+valid untuk penjualan biasa ATAU order jasa
  -- yang lunas sekarang -- TAPI harus NULL untuk order jasa "Bayar saat
  -- ambil" (cara bayarnya belum ditentukan, baru dipilih nanti saat
  -- Sudah Diambil lewat advance_service_order_status). Koreksi
  -- koordinator poin 3.
  v_pay_later := (p_service_order is not null and not coalesce(v_pay_now, false));

  if v_pay_later then
    if p_payment_method is not null then
      raise exception 'create_quick_sale: cara bayar belum ditentukan untuk order "Bayar saat ambil"';
    end if;
  else
    if p_payment_method is null or p_payment_method not in ('tunai', 'transfer', 'qris') then
      raise exception 'create_quick_sale: cara bayar tidak valid';
    end if;
  end if;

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

  if p_service_order is not null then
    insert into service_orders (sale_id, business_id, due_date, due_time, item_note)
    values (
      v_sale.id,
      p_business_id,
      v_due_date,
      v_due_time,
      nullif(trim(coalesce(p_service_order->>'item_note', '')), '')
    )
    returning id into v_service_order_id;

    if v_pay_now then
      insert into sale_payments (sale_id, amount, method, kind, created_by, created_by_name)
      values (v_sale.id, v_total, p_payment_method, 'lunas_sekarang', auth.uid(), nullif(trim(coalesce(p_created_by_name, '')), ''));
    end if;
  end if;

  return v_sale;
end;
$$;

revoke all on function create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb) from public, anon;
grant execute on function create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb) to authenticated;

-- ----------------------------------------------------------------
-- 5. update_service_order_line_price -- harga jasa bisa diubah per
--    order (brief D.2), HANYA selama work_status='dikerjakan' (koreksi
--    koordinator: "sebelum ditandai Selesai", bukan sampai diambil).
--    Member, TANPA business_is_writable (pola 044 -- menyelesaikan
--    order berjalan, bukan "kerja baru"). sales.total_price ditulis
--    ulang = SUM(sale_lines.subtotal) di transaksi yang SAMA supaya
--    TETAP satu sumber kebenaran untuk Laporan/Pelanggan/Riwayat/struk
--    (koreksi koordinator poin 2 -- mereka tidak berubah membaca
--    total_price apa adanya).
-- ----------------------------------------------------------------
create or replace function update_service_order_line_price(
  p_sale_line_id uuid,
  p_new_price numeric,
  p_changed_by_name text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line_sale_id uuid;
  v_sale record;
  v_order record;
  v_line record;
begin
  -- Baca dulu TANPA lock cuma untuk menemukan sale_id-nya -- lock
  -- SELALU sales dulu (koreksi koordinator poin 4: urutan lock
  -- konsisten sales -> service_orders -> sale_lines/sale_items supaya
  -- tidak deadlock dengan advance_service_order_status/cancel_service_order).
  select sl.sale_id into v_line_sale_id from sale_lines sl where sl.id = p_sale_line_id;

  if v_line_sale_id is null then
    raise exception 'update_service_order_line_price: baris tidak ditemukan';
  end if;

  select id, business_id, status into v_sale from sales where id = v_line_sale_id for update;

  if v_sale.status != 'selesai' then
    raise exception 'update_service_order_line_price: penjualan ini sudah %, tidak bisa diubah', v_sale.status;
  end if;

  select so.id, so.work_status
  into v_order
  from service_orders so
  where so.sale_id = v_line_sale_id
  for update;

  if v_order is null then
    raise exception 'update_service_order_line_price: penjualan ini bukan order jasa';
  end if;

  if not is_member_of(v_sale.business_id) then
    raise exception 'update_service_order_line_price: tidak berhak';
  end if;

  select sl.id, sl.price_at_sale, sl.quantity, sl.sale_item_id
  into v_line
  from sale_lines sl
  where sl.id = p_sale_line_id
  for update;

  if not exists (select 1 from sale_items where id = v_line.sale_item_id and is_service = true) then
    raise exception 'update_service_order_line_price: harga cuma bisa diubah untuk baris jasa';
  end if;

  if v_order.work_status != 'dikerjakan' then
    raise exception 'update_service_order_line_price: order ini sudah %, harga tidak bisa diubah lagi', v_order.work_status;
  end if;

  if p_new_price is null or p_new_price < 0 then
    raise exception 'update_service_order_line_price: harga tidak valid';
  end if;

  insert into service_order_line_price_changes (service_order_id, sale_line_id, old_price, new_price, reason, changed_by, changed_by_name)
  values (v_order.id, p_sale_line_id, v_line.price_at_sale, p_new_price, nullif(trim(coalesce(p_reason, '')), ''), auth.uid(), nullif(trim(coalesce(p_changed_by_name, '')), ''));

  update sale_lines
  set price_at_sale = p_new_price, subtotal = p_new_price * v_line.quantity
  where id = p_sale_line_id;

  update sales
  set total_price = (select coalesce(sum(subtotal), 0) from sale_lines where sale_id = v_line_sale_id)
  where id = v_line_sale_id;
end;
$$;

revoke all on function update_service_order_line_price(uuid, numeric, text, text) from public, anon;
grant execute on function update_service_order_line_price(uuid, numeric, text, text) to authenticated;

-- ----------------------------------------------------------------
-- 6. advance_service_order_status -- transisi HANYA MAJU
--    (dikerjakan->siap_diambil->diambil), member, TANPA writable gate
--    (pola 044). Pindah ke 'diambil' WAJIB sisa=0 SETELAH pembayaran
--    di CALL YANG SAMA:
--    - sisa>0 (harga naik setelah lunas, atau belum pernah bayar sama
--      sekali) -- p_payment_method wajib terisi, insert sale_payments
--      kind='kurang_bayar' sebesar sisa.
--    - sisa<0 (harga TURUN setelah lunas, Lebih Bayar) -- usul
--      koordinator: insert sale_payments kind='kembalian' (negatif,
--      PERSIS sebesar lebih bayar) supaya sisa akhir tepat nol --
--      boleh MEMBER (bukan owner-only) karena nominalnya terkunci
--      otomatis = lebih bayar, bukan refund bebas (beda dari
--      cancel_service_order kind='koreksi' yang owner-only+alasan).
--      Tetap wajib p_payment_method (cara uang kembalian diserahkan).
--    Tolak kalau akhirnya sisa != 0 (defense in depth, jaring
--    pengaman kalau ada baris sale_payments ganjil).
-- ----------------------------------------------------------------
create or replace function advance_service_order_status(
  p_service_order_id uuid,
  p_new_status text,
  p_changed_by_name text,
  p_payment_method text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_sale_id uuid;
  v_order_business_id uuid;
  v_order record;
  v_sale record;
  v_remaining numeric;
  v_valid_transition boolean;
  v_had_payment_before boolean;
begin
  -- Baca dulu TANPA lock cuma untuk menemukan sale_id/business_id --
  -- lock SELALU sales dulu (koreksi koordinator poin 4, urutan sama
  -- dengan update_service_order_line_price/cancel_service_order).
  select so.sale_id, so.business_id into v_order_sale_id, v_order_business_id
  from service_orders so where so.id = p_service_order_id;

  if v_order_sale_id is null then
    raise exception 'advance_service_order_status: order tidak ditemukan';
  end if;

  if not is_member_of(v_order_business_id) then
    raise exception 'advance_service_order_status: tidak berhak';
  end if;

  select id, total_price, status into v_sale from sales where id = v_order_sale_id for update;

  if v_sale.status != 'selesai' then
    raise exception 'advance_service_order_status: penjualan ini sudah %, tidak bisa diubah', v_sale.status;
  end if;

  select so.id, so.work_status
  into v_order
  from service_orders so
  where so.id = p_service_order_id
  for update;

  if p_new_status not in ('dikerjakan', 'siap_diambil', 'diambil') then
    raise exception 'advance_service_order_status: status tidak valid';
  end if;

  v_valid_transition := (v_order.work_status = 'dikerjakan' and p_new_status = 'siap_diambil')
    or (v_order.work_status = 'siap_diambil' and p_new_status = 'diambil');

  if not v_valid_transition then
    raise exception 'advance_service_order_status: tidak bisa pindah dari % ke % (hanya maju satu langkah)', v_order.work_status, p_new_status;
  end if;

  if p_new_status = 'diambil' then
    select exists(select 1 from sale_payments where sale_id = v_sale.id) into v_had_payment_before;
    select v_sale.total_price - coalesce(sum(amount), 0) into v_remaining from sale_payments where sale_id = v_sale.id;

    if v_remaining > 0 then
      if p_payment_method is null or p_payment_method not in ('tunai', 'transfer', 'qris') then
        raise exception 'advance_service_order_status: cara bayar wajib diisi untuk melunasi sisa Rp %', v_remaining;
      end if;

      -- Pembayaran PERTAMA untuk order "Bayar saat ambil" (belum ada
      -- sale_payments sama sekali) dicatat kind 'saat_ambil' -- cuma
      -- menjadi 'kurang_bayar' kalau SUDAH ada pembayaran sebelumnya
      -- (order sudah pernah lunas_sekarang/saat_ambil lalu harga naik
      -- belakangan). Koreksi koordinator poin 5.
      insert into sale_payments (sale_id, amount, method, kind, created_by, created_by_name)
      values (
        v_sale.id, v_remaining, p_payment_method,
        case when v_had_payment_before then 'kurang_bayar' else 'saat_ambil' end,
        auth.uid(), nullif(trim(coalesce(p_changed_by_name, '')), '')
      );

      select v_sale.total_price - coalesce(sum(amount), 0) into v_remaining from sale_payments where sale_id = v_sale.id;
    elsif v_remaining < 0 then
      if p_payment_method is null or p_payment_method not in ('tunai', 'transfer', 'qris') then
        raise exception 'advance_service_order_status: cara bayar wajib diisi untuk mengembalikan lebih bayar Rp %', -v_remaining;
      end if;

      insert into sale_payments (sale_id, amount, method, kind, created_by, created_by_name)
      values (v_sale.id, v_remaining, p_payment_method, 'kembalian', auth.uid(), nullif(trim(coalesce(p_changed_by_name, '')), ''));

      select v_sale.total_price - coalesce(sum(amount), 0) into v_remaining from sale_payments where sale_id = v_sale.id;
    end if;

    if v_remaining != 0 then
      raise exception 'advance_service_order_status: sisa tagihan belum nol (Rp %), tidak bisa ditandai diambil', v_remaining;
    end if;
  end if;

  insert into service_order_status_history (service_order_id, old_status, new_status, changed_by, changed_by_name)
  values (p_service_order_id, v_order.work_status, p_new_status, auth.uid(), nullif(trim(coalesce(p_changed_by_name, '')), ''));

  update service_orders set work_status = p_new_status where id = p_service_order_id;
end;
$$;

revoke all on function advance_service_order_status(uuid, text, text, text) from public, anon;
grant execute on function advance_service_order_status(uuid, text, text, text) to authenticated;

-- ----------------------------------------------------------------
-- 7. cancel_service_order -- owner-only, alasan wajib, HANYA sebelum
--    'diambil'. Reuse logika restore stok non-jasa cancel_quick_sale
--    (duplikasi kecil di sini -- fungsi itu tidak dipanggil langsung
--    supaya validasi status 'selesai' sales miliknya sendiri tidak
--    bentrok dengan status service_orders). Refund opsional lewat
--    sale_payments kind='koreksi' (amount negatif).
-- ----------------------------------------------------------------
create or replace function cancel_service_order(
  p_sale_id uuid,
  p_reason text,
  p_created_by_name text default null,
  p_refund_kind text default 'tidak_ada',
  p_refund_amount numeric default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale record;
  v_order record;
  v_paid numeric;
  v_refund numeric;
begin
  select id, business_id, status into v_sale from sales where id = p_sale_id for update;

  if v_sale is null then
    raise exception 'cancel_service_order: penjualan tidak ditemukan';
  end if;

  select id, work_status into v_order from service_orders where sale_id = p_sale_id for update;

  if v_order is null then
    raise exception 'cancel_service_order: penjualan ini bukan order jasa';
  end if;

  if not is_owner_of(v_sale.business_id) then
    raise exception 'cancel_service_order: hanya owner yang bisa membatalkan';
  end if;

  if p_reason is null or trim(p_reason) = '' then
    raise exception 'cancel_service_order: alasan wajib diisi';
  end if;

  if v_sale.status != 'selesai' then
    raise exception 'cancel_service_order: penjualan ini sudah %, tidak bisa dibatalkan lagi', v_sale.status;
  end if;

  if v_order.work_status = 'diambil' then
    raise exception 'cancel_service_order: order yang sudah diambil tidak bisa dibatalkan';
  end if;

  if p_refund_kind not in ('semua', 'sebagian', 'tidak_ada') then
    raise exception 'cancel_service_order: jenis pengembalian dana tidak valid';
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

  if p_refund_kind != 'tidak_ada' then
    select coalesce(sum(amount), 0) into v_paid from sale_payments where sale_id = p_sale_id;

    v_refund := case when p_refund_kind = 'semua' then v_paid else p_refund_amount end;

    if v_refund is null or v_refund <= 0 then
      raise exception 'cancel_service_order: nominal pengembalian dana tidak valid';
    end if;

    if v_paid - v_refund < 0 then
      raise exception 'cancel_service_order: nominal pengembalian dana melebihi yang sudah dibayar';
    end if;

    insert into sale_payments (sale_id, amount, kind, reason, created_by, created_by_name)
    values (p_sale_id, -v_refund, 'koreksi', p_reason, auth.uid(), nullif(trim(coalesce(p_created_by_name, '')), ''));
  end if;

  update sales
  set status = 'dibatalkan', cancel_reason = p_reason, cancelled_at = now(), cancelled_by = auth.uid()
  where id = p_sale_id;
end;
$$;

revoke all on function cancel_service_order(uuid, text, text, text, numeric) from public, anon;
grant execute on function cancel_service_order(uuid, text, text, text, numeric) to authenticated;

-- ----------------------------------------------------------------
-- 8. Guard cancel_quick_sale (081) -- penjualan yang punya
--    service_orders (order jasa) TIDAK boleh dibatalkan lewat jalur
--    ini (tidak mengecek work_status, tidak menangani refund ke
--    sale_payments) -- koreksi koordinator poin 2. create or replace,
--    signature TIDAK berubah dari 081.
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

  if exists (select 1 from service_orders where sale_id = p_sale_id) then
    raise exception 'cancel_quick_sale: penjualan ini adalah order jasa, pakai cancel_service_order';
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
