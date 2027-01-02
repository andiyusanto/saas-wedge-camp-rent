-- Migration 106: Catat Pengeluaran sederhana (brief D#21, 2 Jan 2027)
-- Keputusan: research/keputusan/2026-12-31-catat-pengeluaran-sederhana-kandidat.md
-- (kandidat, disetujui Andi 2 Jan 2027 sebagai pengecualian freeze --
-- peminta Benteng Outdoor). Sewalog TETAP bukan aplikasi akuntansi --
-- v1 SENGAJA tanpa penyusutan, pajak, neraca, atau lampiran foto nota.
--
-- Tabel `expenses`: satu baris per pencatatan uang keluar (tanggal,
-- kategori, nominal, catatan opsional). Dipakai menu baru "Catat
-- Pengeluaran" (owner-only) dan satu baris informasi "Pengeluaran"/
-- "Sisa" di Laporan (Per Bulan & Per Hari, basis expense_date) --
-- TIDAK menyentuh rumus Total Pemasukan/totalPemasukan sama sekali,
-- "Sisa" dihitung murni di frontend (reportAggregation.ts).
--
-- RLS: OWNER-ONLY (is_owner_of), bukan member -- menu Catat Pengeluaran
-- owner-only (sesuai brief), dan ini data keuangan pemilik: kalau RLS
-- cuma digerbang is_member_of, karyawan bisa membaca/menulis pengeluaran
-- lewat API langsung walau menunya disembunyikan di UI. Kalau nanti
-- diputuskan karyawan boleh mencatat, policy dilonggarkan lewat migration
-- terpisah. Insert/update TAMBAH business_is_writable (pola PERSIS
-- members_insert_own_items/members_update_own_items, migration 044) --
-- TANPA policy delete fisik sama sekali: pengeluaran salah catat
-- DIHAPUS LEWAT UPDATE (deleted_at/deleted_by), bukan DELETE SQL --
-- pola sama booking_extra_charges (migration 087), dipilih karena
-- pengeluaran bisa salah input dan perlu "dihapus langsung" dari
-- tampilan, beda dari booking_payments yang append-only penuh.
--
-- created_by DIPAKSA auth.uid() lewat trigger (pola
-- force_review_actor_to_auth_uid, migration 076) -- nilai dari payload
-- klien tidak bisa dipercaya sebagai bukti siapa yang menulis baris
-- ini. deleted_by ikut dipaksa dengan pola yang sama (set SAAT
-- deleted_at baru diisi, dikosongkan lagi kalau deleted_at dikosongkan
-- -- tidak ada jalur "pulihkan" di UI v1, tapi trigger tetap konsisten
-- kalau suatu saat ditambah). created_by/created_at/created_by_name
-- TIDAK BISA diubah lewat UPDATE (trigger mengembalikannya ke nilai
-- lama) -- audit penciptaan baris tetap utuh walau baris itu sendiri
-- boleh di-soft-delete kapan saja oleh member yang sama.

create table if not exists expenses (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references businesses(id) on delete cascade,
  expense_date     date not null,
  category         text not null check (category in ('cuci', 'perbaikan', 'beli_alat', 'lainnya')),
  amount           numeric not null check (amount > 0 and amount = trunc(amount)),
  note             text check (note is null or char_length(note) <= 200),
  created_by       uuid references auth.users(id),
  created_by_name  text,
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  deleted_by       uuid references auth.users(id)
);

create index if not exists idx_expenses_business_date on expenses (business_id, expense_date);

alter table expenses enable row level security;

drop policy if exists owner_select_expenses on expenses;
create policy owner_select_expenses
  on expenses for select
  using (is_owner_of(business_id));

drop policy if exists owner_insert_expenses on expenses;
create policy owner_insert_expenses
  on expenses for insert
  with check (is_owner_of(business_id) and business_is_writable(business_id));

drop policy if exists owner_update_expenses on expenses;
create policy owner_update_expenses
  on expenses for update
  using (is_owner_of(business_id))
  with check (is_owner_of(business_id) and business_is_writable(business_id));

-- TANPA policy delete -- tidak ada jalur DELETE fisik sama sekali,
-- konsisten dengan komentar di atas.

create or replace function force_expense_actor_to_auth_uid()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if tg_op = 'insert' or tg_op = 'INSERT' then
    new.created_by := auth.uid();
    if new.deleted_at is not null then
      new.deleted_by := auth.uid();
    else
      new.deleted_by := null;
    end if;
  elsif tg_op = 'update' or tg_op = 'UPDATE' then
    -- Jejak penciptaan baris tidak boleh ditimpa lewat UPDATE apa pun,
    -- dan baris tidak boleh dipindah ke business lain lewat UPDATE.
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.created_by_name := old.created_by_name;
    new.business_id := old.business_id;
    if new.deleted_at is not null and old.deleted_at is null then
      new.deleted_by := auth.uid();
    elsif new.deleted_at is null then
      new.deleted_by := null;
    else
      new.deleted_by := old.deleted_by;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function force_expense_actor_to_auth_uid() from public, anon;

drop trigger if exists force_expense_actor on expenses;
create trigger force_expense_actor
  before insert or update on expenses
  for each row execute function force_expense_actor_to_auth_uid();

-- Verifikasi read-only SETELAH migration ini dijalankan (laporkan
-- hasilnya, tidak mengubah data apa pun):
--   select count(*) from information_schema.tables where table_name = 'expenses';
--   -- harus 1
--   select has_table_privilege('anon', 'expenses', 'select') as anon_select,
--          has_table_privilege('authenticated', 'expenses', 'select') as authenticated_select;
--   -- RLS tetap berlaku di atas grant table-level Supabase biasa (pola semua tabel lain), tidak perlu revoke khusus
--   select tgname from pg_trigger where tgrelid = 'expenses'::regclass and not tgisinternal;
--   -- harus 1 baris: force_expense_actor
--   select policyname, cmd, qual, with_check from pg_policies where tablename = 'expenses' order by policyname;
--   -- harus 3 baris (owner_select_expenses/owner_insert_expenses/owner_update_expenses),
--   -- qual/with_check semuanya memakai is_owner_of(...), TANPA baris delete
