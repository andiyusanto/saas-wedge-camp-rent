import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { X } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { ImagePreviewModal } from './ImagePreviewModal';
import { supabase } from '../lib/supabaseClient';
import { apiFetch } from '../lib/api';
import {
  getCachedCustomerPhotoUrl,
  setCachedCustomerPhotoUrl,
  invalidateCachedCustomerPhotoUrl,
} from '../lib/customerPhotoCache';
import {
  formatDateIndo,
  formatIDR,
  bookingStatusLabel,
  computeRemainingBalance,
  depositLabel,
  groupReceiptItemsByBundle,
} from '../utils/formatters';
import { buildBookingTimeline } from '../utils/bookingTimeline';
import type {
  BookingTimelineEvent,
  TimelineStatusHistoryRow,
  TimelineRescheduleRow,
  TimelineItemChangeRow,
  TimelinePaymentRow,
  TimelineExtraChargeRow,
  TimelinePenaltyRow,
  TimelineReminderRow,
} from '../utils/bookingTimeline';
import type { HistoryBooking } from '../hooks/useHistory';

// Detail transaksi (baca saja) di Riwayat (brief 18 Des 2026, permintaan
// vendor Varisha -- butuh data lengkap setelah transaksi selesai kalau
// terjadi sengketa). TIDAK ADA tombol aksi yang mengubah data di sini --
// murni tampilan. Data (di luar yang sudah ada di `booking: HistoryBooking`
// dari Riwayat) diambil HANYA saat modal ini dibuka, paralel lewat
// Promise.allSettled -- masing-masing SUMBER independen, satu gagal
// tidak menjatuhkan bagian lain ("Gagal dimuat" per bagian, bukan modal
// gagal total).
type DepositRow = { type: string; status: string; note: string | null; amount: number | null };
type CustomerExtraRow = { picked_up_at: string | null; actual_return_at: string | null; note: string | null; is_watchlisted: boolean };

type TimelineSources = {
  statusHistory: TimelineStatusHistoryRow[] | 'failed';
  pickedUpAt: string | null;
  actualReturnAt: string | null;
  pickupReturnFailed: boolean;
  reschedules: TimelineRescheduleRow[] | 'failed';
  itemChanges: TimelineItemChangeRow[] | 'failed';
  payments: TimelinePaymentRow[] | 'failed';
  extraCharges: TimelineExtraChargeRow[] | 'failed';
  penalties: TimelinePenaltyRow[] | 'failed';
  reminders: TimelineReminderRow[] | 'failed';
};

type FetchedDetail = {
  deposits: DepositRow[] | 'failed';
  customerExtra: CustomerExtraRow | 'failed';
  timelineSources: TimelineSources;
};

function rowsOrFailed<T>(res: PromiseSettledResult<{ data: T[] | null; error: unknown }>): T[] | 'failed' {
  if (res.status === 'rejected' || res.value.error) return 'failed';
  return res.value.data ?? [];
}

