-- Catatan Transaksi (16 Des 2026) -- peminta Varisha Outdoor (WA 16 Des,
-- pelanggan berbayar pertama): "adain catatan dong. Buat pas transaksi
-- kalo customer pilih warna. Biar ga harus dimasukin satu satu warna nya
-- ke katalog."
--
-- Satu kolom teks bebas per transaksi, opsional, maks 500 karakter.
--
-- SENGAJA TIDAK menyentuh create_booking_atomic() (migration 092) --
-- dibuat di masa feature freeze (15 Des-5 Jan), jadi fungsi inti
-- Catat Transaksi dibiarkan utuh. Express (POST /bookings) menulis
-- catatan lewat UPDATE terpisah SETELAH RPC sukses; gagal -> transaksi
-- tetap tersimpan, respons membawa noteWarning (pola paymentWarning
-- migration 067). Edit belakangan lewat PATCH /bookings/:id/note.
-- RLS "members_update_own_bookings" (migration 044) sudah mengizinkan
-- anggota business meng-update baris bookings miliknya -- tidak perlu
-- policy/RPC baru. Trigger guard_cancel_settlement_columns (migration
-- 088) cuma menjaga 6 kolom cancel_*, tidak terpengaruh kolom ini.
--
-- Constraint NOT VALID (pola migration 069) -- tidak pernah gagal karena
-- data lama (semua baris lama null), cuma berlaku untuk tulisan baru.

alter table bookings add column if not exists note text;

alter table bookings drop constraint if exists bookings_note_length;
alter table bookings add constraint bookings_note_length
  check (note is null or char_length(note) <= 500) not valid;
