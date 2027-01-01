-- ============================================================
-- Migration 101 — Akun demo dapat masa aktif 14 hari tiap reset
-- ============================================================
-- Masalah: subscription akun demo masih active_until 2026-12-31
-- (default_trial_active_until lama) -- sudah lewat, jadi tab Langganan
-- demo tampil status Tenggang, membingungkan pengunjung demo walau
-- akun demo TIDAK PERNAH terkunci (pengecualian sudah ada di
-- business_is_writable, migration 044, tidak disentuh migration ini).
--
-- reset_demo_bookings(): definisi TERAKHIR adalah migration 091 (fix
-- siklus FK voucher, BUKAN migration 086 -- 086 sudah diredefinisi
-- ulang di 091 sebelum migration ini). Signature/grant/revoke TIDAK
-- berubah dari 091, jadi create or replace aman. Badan fungsi disalin
-- UTUH dari 091 + satu blok UPDATE baru DI AKHIR (setelah guard demo
-- lolos dan semua DELETE/UPDATE booking+voucher selesai, BUKAN sebelum
-- -- urutan ini disengaja supaya kalau blok lama gagal di tengah,
-- transaksi batal total termasuk UPDATE subscriptions ini, bukan
-- meninggalkan active_until ter-reset padahal booking lama masih ada).
create or replace function reset_demo_bookings(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  is_demo_owner boolean;
  v_updated int;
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
  -- menolkan bookings.voucher_id SEBELUM customer_vouchers dihapus,
  -- baru voucher itu sendiri. (PERSIS migration 091, tidak diubah.)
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
  -- & status, tidak perlu DELETE manual per tabel. (PERSIS migration 091.)
  delete from sales
    where business_id = p_business_id;

  -- === BARU migration 101: masa aktif demo 14 hari tiap reset ===
  -- Cuma kolom active_until -- TIDAK menyentuh founder_price_until/
  -- perkenalan_price_until/perkenalan_locked_forever/plan/dst, TIDAK
  -- menyentuh subscription_payments/subscription_gifts sama sekali.
  -- subscriptions.business_id adalah primary key (migration 044), jadi
  -- UPDATE ini diharapkan kena TEPAT 1 baris -- kalau 0 (baris belum
  -- ada sama sekali) atau >1 (seharusnya mustahil, PK), raise exception
  -- eksplisit (bukan fallback insert diam-diam, bukan diabaikan).
  update subscriptions
  set active_until = (now() at time zone 'Asia/Jakarta')::date + 14
  where business_id = p_business_id;
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'reset_demo_bookings: subscriptions ter-update % baris (harus tepat 1) untuk business_id %', v_updated, p_business_id;
  end if;
end;
$$;

revoke all on function reset_demo_bookings(uuid) from public;
revoke all on function reset_demo_bookings(uuid) from anon;
grant execute on function reset_demo_bookings(uuid) to authenticated;
