import { useRef, useState } from 'react';
import type { KeyboardEvent, ClipboardEvent, ChangeEvent } from 'react';
import {
  formatThousands,
  sanitizeTypedDigits,
  sanitizePastedAmount,
  finalizeCanonicalDigits,
  digitIndexAtCursor,
  cursorPosForDigitIndex,
  deleteDigitBackward,
  deleteDigitForward,
  deleteDigitRange,
  insertSanitizedDigitsAt,
  isSuspiciouslySmallAmount,
  nativeDeleteFallback,
} from '../utils/money';
import { formatIDR } from '../utils/formatters';

// Kolom rupiah (brief 30 Nov 2026) -- `<input type="number">` membaca
// "25.000" sebagai 25 (titik = desimal buat browser). Komponen ini
// `type="text" inputMode="numeric"` + format "25.000" sambil mengetik,
// TAPI menyimpan/mengirim CANONICAL DIGIT STRING murni ("25000") lewat
// `value`/`onChange` -- BUKAN number -- supaya pemanggil yang sudah
// biasa `Number(stringState)` saat submit hampir tidak berubah, "" vs
// "0" tetap terbedakan (kolom tingkat harga kosong = warisan, BUKAN
// nol), dan draf lama (string) tetap terbaca tanpa migrasi tipe.
//
// Tampilan SELALU format-ulang dari `value` prop (bukan dari string
// ketikan yang disimpan sendiri) -- komponen ini TIDAK punya state
// internal untuk nilainya sendiri (fully controlled), jadi nilai dari
// DB tidak pernah "ditulis ulang" sebelum user benar-benar mengetik.
//
// Backspace/Delete DIINTERSEPSI manual (onKeyDown + preventDefault) --
// kalau dibiarkan browser menghapus native lalu di-strip-non-digit
// biasa, menghapus TEPAT DI BELAKANG titik pemisah ribuan menghapus
// TITIK (bukan digit) dan setelah diformat ulang titiknya muncul lagi
// di tempat yang sama -- user melihat backspace seolah tidak melakukan
// apa pun ("kursor macet"). Ketikan/autofill/IME/sisipan biasa TIDAK
// diintersepsi -- terbukti aman lewat strip-non-digit polos karena
// browser sudah menyisipkan karakter baru ke posisi yang benar relatif
// terhadap digit yang ada (lihat utils/money.ts).
export function MoneyInput({
  value,
  onChange,
  onBlur,
  placeholder,
  className,
  disabled,
  autoFocus,
  id,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  // Peringatan nilai kecil (brief Bagian A, koreksi koordinator poin 6)
  // -- HANYA muncul setelah user BENAR-BENAR mengetik (blur, bukan
  // render awal dari DB) dan nilainya 1-999 (0 tidak memicu). Default
  // AKTIF -- field yang brief sebut tidak relevan (tidak ada, semua
  // kolom rupiah tergolong harga/tarif/pembayaran) bisa mematikan lewat
  // `warnIfSmall={false}` kalau suatu saat perlu.
  warnIfSmall = true,
}: {
  // Canonical digit string -- "" (kosong, BUKAN nol) / "0" / "25000" / ...
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  'aria-label'?: string;
  // Dipakai menghubungkan input ke status pendek di bawahnya (Bagian 2
  // brief Wasup, "Ikut hari ke-N: ..."/"Gratis"/"Termasuk paket") --
  // 360px, status tidak menggeser kolom lain, cukup dibacakan lewat ini.
  'aria-describedby'?: string;
  warnIfSmall?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Peringatan HANYA tampil setelah blur (TIDAK saat render awal dari
  // nilai DB) -- direset begitu user mengetik lagi, dicek ulang di blur
  // berikutnya. `touchedRef` memastikan peringatan ini CUMA bisa muncul
  // setelah user BENAR-BENAR mengedit field ini (ketik/tempel/hapus) --
  // bukan sekadar blur di atas nilai lama yang belum disentuh sama sekali
  // (koreksi koordinator poin 8).
  const [showSmallWarning, setShowSmallWarning] = useState(false);
  const touchedRef = useRef(false);

  const formatted = formatThousands(value);

  // Kursor dipulihkan SECARA SINKRON di sini (menulis DOM langsung),
  // BUKAN lewat useLayoutEffect(deps:[formatted]) -- kalau canonical hasil
  // edit ini SAMA dengan `value` semula (mis. user mengetik huruf yang
  // dibuang, tidak menambah digit apa pun), React membatalkan re-render
  // (bailout atas state yang tidak berubah), sehingga efek berbasis
  // dependency itu tidak pernah berjalan lagi -- `pendingCursorDigitIndex`
  // jadi basi dan dipakai keliru di edit BERIKUTNYA yang benar-benar
  // mengubah nilai, menghasilkan kursor "loncat" (koreksi koordinator
  // poin 6). Menulis node DOM langsung di sini (pola standar untuk
  // controlled input bermasker di React -- React tetap mendeteksi lewat
  // value tracker-nya sendiri dan menyinkronkan ulang saat re-render
  // sungguhan terjadi) menjamin kursor selalu benar terlepas dari React
  // memutuskan re-render atau tidak.
  function apply(result: { canonical: string; digitIndex: number }) {
    touchedRef.current = true;
    if (showSmallWarning) setShowSmallWarning(false);
    onChange(result.canonical);
    const el = inputRef.current;
    if (el) {
      const nextFormatted = formatThousands(result.canonical);
      const pos = cursorPosForDigitIndex(nextFormatted, result.digitIndex);
      el.value = nextFormatted;
      el.setSelectionRange(pos, pos);
    }
  }

  function handleBlur() {
    // Hanya sesudah user BENAR-BENAR mengedit field INI (bukan blur di
    // atas nilai lama dari DB/draf yang belum disentuh sama sekali --
    // koreksi koordinator poin 8).
    if (warnIfSmall && touchedRef.current) {
      const n = Number(value || '0');
      setShowSmallWarning(isSuspiciouslySmallAmount(n));
    }
    onBlur?.();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Backspace' && e.key !== 'Delete') return;
    e.preventDefault();
    const el = e.currentTarget;
    const selStart = el.selectionStart ?? formatted.length;
    const selEnd = el.selectionEnd ?? formatted.length;
    if (selStart !== selEnd) {
      apply(deleteDigitRange(value, formatted, selStart, selEnd));
    } else if (e.key === 'Backspace') {
      apply(deleteDigitBackward(value, formatted, selStart));
    } else {
      apply(deleteDigitForward(value, formatted, selStart));
    }
  }

  // Ketikan digit biasa, autofill, hasil akhir IME -- browser SUDAH
  // menyisipkan karakter ke `e.target.value` di posisi yang benar
  // (lihat catatan panjang di utils/money.ts kenapa strip-non-digit
  // polos di sini terbukti benar untuk SISIPAN, beda dari penghapusan).
  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    const cursorPos = e.target.selectionStart ?? raw.length;
    // Keyboard Android sering kirim keydown key:'Unidentified' untuk
    // Backspace, jadi onKeyDown di bawah tidak pernah preventDefault --
    // browser sudah menghapus karakternya SENDIRI sebelum event ini
    // terjadi. Kalau yang terhapus itu cuma pemisah ribuan (digit tidak
    // berubah), tangani di sini juga (koreksi koordinator poin 5),
    // bukan cuma lewat onKeyDown.
    const fallback = nativeDeleteFallback(value, formatted, raw, cursorPos);
    if (fallback) {
      apply(fallback);
      return;
    }
    const digitIdxInRaw = digitIndexAtCursor(raw, cursorPos);
    const newCanonical = sanitizeTypedDigits(raw);
    apply(finalizeCanonicalDigits(newCanonical, digitIdxInRaw));
  }

  // Tempel -- SATU-SATUNYA jalur yang membuang ekor desimal sen
  // (sanitizePastedAmount), dan "teks utuh menggantikan isi/seleksi"
  // (brief): seleksi kosong = sisip di kursor, seleksi terisi = ganti
  // rentang itu.
  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text');
    const sanitized = sanitizePastedAmount(pasted);
    if (!sanitized) return;
    const el = e.currentTarget;
    const selStart = el.selectionStart ?? formatted.length;
    const selEnd = el.selectionEnd ?? formatted.length;
    apply(insertSanitizedDigitsAt(value, formatted, selStart, selEnd, sanitized));
  }

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        value={formatted}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={handleBlur}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        // text-base (16px) WAJIB -- type="text" di bawah 16px memicu zoom
        // otomatis Safari iOS saat fokus (brief).
        className={className ?? 'w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]'}
      />
      {showSmallWarning && (
        <p className="text-[11px] text-[#A65C2A] font-semibold mt-1">
          {formatIDR(Number(value))} — apakah maksudnya {formatIDR(Number(value) * 1000)}?
        </p>
      )}
    </>
  );
}
