import { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { X, Minus, Plus, Search, ShoppingBag } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { ImagePreviewModal } from './ImagePreviewModal';
import { CatalogThumbnail } from './CatalogThumbnail';
import { useSaleItems } from '../hooks/useSaleItems';
import type { SaleItem } from '../hooks/useSaleItems';
import { useCustomerSearch } from '../hooks/useCustomerSearch';
import type { CustomerMatch } from '../hooks/useCustomerSearch';
import { formatIDR } from '../utils/formatters';
import type { SaleReceiptData } from '../utils/formatters';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import { filterKeepingSelected } from '../utils/search';
import { apiFetch } from '../lib/api';
import { MoneyInput } from './MoneyInput';
import { DateHint } from './DateHint';

type CartLine = { saleItem: SaleItem; quantity: number };

const PAYMENT_METHODS: { value: 'tunai' | 'transfer' | 'qris'; label: string }[] = [
  { value: 'tunai', label: 'Tunai' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'qris', label: 'QRIS' },
];

// Potongan Harga Manual -- pola sama MANUAL_DISCOUNT_REASON_PRESETS di
// NewBookingModal.tsx (migration 092), dipakai ulang persis supaya
// kosakata alasan konsisten antara Catat Transaksi dan Jual Barang.
const MANUAL_DISCOUNT_REASON_PRESETS = ['Langganan', 'Negosiasi', 'Promo'];

// Jual Cepat (brief 1 Des 2026) -- penjualan barang/jasa TANPA sewa
// alat. Pola kotak cari + stepper REUSE filterKeepingSelected (sama
// seperti Paket & Barang Jual di NewBookingModal.tsx), pelanggan
// opsional REUSE useCustomerSearch (sama seperti pencarian pelanggan
// Catat Transaksi) -- kosong/tidak dipilih = "Pembeli umum".
export function QuickSaleModal({
  businessId,
  businessName,
  businessAddress,
  businessLogoUrl,
  businessPhone,
  businessTimezone,
  receiptFooterNote,
  session,
  onClose,
  onSaved,
}: {
  businessId: string;
  businessName: string;
  businessAddress?: string | null;
  businessLogoUrl?: string | null;
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027).
  businessPhone?: string | null;
  businessTimezone?: string | null;
  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104).
  receiptFooterNote?: string | null;
  session: Session;
  onClose: () => void;
  onSaved: (receipt: SaleReceiptData) => void;
}) {
  const { saleItems, loading } = useSaleItems(businessId);
  const { results: customerResults, search: searchCustomers, clear: clearCustomerResults } = useCustomerSearch(businessId);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [itemSearch, setItemSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'semua' | 'barang' | 'jasa'>('semua');
  // Foto barang/jasa di daftar pilih Jual Barang (brief 2 Jan 2027,
  // klarifikasi Andi: tampil di SEMUA tab Semua/Barang/Jasa, termasuk saat
  // "Barang pelanggan dititipkan" aktif -- reuse CatalogThumbnail yang
  // sama dengan Catat Transaksi/commit e811fb9, TIDAK mengubah jumlah/pilihan).
  const [previewImage, setPreviewImage] = useState<{ url: string; alt: string } | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'tunai' | 'transfer' | 'qris'>('tunai');
  const [customerQuery, setCustomerQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerMatch | null>(null);
  // Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) --
  // dibangun DI ATAS Jual Cepat, muncul HANYA kalau keranjang punya
  // minimal satu jasa. pay_now=false (Bayar saat ambil) -- cara bayar
  // BELUM ditentukan, dipilih nanti saat Sudah Diambil.
  const [isServiceOrder, setIsServiceOrder] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [itemNote, setItemNote] = useState('');
  const [payNow, setPayNow] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Potongan Harga Manual (brief Varisha 2, migration 096) -- HANYA
  // untuk Jual Cepat biasa, RPC menolak keras kalau dipakai bersama
  // service_order (lihat migration 096) -- disembunyikan+direset di
  // bawah begitu "Barang pelanggan dititipkan" dicentang, supaya staf
  // tidak pernah memukul jalur tolak RPC itu (follow-up review
  // koordinator).
  const [manualDiscountAmountInput, setManualDiscountAmountInput] = useState('0');
  const [manualDiscountReason, setManualDiscountReason] = useState('');

  const cartLines: CartLine[] = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, quantity]) => {
          const saleItem = saleItems.find((s) => s.id === id);
          return saleItem && quantity > 0 ? { saleItem, quantity } : null;
        })
        .filter((l): l is CartLine => l !== null),
    [cart, saleItems],
  );

  const total = cartLines.reduce((sum, l) => sum + l.saleItem.price * l.quantity, 0);
  const hasService = cartLines.some((l) => l.saleItem.is_service);

  // Checkbox order jasa cuma masuk akal kalau keranjang punya jasa --
  // kalau staf menghapus jasa terakhir dari keranjang, lepas centangnya
  // supaya form tidak diam-diam mengirim service_order tanpa jasa.
  useEffect(() => {
    if (!hasService && isServiceOrder) setIsServiceOrder(false);
  }, [hasService, isServiceOrder]);

  // Bagian C (brief Gelombang 3) -- penyaring Semua/Barang/Jasa, tampil
  // HANYA kalau katalog punya barang DAN jasa sekaligus (kalau hanya
  // satu jenis, filter ini tidak berguna). Bekerja SETELAH kotak cari
  // teks -- filter jenis dulu, baru cari teks, baris terpilih tetap
  // tampil lewat filterKeepingSelected seperti sebelumnya.
  const hasBothKinds = saleItems.some((s) => !s.is_service) && saleItems.some((s) => s.is_service);
  const itemsForTypeFilter =
    typeFilter === 'semua' ? saleItems : saleItems.filter((s) => (typeFilter === 'jasa' ? s.is_service : !s.is_service));

  // Kotak cari cuma tampil kalau >5 pilihan ATAU kata kuncinya sendiri
  // sedang terisi -- pola sama NewBookingModal.tsx (brief 30 Nov 2026).
  const showItemSearch = saleItems.length > 5 || itemSearch.trim().length > 0;
  const visibleSaleItems = filterKeepingSelected(
    itemsForTypeFilter,
    itemSearch,
    (s) => [s.name],
    (s) => (cart[s.id] ?? 0) > 0,
  );

  function setQty(item: SaleItem, qty: number) {
    const clamped = Math.max(0, qty);
    if (!item.is_service && clamped > item.stock) return;
    setCart((prev) => ({ ...prev, [item.id]: clamped }));
  }

  const wantsServiceOrder = isServiceOrder && hasService;
  const payLater = wantsServiceOrder && !payNow;

  // Potongan dilarang bersama Order Jasa (RPC menolak keras, migration
  // 096) -- reset nominal/alasan begitu wantsServiceOrder jadi true,
  // supaya kontrolnya juga tidak sempat tersembunyi sambil masih berisi
  // nilai lama yang akan ikut terkirim.
  useEffect(() => {
    if (wantsServiceOrder) {
      setManualDiscountAmountInput('0');
      setManualDiscountReason('');
    }
  }, [wantsServiceOrder]);

  const manualDiscountRequested = wantsServiceOrder ? 0 : Math.min(Number(manualDiscountAmountInput) || 0, total);
  const manualDiscountReasonTrimmed = manualDiscountReason.trim();
  const manualDiscountReasonMissing = manualDiscountRequested > 0 && manualDiscountReasonTrimmed === '';
  const netTotal = total - manualDiscountRequested;

  async function handleSubmit() {
    setError(null);
    if (cartLines.length === 0) {
      setError('Pilih minimal satu barang/jasa.');
      return;
    }
    if (wantsServiceOrder && !dueDate) {
      setError('Janji selesai wajib diisi.');
      return;
    }
    if (manualDiscountReasonMissing) {
      setError('Alasan potongan wajib diisi kalau ada potongan.');
      return;
    }
    setSaving(true);
    try {
      const body = await apiFetch<{ ok: true; sale: { id: string; sale_number: string; created_at: string } }>(
        session,
        '/api/sales',
        {
          method: 'POST',
          body: JSON.stringify({
            businessId,
            items: cartLines.map((l) => ({ sale_item_id: l.saleItem.id, quantity: l.quantity })),
            payment_method: payLater ? null : paymentMethod,
            customer_id: selectedCustomer?.id ?? null,
            customer_name: selectedCustomer ? null : customerQuery.trim() || null,
            service_order: wantsServiceOrder
              ? { due_date: dueDate, due_time: dueTime || null, item_note: itemNote.trim() || null, pay_now: payNow }
              : null,
            manual_discount_amount: manualDiscountRequested > 0 ? manualDiscountRequested : null,
            manual_discount_reason: manualDiscountRequested > 0 ? manualDiscountReasonTrimmed : null,
          }),
        },
      );
      // Rincian struk dibangun dari cartLines LOKAL (sudah tahu nama/
      // harga/qty persis yang baru disimpan) -- bukan fetch ulang
      // sale_lines, supaya struk langsung muncul tanpa round-trip kedua.
      const receipt: SaleReceiptData = {
        saleNumber: body.sale.sale_number,
        customerName: selectedCustomer?.name ?? customerQuery.trim(),
        customerPhone: selectedCustomer?.phone ?? null,
        lines: cartLines.map((l) => ({
          name: l.saleItem.name,
          quantity: l.quantity,
          unitPrice: l.saleItem.price,
          subtotal: l.saleItem.price * l.quantity,
        })),
        paymentMethod: payLater ? null : paymentMethod,
        totalPrice: netTotal,
        manualDiscountAmount: manualDiscountRequested > 0 ? manualDiscountRequested : undefined,
        status: 'selesai',
        businessName,
        businessAddress,
        businessLogoUrl,
        businessPhone,
        receiptFooterNote,
        createdAt: body.sale.created_at,
        timezone: businessTimezone ?? null,
        serviceOrder: wantsServiceOrder
          ? { dueDate, dueTime: dueTime || null, itemNote: itemNote.trim() || null, workStatus: 'dikerjakan', isPaid: payNow }
          : null,
      };
      onSaved(receipt);
    } catch (err) {
      console.error('QuickSaleModal submit', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-lg rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <ShoppingBag className="w-5 h-5" /> Jual Barang
          </h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm">
          {error && <p className="text-[#A8412E] font-semibold bg-[#A8412E]/10 p-2.5 rounded-lg">{error}</p>}

          {loading ? (
            <p className="text-center text-[#6E6853] py-6">Memuat barang...</p>
          ) : saleItems.length === 0 ? (
            <p className="text-center text-[#6E6853] py-6 italic">
              Belum ada barang jual aktif — tambah dulu lewat Katalog &amp; Stok Alat → Barang Jual.
            </p>
          ) : (
            <>
              {hasBothKinds && (
                <div className="flex gap-1.5">
                  {([
                    ['semua', 'Semua'],
                    ['barang', 'Barang'],
                    ['jasa', 'Jasa'],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTypeFilter(value)}
                      className={`flex-1 px-3 py-1.5 rounded-lg border text-xs font-bold transition ${
                        typeFilter === value ? 'bg-[#2B4739] text-white border-[#2B4739]' : 'bg-white text-[#26302B] border-[#DBD5C1]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {showItemSearch && (
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6853]" />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Cari barang/jasa..."
                    className="w-full pl-9 pr-8 py-2 text-base rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                  />
                </div>
              )}

              <div className="space-y-2">
                {visibleSaleItems.map((item) => {
                  const qty = cart[item.id] ?? 0;
                  // Barang stok 0 tetap tampil (brief eksplisit) tapi
                  // tidak bisa ditambah -- jasa selalu bisa ditambah.
                  const canAdd = item.is_service || item.stock > 0;
                  return (
                    <div key={item.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#DBD5C1] bg-white">
                      <div className="min-w-0 flex items-center gap-2">
                        <CatalogThumbnail
                          imageUrl={item.image_url}
                          alt={item.name}
                          onOpenPreview={(url, alt) => setPreviewImage({ url, alt })}
                        />
                        <span className="min-w-0">
                          <p className="font-bold text-[#26302B] truncate">
                            {item.name}
                            {item.is_service && (
                              <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#2B4739]/10 text-[#2B4739]">Jasa</span>
                            )}
                          </p>
                          <p className="text-[11px] text-[#6E6853]">
                            {formatIDR(item.price)}
                            {!item.is_service && ` · Stok: ${item.stock}`}
                          </p>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQty(item, qty - 1)}
                          disabled={qty <= 0}
                          className="w-7 h-7 rounded-full border border-[#DBD5C1] flex items-center justify-center text-[#26302B] disabled:opacity-40"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-5 text-center font-bold text-[#26302B]">{qty}</span>
                        <button
                          type="button"
                          onClick={() => setQty(item, qty + 1)}
                          disabled={!canAdd || (!item.is_service && qty >= item.stock)}
                          className="w-7 h-7 rounded-full border border-[#DBD5C1] flex items-center justify-center text-[#26302B] disabled:opacity-40"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Rincian -- pola buildTransactionSummaryLines (satu
                  baris per barang/jasa), total persis sum cartLines. */}
              {cartLines.length > 0 && (
                <div className="p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] space-y-1">
                  {cartLines.map((l) => (
                    <div key={l.saleItem.id} className="flex items-center justify-between text-[11px] text-[#26302B]">
                      <span>
                        {l.saleItem.name} ({l.quantity}x)
                      </span>
                      <span>{formatIDR(l.saleItem.price * l.quantity)}</span>
                    </div>
                  ))}
                </div>
              )}

              {!wantsServiceOrder && (
                <div className="space-y-2 bg-[#F1EEE2] p-3 rounded-xl border border-[#DBD5C1]">
                  <p className="font-semibold text-[#26302B] text-xs">Potongan Harga Manual (opsional)</p>
                  <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                    <div className="w-full sm:w-32 min-w-0">
                      <label className="text-[11px] text-[#6E6853] block mb-0.5 sm:hidden">Nominal</label>
                      <MoneyInput
                        value={manualDiscountAmountInput}
                        onChange={setManualDiscountAmountInput}
                        className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <label className="text-[11px] text-[#6E6853] block mb-0.5 sm:hidden">Alasan</label>
                      <input
                        type="text"
                        value={manualDiscountReason}
                        onChange={(e) => setManualDiscountReason(e.target.value)}
                        placeholder="Alasan (wajib kalau diisi)"
                        className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                      />
                    </div>
                  </div>
                  {manualDiscountRequested > 0 && (
                    <div className="flex gap-2 flex-wrap items-center">
                      {MANUAL_DISCOUNT_REASON_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setManualDiscountReason(preset)}
                          className="px-2 py-1 rounded-full text-[11px] font-bold bg-white border border-[#DBD5C1] text-[#26302B]"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  )}
                  {manualDiscountReasonMissing && (
                    <p className="text-[11px] text-[#A8412E] font-semibold">Alasan wajib diisi kalau ada potongan.</p>
                  )}
                </div>
              )}

              <div>
                <label className="block font-bold text-[#26302B] mb-1">Pelanggan (opsional)</label>
                {selectedCustomer ? (
                  <div className="flex items-center justify-between p-2 rounded-lg bg-white border border-[#DBD5C1]">
                    <span className="text-[#26302B] font-semibold">{selectedCustomer.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCustomer(null);
                        setCustomerQuery('');
                      }}
                      className="text-[11px] text-[#A8412E] font-bold"
                    >
                      Ganti
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <input
                      type="text"
                      value={customerQuery}
                      onChange={(e) => {
                        setCustomerQuery(e.target.value);
                        searchCustomers(e.target.value);
                      }}
                      placeholder="Nama pembeli (kosong = Pembeli umum)"
                      className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                    />
                    {customerResults.length > 0 && (
                      <div className="absolute z-10 mt-1 w-full bg-white border border-[#DBD5C1] rounded-lg shadow-lg max-h-40 overflow-y-auto">
                        {customerResults.map((c) => (
                          <button
                            type="button"
                            key={c.id}
                            onClick={() => {
                              setSelectedCustomer(c);
                              clearCustomerResults();
                            }}
                            className="w-full text-left px-3 py-2 hover:bg-[#F1EEE2] text-[#26302B]"
                          >
                            {c.name} {c.phone ? `· ${c.phone}` : ''}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {hasService && (
                <div className="p-3 rounded-xl border border-[#DBD5C1] bg-white space-y-3">
                  <label className="flex items-center gap-2 font-bold text-[#26302B]">
                    <input type="checkbox" checked={isServiceOrder} onChange={(e) => setIsServiceOrder(e.target.checked)} className="w-4 h-4" />
                    Barang pelanggan dititipkan (order jasa)
                  </label>
                  {isServiceOrder && (
                    <>
                      <div className="flex gap-2">
                        <div className="flex-1">
                          <label className="block text-[11px] text-[#6E6853] mb-1">Janji selesai</label>
                          <input
                            type="date"
                            value={dueDate}
                            onChange={(e) => setDueDate(e.target.value)}
                            className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                          />
                          <DateHint value={dueDate} />
                        </div>
                        <div className="w-28">
                          <label className="block text-[11px] text-[#6E6853] mb-1">Jam (opsional)</label>
                          <input
                            type="time"
                            value={dueTime}
                            onChange={(e) => setDueTime(e.target.value)}
                            className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6E6853] mb-1">Catatan barang/keluhan (opsional)</label>
                        <input
                          type="text"
                          value={itemNote}
                          onChange={(e) => setItemNote(e.target.value)}
                          placeholder="mis. Tenda Eiger biru, zipper pintu macet"
                          className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6E6853] mb-1">Bayar</label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setPayNow(true)}
                            className={`flex-1 px-3 py-2 rounded-lg border text-xs font-bold transition ${
                              payNow ? 'bg-[#2B4739] text-white border-[#2B4739]' : 'bg-white text-[#26302B] border-[#DBD5C1]'
                            }`}
                          >
                            Lunas sekarang
                          </button>
                          <button
                            type="button"
                            onClick={() => setPayNow(false)}
                            className={`flex-1 px-3 py-2 rounded-lg border text-xs font-bold transition ${
                              !payNow ? 'bg-[#2B4739] text-white border-[#2B4739]' : 'bg-white text-[#26302B] border-[#DBD5C1]'
                            }`}
                          >
                            Bayar saat ambil
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {!payLater && (
                <div>
                  <label className="block font-bold text-[#26302B] mb-1">Cara Bayar</label>
                  <div className="flex gap-2">
                    {PAYMENT_METHODS.map((m) => (
                      <button
                        type="button"
                        key={m.value}
                        onClick={() => setPaymentMethod(m.value)}
                        className={`flex-1 px-3 py-2 rounded-lg border text-xs font-bold transition ${
                          paymentMethod === m.value
                            ? 'bg-[#2B4739] text-white border-[#2B4739]'
                            : 'bg-white text-[#26302B] border-[#DBD5C1]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-[#2B4739]/5 border border-[#2B4739]/20 space-y-1">
                {manualDiscountRequested > 0 && (
                  <>
                    <div className="flex items-center justify-between text-xs text-[#26302B]">
                      <span>Subtotal</span>
                      <span>{formatIDR(total)}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#A65C2A]">
                      <span>Potongan</span>
                      <span>-{formatIDR(manualDiscountRequested)}</span>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#26302B]">Total</span>
                  <span className="font-bold text-lg text-[#2B4739]">{formatIDR(netTotal)}</span>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="p-4 border-t border-[#DBD5C1] shrink-0">
          <button
            onClick={handleSubmit}
            disabled={saving || cartLines.length === 0 || manualDiscountReasonMissing}
            className="w-full px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-md transition disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : 'Simpan Penjualan'}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
    {previewImage && (
      <ImagePreviewModal url={previewImage.url} alt={previewImage.alt} onClose={() => setPreviewImage(null)} />
    )}
    </>
  );
}
