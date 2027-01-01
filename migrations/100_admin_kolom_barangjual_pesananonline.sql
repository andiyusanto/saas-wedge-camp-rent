-- ============================================================
-- Migration 100 — Alat Admin: kolom Barang Jual/Jasa aktif +
-- Pesanan Online (status + jumlah masuk/dikonfirmasi per bulan metrik)
-- Lanjutan brief 27 Des 2026 "kolom Barang Jual aktif & Jasa aktif",
-- disetujui Andi, kelompok B. TIDAK ADA angka Rupiah baru di sini --
-- nilai transaksi (txn_value_month) tetap digerbang ADMIN_SHOW_TXN_VALUE
-- yang sudah ada, tidak disentuh migration ini.
-- ============================================================

-- admin_list_businesses: RETURNS TABLE berubah (5 kolom baru), jadi
-- WAJIB drop signature lama dulu, baru create function baru -- BUKAN
-- create or replace (akan mendaftarkan overload kedua, pelajaran
-- migration 073/077/079/085/087/089/090). Badan fungsi disalin UTUH
-- dari definisi TERAKHIR (migration 080), bukan dari ingatan -- diff
-- dari 080 cuma: 5 kolom baru di RETURNS TABLE, 5 subquery baru di
-- inner_q, dan union kolom-kolom itu ke SELECT luar. Grant/revoke,
-- paginasi (p_limit/p_offset), total_count, cast ::int, pengecualian
-- is_demo_business()/is_internal_business() -- semuanya TIDAK berubah.
drop function if exists admin_list_businesses(text, date, date, int, int);