async function fetchBookingDetail(bookingId: string): Promise<FetchedDetail> {
  if (!supabase) {
    return {
      deposits: 'failed',
      customerExtra: 'failed',
      timelineSources: {
        statusHistory: 'failed',
        pickedUpAt: null,
        actualReturnAt: null,
        pickupReturnFailed: true,
        reschedules: 'failed',
        itemChanges: 'failed',
        payments: 'failed',
        extraCharges: 'failed',
        penalties: 'failed',
        reminders: 'failed',
      },
    };
  }

  const [coreRes, depositsRes, statusHistoryRes, reschedulesRes, itemChangesRes, paymentsRes, extraChargesRes, penaltiesRes, remindersRes] =
    await Promise.allSettled([
      supabase
        .from('bookings')
        .select('picked_up_at, actual_return_at, customers(note, is_watchlisted)')
        .eq('id', bookingId)
        .maybeSingle(),
      supabase.from('deposits').select('type, status, note, amount').eq('booking_id', bookingId),
      supabase.from('booking_status_history').select('status, changed_by_name, created_at, reason').eq('booking_id', bookingId).order('created_at'),
      supabase
        .from('booking_reschedules')
        .select('action, old_start_date, old_end_date, new_start_date, new_end_date, reason, past_deadline, changed_by_name, created_at')
        .eq('booking_id', bookingId)
        .order('created_at'),
      supabase
        .from('booking_item_changes')
        .select('old_total_price, new_total_price, reason, changed_by_name, created_at')
        .eq('booking_id', bookingId)
        .order('created_at'),
      supabase.from('booking_payments').select('amount, method, kind, note, paid_at, created_by_name').eq('booking_id', bookingId).order('paid_at'),
      supabase
        .from('booking_extra_charges')
        .select('name, amount, created_by_name, created_at, deleted_at, deleted_by_name')
        .eq('booking_id', bookingId)
        .order('created_at'),
      supabase
        .from('penalties')
        .select('type, amount, description, created_at, items(name, variant, size, color)')
        .eq('booking_id', bookingId)
        .order('created_at'),
      supabase.from('booking_reminders').select('kind, include_fee, created_by_name, created_at').eq('booking_id', bookingId).order('created_at'),
    ]);

  type CoreRow = { picked_up_at: string | null; actual_return_at: string | null; customers: { note: string | null; is_watchlisted: boolean } | { note: string | null; is_watchlisted: boolean }[] | null };
  const coreFailed = coreRes.status === 'rejected' || Boolean(coreRes.value.error);
  const coreData = coreFailed ? null : (coreRes as PromiseFulfilledResult<{ data: CoreRow | null; error: unknown }>).value.data;
  const coreCustomer = coreData ? (Array.isArray(coreData.customers) ? coreData.customers[0] ?? null : coreData.customers) : null;

  type PenaltyItemJoin = { name: string; variant: string | null; size: string | null; color: string | null };
  const penaltiesRaw = rowsOrFailed<{ type: string; amount: number; description: string | null; created_at: string; items: PenaltyItemJoin | PenaltyItemJoin[] | null }>(penaltiesRes);
  const penalties: TimelinePenaltyRow[] | 'failed' =
    penaltiesRaw === 'failed'
      ? 'failed'
      : penaltiesRaw.map((p) => {
          const item = Array.isArray(p.items) ? p.items[0] ?? null : p.items;
          return {
            type: p.type,
            amount: p.amount,
            description: p.description,
            item_name: item?.name ?? null,
            item_variant: item?.variant ?? null,
            item_size: item?.size ?? null,
            item_color: item?.color ?? null,
            created_at: p.created_at,
          };
        });

  return {
    deposits: rowsOrFailed<DepositRow>(depositsRes),
    customerExtra: coreFailed
      ? 'failed'
      : {
          picked_up_at: coreData?.picked_up_at ?? null,
          actual_return_at: coreData?.actual_return_at ?? null,
          note: coreCustomer?.note ?? null,
          is_watchlisted: coreCustomer?.is_watchlisted ?? false,
        },
    timelineSources: {
      statusHistory: rowsOrFailed<TimelineStatusHistoryRow>(statusHistoryRes),
      pickedUpAt: coreFailed ? null : coreData?.picked_up_at ?? null,
      actualReturnAt: coreFailed ? null : coreData?.actual_return_at ?? null,
      pickupReturnFailed: coreFailed,
      reschedules: rowsOrFailed<TimelineRescheduleRow>(reschedulesRes),
      itemChanges: rowsOrFailed<TimelineItemChangeRow>(itemChangesRes),
      payments: rowsOrFailed<TimelinePaymentRow>(paymentsRes),
      extraCharges: rowsOrFailed<TimelineExtraChargeRow>(extraChargesRes),
      penalties,
      reminders: rowsOrFailed<TimelineReminderRow>(remindersRes),
    },
  };
}

