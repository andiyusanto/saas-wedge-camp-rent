-- Ingatkan via WhatsApp, Bagian C -- catatan "terakhir diingatkan"
-- (brief 1 Des 2026, research/brief-ingatkan-via-wa-2026-12.md)
--
-- Nomor berikutnya saat ditulis (seperti diarahkan koordinator) -- denda
-- telat "Atur sendiri" bergeser ke migration 084.
--
-- Idempoten: seluruh statement di sini aman dijalankan ulang.

-- booking_reminders -- APPEND-ONLY (pola booking_reschedules/
-- booking_item_changes, migration 055/061): tidak ada policy update/
-- delete sama sekali. Sewalog TIDAK bisa tahu pesan WA benar-benar
-- terkirim -- baris ini cuma mencatat "tombol Buka WhatsApp ditekan",
-- label UI harus jujur soal ini (lihat frontend).
create table if not exists booking_reminders (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references businesses(id) on delete cascade,
  booking_id      uuid not null references bookings(id) on delete cascade,
  kind            text not null check (kind in ('telat', 'jadwal_kembali')),
  include_fee     boolean not null default false,
  created_by      uuid references auth.users(id) on delete set null,
  created_by_name text not null,
  created_at      timestamptz not null default now()
);

create index if not exists booking_reminders_booking_id_created_at_idx
  on booking_reminders (booking_id, created_at);

alter table booking_reminders enable row level security;

-- SELECT untuk member saja -- TANPA policy insert/update/delete, satu-
-- satunya jalur tulis adalah RPC log_booking_reminder() di bawah.
drop policy if exists "members_select_booking_reminders" on booking_reminders;
create policy "members_select_booking_reminders"
  on booking_reminders for select
  using (is_member_of(business_id));

-- log_booking_reminder -- dipanggil dari Express (routes/trackings.ts)
-- SETELAH window.open(waUrl) dipanggil (gesture klik tidak ditunda),
-- non-blocking kalau gagal. p_created_by_name NORMALNYA datang dari
-- Express yang sudah meresolve nama lewat resolveActorName() (lib/
-- audit.ts, pola add_booking_payment migration 067/Jual Cepat 081) --
-- TAPI fungsi ini di-grant ke `authenticated`, jadi anggota business
-- BISA memanggilnya langsung (bukan lewat Express) dengan nama apa pun
-- yang dia mau -- risiko yang SAMA PERSIS dan SUDAH DITERIMA untuk
-- add_booking_payment (067)/create_quick_sale (081), bukan celah baru.
-- `created_by` (auth.uid(), TIDAK ADA parameter untuk ini sama sekali
-- di signature -- tidak mungkin dipalsukan) tetap jadi sumber kebenaran
-- audit kalau `created_by_name` dicurigai dipalsukan.
--
-- business_id diambil dari baris bookings itu sendiri (bukan dari
-- parameter) -- mencegah anggota business lain mencatat reminder di
-- booking yang bukan miliknya walau tahu booking_id-nya.
--
-- TIDAK digerbang business_is_writable() (pola migration 044 --
-- mengingatkan dianggap "menyelesaikan transaksi berjalan", sama
-- seperti pickup/return/cancel/pelunasan).
create or replace function log_booking_reminder(
  p_booking_id uuid,
  p_kind text,
  p_include_fee boolean,
  p_created_by_name text
)
returns booking_reminders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid;
  v_row booking_reminders;
  v_created_by_name text;
begin
  select business_id into v_business_id from bookings where id = p_booking_id;
  if v_business_id is null then
    raise exception 'log_booking_reminder: booking tidak ditemukan';
  end if;

  if not is_member_of(v_business_id) then
    raise exception 'log_booking_reminder: bukan anggota usaha ini';
  end if;

  if p_kind not in ('telat', 'jadwal_kembali') then
    raise exception 'log_booking_reminder: kind tidak valid';
  end if;

  -- Jaring pengaman untuk pemanggilan langsung/payload aneh (bukan
  -- lewat Express) -- kosong/null jadi 'Staf', dipotong maks 100
  -- karakter supaya tidak ada teks raksasa tersimpan.
  v_created_by_name := coalesce(nullif(trim(p_created_by_name), ''), 'Staf');
  v_created_by_name := left(v_created_by_name, 100);

  insert into booking_reminders (business_id, booking_id, kind, include_fee, created_by, created_by_name)
  values (v_business_id, p_booking_id, p_kind, coalesce(p_include_fee, false), auth.uid(), v_created_by_name)
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function log_booking_reminder(uuid, text, boolean, text) from public;
revoke all on function log_booking_reminder(uuid, text, boolean, text) from anon;
grant execute on function log_booking_reminder(uuid, text, boolean, text) to authenticated;
