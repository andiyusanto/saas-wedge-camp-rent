import { useState, useEffect } from 'react';
import type { Session } from '@supabase/supabase-js';
import { History, Receipt, Wallet, AlertCircle, CalendarClock, Download, Search, Package, ChevronDown, ChevronUp, X, MoreVertical } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { useHistory, fetchDepositsForBookings, searchTransactionByNumber } from '../hooks/useHistory';
import { detectTransactionNumberQuery } from '../utils/transactionNumberSearch';
import { StatCard } from './StatCard';
import { formatDateIndo, formatIDR, bookingStatusLabel, computeRemainingBalance, buildCancellationMessage, getWhatsAppShareUrl, toDateStrInTz, formatItemDetails } from '../utils/formatters';
import { MoneyInput } from './MoneyInput';
import type { ReceiptData } from '../utils/formatters';
import { computeHistorySummary, computeSalesSummary, downloadHistoryExcel } from '../utils/historyExport';
import { LaporanScreen } from './LaporanScreen';
import { PaymentModal } from './PaymentModal';
import { InvoiceModal } from './InvoiceModal';
import { BookingDetailModal } from './BookingDetailModal';
import { SaleInvoiceModal } from './SaleInvoiceModal';
import type { SaleReceiptData } from '../utils/formatters';
import { apiFetch } from '../lib/api';
import { NoteEditModal } from './NoteEditModal';
import { supabase } from '../lib/supabaseClient';
import type { HistoryBooking, HistorySale } from '../hooks/useHistory';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import { computeVisibleRows, shouldResetVisibleLimit, LOAD_MORE_STEP } from '../utils/loadMore';

function firstDayOfMonthStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function todayStrLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const STATUS_BADGE: Record<string, string> = {
  dipesan: 'bg-[#F9EFE7] text-[#A65C2A] border-[#A65C2A]/30',
  aktif: 'bg-[#E8EFEA] text-[#2B4739] border-[#2B4739]/30',
  telat: 'bg-[#A8412E] text-white border-[#A8412E]',
  selesai: 'bg-[#F1EEE2] text-[#6E6853] border-[#DBD5C1]',
  dibatalkan: 'bg-white text-[#6E6853] border-[#DBD5C1] line-through',
};

// Pelunasan + Nota Cetak Ulang + Batalkan/Void (brief 17 Nov 2026) --
// data tambahan (deposits/pembayaran/batas jam kembali) yang TIDAK ikut
// query paginasi utama useHistory (supaya tidak membengkakkan fetch yang
// bisa jadi ribuan baris) -- diambil on-demand cuma saat tombol Nota
// ditekan, langsung lewat supabase (RLS member-select, bukan Express).
async function fetchReceiptExtras(bookingId: string): Promise<{
  deposits: { type: string; note: string | null; status: string; amount: number | null }[];
  payments: { amount: number; method: string | null; kind: string; note: string | null; paid_at: string }[];
  returnDeadlineTime: string | null;
  returnDeadlineNextDay: boolean | null;
  pickedUpAt: string | null;
  durationLabelStyle: 'hari' | 'hari_malam' | null;
  timezone: string | null;
} | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('bookings')
    .select(
      'return_deadline_time, return_deadline_next_day, picked_up_at, duration_label_style, deposits(type, note, status, amount), booking_payments(amount, method, kind, note, paid_at), businesses(timezone)',
    )
    .eq('id', bookingId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    deposits: (data.deposits ?? []) as { type: string; note: string | null; status: string; amount: number | null }[],
    payments: (data.booking_payments ?? []) as { amount: number; method: string | null; kind: string; note: string | null; paid_at: string }[],
    returnDeadlineTime: data.return_deadline_time ?? null,
    returnDeadlineNextDay: data.return_deadline_next_day ?? null,
    pickedUpAt: data.picked_up_at ?? null,
    durationLabelStyle: (data.duration_label_style as 'hari' | 'hari_malam' | null) ?? null,
    timezone: (Array.isArray(data.businesses) ? data.businesses[0] : data.businesses)?.timezone ?? null,
  };
}

