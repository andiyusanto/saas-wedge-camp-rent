// Kolom rupiah (brief 30 Nov 2026, `research/brief-kolom-rupiah-dan-denda-paket-2026-12.md`)
// -- `<input type="number">` membaca "25.000" sebagai 25 (titik dianggap
// desimal oleh browser), menyimpan nilai yang salah tanpa peringatan
// apa pun. Fungsi murni di sini dipakai `MoneyInput.tsx` -- SATU sumber
// kebenaran untuk parse/format, testable tanpa DOM/komponen.
//
// "Canonical" = string digit MURNI tanpa pemisah ("", "0", "25000", ...)
// -- "" (kosong) SENGAJA beda dari "0" (lihat catatan di formatThousands/
// MoneyInput: kolom tingkat harga kosong = warisan tingkat sebelumnya,
// BUKAN nol -- tidak boleh dirusak oleh fungsi ini).

const MAX_DIGITS = 12;

// Hapus leading zero yang TIDAK bermakna (diikuti digit lain) -- "02"->"2",
// "000"->"0", "0"->"0" (tunggal, tetap -- itu nol SUNGGUHAN, bukan residu),
// ""->"" (kosong tetap kosong). Dipakai SETELAH tiap edit (ketik/tempel/
// hapus) supaya canonical SELALU rapi -- formatThousands() di bawah tidak
// perlu strip ulang.
function stripLeadingZeros(digits: string): string {
  return digits.replace(/^0+(?=\d)/, '');
}

// Hanya buang karakter BUKAN digit -- dipakai jalur KETIKAN biasa/autofill/
// IME (lewat onChange, browser SUDAH menyisipkan karakter baru ke string
// berformat yang lama -- lihat catatan di MoneyInput.tsx kenapa strip
// non-digit polos ini terbukti benar untuk SISIPAN, beda dari penghapusan).
export function sanitizeTypedDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

// Jalur TEMPEL saja -- koreksi koordinator (brief, poin 1): desimal sen di
// EKOR ("...,00"/"...000,00" -- TEPAT 2 digit setelah pemisah DI UJUNG
// string) dibuang SEBELUM sisa karakter non-digit lainnya. TIDAK dipakai
// untuk ketikan biasa -- membuang ekor setiap keystroke merusak
// penyuntingan di tengah angka (mis. "25.000" lalu Backspace jadi
// "25.00" tidak boleh terbaca 25).
export function sanitizePastedAmount(raw: string): string {
  // Trim DULU -- tanpa ini, ekor spasi ("25.000,00 ", tempel dari sumber
  // yang menyisipkan whitespace) membuat regex ekor-sen di bawah gagal
  // cocok (string tidak berakhir persis di digit), dan "00" dari sen ikut
  // masuk sebagai digit biasa -- 25000 jadi 2500000 (koreksi koordinator).
  // 1-2 digit (bukan cuma 2) -- sebagian locale/alat tempel cuma satu
  // digit desimal ("25.000,0").
  const trimmed = raw.trim();
  const withoutCents = trimmed.replace(/[.,]\d{1,2}$/, '');
  return withoutCents.replace(/\D/g, '');
}

