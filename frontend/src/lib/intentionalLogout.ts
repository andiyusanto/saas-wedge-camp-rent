// Pesan "Sesi berakhir" (brief 25 Nov 2026) -- membedakan SIGNED_OUT yang
// DIMINTA user (tombol Keluar, "Keluar dari demo", AdminOnlyView) dari
// SIGNED_OUT yang terjadi TANPA diminta (401 di apiFetch setelah refresh
// gagal, ATAU supabase-js sendiri mematikan sesi lewat timer auto-refresh
// latar belakang -- GoTrueClient._callRefreshToken -> _removeSession(),
// memancarkan SIGNED_OUT yang PERSIS SAMA bentuknya, lihat useAuth.ts).
//
// localStorage (BUKAN sessionStorage) -- koreksi koordinator 25 Nov 2026:
// GoTrueClient menyiarkan event SIGNED_OUT ke SEMUA tab lewat
// BroadcastChannel (_notifyAllSubscribers), jadi tab lain yang cuma ikut
// menerima event itu (bukan tab yang menekan Keluar) HARUS bisa melihat
// penanda yang SAMA untuk tahu logout ini sengaja -- sessionStorage per-tab
// tidak akan terlihat dari tab lain. Marker ini cuma penanda biner
// (timestamp), TIDAK ADA data pengguna.
//
// TIDAK dikonsumsi/dihapus oleh tab PERTAMA yang membacanya (beberapa tab
// bisa sama-sama menerima SIGNED_OUT nyaris bersamaan, semuanya harus
// tetap melihat marker ada) -- cuma dihapus oleh dua pemicu eksplisit:
// signOut() gagal/melempar (logout yang DIMINTA ternyata tidak terjadi,
// marker basi harus dibuang supaya tidak diam-diam menutupi kematian sesi
// SUNGGUHAN berikutnya), atau SIGNED_IN (login berikutnya berhasil,
// marker tidak lagi relevan).
const STORAGE_KEY = 'sewalog_intentional_logout_v1';

export function markIntentionalLogout(): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
  } catch {
    // Private browsing/storage diblokir -- paling buruk, pesan "Sesi
    // berakhir" muncul walau logout ini sengaja. Tidak fatal.
  }
}

export function hasIntentionalLogoutMarker(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearIntentionalLogoutMarker(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // tidak fatal, lihat catatan di markIntentionalLogout().
  }
}
