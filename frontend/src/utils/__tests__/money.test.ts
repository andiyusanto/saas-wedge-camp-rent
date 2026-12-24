import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeTypedDigits,
  sanitizePastedAmount,
  finalizeCanonicalDigits,
  formatThousands,
  numberToCanonicalDigits,
  isSuspiciouslySmallAmount,
  digitIndexAtCursor,
  cursorPosForDigitIndex,
  deleteDigitBackward,
  deleteDigitForward,
  deleteDigitRange,
  insertSanitizedDigitsAt,
  nativeDeleteFallback,
} from '../money';

// ================================================================
// sanitizeTypedDigits (jalur ketikan biasa/autofill/IME)
// ================================================================

test('sanitizeTypedDigits: buang semua non-digit, TIDAK membuang ekor desimal', () => {
  assert.equal(sanitizeTypedDigits('25.000'), '25000');
  assert.equal(sanitizeTypedDigits('25,000'), '25000');
  assert.equal(sanitizeTypedDigits('Rp 25.000'), '25000');
  assert.equal(sanitizeTypedDigits('1.500.000'), '1500000');
  // Ini BUKTI kunci koreksi koordinator: "25.00" (hasil native backspace
  // dari "25.000") TIDAK dibuang ekornya di jalur ketikan -- tetap "2500",
  // bukan "25".
  assert.equal(sanitizeTypedDigits('25.00'), '2500');
});

// ================================================================
// sanitizePastedAmount (jalur tempel SAJA)
// ================================================================

test('sanitizePastedAmount: buang ekor desimal 2-digit DI UJUNG, lalu sisa non-digit', () => {
  assert.equal(sanitizePastedAmount('25.000,00'), '25000');
  assert.equal(sanitizePastedAmount('25.000'), '25000'); // tanpa ekor sen, ekor "000" 3 digit tidak match
  assert.equal(sanitizePastedAmount('1.500.000,00'), '1500000');
  assert.equal(sanitizePastedAmount('1.500.000'), '1500000');
  assert.equal(sanitizePastedAmount('Rp 25.000'), '25000');
  assert.equal(sanitizePastedAmount('25000'), '25000');
  assert.equal(sanitizePastedAmount('1,500.00'), '1500'); // format US, ekor ".00" dibuang
});

test('sanitizePastedAmount: koreksi koordinator -- trim dulu, ekor 1 ATAU 2 digit, "-" di ujung bukan sen', () => {
  // Spasi EKOR (mis. tempel dari sumber yang menyisipkan whitespace) --
  // tanpa trim(), regex ekor-sen gagal cocok dan "00" ikut masuk sebagai
  // digit biasa: 25000 jadi 2500000 (bug yang dilaporkan).
  assert.equal(sanitizePastedAmount('25.000,00 '), '25000');
  assert.equal(sanitizePastedAmount(' 25.000,00'), '25000');
  // Ekor SATU digit desimal ("25.000,0") -- juga harus dianggap sen, bukan
  // digit tambahan.
  assert.equal(sanitizePastedAmount('25.000,0'), '25000');
  // "Rp25.000,-" -- strip "Rp" dan koma, "-" bukan digit jadi bukan ekor
  // sen (regex ekor-sen mewajibkan digit, tidak match "-") -- hasil tetap
  // benar lewat strip-non-digit biasa.
  assert.equal(sanitizePastedAmount('Rp25.000,-'), '25000');
  // NBSP (U+00A0) sebagai pemisah ribuan (umum dari beberapa locale/alat
  // tempel) -- bukan whitespace ASCII, tapi tetap non-digit, dibuang sama
  // seperti titik/koma.
  assert.equal(sanitizePastedAmount('25 000'), '25000');
});

// ================================================================
// nativeDeleteFallback -- Backspace Android yang kirim keydown
// 'Unidentified' (onKeyDown MoneyInput tidak pernah preventDefault,
// browser menghapus karakter native sendiri sebelum event input terjadi).
// ================================================================