// Fallback untuk Backspace/Delete NATIVE yang TIDAK lewat onKeyDown --
// keyboard Android sering mengirim keydown dengan key:'Unidentified'
// (preventDefault() di handler keydown MoneyInput tidak pernah
// terpanggil), sehingga browser menghapus karakter sendiri SEBELUM event
// `input` kita terima. Kalau yang terhapus itu CUMA pemisah ribuan
// (jumlah digit TIDAK berubah, tapi string lebih pendek), splice manual
// SATU digit tepat di depan posisi kursor LAMA (sebelum penghapusan) --
// tanpa ini, backspace terasa "macet" (titik hilang lalu muncul lagi di
// tempat yang sama setelah diformat ulang, angka tidak berubah).
//
// Bug ditemukan+diperbaiki 24 Des 2026 (brief kolom rupiah, investigasi
// koordinator): heuristik lama cuma mencocokkan PANJANG digit baru vs
// canonical lama -- kalau SATU event mengganti SELURUH isi field sekaligus
// (autofill/riwayat autocomplete browser, IME/keyboard Android yang commit
// banyak karakter dalam satu event, atau `.fill()` di uji otomatis) dan
// kebetulan jumlah digitnya SAMA dengan canonical lama, heuristik ini
// SALAH mengira itu "backspace memakan separator" -- digit baru yang
// SESUNGGUHNYA dibuang total, diganti hasil hapus-1-digit dari canonical
// LAMA, menghasilkan nilai yang BUKAN salah satu dari nilai lama atau
// baru (mis. lama 16000 diganti sekaligus jadi 10000 -> tersimpan 1600).
//
// Ditutup dengan verifikasi ISI digit, bukan cuma panjang -- kunci
// perbedaannya: saat native backspace CUMA memakan separator (titik),
// digit-digit di `newRaw` PERSIS SAMA dengan canonical lama (tidak ada
// digit yang tersentuh sama sekali, cuma titiknya hilang) -- bukan
// sekadar sama PANJANG. Kalau sebuah event mengganti SELURUH isi dengan
// digit yang BERBEDA (meski kebetulan sama panjang), `newDigits` tidak
// akan sama persis dengan canonical lama -- ditolak di sini, jatuh ke
// jalur normal di handleChange yang membaca `newRaw` apa adanya.
// (Catatan: percobaan pertama perbaikan ini membandingkan HASIL
// hapus-1-digit dengan `newDigits` -- SALAH, karena dalam kasus backspace
// separator yang sungguhan, hasil hapus-1-digit MEMANG beda dari
// `newDigits`/canonical lama -- itulah intinya fallback ini: menghapus
// satu digit TAMBAHAN yang native delete gagal lakukan. Perbandingan yang
// benar ada SEBELUM penghapusan: canonical lama vs newDigits, bukan
// sesudahnya.)
export function nativeDeleteFallback(
  canonicalDigits: string,
  previousFormatted: string,
  newRaw: string,
  newCursorPos: number,
): { canonical: string; digitIndex: number } | null {
  if (newRaw.length >= previousFormatted.length) return null;
  const newDigits = sanitizeTypedDigits(newRaw);
  if (newDigits !== canonicalDigits) return null;
  // Backspace native: kursor baru mendarat TEPAT di posisi karakter yang
  // dihapus -- posisi SEBELUM penghapusan adalah satu lebih jauh.
  return deleteDigitBackward(canonicalDigits, previousFormatted, newCursorPos + 1);
}

// Dipanggil SETIAP KALI canonical berubah (ketik/tempel/hapus) --
// membatasi 12 digit DULU, baru strip leading zero, lalu menyesuaikan
// posisi "digitIndex" (indeks digit tempat kursor berada) kalau ada
// karakter yang terpotong di depan -- supaya kursor tidak melompat
// keliru setelah normalisasi (lihat cursorPosForDigitIndex di bawah
// untuk pemetaan baliknya ke posisi tampilan).
export function finalizeCanonicalDigits(
  rawDigits: string,
  digitIndexBeforeFinalize: number,
): { canonical: string; digitIndex: number } {
  const capped = rawDigits.slice(0, MAX_DIGITS);
  // Pemotongan 12-digit membuang dari KANAN (ekor) -- indeks yang masih
  // di dalam batas tidak terpengaruh, yang sudah lewat batas dijepit ke
  // panjang `capped`.
  const idxAfterCap = Math.min(digitIndexBeforeFinalize, capped.length);
  const stripped = stripLeadingZeros(capped);
  const removedByZeros = capped.length - stripped.length;
  const digitIndex = Math.max(0, Math.min(stripped.length, idxAfterCap - removedByZeros));
  return { canonical: stripped, digitIndex };
}

