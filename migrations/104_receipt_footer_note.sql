-- Migration 104: Catatan di bawah struk (brief D#23, 2 Jan 2027)
-- Keputusan: research/keputusan/2026-12-18-catatan-kaki-struk-januari.md
-- (peminta Varisha -- aplikasi struk lamanya punya teks bebas semacam
-- "Max Pengembalian 21.00. Jika lebih dari itu harap konfirmasi...").
--
-- Satu kolom nullable di businesses, diatur OWNER-ONLY di Kelola Usaha
-- lewat updateBusiness() yang SUDAH ADA (RLS owner_update_own_business,
-- migration 018 -- TIDAK disentuh sama sekali). TANPA RPC baru.
--
-- Nilai TERKINI (bukan snapshot per transaksi, pola sama public_pages.maps_url
-- migration 082) -- dibaca langsung dari businesses saat struk dirender.
--
-- Verifikasi read-only SETELAH migration ini dijalankan (laporkan hasilnya,
-- tidak mengubah data apa pun):
--
--   select column_name, data_type, is_nullable
--   from information_schema.columns
--   where table_name = 'businesses' and column_name = 'receipt_footer_note';
--   -- harus 1 baris: text, YES
--
--   select conname, pg_get_constraintdef(oid)
--   from pg_constraint
--   where conrelid = 'businesses'::regclass
--     and conname = 'businesses_receipt_footer_note_check';
--   -- harus 1 baris

alter table businesses
  add column if not exists receipt_footer_note text null;

-- Kosong = tidak tampil (perilaku default, kolom baru otomatis null untuk
-- seluruh rental lama -- tidak ada backfill). Diisi -> maks 300 karakter
-- DAN bukan hanya spasi (supaya owner tidak bisa "menyalakan" baris kosong
-- tanpa sadar lewat satu spasi). Kolom baru nullable, semua baris lama
-- sudah null, jadi TIDAK perlu NOT VALID -- constraint langsung berlaku.
alter table businesses
  add constraint businesses_receipt_footer_note_check
  check (
    receipt_footer_note is null
    or (
      char_length(receipt_footer_note) <= 300
      and trim(receipt_footer_note) <> ''
    )
  );