test('nativeDeleteFallback: menghapus pemisah ribuan native (digit sama, string lebih pendek) -> hapus digit sebelum kursor lama', () => {
  // canonical "25000" ("25.000"). Native backspace di posisi 3 (tepat di
  // belakang titik, "25.|000") menghapus KARAKTER DI POSISI 2 (titiknya)
  // -- browser menghasilkan raw "25000" (digit TIDAK berubah, cuma titik
  // hilang) dengan kursor baru di posisi 2. Fallback harus menghapus
  // digit SEBELUM posisi kursor LAMA (3), yaitu '5' -> "2000".
  const r = nativeDeleteFallback('25000', '25.000', '25000', 2);
  assert.notEqual(r, null);
  assert.equal(r!.canonical, '2000');
  assert.equal(r!.digitIndex, 1);
});

test('nativeDeleteFallback: "1.500.000" di tiap posisi titik', () => {
  // Titik pertama (posisi 1, "1.|500.000" -> backspace menghapus '.' di
  // index1) -- raw baru "1500.000" (panjang 8, formatted lama panjang 9),
  // digit tetap 7, kursor baru di posisi 0.
  const r1 = nativeDeleteFallback('1500000', '1.500.000', '1500.000', 0);
  assert.notEqual(r1, null);
  assert.equal(r1!.canonical, '500000');

  // Titik kedua (posisi 5, "1.500.|000") -- raw baru "1.500000", kursor
  // baru di posisi 4.
  const r2 = nativeDeleteFallback('1500000', '1.500.000', '1.500000', 4);
  assert.notEqual(r2, null);
  assert.equal(r2!.canonical, '150000');
});

test('nativeDeleteFallback: null kalau digit SUNGGUHAN berubah (bukan cuma pemisah) -- biarkan jalur normal', () => {
  // Menghapus digit sungguhan ('0' terakhir): formatted "25.000" (6 char)
  // -> raw "25.00" (5 char), digit "2500" (4 digit, BEDA dari canonical
  // 5 digit) -- bukan kasus fallback.
  assert.equal(nativeDeleteFallback('25000', '25.000', '25.00', 5), null);
});

test('nativeDeleteFallback: null kalau panjang tidak berkurang (insert/replace, bukan delete)', () => {
  assert.equal(nativeDeleteFallback('25000', '25.000', '25.0000', 7), null);
});

// ----------------------------------------------------------------
// Bug 24 Des 2026 (investigasi koordinator): penggantian SELURUH isi
// sekaligus (autofill/riwayat autocomplete, IME commit banyak karakter,
// `.fill()` di uji otomatis) yang KEBETULAN sama jumlah digitnya dengan
// canonical lama sebelumnya salah dikira "backspace memakan separator"
// -- digit baru yang sesungguhnya dibuang total, diganti hasil
// hapus-1-digit dari canonical LAMA. Ditutup dengan verifikasi ISI
// (bukan cuma panjang): harus null di sini, jatuh ke jalur normal
// handleChange yang membaca newRaw apa adanya.
// ----------------------------------------------------------------

test('nativeDeleteFallback: null kalau SELURUH isi diganti sekaligus dan KEBETULAN sama panjang digit (16000 -> 10000, bukan backspace)', () => {
  // Sebelum fix: nativeDeleteFallback('16000', '16.000', '10000', 5)
  // mengembalikan {canonical:'1600', digitIndex:4} (tampil "1.600") --
  // BUKAN 16000 (lama) atau 10000 (yang sungguhan diketik/di-fill),
  // melainkan hasil ngawur dari menghapus 1 digit canonical LAMA.
  assert.equal(nativeDeleteFallback('16000', '16.000', '10000', 5), null);
});

test('nativeDeleteFallback: null kalau digit sama panjang tapi total beda (50000 -> 75000 sekaligus)', () => {
  assert.equal(nativeDeleteFallback('50000', '50.000', '75000', 5), null);
});

