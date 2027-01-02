-- Migration 105: Perbarui voucher lama ke setelan baru (brief D#26, 2 Jan 2027)
-- Keputusan: research/keputusan/2026-12-20-voucher-setia-perbarui-voucher-lama-januari.md
-- (opsi a, diputuskan Andi 20 Des 2026).
--
-- Voucher (customer_vouchers, migration 090) dibekukan (SNAPSHOT) saat
-- terbit -- voucher_type/voucher_value/voucher_percent_cap di baris
-- voucher itu sendiri, bukan pointer ke businesses. Mengganti setelan
-- Voucher Setia di Kelola Usaha TIDAK PERNAH mengubah voucher yang sudah
-- terbit, sampai fitur ini: owner bisa secara EKSPLISIT (checkbox,
-- default TIDAK dicentang di frontend) memperbarui voucher berstatus
-- 'tersedia' (belum dipakai) ke bentuk/nilai/batas TERBARU. Voucher
-- 'terpakai'/'dicabut' TIDAK PERNAH disentuh. Riwayat (customer_voucher_
-- rental_counts, milestone yang sudah lewat) TIDAK dihitung mundur --
-- opsi (b) di keputusan di atas ditolak.
--
-- Jejak audit: 2 kolom nullable di customer_vouchers (updated_at/
-- updated_by_name) -- dipilih dibanding tabel riwayat terpisah karena
-- ini SATU kejadian per voucher (nilai lama tidak perlu diingat, beda
-- dari booking_reschedules/booking_item_changes yang memang perlu
-- before/after per baris) -- pola sama late_fee_waived_* (migration 077).
--
-- Konkurensi: RPC ini TIDAK memakai advisory lock terpisah -- UPDATE
-- SQL biasa pada customer_vouchers SUDAH mengunci tiap baris yang
-- disentuhnya (row-level lock bawaan Postgres), jadi otomatis
-- bersaing dengan benar melawan `select ... for update` pada baris
-- voucher yang sama di dalam create_booking_atomic (migration 090): kalau
-- create_booking_atomic sedang memakai satu voucher (sudah mengunci
-- baris itu), UPDATE di sini menunggu sampai transaksi itu selesai,
-- lalu mengevaluasi ulang WHERE status='tersedia' terhadap versi
-- TERBARU baris itu (semantik READ COMMITTED Postgres) -- voucher yang
-- barusan berubah jadi 'terpakai' otomatis TIDAK ikut ter-update,
-- tanpa perlu kode tambahan apa pun.
--
-- Verifikasi read-only SETELAH migration ini dijalankan (laporkan
-- hasilnya, tidak mengubah data apa pun):
--   select column_name, data_type from information_schema.columns
--   where table_name = 'customer_vouchers'
--     and column_name in ('updated_at', 'updated_by_name');
--   -- harus 2 baris
--   select proname, prosecdef from pg_proc
--   where proname = 'update_available_vouchers_to_current_settings';
--   -- harus 1 baris, prosecdef = true
--   select has_function_privilege('anon', 'update_available_vouchers_to_current_settings(uuid)', 'execute') as anon_exec,
--          has_function_privilege('authenticated', 'update_available_vouchers_to_current_settings(uuid)', 'execute') as authenticated_exec;
--   -- harus 1 baris, anon_exec = false, authenticated_exec = true

alter table customer_vouchers
  add column if not exists updated_at timestamptz,
  add column if not exists updated_by_name text;

create or replace function update_available_vouchers_to_current_settings(p_business_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_biz record;
  v_actor_name text;
  v_updated_count int;
begin
  if not is_owner_of(p_business_id) then
    raise exception 'Hanya pemilik usaha yang bisa memperbarui voucher.' using errcode = '42501';
  end if;

  select voucher_type, voucher_value, voucher_percent_cap, owner_name
    into v_biz
    from businesses
    where id = p_business_id;

  if not found then
    raise exception 'Usaha tidak ditemukan.' using errcode = 'P0002';
  end if;

  if v_biz.voucher_type is null or v_biz.voucher_value is null then
    raise exception 'Setelan voucher belum lengkap -- simpan setelan voucher dulu sebelum memperbarui voucher lama.'
      using errcode = '22023';
  end if;

  v_actor_name := coalesce(v_biz.owner_name, 'Pemilik usaha');

  update customer_vouchers
    set voucher_type = v_biz.voucher_type,
        voucher_value = v_biz.voucher_value,
        voucher_percent_cap = v_biz.voucher_percent_cap,
        updated_at = now(),
        updated_by_name = v_actor_name
    where business_id = p_business_id
      and status = 'tersedia';

  get diagnostics v_updated_count = row_count;
  return v_updated_count;
end;
$$;

revoke all on function update_available_vouchers_to_current_settings(uuid) from public, anon;
grant execute on function update_available_vouchers_to_current_settings(uuid) to authenticated;
