-- ============================================================
-- Migration 099 — Kartu "Hadiah" yang diklaim sendiri oleh rental
-- (pengecualian scope freeze 1 Jan 2027)
-- ============================================================
-- Latar: Program Terima Kasih Pengguna 2026 (research/keputusan/
-- 2026-12-31-program-terima-kasih-pengguna-2026.md) memberi +30 hari ke
-- 10 rental. Cara lama (Catat Pembayaran Rp0 lewat record_subscription_
-- payment, migration 044/094) punya 2 masalah untuk rental yang BELUM
-- PERNAH bayar: (a) baris Rp0 itu dihitung sebagai "pembayaran pertama"
-- sehingga bonus referral pengajak (apply_referral_signup_bonus) ikut
-- terpicu padahal rental ini belum sungguhan bayar apa pun; (b) jendela
-- 12 bulan harga Pendiri/Perkenalan mulai berjalan dari period_start
-- pembayaran Rp0 itu, padahal seharusnya belum mulai sama sekali.
--
-- Kandidat ini sebelumnya DITUNDA (research/keputusan/2026-12-25-kartu-
-- hadiah-klaim-sendiri-kandidat.md), DINAIKKAN jadi dibangun 1 Jan 2027
-- (keputusan/2027-01-01-kartu-hadiah-dibangun.md).
--
-- Solusi: jalur TERPISAH total dari record_subscription_payment --
-- subscription_gifts, TIDAK PERNAH menulis subscription_payments, TIDAK
-- PERNAH memanggil apply_referral_signup_bonus, TIDAK PERNAH menyentuh
-- founder_price_until/perkenalan_price_until/perkenalan_locked_forever.
-- Murni menambah subscriptions.active_until dengan aturan tanggal yang
-- SAMA dengan record_subscription_payment (migration 094, dibaca ulang
-- dari definisi LIVE-nya, bukan diasumsikan): period_start = greatest
-- (active_until lama + 1, hari ini WIB), active_until baru = period_start
-- + hari - 1.
--
-- Pola klaim (lock FOR UPDATE, idempoten, tolak "not found" SEBELUM
-- mengubah apa pun) ditiru dari claim_referral_bonus (migration 074),
-- TAPI perhitungan tanggalnya SENGAJA TIDAK meniru claim_referral_bonus
-- (yang pakai `greatest(active_until, hari ini) + 30` -- beda 1 hari
-- dari record_subscription_payment kalau active_until sudah lewat hari
-- ini, lihat komentar di bawah) -- brief eksplisit minta konsistensi
-- dengan record_subscription_payment, bukan dengan claim_referral_bonus.
--
-- Rental hanya-baca/terkunci (business_is_writable() false) TETAP BOLEH
-- klaim -- menerima hadiah bukan "kerja baru", sengaja TIDAK digerbang
-- business_is_writable() sama sekali (pola migration 044/067/083: pola
-- "menyelesaikan/menerima", bukan "memulai kerja baru").
--
-- Idempoten: seluruh statement di sini aman dijalankan ulang.

-- ----------------------------------------------------------------
-- 1. Tabel subscription_gifts
-- ----------------------------------------------------------------
-- TIDAK ADA policy insert/update/delete untuk klien manapun -- satu-
-- satunya jalur tulis adalah create_subscription_gift() (admin) dan
-- claim_subscription_gift() (owner), keduanya security definer.
create table if not exists subscription_gifts (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  days        int not null check (days between 1 and 90),
  note        text,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,
  claimed_by  uuid references auth.users(id) on delete set null
);

create index if not exists subscription_gifts_business_id_idx
  on subscription_gifts (business_id, claimed_at);

alter table subscription_gifts enable row level security;

-- SELECT untuk owner business itu SAJA (bukan member/karyawan -- hadiah
-- langganan adalah urusan pemilik, pola akses yang sama dengan kartu
-- "Ajak Rental Lain"/referrals di LanggananScreen.tsx, owner-only).
drop policy if exists "owner_select_own_subscription_gifts" on subscription_gifts;
create policy "owner_select_own_subscription_gifts"
  on subscription_gifts for select
  using (is_owner_of(business_id));

revoke all on subscription_gifts from anon;

-- ----------------------------------------------------------------
-- 2. create_subscription_gift -- admin-only, dipanggil dari Alat Admin
-- ----------------------------------------------------------------
create or replace function create_subscription_gift(
  p_business_id uuid,
  p_days int,
  p_note text
)
returns subscription_gifts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row subscription_gifts;
begin
  if not is_app_admin() then
    raise exception 'create_subscription_gift: tidak berhak';
  end if;

  if p_days < 1 or p_days > 90 then
    raise exception 'create_subscription_gift: jumlah hari harus antara 1-90';
  end if;

  if not exists (select 1 from businesses where id = p_business_id) then
    raise exception 'create_subscription_gift: business % tidak ditemukan', p_business_id;
  end if;

  insert into subscription_gifts (business_id, days, note, created_by)
  values (p_business_id, p_days, nullif(p_note, ''), auth.uid())
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function create_subscription_gift(uuid, int, text) from public, anon;
grant execute on function create_subscription_gift(uuid, int, text) to authenticated;

