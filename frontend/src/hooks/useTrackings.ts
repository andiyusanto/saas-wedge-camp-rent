import type { Session } from '@supabase/supabase-js';
import { apiFetch } from '../lib/api';
import { useApiResource } from './useApiResource';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import type { DurationLabelStyle, ReceiptData, RentalDayMode } from '../utils/formatters';

export type TrackingBooking = {
  id: string;
  booking_number: string | null;
  // Urutan Transaksi Aktif (brief 7 Des 2026) -- opsional (bukan cuma
  // `| null`): selama jeda deploy backend lama/frontend baru, field ini
  // bisa absen sama sekali dari respons -- mode urutan "Terbaru dicatat"
  // WAJIB aman untuk kasus ini (jatuh balik ke urutan default, lihat
  // activeBookingsSort.ts), bukan crash.
  created_at?: string;
  customer: { name: string; phone: string | null; address: string | null } | null;
  // Audit privasi 2 Nov 2026 — bukan URL lagi, cuma penanda ada/tidaknya
  // foto. URL sungguhan (presigned, umur 5 menit) diminta terpisah lewat
  // GET /api/bookings/:id/customer-photo, cuma saat benar-benar mau
  // ditampilkan (lihat TrackingScreen.tsx) — tidak pernah disimpan di
  // sini supaya tidak ikut lewat daftar transaksi tiap kali dimuat.
  has_customer_photo: boolean;
  start_date: string;
  end_date: string;
  picked_up_at: string | null;
  due_at: string;
  is_pending_pickup: boolean;
  // Ubah Alat untuk Sedang Disewa sampai Mulai Sewa (brief 1 Jan 2027,
  // migration Ubah Alat 098) -- dihitung backend (canUbahAlatForStatus(),
  // sama dengan gerbang PATCH /bookings/:id/items) supaya frontend tidak
  // perlu menduplikasi logika zona rental. Opsional: selama jeda deploy
  // backend lama/frontend baru, field ini bisa absen -- fallback ke
  // is_pending_pickup (perilaku lama, tombol cuma tampil untuk 'dipesan').
  can_ubah_alat?: boolean;
  is_overdue: boolean;
  hours_late: number;
  daily_rate: number;
  suggested_late_fee: number;
  late_days_equivalent: number;
  late_fee_breakdown: { item_id: string; name: string; fee: number; per_day_rate: number }[];
  // Cara hitung denda telat (migration 063) — SNAPSHOT transaksi ini
  // (null di DB ditafsirkan 'bertahap_12jam' oleh backend, field ini
  // SUDAH diresolve, tidak pernah null di respons). `late_fee_hourly`
  // cuma terisi kalau mode === 'per_jam' (satu angka per transaksi,
  // bukan per alat) — `late_fee_breakdown` kosong untuk mode itu.
  // Migration 084 (brief Gelombang 2 Bagian C, 2 Des 2026) -- 'custom_tiers'
  // ("Atur sendiri") ditambahkan ke union yang SUDAH ADA, 4 mode lama
  // TIDAK disentuh. Mode ini TIDAK punya tampilan khusus di
  // TrackingScreen/ReturnModal -- jatuh ke cabang "breakdown per alat"
  // generik yang sudah ada (sama seperti bertahap_12jam/per_hari_24jam),
  // konsisten karena backend sudah mengisi late_fee_breakdown/
  // late_days_equivalent dengan makna yang sama (lihat trackings.ts).
  late_fee_mode: 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';
  late_fee_hourly: { hours: number; per_hour: number; cap: number | null; capped: boolean; needs_manual_input: boolean } | null;
  // Bagian C (brief lanjutan, Tahap 2, 30 Nov 2026) -- alasan saran
  // denda Rp0 WALAU sudah telat (lewat toleransi), MURNI dari snapshot
  // booking yang sama dipakai `suggested_late_fee`/`late_fee_breakdown`
  // di atas -- bukan katalog sekarang. null kalau belum telat/masih
  // toleransi, ATAU saran sudah >0 (tidak relevan).
  // `| undefined` sengaja ikut dipertahankan (bukan cuma `| null`) --
  // selama jeda deploy backend lama/frontend baru, field ini bisa
  // absen sama sekali dari respons (bukan eksplisit null) -- TrackingScreen.tsx
  // WAJIB aman untuk kedua kasus (lihat ZERO_LATE_FEE_REASON_TEXT di sana).
  // 2 alasan baru (migration 084) -- lihat ZERO_LATE_FEE_REASON_TEXT.
  late_fee_zero_reason?:
    | 'tanpa_denda'
    | 'tarif_lewat_paket_nol'
    | 'per_jam_belum_diisi'
    | 'per_jam_cap_nol'
    | 'snapshot_lama'
    | 'custom_tiers_tidak_lengkap'
    | 'custom_tiers_belum_capai_ambang'
    | null;
  items: {
    item_id: string;
    name: string;
    // Varian/ukuran/warna (brief 24 Des 2026, lanjutan Kalender) -- live
    // dari katalog lewat join, bukan snapshot (sama seperti `name`).
    // Opsional (bukan SELALU ada) -- hasil PATCH /bookings/:id/items
    // (SavedResultItem, UbahAlatModal.tsx) belum membawa field ini,
    // formatItemDetails() aman menerima undefined.
    variant?: string | null;
    size?: string | null;
    color?: string | null;
    quantity: number;
    price_per_day: number;
    subtotal: number | null;
    bundle_instance_id?: string | null;
    bundle_name?: string | null;
    bundle_quantity?: number | null;
  }[];
  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration 066) --
  // snapshot nama+harga, terpisah dari alat sewa (lihat ReceiptData/
  // generateWhatsAppReceipt untuk kenapa tidak reuse tipe `items`).
  sale_items: { sale_item_id: string; name: string; quantity: number; price_at_booking: number; subtotal: number }[];
  deposits: { id: string; type: string; amount: number | null; note: string | null; status: string }[];
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- cuma baris AKTIF
  // (deleted_at null) yang relevan untuk sisa tagihan; baris terhapus
  // tetap dikirim (deleted_at terisi) sebagai jejak, TIDAK dijumlah.
  extra_charges: { id: string; name: string; amount: number; created_by_name: string | null; created_at: string; deleted_at: string | null }[];
  penalties: {
    id: string;
    type: string;
    amount: number;
    description: string | null;
    item_id: string | null;
    item_name: string | null;
  }[];
  history: { status: string; changed_by_name: string; created_at: string; reason: string | null }[];
  // Pelunasan (brief 17 Nov 2026, migration 067) — riwayat booking_payments
  // apa adanya (termasuk baris trigger DP awal dan koreksi/refund
  // negatif), dipakai kartu Transaksi Aktif + struk/nota.
  payments: {
    id: string;
    amount: number;
    method: string | null;
    kind: string;
    note: string | null;
    paid_at: string;
    created_by_name: string;
  }[];
  // Riwayat Ubah Jadwal/Perpanjang (Tahap 2, migration 055).
  reschedule_history: {
    action: 'ubah_jadwal' | 'perpanjang';
    old_start_date: string;
    old_end_date: string;
    new_start_date: string;
    new_end_date: string;
    reason: string | null;
    past_deadline: boolean;
    changed_by_name: string;
    created_at: string;
  }[];
  // Riwayat Ubah Alat (migration 061, brief 14 Nov 2026) — terpisah dari
  // reschedule_history, ditampilkan sendiri-sendiri di TrackingScreen.tsx.
  item_change_history: {
    old_items: { item_id: string; name: string; quantity: number; subtotal: number }[];
    new_items: { item_id: string; name: string; quantity: number; subtotal: number }[];
    old_total_price: number;
    new_total_price: number;
    reason: string | null;
    changed_by_name: string;
    created_at: string;
  }[];
  total_price: number;
  dp_paid: number;
  // Snapshot (migration 049) — mode saat booking ini DIBUAT, null untuk
  // baris dari sebelum fitur ini (ditafsirkan 'per_hari_kalender').
  rental_day_mode: RentalDayMode | null;
  // Label lama sewa "2H1M" (migration 072) -- snapshot, null = 'hari'.
  duration_label_style: DurationLabelStyle;
  // Snapshot paket min/maks hari (Tahap 1, migration 054).
  min_rental_days: number | null;
  max_rental_days: number | null;
  // Snapshot batas jam kembali (migration 062) — null = ikuti jam ambil.
  return_deadline_time: string | null;
  return_deadline_next_day: boolean | null;
  // Pelanggan + Member/Diskon (migration 073) -- snapshot per transaksi,
  // null/0 = tanpa diskon.
  discount_type_name: string | null;
  discount_percent: number | null;
  discount_amount: number;
  // Voucher Pelanggan Setia (migration 090) -- snapshot per transaksi,
  // 0 = tanpa voucher.
  voucher_discount_amount: number;
  // Potongan Harga Manual (Rp, migration 092) -- snapshot per transaksi,
  // 0/null = tanpa potongan. Alasan+pencatat ditampilkan di Riwayat
  // (TrackingScreen.tsx/HistoryScreen.tsx), TIDAK PERNAH di struk/Nota
  // pelanggan (lihat ReceiptData.manualDiscountAmount, sengaja tanpa
  // field reason).
  manual_discount_amount: number;
  manual_discount_reason: string | null;
  manual_discount_by_name: string | null;
  // Catatan Transaksi (migration 095) -- null = tanpa catatan.
  note: string | null;
  customer_id: string;
  // Rencana bayar (migration 077) -- snapshot, null = tidak diisi.
  payment_plan: 'transfer' | 'qris' | 'cash' | null;
  // Bebaskan denda telat (migration 077) -- null = tidak pernah dibebaskan.
  late_fee_waived_amount: number | null;
  late_fee_waived_reason: string | null;
  late_fee_waived_by_name: string | null;
  late_fee_waived_at: string | null;
  // Ingatkan via WhatsApp, Bagian C (migration 083) -- terurut PALING
  // BARU dulu (created_at desc, id desc di backend), reminders[0] =
  // "terakhir diingatkan". [] = belum pernah diingatkan sama sekali.
  reminders: { kind: 'telat' | 'jadwal_kembali'; include_fee: boolean; created_by_name: string; created_at: string }[];
};

