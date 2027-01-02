import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Contact, Search, AlertTriangle, X, Receipt, Ticket } from 'lucide-react';
import { useCustomers } from '../hooks/useCustomers';
import type { Customer } from '../hooks/useCustomers';
import { useCustomerTypes } from '../hooks/useCustomerTypes';
import type { CustomerType } from '../hooks/useCustomerTypes';
import { useCustomerVouchers, fetchVoucherProgress } from '../hooks/useCustomerVouchers';
import { supabase } from '../lib/supabaseClient';
import type { MemberRole } from '../hooks/useBusiness';
import { formatDateIndo, formatIDR, todayStr, toDateStrInTz } from '../utils/formatters';
import type { ReceiptData, SaleReceiptData } from '../utils/formatters';
import { InvoiceModal } from './InvoiceModal';
import { SaleInvoiceModal } from './SaleInvoiceModal';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { computeVisibleRows, shouldResetVisibleLimit, LOAD_MORE_STEP } from '../utils/loadMore';

// Menu "Pelanggan" (brief 23 Nov 2026, migration 073) -- owner & karyawan
// boleh melihat + memberi label; total belanja (Rp) HANYA owner (pola
// sama Riwayat owner-only, tapi di sini cuma angkanya yang digerbang,
// bukan seluruh tab -- keputusan brief bagian A).
type HistoryRow = { id: string; booking_number: string | null; start_date: string; end_date: string; status: string; total_price: number; created_at: string };

async function fetchCustomerHistory(customerId: string): Promise<HistoryRow[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('bookings')
    .select('id, booking_number, start_date, end_date, status, total_price, created_at')
    .eq('customer_id', customerId)
    .order('start_date', { ascending: false })
    .order('id');
  return (data as HistoryRow[]) ?? [];
}

// Jual Cepat (brief 1 Des 2026) -- penjualan ber-customer_id muncul di
// riwayat pelanggan (saran koordinator, lihat juga totalBelanja di
// useCustomers.ts), fetch TERPISAH dari bookings (tabel beda).
type SaleHistoryRow = {
  id: string;
  sale_number: string;
  created_at: string;
  total_price: number;
  status: 'selesai' | 'dibatalkan';
  payment_method: 'tunai' | 'transfer' | 'qris' | null;
  lines: { name: string; quantity: number; price_at_sale: number; subtotal: number }[];
  // Order Jasa (migration 085) -- tanpa ini, Nota cetak ulang dari sini
  // selalu jatuh ke fallback "-" untuk cara bayar null (pola sama
  // HistoryScreen.tsx).
  serviceOrder: { due_date: string; due_time: string | null; item_note: string | null; work_status: 'dikerjakan' | 'siap_diambil' | 'diambil' } | null;
  payments: { amount: number }[];
};

async function fetchCustomerSales(customerId: string): Promise<SaleHistoryRow[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('sales')
    .select(
      'id, sale_number, created_at, total_price, status, payment_method, sale_lines(name, quantity, price_at_sale, subtotal), ' +
        'service_orders(due_date, due_time, item_note, work_status), sale_payments(amount)',
    )
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })
    .order('id');
  return (
    (data ?? []) as unknown as (Omit<SaleHistoryRow, 'lines' | 'serviceOrder' | 'payments'> & {
      sale_lines: SaleHistoryRow['lines'] | null;
      service_orders: SaleHistoryRow['serviceOrder'] | SaleHistoryRow['serviceOrder'][] | null;
      sale_payments: SaleHistoryRow['payments'] | null;
    })[]
  ).map((s) => ({
    ...s,
    lines: s.sale_lines ?? [],
    serviceOrder: (Array.isArray(s.service_orders) ? s.service_orders[0] : s.service_orders) ?? null,
    payments: s.sale_payments ?? [],
  }));
}