-- ----------------------------------------------------------------
-- 3. claim_subscription_gift -- owner-only, idempoten + atomik
-- ----------------------------------------------------------------
-- Klaim kedua pada baris yang SUDAH diklaim adalah NO-OP sukses (bukan
-- error), pola claim_referral_bonus (migration 074): "tekan dua kali =
-- satu kali".
--
-- PENTING (brief, WAJIB KERAS): fungsi ini TIDAK PERNAH menulis
-- subscription_payments, TIDAK PERNAH memanggil
-- apply_referral_signup_bonus, TIDAK PERNAH menyentuh founder_price_until/
-- perkenalan_price_until/perkenalan_locked_forever -- murni menambah
-- subscriptions.active_until. TIDAK digerbang business_is_writable().
--
-- Mengembalikan `date` (active_until BARU) -- review koordinator: jangan
-- tebak tanggal di klien (browser lokal vs WIB server bisa beda), UI
-- wajib menampilkan nilai balikan RPC ini apa adanya. Klaim kedua
-- (idempoten, no-op) TETAP mengembalikan active_until SAAT INI (bukan
-- null) -- dibaca ulang dari subscriptions, supaya UI bisa menampilkan
-- tanggal yang benar di KEDUA kasus (baru diklaim / sudah pernah
-- diklaim sebelumnya) tanpa cabang kosong.
--
-- `select ... for update` + `if not found` (bukan `gift_row is null`)
-- dipakai di SINI (beda dari draf sebelumnya) -- saran koordinator
-- (pelajaran migration 090 soal `record IS NOT NULL` yang bisa menipu
-- pada kolom nullable): `if not found` mengecek keberhasilan statement
-- SELECT itu sendiri, bukan isi kolom record, jadi tidak tersandung
-- kolom nullable (`note`/`claimed_at`/`claimed_by` semuanya nullable di
-- subscription_gifts).
create or replace function claim_subscription_gift(p_gift_id uuid)
returns date
language plpgsql
security definer
set search_path = public
as $$
declare
  gift_row subscription_gifts;
  current_active date;
  today_wib date;
  period_start_date date;
  new_active_until date;
begin
  select * into gift_row from subscription_gifts where id = p_gift_id for update;
  if not found then
    raise exception 'claim_subscription_gift: tidak ditemukan';
  end if;

  if not is_owner_of(gift_row.business_id) then
    raise exception 'claim_subscription_gift: tidak berhak';
  end if;

  if gift_row.claimed_at is not null then
    -- idempoten, no-op -- tetap kembalikan active_until SAAT INI supaya
    -- UI bisa menampilkan tanggal yang benar walau klaim kedua.
    select active_until into current_active from subscriptions where business_id = gift_row.business_id;
    return current_active;
  end if;

  -- Review [jaga]: kalau business ini somehow tidak punya baris
  -- subscriptions (seharusnya tidak pernah terjadi -- trigger
  -- businesses_create_subscription mengisinya saat business dibuat --
  -- tapi jangan diam-diam kehilangan hadiah kalau ternyata terjadi),
  -- raise exception DULU, SEBELUM subscription_gifts ditandai diklaim,
  -- supaya baris tetap bisa diklaim ulang setelah baris subscriptions
  -- diperbaiki (bukan hilang begitu saja).
  select active_until into current_active from subscriptions where business_id = gift_row.business_id for update;
  if not found then
    raise exception 'claim_subscription_gift: business % belum punya baris subscriptions', gift_row.business_id;
  end if;

  today_wib := (now() at time zone 'Asia/Jakarta')::date;

  -- Aturan tanggal SAMA PERSIS dengan record_subscription_payment
  -- (migration 094) -- dibaca ulang dari definisi live sebelum menulis
  -- ini, BUKAN aturan claim_referral_bonus (yang beda 1 hari kalau
  -- active_until sudah lewat hari ini: greatest(active_until, today)+30
  -- vs greatest(active_until+1, today)+days-1 di sini).
  period_start_date := greatest(current_active + 1, today_wib);
  new_active_until := period_start_date + gift_row.days - 1;

  update subscriptions
  set active_until = new_active_until, updated_at = now()
  where business_id = gift_row.business_id;

  update subscription_gifts
  set claimed_at = now(), claimed_by = auth.uid()
  where id = p_gift_id;

  return new_active_until;
end;
$$;

revoke all on function claim_subscription_gift(uuid) from public, anon;
grant execute on function claim_subscription_gift(uuid) to authenticated;

-- ----------------------------------------------------------------
-- 4. admin_list_subscription_gifts -- admin-only, dipanggil dari Alat
--    Admin untuk menampilkan daftar hadiah + statusnya per business.
--    RLS tabel di atas membatasi select ke OWNER business itu sendiri,
--    bukan admin (admin bukan anggota business manapun) -- fungsi ini
--    menutup celah itu lewat security definer, pola list_my_referrals
--    (migration 074).
-- ----------------------------------------------------------------
create or replace function admin_list_subscription_gifts(p_business_id uuid)
returns table (
  id uuid,
  days int,
  note text,
  created_at timestamptz,
  claimed_at timestamptz
)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not is_app_admin() then
    raise exception 'admin_list_subscription_gifts: tidak berhak';
  end if;

  return query
  select g.id, g.days, g.note, g.created_at, g.claimed_at
  from subscription_gifts g
  where g.business_id = p_business_id
  order by g.created_at desc;
end;
$$;

revoke all on function admin_list_subscription_gifts(uuid) from public, anon;
grant execute on function admin_list_subscription_gifts(uuid) to authenticated;