export function HistoryScreen({
  businessId,
  session,
  businessName,
  businessAddress,
  businessLogoUrl,
  businessPhone,
  businessTimezone,
  receiptMapsUrl,
  receiptFooterNote,
}: {
  businessId: string;
  session: Session;
  businessName: string;
  businessAddress?: string | null;
  businessLogoUrl?: string | null;
  // Logo + alamat + WA di struk thermal (brief 2 Jan 2027).
  businessPhone?: string | null;
  businessTimezone?: string | null;
  receiptMapsUrl?: string | null;
  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104).
  receiptFooterNote?: string | null;
}) {
  // Sub-tab "Laporan" (brief 16 Nov 2026) -- pemasukan per bulan + per
  // alat, cuma memakai data yang sudah tersimpan. Owner-only otomatis
  // (seluruh HistoryScreen sudah digerbang role==='owner' di App.tsx),
  // tidak perlu gerbang tambahan di sini.
  const [screenTab, setScreenTab] = useState<'transaksi' | 'laporan'>('transaksi');
  const [from, setFrom] = useState(firstDayOfMonthStr);
  const [to, setTo] = useState(todayStrLocal);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('semua');
  // Batalkan/Void (brief 17 Nov 2026) -- Riwayat SEKARANG default
  // menyembunyikan transaksi dibatalkan (sebelumnya "Semua" menampilkan
  // semuanya termasuk dibatalkan) -- checkbox ini membatalkan
  // penyembunyian itu, TERPISAH dari dropdown Status yang tetap bisa
  // memilih "Dibatalkan" secara eksplisit kapan saja.
  const [showCancelled, setShowCancelled] = useState(false);
  const [paymentTarget, setPaymentTarget] = useState<HistoryBooking | null>(null);
  // Catatan Transaksi (migration 095)
  const [noteTarget, setNoteTarget] = useState<HistoryBooking | null>(null);
  const [voidTarget, setVoidTarget] = useState<HistoryBooking | null>(null);
  // "Batalkan" dipindah ke menu "⋯" per baris (koordinator 17 Nov 2026) --
  // tombol merah di tiap baris rawan tertekan, termasuk pada transaksi
  // Selesai. Cuma satu baris bisa buka menunya sekaligus.
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [invoiceData, setInvoiceData] = useState<ReceiptData | null>(null);
  const [notaLoadingId, setNotaLoadingId] = useState<string | null>(null);
  // Detail transaksi baca saja (brief 18 Des 2026, permintaan vendor
  // Varisha) -- data tambahan diambil HANYA saat modal dibuka
  // (BookingDetailModal.tsx sendiri yang fetch, bukan di sini).
  const [detailTarget, setDetailTarget] = useState<HistoryBooking | null>(null);
  // Jual Cepat (brief 1 Des 2026) -- filter jenis transaksi, TERPISAH
  // dari dropdown Status (yang cuma berlaku untuk status booking sewa).
  // Default "semua" -- rental tanpa penjualan sama sekali tidak melihat
  // perubahan apa pun (seksi Penjualan di bawah cuma muncul kalau ada
  // barisnya, lihat render).
  const [typeFilter, setTypeFilter] = useState<'semua' | 'sewa' | 'penjualan'>('semua');
  const [saleInvoiceData, setSaleInvoiceData] = useState<SaleReceiptData | null>(null);
  const [voidSaleTarget, setVoidSaleTarget] = useState<HistorySale | null>(null);
  // Berdasarkan Mulai Sewa/Tanggal dicatat (brief Varisha 2) -- default
  // 'start_date', regresi aman. Dropdown opsional di bawah: hanya 2
  // pilihan yang relevan untuk Riwayat ('overlap' khusus Laporan).
  const [dateMode, setDateMode] = useState<'start_date' | 'created_at'>('start_date');
  // Tombol "Tampilkan 50 lagi" (keputusan
  // research/keputusan/2027-01-02-muat-lebih-banyak-riwayat.md) -- cuma
  // memotong BARIS YANG TERLIHAT di tabel Transaksi. Total, kartu
  // ringkasan, ekspor Excel, dan hasil cari nomor tetap menghitung
  // `filtered`/`bookings` utuh, tidak disentuh sama sekali di sini.
  const [visibleLimit, setVisibleLimit] = useState(LOAD_MORE_STEP);
  const visibleLimitResetToken = `${from}|${to}|${dateMode}|${statusFilter}|${typeFilter}|${searchQuery}|${showCancelled}`;
  const [prevVisibleLimitResetToken, setPrevVisibleLimitResetToken] = useState(visibleLimitResetToken);
  if (shouldResetVisibleLimit(prevVisibleLimitResetToken, visibleLimitResetToken)) {
    setPrevVisibleLimitResetToken(visibleLimitResetToken);
    setVisibleLimit(LOAD_MORE_STEP);
  }

  const { bookings, sales, dueTodayCount, loading, error, refresh } = useHistory(businessId, from, to, businessTimezone, dateMode);

  // Cari nomor transaksi tanpa rentang tanggal (keputusan
  // 2026-12-21-riwayat-cari-nomor-tanpa-rentang-januari, peminta Varisha)
  // -- SWL-20261220-12 yang statusnya dibatalkan DAN tanggal mulainya di
  // luar rentang Dari/Sampai sebelumnya "hilang" sama sekali dari Riwayat,
  // bahkan saat dicari dan "Tampilkan dibatalkan" dicentang. Deteksi pola
  // nomor murni (detectTransactionNumberQuery) lalu query LANGSUNG ke
  // bookings/sales (searchTransactionByNumber, cuma filter business_id,
  // RLS tetap berlaku) -- tidak terikat from/to/statusFilter/showCancelled/
  // typeFilter sama sekali. Hasil ditampilkan di section TERPISAH di atas
  // tabel biasa (lihat JSX di bawah) -- tabel/KPI/ekspor yang sudah ada
  // TIDAK disentuh, tetap mengikuti filter seperti sebelumnya.
  const numberQuery = detectTransactionNumberQuery(searchQuery);
  const [numberSearchResult, setNumberSearchResult] = useState<{ booking: HistoryBooking | null; sale: HistorySale | null } | null>(null);
  const [numberSearchLoading, setNumberSearchLoading] = useState(false);
  const [numberSearchError, setNumberSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (!numberQuery) {
      setNumberSearchResult(null);
      setNumberSearchLoading(false);
      setNumberSearchError(null);
      return;
    }
    let cancelled = false;
    setNumberSearchLoading(true);
    setNumberSearchError(null);
    const timer = setTimeout(async () => {
      const { booking, sale, error: searchError } = await searchTransactionByNumber(businessId, numberQuery);
      if (cancelled) return;
      setNumberSearchLoading(false);
      if (searchError) {
        setNumberSearchError(searchError);
        setNumberSearchResult(null);
      } else {
        setNumberSearchResult({ booking, sale });
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, numberQuery?.kind, numberQuery?.normalized]);

  const filteredSales = sales.filter((s) => {
    const matchesCancelledVisibility = showCancelled || s.status !== 'dibatalkan';
    const q = searchQuery.toLowerCase();
    const matchesSearch = (s.customer_name ?? '').toLowerCase().includes(q) || s.sale_number.toLowerCase().includes(q);
    return matchesCancelledVisibility && matchesSearch;
  });

  function openSaleNota(s: HistorySale) {
    setSaleInvoiceData({
      saleNumber: s.sale_number,
      customerName: s.customer_name ?? '',
      customerPhone: null,
      lines: s.lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.price_at_sale, subtotal: l.subtotal })),
      paymentMethod: s.payment_method,
      totalPrice: s.total_price,
      manualDiscountAmount: s.manual_discount_amount > 0 ? s.manual_discount_amount : undefined,
      status: s.status,
      businessName,
      businessAddress,
      businessLogoUrl,
      businessPhone,
      receiptFooterNote,
      createdAt: s.created_at,
      timezone: businessTimezone ?? null,
      isReprint: true,
      reprintedAt: todayStrLocal(),
      // Order Jasa (migration 085) -- tanpa ini, Nota cetak ulang dari
      // Riwayat selalu jatuh ke fallback "-" untuk cara bayar null
      // (ditemukan lewat Playwright: judul "Tanda Terima Jasa" dan
      // "Bayar saat ambil" tidak pernah muncul di Nota ulang sebelum ini).
      serviceOrder: s.serviceOrder
        ? {
            dueDate: s.serviceOrder.due_date,
            dueTime: s.serviceOrder.due_time,
            itemNote: s.serviceOrder.item_note,
            workStatus: s.serviceOrder.work_status,
            isPaid: s.payments.reduce((sum, p) => sum + p.amount, 0) >= s.total_price,
          }
        : null,
    });
  }

  const filtered =
    typeFilter === 'penjualan'
      ? []
      : bookings.filter((b) => {
          const matchesStatus = statusFilter === 'semua' || b.status === statusFilter;
          const matchesCancelledVisibility = showCancelled || statusFilter === 'dibatalkan' || b.status !== 'dibatalkan';
          const q = searchQuery.toLowerCase();
          const matchesSearch =
            (b.customer?.name ?? '').toLowerCase().includes(q) || (b.booking_number ?? '').toLowerCase().includes(q);
          return matchesStatus && matchesCancelledVisibility && matchesSearch;
        });
  const visibleFilteredSales = typeFilter === 'sewa' ? [] : filteredSales;

  async function openNota(b: HistoryBooking) {
    setNotaLoadingId(b.id);
    const extras = await fetchReceiptExtras(b.id);
    setNotaLoadingId(null);
    const activeDeposit = extras?.deposits.find((d) => d.status === 'ditahan') ?? extras?.deposits[0];
    setInvoiceData({
      bookingNumber: b.booking_number ?? '-',
      customerName: b.customer?.name ?? '-',
      customerPhone: b.customer?.phone ?? '',
      startDate: b.start_date,
      endDate: b.end_date,
      items: b.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        price_per_day: i.price_at_booking,
        subtotal: i.subtotal,
        variant: i.variant,
        size: i.size,
        color: i.color,
        bundle_instance_id: i.bundle_instance_id,
        bundle_name: i.bundle_name,
      })),
      saleItems: b.saleItems.map((s) => ({ name: s.name, quantity: s.quantity, unitPrice: s.price_at_booking, subtotal: s.subtotal })),
      totalPrice: b.total_price,
      dpPaid: b.dp_paid,
      depositType: activeDeposit?.type ?? null,
      depositNote: activeDeposit?.note ?? null,
      depositStatus: (activeDeposit?.status as 'ditahan' | 'dikembalikan' | null) ?? null,
      depositAmount: activeDeposit?.amount ?? null,
      status: b.status,
      fines: b.penalties.map((p) => ({ type: p.type, amount: p.amount })),
      businessName,
      businessAddress,
      businessLogoUrl,
      businessPhone,
      receiptFooterNote,
      rentalDayMode: b.rental_day_mode,
      returnDeadlineTime: extras?.returnDeadlineTime ?? null,
      returnDeadlineNextDay: extras?.returnDeadlineNextDay ?? null,
      payments: (extras?.payments ?? []).map((p) => ({ amount: p.amount, method: p.method, kind: p.kind, note: p.note, paidAt: p.paid_at })),
      isReprint: true,
      reprintedAt: todayStrLocal(),
      createdAt: b.created_at,
      pickedUpAt: extras?.pickedUpAt ?? null,
      durationLabelStyle: extras?.durationLabelStyle ?? null,
      timezone: extras?.timezone ?? null,
      discountTypeName: b.discount_type_name,
      discountPercent: b.discount_percent,
      discountAmount: b.discount_amount,
      voucherDiscountAmount: b.voucher_discount_amount,
      manualDiscountAmount: b.manual_discount_amount,
      note: b.note,
      paymentPlan: b.payment_plan,
      mapsUrl: receiptMapsUrl ?? null,
      extraCharges: b.extra_charges,
    });
  }

  // Transaksi dibatalkan sengaja dikecualikan dari KPI ini — batal artinya
  // transaksinya tidak pernah benar-benar terjadi, jadi tidak boleh ikut
  // dihitung sebagai volume/omset/piutang. Daftar di bawah tetap
  // menampilkan status dibatalkan (riwayat tetap lengkap), cuma angka
  // ringkasan di atas yang menyaringnya. computeHistorySummary() dipakai
  // juga oleh export Excel (utils/historyExport.ts) — fungsi yang sama,
  // supaya kalau filter status/pencarian lagi "semua"/kosong, angka di
  // sheet Ringkasan dijamin identik dengan StatCard di sini (bukan dua
  // salinan rumus yang bisa diam-diam beda).
  const nonCancelled = bookings.filter((b) => b.status !== 'dibatalkan');
  // Kartu ikut filter Jenis (laporan Varisha 17 Des 2026): Sewa = angka
  // sewa (seperti dulu), Penjualan = Jual Cepat/Order Jasa, Semua =
  // gabungan. Dataset tetap rentang tanggal saja, sama seperti dulu.
  const rentalSummary = computeHistorySummary(nonCancelled);
  const salesSummary = computeSalesSummary(sales.filter((s) => s.status !== 'dibatalkan'));
  const summaryParts =
    typeFilter === 'sewa' ? [rentalSummary] : typeFilter === 'penjualan' ? [salesSummary] : [rentalSummary, salesSummary];
  const totalTransaksi = summaryParts.reduce((sum, p) => sum + p.totalTransaksi, 0);
  const sudahDiterima = summaryParts.reduce((sum, p) => sum + p.sudahDiterima, 0);
  const piutang = summaryParts.reduce((sum, p) => sum + p.piutang, 0);

  // Rincian kartu ringkasan (brief kejelasan 20 Des 2026, re-review
  // keputusan 2026-12-17-riwayat-kartu-ikut-filter-jenis) -- kartu "Total
  // Transaksi 10" sebelumnya tidak menjelaskan isinya, sementara teks di
  // samping Unduh pakai hitungan BEDA (filtered/visibleFilteredSales,
  // yang ikut status/pencarian/showCancelled) -- dua teks itu bisa
  // kelihatan kontradiktif. Breakdown "N sewa · M penjualan" di bawah ini
  // SELALU dari rentalSummary/salesSummary (sumber yang sama dengan
  // totalTransaksi/sudahDiterima/piutang di atas, bukan hitungan baru) --
  // cuma tampil saat Jenis=Semua DAN ada penjualan sama sekali di
  // rentang/filter ini, supaya rental tanpa penjualan sama sekali tidak
  // pernah melihat "· 0 penjualan" (regresi, poin 5 brief).
  const showTypeBreakdown = typeFilter === 'semua' && salesSummary.totalTransaksi > 0;
  const totalTransaksiLabel = typeFilter === 'sewa' ? 'Total Sewa' : typeFilter === 'penjualan' ? 'Total Penjualan' : 'Total Transaksi';
  const totalTransaksiSub = showTypeBreakdown
    ? `${rentalSummary.totalTransaksi} sewa · ${salesSummary.totalTransaksi} penjualan`
    : `${from} s/d ${to}`;
  // Barang vs Jasa (brief 21 Des 2026, menyusul Laporan Varisha 2) --
  // "Jual Rp Y" lama dipecah jadi "Barang Rp Y · Jasa Rp Z" (keduanya
  // SELALU persis = Y lama, lihat computeSalesSummary) -- segmen bernilai
  // Rp0 disembunyikan (poin 3 brief: rental tanpa jasa sama sekali cukup
  // tampil "Barang", tanpa "· Jasa Rp0"). "Sewa Rp X" di depan TIDAK
  // disentuh (jumlah transaksi sewa tidak bisa dipecah barang/jasa --
  // satu nota bisa campur, lihat komentar computeSalesSummary).
  const formatBarangJasaSegments = (barang: number, jasa: number): string | null => {
    const parts: string[] = [];
    if (barang > 0) parts.push(`Barang ${formatIDR(barang)}`);
    if (jasa > 0) parts.push(`Jasa ${formatIDR(jasa)}`);
    return parts.length > 0 ? parts.join(' · ') : null;
  };
  const sudahDiterimaBarangJasa = formatBarangJasaSegments(salesSummary.sudahDiterimaBarang, salesSummary.sudahDiterimaJasa);
  const piutangBarangJasa = formatBarangJasaSegments(salesSummary.piutangBarang, salesSummary.piutangJasa);

  // Barang jual DI DALAM transaksi sewa (bug 21 Des 2026: "Sewa Rp X"
  // sebelumnya melebur barang jual booking_sale_items tanpa penjelasan,
  // tidak sepakat dengan Laporan Bagian A yang sudah memisahkannya sejak
  // b7e8c7e). "Sewa Rp X" Jenis=Semua SEKARANG memakai porsi sewa MURNI
  // (rentalSummary.*Sewa, sudah mengecualikan barang/jasa di dalamnya),
  // digabung dengan Barang/Jasa dari booking_sale_items + Jual Cepat/
  // Order Jasa sekaligus (keduanya sumber barang/jasa yang sama-sama
  // nyata, dijumlah jadi satu segmen -- tidak ada baris keempat).
  const combinedSudahDiterimaBarangJasa = formatBarangJasaSegments(
    rentalSummary.sudahDiterimaBarang + salesSummary.sudahDiterimaBarang,
    rentalSummary.sudahDiterimaJasa + salesSummary.sudahDiterimaJasa,
  );
  const combinedPiutangBarangJasa = formatBarangJasaSegments(
    rentalSummary.piutangBarang + salesSummary.piutangBarang,
    rentalSummary.piutangJasa + salesSummary.piutangJasa,
  );
  // Jenis=Sewa: angka utama TIDAK berubah (tetap termasuk barang jual di
  // dalamnya, supaya filter ini tidak berubah makna) -- cuma subteks kecil
  // "termasuk Barang Rp X" ditambahkan kalau dataset sewa ini memang
  // berisi barang jual (poin 2 brief). Tanpa barang jual sama sekali:
  // rentalOnlyBarangJasa null, subteks balik ke teks generik lama persis
  // (regresi, poin 4 brief).
  const rentalOnlySudahDiterimaBarangJasa = formatBarangJasaSegments(rentalSummary.sudahDiterimaBarang, rentalSummary.sudahDiterimaJasa);
  const rentalOnlyPiutangBarangJasa = formatBarangJasaSegments(rentalSummary.piutangBarang, rentalSummary.piutangJasa);
  // Jenis=Penjualan: catatan kecil kalau rental INI (di luar filter
  // tanggal/Jenis, seluruh nonCancelled) memang pernah mencatat barang
  // jual DI DALAM transaksi sewa -- supaya rental yang belum pernah pakai
  // fitur ini sama sekali tidak melihat catatan baru (regresi, poin 4).
  const hasBookingSaleItemsAnywhere = nonCancelled.some((b) => b.saleItems.length > 0);
  const penjualanCatatanBarangSaatSewa = ' · Barang/jasa saat sewa ada di Jenis Semua/Sewa';
  const sudahDiterimaSub = showTypeBreakdown
    ? `Sewa ${formatIDR(rentalSummary.sudahDiterimaSewa)}${combinedSudahDiterimaBarangJasa ? ` · ${combinedSudahDiterimaBarangJasa}` : ''}`
    : typeFilter === 'sewa'
      ? rentalOnlySudahDiterimaBarangJasa
        ? `termasuk ${rentalOnlySudahDiterimaBarangJasa}`
        : 'Total DP/pembayaran'
      : (sudahDiterimaBarangJasa ?? 'Total DP/pembayaran') + (hasBookingSaleItemsAnywhere ? penjualanCatatanBarangSaatSewa : '');
  const piutangSub = showTypeBreakdown
    ? `Sewa ${formatIDR(rentalSummary.piutangSewa)}${combinedPiutangBarangJasa ? ` · ${combinedPiutangBarangJasa}` : ''}`
    : typeFilter === 'sewa'
      ? rentalOnlyPiutangBarangJasa
        ? `termasuk ${rentalOnlyPiutangBarangJasa}`
        : 'Belum lunas'
      : (piutangBarangJasa ?? 'Belum lunas') + (hasBookingSaleItemsAnywhere ? penjualanCatatanBarangSaatSewa : '');
  // Teks "sesuai filter" di samping Unduh dihitung dari `filtered`/
  // `visibleFilteredSales` (ikut status/pencarian/showCancelled) --
  // SENGAJA beda dari KPI di atas (yang selalu "non-dibatalkan, rentang
  // tanggal saja"), karena teks ini soal APA YANG AKAN DIUNDUH, bukan
  // ringkasan tetap. Di filter DEFAULT (status=semua, showCancelled off,
  // tanpa pencarian) dua angka ini SELALU sama persis (dibuktikan dari
  // logika filter yang identik) -- makanya label "termasuk dibatalkan"
  // di bawah cuma tampil kalau filter yang bisa membuatnya beda sedang
  // aktif, supaya tidak pernah terlihat kontradiktif tanpa penjelasan.
  const exportCountMayDiffer = showCancelled || statusFilter !== 'semua' || searchQuery.trim() !== '';

  // Peralatan terlaris — dijumlah dari transaksi non-batal pada rentang
  // yang sama dengan KPI di atas, bukan flat sepanjang waktu. Dikelompokkan
  // per item_id dulu (bukan cuma nama, supaya tidak salah gabung kalau ada
  // dua alat kebetulan senama), lalu dikelompokkan lagi per kategori.
  const itemsMap = new Map<
    string,
    { name: string; category: string; variant: string | null; size: string | null; color: string | null; totalQuantity: number }
  >();
  for (const b of nonCancelled) {
    for (const item of b.items) {
      const key = item.item_id ?? item.name;
      const existing = itemsMap.get(key);
      if (existing) {
        existing.totalQuantity += item.quantity;
      } else {
        itemsMap.set(key, {
          name: item.name,
          category: item.category ?? 'Lainnya',
          variant: item.variant,
          size: item.size,
          color: item.color,
          totalQuantity: item.quantity,
        });
      }
    }
  }

  const categoryMap = new Map<
    string,
    { category: string; totalQuantity: number; items: { key: string; name: string; variant: string | null; size: string | null; color: string | null; totalQuantity: number }[] }
  >();
  for (const [key, item] of itemsMap) {
    const group = categoryMap.get(item.category);
    const entry = { key, name: item.name, variant: item.variant, size: item.size, color: item.color, totalQuantity: item.totalQuantity };
    if (group) {
      group.totalQuantity += item.totalQuantity;
      group.items.push(entry);
    } else {
      categoryMap.set(item.category, { category: item.category, totalQuantity: item.totalQuantity, items: [entry] });
    }
  }
  const categoryGroups = [...categoryMap.values()]
    .map((g) => ({ ...g, items: g.items.sort((a, b) => b.totalQuantity - a.totalQuantity) }))
    .sort((a, b) => b.totalQuantity - a.totalQuantity);

  // Nama variabel "expanded" (bukan "collapsed") supaya default state
  // (Set kosong) berarti "semua tertutup" — dibuka sekali per kategori
  // pas pertama kali halaman ini dibuka, bukan otomatis semua terbuka.
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  function toggleCategory(category: string) {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  // "Peralatan Terlaris Disewa" cuma 3 kategori teratas secara default
  // (brief 17 Nov 2026) -- state lokal saja, tidak ikut filter tanggal.
  const [showAllCategories, setShowAllCategories] = useState(false);
  const visibleCategoryGroups = showAllCategories ? categoryGroups : categoryGroups.slice(0, 3);

  const [exporting, setExporting] = useState(false);

  async function handleExport() {
    setExporting(true);
    try {
      // Jaminan uang (brief 22 Des 2026, peminta Varisha Outdoor) --
      // deposits diambil ON-DEMAND di sini (bukan ikut query paginasi
      // utama Riwayat), cuma untuk booking yang tampil di `filtered`
      // sheet Transaksi saat ini -- fetchDepositsForBookings() sendiri
      // sudah menangani chunking paralel (useHistory.ts).
      const { rows: depositsByBooking } = await fetchDepositsForBookings(filtered.map((b) => b.id));
      await downloadHistoryExcel(
        filtered,
        { from, to, statusFilter, searchQuery, salesFirst: typeFilter === 'penjualan' },
        visibleFilteredSales,
        businessTimezone,
        depositsByBooking,
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
              <History className="w-5 h-5 text-[#2B4739]" />
              <span>Riwayat Transaksi</span>
            </h2>
            <p className="text-xs text-[#6E6853]">Rekap semua transaksi, termasuk yang sudah selesai atau dibatalkan.</p>
          </div>
        </div>

        <div className="flex gap-2 pt-2 border-t border-[#E6E1D2]">
          {(['transaksi', 'laporan'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setScreenTab(tab)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                screenTab === tab ? 'bg-[#2B4739] text-[#FBFAF4] shadow-xs' : 'bg-[#F1EEE2] text-[#26302B] border border-[#DBD5C1] hover:bg-[#E6E1D2]'
              }`}
            >
              {tab === 'transaksi' ? 'Transaksi' : 'Laporan'}
            </button>
          ))}
        </div>

        {screenTab === 'transaksi' && (
        <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-[#E6E1D2]">
          <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
            Dari
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
            />
            {from && <span className="text-[10px] text-[#6E6853]">{formatDateIndo(from, true)}</span>}
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
            Sampai
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
            />
            {to && <span className="text-[10px] text-[#6E6853]">{formatDateIndo(to, true)}</span>}
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
            Jenis
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'semua' | 'sewa' | 'penjualan')}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
            >
              <option value="semua">Semua</option>
              <option value="sewa">Sewa</option>
              <option value="penjualan">Penjualan</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
            Berdasarkan
            <select
              value={dateMode}
              onChange={(e) => setDateMode(e.target.value as 'start_date' | 'created_at')}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
            >
              <option value="start_date">Mulai Sewa</option>
              <option value="created_at">Tanggal dicatat</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
            Status
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
            >
              <option value="semua">Semua</option>
              <option value="dipesan">Siap Diambil</option>
              <option value="aktif">Sedang Disewa</option>
              <option value="telat">Terlambat</option>
              <option value="selesai">Selesai</option>
              <option value="dibatalkan">Dibatalkan</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-xs text-[#6E6853] pt-5">
            <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
            Tampilkan dibatalkan
          </label>
          <div className="relative flex-1 min-w-[180px]">
            <label className="flex flex-col gap-1 text-xs text-[#6E6853]">
              Cari
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6E6853]" />
                <input
                  type="text"
                  placeholder="Nama / kode booking..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-xs"
                />
              </div>
            </label>
          </div>
          <div className="flex flex-col sm:items-end gap-1 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleExport}
              disabled={(filtered.length === 0 && visibleFilteredSales.length === 0) || exporting}
              className={`flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-xs border transition shrink-0 w-full sm:w-auto ${
                (filtered.length === 0 && visibleFilteredSales.length === 0) || exporting
                  ? 'bg-[#F1EEE2] text-[#6E6853] border-[#DBD5C1] cursor-not-allowed'
                  : 'bg-white text-[#2B4739] border-[#2B4739] hover:bg-[#E8EFEA]'
              }`}
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Menyiapkan...' : 'Unduh Excel'}</span>
            </button>
            {/* Jual Cepat (brief 1 Des 2026, perbaikan koordinator): counter
                SEBELUMNYA cuma menghitung `filtered` (booking), jadi
                Jenis=Penjualan/Semua bisa tampil "0 transaksi" walau
                tabel Penjualan di bawahnya benar berisi data -- counter
                sekarang ikut typeFilter supaya selalu mencerminkan apa
                yang ditampilkan (Sewa=booking saja, Penjualan=sales saja,
                Semua=keduanya dipisah supaya tidak menjumlah dua satuan
                yang beda arti). */}
            <span className="text-[10px] text-[#6E6853]">
              {typeFilter === 'sewa' && `${filtered.length} transaksi sesuai filter`}
              {typeFilter === 'penjualan' && `${visibleFilteredSales.length} transaksi sesuai filter`}
              {typeFilter === 'semua' && `${filtered.length} sewa · ${visibleFilteredSales.length} penjualan`}
              {exportCountMayDiffer && ' (sesuai filter status/pencarian, termasuk dibatalkan kalau dicentang)'}
            </span>
          </div>
        </div>
        )}
      </div>

      {screenTab === 'transaksi' && numberQuery && (
        <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#2B4739]/30 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-[#26302B]">Hasil cari nomor (di luar filter tanggal)</h3>
          {numberSearchLoading && <p className="text-xs text-[#6E6853]">Mencari...</p>}
          {!numberSearchLoading && numberSearchError && <p className="text-xs text-[#A8412E]">{numberSearchError}</p>}
          {!numberSearchLoading && !numberSearchError && numberSearchResult && !numberSearchResult.booking && !numberSearchResult.sale && (
            <p className="text-xs text-[#6E6853]">Nomor tidak ditemukan.</p>
          )}
          {!numberSearchLoading && !numberSearchError && numberSearchResult?.booking && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-[#DBD5C1] bg-white">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#26302B]">
                  {numberSearchResult.booking.booking_number} — {numberSearchResult.booking.customer?.name ?? '-'}
                </p>
                <p className="text-[10px] text-[#6E6853]">
                  {formatDateIndo(numberSearchResult.booking.start_date, false)} – {formatDateIndo(numberSearchResult.booking.end_date, false)} ·{' '}
                  {formatIDR(numberSearchResult.booking.total_price)}
                </p>
                <span className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-bold border ${STATUS_BADGE[numberSearchResult.booking.status] ?? ''}`}>
                  {bookingStatusLabel(numberSearchResult.booking.status)}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openNota(numberSearchResult.booking!)}
                  disabled={notaLoadingId === numberSearchResult.booking.id}
                  className="text-[11px] font-bold text-[#2B4739] underline disabled:opacity-50"
                >
                  {notaLoadingId === numberSearchResult.booking.id ? '...' : 'Nota'}
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTarget(numberSearchResult.booking!)}
                  className="text-[11px] font-bold text-[#2B4739] underline"
                >
                  Detail
                </button>
              </div>
            </div>
          )}
          {!numberSearchLoading && !numberSearchError && numberSearchResult?.sale && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-[#DBD5C1] bg-white">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#26302B]">
                  {numberSearchResult.sale.sale_number} — {numberSearchResult.sale.customer_name ?? 'Pembeli umum'}
                </p>
                <p className="text-[10px] text-[#6E6853]">{formatIDR(numberSearchResult.sale.total_price)}</p>
                <span className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-bold border ${STATUS_BADGE[numberSearchResult.sale.status] ?? ''}`}>
                  {numberSearchResult.sale.status === 'dibatalkan' ? 'Dibatalkan' : 'Selesai'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openSaleNota(numberSearchResult.sale!)}
                className="text-[11px] font-bold text-[#2B4739] underline shrink-0"
              >
                Nota
              </button>
            </div>
          )}
        </div>
      )}

      {screenTab === 'laporan' ? (
        <LaporanScreen businessId={businessId} businessTimezone={businessTimezone} />
      ) : (
      <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label={totalTransaksiLabel} value={totalTransaksi} color="primary" icon={Receipt} sub={totalTransaksiSub} />
        <StatCard label="Sudah Diterima" value={formatIDR(sudahDiterima)} color="primary" icon={Wallet} sub={sudahDiterimaSub} isText />
        <StatCard label="Piutang" value={formatIDR(piutang)} color="warning" icon={AlertCircle} sub={piutangSub} isText />
        <StatCard label="Jatuh Tempo Hari Ini" value={dueTodayCount} color="danger" icon={CalendarClock} sub="Khusus sewa · harus kembali hari ini" />
      </div>

      {!loading && categoryGroups.length > 0 && (
        <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-4 sm:p-5">
          <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2 mb-3">
            <Package className="w-4 h-4 text-[#2B4739]" />
            <span>Peralatan Terlaris Disewa</span>
          </h3>
          <div className="space-y-2">
            {visibleCategoryGroups.map((group, gi) => {
              const isCollapsed = !expandedCategories.has(group.category);
              return (
                <div key={group.category} className="rounded-xl border border-[#DBD5C1] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleCategory(group.category)}
                    className="w-full flex items-center justify-between gap-3 p-2.5 bg-[#F1EEE2] hover:bg-[#E6E1D2] transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="shrink-0 w-6 h-6 rounded-full bg-[#2B4739] text-white font-bold text-[10px] flex items-center justify-center">
                        {String(gi + 1).padStart(2, '0')}
                      </span>
                      <span className="text-xs font-bold text-[#26302B] uppercase tracking-wide truncate">{group.category}</span>
                      {isCollapsed ? <ChevronDown className="w-3.5 h-3.5 text-[#6E6853] shrink-0" /> : <ChevronUp className="w-3.5 h-3.5 text-[#6E6853] shrink-0" />}
                    </div>
                    <span className="shrink-0 px-2.5 py-1 rounded-lg bg-white border border-[#DBD5C1] text-xs font-bold text-[#2B4739]">
                      {group.totalQuantity} unit
                    </span>
                  </button>
                  {!isCollapsed && (
                    <div className="divide-y divide-[#E6E1D2] bg-white">
                      {group.items.map((item) => {
                        const attrLine = [
                          item.variant && `Varian: ${item.variant}`,
                          item.size && `Ukuran: ${item.size}`,
                          item.color && `Warna: ${item.color}`,
                        ]
                          .filter(Boolean)
                          .join('   •   ');
                        return (
                          <div key={item.key} className="flex items-center justify-between gap-3 px-3 py-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#26302B] truncate">{item.name}</p>
                              {attrLine && <p className="text-[10px] text-[#6E6853] truncate">{attrLine}</p>}
                            </div>
                            <span className="shrink-0 text-xs font-bold text-[#6E6853]">{item.totalQuantity} unit</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {categoryGroups.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllCategories((prev) => !prev)}
              className="mt-3 w-full text-center text-xs font-bold text-[#2B4739] underline py-1"
            >
              {showAllCategories ? 'Tampilkan lebih sedikit' : `Lihat semua (${categoryGroups.length} kategori)`}
            </button>
          )}
        </div>
      )}

      {loading ? (
        // Skeleton mendekati tinggi tabel nyata -- mengurangi CLS
        // (<main> 0.906 pada Cloudflare Web Analytics 8 Des 2026),
        // dulu cuma satu baris teks lalu melompat jadi tabel penuh.
        <div className="space-y-2 animate-pulse" aria-busy="true" aria-label="Memuat Riwayat">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] h-14" />
          ))}
        </div>
      ) : error ? (
        <p className="text-sm text-[#A8412E]">Gagal memuat: {error}</p>
      ) : filtered.length === 0 && visibleFilteredSales.length === 0 ? (
        <div className="bg-[#FBFAF4] rounded-2xl p-8 border border-[#DBD5C1] text-center text-[#6E6853] text-sm">
          Tidak ada transaksi pada rentang/filter ini.
        </div>
      ) : filtered.length > 0 ? (
        <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs overflow-x-auto">
          <table className="w-full text-xs min-w-[720px]">
            <thead>
              <tr className="border-b border-[#DBD5C1] text-left text-[#6E6853]">
                <th className="p-3 font-semibold">Booking</th>
                <th className="p-3 font-semibold">Penyewa</th>
                <th className="p-3 font-semibold">Tanggal</th>
                <th className="p-3 font-semibold">Alat</th>
                <th className="p-3 font-semibold text-right">Total Tagihan</th>
                <th className="p-3 font-semibold text-right">Sisa Tagihan</th>
                <th className="p-3 font-semibold">Status</th>
                <th className="p-3 font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {computeVisibleRows(filtered, visibleLimit).visible.map((b) => {
                const totalFines = b.penalties.reduce((sum, p) => sum + p.amount, 0);
                const extraChargesTotal = b.extra_charges.reduce((sum, c) => sum + c.amount, 0);
                const remaining = computeRemainingBalance(b.total_price, totalFines, b.dp_paid, extraChargesTotal);
                // "Total Tagihan" (koordinator 17 Nov 2026) = Total Harga + semua
                // denda -- sumber SAMA dengan computeRemainingBalance()/Nota
                // (bukan rumus baru), supaya tidak membingungkan saat ada denda
                // (sebelumnya kolom "Total" cuma total_price, beda jauh dari
                // Sisa Tagihan yang sudah termasuk denda). Biaya Lain (087) ikut.
                const totalTagihan = b.total_price + totalFines + extraChargesTotal;
                return (
                  <tr key={b.id} className="border-b border-[#E6E1D2] last:border-0 align-top">
                    <td className="p-3 font-mono font-bold text-[#2B4739]">{b.booking_number ?? '-'}</td>
                    <td className="p-3">
                      <p className="font-semibold text-[#26302B]">{b.customer?.name ?? '-'}</p>
                      {b.customer?.phone && <p className="text-[#6E6853]">{b.customer.phone}</p>}
                    </td>
                    <td className="p-3 text-[#6E6853] whitespace-nowrap">
                      {formatDateIndo(b.start_date, false)} – {formatDateIndo(b.end_date, false)}
                    </td>
                    <td className="p-3 text-[#6E6853]">
                      {b.items
                        .map((i) => {
                          const detail = formatItemDetails(i.variant, i.size, i.color);
                          return detail ? `${i.name} (${detail}) (${i.quantity}x)` : `${i.name} (${i.quantity}x)`;
                        })
                        .join(', ')}
                      {/* Barang jual DI DALAM transaksi sewa (bug 21 Des 2026) --
                          pola sama TrackingScreen.tsx (tombol Ambil/kartu Transaksi
                          Aktif), ringkas saja, rincian lengkap ada di struk/Nota. */}
                      {b.saleItems.length > 0 && (
                        <p className="text-[10px] text-[#6E6853] mt-0.5">
                          🛒 +{b.saleItems.reduce((sum, s) => sum + s.quantity, 0)} barang jual
                        </p>
                      )}
                      {b.late_fee_waived_amount != null && b.late_fee_waived_amount > 0 && (
                        <p className="text-[10px] text-[#A65C2A] italic mt-0.5">
                          Denda telat dibebaskan ({formatIDR(b.late_fee_waived_amount)})
                          {b.late_fee_waived_reason ? ` — ${b.late_fee_waived_reason}` : ''}
                        </p>
                      )}
                      {b.manual_discount_amount > 0 && (
                        <p className="text-[10px] text-[#A65C2A] italic mt-0.5">
                          Potongan ({formatIDR(b.manual_discount_amount)})
                          {b.manual_discount_reason ? ` — ${b.manual_discount_reason}` : ''}
                          {b.manual_discount_by_name ? ` — oleh ${b.manual_discount_by_name}` : ''}
                        </p>
                      )}
                      {/* Catatan Transaksi (migration 095) */}
                      {b.note && (
                        <p className="text-[10px] text-[#26302B] mt-0.5 whitespace-pre-line break-words">
                          Catatan: {b.note}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => setNoteTarget(b)}
                        className="text-[10px] font-bold text-[#2B4739] underline mt-0.5"
                      >
                        {b.note ? 'Ubah catatan' : '+ Catatan'}
                      </button>
                    </td>
                    <td className="p-3 text-right font-bold text-[#26302B] whitespace-nowrap">
                      {formatIDR(totalTagihan)}
                      {totalFines > 0 && <p className="text-[10px] font-normal text-[#6E6853]">termasuk denda {formatIDR(totalFines)}</p>}
                    </td>
                    <td
                      className={`p-3 text-right font-bold whitespace-nowrap ${
                        remaining > 0 ? 'text-[#A8412E]' : remaining < 0 ? 'text-[#A65C2A]' : 'text-[#2B4739]'
                      }`}
                    >
                      {remaining > 0 ? formatIDR(remaining) : remaining < 0 ? `Lebih ${formatIDR(Math.abs(remaining))}` : 'LUNAS'}
                    </td>
                    <td className="p-3">
                      <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${STATUS_BADGE[b.status] ?? ''}`}>
                        {bookingStatusLabel(b.status)}
                      </span>
                      {/* DP hangus saat batal (Bagian B Gelombang 3, migration
                          088) -- belum diselesaikan (dp_paid>0, cancel_settled_at
                          null) vs sudah hangus/sebagian. */}
                      {b.status === 'dibatalkan' && b.dp_paid > 0 && !b.cancel_settled_at && (
                        <p className="text-[10px] text-[#A65C2A] font-bold mt-0.5">Belum diselesaikan: {formatIDR(b.dp_paid)}</p>
                      )}
                      {b.status === 'dibatalkan' && b.cancel_forfeit_amount > 0 && (
                        <p className="text-[10px] text-[#6E6853] italic mt-0.5">
                          DP hangus: {formatIDR(b.cancel_forfeit_amount)}
                          {b.cancel_forfeit_reason ? ` -- ${b.cancel_forfeit_reason}` : ''}
                          {b.cancel_forfeit_by_name ? ` -- oleh ${b.cancel_forfeit_by_name}` : ''}
                          {b.cancel_forfeit_at ? ` -- ${formatDateIndo(toDateStrInTz(b.cancel_forfeit_at, businessTimezone))}` : ''}
                        </p>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openNota(b)}
                          disabled={notaLoadingId === b.id}
                          className="text-[11px] font-bold text-[#2B4739] underline disabled:opacity-50"
                        >
                          {notaLoadingId === b.id ? '...' : 'Nota'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailTarget(b)}
                          className="text-[11px] font-bold text-[#2B4739] underline"
                        >
                          Detail
                        </button>
                        {/* Perbaikan koordinator 17 Nov 2026: "Bayar" cuma
                            relevan kalau masih ada sisa (remaining>0) --
                            Lebih Bayar (remaining<0) ditawari "Pengembalian"
                            (koreksi/refund), bukan "Bayar", karena tidak ada
                            yang perlu dibayar lagi. */}
                        {remaining > 0 && b.status !== 'dibatalkan' && (
                          <button
                            type="button"
                            onClick={() => setPaymentTarget(b)}
                            className="text-[11px] font-bold text-[#2B4739] underline"
                          >
                            Bayar
                          </button>
                        )}
                        {remaining < 0 && b.status !== 'dibatalkan' && (
                          <button
                            type="button"
                            onClick={() => setPaymentTarget(b)}
                            className="text-[11px] font-bold text-[#A65C2A] underline"
                          >
                            Pengembalian
                          </button>
                        )}
                        {/* DP hangus saat batal (Bagian B Gelombang 3,
                            migration 088) -- "Lewati" saat batal tetap bisa
                            diselesaikan belakangan dari sini. */}
                        {b.status === 'dibatalkan' && b.dp_paid > 0 && !b.cancel_settled_at && (
                          <button
                            type="button"
                            onClick={() => setVoidTarget(b)}
                            className="text-[11px] font-bold text-[#A65C2A] underline"
                          >
                            Selesaikan
                          </button>
                        )}
                        {/* "Batalkan" dipindah ke menu "⋯" (koordinator 17 Nov
                            2026) -- tombol merah di tiap baris rawan tertekan,
                            termasuk pada transaksi Selesai. Menu cuma muncul
                            untuk yang berhak membatalkan (status belum
                            dibatalkan -- RLS/Express tetap penegak aturan
                            owner-untuk-status-tertutup yang sebenarnya). */}
                        {b.status !== 'dibatalkan' && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setOpenMenuId(openMenuId === b.id ? null : b.id)}
                              aria-label="Menu lainnya"
                              className="w-10 h-10 -m-1 flex items-center justify-center rounded-lg text-[#6E6853] hover:bg-[#F1EEE2] transition"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            {openMenuId === b.id && (
                              <>
                                <button
                                  type="button"
                                  aria-label="Tutup menu"
                                  onClick={() => setOpenMenuId(null)}
                                  className="fixed inset-0 z-10 cursor-default"
                                />
                                <div className="absolute right-0 top-full mt-1 z-20 w-48 bg-white rounded-xl border border-[#DBD5C1] shadow-lg py-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setVoidTarget(b);
                                    }}
                                    className="w-full text-left px-3 py-2.5 text-xs font-bold text-[#A8412E] hover:bg-[#FAF0EE]"
                                  >
                                    Batalkan transaksi…
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {computeVisibleRows(filtered, visibleLimit).hasMore && (
            <div className="p-3 border-t border-[#DBD5C1]">
              <button
                type="button"
                onClick={() => setVisibleLimit((l) => l + LOAD_MORE_STEP)}
                className="w-full py-2 rounded-xl bg-white border border-[#DBD5C1] text-sm font-semibold text-[#2B4739]"
              >
                Tampilkan {LOAD_MORE_STEP} lagi (sisa {computeVisibleRows(filtered, visibleLimit).remaining})
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* Jual Cepat (brief 1 Des 2026) -- seksi TERPISAH dari tabel sewa
          di atas (kolom yang relevan jauh beda: tanpa tanggal ambil/
          kembali). Rental tanpa penjualan sama sekali (visibleFilteredSales
          selalu []) -- seksi ini tidak pernah dirender, Riwayat tampil
          PERSIS seperti sebelum fitur ini ada (regresi). */}
      {!loading && !error && visibleFilteredSales.length > 0 && (
        <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs overflow-x-auto">
          <div className="p-3 border-b border-[#DBD5C1]">
            <h3 className="text-sm font-bold text-[#26302B]">Penjualan (Jual Cepat)</h3>
          </div>
          <table className="w-full text-xs min-w-[640px]">
            <thead>
              <tr className="border-b border-[#DBD5C1] text-left text-[#6E6853]">
                <th className="p-3 font-semibold">No. Penjualan</th>
                <th className="p-3 font-semibold">Pembeli</th>
                <th className="p-3 font-semibold">Tanggal</th>
                <th className="p-3 font-semibold text-right">Total</th>
                <th className="p-3 font-semibold">Status</th>
                <th className="p-3 font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {visibleFilteredSales.map((s) => (
                <tr key={s.id} className="border-b border-[#E6E1D2] last:border-0">
                  <td className="p-3 font-semibold text-[#26302B]">{s.sale_number}</td>
                  <td className="p-3">{s.customer_name || 'Pembeli umum'}</td>
                  <td className="p-3">{formatDateIndo(toDateStrInTz(s.created_at, businessTimezone))}</td>
                  <td className="p-3 text-right font-semibold">
                    {formatIDR(s.total_price)}
                    {s.manual_discount_amount > 0 && (
                      <p className="text-[10px] font-normal text-[#A65C2A]">
                        Potongan ({formatIDR(s.manual_discount_amount)}) {s.manual_discount_reason ? `— ${s.manual_discount_reason}` : ''}{' '}
                        {s.manual_discount_by_name ? `— oleh ${s.manual_discount_by_name}` : ''}
                      </p>
                    )}
                  </td>
                  <td className="p-3">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        s.status === 'dibatalkan' ? 'bg-white text-[#6E6853] border-[#DBD5C1] line-through' : 'bg-[#E8EFEA] text-[#2B4739] border-[#2B4739]/30'
                      }`}
                    >
                      {s.status === 'dibatalkan' ? 'Dibatalkan' : 'Selesai'}
                    </span>
                    {s.status === 'dibatalkan' && s.cancel_reason && (
                      <p className="text-[10px] text-[#6E6853] italic mt-0.5">Alasan: {s.cancel_reason}</p>
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <button onClick={() => openSaleNota(s)} className="text-[11px] font-bold text-[#2B4739] underline underline-offset-2">
                        Nota
                      </button>
                      {s.status === 'selesai' && (
                        <button
                          onClick={() => setVoidSaleTarget(s)}
                          className="text-[11px] font-bold text-[#A8412E] underline underline-offset-2"
                        >
                          Batalkan
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </>
      )}

      {noteTarget && (
        <NoteEditModal
          isOpen
          onClose={() => setNoteTarget(null)}
          session={session}
          bookingId={noteTarget.id}
          bookingNumber={noteTarget.booking_number ?? ''}
          initialNote={noteTarget.note}
          onSaved={async () => {
            await refresh();
          }}
        />
      )}

      <PaymentModal
        isOpen={paymentTarget !== null}
        onClose={() => setPaymentTarget(null)}
        remaining={
          paymentTarget
            ? computeRemainingBalance(
                paymentTarget.total_price,
                paymentTarget.penalties.reduce((sum, p) => sum + p.amount, 0),
                paymentTarget.dp_paid,
                paymentTarget.extra_charges.reduce((sum, c) => sum + c.amount, 0),
              )
            : 0
        }
        mode={
          paymentTarget &&
          computeRemainingBalance(
            paymentTarget.total_price,
            paymentTarget.penalties.reduce((sum, p) => sum + p.amount, 0),
            paymentTarget.dp_paid,
            paymentTarget.extra_charges.reduce((sum, c) => sum + c.amount, 0),
          ) < 0
            ? 'refund'
            : 'bayar'
        }
        defaultMethod={paymentTarget?.payment_plan ?? null}
        onSubmit={async (body) => {
          try {
            await apiFetch(session, `/api/bookings/${paymentTarget!.id}/payments`, {
              method: 'POST',
              body: JSON.stringify(body),
            });
            await refresh();
            return { error: null };
          } catch (err) {
            console.error('HistoryScreen PaymentModal onSubmit', err);
            return { error: toFriendlyErrorMessage(err, 'save') };
          }
        }}
      />

      <InvoiceModal isOpen={invoiceData !== null} onClose={() => setInvoiceData(null)} data={invoiceData} />

      {detailTarget && (
        <BookingDetailModal
          session={session}
          booking={detailTarget}
          businessTimezone={businessTimezone}
          onClose={() => setDetailTarget(null)}
        />
      )}

      <SaleInvoiceModal isOpen={saleInvoiceData !== null} onClose={() => setSaleInvoiceData(null)} data={saleInvoiceData} />

      <VoidSaleModal
        sale={voidSaleTarget}
        session={session}
        onClose={() => setVoidSaleTarget(null)}
        onDone={() => {
          setVoidSaleTarget(null);
          refresh();
        }}
      />

      <VoidModal
        booking={voidTarget}
        session={session}
        businessName={businessName}
        onClose={() => setVoidTarget(null)}
        onDone={() => {
          setVoidTarget(null);
          refresh();
        }}
      />
    </div>
  );
}

// Jual Cepat (brief 1 Des 2026) -- Batalkan penjualan, owner-only
// (HistoryScreen sudah digerbang di App.tsx, pola sama VoidModal di
// bawah), alasan SELALU wajib (beda dari VoidModal booking yang cuma
// wajib untuk status selesai/telat -- brief Jual Cepat eksplisit minta
// alasan wajib tanpa pengecualian). Tidak ada sub-alur refund terpisah
// seperti booking (brief tidak memintanya) -- stok non-jasa dikembalikan
// otomatis oleh cancel_quick_sale() sendiri (migration 081).
function VoidSaleModal({
  sale,
  session,
  onClose,
  onDone,
}: {
  sale: HistorySale | null;
  session: Session;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!sale) return null;

  async function handleCancel() {
    if (!reason.trim()) {
      setError('Alasan pembatalan wajib diisi.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(session, `/api/sales/${sale!.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setReason('');
      onDone();
    } catch (err) {
      console.error('VoidSaleModal submit', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    }
    setSaving(false);
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="bg-[#A8412E] px-5 py-4 text-white flex items-center justify-between">
          <h2 className="text-base font-bold">Batalkan Penjualan {sale.sale_number}</h2>
          <button
            onClick={() => {
              setReason('');
              setError(null);
              onClose();
            }}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-3 text-xs sm:text-sm">
          {error && <p className="text-[#A8412E] font-semibold bg-[#A8412E]/10 p-2.5 rounded-lg">{error}</p>}
          <p className="text-[#6E6853]">
            Stok barang (non-jasa) di penjualan ini akan dikembalikan otomatis. Tindakan ini tidak bisa dibatalkan.
          </p>
          <label className="block">
            <span className="font-bold text-[#26302B]">Alasan</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              className="mt-1 w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
          </label>
          <button
            onClick={handleCancel}
            disabled={saving}
            className="w-full px-4 py-2.5 rounded-xl bg-[#A8412E] hover:bg-[#8F3726] text-white font-bold text-sm shadow-md transition disabled:opacity-60"
          >
            {saving ? 'Membatalkan...' : 'Batalkan Penjualan'}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

// Batalkan/Void (brief 17 Nov 2026) — HistoryScreen SUDAH digerbang
// role==='owner' di App.tsx, jadi tidak perlu cek owner lagi di sini;
// alasan WAJIB cuma kalau status transaksi sudah selesai/telat (backend
// menegakkan ulang, ini cuma UX) — status dipesan/aktif tetap perilaku
// lama (alasan opsional). Kalau ada pembayaran tercatat, tawarkan
// "Catat pengembalian dana" (kind='koreksi', boleh pada booking
// dibatalkan sejak revisi migration 067) sebagai langkah terpisah
// SETELAH cancel sukses -- supaya "Uang diterima" di Laporan tetap jujur.
// DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- dua alur
// masuk ke modal yang SAMA: (a) booking BELUM dibatalkan -> step 'confirm'
// (alasan, pola lama) -> cancel -> step 'settle' kalau ada pembayaran; (b)
// booking SUDAH dibatalkan tapi belum diselesaikan (tombol "Selesaikan"
// di baris Riwayat) -> langsung step 'settle'. Tab ini owner-only secara
// struktural (seluruh HistoryScreen digerbang role==='owner' di App.tsx),
// jadi opsi kembalikan semua/sebagian TIDAK perlu disembunyikan di sini.
function VoidModal({
  booking,
  session,
  businessName,
  onClose,
  onDone,
}: {
  booking: HistoryBooking | null;
  session: Session;
  businessName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'confirm' | 'settle' | 'done'>('confirm');
  const [choice, setChoice] = useState<'refund_full' | 'refund_partial' | 'forfeit' | null>(null);
  const [partialAmount, setPartialAmount] = useState('');
  const [settleReason, setSettleReason] = useState('');
  const [finalForfeitAmount, setFinalForfeitAmount] = useState(0);

  useEffect(() => {
    if (booking) {
      setReason('');
      setError(null);
      setChoice(null);
      setPartialAmount('');
      setSettleReason('');
      setFinalForfeitAmount(0);
      setStep(booking.status === 'dibatalkan' ? 'settle' : 'confirm');
    }
  }, [booking]);

  if (!booking) return null;
  const reasonRequired = booking.status === 'selesai' || booking.status === 'telat';
  const dpPaid = booking.dp_paid;

  async function handleCancel() {
    if (reasonRequired && !reason.trim()) {
      setError('Alasan wajib diisi untuk membatalkan transaksi yang sudah selesai/terlambat');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(session, `/api/bookings/${booking!.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      setStep(dpPaid > 0 ? 'settle' : 'done');
    } catch (err) {
      console.error('VoidModal submit', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    }
    setSaving(false);
  }

  async function handleSettle() {
    if (!choice) {
      setError('Pilih salah satu penyelesaian, atau tutup lewat tombol X (bisa diselesaikan belakangan).');
      return;
    }
    if (choice === 'refund_partial' && (!Number(partialAmount) || Number(partialAmount) <= 0)) {
      setError('Nominal pengembalian harus lebih dari 0.');
      return;
    }
    const remainder = choice === 'refund_partial' ? Math.max(0, dpPaid - Number(partialAmount)) : choice === 'forfeit' ? dpPaid : 0;
    if ((choice === 'forfeit' || (choice === 'refund_partial' && remainder > 0)) && !settleReason.trim()) {
      setError('Alasan wajib diisi untuk bagian yang hangus.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(session, `/api/bookings/${booking!.id}/cancel-settlement`, {
        method: 'POST',
        body: JSON.stringify({
          choice,
          ...(choice === 'refund_partial' ? { amount: Number(partialAmount) } : {}),
          ...(settleReason.trim() ? { reason: settleReason.trim() } : {}),
        }),
      });
      setFinalForfeitAmount(remainder);
      setStep('done');
    } catch (err) {
      console.error('VoidModal handleSettle', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    }
    setSaving(false);
  }

  function handleClose() {
    onDone();
  }

  const waText = buildCancellationMessage({
    customerName: booking.customer?.name ?? 'Pelanggan',
    businessName,
    cancelForfeitAmount: finalForfeitAmount,
  });

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-white w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="bg-[#A8412E] px-5 py-4 text-white flex items-center justify-between">
          <h2 className="text-lg font-bold">{step === 'confirm' ? 'Batalkan Transaksi' : 'Selesaikan Pembatalan'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white transition">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-3 text-sm">
          {step === 'confirm' && (
            <>
              <p className="text-[#26302B]">
                Transaksi <strong>{booking.booking_number ?? booking.customer?.name}</strong> (status{' '}
                <strong>{bookingStatusLabel(booking.status)}</strong>) akan dibatalkan. Tidak bisa dibatalkan ulang/dihapus permanen.
              </p>
              <div>
                <label className="block text-xs font-bold text-[#6E6853] mb-1">
                  Alasan {reasonRequired ? '(wajib)' : '(opsional)'}
                </label>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl border border-[#DBD5C1] text-sm"
                />
              </div>
              {error && <p className="text-xs text-[#A8412E] font-bold">{error}</p>}
              <button
                type="button"
                disabled={saving}
                onClick={handleCancel}
                className="w-full py-2.5 rounded-xl bg-[#A8412E] text-white font-bold text-sm disabled:opacity-50"
              >
                {saving ? 'Membatalkan...' : 'Batalkan Transaksi'}
              </button>
            </>
          )}

          {step === 'settle' && (
            <>
              <p className="text-[#2B4739] font-bold">Transaksi sudah dibatalkan.</p>
              <p className="text-[#26302B]">
                Uang yang sudah dibayar <strong>{formatIDR(dpPaid)}</strong> -- apa yang terjadi dengan pembayaran ini?
              </p>
              {error && <p className="text-xs text-[#A8412E] font-bold">{error}</p>}
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-[#26302B]">
                  <input type="radio" checked={choice === 'refund_full'} onChange={() => setChoice('refund_full')} />
                  Kembalikan semua ({formatIDR(dpPaid)})
                </label>
                <label className="flex items-center gap-2 text-[#26302B]">
                  <input type="radio" checked={choice === 'refund_partial'} onChange={() => setChoice('refund_partial')} />
                  Kembalikan sebagian
                </label>
                {choice === 'refund_partial' && (
                  <div className="pl-6">
                    <MoneyInput
                      value={partialAmount}
                      onChange={setPartialAmount}
                      className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                    />
                    <p className="text-[11px] text-[#6E6853] mt-1">Sisanya otomatis dianggap hangus.</p>
                  </div>
                )}
                <label className="flex items-center gap-2 text-[#26302B]">
                  <input type="radio" checked={choice === 'forfeit'} onChange={() => setChoice('forfeit')} />
                  DP hangus (tidak dikembalikan)
                </label>
                {(choice === 'forfeit' || (choice === 'refund_partial' && Number(partialAmount) > 0 && Number(partialAmount) < dpPaid)) && (
                  <div className="pl-6">
                    <textarea
                      value={settleReason}
                      onChange={(e) => setSettleReason(e.target.value)}
                      rows={2}
                      placeholder="Alasan (wajib)"
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[#DBD5C1]"
                    />
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={handleSettle}
                className="w-full py-2.5 rounded-xl bg-[#2B4739] text-white font-bold text-sm disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan'}
              </button>
              <p className="text-[11px] text-[#6E6853] text-center">Belum siap memutuskan? Tutup lewat tombol X -- bisa diselesaikan belakangan dari baris ini.</p>
            </>
          )}

          {step === 'done' && (
            <>
              <p className="text-[#2B4739] font-bold">Selesai.</p>
              {booking.customer?.phone && (
                <a
                  href={getWhatsAppShareUrl(booking.customer.phone, waText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full text-center py-2.5 rounded-xl border border-[#2B4739] text-[#2B4739] font-bold text-sm"
                >
                  Kirim info pembatalan via WA
                </a>
              )}
              <button type="button" onClick={handleClose} className="w-full py-2.5 rounded-xl bg-[#2B4739] text-white font-bold text-sm">
                Selesai
              </button>
            </>
          )}
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