async function fetchReceiptForBooking(bookingId: string): Promise<{
  items: { name: string; variant: string | null; size: string | null; color: string | null; quantity: number; price_per_day: number; subtotal: number | null }[];
  saleItems: { name: string; quantity: number; unitPrice: number; subtotal: number }[];
  penalties: { type: string; amount: number }[];
  deposits: { type: string; note: string | null; status: string; amount: number | null }[];
  payments: { amount: number; method: string | null; kind: string; note: string | null; paid_at: string }[];
  rentalDayMode: 'per_malam' | 'per_hari_kalender' | null;
  discountTypeName: string | null;
  discountPercent: number | null;
  discountAmount: number;
  voucherDiscountAmount: number;
  manualDiscountAmount: number;
  note: string | null;
} | null> {
  if (!supabase) return null;
  const { data } = await supabase
    .from('bookings')
    .select(
      'rental_day_mode, discount_type_name, discount_percent, discount_amount, voucher_discount_amount, manual_discount_amount, note, booking_items(quantity, subtotal, price_at_booking, items(name, variant, size, color)), booking_sale_items(name, quantity, price_at_booking, subtotal), penalties(type, amount), deposits(type, note, status, amount), booking_payments(amount, method, kind, note, paid_at)',
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (!data) return null;
  const bookingItems = (data.booking_items ?? []) as unknown as {
    quantity: number;
    subtotal: number | null;
    price_at_booking: number;
    items: { name: string; variant: string | null; size: string | null; color: string | null } | null;
  }[];
  const saleItemRows = (data.booking_sale_items ?? []) as unknown as { name: string; quantity: number; price_at_booking: number; subtotal: number }[];
  return {
    items: bookingItems.map((bi) => ({
      name: bi.items?.name ?? '',
      variant: bi.items?.variant ?? null,
      size: bi.items?.size ?? null,
      color: bi.items?.color ?? null,
      quantity: bi.quantity,
      price_per_day: bi.price_at_booking,
      subtotal: bi.subtotal,
    })),
    saleItems: saleItemRows.map((s) => ({ name: s.name, quantity: s.quantity, unitPrice: s.price_at_booking, subtotal: s.subtotal })),
    penalties: data.penalties ?? [],
    deposits: data.deposits ?? [],
    payments: data.booking_payments ?? [],
    rentalDayMode: data.rental_day_mode,
    discountTypeName: data.discount_type_name,
    discountPercent: data.discount_percent,
    discountAmount: data.discount_amount,
    voucherDiscountAmount: data.voucher_discount_amount,
    manualDiscountAmount: data.manual_discount_amount,
    note: data.note ?? null,
  };
}

function CustomerDetailModal({
  customer,
  customerTypes,
  isOwner,
  businessName,
  businessAddress,
  businessLogoUrl,
  businessPhone,
  businessTimezone,
  receiptFooterNote,
  voucherEveryN,
  onClose,
  onSaved,
}: {
  customer: Customer;
  customerTypes: CustomerType[];
  isOwner: boolean;
  businessName: string;
  businessAddress?: string | null;
  businessLogoUrl?: string | null;
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027).
  businessPhone?: string | null;
  businessTimezone?: string | null;
  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104).
  receiptFooterNote?: string | null;
  voucherEveryN?: number | null;
  onClose: () => void;
  onSaved: (id: string, input: Partial<Customer>) => Promise<{ error: string | null }>;
}) {
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone ?? '');
  const [address, setAddress] = useState(customer.address ?? '');
  const [typeId, setTypeId] = useState(customer.customer_type_id ?? '');
  const [watchlisted, setWatchlisted] = useState(customer.is_watchlisted);
  const [note, setNote] = useState(customer.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [invoiceData, setInvoiceData] = useState<ReceiptData | null>(null);
  const [salesHistory, setSalesHistory] = useState<SaleHistoryRow[] | null>(null);
  // Tombol "Tampilkan 50 lagi" (keputusan
  // research/keputusan/2027-01-02-muat-lebih-banyak-riwayat.md) -- cuma
  // riwayat sewa (history), seksi Jual Cepat terpisah tidak disentuh.
  const [visibleHistoryLimit, setVisibleHistoryLimit] = useState(LOAD_MORE_STEP);
  const [prevHistoryResetToken, setPrevHistoryResetToken] = useState(customer.id);
  if (shouldResetVisibleLimit(prevHistoryResetToken, customer.id)) {
    setPrevHistoryResetToken(customer.id);
    setVisibleHistoryLimit(LOAD_MORE_STEP);
  }
  const [saleInvoiceData, setSaleInvoiceData] = useState<SaleReceiptData | null>(null);
  // Voucher Pelanggan Setia (migration 090) -- progres dimuat terpisah
  // (bukan lewat loadHistory, tidak tergantung tab Riwayat dibuka).
  const { vouchers: customerVouchers, available: availableVouchers } = useCustomerVouchers(customer.id);
  const [voucherProgress, setVoucherProgress] = useState<{ current: number; target: number } | null>(null);
  useEffect(() => {
    let active = true;
    fetchVoucherProgress(customer.id, voucherEveryN ?? null).then((p) => {
      if (active) setVoucherProgress(p);
    });
    return () => {
      active = false;
    };
  }, [customer.id, voucherEveryN]);

  async function loadHistory() {
    if (history !== null) return;
    const [bookingRows, saleRows] = await Promise.all([fetchCustomerHistory(customer.id), fetchCustomerSales(customer.id)]);
    setHistory(bookingRows);
    setSalesHistory(saleRows);
  }

  function openSaleNota(s: SaleHistoryRow) {
    setSaleInvoiceData({
      saleNumber: s.sale_number,
      customerName: customer.name,
      customerPhone: customer.phone,
      lines: s.lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.price_at_sale, subtotal: l.subtotal })),
      paymentMethod: s.payment_method,
      totalPrice: s.total_price,
      status: s.status,
      businessName,
      businessAddress,
      businessLogoUrl,
      businessPhone,
      receiptFooterNote,
      createdAt: s.created_at,
      timezone: businessTimezone ?? null,
      serviceOrder: s.serviceOrder
        ? {
            dueDate: s.serviceOrder.due_date,
            dueTime: s.serviceOrder.due_time,
            itemNote: s.serviceOrder.item_note,
            workStatus: s.serviceOrder.work_status,
            isPaid: s.payments.reduce((sum, p) => sum + p.amount, 0) >= s.total_price,
          }
        : null,
      isReprint: true,
      reprintedAt: todayStr(),
    });
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    const { error: err } = await onSaved(customer.id, {
      name: name.trim(),
      phone: phone.trim() || null,
      address: address.trim() || null,
      customer_type_id: typeId || null,
      is_watchlisted: watchlisted,
      note: note.trim() || null,
    });
    setSaving(false);
    if (err) setError(err);
    else onClose();
  }

  async function openNota(h: HistoryRow) {
    const extras = await fetchReceiptForBooking(h.id);
    if (!extras) return;
    const activeDeposit = extras.deposits.find((d) => d.status === 'ditahan') ?? extras.deposits[0];
    setInvoiceData({
      bookingNumber: h.booking_number ?? '-',
      customerName: customer.name,
      customerPhone: customer.phone ?? '',
      startDate: h.start_date,
      endDate: h.end_date,
      items: extras.items,
      saleItems: extras.saleItems,
      totalPrice: h.total_price,
      dpPaid: extras.payments.reduce((sum, p) => sum + p.amount, 0),
      depositType: activeDeposit?.type ?? null,
      depositNote: activeDeposit?.note ?? null,
      depositStatus: (activeDeposit?.status as 'ditahan' | 'dikembalikan' | null) ?? null,
      depositAmount: activeDeposit?.amount ?? null,
      status: h.status,
      fines: extras.penalties,
      businessName,
      businessAddress,
      businessLogoUrl,
      businessPhone,
      receiptFooterNote,
      rentalDayMode: extras.rentalDayMode,
      payments: extras.payments.map((p) => ({ amount: p.amount, method: p.method, kind: p.kind, note: p.note, paidAt: p.paid_at })),
      isReprint: true,
      reprintedAt: todayStr(),
      createdAt: h.created_at,
      discountTypeName: extras.discountTypeName,
      discountPercent: extras.discountPercent,
      discountAmount: extras.discountAmount,
      voucherDiscountAmount: extras.voucherDiscountAmount,
      manualDiscountAmount: extras.manualDiscountAmount,
      note: extras.note,
    });
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-md rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between shrink-0">
          <h3 className="font-bold text-base flex items-center gap-2">
            <Contact className="w-5 h-5" /> Detail Pelanggan
          </h3>
          <button onClick={onClose} className="text-white hover:opacity-80">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-3 text-sm overflow-y-auto">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama" className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1]" />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="No. WhatsApp" className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1]" />
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Alamat" className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1]" />
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1]">
            <option value="">Tanpa jenis</option>
            {customerTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} (-{t.discount_percent}%)
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-xs font-semibold text-[#A8412E]">
            <input type="checkbox" checked={watchlisted} onChange={(e) => setWatchlisted(e.target.checked)} />
            Tandai Waspada
          </label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Catatan bebas (mis. alasan Waspada, preferensi, dsb)"
            className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-xs"
            rows={3}
          />
          {error && <p className="text-xs font-semibold text-[#A8412E]">{error}</p>}
          <div className="flex gap-2">
            <button onClick={handleSave} disabled={saving} className="flex-1 px-4 py-2 rounded-xl bg-[#2B4739] text-white font-semibold text-sm disabled:opacity-60">
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
            <button onClick={onClose} className="px-4 py-2 rounded-xl bg-white border border-[#DBD5C1] text-sm">
              Tutup
            </button>
          </div>

          {/* Voucher Pelanggan Setia (migration 090) -- progres + voucher
              tersedia. Tidak tampil kalau fitur mati (voucherEveryN null). */}
          {voucherEveryN && (
            <div className="pt-3 border-t border-[#E6E1D2] space-y-1.5">
              <p className="text-xs font-semibold text-[#A65C2A] flex items-center gap-1.5">
                <Ticket className="w-3.5 h-3.5" /> Voucher Setia
              </p>
              {voucherProgress && (
                <p className="text-xs text-[#6E6853]">
                  {voucherProgress.current}/{voucherProgress.target} sewa menuju voucher berikutnya
                </p>
              )}
              {availableVouchers.length > 0 && (
                <p className="text-xs font-semibold text-[#2B4739]">Voucher tersedia: {availableVouchers.length}</p>
              )}
              {customerVouchers.length > 0 && (
                <ul className="text-[11px] text-[#6E6853] space-y-0.5">
                  {customerVouchers.map((v) => (
                    <li key={v.id}>
                      {v.voucher_type === 'nominal'
                        ? `Rp${v.voucher_value.toLocaleString('id-ID')}`
                        : `${v.voucher_value}%${v.voucher_percent_cap ? ` (maks Rp${v.voucher_percent_cap.toLocaleString('id-ID')})` : ''}`}{' '}
                      — {v.status === 'tersedia' ? 'tersedia' : v.status === 'terpakai' ? 'sudah dipakai' : 'dicabut'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="pt-3 border-t border-[#E6E1D2]">
            <button onClick={loadHistory} className="text-xs font-semibold text-[#2B4739] underline">
              {history === null ? 'Lihat riwayat transaksi' : `Riwayat Transaksi (${history.length + (salesHistory?.length ?? 0)})`}
            </button>
            {history !== null && (
              <div className="mt-2 space-y-1.5 max-h-56 overflow-y-auto">
                {computeVisibleRows(history, visibleHistoryLimit).visible.map((h) => (
                  <div key={h.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#26302B]">{h.booking_number ?? '-'}</p>
                      <p className="text-[#6E6853]">{formatDateIndo(h.start_date, false)} {isOwner && `· ${formatIDR(h.total_price)}`}</p>
                    </div>
                    <button onClick={() => openNota(h)} className="p-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] shrink-0" title="Lihat Nota">
                      <Receipt className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {computeVisibleRows(history, visibleHistoryLimit).hasMore && (
                  <button
                    type="button"
                    onClick={() => setVisibleHistoryLimit((l) => l + LOAD_MORE_STEP)}
                    className="w-full py-2 rounded-xl bg-white border border-[#DBD5C1] text-xs font-semibold text-[#2B4739]"
                  >
                    Tampilkan {LOAD_MORE_STEP} lagi (sisa {computeVisibleRows(history, visibleHistoryLimit).remaining})
                  </button>
                )}
                {history.length === 0 && salesHistory !== null && salesHistory.length === 0 && (
                  <p className="text-xs text-[#6E6853] italic">Belum ada transaksi.</p>
                )}
                {/* Jual Cepat (brief 1 Des 2026) -- penjualan ber-
                    customer_id, seksi TERPISAH dari riwayat sewa di atas
                    (muncul HANYA kalau ada, rental tanpa Jual Cepat sama
                    sekali tidak melihat perubahan apa pun). */}
                {salesHistory !== null && salesHistory.length > 0 && (
                  <>
                    <p className="text-[11px] font-bold text-[#6E6853] uppercase pt-1">Penjualan (Jual Cepat)</p>
                    {salesHistory.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#26302B]">
                            {s.sale_number}
                            {s.status === 'dibatalkan' && <span className="ml-1.5 text-[#A8412E]">(Dibatalkan)</span>}
                          </p>
                          <p className="text-[#6E6853]">
                            {formatDateIndo(toDateStrInTz(s.created_at, businessTimezone), false)} {isOwner && `· ${formatIDR(s.total_price)}`}
                          </p>
                        </div>
                        <button onClick={() => openSaleNota(s)} className="p-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] shrink-0" title="Lihat Nota">
                          <Receipt className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </ModalPanel>
      <InvoiceModal isOpen={invoiceData !== null} onClose={() => setInvoiceData(null)} data={invoiceData} />
      <SaleInvoiceModal isOpen={saleInvoiceData !== null} onClose={() => setSaleInvoiceData(null)} data={saleInvoiceData} />
    </ModalBackdrop>
  );
}

export function CustomersScreen({
  session: _session,
  businessId,
  role,
  businessName,
  businessAddress,
  businessLogoUrl,
  businessPhone,
  businessTimezone,
  receiptFooterNote,
  voucherEveryN,
}: {
  session: Session;
  businessId: string;
  role: MemberRole | null;
  businessName: string;
  businessAddress?: string | null;
  businessLogoUrl?: string | null;
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027).
  businessPhone?: string | null;
  businessTimezone?: string | null;
  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104).
  receiptFooterNote?: string | null;
  // Voucher Pelanggan Setia (migration 090) -- null kalau fitur mati
  // atau every_n belum diatur, dipakai CustomerDetailModal menampilkan
  // progres "N/M sewa menuju voucher".
  voucherEveryN?: number | null;
}) {
  const { customers, aggregates, loading, loadingMore, hasMore, loadMore, searchQuery, setSearchQuery, typeFilter, setTypeFilter, updateCustomer } =
    useCustomers(businessId);
  const { customerTypes } = useCustomerTypes(businessId);
  const [detailTarget, setDetailTarget] = useState<Customer | null>(null);
  const isOwner = role === 'owner';

  return (
    <div className="space-y-4">
      <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
          <Contact className="w-5 h-5 text-[#2B4739]" /> Pelanggan
        </h2>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6853]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama atau WhatsApp..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm"
            />
          </div>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm">
            <option value="all">Semua label</option>
            <option value="watchlisted">Waspada</option>
            {customerTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-[#6E6853] min-h-[480px]">Memuat...</p>
      ) : (
        <div className="space-y-2">
          {customers.map((c) => {
            const type = customerTypes.find((t) => t.id === c.customer_type_id);
            const agg = aggregates[c.id];
            return (
              <button
                key={c.id}
                onClick={() => setDetailTarget(c)}
                className="w-full text-left bg-[#FBFAF4] p-3 rounded-xl border border-[#DBD5C1] shadow-xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#26302B] flex items-center gap-1.5 flex-wrap">
                    {c.name}
                    {type && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#E8EFEA] text-[#2B4739]">
                        {type.name} -{type.discount_percent}%
                      </span>
                    )}
                    {c.is_watchlisted && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FAF0EE] text-[#A8412E] flex items-center gap-0.5">
                        <AlertTriangle className="w-2.5 h-2.5" /> Waspada
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-[#6E6853]">{c.phone ?? '-'}</p>
                </div>
                <div className="text-right shrink-0 text-xs text-[#6E6853]">
                  <p>{agg ? `${agg.jumlahSewaTahunIni} sewa tahun ini` : '...'}</p>
                  {isOwner && agg && <p className="font-semibold text-[#26302B]">{formatIDR(agg.totalBelanja)}</p>}
                  {agg?.terakhirSewa && <p>Terakhir: {formatDateIndo(agg.terakhirSewa, false)}</p>}
                </div>
              </button>
            );
          })}
          {customers.length === 0 && <p className="text-sm text-[#6E6853] italic">Belum ada pelanggan.</p>}
          {hasMore && (
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="w-full py-2 rounded-xl bg-white border border-[#DBD5C1] text-sm font-semibold text-[#2B4739]"
            >
              {loadingMore ? 'Memuat...' : 'Muat lebih banyak'}
            </button>
          )}
        </div>
      )}

      {detailTarget && (
        <CustomerDetailModal
          customer={detailTarget}
          customerTypes={customerTypes}
          isOwner={isOwner}
          businessName={businessName}
          businessAddress={businessAddress}
          businessLogoUrl={businessLogoUrl}
          businessPhone={businessPhone}
          businessTimezone={businessTimezone}
          receiptFooterNote={receiptFooterNote}
          voucherEveryN={voucherEveryN ?? null}
          onClose={() => setDetailTarget(null)}
          onSaved={updateCustomer}
        />
      )}
    </div>
  );
}
