-- ============================================================
-- Migration 094 — Pendiri: kunci 49rb selamanya TIDAK PERNAH dicabut,
-- walau langganan sempat putus
-- ============================================================
-- Keputusan Andi 11 Des 2026 (research/log-keputusan.md): "Pendiri selalu
-- satu tingkat di bawah harga umum: tahun 1 = 39rb (umum 49rb), tahun 2
-- dst = 49rb TETAP selamanya, TIDAK dicabut walau langganan sempat
-- terputus (syarat 'tidak terputus' dihapus KHUSUS Pendiri). Non-Pendiri
-- tetap aturan lama (Opsi B, migration 074)."
--
-- Sebelum migration ini (Opsi B asli, migration 074): "putus" (lewat
-- tenggang 7 hari, business_is_writable()) mencabut
-- perkenalan_locked_forever untuk SIAPA PUN yang sudah terkunci,
-- termasuk Pendiri -- dan kunci-selamanya itu sendiri cuma terpasang
-- kalau pembayaran yang MELEWATI founder_price_until kebetulan KONTINU
-- (tidak putus). Pendiri yang justru putus TEPAT saat melewati
-- founder_price_until (kasus nyata: berhenti musim sepi, balik lagi
-- musim ramai tahun depan) malah DILEMPAR ke jendela Perkenalan 12 bulan
-- seperti non-Pendiri, bukan langsung dikunci 49 selamanya -- celah yang
-- ditutup migration ini.
--
-- record_subscription_payment(): badan dibaca dari migration 074 (migration
-- 075 TIDAK menyentuh fungsi ini, cuma apply_referral_signup_bonus --
-- 074 tetap definisi TERAKHIR sebelum migration ini). Signature/grant/
-- revoke TIDAK berubah.
create or replace function record_subscription_payment(
  p_business_id uuid,
  p_amount numeric,
  p_period_days int,
  p_method text,
  p_note text,
  p_proof_url text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  admin_email text;
  current_active_until date;
  new_active_until date;
  period_start_date date;
  today_wib date;
  sub_row subscriptions;
  biz_created_at timestamptz;
  is_founder_now boolean;
  v_broke boolean; -- 'putus': pembayaran ini terjadi SETELAH masa tenggang lewat
begin
  if not is_app_admin() then
    raise exception 'record_subscription_payment: tidak berhak';
  end if;

  if p_period_days < 1 or p_period_days > 400 then
    raise exception 'record_subscription_payment: p_period_days di luar rentang wajar (1-400)';
  end if;
  if p_amount < 0 then
    raise exception 'record_subscription_payment: p_amount tidak boleh negatif';
  end if;

  select lower(auth.jwt() ->> 'email') into admin_email;

  -- FOR UPDATE -- review koordinator poin 3 (migration 074): kunci baris
  -- business ini untuk seluruh durasi transaksi, supaya dua panggilan
  -- paralel untuk business YANG SAMA tidak bisa keduanya melihat "ini
  -- pembayaran pertama" sebelum salah satunya commit.
  select * into sub_row from subscriptions where business_id = p_business_id for update;
  if sub_row is null then
    raise exception 'record_subscription_payment: business % belum punya baris subscriptions', p_business_id;
  end if;
  current_active_until := sub_row.active_until;
  today_wib := (now() at time zone 'Asia/Jakarta')::date;

  -- Sama persis ambang business_is_writable() (migration 044/045) --
  -- "putus" artinya pembayaran ini datang SETELAH tenggang 7 hari lewat.
  v_broke := today_wib > current_active_until + 7;

  period_start_date := greatest(current_active_until + 1, today_wib);
  new_active_until := period_start_date + p_period_days - 1;

  insert into subscription_payments (
    business_id, amount, period_start, period_end, method, recorded_by_email, note, proof_url
  ) values (
    p_business_id, p_amount, period_start_date, new_active_until, p_method, coalesce(admin_email, 'unknown'), p_note, p_proof_url
  );

  -- founder_price_until (Pendiri) -- TIDAK DIUBAH dari migration 060/074
  -- (masa Pendiri 39rb itu sendiri tidak terpengaruh oleh putus).
  if sub_row.founder_price_until is null then
    select created_at into biz_created_at from businesses where id = p_business_id;
    is_founder_now := coalesce(sub_row.founder_override, biz_created_at < timestamptz '2027-01-01 00:00:00+07');
    -- NOTE: literal cutoff di sini HARUS disamakan dengan FOUNDER_CUTOFF_ISO
    -- (subscriptionConfig.ts) kalau tanggalnya diubah.
    if is_founder_now then
      update subscriptions
      set founder_price_until = (period_start_date + interval '12 months' - interval '1 day')::date
      where business_id = p_business_id;
      sub_row.founder_price_until := (period_start_date + interval '12 months' - interval '1 day')::date;
    end if;
  end if;

  -- Putus -> kunci 49-selamanya HILANG -- HANYA untuk NON-Pendiri
  -- (founder_price_until is null). DIUBAH migration 094: Pendiri
  -- (founder_price_until is not null) TIDAK PERNAH lagi kehilangan kunci
  -- ini lewat blok ini, bahkan kalau putus -- lihat blok kunci-selamanya
  -- di bawah, yang untuk Pendiri sekarang terpasang TANPA SYARAT putus
  -- sama sekali begitu period_start-nya melewati founder_price_until,
  -- jadi blok unlock ini praktis tidak pernah relevan buat mereka lagi.
  if v_broke and sub_row.perkenalan_locked_forever and sub_row.founder_price_until is null then
    update subscriptions set perkenalan_locked_forever = false, perkenalan_price_until = null
    where business_id = p_business_id;
    sub_row.perkenalan_locked_forever := false;
    sub_row.perkenalan_price_until := null;
  end if;

  -- Pendiri -> 49rb SELAMANYA. DIUBAH migration 094: dulu (074) syarat
  -- `not v_broke` wajib -- sekarang kunci terpasang begitu period_start
  -- pembayaran ini melewati founder_price_until, TERLEPAS dari v_broke
  -- (keputusan Andi 11 Des 2026: kunci Pendiri tidak pernah dicabut
  -- walau langganan sempat putus). Syarat `perkenalan_price_until is
  -- null` (074) juga DIHAPUS -- tidak relevan lagi karena Pendiri tidak
  -- pernah melalui jendela Perkenalan sama sekali (lihat blok jendela di
  -- bawah, sekarang digerbang khusus non-Pendiri) -- kolom itu malah
  -- DIPASTIKAN null di sini (defense in depth untuk baris lama yang
  -- sempat terisi di bawah rezim 074, lihat juga backfill di bawah).
  -- Guard `not perkenalan_locked_forever` menjaga blok ini idempoten --
  -- aman dipanggil ulang di tiap pembayaran berikutnya tanpa efek
  -- tambahan begitu sudah true sekali.
  if sub_row.founder_price_until is not null
     and period_start_date > sub_row.founder_price_until
     and not sub_row.perkenalan_locked_forever then
    update subscriptions
    set perkenalan_locked_forever = true, perkenalan_price_until = null
    where business_id = p_business_id;
    sub_row.perkenalan_locked_forever := true;
    sub_row.perkenalan_price_until := null;
  end if;

  -- Perkenalan (49rb, terkunci 12 bulan dari period_start) -- DIUBAH
  -- migration 094: ditambah guard `founder_price_until is null` --
  -- Pendiri TIDAK PERNAH masuk jendela Perkenalan sama sekali (langsung
  -- 39rb -> 49rb-selamanya tanpa staging 12 bulan), blok di atas sudah
  -- menanganinya tanpa syarat putus. Sisanya (non-Pendiri) TIDAK berubah
  -- dari 074.
  if sub_row.founder_price_until is null
     and sub_row.perkenalan_price_until is null
     and not sub_row.perkenalan_locked_forever
     and period_start_date <= date '2027-12-31' then
    update subscriptions
    set perkenalan_price_until = (period_start_date + interval '12 months' - interval '1 day')::date
    where business_id = p_business_id;
  end if;

  -- ================================================================
  -- Referral -- +30 hari OTOMATIS untuk business yang diajak, saat
  -- pembayaran PERTAMA mereka berhasil. TIDAK DIUBAH dari migration 074.
  -- ================================================================
  if (select count(*) from subscription_payments where business_id = p_business_id) = 1 then
    new_active_until := apply_referral_signup_bonus(p_business_id, new_active_until);
  end if;

  update subscriptions
  set active_until = new_active_until, updated_at = now()
  where business_id = p_business_id;
end;
$$;

revoke all on function record_subscription_payment(uuid, numeric, int, text, text, text) from public, anon;
grant execute on function record_subscription_payment(uuid, numeric, int, text, text, text) to authenticated;

-- Backfill -- Pendiri yang SUDAH PERNAH membayar dengan period_start
-- melewati founder_price_until (artinya kunci 49-selamanya SEHARUSNYA
-- sudah terpasang di bawah aturan baru), tapi belum terkunci (karena
-- pembayaran yang melewati batas itu dulu "putus" di bawah rezim 074
-- lama, sehingga malah dilempar ke jendela Perkenalan atau dibiarkan
-- Normal). Dicek lewat EXISTS ke subscription_payments, bukan
-- active_until saja -- active_until > founder_price_until TIDAK SELALU
-- berarti sudah ada pembayaran dengan period_start > founder_price_until
-- (bisa jadi periode yang SEDANG berjalan cuma MELINTASI batas itu,
-- period_start-nya sendiri masih <= founder_price_until, belum pernah
-- memicu apa pun -- itu akan tertangani otomatis oleh fungsi baru di
-- atas pada pembayaran BERIKUTNYA, tidak perlu dibackfill sekarang).
do $$
declare
  v_count int;
begin
  update subscriptions s
  set perkenalan_locked_forever = true, perkenalan_price_until = null
  where s.founder_price_until is not null
    and not s.perkenalan_locked_forever
    and exists (
      select 1 from subscription_payments sp
      where sp.business_id = s.business_id
        and sp.period_start > s.founder_price_until
    );
  get diagnostics v_count = row_count;
  raise notice 'Migration 094 backfill: % baris Pendiri dikunci 49-selamanya (seharusnya sudah terkunci sebelum migration ini)', v_count;
end;
$$;