test('nativeDeleteFallback: null juga untuk kasus yang sama dengan kursor di posisi 0 (bukan di akhir)', () => {
  // Beberapa browser mengembalikan kursor ke posisi 0 setelah assignment
  // `.value =` langsung (bukan selalu ke akhir) -- heuristik konten harus
  // tetap menolak terlepas dari posisi kursor baru.
  assert.equal(nativeDeleteFallback('16000', '16.000', '10000', 0), null);
});

// ================================================================
// numberToCanonicalDigits -- jalur DB, tidak pernah lewat parser ketikan
// ================================================================

test('numberToCanonicalDigits: dari angka DB, bukan parser ketikan -- "15000.00" (sudah number 15000) -> "15000", BUKAN 1500000', () => {
  assert.equal(numberToCanonicalDigits(15000), '15000');
  assert.equal(numberToCanonicalDigits(0), '0');
  assert.equal(numberToCanonicalDigits(null), '');
  assert.equal(numberToCanonicalDigits(undefined), '');
  assert.equal(numberToCanonicalDigits(NaN), '');
  assert.equal(numberToCanonicalDigits(25000.4), '25000'); // dibulatkan, bukan dipotong
  assert.equal(numberToCanonicalDigits(25000.6), '25001');
});

// ================================================================
// formatThousands -- tampilan
// ================================================================

test('formatThousands: sisip titik ribuan, kosong tetap kosong', () => {
  assert.equal(formatThousands(''), '');
  assert.equal(formatThousands('0'), '0');
  assert.equal(formatThousands('25000'), '25.000');
  assert.equal(formatThousands('1500000'), '1.500.000');
  assert.equal(formatThousands('500'), '500');
});

// ================================================================
// finalizeCanonicalDigits -- normalisasi leading zero + batas 12 digit
// ================================================================

test('finalizeCanonicalDigits: leading zero dirapikan, "0" tunggal/kosong tidak disentuh', () => {
  assert.equal(finalizeCanonicalDigits('02', 2).canonical, '2');
  assert.equal(finalizeCanonicalDigits('00', 2).canonical, '0');
  assert.equal(finalizeCanonicalDigits('000', 3).canonical, '0');
  assert.equal(finalizeCanonicalDigits('0', 1).canonical, '0');
  assert.equal(finalizeCanonicalDigits('', 0).canonical, '');
  assert.equal(finalizeCanonicalDigits('25000', 5).canonical, '25000');
});

test('finalizeCanonicalDigits: "0 lalu ketik 2 -> 2" -- indeks kursor ikut disesuaikan', () => {
  // Simulasi: canonical lama "0", user ketik "2" di akhir -> browser
  // menyisipkan jadi raw "02", digitIndex SEBELUM finalize = 2 (akhir).
  const result = finalizeCanonicalDigits('02', 2);
  assert.equal(result.canonical, '2');
  assert.equal(result.digitIndex, 1); // akhir dari "2" (panjang 1)
});

test('finalizeCanonicalDigits: batas 12 digit', () => {
  const result = finalizeCanonicalDigits('1234567890123', 13);
  assert.equal(result.canonical, '123456789012');
  assert.equal(result.canonical.length, 12);
});

// ================================================================
// isSuspiciouslySmallAmount
// ================================================================

test('isSuspiciouslySmallAmount: 1-999 memicu, 0 dan >=1000 tidak', () => {
  assert.equal(isSuspiciouslySmallAmount(0), false);
  assert.equal(isSuspiciouslySmallAmount(1), true);
  assert.equal(isSuspiciouslySmallAmount(15), true);
  assert.equal(isSuspiciouslySmallAmount(999), true);
  assert.equal(isSuspiciouslySmallAmount(1000), false);
  assert.equal(isSuspiciouslySmallAmount(25000), false);
});

