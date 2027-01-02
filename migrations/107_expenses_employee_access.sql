-- Migration 107: Akses karyawan ke Catat Pengeluaran (2 Jan 2027)
-- Keputusan: research/keputusan/2027-01-02-pengeluaran-akses-karyawan.md
-- (disetujui Andi 2 Jan 2027, pengecualian freeze). RLS SAJA --
-- TIDAK mengubah/menghapus data lama di expenses, tabel/trigger/kolom
-- dari migration 106 tetap sama persis.
--
-- Sebelumnya: expenses owner-only penuh (is_owner_of) untuk
-- select/insert/update. Sekarang karyawan juga boleh mencatat
-- pengeluaran, tapi HANYA bisa melihat dan mengubah/menghapus
-- (soft-delete lewat UPDATE) catatannya SENDIRI, dan cuma di HARI YANG
-- SAMA saat dibuat (dihitung di zona waktu rental, businesses.timezone --
-- pola persis (now() at time zone coalesce(timezone,'Asia/Jakarta'))::date
-- yang sudah dipakai migration 053/071/072, bukan rumus zona baru).
-- Pemilik TIDAK BERUBAH: tetap lihat semua, ubah/hapus semua tanpa
-- batas hari. Laporan (baris Pengeluaran/Sisa) TETAP owner-only --
-- Riwayat Transaksi sendiri sudah owner-only di UI, RLS ini tidak
-- membuka apa pun ke karyawan di sana.

-- Helper: apakah p_created_at masih "hari ini" di zona waktu rental
-- p_business_id. SECURITY INVOKER (bukan DEFINER) -- member yang
-- memanggil ini sudah boleh SELECT businesses miliknya sendiri lewat
-- RLS (members_select_own_business, migration 007), jadi tidak perlu
-- bypass RLS buat baca timezone-nya.
create or replace function expense_editable_today(p_business_id uuid, p_created_at timestamptz)
returns boolean
language sql
security invoker
set search_path = public
stable
as $$
  select (p_created_at at time zone coalesce(
            (select timezone from businesses where id = p_business_id), 'Asia/Jakarta'
          ))::date
       = (now() at time zone coalesce(
            (select timezone from businesses where id = p_business_id), 'Asia/Jakarta'
          ))::date;
$$;

revoke all on function expense_editable_today(uuid, timestamptz) from public, anon;
grant execute on function expense_editable_today(uuid, timestamptz) to authenticated;

drop policy if exists owner_select_expenses on expenses;
drop policy if exists owner_insert_expenses on expenses;
drop policy if exists owner_update_expenses on expenses;

-- SELECT: pemilik lihat semua, karyawan cuma lihat miliknya sendiri.
create policy members_select_expenses
  on expenses for select
  using (
    is_owner_of(business_id)
    or (is_member_of(business_id) and created_by = auth.uid())
  );

-- INSERT: pemilik maupun karyawan boleh mencatat (pola members_insert_
-- own_items, migration 044) -- trigger force_expense_actor_to_auth_uid
-- tetap memaksa created_by = auth.uid(), jadi baris baru otomatis
-- "milik" siapa pun yang menulisnya.
create policy members_insert_expenses
  on expenses for insert
  with check (is_member_of(business_id) and business_is_writable(business_id));

-- created_by_name SEKARANG diisi SERVER-SIDE di trigger (bukan dari
-- client) -- begitu karyawan bisa insert juga, nilai dari client tidak
-- bisa dipercaya sebagai bukti siapa yang menulis (karyawan bisa
-- menulis nama pemilik di situ, penipuan atribusi). Pola sama
-- resolveActorName() backend: pemilik -> nama usaha, bukan pemilik ->
-- email anggota (boleh tampil di layar ini karena yang bisa lihat
-- cuma pemilik & karyawan itu sendiri, bukan lintas karyawan). Diubah
-- jadi SECURITY DEFINER (dari security invoker di migration 106) --
-- perlu baca auth.users.email, yang tidak bisa diakses role biasa,
-- pola sama business_is_writable (migration 044)/migration 074.
create or replace function force_expense_actor_to_auth_uid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_owner_name text;
  v_email text;
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    select owner_id, owner_name into v_owner_id, v_owner_name from businesses where id = new.business_id;
    if v_owner_id = auth.uid() then
      new.created_by_name := coalesce(v_owner_name, 'Pemilik usaha');
    else
      select email into v_email from auth.users where id = auth.uid();
      new.created_by_name := coalesce(v_email, 'Karyawan');
    end if;
    if new.deleted_at is not null then
      new.deleted_by := auth.uid();
    else
      new.deleted_by := null;
    end if;
  elsif tg_op = 'UPDATE' then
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

-- UPDATE (termasuk soft-delete lewat deleted_at): pemilik tanpa batas
-- hari (PERSIS seperti sebelumnya, tidak berubah) -- karyawan cuma
-- punya sendiri DAN masih hari yang sama (zona rental). created_by/
-- created_at/created_by_name/business_id tetap terkunci dari UPDATE
-- lewat trigger migration 106 yang sama, tidak disentuh di sini.
create policy members_update_expenses
  on expenses for update
  using (
    is_owner_of(business_id)
    or (
      is_member_of(business_id)
      and created_by = auth.uid()
      and expense_editable_today(business_id, created_at)
    )
  )
  with check (
    (is_owner_of(business_id) and business_is_writable(business_id))
    or (
      is_member_of(business_id)
      and created_by = auth.uid()
      and business_is_writable(business_id)
      and expense_editable_today(business_id, created_at)
    )
  );

-- TANPA policy delete -- tetap tidak ada jalur DELETE fisik sama
-- sekali, konsisten dengan migration 106.

-- Verifikasi read-only SETELAH migration ini dijalankan (laporkan
-- hasilnya, tidak mengubah data apa pun):
--   select policyname, cmd, qual, with_check from pg_policies where tablename = 'expenses' order by policyname;
--   -- harus 3 baris (members_select_expenses/members_insert_expenses/members_update_expenses),
--   -- TANPA baris owner_select_expenses/owner_insert_expenses/owner_update_expenses lama, TANPA baris delete
--   select proname, prosecdef from pg_proc where proname = 'expense_editable_today';
--   -- harus 1 baris, prosecdef = false (security invoker)
--   select has_function_privilege('anon', 'expense_editable_today(uuid,timestamptz)', 'execute') as anon_boleh,
--          has_function_privilege('authenticated', 'expense_editable_today(uuid,timestamptz)', 'execute') as authenticated_boleh;
--   -- anon_boleh harus false, authenticated_boleh harus true
--   select prosecdef from pg_proc where proname = 'force_expense_actor_to_auth_uid';
--   -- harus 1 baris, prosecdef = true (security definer, beda dari migration 106 yang security invoker)
--   insert into expenses (business_id, expense_date, category, amount, created_by_name)
--     values ('<business_id_uji>', current_date, 'lainnya', 1000, 'coba tulis nama lain') returning created_by_name;
--   -- jalankan lewat akun karyawan uji (bukan koneksi postgres ini) -- created_by_name yang kembali
--   -- harus email/nama akun yang dipakai login, BUKAN "coba tulis nama lain"
