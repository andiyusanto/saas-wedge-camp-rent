// Bug alamat pelanggan hilang (brief 20 Des 2026, demo Budi Santoso):
// mengetik di Alamat Singkat melepas selectedCustomerId (dropSelectionIfAny),
// lalu auto-match WA (debounce 500ms) menemukan pelanggan yang sama lagi
// dan menimpa balik field dengan data LAMA yang tersimpan di DB (termasuk
// alamat kosong) -- ketikan staf lenyap. Dua helper murni di sini
// memisahkan "nilai mana yang dipakai" dari efek React supaya bisa
// diuji tanpa render.

// Dipakai saat auto-match WA memanggil selectCustomer() secara OTOMATIS
// (bukan staf memilih dari daftar saran nama) -- jangan timpa field yang
// staf SUDAH ketik (non-kosong), pakai nilai dari pelanggan tersimpan
// HANYA kalau field itu masih kosong.
export function resolveAutoMatchFieldValue(typedValue: string, matchedValue: string | null): string {
  const typed = typedValue.trim();
  if (typed !== '') return typedValue;
  return matchedValue ?? '';
}

// Dipakai saat Simpan Transaksi untuk pelanggan YANG SUDAH ADA
// (selectedCustomerId terisi): kembalikan alamat baru yang perlu ditulis
// ke customers.address, atau null kalau tidak perlu menulis apa pun --
// TIDAK PERNAH menimpa alamat lama dengan string kosong (mengosongkan
// field tidak menghapus data pelanggan), dan tidak menulis kalau isinya
// sama persis (setelah trim) dengan yang sudah tersimpan.
export function resolveCustomerAddressUpdate(typedAddress: string, storedAddress: string | null): string | null {
  const typed = typedAddress.trim();
  if (typed === '') return null;
  const stored = (storedAddress ?? '').trim();
  if (typed === stored) return null;
  return typed;
}
