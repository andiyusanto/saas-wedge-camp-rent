// Detail transaksi (baca saja) di Riwayat (brief 18 Des 2026,
// research/brief-detail-transaksi-riwayat-2026-12.md, permintaan vendor
// Varisha -- butuh data lengkap setelah transaksi selesai kalau terjadi
// sengketa). Fungsi MURNI: mengumpulkan kejadian dari banyak sumber
// (status, ambil/kembali, ubah jadwal/alat, pembayaran, biaya lain
// termasuk yang dihapus, denda + pembebasan, pengingat WA, DP hangus)
// jadi satu daftar terurut waktu (lama -> baru). Setiap sumber adalah
// parameter array TERPISAH (bukan satu objek gabungan dari satu query)
// supaya pemanggil (BookingDetailModal.tsx) bisa mengirim array KOSONG
// untuk sumber yang gagal dimuat tanpa menjatuhkan seluruh jejak --
// kegagalan satu sumber cukup berarti "kejadian dari sumber itu tidak
// muncul", bukan daftar kosong total.
import { formatSaleReceiptDateTime, formatItemDetails } from './formatters';

export type TimelineStatusHistoryRow = { status: string; changed_by_name: string; created_at: string; reason: string | null };
export type TimelineRescheduleRow = {
  action: 'ubah_jadwal' | 'perpanjang';
  old_start_date: string;
  old_end_date: string;
  new_start_date: string;
  new_end_date: string;
  reason: string | null;
  past_deadline: boolean;
  changed_by_name: string;
  created_at: string;
};
export type TimelineItemChangeRow = { old_total_price: number; new_total_price: number; reason: string | null; changed_by_name: string; created_at: string };
export type TimelinePaymentRow = { amount: number; method: string | null; kind: string; note: string | null; paid_at: string; created_by_name: string };
export type TimelineExtraChargeRow = {
  name: string;
  amount: number;
  created_by_name: string | null;
  created_at: string;
  deleted_at: string | null;
  deleted_by_name: string | null;
};
export type TimelinePenaltyRow = {
  type: string;
  amount: number;
  description: string | null;
  item_name: string | null;
  // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- opsional,
  // default undefined supaya caller lama (belum diisi field ini) tampil
  // identik seperti sebelum fitur ini ada (regresi).
  item_variant?: string | null;
  item_size?: string | null;
  item_color?: string | null;
  created_at: string;
};
export type TimelineReminderRow = { kind: 'telat' | 'jadwal_kembali'; include_fee: boolean; created_by_name: string; created_at: string };

export type BookingTimelineInput = {
  createdAt: string;
  statusHistory: TimelineStatusHistoryRow[];
  pickedUpAt: string | null;
  actualReturnAt: string | null;
  reschedules: TimelineRescheduleRow[];
  itemChanges: TimelineItemChangeRow[];
  payments: TimelinePaymentRow[];
  extraCharges: TimelineExtraChargeRow[];
  penalties: TimelinePenaltyRow[];
  lateFeeWaivedAmount: number | null;
  lateFeeWaivedReason: string | null;
  lateFeeWaivedByName: string | null;
  lateFeeWaivedAt: string | null;
  reminders: TimelineReminderRow[];
  cancelForfeitAmount: number;
  cancelForfeitReason: string | null;
  cancelForfeitByName: string | null;
  cancelForfeitAt: string | null;
};

export type BookingTimelineEvent = {
  atIso: string;
  timeLabel: string;
  title: string;
  by: string | null;
  reason: string | null;
};

const PENALTY_TYPE_LABEL: Record<string, string> = {
  keterlambatan: 'Denda keterlambatan',
  kerusakan: 'Denda kerusakan',
  kehilangan: 'Denda kehilangan',
};

const PAYMENT_KIND_LABEL_LOCAL: Record<string, string> = {
  dp: 'DP',
  pelunasan: 'Pelunasan',
  pembayaran: 'Pembayaran',
  koreksi: 'Koreksi/Refund',
};

const PAYMENT_METHOD_LABEL_LOCAL: Record<string, string> = {
  tunai: 'Tunai',
  transfer: 'Transfer',
  qris: 'QRIS',
};

const STATUS_LABEL_LOCAL: Record<string, string> = {
  dipesan: 'Siap Diambil',
  aktif: 'Sedang Disewa',
  telat: 'Terlambat',
  selesai: 'Selesai',
  dibatalkan: 'Dibatalkan',
};

const REMINDER_KIND_LABEL: Record<string, string> = {
  telat: 'telat',
  jadwal_kembali: 'jadwal kembali',
};

