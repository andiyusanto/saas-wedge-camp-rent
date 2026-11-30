-- ============================================================
-- Migration 080 — Kecualikan akun internal dari Alat Admin & rekap
-- research/brief-demo-waktu-ambil-dan-akun-internal-2026-12.md, 30 Nov 2026
-- ============================================================
-- DRAFT -- kirim untuk review koordinator SEBELUM dijalankan Andi.
-- Daftar 24 business_id akun internal (hasil query Andi 30 Nov 2026,
-- research/brief-demo-waktu-ambil-dan-akun-internal-2026-12.md) DIGABUNG
-- ke migration ini -- ID ditulis eksplisit di brief, jadi "review
-- koordinator" untuk migration ini SEKALIGUS mengesahkan daftarnya,
-- tidak perlu file terpisah menyusul. `begin;`/`commit;` membungkus
-- SELURUH migration (koreksi koordinator) -- kalau DO block assert di
-- akhir gagal (jumlah ID yang berhasil masuk ≠ 24), SELURUH migration
-- (termasuk create table, grant/revoke, create or replace function)
-- ikut batal, bukan cuma insert-nya -- migration ini SEMUA-ATAU-TIDAK-
-- SAMA-SEKALI.
begin;

create table if not exists internal_businesses (
  business_id uuid primary key references businesses(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);

alter table internal_businesses enable row level security;
-- SENGAJA TANPA policy apa pun -- RLS aktif tapi nol policy berarti
-- SELURUH akses (select/insert/update/delete) ditolak lewat PostgREST
-- untuk SEMUA role, termasuk authenticated. Satu-satunya jalur baca
-- adalah is_internal_business() di bawah, dipanggil dari DALAM fungsi
-- SECURITY DEFINER lain (admin_list_businesses) -- pola SAMA
-- is_demo_business() (migration 076).
revoke all on internal_businesses from public, anon, authenticated;

-- Helper identifikasi business internal -- pola SAMA is_demo_business()
-- (migration 076): SECURITY INVOKER, tapi aman dipanggil dari dalam
-- admin_list_businesses (SECURITY DEFINER) karena di titik itu "invoker"
-- yang berlaku sudah peran elevated milik fungsi pemanggil, bukan
-- caller asli. Koreksi koordinator -- dipanggil LANGSUNG oleh role
-- biasa (authenticated/anon) BUKAN balik false dengan aman: `internal_
-- businesses` di-revoke SELURUHNYA dari semua role (termasuk
-- authenticated) di atas, jadi SELECT di dalam fungsi ini akan melempar
-- "permission denied for table internal_businesses" -- ERROR, bukan
-- hasil false senyap. Aman karena memang tidak ada pemanggil lain yang
-- sah di luar admin_list_businesses (revoke di bawah juga mencegah
-- siapa pun memanggil fungsi ini langsung).
create or replace function is_internal_business(p_business_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1 from internal_businesses where business_id = p_business_id
  );
$$;

revoke all on function is_internal_business(uuid) from public, anon, authenticated;

-- admin_list_businesses: CREATE OR REPLACE, diff dari migration 079 --
-- signature dan RETURNS TABLE SAMA PERSIS (cast ::int dari 079
-- dipertahankan), grant/revoke tidak berubah. Satu-satunya perubahan:
-- business internal dikecualikan dari WHERE, KECUALI p_query cocok
-- PERSIS (exact match, case-insensitive, BUKAN ilike wildcard) dengan
-- nama usaha atau email pemiliknya -- supaya akun uji seperti
-- "ZZ Tes Langganan" tetap bisa ditemukan sengaja saat dicari lengkap,
-- tapi tidak pernah muncul di daftar/rekap umum (termasuk pencarian
-- parsial). total_count (count(*) over()) otomatis ikut berkurang
-- karena dihitung SETELAH filter ini di subquery yang sama.
create or replace function admin_list_businesses(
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
      ) as referred_by_name
    from businesses b
    join business_members bm on bm.business_id = b.id and bm.role = 'owner'
    join auth.users u on u.id = bm.user_id
    left join subscriptions s on s.business_id = b.id
    where not is_demo_business(b.id)
      and (
        not is_internal_business(b.id)
        -- Exact match (bukan ilike wildcard), trim dulu, case-insensitive --
        -- koreksi koordinator: p_query NULL/kosong/spasi SELALU tetap
        -- mengecualikan (tidak pernah dianggap "cocok" dengan apa pun).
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

-- ================================================================
-- Isi daftar 24 akun internal (hasil query Andi 30 Nov 2026,
-- tercatat di research/brief-demo-waktu-ambil-dan-akun-internal-2026-12.md)
-- -- ID eksplisit, bukan dicocokkan dari nama/email saat runtime.
-- `on conflict do nothing` (idempoten kalau migration ini dijalankan
-- ulang), DISARING dulu ke ID yang BENAR-BENAR ADA di `businesses`
-- (kalau tidak, insert akan gagal total karena FK -- 6 akun QA/ZZ Tes
-- Beban di bawah TIDAK punya owner ber-auth jadi mungkin saja juga
-- tidak punya baris businesses sama sekali; brief minta tetap
-- dimasukkan KALAU baris businesses-nya ada, supaya rekap tetap
-- menghitungnya, bukan supaya insert ini gagal karenanya).
insert into internal_businesses (business_id, note)
select v.id, v.note
from (values
  ('75d17b18-d8f8-472d-adb9-4419f99b3993'::uuid, 'QA Guide Test'),
  ('a54b3f38-efe9-45be-ad09-fc80c32b989e'::uuid, 'Sewalog QA Full'),
  ('84d64fa4-0e19-466b-a3cf-d3614d8217fd'::uuid, 'Sewalog QA Full'),
  ('ac1a9433-6855-4fab-ab00-706ab6893474'::uuid, 'Sewalog QA Full'),
  ('023e16dd-8020-4316-916f-e1184984e564'::uuid, 'Sewalog QA Full'),
  ('702e5efb-531a-4916-9ca3-e1e109a54ff3'::uuid, 'Sewalog QA Full'),
  ('042f7e52-bce0-4ace-bae8-ebd6cbedb1f8'::uuid, 'Sewalog QA Motion'),
  ('6da70422-3851-4294-b8e6-a0d544ad84d3'::uuid, 'Sewalog QA Slider'),
  ('cd79cbab-700a-48f5-8268-96b28bef9274'::uuid, 'Sewalog QA Slider'),
  ('876db147-0a2d-46f6-a3c1-d4694b4cc56c'::uuid, 'Sewalog QA Test'),
  ('b4189abd-1ce8-4ef8-b04d-4ced2ad9f609'::uuid, 'Sewalog QA Test'),
  ('ea6a7a5f-450b-4554-884e-6376cc7866c2'::uuid, 'Sewalog QA Test'),
  ('3cd40449-ced8-4cd4-b704-71072042f014'::uuid, 'Sewalog QA Test'),
  ('e11c66b2-ce75-42a2-8075-8ecd73dcfe51'::uuid, 'Sewalog QA Test'),
  ('432463ad-092f-4652-8fa3-17366cdbd3dc'::uuid, 'Sewalog QA Test'),
  ('bc725f67-a1e3-4723-9156-c63dfbb332c1'::uuid, 'Sewalog QA Test'),
  ('7f6c654c-290e-49ab-95ff-712335df0711'::uuid, 'Sewalog QA Test'),
  ('6e254079-5998-40ca-9901-fe65dde01eff'::uuid, 'Sewalog QA Test'),
  ('9af64b9d-5930-4a4c-80cd-d7c0e6755799'::uuid, 'Sewalog QA Test'),
  ('e95b081d-a54d-4b6a-826a-6869f97ddcff'::uuid, 'Sewalog QA Test'),
  ('cdaa024f-0fa9-4f42-a016-c9a837e972a3'::uuid, 'Sewalog QA Test'),
  ('ab348c4f-356a-4e74-bde0-3a8457befdb5'::uuid, 'ZZ Tes Beban'),
  ('08ff63a8-d078-4432-bc31-a756c45774b5'::uuid, 'ZZ Tes Beban (internal)'),
  ('44a76e70-77e4-4acd-8fe6-8211b788e3ab'::uuid, 'ZZ Tes Langganan (internal)')
) as v(id, note)
where exists (select 1 from businesses b where b.id = v.id)
on conflict (business_id) do nothing;

do $$
declare
  v_count int;
begin
  select count(*) into v_count
  from internal_businesses
  where business_id = any(array[
    '75d17b18-d8f8-472d-adb9-4419f99b3993', 'a54b3f38-efe9-45be-ad09-fc80c32b989e',
    '84d64fa4-0e19-466b-a3cf-d3614d8217fd', 'ac1a9433-6855-4fab-ab00-706ab6893474',
    '023e16dd-8020-4316-916f-e1184984e564', '702e5efb-531a-4916-9ca3-e1e109a54ff3',
    '042f7e52-bce0-4ace-bae8-ebd6cbedb1f8', '6da70422-3851-4294-b8e6-a0d544ad84d3',
    'cd79cbab-700a-48f5-8268-96b28bef9274', '876db147-0a2d-46f6-a3c1-d4694b4cc56c',
    'b4189abd-1ce8-4ef8-b04d-4ced2ad9f609', 'ea6a7a5f-450b-4554-884e-6376cc7866c2',
    '3cd40449-ced8-4cd4-b704-71072042f014', 'e11c66b2-ce75-42a2-8075-8ecd73dcfe51',
    '432463ad-092f-4652-8fa3-17366cdbd3dc', 'bc725f67-a1e3-4723-9156-c63dfbb332c1',
    '7f6c654c-290e-49ab-95ff-712335df0711', '6e254079-5998-40ca-9901-fe65dde01eff',
    '9af64b9d-5930-4a4c-80cd-d7c0e6755799', 'e95b081d-a54d-4b6a-826a-6869f97ddcff',
    'cdaa024f-0fa9-4f42-a016-c9a837e972a3', 'ab348c4f-356a-4e74-bde0-3a8457befdb5',
    '08ff63a8-d078-4432-bc31-a756c45774b5', '44a76e70-77e4-4acd-8fe6-8211b788e3ab'
  ]::uuid[]);

  if v_count <> 24 then
    raise exception 'migration 080: % dari 24 ID akun internal ada di internal_businesses setelah insert, bukan 24 -- transaksi dibatalkan, cek daftar ID vs tabel businesses', v_count;
  end if;
end $$;

commit;

select pg_notify('pgrst', 'reload schema');
