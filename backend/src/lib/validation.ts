// Validasi input umum dipakai lintas route — dipisah dari routes/trackings.ts
// (Tahap 2, migration 055) supaya bisa diuji unit tanpa menarik masuk
// supabaseClient.ts (yang melempar error kalau SUPABASE_URL/KEY belum di
// .env, tidak relevan untuk test murni logika seperti ini).
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateStr(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Mengembalikan pesan error kalau tidak valid, null kalau lolos (termasuk
// kalau field-nya memang tidak dikirim sama sekali -- total_price/reason
// opsional). Dipakai PATCH /bookings/:id/reschedule dan /extend (review
// -c1 10 Nov 2026) -- sebelumnya `Number(x) || 0` diam-diam mengubah NaN
// jadi 0 dan menerima nilai minus.
export function validateOptionalTotalPriceAndReason(total_price: unknown, reason: unknown): string | null {
  if (total_price !== undefined && total_price !== null) {
    const n = Number(total_price);
    if (!Number.isFinite(n) || n < 0) {
      return 'Total harga harus angka 0 atau lebih.';
    }
  }
  if (reason !== undefined && reason !== null && String(reason).length > 500) {
    return 'Alasan perubahan maksimal 500 karakter.';
  }
  return null;
}

// Celah ditemukan koordinator 17 Nov 2026 (investigasi "Lebih Rp" di
// Riwayat, brief Pelunasan): POST /bookings sebelumnya percaya mentah
// dp_paid dari client tanpa batas atas sama sekali -- bisa membuat
// booking BARU langsung "lebih bayar" sejak lahir, kasus yang tidak
// pernah masuk akal (beda dari "lebih bayar" SETELAH Ubah Alat/Ubah
// Jadwal mengurangi total setelah sudah dibayar, yang memang dibiarkan
// terjadi by design -- lihat computeRemainingBalance, TIDAK di-clamp).
// extraChargesTotal (Biaya Lain, brief Gelombang 3 Bagian A, migration
// 087) ditambahkan ke batas atas -- DP boleh menutup ongkir/biaya lain
// sekaligus (mis. tombol "Bayar lunas" di NewBookingModal.tsx menyamakan
// ke total+biayaLain), bukan cuma Total Harga sewa+barang.
export function validateDpPaid(dp_paid: unknown, total_price: unknown, extraChargesTotal = 0): string | null {
  const dpPaid = Number(dp_paid) || 0;
  const totalPrice = (Number(total_price) || 0) + (Number(extraChargesTotal) || 0);
  if (dpPaid < 0) return 'DP tidak boleh negatif';
  if (dpPaid > totalPrice) return 'DP tidak boleh melebihi Total Harga';
  return null;
}

// Biaya Lain (Bagian A, migration 087) -- validasi Express SEBELUM
// memanggil RPC (defense-in-depth, RPC sendiri memvalidasi ulang persis
// aturan yang sama). Maks 5 baris, nama 1-60 karakter, amount bilangan
// bulat > 0.
export type ExtraChargeInput = { name: unknown; amount: unknown };

export function validateExtraCharges(extra_charges: unknown): { error: string | null; charges: { name: string; amount: number }[] } {
  if (extra_charges === undefined || extra_charges === null) {
    return { error: null, charges: [] };
  }
  if (!Array.isArray(extra_charges)) {
    return { error: 'Biaya lain tidak valid', charges: [] };
  }
  if (extra_charges.length > 5) {
    return { error: 'Maksimal 5 biaya lain', charges: [] };
  }
  const charges: { name: string; amount: number }[] = [];
  for (const raw of extra_charges as ExtraChargeInput[]) {
    const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
    const amount = Number(raw?.amount);
    if (!name || name.length > 60) {
      return { error: 'Nama biaya lain wajib diisi, maksimal 60 karakter', charges: [] };
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount !== Math.trunc(amount)) {
      return { error: 'Nominal biaya lain harus bilangan bulat lebih dari 0', charges: [] };
    }
    charges.push({ name, amount });
  }
  return { error: null, charges };
}

// Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) --
// validasi Express SEBELUM memanggil RPC (defense-in-depth, pola sama
// validateExtraCharges() -- RPC sendiri memvalidasi ulang persis aturan
// yang sama: amount >= 0 dan bulat, alasan wajib trim non-kosong +
// maks 100 karakter kalau amount > 0).
export function validateManualDiscount(
  manual_discount_amount: unknown,
  manual_discount_reason: unknown,
): { error: string | null; amount: number; reason: string | null } {
  if (manual_discount_amount === undefined || manual_discount_amount === null) {
    return { error: null, amount: 0, reason: null };
  }
  const amount = Number(manual_discount_amount);
  if (!Number.isFinite(amount) || amount < 0 || amount !== Math.trunc(amount)) {
    return { error: 'Potongan harus bilangan bulat 0 atau lebih', amount: 0, reason: null };
  }
  if (amount === 0) {
    return { error: null, amount: 0, reason: null };
  }
  const reason = typeof manual_discount_reason === 'string' ? manual_discount_reason.trim() : '';
  if (!reason) {
    return { error: 'Alasan potongan wajib diisi kalau nominal lebih dari 0', amount: 0, reason: null };
  }
  if (reason.length > 100) {
    return { error: 'Alasan potongan maksimal 100 karakter', amount: 0, reason: null };
  }
  return { error: null, amount, reason };
}

// Catatan Transaksi (16 Des 2026, migration 095, peminta Varisha
// Outdoor) -- teks bebas opsional per transaksi. Dipakai POST /bookings
// (SEBELUM RPC, supaya catatan kepanjangan ditolak tanpa ada transaksi
// setengah jadi) dan PATCH /bookings/:id/note. Kosong/spasi/undefined/
// null -> null (menghapus catatan). Batas 500 karakter = constraint DB
// bookings_note_length.
export const BOOKING_NOTE_MAX_LENGTH = 500;

export function normalizeBookingNote(raw: unknown): { error: string | null; note: string | null } {
  if (raw === undefined || raw === null) return { error: null, note: null };
  if (typeof raw !== 'string') return { error: 'Catatan harus berupa teks', note: null };
  const note = raw.trim();
  if (!note) return { error: null, note: null };
  // Array.from = jumlah code point, sama dengan char_length() Postgres
  // (emoji dihitung 1, bukan 2 seperti .length UTF-16).
  if (Array.from(note).length > BOOKING_NOTE_MAX_LENGTH) {
    return { error: `Catatan maksimal ${BOOKING_NOTE_MAX_LENGTH} karakter`, note: null };
  }
  return { error: null, note };
}