create function admin_list_businesses(
  p_query text default null,
  p_signup_month date default null,
  p_metrics_month date default (date_trunc('month', now() at time zone 'Asia/Jakarta'))::date,
  p_limit int default 50,
  p_offset int default 0
)
returns table (
  business_id       uuid,
  name               text,
  owner_email        text,
  active_until       date,
  plan               text,
  status             text,
  signed_up_at       timestamptz,
  founder_override   boolean,
  founder_price_until date,
  perkenalan_price_until date,
  perkenalan_locked_forever boolean,
  active_items_count  int,
  txn_count_month     int,
  txn_value_month     numeric,
  last_active_date    date,
  referred_by_name    text,
  -- === BARU migration 100 ===
  sale_items_active_count int,
  service_items_active_count int,
  ordering_enabled boolean,
  booking_requests_count_month int,
  booking_requests_confirmed_month int,
  -- === akhir tambahan migration 100 ===
  total_count         bigint
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  metrics_month_norm  date := date_trunc('month', coalesce(p_metrics_month, (now() at time zone 'Asia/Jakarta')::date));
  signup_month_norm   date := case when p_signup_month is null then null else date_trunc('month', p_signup_month)::date end;
  metrics_month_start date := metrics_month_norm;
  metrics_month_end   date := (metrics_month_norm + interval '1 month')::date;
  safe_limit  int := least(greatest(coalesce(p_limit, 50), 1), 200);
  safe_offset int := greatest(coalesce(p_offset, 0), 0);
begin
  if not is_app_admin() then
    raise exception 'admin_list_businesses: tidak berhak';
  end if;

  return query
  select
    inner_q.id, inner_q.name, inner_q.owner_email, inner_q.active_until, inner_q.plan, inner_q.status, inner_q.signed_up_at,
    inner_q.founder_override, inner_q.founder_price_until, inner_q.perkenalan_price_until, inner_q.perkenalan_locked_forever,
    inner_q.active_items_count, inner_q.txn_count_month, inner_q.txn_value_month, inner_q.last_active_date,
    inner_q.referred_by_name,
    inner_q.sale_items_active_count, inner_q.service_items_active_count, inner_q.ordering_enabled,
    inner_q.booking_requests_count_month, inner_q.booking_requests_confirmed_month,
    count(*) over () as total_count
  from (
    select distinct on (b.id)
      b.id,
      b.name,
      u.email::text as owner_email,
      s.active_until,
      s.plan,
      case
        when s.active_until is null then 'aktif'
        when (now() at time zone 'Asia/Jakarta')::date <= s.active_until then 'aktif'
        when (now() at time zone 'Asia/Jakarta')::date <= (s.active_until + 7) then 'tenggang'
        else 'hanya-baca'
      end as status,
      b.created_at as signed_up_at,
      s.founder_override,
      s.founder_price_until,
      s.perkenalan_price_until,
      s.perkenalan_locked_forever,
      (select count(*) from items i where i.business_id = b.id and i.deactivated_at is null)::int as active_items_count,
      (
        select count(*) from bookings bk
        where bk.business_id = b.id
          and bk.status <> 'dibatalkan'
          and (bk.created_at at time zone 'Asia/Jakarta') >= metrics_month_start
          and (bk.created_at at time zone 'Asia/Jakarta') < metrics_month_end
      )::int as txn_count_month,
      (
        select coalesce(sum(bk.total_price), 0) from bookings bk
        where bk.business_id = b.id
          and bk.status <> 'dibatalkan'
          and (bk.created_at at time zone 'Asia/Jakarta') >= metrics_month_start
          and (bk.created_at at time zone 'Asia/Jakarta') < metrics_month_end
      ) as txn_value_month,
      (
        select max(bk.created_at) at time zone 'Asia/Jakarta'
        from bookings bk
        where bk.business_id = b.id and bk.status <> 'dibatalkan'
      )::date as last_active_date,
      (
        select rb.name from referrals ref
        join businesses rb on rb.id = ref.referrer_business_id
        where ref.referred_business_id = b.id
        limit 1
      ) as referred_by_name,
      -- === BARU migration 100: Barang Jual aktif / Jasa aktif ===
      -- sale_items (migration 066/081): is_service=false => "barang
      -- jual", is_service=true => "jasa". Nonaktif (deactivated_at
      -- terisi) tidak dihitung, pola sama active_items_count di atas.
      (
        select count(*) from sale_items si
        where si.business_id = b.id and si.deactivated_at is null and si.is_service = false
      )::int as sale_items_active_count,
      (
        select count(*) from sale_items si
        where si.business_id = b.id and si.deactivated_at is null and si.is_service = true
      )::int as service_items_active_count,
      -- === BARU migration 100: Pesanan Online ===
      -- public_pages.accept_online_orders (migration 037) -- NULL
      -- (bukan false) kalau business belum pernah punya baris
      -- public_pages sama sekali (Etalase belum pernah disentuh),
      -- dibedakan dari false ("sengaja dimatikan") di frontend.
      (
        select pp.accept_online_orders from public_pages pp where pp.business_id = b.id
      ) as ordering_enabled,
      -- Basis bulan booking_requests: created_at (WIB) dalam rentang
      -- metrics_month_start/metrics_month_end -- SAMA PERSIS variabel
      -- yang sudah dipakai txn_count_month di atas, tidak ada variabel
      -- bulan baru. "Masuk" dihitung dari SEMUA baris booking_requests
      -- di bulan itu terlepas status (termasuk yang nanti lazy-flip
      -- jadi 'kedaluwarsa' saat dibaca -- status itu sendiri tidak
      -- tersimpan pasti sampai dibaca, jadi menghitung keberadaan baris
      -- lebih stabil daripada menghitung per status granular selain
      -- 'dikonfirmasi' yang memang final/tersimpan).
      -- Catatan performa: booking_requests baru punya index
      -- (business_id, status) (migration 037) -- TIDAK cukup untuk
      -- filter created_at di sini, tapi untuk skala Alat Admin
      -- sekarang (dipanggil admin saja, jarang, per halaman) cukup --
      -- TIDAK menambah index baru di migration ini, dicatat sebagai
      -- catatan untuk revisit kalau tabel ini jadi besar.
      (
        select count(*) from booking_requests br
        where br.business_id = b.id
          and (br.created_at at time zone 'Asia/Jakarta') >= metrics_month_start
          and (br.created_at at time zone 'Asia/Jakarta') < metrics_month_end
      )::int as booking_requests_count_month,
      (
        select count(*) from booking_requests br
        where br.business_id = b.id
          and br.status = 'dikonfirmasi'
          and (br.created_at at time zone 'Asia/Jakarta') >= metrics_month_start
          and (br.created_at at time zone 'Asia/Jakarta') < metrics_month_end
      )::int as booking_requests_confirmed_month
      -- === akhir tambahan migration 100 ===
    from businesses b
    join business_members bm on bm.business_id = b.id and bm.role = 'owner'
    join auth.users u on u.id = bm.user_id
    left join subscriptions s on s.business_id = b.id
    where not is_demo_business(b.id)
      and (
        not is_internal_business(b.id)
        or (
          p_query is not null and trim(p_query) <> ''
          and (lower(b.name) = lower(trim(p_query)) or lower(u.email) = lower(trim(p_query)))
        )
      )
      and (p_query is null or p_query = ''
           or b.name ilike '%' || p_query || '%'
           or u.email ilike '%' || p_query || '%')
      and (signup_month_norm is null
           or date_trunc('month', b.created_at at time zone 'Asia/Jakarta')::date = signup_month_norm)
    order by b.id, bm.created_at asc
  ) inner_q
  order by inner_q.signed_up_at desc, inner_q.id
  limit safe_limit offset safe_offset;
end;
$$;

revoke all on function admin_list_businesses(text, date, date, int, int) from public, anon, authenticated;
grant execute on function admin_list_businesses(text, date, date, int, int) to authenticated;

select pg_notify('pgrst', 'reload schema');