// Sisipkan pemisah ribuan -- canonical SUDAH dianggap rapi (lihat
// finalizeCanonicalDigits), jadi di sini MURNI format tampilan, tidak
// strip apa pun lagi. "" -> "" (kosong tetap kosong, BUKAN "0").
export function formatThousands(canonicalDigits: string): string {
  if (!canonicalDigits) return '';
  return canonicalDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// Konversi angka dari DB (mis. kolom numeric Postgres, bisa "15000.00"
// yang sudah jadi JS number 15000 saat tiba di sini lewat supabase-js)
// ke canonical digit string -- SATU-SATUNYA jalur resmi untuk menyusun
// tampilan AWAL dari sumber data, TIDAK PERNAH lewat sanitizeTypedDigits/
// sanitizePastedAmount (parser ketikan) -- itulah sebabnya "15000.00"
// tidak pernah salah jadi 1500000 (parser ketikan tidak pernah
// menyentuh nilai dari DB sama sekali).
export function numberToCanonicalDigits(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return String(Math.max(0, Math.round(value)));
}

// Peringatan nilai kecil (brief Bagian A) -- HANYA rentang 1-999, 0 TIDAK
// memicu (0 adalah nilai sah, mis. "tanpa jaminan"/"tarif lewat paket
// gratis"). Dipakai di titik yang BARU DIKETIK (MoneyInput onBlur) dan di
// pratinjau impor Excel -- SATU fungsi, dua pemakai.
export function isSuspiciouslySmallAmount(value: number): boolean {
  return value > 0 && value < 1000;
}

// ================================================================
// Pemetaan posisi kursor <-> indeks digit (dipakai MoneyInput.tsx untuk
// backspace/delete yang TIDAK merusak posisi kursor saat kebetulan
// mendarat tepat di pemisah ribuan).
// ================================================================

// Berapa banyak karakter DIGIT yang ada SEBELUM posisi kursor di dalam
// string berformat (titik pemisah tidak dihitung).
export function digitIndexAtCursor(formatted: string, cursorPos: number): number {
  let count = 0;
  const limit = Math.min(cursorPos, formatted.length);
  for (let i = 0; i < limit; i++) {
    if (/\d/.test(formatted[i])) count++;
  }
  return count;
}

// Kebalikannya -- posisi kursor di string berformat YANG BARU, supaya
// tepat SETELAH digit ke-(digitIndex) yang dihitung dari kiri (0 =
// paling depan).
export function cursorPosForDigitIndex(formatted: string, digitIndex: number): number {
  if (digitIndex <= 0) return 0;
  let count = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      count++;
      if (count === digitIndex) return i + 1;
    }
  }
  return formatted.length;
}

// Backspace TANPA seleksi -- hapus SATU digit SEBELUM kursor, bukan
// karakter apa pun yang kebetulan ada di posisi itu (bisa jadi pemisah
// ribuan, yang tidak mewakili digit apa pun -- lihat MoneyInput.tsx
// untuk alasan kenapa ini harus ditangani manual via onKeyDown, bukan
// dibiarkan browser menghapus native lalu di-strip biasa).
export function deleteDigitBackward(
  canonicalDigits: string,
  formatted: string,
  cursorPos: number,
): { canonical: string; digitIndex: number } {
  const digitIdx = digitIndexAtCursor(formatted, cursorPos);
  if (digitIdx === 0) return { canonical: canonicalDigits, digitIndex: 0 };
  const newCanonical = canonicalDigits.slice(0, digitIdx - 1) + canonicalDigits.slice(digitIdx);
  return finalizeCanonicalDigits(newCanonical, digitIdx - 1);
}

// Delete (maju) TANPA seleksi -- hapus SATU digit SETELAH kursor.
export function deleteDigitForward(
  canonicalDigits: string,
  formatted: string,
  cursorPos: number,
): { canonical: string; digitIndex: number } {
  const digitIdx = digitIndexAtCursor(formatted, cursorPos);
  if (digitIdx >= canonicalDigits.length) return { canonical: canonicalDigits, digitIndex: digitIdx };
  const newCanonical = canonicalDigits.slice(0, digitIdx) + canonicalDigits.slice(digitIdx + 1);
  return finalizeCanonicalDigits(newCanonical, digitIdx);
}

// Backspace/Delete DENGAN seleksi (selStart<selEnd) -- kedua tombol
// berlaku sama: hapus seluruh rentang yang diseleksi.
export function deleteDigitRange(
  canonicalDigits: string,
  formatted: string,
  selStart: number,
  selEnd: number,
): { canonical: string; digitIndex: number } {
  const startIdx = digitIndexAtCursor(formatted, selStart);
  const endIdx = digitIndexAtCursor(formatted, selEnd);
  const newCanonical = canonicalDigits.slice(0, startIdx) + canonicalDigits.slice(endIdx);
  return finalizeCanonicalDigits(newCanonical, startIdx);
}

// Tempel (atau sisipan dari jalur manapun yang sudah disanitasi) ke
// posisi kursor/menggantikan seleksi -- "teks utuh menggantikan isi/
// seleksi" (brief): seleksi kosong (selStart===selEnd) berarti SISIP di
// kursor, seleksi terisi berarti GANTIKAN rentang itu.
export function insertSanitizedDigitsAt(
  canonicalDigits: string,
  formatted: string,
  selStart: number,
  selEnd: number,
  sanitizedDigitsToInsert: string,
): { canonical: string; digitIndex: number } {
  const startIdx = digitIndexAtCursor(formatted, selStart);
  const endIdx = digitIndexAtCursor(formatted, selEnd);
  const newCanonical = canonicalDigits.slice(0, startIdx) + sanitizedDigitsToInsert + canonicalDigits.slice(endIdx);
  return finalizeCanonicalDigits(newCanonical, startIdx + sanitizedDigitsToInsert.length);
}