type TrackingsResponse = {
  bookings: TrackingBooking[];
  tolerance_hours: number;
  reschedule_deadline_days: number | null;
  // Slug Etalase business ini, null untuk karyawan (RLS public_pages cuma
  // owner, lihat komentar di routes/trackings.ts) atau Etalase yang belum
  // pernah disetel -- dipakai TrackingScreen.tsx membangun link status
  // pesanan bentuk baru (brief 12 Nov 2026), fallback ke format lama kalau
  // null.
  public_page_slug: string | null;
  // Setting LIVE business (migration 063) — BUKAN snapshot per booking
  // (itu ada di tiap TrackingBooking.late_fee_mode) — dipakai cuma untuk
  // label stat "Sewa Terlambat"/tombol filter "Terlambat" (keputusan
  // koordinator 15 Nov 2026).
  late_fee_mode: 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';
  // Zona rental (migration 053) -- dipakai baris "Diambil" (brief 23 Nov
  // 2026) di struk/nota membaca TANGGAL picked_up_at yang benar.
  timezone: string | null;
};

// Dipakai bareng oleh struk WA dan Nota Sewa (cetak/PDF) — satu sumber
// pemetaan booking -> data struk, supaya keduanya konsisten.
export function buildReceiptData(
  b: TrackingBooking,
  businessName: string,
  businessAddress?: string | null,
  businessLogoUrl?: string | null,
  timezone?: string | null,
  mapsUrl?: string | null,
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027) -- ditambah di
  // AKHIR parameter (bukan disisipkan di tengah) supaya keempat caller
  // lama tidak perlu diubah urutan argumennya sama sekali.
  businessPhone?: string | null,
  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104) --
  // pola sama businessPhone di atas, ditambah di AKHIR.
  receiptFooterNote?: string | null,
): ReceiptData {
  const activeDeposit = b.deposits.find((d) => d.status === 'ditahan') ?? b.deposits[0];
  return {
    bookingNumber: b.booking_number ?? '-',
    customerName: b.customer?.name ?? '-',
    customerPhone: b.customer?.phone ?? '',
    startDate: b.start_date,
    endDate: b.end_date,
    items: b.items,
    saleItems: b.sale_items.map((s) => ({
      name: s.name,
      quantity: s.quantity,
      unitPrice: s.price_at_booking,
      subtotal: s.subtotal,
    })),
    totalPrice: b.total_price,
    dpPaid: b.dp_paid,
    depositType: activeDeposit?.type ?? null,
    depositNote: activeDeposit?.note ?? null,
    depositStatus: (activeDeposit?.status as 'ditahan' | 'dikembalikan' | null) ?? null,
    depositAmount: activeDeposit?.amount ?? null,
    status: b.is_pending_pickup ? 'dipesan' : 'aktif',
    fines: b.penalties,
    businessName,
    businessAddress,
    businessLogoUrl,
    businessPhone: businessPhone ?? null,
    receiptFooterNote: receiptFooterNote ?? null,
    rentalDayMode: b.rental_day_mode,
    returnDeadlineTime: b.return_deadline_time,
    returnDeadlineNextDay: b.return_deadline_next_day,
    payments: b.payments.map((p) => ({ amount: p.amount, method: p.method, kind: p.kind, note: p.note, paidAt: p.paid_at })),
    pickedUpAt: b.picked_up_at,
    timezone: timezone ?? null,
    durationLabelStyle: b.duration_label_style,
    discountTypeName: b.discount_type_name,
    discountPercent: b.discount_percent,
    discountAmount: b.discount_amount,
    voucherDiscountAmount: b.voucher_discount_amount,
    manualDiscountAmount: b.manual_discount_amount,
    note: b.note ?? null,
    paymentPlan: b.payment_plan,
    mapsUrl: mapsUrl ?? null,
    extraCharges: b.extra_charges.filter((c) => !c.deleted_at).map((c) => ({ name: c.name, amount: c.amount })),
    createdAt: b.created_at ?? null,
  };
}