export function BookingDetailModal({
  session,
  booking,
  businessTimezone,
  onClose,
}: {
  session: Session;
  booking: HistoryBooking;
  businessTimezone?: string | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [deposits, setDeposits] = useState<DepositRow[] | 'failed'>([]);
  const [customerExtra, setCustomerExtra] = useState<CustomerExtraRow | 'failed'>({ picked_up_at: null, actual_return_at: null, note: null, is_watchlisted: false });
  const [timeline, setTimeline] = useState<BookingTimelineEvent[] | 'failed'>([]);
  const [timelineFailed, setTimelineFailed] = useState(false);
  // Cache memori link presigned (brief biaya 26 Des 2026) -- lihat
  // lib/customerPhotoCache.ts, dipakai sama dengan CustomerPhotoThumbnail
  // di TrackingScreen.tsx supaya buka Nota/detail transaksi yang sama
  // tidak minta link baru kalau sudah ada link yang masih berlaku.
  const [photoUrl, setPhotoUrl] = useState<string | null>(() => getCachedCustomerPhotoUrl(booking.id));
  const [photoPreviewOpen, setPhotoPreviewOpen] = useState(false);
  const photoRetriedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    const cachedPhoto = getCachedCustomerPhotoUrl(booking.id);
    if (cachedPhoto) {
      setPhotoUrl(cachedPhoto);
    } else {
      apiFetch<{ url: string }>(session, `/api/bookings/${booking.id}/customer-photo`)
        .then((body) => {
          if (cancelled) return;
          setCachedCustomerPhotoUrl(booking.id, body.url);
          setPhotoUrl(body.url);
        })
        .catch(() => {
          // Tidak ada foto, atau link gagal dibuat -- diam saja (opsional).
        });
    }

    fetchBookingDetail(booking.id).then((result) => {
      if (cancelled) return;
      setDeposits(result.deposits);
      setCustomerExtra(result.customerExtra);

      const s = result.timelineSources;
      // Semua sumber gagal -- tidak ada apa pun yang bisa ditampilkan
      // secara jujur sebagai jejak kejadian (bukan daftar kosong yang
      // menyesatkan, seolah transaksi ini memang tidak punya riwayat).
      const allFailed =
        s.statusHistory === 'failed' &&
        s.reschedules === 'failed' &&
        s.itemChanges === 'failed' &&
        s.payments === 'failed' &&
        s.extraCharges === 'failed' &&
        s.penalties === 'failed' &&
        s.reminders === 'failed' &&
        s.pickupReturnFailed;

      if (allFailed) {
        setTimelineFailed(true);
      } else {
        setTimeline(
          buildBookingTimeline(
            {
              createdAt: booking.created_at,
              statusHistory: s.statusHistory === 'failed' ? [] : s.statusHistory,
              pickedUpAt: s.pickedUpAt,
              actualReturnAt: s.actualReturnAt,
              reschedules: s.reschedules === 'failed' ? [] : s.reschedules,
              itemChanges: s.itemChanges === 'failed' ? [] : s.itemChanges,
              payments: s.payments === 'failed' ? [] : s.payments,
              extraCharges: s.extraCharges === 'failed' ? [] : s.extraCharges,
              penalties: s.penalties === 'failed' ? [] : s.penalties,
              lateFeeWaivedAmount: booking.late_fee_waived_amount,
              lateFeeWaivedReason: booking.late_fee_waived_reason,
              lateFeeWaivedByName: null,
              lateFeeWaivedAt: booking.late_fee_waived_amount != null && booking.late_fee_waived_amount > 0 ? booking.created_at : null,
              reminders: s.reminders === 'failed' ? [] : s.reminders,
              cancelForfeitAmount: booking.cancel_forfeit_amount,
              cancelForfeitReason: booking.cancel_forfeit_reason,
              cancelForfeitByName: booking.cancel_forfeit_by_name,
              cancelForfeitAt: booking.cancel_forfeit_at,
            },
            businessTimezone,
          ),
        );
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.id]);

  const totalFines = booking.penalties.reduce((sum, p) => sum + p.amount, 0);
  const extraChargesTotal = booking.extra_charges.reduce((sum, c) => sum + c.amount, 0);
  const remaining = computeRemainingBalance(booking.total_price, totalFines, booking.dp_paid, extraChargesTotal);
  const activeDeposit = deposits === 'failed' ? null : deposits.find((d) => d.status === 'ditahan') ?? deposits[0] ?? null;
  // Pola "ITEM DISEWA" Transaksi Aktif (TrackingScreen.tsx) + grouping
  // paket (groupReceiptItemsByBundle(), sama dengan struk) -- satu baris
  // per alat/paket, bukan satu baris gabungan koma seperti sebelumnya.
  const itemGroups = groupReceiptItemsByBundle(
    booking.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      price_per_day: i.price_at_booking,
      subtotal: i.subtotal,
      bundle_instance_id: i.bundle_instance_id,
      bundle_name: i.bundle_name,
      bundle_quantity: null,
    })),
  );
  const isPendingPickup = booking.status === 'dipesan';

  // Retry tunggal kalau link ternyata sudah kedaluwarsa lebih cepat dari
  // margin cache (bukan loop) -- pola sama CustomerPhotoThumbnail.
  const handlePhotoError = () => {
    if (photoRetriedRef.current) return;
    photoRetriedRef.current = true;
    invalidateCachedCustomerPhotoUrl(booking.id);
    apiFetch<{ url: string }>(session, `/api/bookings/${booking.id}/customer-photo`)
      .then((body) => {
        setCachedCustomerPhotoUrl(booking.id, body.url);
        setPhotoUrl(body.url);
      })
      .catch(() => {
        setPhotoUrl(null);
      });
  };

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-[#2B4739] text-white shrink-0">
          <h2 className="font-bold text-sm">Detail Transaksi</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 transition" aria-label="Tutup">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-4 text-sm text-[#26302B]">
          {photoUrl && (
            <div className="flex justify-center">
              <button type="button" onClick={() => setPhotoPreviewOpen(true)} aria-label="Perbesar foto penyewa">
                <img
                  src={photoUrl}
                  alt="Foto penyewa"
                  onError={handlePhotoError}
                  className="w-20 h-20 rounded-full object-cover border border-[#DBD5C1]"
                />
              </button>
            </div>
          )}

          <div className="rounded-xl border border-[#DBD5C1] p-3 space-y-1">
            <p className="font-mono font-bold text-[#2B4739]">{booking.booking_number ?? '-'}</p>
            <p className="font-semibold">{booking.customer?.name ?? '-'}</p>
            {booking.customer?.phone && <p className="text-[#6E6853]">{booking.customer.phone}</p>}
            <p className="text-[#6E6853]">
              {formatDateIndo(booking.start_date, false)} -- {formatDateIndo(booking.end_date, false)}
            </p>
            <div className="pt-1 space-y-0.5">
              {itemGroups.map((group, idx) =>
                group.bundleName ? (
                  <div key={idx}>
                    <p className="text-[#26302B] font-medium">
                      📦 Paket {group.bundleName}
                      {group.bundleQuantity && group.bundleQuantity > 1 ? ` ×${group.bundleQuantity}` : ''}
                    </p>
                    {group.items.map((i, itemIdx) => (
                      <p key={itemIdx} className="text-[#6E6853] pl-3">
                        • {i.name} ({i.quantity}x)
                      </p>
                    ))}
                  </div>
                ) : (
                  group.items.map((i, itemIdx) => (
                    <p key={`${idx}-${itemIdx}`} className="text-[#6E6853]">
                      • {i.name} ({i.quantity}x)
                    </p>
                  ))
                ),
              )}
            </div>
            {booking.saleItems.length > 0 && (
              <div className="pt-1 space-y-0.5">
                <p className="font-semibold text-[#26302B] text-[11px]">Barang dibeli</p>
                {booking.saleItems.map((s, idx) => (
                  <p key={idx} className="text-[#6E6853]">
                    • {s.name} ({s.quantity}x)
                  </p>
                ))}
              </div>
            )}
            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-[#F1EEE2] text-[#6E6853] border border-[#DBD5C1]">
              {bookingStatusLabel(booking.status)}
            </span>
            <p className="font-bold">Total: {formatIDR(booking.total_price + totalFines + extraChargesTotal)}</p>
            <p>Sudah dibayar: {formatIDR(booking.dp_paid)}</p>
            <p className={remaining > 0 ? 'text-[#A8412E] font-bold' : remaining < 0 ? 'text-[#A65C2A] font-bold' : 'text-[#2B4739] font-bold'}>
              {remaining > 0 ? `Sisa: ${formatIDR(remaining)}` : remaining < 0 ? `Lebih Bayar: ${formatIDR(Math.abs(remaining))}` : 'LUNAS'}
            </p>
            {deposits === 'failed' ? (
              <p className="text-[#A8412E]">Jaminan: Gagal dimuat</p>
            ) : activeDeposit ? (
              <p>
                Jaminan: {depositLabel(activeDeposit.type)} (
                {isPendingPickup ? 'Rencana saat ambil' : activeDeposit.status === 'dikembalikan' ? 'Dikembalikan' : 'Ditahan'})
                {activeDeposit.type === 'uang' && activeDeposit.amount && activeDeposit.amount > 0
                  ? ` -- ${formatIDR(activeDeposit.amount)}`
                  : ''}
                {activeDeposit.note ? ` -- ${activeDeposit.note}` : ''}
              </p>
            ) : (
              <p className="text-[#6E6853]">Jaminan: tidak ada</p>
            )}
          </div>

          <div className="rounded-xl border border-[#DBD5C1] p-3">
            <p className="font-bold mb-2">Catatan Pelanggan</p>
            {customerExtra === 'failed' ? (
              <p className="text-[#A8412E]">Gagal dimuat</p>
            ) : customerExtra.is_watchlisted || customerExtra.note ? (
              <>
                {customerExtra.is_watchlisted && <p className="text-[#A8412E] font-bold">⚠ Waspada</p>}
                {customerExtra.note && <p className="text-[#6E6853]">{customerExtra.note}</p>}
              </>
            ) : (
              <p className="text-[#6E6853]">Tidak ada catatan</p>
            )}
          </div>

          <div className="rounded-xl border border-[#DBD5C1] p-3">
            <p className="font-bold mb-2">Jejak Kejadian</p>
            {loading ? (
              <p className="text-[#6E6853]">Memuat...</p>
            ) : timelineFailed || timeline === 'failed' ? (
              <p className="text-[#A8412E]">Gagal dimuat</p>
            ) : (
              <ul className="space-y-2">
                {timeline.map((e, idx) => (
                  <li key={idx} className="border-l-2 border-[#DBD5C1] pl-2">
                    <p className="text-[10px] text-[#6E6853]">{e.timeLabel}</p>
                    <p className="font-semibold">{e.title}</p>
                    {e.by && <p className="text-[10px] text-[#6E6853]">oleh {e.by}</p>}
                    {e.reason && <p className="text-[10px] italic text-[#6E6853]">{e.reason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </ModalPanel>
      {photoPreviewOpen && photoUrl && <ImagePreviewModal url={photoUrl} alt="Foto penyewa" onClose={() => setPhotoPreviewOpen(false)} />}
    </ModalBackdrop>
  );
}