function formatCurrencyPlain(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
}

export function buildBookingTimeline(input: BookingTimelineInput, timezone: string | null | undefined): BookingTimelineEvent[] {
  const events: BookingTimelineEvent[] = [];

  function push(atIso: string, title: string, by: string | null = null, reason: string | null = null) {
    events.push({ atIso, timeLabel: formatSaleReceiptDateTime(atIso, timezone), title, by, reason });
  }

  push(input.createdAt, 'Transaksi dicatat');

  for (const h of input.statusHistory) {
    push(h.created_at, `Status berubah menjadi ${STATUS_LABEL_LOCAL[h.status] ?? h.status}`, h.changed_by_name, h.reason);
  }

  if (input.pickedUpAt) {
    push(input.pickedUpAt, 'Barang diambil');
  }
  if (input.actualReturnAt) {
    push(input.actualReturnAt, 'Barang dikembalikan');
  }

  for (const r of input.reschedules) {
    const title =
      r.action === 'perpanjang'
        ? `Diperpanjang: ${r.old_end_date} -> ${r.new_end_date}`
        : `Jadwal diubah: ${r.old_start_date}-${r.old_end_date} -> ${r.new_start_date}-${r.new_end_date}`;
    push(r.created_at, r.past_deadline ? `${title} (lewat batas)` : title, r.changed_by_name, r.reason);
  }

  for (const c of input.itemChanges) {
    push(
      c.created_at,
      `Alat diubah: total ${formatCurrencyPlain(c.old_total_price)} -> ${formatCurrencyPlain(c.new_total_price)}`,
      c.changed_by_name,
      c.reason,
    );
  }

  for (const p of input.payments) {
    const kindLabel = PAYMENT_KIND_LABEL_LOCAL[p.kind] ?? p.kind;
    const methodLabel = p.method ? ` (${PAYMENT_METHOD_LABEL_LOCAL[p.method] ?? p.method})` : '';
    push(p.paid_at, `${kindLabel}${methodLabel}: ${formatCurrencyPlain(p.amount)}`, p.created_by_name, p.note);
  }

  for (const c of input.extraCharges) {
    if (c.deleted_at) {
      push(c.deleted_at, `Biaya lain dihapus: ${c.name} (${formatCurrencyPlain(c.amount)})`, c.deleted_by_name);
    } else {
      push(c.created_at, `Biaya lain ditambahkan: ${c.name} (${formatCurrencyPlain(c.amount)})`, c.created_by_name);
    }
  }

  for (const p of input.penalties) {
    const label = PENALTY_TYPE_LABEL[p.type] ?? p.type;
    // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- detail
    // digabung ke nama alat supaya baris denda bisa dibedakan kalau alat
    // bernama sama. Kosong kalau tidak diisi -- identik seperti sebelumnya.
    const itemDetail = formatItemDetails(p.item_variant, p.item_size, p.item_color);
    const itemName = p.item_name ? (itemDetail ? `${p.item_name} (${itemDetail})` : p.item_name) : null;
    const itemSuffix = itemName ? ` -- ${itemName}` : '';
    push(p.created_at, `${label}${itemSuffix}: ${formatCurrencyPlain(p.amount)}`, null, p.description);
  }

  if (input.lateFeeWaivedAt) {
    push(
      input.lateFeeWaivedAt,
      `Denda telat dibebaskan${input.lateFeeWaivedAmount ? ` (${formatCurrencyPlain(input.lateFeeWaivedAmount)})` : ''}`,
      input.lateFeeWaivedByName,
      input.lateFeeWaivedReason,
    );
  }

  for (const r of input.reminders) {
    // Label jujur (migration 083, brief) -- Sewalog TIDAK PERNAH tahu
    // pesan WA sungguhan terkirim, cuma mencatat tombol ditekan.
    push(
      r.created_at,
      `WA pengingat dibuka (${REMINDER_KIND_LABEL[r.kind] ?? r.kind}${r.include_fee ? ', dengan info denda' : ''})`,
      r.created_by_name,
    );
  }

  if (input.cancelForfeitAt) {
    const choiceLabel = input.cancelForfeitAmount > 0 ? `DP hangus (${formatCurrencyPlain(input.cancelForfeitAmount)})` : 'DP dikembalikan penuh';
    push(input.cancelForfeitAt, choiceLabel, input.cancelForfeitByName, input.cancelForfeitReason);
  }

  return events.sort((a, b) => (a.atIso < b.atIso ? -1 : a.atIso > b.atIso ? 1 : 0));
}
