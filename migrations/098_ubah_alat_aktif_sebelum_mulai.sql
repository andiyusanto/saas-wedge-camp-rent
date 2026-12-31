-- Ubah Alat untuk transaksi Sedang Disewa sampai tanggal Mulai Sewa
-- (brief 1 Jan 2027, janji ke vendor Yusuf/Rintis, target rilis <=8 Jan).
--
-- Sebelumnya Ubah Alat cuma berlaku untuk status 'dipesan'. Diperluas:
-- status 'aktif' JUGA boleh, SELAMA hari ini (dihitung di zona rental,
-- businesses.timezone, pola sama generate_booking_number_sql/
-- create_booking_atomic migration 070/072) <= bookings.start_date.
-- Setelah tanggal itu lewat, tetap tertutup seperti sebelumnya (tidak
-- berubah untuk kasus itu).
--
-- apply_booking_item_changes (migration 064, definisi TERAKHIR/aktif
-- sebelum migration ini -- diverifikasi lewat grep, tidak di-redefinisi
-- lagi sejak 064 walau 066/081 menambah pembungkus
-- apply_booking_item_and_sale_changes yang memanggilnya) -- CREATE OR
-- REPLACE, signature (uuid, jsonb, numeric, text, text) dan
-- `returns void` TIDAK berubah, jadi aman tanpa risiko overload (beda
-- dari kasus parameter baru di migration 073/077/085/087/089/090).
-- apply_booking_item_and_sale_changes (migration 081) TIDAK disentuh
-- sama sekali -- gerbang status didelegasikan sepenuhnya lewat
-- `perform apply_booking_item_changes(...)` di awal badannya, jadi
-- otomatis ikut perubahan ini tanpa perlu redefinisi terpisah.
--
-- Stok TETAP divalidasi persis seperti sekarang (checkStockForNewDates/
-- usedUnitsOn Express, excludeBookingId mengecualikan booking ini
-- sendiri) -- RPC ini sendiri tidak pernah menyentuh logika stok sama
-- sekali, jadi tidak ada perubahan di sini untuk itu. Blok stok untuk
-- booking 'aktif' sudah dijangkarkan ke least(start_date, tanggal
-- picked_up_at) sejak migration 072 (usedUnitsOn), konsisten dengan
-- gerbang baru ini tanpa perlu disentuh lagi.
create or replace function apply_booking_item_changes(
  p_booking_id uuid,
  p_new_items jsonb,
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
  v_old_items jsonb;
  v_new_items jsonb;
  v_today date;
begin
  select id, business_id, status, total_price, start_date
  into v_booking
  from bookings
  where id = p_booking_id
  for update;

  if v_booking is null then
    raise exception 'apply_booking_item_changes: transaksi tidak ditemukan';
  end if;

  if not is_member_of(v_booking.business_id) then
    raise exception 'apply_booking_item_changes: tidak berhak';
  end if;

  if not business_is_writable(v_booking.business_id) then
    raise exception 'apply_booking_item_changes: akun ini hanya-baca, tidak bisa mengubah transaksi';
  end if;

  if v_booking.status != 'dipesan' and v_booking.status != 'aktif' then
    raise exception 'apply_booking_item_changes: Ubah Alat cuma berlaku untuk transaksi berstatus Siap Diambil atau Sedang Disewa sebelum Mulai Sewa';
  end if;

  if v_booking.status = 'aktif' then
    select (now() at time zone coalesce(b.timezone, 'Asia/Jakarta'))::date
    into v_today
    from businesses b
    where b.id = v_booking.business_id;

    if v_today > v_booking.start_date then
      raise exception 'apply_booking_item_changes: Ubah Alat untuk transaksi Sedang Disewa cuma bisa sebelum atau tepat di tanggal Mulai Sewa';
    end if;
  end if;

  if p_new_items is null or jsonb_typeof(p_new_items) != 'array' or jsonb_array_length(p_new_items) < 1 then
    raise exception 'apply_booking_item_changes: minimal satu alat harus tersisa';
  end if;

  if p_new_total_price is null or p_new_total_price < 0 then
    raise exception 'apply_booking_item_changes: total harga tidak valid';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_new_items) as x(item_id uuid, quantity int, bundle_id uuid)
    left join items i on i.id = x.item_id and i.business_id = v_booking.business_id
    left join booking_items bi_existing on bi_existing.booking_id = p_booking_id and bi_existing.item_id = x.item_id
    left join bundles bnd on bnd.id = x.bundle_id and bnd.business_id = v_booking.business_id
    where x.item_id is null
       or x.quantity is null
       or x.quantity < 1
       or i.id is null
       or (bi_existing.item_id is null and i.deactivated_at is not null)
       or (x.bundle_id is not null and bnd.id is null)
  ) then
    raise exception 'apply_booking_item_changes: ada alat/paket yang tidak valid, bukan milik usaha ini, alat baru yang nonaktif, atau jumlah tidak valid';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id', bi.item_id,
           'name', i.name,
           'quantity', bi.quantity,
           'subtotal', bi.subtotal
         )), '[]'::jsonb)
  into v_old_items
  from booking_items bi
  join items i on i.id = bi.item_id
  where bi.booking_id = p_booking_id;

  delete from booking_items where booking_id = p_booking_id;

  insert into booking_items (
    booking_id, item_id, quantity, price_at_booking, subtotal,
    day2_rate_at_booking, day3_rate_at_booking, day4_rate_at_booking,
    day5_rate_at_booking, extra_day_rate_at_booking,
    bundle_id, bundle_instance_id, bundle_name, bundle_quantity
  )
  select
    p_booking_id,
    (x->>'item_id')::uuid,
    (x->>'quantity')::int,
    (x->>'price_at_booking')::numeric,
    (x->>'subtotal')::numeric,
    (x->>'day2_rate_at_booking')::numeric,
    (x->>'day3_rate_at_booking')::numeric,
    (x->>'day4_rate_at_booking')::numeric,
    (x->>'day5_rate_at_booking')::numeric,
    (x->>'extra_day_rate_at_booking')::numeric,
    (x->>'bundle_id')::uuid,
    (x->>'bundle_instance_id')::uuid,
    x->>'bundle_name',
    (x->>'bundle_quantity')::int
  from jsonb_array_elements(p_new_items) as x;

  select jsonb_agg(jsonb_build_object(
           'item_id', (x->>'item_id')::uuid,
           'name', i.name,
           'quantity', (x->>'quantity')::int,
           'subtotal', (x->>'subtotal')::numeric
         ))
  into v_new_items
  from jsonb_array_elements(p_new_items) as x
  join items i on i.id = (x->>'item_id')::uuid;

  update bookings set total_price = p_new_total_price where id = p_booking_id;

  insert into booking_item_changes (
    booking_id, business_id, old_items, new_items, old_total_price, new_total_price,
    reason, changed_by, changed_by_name
  ) values (
    p_booking_id, v_booking.business_id, v_old_items, v_new_items, v_booking.total_price, p_new_total_price,
    nullif(trim(coalesce(p_reason, '')), ''), auth.uid(), p_changed_by_name
  );
end;
$$;

revoke all on function apply_booking_item_changes(uuid, jsonb, numeric, text, text) from public, anon;
grant execute on function apply_booking_item_changes(uuid, jsonb, numeric, text, text) to authenticated;
