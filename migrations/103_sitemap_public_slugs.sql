-- Migration 103: RPC untuk sitemap.xml Etalase (brief SEO 2 Jan 2027, poin 2)
--
-- PENTING: dijalankan ANDI lewat SQL Editor. Setelah migration ini live,
-- kode Express (/sitemap.xml) di-push TERPISAH -- urutan: migration dulu,
-- baru push kode yang memanggil RPC ini.
--
-- Dua fungsi baru:
--   1. is_etalase_empty_sql(uuid) -- helper INTERNAL, definisi "kosong"
--      Etalase (tidak ada alat/paket/barang jual aktif) yang SEPAKAT
--      PERSIS dengan isEtalaseCatalogEmpty() TypeScript
--      (backend/src/lib/etalaseCatalog.ts) -- dipakai bareng noindex
--      (routes/etalase.ts) dan sitemap (RPC ini), supaya kriteria
--      "layak diindeks" tidak pernah berbeda antara dua tempat itu.
--      Revoke total dari public/anon/authenticated (pola CLAUDE.md:
--      default privilege Supabase memberi EXECUTE ke anon DAN
--      authenticated langsung, bukan cuma lewat PUBLIC) -- cuma bisa
--      dipanggil dari dalam fungsi SECURITY DEFINER lain.
--   2. list_public_etalase_slugs() -- dipanggil Express pakai anon key,
--      mengembalikan HANYA slug+updated_at (tanpa harga/stok/customer
--      apa pun) untuk Etalase yang published, BERISI (lewat helper di
--      atas), dan BUKAN business demo/internal.
--
-- Verifikasi read-only pasca-migration (jalankan di SQL Editor SETELAH
-- migration ini, laporkan hasilnya -- tidak mengubah data apa pun):
--
--   select count(*) from pg_proc
--   where proname in ('is_etalase_empty_sql', 'list_public_etalase_slugs');
--   -- harus 2
--
--   select
--     has_function_privilege('anon', 'is_etalase_empty_sql(uuid)', 'execute') as anon_helper,
--     has_function_privilege('authenticated', 'is_etalase_empty_sql(uuid)', 'execute') as auth_helper,
--     has_function_privilege('anon', 'list_public_etalase_slugs()', 'execute') as anon_list,
--     has_function_privilege('authenticated', 'list_public_etalase_slugs()', 'execute') as auth_list;
--   -- harus: anon_helper=false, auth_helper=false, anon_list=true, auth_list=false

create or replace function is_etalase_empty_sql(p_business_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select
    not exists (
      select 1 from items where business_id = p_business_id and deactivated_at is null
    )
    and not exists (
      select 1 from bundles bn
      where bn.business_id = p_business_id
        and bn.deactivated_at is null
        and not exists (
          select 1 from bundle_items bi
          join items ci on ci.id = bi.item_id
          where bi.bundle_id = bn.id
            and ci.deactivated_at is not null
        )
    )
    and not exists (
      select 1 from sale_items where business_id = p_business_id and deactivated_at is null
    );
$$;

revoke all on function is_etalase_empty_sql(uuid) from public, anon, authenticated;

create or replace function list_public_etalase_slugs()
returns table(slug text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return query
  select pp.slug, pp.updated_at
  from public_pages pp
  where pp.published = true
    and pp.slug is not null
    and not is_demo_business(pp.business_id)
    and not is_internal_business(pp.business_id)
    and not is_etalase_empty_sql(pp.business_id)
  order by pp.slug;
end;
$$;

revoke all on function list_public_etalase_slugs() from public, authenticated;
grant execute on function list_public_etalase_slugs() to anon;
