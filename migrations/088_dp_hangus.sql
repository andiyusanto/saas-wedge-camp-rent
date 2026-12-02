-- DP hangus saat batal -- Bagian B brief Gelombang 3
-- (research/brief-gelombang-3-orderjasa-biayalain-dphangus-2026-12.md).
-- Saat membatalkan booking yang SUDAH ADA pembayaran, owner/karyawan bisa
-- memutuskan: kembalikan semua, kembalikan sebagian (sisanya otomatis
-- hangus), atau DP hangus seluruhnya -- TANPA aturan otomatis H-N di v1.
--
-- SATU RPC SECURITY DEFINER (bukan UPDATE langsung di bawah RLS) --
-- koreksi koordinator: member bisa menulis cancel_forfeit_amount
-- sembarang nilai lewat supabase-js kalau cuma mengandalkan RLS biasa,
-- dan dua klik paralel bisa dobel-proses. Pola persis add_booking_payment
-- (067) -- lock booking dulu, baca dp_paid LIVE, insert booking_payments
-- untuk jalur refund DI DALAM transaksi yang sama (bukan dipanggil
-- terpisah dari Express).

-- ----------------------------------------------------------------
-- 1. Kolom snapshot di bookings -- diisi SEKALI per booking (begitu
--    cancel_settled_at terisi, tidak bisa diselesaikan ulang/diubah di
--    v1 -- pola late_fee_waived_* 077, sederhana & auditable).
-- ----------------------------------------------------------------
alter table bookings add column if not exists cancel_settled_at timestamptz;
alter table bookings add column if not exists cancel_settled_choice text;
alter table bookings add column if not exists cancel_forfeit_amount numeric not null default 0;
alter table bookings add column if not exists cancel_forfeit_reason text;
alter table bookings add column if not exists cancel_forfeit_by_name text;
alter table bookings add column if not exists cancel_forfeit_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'bookings_cancel_settled_choice_check'
  ) then
    alter table bookings add constraint bookings_cancel_settled_choice_check
      check (cancel_settled_choice is null or cancel_settled_choice in ('refund_full', 'refund_partial', 'forfeit'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'bookings_cancel_forfeit_amount_check'
  ) then
    alter table bookings add constraint bookings_cancel_forfeit_amount_check
      check (cancel_forfeit_amount >= 0);
  end if;
end $$;

-- ----------------------------------------------------------------
-- 2. settle_cancelled_booking -- satu-satunya jalur tulis kolom di atas
--    DAN satu-satunya jalur refund/koreksi untuk booking yang sudah
--    dibatalkan (menggantikan panggilan terpisah ke add_booking_payment
--    dari Express untuk kasus ini -- supaya refund_partial + sisa hangus
--    selalu atomik dalam satu transaksi).
--
--    Permission per pilihan:
--    - refund_full/refund_partial: owner-only (is_owner_of) -- uang
--      sungguhan dikembalikan, sama kewenangan 'koreksi' di
--      add_booking_payment.
--    - forfeit: member (owner DAN karyawan, keputusan 3) -- tidak ada
--      uang yang berpindah, cuma mencatat bahwa yang sudah diterima
--      tidak dikembalikan.
--
--    "DP" di sini = dp_paid LIVE (total yang sudah dibayar, termasuk
--    pelunasan dan koreksi sebelumnya -- bukan cuma setoran awal).
-- ----------------------------------------------------------------
create or replace function settle_cancelled_booking(
  p_booking_id uuid,
  p_choice text,
  p_amount numeric,
  p_reason text,
  p_actor_name text
)
returns table (
  dp_paid numeric,
  cancel_settled_at timestamptz,
  cancel_settled_choice text,
  cancel_forfeit_amount numeric,
  cancel_forfeit_reason text,
  cancel_forfeit_by_name text,
  cancel_forfeit_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_booking record;
  v_dp numeric;
  v_remainder numeric;
  v_payment_id uuid;
begin
  select id, business_id, status, dp_paid, cancel_settled_at
    into v_booking
    from bookings
    where id = p_booking_id
    for update;

  if v_booking is null then
    raise exception 'settle_cancelled_booking: transaksi tidak ditemukan';
  end if;

  if not is_member_of(v_booking.business_id) then
    raise exception 'settle_cancelled_booking: tidak berhak';
  end if;

  if v_booking.status <> 'dibatalkan' then
    raise exception 'settle_cancelled_booking: transaksi belum dibatalkan';
  end if;

  if v_booking.cancel_settled_at is not null then
    raise exception 'settle_cancelled_booking: transaksi ini sudah diselesaikan sebelumnya';
  end if;

  if p_choice not in ('refund_full', 'refund_partial', 'forfeit') then
    raise exception 'settle_cancelled_booking: pilihan tidak dikenal';
  end if;

  v_dp := v_booking.dp_paid;

  if v_dp <= 0 then
    raise exception 'settle_cancelled_booking: tidak ada pembayaran untuk diselesaikan';
  end if;

  -- Izinkan UPDATE kolom cancel_settled_*/cancel_forfeit_* di bawah --
  -- `true` = local ke transaksi ini saja, otomatis reset begitu RPC
  -- selesai (tidak bocor ke panggilan/koneksi lain). Lihat trigger
  -- guard_booking_cancel_settlement_columns() di bagian 3.
  perform set_config('sewalog.settle_cancel', 'on', true);

  if p_choice = 'refund_full' then
    if not is_owner_of(v_booking.business_id) then
      raise exception 'settle_cancelled_booking: hanya pemilik usaha yang bisa mengembalikan dana';
    end if;

    insert into booking_payments (booking_id, business_id, amount, method, kind, note, created_by, created_by_name)
      values (p_booking_id, v_booking.business_id, -v_dp, null, 'koreksi',
        coalesce(nullif(btrim(p_reason), ''), 'Pengembalian dana penuh akibat pembatalan'), auth.uid(), p_actor_name)
      returning id into v_payment_id;

    update bookings
      set dp_paid = dp_paid - v_dp, cancel_settled_at = now(), cancel_settled_choice = 'refund_full'
      where id = p_booking_id;

  elsif p_choice = 'refund_partial' then
    if not is_owner_of(v_booking.business_id) then
      raise exception 'settle_cancelled_booking: hanya pemilik usaha yang bisa mengembalikan dana';
    end if;
    if p_amount is null or p_amount <= 0 or p_amount > v_dp then
      raise exception 'settle_cancelled_booking: nominal pengembalian tidak valid (sudah dibayar Rp%)', v_dp;
    end if;

    v_remainder := v_dp - p_amount;
    if v_remainder > 0 and (p_reason is null or btrim(p_reason) = '') then
      raise exception 'settle_cancelled_booking: alasan wajib diisi untuk sisa yang hangus';
    end if;

    insert into booking_payments (booking_id, business_id, amount, method, kind, note, created_by, created_by_name)
      values (p_booking_id, v_booking.business_id, -p_amount, null, 'koreksi',
        coalesce(nullif(btrim(p_reason), ''), 'Pengembalian dana sebagian akibat pembatalan'), auth.uid(), p_actor_name)
      returning id into v_payment_id;

    update bookings
      set dp_paid = dp_paid - p_amount,
          cancel_settled_at = now(),
          cancel_settled_choice = 'refund_partial',
          cancel_forfeit_amount = v_remainder,
          cancel_forfeit_reason = case when v_remainder > 0 then p_reason else null end,
          cancel_forfeit_by_name = case when v_remainder > 0 then p_actor_name else null end,
          cancel_forfeit_at = case when v_remainder > 0 then now() else null end
      where id = p_booking_id;

  else -- forfeit
    -- Koreksi koordinator: forfeit SELALU seluruh dp_paid, p_amount
    -- diabaikan -- forfeit sebagian akan menyisakan uang "menggantung"
    -- (tidak dikembalikan, tidak hangus). Hangus sebagian WAJIB lewat
    -- jalur refund_partial (kembalikan sisanya dulu, baru sisa yang
    -- tidak dikembalikan otomatis ditulis sebagai forfeit).
    if p_reason is null or btrim(p_reason) = '' then
      raise exception 'settle_cancelled_booking: alasan wajib diisi';
    end if;

    update bookings
      set cancel_forfeit_amount = v_dp,
          cancel_forfeit_reason = p_reason,
          cancel_forfeit_by_name = p_actor_name,
          cancel_forfeit_at = now(),
          cancel_settled_at = now(),
          cancel_settled_choice = 'forfeit'
      where id = p_booking_id;
  end if;

  return query
    select b.dp_paid, b.cancel_settled_at, b.cancel_settled_choice,
           b.cancel_forfeit_amount, b.cancel_forfeit_reason, b.cancel_forfeit_by_name, b.cancel_forfeit_at
    from bookings b
    where b.id = p_booking_id;
end;
$$;

revoke all on function settle_cancelled_booking(uuid, text, numeric, text, text) from public, anon;
grant execute on function settle_cancelled_booking(uuid, text, numeric, text, text) to authenticated;

-- ----------------------------------------------------------------
-- 3. Trigger penjaga -- RLS UPDATE bookings untuk member (migration 008
--    dkk) mengizinkan member menulis KOLOM APA PUN di baris bookings
--    miliknya, termasuk 6 kolom cancel_settled_*/cancel_forfeit_* di
--    atas -- revoke per kolom tidak efektif di Supabase (grant table-
--    level). Trigger ini menolak UPDATE pada kolom-kolom itu KECUALI
--    dari dalam settle_cancelled_booking() sendiri (ditandai lewat
--    set_config SESSION-LOCAL, direset otomatis begitu transaksi RPC
--    selesai -- tidak bocor ke panggilan lain dalam sesi yang sama).
-- ----------------------------------------------------------------
create or replace function guard_booking_cancel_settlement_columns()
returns trigger
language plpgsql
as $$
begin
  if (
    new.cancel_settled_at is distinct from old.cancel_settled_at
    or new.cancel_settled_choice is distinct from old.cancel_settled_choice
    or new.cancel_forfeit_amount is distinct from old.cancel_forfeit_amount
    or new.cancel_forfeit_reason is distinct from old.cancel_forfeit_reason
    or new.cancel_forfeit_by_name is distinct from old.cancel_forfeit_by_name
    or new.cancel_forfeit_at is distinct from old.cancel_forfeit_at
  ) and coalesce(current_setting('sewalog.settle_cancel', true), '') <> 'on' then
    raise exception 'guard_booking_cancel_settlement_columns: kolom penyelesaian pembatalan cuma bisa diubah lewat settle_cancelled_booking()';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_cancel_settlement_columns on bookings;
create trigger guard_cancel_settlement_columns
  before update on bookings
  for each row
  execute function guard_booking_cancel_settlement_columns();
