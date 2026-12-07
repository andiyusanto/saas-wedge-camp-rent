-- reset_demo_bookings() -- perbaikan bug regresi migration 090: fungsi ini
-- TIDAK PERNAH menghapus `customer_voucher_rental_counts`/`customer_vouchers`
-- milik business demo sebelum menghapus `bookings`. Kedua tabel itu (migration
-- 090) mereferensikan bookings(id) lewat `issued_by_booking_id`/
-- `used_by_booking_id`/`booking_id` TANPA `on delete cascade` (beda dari
-- booking_extra_charges/booking_payments yang cascade) -- begitu voucher
-- apa pun pernah diterbitkan/dipakai di demo, reset_demo_bookings() gagal
-- total dengan foreign key violation (23503), bukan cuma voucher yang
-- tersisa. Ditemukan lewat verifikasi live migration 090 (bukan dugaan):
-- POST /api/demo/reset gagal 409 "update or delete on table bookings
-- violates foreign key constraint customer_vouchers_issued_by_booking_id_fkey"
-- setelah uji konkurensi voucher di demo.
--
-- Fix: ledger DELETE dulu, lalu NULL-kan bookings.voucher_id, baru voucher
-- DELETE -- FK MELINGKAR ditemukan review koordinator sebelum dijalankan:
-- bookings.voucher_id -> customer_vouchers(id) DAN
-- customer_vouchers.issued_by_booking_id/used_by_booking_id -> bookings(id),
-- dua-duanya TANPA cascade. Versi pertama migration ini langsung delete
-- customer_vouchers sebelum bookings dihapus -- begitu ADA booking (termasuk
-- yang sudah dibatalkan; reverse_voucher_effects_for_cancelled_booking tidak
-- menolkan bookings.voucher_id, cuma mengembalikan status vouchernya) yang
-- bookings.voucher_id-nya masih terisi, delete customer_vouchers itu sendiri
-- gagal FK -- reset tetap rusak, kasus yang SAMA PERSIS seperti bug yang mau
-- diperbaiki. UPDATE pemutus siklus ini aman dari trigger lain: satu-satunya
-- trigger BEFORE UPDATE di bookings (guard_cancel_settlement_columns,
-- migration 088) cuma menjaga 6 kolom cancel_*, tidak menyentuh voucher_id.
-- create or replace ulang persis isi migration 086 (redefinisi terakhir,
-- diverifikasi grep -- 087/088/089/090 tidak meredefinisi fungsi ini) +
-- 1 UPDATE + 2 DELETE baru. Signature/grant/revoke TIDAK berubah.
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

  -- Voucher Pelanggan Setia (migration 090) -- ledger dulu (cuma scoped
  -- business_id, tidak ada FK melingkar), LALU putus siklus FK dengan
  -- menolkan bookings.voucher_id SEBELUM customer_vouchers dihapus (lihat
  -- catatan di atas), baru voucher itu sendiri.
  delete from customer_voucher_rental_counts
    where business_id = p_business_id;
  update bookings set voucher_id = null
    where business_id = p_business_id and voucher_id is not null;
  delete from customer_vouchers
    where business_id = p_business_id;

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
