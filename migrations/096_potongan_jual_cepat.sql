-- Potongan Harga Manual (Rp) di Jual Cepat -- FREEZE EXCEPTION, peminta
-- vendor Varisha, disetujui Andi 20 Des 2026 (research/brief-varisha-2-
-- potongan-filter-2026-12.md).
--
-- Mengikuti pola Potongan Harga Manual sisi SEWA yang sudah ada
-- (migration 092, bookings.manual_discount_*) -- nominal BEBAS yang
-- staf ketik langsung saat Jual Barang, alasan WAJIB kalau > 0, nama
-- pencatat SELALU tercatat (dari p_created_by_name yang sudah ada,
-- RESOLVE dari business_members/owner_name di Express -- bukan email
-- staf mentah, pola sama 081).
--
-- Peran: create_quick_sale SUDAH digerbang is_member_of+business_is_
-- writable (BUKAN owner-only) -- sama seperti create_booking_atomic
-- (092) yang juga tidak owner-only untuk potongan manual sisi sewa.
-- Potongan Jual Cepat MENGIKUTI gerbang yang SAMA, tidak menambah aturan
-- role baru.
--
-- Keputusan scoping (dilaporkan ke koordinator terpisah dari migration
-- ini): potongan HANYA untuk Jual Cepat BIASA (tanpa service_order).
-- Order Jasa (migration 085) menulis ulang sales.total_price =
-- SUM(sale_lines.subtotal) di update_service_order_line_price() setiap
-- kali harga jasa per baris diubah -- menambah potongan ke situ berarti
-- rumus itu harus tahu & re-klem potongan tiap kali harga baris berubah
-- (termasuk kasus potongan > subtotal baru setelah harga diturunkan),
-- plus interaksi dengan sisa tagihan advance_service_order_status yang
-- membaca total_price apa adanya. Potongan dan Order Jasa SALING
-- MENIADAKAN di v1 -- RPC menolak keduanya dipakai bersamaan sekaligus
-- (lihat validasi di bawah), bukan diam-diam diabaikan.

-- ----------------------------------------------------------------
-- 1. sales +3 kolom (pola bookings.manual_discount_* migration 092)
-- ----------------------------------------------------------------
alter table sales add column if not exists manual_discount_amount numeric not null default 0
  check (manual_discount_amount >= 0);
alter table sales add column if not exists manual_discount_reason text;
alter table sales add column if not exists manual_discount_by_name text;

-- ----------------------------------------------------------------
-- 2. create_quick_sale -- DROP SEMUA signature lama (6-arg migration
--    081, 7-arg migration 085) lalu CREATE 9-arg (+p_manual_discount_
--    amount, +p_manual_discount_reason, keduanya default supaya payload
--    Express lama tanpa dua field ini tetap resolve tanpa ambigu --
--    pelajaran migration 073/077/085/087/089/090, JANGAN create or
--    replace saat menambah parameter).
-- ----------------------------------------------------------------
drop function if exists create_quick_sale(uuid, jsonb, text, text, uuid, text);
drop function if exists create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb);
drop function if exists create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb, numeric, text);

create function create_quick_sale(
  p_business_id uuid,
  p_items jsonb,
  p_payment_method text,
  p_created_by_name text,
  p_customer_id uuid default null,
  p_customer_name text default null,
  p_service_order jsonb default null,
  p_manual_discount_amount numeric default 0,
  p_manual_discount_reason text default null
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
  v_manual_discount_amount numeric := 0;
begin
  if not is_member_of(p_business_id) then
    raise exception 'create_quick_sale: tidak berhak';
  end if;

  if not business_is_writable(p_business_id) then
    raise exception 'create_quick_sale: akun ini hanya-baca';
  end if;

  -- Potongan Harga Manual -- validasi BENTUK (amount wajib >= 0 dan
  -- bulat, alasan wajib trim non-kosong + maks 100 karakter kalau
  -- amount > 0) SEBELUM lock, pola sama migration 092. Pengecualian
  -- dengan subtotal baru bisa dicek SETELAH subtotal dihitung (lihat
  -- bawah), karena harga baris berasal dari katalog di dalam fungsi
  -- ini, bukan dari payload.
  if p_manual_discount_amount is null or p_manual_discount_amount < 0
     or p_manual_discount_amount <> trunc(p_manual_discount_amount) then
    raise exception 'create_quick_sale: potongan tidak valid';
  end if;
  if p_manual_discount_amount > 0 then
    if p_manual_discount_reason is null or length(trim(p_manual_discount_reason)) = 0 then
      raise exception 'create_quick_sale: alasan potongan wajib diisi';
    end if;
    if length(trim(p_manual_discount_reason)) > 100 then
      raise exception 'create_quick_sale: alasan potongan maksimal 100 karakter';
    end if;
    -- Keputusan scoping (lihat catatan di atas file) -- potongan dan
    -- Order Jasa saling meniadakan di v1.
    if p_service_order is not null then
      raise exception 'create_quick_sale: potongan belum didukung untuk Order Jasa';
    end if;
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

  -- Potongan Harga Manual -- tolak (bukan klem diam-diam, beda dari
  -- sisi sewa yang bisa diklem ke sisa setelah diskon member/voucher)
  -- kalau melebihi subtotal baris: Jual Cepat tidak punya diskon
  -- member/voucher yang bisa "menyerap" kelebihan itu, jadi potongan >
  -- subtotal selalu berarti staf salah ketik, lebih aman ditolak keras
  -- (brief eksplisit: "must not exceed the line-items subtotal").
  if p_manual_discount_amount > v_total then
    raise exception 'create_quick_sale: potongan tidak boleh melebihi subtotal (Rp %)', v_total;
  end if;
  v_manual_discount_amount := p_manual_discount_amount;

  insert into sales (
    business_id, sale_number, customer_id, customer_name, payment_method, total_price, created_by, created_by_name,
    manual_discount_amount, manual_discount_reason, manual_discount_by_name
  )
  values (
    p_business_id,
    generate_sale_number_sql(p_business_id, v_biz.timezone),
    p_customer_id,
    nullif(trim(coalesce(p_customer_name, '')), ''),
    p_payment_method,
    v_total - v_manual_discount_amount,
    auth.uid(),
    nullif(trim(coalesce(p_created_by_name, '')), ''),
    v_manual_discount_amount,
    case when v_manual_discount_amount > 0 then trim(p_manual_discount_reason) else null end,
    case when v_manual_discount_amount > 0 then nullif(trim(coalesce(p_created_by_name, '')), '') else null end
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

revoke all on function create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb, numeric, text) from public, anon;
grant execute on function create_quick_sale(uuid, jsonb, text, text, uuid, text, jsonb, numeric, text) to authenticated;
