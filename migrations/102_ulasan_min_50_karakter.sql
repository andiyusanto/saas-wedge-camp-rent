-- ============================================================
-- Migration 102 — Ulasan minimal 50 karakter (bonus manual +10 hari)
-- research/keputusan/2026-12-26-bonus-10-hari-ulasan.md
-- ============================================================
-- Bonus +10 hari dikirim MANUAL lewat kartu Hadiah (migration 099) ke
-- rental yang menulis ulasan sungguhan minimal 50 karakter (setelah
-- normalisasi: trim + kolaps spasi berurutan jadi satu). Ulasan lama
-- yang sudah ada (sebelum migration ini) TIDAK disentuh sama sekali --
-- keputusan koordinator: TRIGGER (bukan CHECK constraint NOT VALID)
-- supaya batas 50 karakter HANYA berlaku kalau review_text BENAR-BENAR
-- berubah. CHECK constraint mengevaluasi SELURUH baris baru di setiap
-- UPDATE (termasuk ganti bintang saja) -- dengan NOT VALID pun baris
-- lama <50 karakter akan ditolak begitu disentuh UPDATE apa pun, walau
-- teksnya sendiri tidak diubah. Trigger bisa membandingkan NEW vs OLD
-- secara eksplisit, CHECK constraint tidak bisa.

-- Fungsi normalisasi -- SATU definisi, harus identik dengan
-- normalizedReviewLength() TypeScript (frontend/src/utils/
-- reviewTextLength.ts), diverifikasi lewat skrip PGlite paritas
-- (fixture sama persis dipakai unit test TypeScript).
-- Urutan WAJIB: regexp_replace DULU (kolaps SEMUA whitespace -- spasi,
-- tab, newline -- jadi satu spasi tunggal), BARU trim. trim(text) bawaan
-- Postgres cuma membuang karakter SPASI polos dari ujung, bukan
-- whitespace apa pun (beda dari .trim() JS yang membuang SEMUA
-- whitespace) -- kalau trim dipanggil duluan, newline/tab di ujung
-- teks tidak ikut terbuang sebelum regexp_replace mengolahnya, hasilnya
-- beda dari normalizedReviewLength() TypeScript. Ditemukan lewat
-- skrip paritas PGlite (fixture "\n\n  teks  \n\n" -- SQL trim-dulu
-- menghasilkan 12, JS .trim()-dulu menghasilkan 10) sebelum migration
-- ini dijalankan, bukan diasumsikan aman.
create or replace function normalized_review_length(p_text text)
returns int
language sql
immutable
as $$
  select length(trim(both from regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')));
$$;

-- review_text kosong (null ATAU string kosong setelah trim) dianggap
-- "tanpa teks" -- tidak boleh diblok batas 50 karakter, karena bintang
-- saja tanpa komentar tetap ulasan yang valid (business_reviews.
-- review_text nullable sejak migration 074). Trigger cuma menolak kalau
-- review_text BARU diisi (non-kosong) dan hasilnya < 50 karakter.
create or replace function enforce_review_min_length()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_new_has_text boolean := new.review_text is not null and trim(both from new.review_text) <> '';
  v_text_changed boolean := tg_op = 'INSERT' or (new.review_text is distinct from old.review_text);
begin
  if v_new_has_text and v_text_changed and normalized_review_length(new.review_text) < 50 then
    raise exception 'business_reviews: ulasan minimal 50 karakter (sesudah spasi dirapikan)'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function enforce_review_min_length() from public, anon;

-- Nama trigger TIDAK bentrok urutan dengan force_review_actor (migration
-- 076, trigger BEFORE lain di tabel yang sama) -- dua-duanya hanya
-- membaca/menulis kolom yang berbeda (updated_by vs review_text), jadi
-- urutan eksekusi antar keduanya (ditentukan Postgres secara alfabetis
-- berdasar nama trigger) tidak memengaruhi hasil satu sama lain --
-- diverifikasi eksplisit lewat skenario PGlite (trigger 076 tetap
-- memaksa updated_by = auth.uid() setelah trigger baru ini ditambahkan).
drop trigger if exists enforce_review_min_length on business_reviews;
create trigger enforce_review_min_length
  before insert or update on business_reviews
  for each row execute function enforce_review_min_length();