// ================================================================
// digitIndexAtCursor / cursorPosForDigitIndex -- pemetaan posisi
// ================================================================

test('digitIndexAtCursor: hitung digit SEBELUM kursor, pemisah tidak dihitung', () => {
  // "25.000": index 0123456 -> '2'(0) '5'(1) '.'(2) '0'(3) '0'(4) '0'(5)
  assert.equal(digitIndexAtCursor('25.000', 0), 0);
  assert.equal(digitIndexAtCursor('25.000', 2), 2); // tepat sebelum titik
  assert.equal(digitIndexAtCursor('25.000', 3), 2); // tepat setelah titik ('.' sendiri bukan digit)
  assert.equal(digitIndexAtCursor('25.000', 6), 5); // akhir string
});

test('cursorPosForDigitIndex: kebalikan dari digitIndexAtCursor', () => {
  assert.equal(cursorPosForDigitIndex('25.000', 0), 0);
  assert.equal(cursorPosForDigitIndex('25.000', 2), 2);
  assert.equal(cursorPosForDigitIndex('25.000', 3), 4); // digit ke-3 ('0' pertama) ada di index3, posisi setelahnya =4
  assert.equal(cursorPosForDigitIndex('25.000', 5), 6);
});

// ================================================================
// deleteDigitBackward -- WAJIB koordinator: backspace di SETIAP posisi
// "25.000" dan "1.500.000", termasuk tepat di belakang titik.
// ================================================================

test('deleteDigitBackward: "25.000" backspace di tiap posisi kursor', () => {
  const canonical = '25000';
  const formatted = '25.000'; // formatThousands('25000')

  // posisi 0 (paling depan) -- tidak ada yang bisa dihapus.
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 0), { canonical: '25000', digitIndex: 0 });

  // posisi 1 (antara '2' dan '5') -- hapus '2' -> "5000".
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 1), { canonical: '5000', digitIndex: 0 });

  // posisi 2 (antara '5' dan '.') -- hapus '5' -> "2000".
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 2), { canonical: '2000', digitIndex: 1 });

  // posisi 3 (TEPAT DI BELAKANG TITIK, antara '.' dan '0' pertama) --
  // koreksi koordinator: ini HARUS menghapus digit (bukan macet diam di
  // tempat) -- hapus digit ke-2 ('5') -> "2000", BUKAN menghapus titik
  // yang tidak mewakili digit apa pun.
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 3), { canonical: '2000', digitIndex: 1 });

  // posisi 4 (antara '0' pertama dan kedua) -- hapus '0' pertama -> "2500"
  // (digit ke-3 dari "25000" terhapus: 2,5,[0],0,0 -> 2,5,0,0 = "2500").
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 4), { canonical: '2500', digitIndex: 2 });

  // posisi 6 (akhir) -- hapus '0' terakhir -> "2500".
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 6), { canonical: '2500', digitIndex: 4 });
});

test('deleteDigitBackward: "1.500.000" backspace di tiap posisi kursor (termasuk tepat di belakang SETIAP titik)', () => {
  const canonical = '1500000';
  const formatted = '1.500.000'; // index: '1'(0) '.'(1) '5'(2) '0'(3) '0'(4) '.'(5) '0'(6) '0'(7) '0'(8)

  // Tepat di belakang titik PERTAMA (posisi 1, antara '1' dan '.') --
  // hapus digit ke-1 ('1') -> "500000".
  assert.deepEqual(deleteDigitBackward(canonical, formatted, 1), { canonical: '500000', digitIndex: 0 });

  // Tepat di belakang titik KEDUA (posisi 5, antara '0' ketiga dan '.'
  // kedua) -- digit sebelum posisi ini ada 4 ('1','5','0','0') -> hapus
  // digit ke-4 (yang terakhir dari "1500") -> "150000".
  const r = deleteDigitBackward(canonical, formatted, 5);
  assert.equal(r.canonical, '150000');
  assert.equal(r.digitIndex, 3);

  // Posisi paling akhir (9) -- hapus digit terakhir -> "150000"... beda
  // dari di atas karena ini menghapus '0' PALING TERAKHIR, bukan digit
  // ke-4. Hasil numerik kebetulan sama ("150000") tapi secara konsep
  // beda posisi -- verifikasi digitIndex-nya berbeda dari kasus di atas.
  const rEnd = deleteDigitBackward(canonical, formatted, 9);
  assert.equal(rEnd.canonical, '150000');
  assert.equal(rEnd.digitIndex, 6);
});

