import { formatDateIndo } from '../utils/formatters';

// Baris kecil di bawah kolom tanggal (input type="date"), berisi nama
// hari + dd-mm-yyyy (mis. "Sabtu, 02-01-2027") -- standar tetap sejak
// 3 Jan 2027, pola yang sudah lebih dulu ada di NewBookingModal.tsx
// (Mulai Sewa/Tanggal Kembali). Kosong = tidak tampil apa-apa.
export function DateHint({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  return <p className="text-[10px] text-[#6E6853] mt-1">{formatDateIndo(value, true)}</p>;
}
