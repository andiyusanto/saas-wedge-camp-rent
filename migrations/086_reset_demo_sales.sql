-- reset_demo_bookings() diperluas: ikut menghapus `sales` milik business
-- demo (brief Gelombang 3, migration 085 review koordinator) --
-- Jual Cepat (migration 081) TERNYATA punya penumpukan yang sama seperti
-- bookings sebelum migration 036: fungsi ini TIDAK PERNAH menghapus
-- `sales` sama sekali sejak 081 dibuat, jadi penjualan demo (termasuk
-- Order Jasa, migration 085) akan menumpuk selamanya begitu demo dipakai
-- untuk mencoba Jual Barang/Order Jasa.
--
-- CUKUP satu DELETE dari `sales` -- `sale_lines`/`service_orders`/
-- `sale_payments`/`service_order_line_price_changes`/
-- `service_order_status_history` SEMUANYA sudah `on delete cascade` ke
-- `sales(id)` (migration 081/085), jadi terhapus otomatis tanpa perlu
-- urutan manual seperti booking_items/deposits/penalties/dst.
--
-- create or replace ulang persis isi migration 061 (redefinisi
-- terakhir, diverifikasi lewat grep -- 068 cuma menambah FK CASCADE,
-- tidak meredefinisi badan fungsi), ditambah SATU baris delete `sales`.
-- Signature/grant/revoke TIDAK berubah dari 036/037/055/061.
create or replace function reset_demo_bookings(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  is_demo_owner boolean;
begin
  select exists (
    select 1
    from business_members bm
    where bm.business_id = p_business_id
      and bm.role = 'owner'
      and bm.email = 'demo.pemilik@sewalog.test'
      and bm.user_id = auth.uid()
      and lower(auth.jwt() ->> 'email') = 'demo.pemilik@sewalog.test'
  ) into is_demo_owner;

  if not is_demo_owner then
    raise exception 'reset_demo_bookings: business_id bukan business demo, atau pemanggil bukan owner demo yang login';
  end if;

  delete from booking_request_items
    where booking_request_id in (select id from booking_requests where business_id = p_business_id);
  delete from booking_requests
    where business_id = p_business_id;

  delete from booking_item_changes
    where business_id = p_business_id;
  delete from booking_reschedules
    where business_id = p_business_id;
  delete from booking_status_history
    where booking_id in (select id from bookings where business_id = p_business_id);
  delete from penalties
    where booking_id in (select id from bookings where business_id = p_business_id);
  delete from deposits
    where booking_id in (select id from bookings where business_id = p_business_id);
  delete from booking_items
    where booking_id in (select id from bookings where business_id = p_business_id);
  delete from bookings
    where business_id = p_business_id;

  -- Jual Cepat + Order Jasa (migration 081/085) -- cascade otomatis
  -- membersihkan sale_lines/service_orders/sale_payments/riwayat harga
  -- & status, tidak perlu DELETE manual per tabel.
  delete from sales
    where business_id = p_business_id;
end;
$$;

revoke all on function reset_demo_bookings(uuid) from public;
revoke all on function reset_demo_bookings(uuid) from anon;
grant execute on function reset_demo_bookings(uuid) to authenticated;