test('deleteDigitBackward: menghapus sampai string kosong tetap konsisten (bukan "0")', () => {
  let state = { canonical: '5', digitIndex: 1 };
  state = deleteDigitBackward(state.canonical, formatThousandsOf(state.canonical), state.digitIndex);
  assert.equal(state.canonical, '');
  assert.equal(state.digitIndex, 0);
});

function formatThousandsOf(canonical: string): string {
  // Helper lokal test -- sengaja tidak mengimpor ulang nama yang sama,
  // supaya jelas ini cuma alat bantu urutan hapus-berulang di atas.
  return canonical.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// ================================================================
// deleteDigitForward
// ================================================================

test('deleteDigitForward: hapus digit SETELAH kursor, tepat di depan titik juga harus hapus digit', () => {
  const canonical = '25000';
  const formatted = '25.000';
  // posisi 2 (antara '5' dan '.') -- hapus digit SETELAH kursor (digit
  // index 2, yaitu '0' pertama) -> "2500".
  assert.deepEqual(deleteDigitForward(canonical, formatted, 2), { canonical: '2500', digitIndex: 2 });
  // posisi akhir -- tidak ada yang bisa dihapus.
  assert.deepEqual(deleteDigitForward(canonical, formatted, 6), { canonical: '25000', digitIndex: 5 });
});

// ================================================================
// deleteDigitRange -- hapus seleksi
// ================================================================

test('deleteDigitRange: hapus rentang terseleksi (lintas pemisah ribuan)', () => {
  const canonical = '1500000';
  const formatted = '1.500.000';
  // Seleksi dari posisi 0 sampai 5 (mencakup "1.500" -- digit 1,5,0,0,
  // lintas titik pertama) -> sisa "000" (3 digit terakhir).
  const r = deleteDigitRange(canonical, formatted, 0, 5);
  assert.equal(r.canonical, '0'); // "000" dinormalisasi jadi "0"
  assert.equal(r.digitIndex, 0);
});

// ================================================================
// insertSanitizedDigitsAt -- tempel/sisip di posisi/seleksi
// ================================================================

test('insertSanitizedDigitsAt: tempel di tengah (seleksi kosong) menyisip, bukan menggantikan semua', () => {
  // canonical "25000" ("25.000"), sisip "9" tepat setelah "25" (posisi
  // formatted index2, digit ke-2) -> "25" + "9" + "000" = "259000".
  const r = insertSanitizedDigitsAt('25000', '25.000', 2, 2, '9');
  assert.equal(r.canonical, '259000');
  assert.equal(r.digitIndex, 3);
});

test('insertSanitizedDigitsAt: tempel menggantikan SELEKSI (teks utuh menggantikan isi/seleksi)', () => {
  // canonical "25000" ("25.000"), seleksi dari digit-index1..3 (posisi
  // formatted 1..4, mencakup "5.0" -- yaitu digit '5' dan '0' pertama),
  // ganti dengan "99" -> "2" + "99" + "00" = "29900".
  const r = insertSanitizedDigitsAt('25000', '25.000', 1, 4, '99');
  assert.equal(r.canonical, '29900');
});

test('insertSanitizedDigitsAt: hasil dibatasi 12 digit', () => {
  const r = insertSanitizedDigitsAt('999999999999', '999.999.999.999', 12, 12, '5555');
  assert.equal(r.canonical.length, 12);
});
