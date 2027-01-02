// Mekanisme KECIL, dipakai bersama, buat "jangan pindah tab/tutup halaman
// kalau masih ada perubahan yang belum disimpan" (brief bar-perubahan-
// belum-disimpan Etalase, 2 Jan 2027, poin b). Layar mana pun bisa
// mendaftarkan "guard"-nya sendiri lewat registerUnsavedChangesGuard() --
// App.tsx (navigasi tab lewat Navbar) memanggil confirmDiscardUnsavedChanges()
// sebelum benar-benar berpindah.
//
// SENGAJA hanya satu guard aktif pada satu waktu (guard TERAKHIR yang
// mendaftar menang) -- cukup untuk kasus nyata saat ini (satu layar form
// yang sedang dibuka), tidak perlu daftar/Set kalau belum ada kebutuhan
// banyak layar sekaligus punya form belum tersimpan.
//
// Dipakai PERTAMA KALI di EtalaseOnlineScreen.tsx sesuai brief -- BELUM
// dipasang ke Kelola Usaha/layar lain, tapi modul ini dibuat umum supaya
// bisa dipakai ulang tanpa perubahan di sini nanti.

type Guard = () => boolean; // true = boleh pindah, false = batalkan pindah

let activeGuard: Guard | null = null;

export function registerUnsavedChangesGuard(guard: Guard | null): void {
  activeGuard = guard;
}

// Dipanggil SEBELUM navigasi internal (ganti tab) sungguhan terjadi.
// Kalau tidak ada guard terdaftar (layar biasa, tidak ada form belum
// disimpan), selalu boleh pindah.
export function confirmDiscardUnsavedChanges(): boolean {
  if (!activeGuard) return true;
  return activeGuard();
}