const POLL_MS = 60_000; // status telat/jaminan bisa berubah dari terminal staf lain

export function useTrackings(session: Session | null) {
  const { data, loading, error, refresh } = useApiResource<TrackingsResponse>(session, '/api/trackings', {
    pollMs: POLL_MS,
  });

  async function postAction(bookingId: string, action: 'cancel' | 'pickup', body?: unknown) {
    if (!session) return { error: 'Belum login', data: null };
    try {
      const data = await apiFetch<{ ok: true; paymentWarning?: string | null; photoWarning?: string | null }>(
        session,
        `/api/bookings/${bookingId}/${action}`,
        {
          method: 'POST',
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
      );
      await refresh();
      return { error: null, data };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save'), data: null }; }
    }
  }

  // Batalkan/Void (brief 17 Nov 2026) — reason opsional untuk booking
  // dipesan/aktif (perilaku lama), WAJIB (ditegakkan backend) untuk owner
  // membatalkan status selesai/telat.
  const cancelBooking = (bookingId: string, reason?: string | null) =>
    postAction(bookingId, 'cancel', reason ? { reason } : undefined);
  // Dialog konfirmasi jaminan saat Ambil (brief 15 Nov 2026, Bagian B) —
  // deposit opsional: {type, amount?, note?} kalau vendor pilih/ganti
  // jaminan di dialog, atau tidak dikirim sama sekali kalau "tanpa
  // jaminan" (perilaku lama tetap sama, backward-compatible). `payment`
  // opsional (brief 17 Nov 2026) — "Lunasi sekarang" di PickupConfirmModal.
  // customerPhotoKey opsional (brief Wasup 1 Des 2026, Bagian 3) --
  // tidak dikirim sama sekali (undefined) kalau staf tidak menyentuh
  // foto di dialog Ambil, supaya foto lama (kalau ada) tidak disentuh.
  const pickupBooking = (
    bookingId: string,
    deposit?: { type: string; amount?: number; note?: string | null },
    payment?: { amount: number; method?: string | null; note?: string | null },
    customerPhotoKey?: string,
  ) =>
    postAction(
      bookingId,
      'pickup',
      deposit || payment || customerPhotoKey
        ? {
            ...(deposit ? { deposit } : {}),
            ...(payment ? { payment } : {}),
            ...(customerPhotoKey ? { customer_photo_key: customerPhotoKey } : {}),
          }
        : undefined,
    );

  // Pelunasan/pembayaran susulan/koreksi SETELAH booking ada (brief 17 Nov
  // 2026) — DP awal TIDAK lewat sini (trigger log_initial_dp_payment()).
  // Dipakai "Catat Pembayaran"/"Lunasi sisa" di Transaksi Aktif & Riwayat,
  // dan dialog Batalkan (kind='koreksi' untuk refund).
  async function addPayment(
    bookingId: string,
    body: { amount: number; method?: string | null; note?: string | null; kind?: 'pelunasan' | 'pembayaran' | 'koreksi' },
  ) {
    if (!session) return { error: 'Belum login' };
    try {
      await apiFetch(session, `/api/bookings/${bookingId}/payments`, { method: 'POST', body: JSON.stringify(body) });
      await refresh();
      return { error: null };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save') }; }
    }
  }

  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- tombol "+ Biaya
  // lain" di kartu Transaksi Aktif. Proses Pengembalian (ReturnModal)
  // SEBALIKNYA mengirim extra_charges di body POST /return (lihat
  // handler return di App.tsx/TrackingScreen.tsx), BUKAN lewat fungsi
  // ini -- supaya ditambahkan SEBELUM status berubah (pola Express).
  async function addExtraCharge(bookingId: string, body: { name: string; amount: number }) {
    if (!session) return { error: 'Belum login' };
    try {
      await apiFetch(session, `/api/bookings/${bookingId}/extra-charges`, { method: 'POST', body: JSON.stringify(body) });
      await refresh();
      return { error: null };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save') }; }
    }
  }

  // DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- dipanggil
  // SETELAH cancelBooking() sukses (langkah kedua, pola sama VoidModal
  // lama) dari dialog Batalkan di Transaksi Aktif/Riwayat. Validasi
  // status/sekali-jalan/owner-only ada di dalam RPC, bukan di sini.
  async function settleCancellation(bookingId: string, body: { choice: 'refund_full' | 'refund_partial' | 'forfeit'; amount?: number; reason?: string }) {
    if (!session) return { error: 'Belum login' };
    try {
      await apiFetch(session, `/api/bookings/${bookingId}/cancel-settlement`, { method: 'POST', body: JSON.stringify(body) });
      await refresh();
      return { error: null };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save') }; }
    }
  }

  async function deleteExtraCharge(chargeId: string) {
    if (!session) return { error: 'Belum login' };
    try {
      await apiFetch(session, `/api/bookings/extra-charges/${chargeId}/delete`, { method: 'POST' });
      await refresh();
      return { error: null };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save') }; }
    }
  }

  // Ingatkan via WhatsApp, Bagian C (migration 083) -- dipanggil SETELAH
  // window.open(waUrl) di ReminderModal.tsx (gesture klik tidak pernah
  // ditunda), non-blocking: pemanggil (TrackingScreen.tsx) menelan error
  // ini sendiri (diamkan/peringatan kecil), tidak pernah menganggap
  // "Ingatkan" itu sendiri gagal.
  async function logReminder(bookingId: string, body: { kind: 'telat' | 'jadwal_kembali'; include_fee: boolean }) {
    if (!session) return { error: 'Belum login' };
    try {
      await apiFetch(session, `/api/bookings/${bookingId}/reminders`, { method: 'POST', body: JSON.stringify(body) });
      await refresh();
      return { error: null };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save') }; }
    }
  }

  // Ubah Jadwal (status dipesan) / Perpanjang (status aktif) — Tahap 2,
  // migration 055. Dua endpoint terpisah, lihat backend/src/routes/trackings.ts.
  // Mengembalikan error mentah dari server (termasuk pesan "lewat batas
  // H-N" dari reschedule) supaya RescheduleModal bisa menampilkan dialog
  // konfirmasi "Tetap ubah?" alih-alih cuma pesan error biasa.
  async function rescheduleBooking(
    bookingId: string,
    body: { start_date: string; end_date: string; total_price?: number; reason?: string },
  ) {
    if (!session) return { error: 'Belum login', data: null };
    try {
      const result = await apiFetch<{ start_date: string; end_date: string; total_price: number }>(
        session,
        `/api/bookings/${bookingId}/reschedule`,
        { method: 'PATCH', body: JSON.stringify(body) },
      );
      await refresh();
      return { error: null, data: result };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save'), data: null }; }
    }
  }

  async function extendBooking(bookingId: string, body: { end_date: string; total_price?: number; reason?: string }) {
    if (!session) return { error: 'Belum login', data: null };
    try {
      const result = await apiFetch<{ end_date: string; total_price: number }>(
        session,
        `/api/bookings/${bookingId}/extend`,
        { method: 'PATCH', body: JSON.stringify(body) },
      );
      await refresh();
      return { error: null, data: result };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save'), data: null }; }
    }
  }

  // Ubah Alat (migration 061, brief 14 Nov 2026) — booking 'dipesan'
  // saja, tanggal tidak berubah. `items` kembali dari respons (bentuk
  // sama TrackingBooking.items) supaya pemanggil (UbahAlatModal.tsx)
  // bisa langsung susun struk WA tanpa refetch terpisah, pola sama
  // rescheduleBooking/extendBooking di atas.
  async function updateBookingItems(
    bookingId: string,
    body: {
      items: { item_id: string; quantity: number; bundle_instance_id?: string | null }[];
      sale_items?: { sale_item_id: string; quantity: number }[];
      total_price?: number;
      reason?: string;
    },
  ) {
    if (!session) return { error: 'Belum login', data: null };
    try {
      const result = await apiFetch<{
        total_price: number;
        items: {
          item_id: string;
          name: string;
          quantity: number;
          price_per_day: number;
          subtotal: number;
          bundle_instance_id?: string | null;
          bundle_name?: string | null;
          bundle_quantity?: number | null;
        }[];
        sale_items: { sale_item_id: string; name: string; quantity: number; price_at_booking: number; subtotal: number }[];
      }>(session, `/api/bookings/${bookingId}/items`, { method: 'PATCH', body: JSON.stringify(body) });
      await refresh();
      return { error: null, data: result };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save'), data: null }; }
    }
  }

  // Foto menyusul (brief E#30, 2 Jan 2027) -- tambah/ganti foto penyewa
  // di luar dialog Catat Transaksi/Tandai Barang Diambil, lewat endpoint
  // kecil POST /bookings/:id/customer-photo (TIDAK menyentuh
  // status/jaminan/pembayaran sama sekali).
  async function updateCustomerPhoto(bookingId: string, customerPhotoKey: string) {
    if (!session) return { error: 'Belum login' };
    try {
      await apiFetch(session, `/api/bookings/${bookingId}/customer-photo`, {
        method: 'POST',
        body: JSON.stringify({ customer_photo_key: customerPhotoKey }),
      });
      await refresh();
      return { error: null };
    } catch (err) {
      { console.error('useTrackings', err); return { error: toFriendlyErrorMessage(err, 'save') }; }
    }
  }

  return {
    bookings: data?.bookings ?? [],
    toleranceHours: data?.tolerance_hours ?? 6,
    rescheduleDeadlineDays: data?.reschedule_deadline_days ?? null,
    publicPageSlug: data?.public_page_slug ?? null,
    lateFeeMode: data?.late_fee_mode ?? 'bertahap_12jam',
    timezone: data?.timezone ?? null,
    loading,
    error,
    refresh,
    cancelBooking,
    settleCancellation,
    pickupBooking,
    addPayment,
    addExtraCharge,
    deleteExtraCharge,
    logReminder,
    rescheduleBooking,
    extendBooking,
    updateBookingItems,
    updateCustomerPhoto,
  };
}
