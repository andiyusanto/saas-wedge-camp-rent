import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Business, MemberRole } from '../hooks/useBusiness';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import type { BookingRequest, UseBookingRequestsResult } from '../hooks/useBookingRequests';
import { NewBookingModal } from './NewBookingModal';
import { API_BASE_URL } from '../lib/api';
import { CustomerPhotoThumbnail } from './CustomerPhotoThumbnail';

// Sama persis pola TOKO_BASE_URL di EtalaseOnlineScreen.tsx -- VITE_TOKO_PUBLIC_BASE_URL
// HARUS konsisten dengan TOKO_PUBLIC_HOST di backend (lib/publicUrls.ts).
const TOKO_BASE_URL = import.meta.env.VITE_TOKO_PUBLIC_BASE_URL ?? `${API_BASE_URL}/toko`;
import { ModalBackdrop, ModalPanel } from './ModalShell';
import {
  ShieldAlert,
  AlertTriangle,
  Clock,
  DollarSign,
  Send,
  Phone,
  ShieldCheck,
  PlusCircle,
  RotateCcw,
  AlertOctagon,
  PackageCheck,
  History,
  ChevronDown,
  ChevronUp,
  Printer,
  CalendarClock,
  Loader2,
  Wrench,
} from 'lucide-react';
import { useTrackings, buildReceiptData } from '../hooks/useTrackings';
import type { TrackingBooking } from '../hooks/useTrackings';
import { ReturnModal } from './ReturnModal';
import { AddFineModal } from './AddFineModal';
import { RescheduleModal } from './RescheduleModal';
import { UbahAlatModal } from './UbahAlatModal';
import { PickupConfirmModal } from './PickupConfirmModal';
import { InvoiceModal } from './InvoiceModal';
import { NoteEditModal } from './NoteEditModal';
import { CustomerPhotoEditModal } from './CustomerPhotoEditModal';
import { invalidateCachedCustomerPhotoUrl } from '../lib/customerPhotoCache';
import { PaymentModal } from './PaymentModal';
import { computeRemainingBalance } from '../utils/formatters';
import { sumHeldMoneyDeposits } from '../utils/depositSummary';
import { ScrollableRow } from './ScrollableRow';
import { StatCard } from './StatCard';
import type { ReceiptData } from '../utils/formatters';
import {
  formatDateIndo,
  formatDateTimeIndo,
  formatDateTimeInTz,
  formatRelativeTime,
  addDaysStr,
  formatIDR,
  depositLabel,
  fineLabel,
  bookingStatusLabel,
  generateWhatsAppReceipt,
  buildCancellationMessage,
  getWhatsAppShareUrl,
  groupReceiptItemsByBundle,
  PAYMENT_PLAN_LABEL,
  formatItemDetails,
} from '../utils/formatters';
import { ReminderModal } from './ReminderModal';
import { MoneyInput } from './MoneyInput';
import { useServiceOrders } from '../hooks/useServiceOrders';
import type { ServiceOrderLine, ServiceOrderRow } from '../hooks/useServiceOrders';
import { sortAndGroupActiveBookings } from '../utils/activeBookingsSort';
import type { ActiveBookingSortMode } from '../utils/activeBookingsSort';
import { useActiveBookingsSortMode } from '../hooks/useActiveBookingsSortMode';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

export type StatusFilter = 'all' | 'overdue' | 'active' | 'pending_pickup';

// Bagian C (brief lanjutan, Tahap 2, 30 Nov 2026) -- teks alasan untuk
// `late_fee_zero_reason` (GET /trackings, backend/src/routes/trackings.ts) --
// MURNI tampilan, bukan logika hitung; bahasa awam menjelaskan KENAPA
// saran denda Rp0 walau sudah telat.
// Koreksi koordinator (lanjutan Bagian C) poin 1 -- "atur di Katalog"/
// "atur di Kelola Usaha" menyesatkan: transaksi ini memakai SNAPSHOT
// (tarif/nominal SAAT dicatat), mengubah setelan sekarang TIDAK mengubah
// transaksi yang sudah berjalan ini sama sekali -- diarahkan ke isi
// manual di Proses Pengembalian, dengan penjelasan eksplisit bahwa
// perubahan setelan cuma berlaku untuk transaksi BARU.
const ZERO_LATE_FEE_REASON_TEXT: Record<NonNullable<TrackingBooking['late_fee_zero_reason']>, string> = {
  tanpa_denda: 'Rental ini tidak memungut denda telat (mode "Tanpa denda").',
  tarif_lewat_paket_nol:
    'Tarif hari setelah masa sewa Rp0 saat transaksi ini dicatat. Isi nominal manual di Proses Pengembalian; perubahan harga di Katalog hanya berlaku untuk transaksi baru.',
  per_jam_belum_diisi:
    'Nominal Rp/jam belum diisi saat transaksi ini dicatat. Isi nominal manual di Proses Pengembalian; perubahan setelan hanya berlaku untuk transaksi baru.',
  // Koreksi koordinator poin 2 -- beda dari per_jam_belum_diisi: nominal
  // Rp/jam SUDAH diisi, tapi batas per hari (dari tarif alat saat
  // transaksi dicatat) Rp0 memangkas hasilnya jadi Rp0 juga.
  per_jam_cap_nol:
    'Nominal Rp/jam sudah diisi, tapi batas per hari (dari tarif alat saat transaksi ini dicatat) Rp0, jadi dendanya ikut dibatasi Rp0. Isi nominal manual di Proses Pengembalian kalau perlu.',
  snapshot_lama: 'Transaksi lama, tidak ada data tarif bertingkat untuk dihitung.',
  // Migration 084 (mode "Atur sendiri") -- "belum capai ambang" tidak
  // pakai kata "Anda" (brief Bagian C, gaya bahasa konsisten dengan
  // teks lain di layar ini).
  custom_tiers_belum_capai_ambang: 'Belum lewat ambang jam pertama (mode Atur sendiri), denda Rp0 untuk saat ini.',
  custom_tiers_tidak_lengkap:
    'Pengaturan tingkat denda (mode Atur sendiri) tidak lengkap saat transaksi ini dicatat. Isi nominal manual di Proses Pengembalian; perubahan setelan hanya berlaku untuk transaksi baru.',
};

// Mulai Sewa + ambil lebih awal (brief 23 Nov 2026) -- tanggal picked_up_at
// dibaca lewat Date lokal BROWSER (device staf secara fisik ada di zona
// rental, pola yang sama dengan todayStr()/formatDateTimeIndo di seluruh
// frontend, CLAUDE.md bagian 4), bukan offset manual seperti backend.
function pickedUpDateStr(pickedUpAt: string): string {
  const d = new Date(pickedUpAt);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function pickedUpBeforeStart(b: { is_pending_pickup: boolean; picked_up_at: string | null; start_date: string }): boolean {
  return !b.is_pending_pickup && !!b.picked_up_at && pickedUpDateStr(b.picked_up_at) < b.start_date;
}

export function TrackingScreen({
  session,
  role,
  business,
  businessName,
  businessAddress,
  businessLogoUrl,
  receiptMapsUrl,
  writable = true,
  onNavigateToGuide,
  initialFilter,
  bookingRequests,
}: {
  session: Session;
  // DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- opsi
  // "Kembalikan semua/sebagian" di dialog Batalkan cuma untuk owner
  // (uang sungguhan berpindah, pola 'koreksi' add_booking_payment) --
  // disembunyikan di UI, bukan cuma mengandalkan pesan error RPC.
  role: MemberRole | null;
  business: Business;
  businessName: string;
  businessAddress: string | null;
  businessLogoUrl: string | null;
  // Gelombang 2 Bagian B (Google Maps) -- sudah diresolve (null kalau
  // toggle show_maps_on_receipt mati ATAU maps_url belum diisi), lihat
  // useReceiptMapsUrl.ts. Opsional supaya pemanggil lama (kalau ada,
  // seharusnya tidak ada lagi) tidak pecah.
  receiptMapsUrl?: string | null;
  // Rencana langganan: Konfirmasi pesanan online = bikin booking baru,
  // dikunci kalau hanya-baca — Tolak/return/cancel/denda TIDAK disentuh
  // (tetap terbuka, lihat migration 044 bagian 6).
  writable?: boolean;
  onNavigateToGuide: (sectionId: string) => void;
  // Label "Telat, N unit terkunci..." di Kalender (brief 17 Nov 2026) --
  // membuka tab ini dengan filter Terlambat SUDAH aktif, bukan default
  // "Semua". Cuma dibaca SEKALI saat mount (komponen ini unmount tiap
  // tab berpindah, lihat App.tsx), jadi menekan tab menu Transaksi Aktif
  // secara manual nanti (initialFilter kosong) tetap kembali ke default.
  initialFilter?: StatusFilter;
  // Brief biaya 26 Des 2026 (Log Ingestion Supabase) -- diangkat ke
  // App.tsx jadi SATU instance polling untuk badge Navbar DAN daftar
  // "Pesanan masuk" di sini (dulu dua instance terpisah, dobel traffic
  // untuk data yang sama). Diteruskan utuh sebagai prop, bukan dipanggil
  // ulang di sini.
  bookingRequests: UseBookingRequestsResult;
}) {
  const {
    bookings,
    toleranceHours,
    rescheduleDeadlineDays,
    publicPageSlug,
    lateFeeMode,
    timezone,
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
  } = useTrackings(session);
  const {
    requests: pendingRequests,
    loading: pendingLoading,
    checkStillConfirmable,
    confirmWithBooking,
    rejectRequest,
    refresh: refreshPendingRequests,
    fetchHistoricalRequests,
  } = bookingRequests;
  const push = usePushNotifications(session, business.id);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialFilter ?? 'all');
  // Pilihan Urutan Transaksi Aktif (brief 7 Des 2026) -- PER PERANGKAT
  // (localStorage), tidak mengubah filter status di atas sama sekali --
  // urutan+judul seksi dihitung dari hasil `filtered` di bawah (lihat
  // groupedBookings), bukan mengganti `bookings` mentah.
  const { mode: sortMode, setMode: setSortMode } = useActiveBookingsSortMode();
  const [searchQuery, setSearchQuery] = useState('');
  const [returnTarget, setReturnTarget] = useState<TrackingBooking | null>(null);
  const [fineTarget, setFineTarget] = useState<TrackingBooking | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<{ booking: TrackingBooking; mode: 'ubah_jadwal' | 'perpanjang' } | null>(null);
  const [ubahAlatTarget, setUbahAlatTarget] = useState<TrackingBooking | null>(null);
  const [pickupTarget, setPickupTarget] = useState<TrackingBooking | null>(null);
  // Rencana tahap 4, bagian "Pesanan masuk" — alur Konfirmasi.
  const [confirmPrefillTarget, setConfirmPrefillTarget] = useState<BookingRequest | null>(null);
  const [confirmPrecheckError, setConfirmPrecheckError] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<BookingRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectSubmitting, setRejectSubmitting] = useState(false);
  const [rejectedForWA, setRejectedForWA] = useState<{ request: BookingRequest; reason: string } | null>(null);
  // Review -c1 (tahap 4, poin 1b): kalau booking SUDAH tersimpan tapi
  // confirm_booking_request gagal setelahnya (pesanan sudah diproses
  // staff lain / kedaluwarsa di tengah jalan), booking itu jadi "yatim"
  // — menahan stok tanpa pernah tertaut ke booking_requests manapun.
  // JANGAN dibiarkan diam-diam begitu saja — tampilkan pesan jelas +
  // tombol untuk membatalkannya lewat alur Batalkan yang SUDAH ADA
  // (melepas stok+jaminan), bukan state baru yang belum teruji.
  const [orphanBooking, setOrphanBooking] = useState<{ bookingId: string; customerName: string } | null>(null);
  const [showOldRequests, setShowOldRequests] = useState(false);
  const [oldRequests, setOldRequests] = useState<BookingRequest[] | null>(null);

  async function toggleOldRequests() {
    if (!showOldRequests && oldRequests === null) {
      setOldRequests(await fetchHistoricalRequests());
    }
    setShowOldRequests((v) => !v);
  }
  const [cancelTarget, setCancelTarget] = useState<TrackingBooking | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<TrackingBooking | null>(null);
  // Biaya Lain (Bagian A Gelombang 3, migration 087).
  const [extraChargeTarget, setExtraChargeTarget] = useState<TrackingBooking | null>(null);
  // Catatan Transaksi (migration 095)
  const [noteTarget, setNoteTarget] = useState<TrackingBooking | null>(null);
  const [customerPhotoTarget, setCustomerPhotoTarget] = useState<TrackingBooking | null>(null);
  const [invoiceData, setInvoiceData] = useState<ReceiptData | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Ingatkan via WhatsApp (brief 1 Des 2026) -- target + jenis sekaligus,
  // satu ReminderModal dipakai untuk kedua jenis (prop `kind`).
  const [reminderTarget, setReminderTarget] = useState<{ booking: TrackingBooking; kind: 'telat' | 'jadwal_kembali' } | null>(null);
  // Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085).
  const { orders: serviceOrders, loading: serviceOrdersLoading, updateLinePrice, advance: advanceServiceOrder, cancelOrder } =
    useServiceOrders(session, business.id);
  const [priceEditTarget, setPriceEditTarget] = useState<ServiceOrderLine | null>(null);
  const [pickupPaymentTarget, setPickupPaymentTarget] = useState<ServiceOrderRow | null>(null);
  const [voidServiceOrderTarget, setVoidServiceOrderTarget] = useState<ServiceOrderRow | null>(null);

  // Skeleton mendekati tinggi layout nyata (bukan cuma satu baris teks)
  // supaya tidak ada lonjakan CLS besar saat data selesai dimuat --
  // ditemukan lewat Cloudflare Web Analytics (CLS 0.906 pada <main>,
  // 0.349 pada grid kartu statistik ini) 8 Des 2026.
  //
  // Diperluas 2 Jan 2027 (brief INP/CLS, analisis Cloudflare lanjutan):
  // skeleton SEBELUMNYA cuma menunggu `loading` (bookings utama) --
  // banner "Pesanan masuk" dan seksi "Order Jasa" dimuat lewat hook
  // TERPISAH (`pendingLoading`/`serviceOrdersLoading`) yang SELALU
  // selesai sedikit BELAKANGAN, jadi begitu skeleton lama hilang,
  // kedua seksi itu masih bisa muncul belakangan (isinya 0 baris ->
  // N baris) dan mendorong turun seluruh daftar transaksi di
  // bawahnya -- persis pola CLS `div.space-y-6>div.space-y-3`
  // (0.265, 64x) yang dilaporkan Cloudflare. Menunggu ketiganya
  // SEKALIGUS tidak mengubah perilaku/isi apa pun, cuma menunda
  // sedikit kapan layar penuh pertama kali ditampilkan (biasanya
  // <100ms karena ketiga fetch jalan paralel sejak awal).
  if (loading || pendingLoading || serviceOrdersLoading) {
    return (
      <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Memuat Transaksi Aktif">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] h-[88px]">
              <div className="h-3 w-16 bg-[#E6E1D2] rounded mb-3" />
              <div className="h-5 w-10 bg-[#E6E1D2] rounded mb-2" />
              <div className="h-2 w-20 bg-[#E6E1D2] rounded" />
            </div>
          ))}
        </div>
        <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] h-12" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] h-40" />
        ))}
      </div>
    );
  }
  if (error) return <p className="text-sm text-[#A8412E]">Gagal memuat: {error}</p>;

  const filtered = bookings.filter((b) => {
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'overdue' && b.is_overdue) ||
      (statusFilter === 'active' && !b.is_pending_pickup) ||
      (statusFilter === 'pending_pickup' && b.is_pending_pickup);

    const q = searchQuery.toLowerCase();
    const matchesSearch =
      (b.customer?.name ?? '').toLowerCase().includes(q) ||
      (b.booking_number ?? '').toLowerCase().includes(q) ||
      (b.customer?.phone ?? '').includes(searchQuery);

    return matchesStatus && matchesSearch;
  });

  // Pilihan Urutan Transaksi Aktif (brief 7 Des 2026) -- dihitung dari
  // `filtered` (SUDAH menghormati filter status/cari yang sudah ada),
  // `lateFeeMode` di sini adalah setting LIVE business (bukan snapshot
  // per booking), SAMA dengan label StatCard/FilterButton "Terlambat" di
  // atas.
  const groupedBookings = sortAndGroupActiveBookings(filtered, sortMode, lateFeeMode);

  const totalOverdue = bookings.filter((b) => b.is_overdue).length;
  // Brief 15 Nov 2026 (Bondowoso, demo): jaminan booking 'dipesan' belum
  // SUNGGUHAN diterima (barang+KTP belum diserahkan) — stat ini cuma
  // menghitung yang SUDAH diambil (aktif/telat), bukan jaminan "rencana"
  // dari Catat Transaksi. deposits.status TETAP 'ditahan' di DB sejak
  // awal (tidak diubah) -- derivasi murni dari status booking di sini.
  const totalRetained = bookings.filter((b) => !b.is_pending_pickup && b.deposits.some((d) => d.status === 'ditahan')).length;
  // Nominal uang jaminan (brief 22 Des 2026, peminta Varisha Outdoor) --
  // rumus SAMA PERSIS dengan Excel Riwayat/kartu Laporan lewat
  // sumHeldMoneyDeposits() (depositSummary.ts), isHeldPhysically di sini
  // ekuivalen "status in (aktif, telat)" karena TrackingScreen HANYA
  // pernah menampilkan booking dipesan/aktif/telat.
  const totalRetainedMoney = sumHeldMoneyDeposits(bookings, (b) => !b.is_pending_pickup);
  const totalActive = bookings.filter((b) => !b.is_pending_pickup).length;
  // Kartu "Transaksi Aktif" (brief 1 Jan 2027, keputusan Andi opsi A --
  // research/keputusan/2027-01-01-kartu-transaksi-aktif-gabung.md) --
  // sebelumnya kartu "Sedang Disewa" cuma menghitung totalActive (tanpa
  // Siap Diambil), bikin staf bingung karena angkanya beda dari filter
  // "Semua" (bookings.length, SUDAH termasuk Siap Diambil). Angka besar
  // SEKARANG = bookings.length (sama persis filter Semua), dua baris
  // kecil di bawahnya merinci totalActive ("disewa", termasuk terlambat)
  // + totalPendingPickup ("siap diambil") -- keduanya DIDERIVASI dari
  // array bookings yang SUDAH di-fetch, bukan query baru.
  const totalPendingPickup = bookings.filter((b) => b.is_pending_pickup).length;
  const totalUnpaidFines = bookings.reduce((sum, b) => sum + b.penalties.reduce((s, p) => s + p.amount, 0), 0);

  async function runAction(fn: () => Promise<{ error: string | null }>) {
    setActionError(null);
    const { error: err } = await fn();
    if (err) setActionError(err);
  }

  function handleShareWA(b: TrackingBooking) {
    if (!b.customer?.phone) return;
    const text = generateWhatsAppReceipt(
      buildReceiptData(b, businessName, businessAddress, undefined, timezone, receiptMapsUrl, undefined, business.receipt_footer_note),
    );
    window.open(getWhatsAppShareUrl(b.customer.phone, text), '_blank');
  }

  // Ingatkan via WhatsApp (brief 1 Des 2026). Bagian B gating: tanggal
  // due_at DI ZONA RENTAL (BUKAN end_date vs todayStr() browser, koreksi
  // koordinator) dibandingkan ke "hari ini"/"besok" di zona yang SAMA.
  function isDueTodayOrTomorrowInTz(b: TrackingBooking): boolean {
    const todayDateStr = formatDateTimeInTz(new Date().toISOString(), timezone).dateStr;
    const dueDateStr = formatDateTimeInTz(b.due_at, timezone).dateStr;
    return dueDateStr === todayDateStr || dueDateStr === addDaysStr(todayDateStr, 1);
  }

  // Centang "Sertakan perkiraan denda" disembunyikan kalau mode tanpa_denda
  // ATAU saran sudah Rp0 ATAU per_jam belum diisi nominalnya (ketiganya
  // bermuara ke suggested_late_fee===0 ATAU needs_manual_input -- disetujui
  // koordinator sebagai cara pengecekan tunggal, bukan tiap zero_reason).
  function isLateFeeApplicable(b: TrackingBooking): boolean {
    if (b.late_fee_mode === 'tanpa_denda') return false;
    if (b.late_fee_hourly?.needs_manual_input) return false;
    return b.suggested_late_fee > 0;
  }

  function handleReminderSent(bookingId: string, kind: 'telat' | 'jadwal_kembali', includeFee: boolean) {
    // Non-blocking (brief eksplisit): window.open() sudah dipanggil di
    // ReminderModal SEBELUM fungsi ini -- kegagalan di sini TIDAK PERNAH
    // mengganggu/membatalkan pesan WA yang sudah/sedang terbuka, cukup
    // diamkan (pola sama restore_sale_item_stock_for_booking).
    logReminder(bookingId, { kind, include_fee: includeFee }).catch(() => {});
  }

  function handlePrintInvoice(b: TrackingBooking) {
    setInvoiceData(
      buildReceiptData(b, businessName, businessAddress, businessLogoUrl, timezone, receiptMapsUrl, business.phone, business.receipt_footer_note),
    );
  }

  // Review -c1 (tahap 4, poin 1a): precheck LANGSUNG dari DB tepat
  // sebelum membuka modal prefill — daftar di layar bisa basi (polling
  // 60 detik, atau staff lain di perangkat lain sudah memproses duluan).
  async function handleOpenConfirm(r: BookingRequest) {
    setConfirmPrecheckError(null);
    const check = await checkStillConfirmable(r.id);
    if (!check.ok) {
      setConfirmPrecheckError(check.reason);
      await refreshPendingRequests();
      return;
    }
    setConfirmPrefillTarget(r);
  }

  // Dipanggil dari onSaved NewBookingModal SETELAH booking baru benar-benar
  // tersimpan server-side (stok sudah ditahan di titik ini) — confirm_
  // booking_request tinggal menautkan baris booking_requests ke booking
  // itu. Kalau RPC ini gagal (pesanan sudah diproses staff lain / sempat
  // kedaluwarsa persis di jendela waktu ini, lihat review -c1 poin 1),
  // booking yang sudah terlanjur dibuat itu JADI YATIM — ditangani lewat
  // orphanBooking state di bawah, BUKAN dibiarkan diam begitu saja.
  async function handleBookingSavedForRequest(bookingId: string) {
    const target = confirmPrefillTarget;
    setConfirmPrefillTarget(null);
    if (!target) return;

    const { error: err } = await confirmWithBooking(target.id, bookingId);
    if (err) {
      setOrphanBooking({ bookingId, customerName: target.customer_name });
      setActionError(
        `Transaksi untuk ${target.customer_name} sudah tersimpan, TAPI gagal menautkan ke pesanan online (${err}). ` +
          'Transaksinya tetap valid, tapi pesanan online ini belum tertandai selesai — batalkan transaksi ini kalau tidak jadi dipakai, atau hubungi dukungan.',
      );
    }
    refresh();
    refreshPendingRequests();
  }

  // Brief 12 Nov 2026: halaman status sekarang satu jalur di bawah Etalase
  // (toko.sewalog.com/{slug}/pesanan/{token}). publicPageSlug null untuk
  // karyawan di business tanpa Etalase disetel (RPC get_public_page_slug,
  // migration 059, tetap mengembalikan null kalau Etalase memang belum
  // pernah dibuat) -- jatuh balik ke format lama, tetap benar lewat
  // redirect 301 di backend (routes/etalase.ts).
  function buildStatusLink(token: string) {
    if (publicPageSlug) return `${TOKO_BASE_URL}/${publicPageSlug}/pesanan/${token}`;
    return `${API_BASE_URL}/pesanan/${token}`;
  }

  async function handleRejectSubmit() {
    if (!rejectTarget) return;
    setRejectSubmitting(true);
    const { error: err } = await rejectRequest(rejectTarget.id, rejectReason.trim());
    setRejectSubmitting(false);
    if (err) {
      setActionError(err);
      return;
    }
    setRejectedForWA({ request: rejectTarget, reason: rejectReason.trim() });
    setRejectTarget(null);
    setRejectReason('');
  }

  // Review -c1 (poin 3): WA ke pelanggan tersedia di 3 titik — baris
  // daftar (hubungi langsung), dan setelah Tolak (kabari alasannya +
  // link status). Pesan selalu menyertakan link status (buildStatusLink)
  // supaya pelanggan bisa cek ulang tanpa nanya lagi.
  function handleContactRequestWA(r: BookingRequest) {
    const text = `Halo ${r.customer_name}, terkait pesanan online Anda untuk ${r.start_date} s/d ${r.end_date} di ${businessName}.`;
    window.open(getWhatsAppShareUrl(r.customer_phone, text), '_blank');
  }

  function handleRejectedWA() {
    if (!rejectedForWA) return;
    const { request, reason } = rejectedForWA;
    const text =
      `Halo ${request.customer_name}, mohon maaf pesanan online Anda di ${businessName} untuk ${request.start_date} s/d ${request.end_date} ` +
      `tidak bisa kami proses${reason ? ` (${reason})` : ''}. Cek detail: ${buildStatusLink(request.confirmation_token)}`;
    window.open(getWhatsAppShareUrl(request.customer_phone, text), '_blank');
  }

  return (
    <div className="space-y-6">
      {orphanBooking && (
        <div className="bg-[#FAF0EE] border border-[#A8412E]/40 rounded-2xl p-4 space-y-2">
          <p className="text-sm font-bold text-[#A8412E]">Transaksi tersimpan, tapi gagal ditautkan ke pesanan online</p>
          <p className="text-xs text-[#6E6853]">
            Transaksi untuk {orphanBooking.customerName} sudah tersimpan dan stok sudah ditahan — tapi gagal menandai
            pesanan online-nya selesai. Kalau transaksi ini memang jadi dipakai, biarkan saja (cari manual di daftar di
            bawah). Kalau TIDAK jadi, batalkan supaya stoknya lepas lagi:
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => runAction(() => cancelBooking(orphanBooking.bookingId)).then(() => setOrphanBooking(null))}
              className="px-3 py-2 rounded-xl bg-[#A8412E] hover:bg-[#8D3524] text-white font-bold text-xs transition"
            >
              Batalkan transaksi barusan
            </button>
            <button
              onClick={() => setOrphanBooking(null)}
              className="px-3 py-2 rounded-xl border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] font-semibold text-xs transition"
            >
              Biarkan, ini valid
            </button>
          </div>
        </div>
      )}

      {rejectedForWA && (
        <div className="bg-[#F9EFE7] border border-[#A65C2A]/40 rounded-2xl p-4 flex items-center justify-between gap-3">
          <p className="text-xs text-[#A65C2A] font-semibold">Pesanan {rejectedForWA.request.customer_name} ditolak.</p>
          <div className="flex gap-2 shrink-0">
            <button
              onClick={handleRejectedWA}
              className="px-3 py-2 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-xs transition"
            >
              Kabari pelanggan di WA
            </button>
            <button onClick={() => setRejectedForWA(null)} className="px-2 text-[#6E6853] text-xs">
              Tutup
            </button>
          </div>
        </div>
      )}

      {confirmPrecheckError && (
        <p className="text-xs font-semibold text-[#A8412E] bg-[#FAF0EE] border border-[#A8412E]/30 rounded-lg p-2.5">
          {confirmPrecheckError}
        </p>
      )}

      <PushNotificationCard push={push} onNavigateToGuide={onNavigateToGuide} />

      {!pendingLoading && pendingRequests.length > 0 && (
        <div className="bg-[#F9EFE7] rounded-2xl border border-[#A65C2A]/40 shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-[#A65C2A]/30">
            <h3 className="font-bold text-[#A65C2A] text-sm">Pesanan masuk ({pendingRequests.length})</h3>
          </div>
          <div className="divide-y divide-[#A65C2A]/20">
            {pendingRequests.map((r) => (
              <div key={r.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="font-bold text-[#26302B] text-sm truncate">{r.customer_name}</p>
                      {/* Kode pendek (migration 051) — 6 karakter pertama
                          booking_requests.id, dihitung ulang di sini dari
                          r.id yang sudah ada (bukan field backend baru) —
                          SAMA PERSIS rumus order_code di
                          get_booking_request_status (etalase.ts), supaya
                          pelanggan & vendor bisa saling cocokkan kalau
                          pelanggan menghubungi admin yang berbeda dari
                          yang pertama ditunjukkan. */}
                      <span className="shrink-0 text-[10px] font-mono font-bold text-[#A65C2A] bg-[#F9EFE7] border border-[#A65C2A]/30 rounded px-1.5 py-0.5">
                        {r.id.slice(0, 6).toUpperCase()}
                      </span>
                    </div>
                    <p className="text-xs text-[#6E6853] truncate">
                      {/* Paket Alat Tahap 2 -- grup ber-bundle_instance_id
                          sama tampil "Paket X ×N" + rincian, bukan
                          komponen lepas (brief bagian D), reuse
                          groupReceiptItemsByBundle() yang sudah ada. */}
                      {(() => {
                        // Varian/ukuran/warna (brief 24 Des 2026) -- live dari
                        // katalog (r.items sudah membawanya, lihat
                        // useBookingRequests.ts). groupReceiptItemsByBundle()
                        // tidak membawa field ini (tipe ReceiptItem generik),
                        // jadi dicocokkan balik lewat cursor posisi: tiap grup
                        // TANPA bundle selalu berisi SATU item dan grup
                        // mengonsumsi r.items berurutan tanpa diacak, jadi
                        // cursor bisa dipercaya (bukan dicocokkan lewat nama,
                        // yang akan keliru kalau dua alat beda varian punya
                        // nama sama -- justru skenario fitur ini).
                        const groups = groupReceiptItemsByBundle(
                          r.items.map((i) => ({
                            name: i.name,
                            quantity: i.quantity,
                            price_per_day: 0,
                            bundle_instance_id: i.bundle_instance_id,
                            bundle_name: i.bundle_name,
                            bundle_quantity: i.bundle_quantity,
                          })),
                        );
                        let cursor = 0;
                        return groups
                          .map((group) => {
                            const groupStart = cursor;
                            cursor += group.items.length;
                            if (group.bundleName) {
                              return `Paket ${group.bundleName}${group.bundleQuantity && group.bundleQuantity > 1 ? ` ×${group.bundleQuantity}` : ''}`;
                            }
                            return group.items
                              .map((i, idx) => {
                                const source = r.items[groupStart + idx];
                                const detail = source ? formatItemDetails(source.variant, source.size, source.color) : '';
                                return `${i.name}${detail ? ` (${detail})` : ''} ×${i.quantity}`;
                              })
                              .join(', ');
                          })
                          .join(', ');
                      })()}
                    </p>
                    {/* Barang Jual di Pesanan Online (migration 089) --
                        baris terpisah, TIDAK dirender sama sekali kalau
                        tidak ada barang jual di pesanan ini (regresi). */}
                    {r.sale_items.length > 0 && (
                      <p className="text-xs text-[#6E6853] truncate">
                        🛒 {r.sale_items.map((s) => `${s.name} ×${s.quantity}`).join(', ')}
                      </p>
                    )}
                    <p className="text-xs text-[#6E6853]">
                      {formatDateIndo(r.start_date)} s/d {formatDateIndo(r.end_date)} · {formatIDR(r.estimated_price)}
                    </p>
                    {r.payment_method && (
                      <p className="text-xs text-[#6E6853]">Rencana bayar: {PAYMENT_PLAN_LABEL[r.payment_method]}</p>
                    )}
                    {r.note && <p className="text-xs text-[#6E6853] italic">"{r.note}"</p>}
                  </div>
                  <button
                    onClick={() => handleContactRequestWA(r)}
                    title={r.customer_phone}
                    className="shrink-0 flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[#DBD5C1] bg-white text-[#2B4739] text-xs font-bold hover:bg-[#F1EEE2] transition"
                  >
                    <Phone className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleOpenConfirm(r)}
                    disabled={!writable}
                    title={!writable ? 'Masa aktif langganan sudah habis — hubungi Sewalog untuk memperpanjang.' : undefined}
                    className="flex-1 px-3 py-2 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-xs transition disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-[#2B4739]"
                  >
                    Konfirmasi
                  </button>
                  <button
                    onClick={() => setRejectTarget(r)}
                    className="flex-1 px-3 py-2 rounded-xl border border-[#A8412E]/40 text-[#A8412E] hover:bg-[#FAF0EE] font-bold text-xs transition"
                  >
                    Tolak
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <button onClick={toggleOldRequests} className="text-xs font-semibold text-[#6E6853] hover:text-[#2B4739] underline">
        {showOldRequests ? 'Sembunyikan pesanan lama' : 'Lihat pesanan lama'}
      </button>
      {showOldRequests && (
        <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] divide-y divide-[#DBD5C1]">
          {(oldRequests ?? []).length === 0 ? (
            <p className="p-4 text-xs text-[#6E6853]">Belum ada pesanan ditolak/kedaluwarsa.</p>
          ) : (
            (oldRequests ?? []).map((r) => (
              <div key={r.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                <span className="text-[#26302B]">
                  {r.customer_name} — {formatDateIndo(r.start_date)}
                </span>
                <span className={`font-bold ${r.status === 'ditolak' ? 'text-[#A8412E]' : 'text-[#6E6853]'}`}>
                  {r.status === 'ditolak' ? 'Ditolak' : 'Kedaluwarsa'}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Order Jasa (laundry & reparasi, brief Gelombang 3, migration
          085) -- bagian ini CUMA muncul kalau ada order aktif, rental
          tanpa order jasa sama sekali tampil persis seperti sebelumnya. */}
      {!serviceOrdersLoading && serviceOrders.length > 0 && (
        <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B] text-sm">Order Jasa ({serviceOrders.length})</h3>
          </div>
          <div className="divide-y divide-[#DBD5C1]">
            {serviceOrders.map((o) => {
              const isOverdue = o.workStatus === 'dikerjakan' && o.dueDate < formatDateTimeInTz(new Date().toISOString(), timezone).dateStr;
              const waNumber = o.customerPhone;
              const kabariText =
                o.workStatus === 'dikerjakan'
                  ? `Halo ${o.customerName || ''}, update untuk ${o.saleNumber}: ${o.lines
                      .map((l) => `${l.name} (${l.quantity}x)`)
                      .join(', ')} — perkiraan biaya ${formatIDR(o.totalPrice)}. Lanjut dikerjakan?`
                  : `Halo ${o.customerName || ''}, ${o.saleNumber} sudah selesai, silakan diambil.`;
              return (
                <div key={o.serviceOrderId} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-[#26302B] text-sm truncate">
                        {o.customerName || 'Pembeli umum'} · {o.saleNumber}
                      </p>
                      <p className="text-xs text-[#6E6853]">
                        {o.lines.map((l) => `${l.name} (${l.quantity}x)`).join(', ')}
                      </p>
                      {o.workStatus === 'dikerjakan' ? (
                        <p className={`text-xs font-semibold ${isOverdue ? 'text-[#A8412E]' : 'text-[#6E6853]'}`}>
                          Janji selesai: {formatDateIndo(o.dueDate)}
                          {o.dueTime ? ` ${o.dueTime}` : ''}
                        </p>
                      ) : (
                        <p className="text-xs font-semibold text-[#2B4739]">Siap diambil</p>
                      )}
                      {o.itemNote && <p className="text-xs text-[#6E6853] italic">"{o.itemNote}"</p>}
                      <p className="text-xs text-[#6E6853]">
                        Total {formatIDR(o.totalPrice)} · {o.remaining > 0 ? `Sisa ${formatIDR(o.remaining)}` : o.remaining < 0 ? `Lebih Bayar ${formatIDR(-o.remaining)}` : 'Lunas'}
                      </p>
                    </div>
                  </div>
                  {o.workStatus === 'dikerjakan' && (
                    <div className="space-y-1">
                      {o.lines
                        .filter((l) => l.isService)
                        .map((l) => (
                          <button
                            key={l.lineId}
                            type="button"
                            onClick={() => setPriceEditTarget(l)}
                            className="text-[11px] text-[#2B4739] underline"
                          >
                            Ubah harga {l.name} ({formatIDR(l.priceAtSale)})
                          </button>
                        ))}
                    </div>
                  )}
                  <div className="flex gap-2 flex-wrap">
                    {waNumber && (
                      <button
                        onClick={() => window.open(getWhatsAppShareUrl(waNumber, kabariText), '_blank')}
                        className="px-3 py-1.5 rounded-lg border border-[#2B4739] text-[#2B4739] font-bold text-xs"
                      >
                        Kabari via WA
                      </button>
                    )}
                    {o.workStatus === 'dikerjakan' && (
                      <button
                        onClick={() => runAction(() => advanceServiceOrder(o.serviceOrderId, 'siap_diambil', null))}
                        className="px-3 py-1.5 rounded-lg bg-[#2B4739] text-white font-bold text-xs"
                      >
                        Tandai Selesai
                      </button>
                    )}
                    {o.workStatus === 'siap_diambil' && (
                      <button
                        onClick={() => {
                          if (o.remaining !== 0) setPickupPaymentTarget(o);
                          else runAction(() => advanceServiceOrder(o.serviceOrderId, 'diambil', null));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#2B4739] text-white font-bold text-xs"
                      >
                        Sudah Diambil
                      </button>
                    )}
                    <button
                      onClick={() => setVoidServiceOrderTarget(o)}
                      className="px-3 py-1.5 rounded-lg border border-[#A8412E] text-[#A8412E] font-bold text-xs"
                    >
                      Batalkan
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Cara hitung denda telat (migration 063) -- label stat & filter
          ikut setting LIVE business (lateFeeMode dari atas), BUKAN
          campuran snapshot tiap transaksi (satu angka agregat tidak
          masuk akal berubah per baris) -- keputusan koordinator 15 Nov
          2026. Badge per kartu tetap ikut snapshot transaksi itu sendiri. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* Urutan kartu (brief 1 Jan 2027, keputusan Andi): Transaksi Aktif
            jadi pembuka, lalu Terlambat + Tunggakan Denda berdampingan
            (uang/aksi), Jaminan Ditahan jadi info paling akhir (dilihat
            saat kembali) -- di HP (grid 2x2) baris atas otomatis jadi
            Transaksi Aktif + Sewa Terlambat/Belum Kembali. Isi/warna/label
            tiap kartu TIDAK berubah, cuma posisi render. */}
        <StatCard
          label="Transaksi Aktif"
          value={bookings.length}
          color="primary"
          icon={Clock}
          sub={
            <>
              {totalActive} disewa
              <br />
              {totalPendingPickup} siap diambil
            </>
          }
        />
        {lateFeeMode === 'tanpa_denda' ? (
          <StatCard label="Belum Kembali" value={totalOverdue} color="warning" icon={AlertOctagon} sub="Lewat batas kembali" />
        ) : (
          <StatCard label="Sewa Terlambat" value={totalOverdue} color="danger" icon={AlertOctagon} sub="Perlu tindakan denda" />
        )}
        <StatCard label="Tunggakan Denda" value={formatIDR(totalUnpaidFines)} color="neutral" icon={DollarSign} sub="Total tercatat" isText />
        <StatCard
          label="Jaminan Ditahan"
          value={totalRetained}
          color="warning"
          icon={ShieldAlert}
          sub={totalRetainedMoney > 0 ? `KTP / SIM / STNK / Uang · Uang dipegang: ${formatIDR(totalRetainedMoney)}` : 'KTP / SIM / STNK / Uang'}
        />
      </div>

      <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <ScrollableRow className="sm:w-auto">
            <FilterButton label={`Semua (${bookings.length})`} active={statusFilter === 'all'} onClick={() => setStatusFilter('all')} />
            <FilterButton
              label={`${lateFeeMode === 'tanpa_denda' ? 'Belum Kembali' : 'Terlambat'} (${bookings.filter((b) => b.is_overdue).length})`}
              active={statusFilter === 'overdue'}
              onClick={() => setStatusFilter('overdue')}
              tone={lateFeeMode === 'tanpa_denda' ? 'warning' : 'danger'}
            />
            <FilterButton
              label={`Sedang Disewa (${bookings.filter((b) => !b.is_pending_pickup).length})`}
              active={statusFilter === 'active'}
              onClick={() => setStatusFilter('active')}
              tone="primary"
            />
            <FilterButton
              label={`Siap Diambil (${bookings.filter((b) => b.is_pending_pickup).length})`}
              active={statusFilter === 'pending_pickup'}
              onClick={() => setStatusFilter('pending_pickup')}
              tone="warning"
            />
          </ScrollableRow>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            {/* Pilihan Urutan Transaksi Aktif (brief 7 Des 2026) -- per
                perangkat, tidak mempengaruhi filter status di atas. */}
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as ActiveBookingSortMode)}
              className="w-full sm:w-auto min-w-0 px-2.5 py-1.5 text-xs rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              aria-label="Urutan transaksi aktif"
            >
              <option value="kembali">Urutkan: Kembali terdekat</option>
              <option value="mulai">Urutkan: Mulai Sewa terdekat</option>
              <option value="terbaru">Urutkan: Terbaru dicatat</option>
            </select>
            <input
              type="text"
              placeholder="Cari nama / kode booking..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full sm:w-64 min-w-0 px-3 py-1.5 text-xs rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
          </div>
        </div>
        <p className="text-[11px] text-[#6E6853]">Toleransi telat vendor: {toleranceHours} jam.</p>
      </div>

      {actionError && (
        <p className="text-xs font-semibold text-[#A8412E] bg-[#FAF0EE] border border-[#A8412E]/30 rounded-lg p-2.5">
          {actionError}
        </p>
      )}

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="bg-[#FBFAF4] rounded-2xl p-8 border border-[#DBD5C1] text-center text-[#6E6853] text-sm">
            Tidak ada transaksi pada filter ini.
          </div>
        ) : (
          groupedBookings.map((group, groupIdx) => (
            // Judul seksi (brief 7 Des 2026) -- key pakai index grup
            // (judul bisa kosong untuk mode "Terbaru dicatat", bukan
            // identifier unik). group.title === '' (mode terbaru) tidak
            // merender judul apa pun (regresi aman terhadap tampilan lama).
            <div key={groupIdx} className="space-y-4">
              {group.title && (
                <h3 className="text-[11px] font-bold text-[#6E6853] tracking-wide px-1">{group.title}</h3>
              )}
              {group.bookings.map((b) => (
                <BookingCard
                  key={b.id}
                  session={session}
                  booking={b}
                  onShareWA={() => handleShareWA(b)}
                  onPrintInvoice={() => handlePrintInvoice(b)}
                  onPickup={() => setPickupTarget(b)}
                  onAddFine={() => setFineTarget(b)}
                  onReturn={() => setReturnTarget(b)}
                  onCancel={() => setCancelTarget(b)}
                  onReschedule={() => setRescheduleTarget({ booking: b, mode: b.is_pending_pickup ? 'ubah_jadwal' : 'perpanjang' })}
                  onUbahAlat={() => setUbahAlatTarget(b)}
                  onCatatPembayaran={() => setPaymentTarget(b)}
                  onAddExtraCharge={() => setExtraChargeTarget(b)}
                  onEditNote={() => setNoteTarget(b)}
                  onEditCustomerPhoto={() => setCustomerPhotoTarget(b)}
                  onDeleteExtraCharge={(chargeId) => runAction(() => deleteExtraCharge(chargeId))}
                  onReminder={(kind) => setReminderTarget({ booking: b, kind })}
                  showReminderJadwalKembali={isDueTodayOrTomorrowInTz(b)}
                  rescheduleDeadlineDays={rescheduleDeadlineDays}
                />
              ))}
            </div>
          ))
        )}
      </div>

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

      {customerPhotoTarget && (
        <CustomerPhotoEditModal
          isOpen
          onClose={() => setCustomerPhotoTarget(null)}
          session={session}
          businessId={business.id}
          bookingId={customerPhotoTarget.id}
          bookingNumber={customerPhotoTarget.booking_number ?? ''}
          hasExistingPhoto={customerPhotoTarget.has_customer_photo}
          updateCustomerPhoto={updateCustomerPhoto}
          onSaved={async () => {
            invalidateCachedCustomerPhotoUrl(customerPhotoTarget.id);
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
                paymentTarget.extra_charges.filter((c) => !c.deleted_at).reduce((sum, c) => sum + c.amount, 0),
              )
            : 0
        }
        mode={
          paymentTarget &&
          computeRemainingBalance(
            paymentTarget.total_price,
            paymentTarget.penalties.reduce((sum, p) => sum + p.amount, 0),
            paymentTarget.dp_paid,
            paymentTarget.extra_charges.filter((c) => !c.deleted_at).reduce((sum, c) => sum + c.amount, 0),
          ) < 0
            ? 'refund'
            : 'bayar'
        }
        defaultMethod={paymentTarget?.payment_plan ?? null}
        onSubmit={(body) => addPayment(paymentTarget!.id, body)}
      />

      <ExtraChargeModal
        isOpen={extraChargeTarget !== null}
        onClose={() => setExtraChargeTarget(null)}
        onSubmit={(body) => addExtraCharge(extraChargeTarget!.id, body)}
      />

      <UbahAlatModal
        isOpen={ubahAlatTarget !== null}
        onClose={() => setUbahAlatTarget(null)}
        booking={ubahAlatTarget}
        businessId={business.id}
        updateBookingItems={updateBookingItems}
        businessName={businessName}
        businessAddress={businessAddress}
        businessLogoUrl={businessLogoUrl}
        receiptMapsUrl={receiptMapsUrl}
        receiptFooterNote={business.receipt_footer_note}
        onDone={() => {
          setUbahAlatTarget(null);
          refresh();
        }}
      />

      <PickupConfirmModal
        isOpen={pickupTarget !== null}
        onClose={() => setPickupTarget(null)}
        booking={pickupTarget}
        session={session}
        businessId={business.id}
        pickupBooking={pickupBooking}
        onDone={() => {
          setPickupTarget(null);
          refresh();
        }}
      />

      <RescheduleModal
        isOpen={rescheduleTarget !== null}
        onClose={() => setRescheduleTarget(null)}
        booking={rescheduleTarget?.booking ?? null}
        mode={rescheduleTarget?.mode ?? 'ubah_jadwal'}
        rescheduleDeadlineDays={rescheduleDeadlineDays}
        rescheduleBooking={rescheduleBooking}
        extendBooking={extendBooking}
        businessName={businessName}
        businessAddress={businessAddress}
        businessLogoUrl={businessLogoUrl}
        receiptMapsUrl={receiptMapsUrl}
        receiptFooterNote={business.receipt_footer_note}
        onDone={() => {
          setRescheduleTarget(null);
          refresh();
        }}
      />

      <ReminderModal
        isOpen={reminderTarget !== null}
        onClose={() => setReminderTarget(null)}
        kind={reminderTarget?.kind ?? 'telat'}
        customerName={reminderTarget?.booking.customer?.name ?? ''}
        customerPhone={reminderTarget?.booking.customer?.phone ?? ''}
        businessName={businessName}
        items={reminderTarget?.booking.items ?? []}
        dueAt={reminderTarget?.booking.due_at ?? ''}
        timezone={timezone}
        lateFeeApplicable={reminderTarget ? isLateFeeApplicable(reminderTarget.booking) : false}
        suggestedLateFee={reminderTarget?.booking.suggested_late_fee ?? 0}
        onSent={(includeFee) => {
          if (reminderTarget) handleReminderSent(reminderTarget.booking.id, reminderTarget.kind, includeFee);
        }}
      />

      <ServiceOrderPriceEditModal
        line={priceEditTarget}
        onClose={() => setPriceEditTarget(null)}
        onSave={async (newPrice, reason) => {
          const { error: err } = await updateLinePrice(priceEditTarget!.lineId, newPrice, reason);
          if (err) throw new Error(err);
        }}
      />

      <ServiceOrderPickupPaymentModal
        order={pickupPaymentTarget}
        onClose={() => setPickupPaymentTarget(null)}
        onConfirm={async (method) => {
          const { error: err } = await advanceServiceOrder(pickupPaymentTarget!.serviceOrderId, 'diambil', method);
          if (err) throw new Error(err);
        }}
      />

      <ServiceOrderCancelModal
        order={voidServiceOrderTarget}
        onClose={() => setVoidServiceOrderTarget(null)}
        onConfirm={async (reason, refundKind, refundAmount) => {
          const { error: err } = await cancelOrder(voidServiceOrderTarget!.saleId, reason, refundKind, refundAmount);
          if (err) throw new Error(err);
        }}
      />

      <ReturnModal
        isOpen={returnTarget !== null}
        onClose={() => setReturnTarget(null)}
        booking={returnTarget}
        businessName={businessName}
        session={session}
        onDone={() => {
          setReturnTarget(null);
          refresh();
        }}
      />

      <AddFineModal
        isOpen={fineTarget !== null}
        onClose={() => setFineTarget(null)}
        booking={fineTarget}
        session={session}
        onSaved={() => {
          setFineTarget(null);
          refresh();
        }}
      />

      <CancelSettlementModal
        booking={cancelTarget}
        role={role}
        businessName={businessName}
        onCancel={cancelBooking}
        onSettle={settleCancellation}
        onClose={() => setCancelTarget(null)}
      />

      <InvoiceModal isOpen={invoiceData !== null} onClose={() => setInvoiceData(null)} data={invoiceData} />

      {confirmPrefillTarget && (
        <NewBookingModal
          isOpen={true}
          onClose={() => setConfirmPrefillTarget(null)}
          session={session}
          business={business}
          requestPrefill={{
            customerName: confirmPrefillTarget.customer_name,
            customerPhone: confirmPrefillTarget.customer_phone,
            startDate: confirmPrefillTarget.start_date,
            endDate: confirmPrefillTarget.end_date,
            items: confirmPrefillTarget.items.map((i) => ({
              itemId: i.item_id,
              quantity: i.quantity,
              bundleId: i.bundle_id,
              bundleInstanceId: i.bundle_instance_id,
              bundleName: i.bundle_name,
              bundleQuantity: i.bundle_quantity,
            })),
            estimatedPrice: confirmPrefillTarget.estimated_price,
            paymentPlan: confirmPrefillTarget.payment_method,
            saleItems: confirmPrefillTarget.sale_items
              .filter((s) => s.sale_item_id)
              .map((s) => ({ saleItemId: s.sale_item_id as string, quantity: s.quantity })),
            note: confirmPrefillTarget.note,
          }}
          onSaved={handleBookingSavedForRequest}
          writable={writable}
        />
      )}

      {rejectTarget && (
        <ModalBackdrop>
          <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden p-5 space-y-3">
            <h3 className="font-bold text-[#26302B] text-base">Tolak pesanan {rejectTarget.customer_name}?</h3>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Alasan (opsional, akan terlihat pelanggan)"
              rows={3}
              className="w-full px-3 py-2 text-sm rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  setRejectTarget(null);
                  setRejectReason('');
                }}
                disabled={rejectSubmitting}
                className="px-4 py-2 rounded-xl border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] font-semibold text-xs transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                onClick={handleRejectSubmit}
                disabled={rejectSubmitting}
                className="px-4 py-2 rounded-xl bg-[#A8412E] hover:bg-[#8D3524] text-white font-bold text-xs shadow-sm transition disabled:opacity-60"
              >
                {rejectSubmitting ? 'Memproses...' : 'Tolak'}
              </button>
            </div>
          </ModalPanel>
        </ModalBackdrop>
      )}
    </div>
  );
}

// DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- dua
// langkah: (1) konfirmasi Batalkan seperti sekarang (tanpa alasan --
// TrackingScreen cuma menjangkau status dipesan/aktif, alasan wajib
// hanya untuk pembatalan status tertutup lewat VoidModal Riwayat), (2)
// KALAU ada pembayaran tercatat, tawarkan 3 pilihan penyelesaian atau
// "Lewati" (tetap bisa diselesaikan belakangan dari Riwayat). Opsi
// kembalikan (owner-only, uang sungguhan berpindah) disembunyikan untuk
// karyawan -- bukan cuma mengandalkan pesan error RPC.
function CancelSettlementModal({
  booking,
  role,
  businessName,
  onCancel,
  onSettle,
  onClose,
}: {
  booking: TrackingBooking | null;
  role: MemberRole | null;
  businessName: string;
  onCancel: (bookingId: string, reason?: string | null) => Promise<{ error: string | null }>;
  onSettle: (
    bookingId: string,
    body: { choice: 'refund_full' | 'refund_partial' | 'forfeit'; amount?: number; reason?: string },
  ) => Promise<{ error: string | null }>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'confirm' | 'settle' | 'done'>('confirm');
  const [choice, setChoice] = useState<'refund_full' | 'refund_partial' | 'forfeit' | null>(null);
  const [partialAmount, setPartialAmount] = useState('');
  const [settleReason, setSettleReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finalForfeitAmount, setFinalForfeitAmount] = useState(0);

  useEffect(() => {
    if (booking) {
      setStep('confirm');
      setChoice(null);
      setPartialAmount('');
      setSettleReason('');
      setError(null);
      setFinalForfeitAmount(0);
    }
  }, [booking]);

  if (!booking) return null;
  const dpPaid = booking.dp_paid;
  const isOwner = role === 'owner';

  async function handleCancel() {
    setSaving(true);
    setError(null);
    const { error: err } = await onCancel(booking!.id);
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    if (dpPaid > 0) {
      setStep('settle');
    } else {
      onClose();
    }
  }

  async function handleSettle() {
    if (!choice) {
      setError('Pilih salah satu penyelesaian, atau tekan Lewati.');
      return;
    }
    if (choice === 'refund_partial' && (!Number(partialAmount) || Number(partialAmount) <= 0)) {
      setError('Nominal pengembalian harus lebih dari 0.');
      return;
    }
    if (choice === 'forfeit' && !settleReason.trim()) {
      setError('Alasan wajib diisi untuk DP hangus.');
      return;
    }
    const remainder = choice === 'refund_partial' ? Math.max(0, dpPaid - Number(partialAmount)) : choice === 'forfeit' ? dpPaid : 0;
    if (choice === 'refund_partial' && remainder > 0 && !settleReason.trim()) {
      setError('Alasan wajib diisi untuk sisa yang hangus.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await onSettle(booking!.id, {
      choice,
      ...(choice === 'refund_partial' ? { amount: Number(partialAmount) } : {}),
      ...(settleReason.trim() ? { reason: settleReason.trim() } : {}),
    });
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    setFinalForfeitAmount(remainder);
    setStep('done');
  }

  const waText = buildCancellationMessage({
    customerName: booking.customer?.name ?? 'Pelanggan',
    businessName,
    cancelForfeitAmount: finalForfeitAmount,
  });

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="p-5 space-y-3">
          {step === 'confirm' && (
            <>
              <h3 className="font-bold text-[#26302B]">Batalkan Transaksi?</h3>
              <p className="text-sm text-[#6E6853]">
                Transaksi {booking.customer?.name ?? 'ini'} akan dibatalkan. Jaminan yang ditahan otomatis dilepas.
              </p>
              {error && <p className="text-xs font-semibold text-[#A8412E] bg-[#A8412E]/10 p-2 rounded-lg">{error}</p>}
              <div className="flex gap-2 pt-1">
                <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-sm">
                  Batal
                </button>
                <button
                  onClick={handleCancel}
                  disabled={saving}
                  className="flex-1 px-4 py-2 rounded-xl bg-[#A8412E] text-white font-bold text-sm disabled:opacity-60"
                >
                  {saving ? 'Membatalkan...' : 'Batalkan'}
                </button>
              </div>
            </>
          )}

          {step === 'settle' && (
            <>
              <h3 className="font-bold text-[#26302B]">Transaksi Dibatalkan</h3>
              <p className="text-sm text-[#6E6853]">
                Uang yang sudah dibayar <strong className="text-[#26302B]">{formatIDR(dpPaid)}</strong> -- apa yang terjadi dengan
                pembayaran ini?
              </p>
              {error && <p className="text-xs font-semibold text-[#A8412E] bg-[#A8412E]/10 p-2 rounded-lg">{error}</p>}
              <div className="space-y-2">
                {isOwner && (
                  <label className="flex items-center gap-2 text-sm text-[#26302B]">
                    <input type="radio" checked={choice === 'refund_full'} onChange={() => setChoice('refund_full')} />
                    Kembalikan semua ({formatIDR(dpPaid)})
                  </label>
                )}
                {isOwner && (
                  <label className="flex items-center gap-2 text-sm text-[#26302B]">
                    <input type="radio" checked={choice === 'refund_partial'} onChange={() => setChoice('refund_partial')} />
                    Kembalikan sebagian
                  </label>
                )}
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
                <label className="flex items-center gap-2 text-sm text-[#26302B]">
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
                      className="w-full px-3 py-2 text-sm rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                    />
                  </div>
                )}
              </div>
              <div className="flex gap-2 pt-1">
                <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-sm">
                  Lewati
                </button>
                <button
                  onClick={handleSettle}
                  disabled={saving}
                  className="flex-1 px-4 py-2 rounded-xl bg-[#2B4739] text-white font-bold text-sm disabled:opacity-60"
                >
                  {saving ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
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
                  className="block w-full text-center px-4 py-2 rounded-xl border border-[#2B4739] text-[#2B4739] font-bold text-sm"
                >
                  Kirim info pembatalan via WA
                </a>
              )}
              <button onClick={onClose} className="w-full px-4 py-2 rounded-xl bg-[#2B4739] text-white font-bold text-sm">
                Tutup
              </button>
            </>
          )}
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

// Biaya Lain (Bagian A Gelombang 3, migration 087) -- tombol "+ Biaya
// lain" di kartu Transaksi Aktif. Preset nama cepat sesuai brief, bebas
// diketik manual juga.
const EXTRA_CHARGE_NAME_PRESETS = ['Ongkir antar', 'Ongkir jemput', 'Lainnya'];

function ExtraChargeModal({
  isOpen,
  onClose,
  onSubmit,
}: {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (body: { name: string; amount: number }) => Promise<{ error: string | null }>;
}) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setAmount('');
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleSubmit() {
    const amountNum = Number(amount) || 0;
    if (!name.trim()) {
      setError('Nama biaya wajib diisi.');
      return;
    }
    if (amountNum <= 0) {
      setError('Nominal harus lebih dari 0.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await onSubmit({ name: name.trim(), amount: amountNum });
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    onClose();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="p-5 space-y-3">
          <h3 className="font-bold text-[#26302B]">+ Biaya Lain</h3>
          {error && <p className="text-xs font-semibold text-[#A8412E] bg-[#A8412E]/10 p-2 rounded-lg">{error}</p>}
          <div className="flex gap-1.5 flex-wrap">
            {EXTRA_CHARGE_NAME_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setName(preset)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition ${
                  name === preset ? 'bg-[#2B4739] text-white border-[#2B4739]' : 'bg-white text-[#26302B] border-[#DBD5C1]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
          <div>
            <label className="block text-xs text-[#6E6853] mb-1">Nama biaya</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="mis. Ongkir antar"
              className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#6E6853] mb-1">Nominal</label>
            <MoneyInput value={amount} onChange={setAmount} className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]" />
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-sm">
              Batal
            </button>
            <button
              onClick={handleSubmit}
              disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl bg-[#2B4739] text-white font-bold text-sm disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Tambah'}
            </button>
          </div>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

function FilterButton({
  label,
  active,
  onClick,
  tone,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  tone?: 'danger' | 'primary' | 'warning';
}) {
  const activeBg =
    tone === 'danger' ? 'bg-[#A8412E] text-white' : tone === 'primary' ? 'bg-[#2B4739] text-white' : tone === 'warning' ? 'bg-[#A65C2A] text-white' : 'bg-[#2B4739] text-[#FBFAF4]';
  const inactiveBg =
    tone === 'danger'
      ? 'bg-[#FAF0EE] text-[#A8412E] hover:bg-[#FAF0EE]/80'
      : tone === 'primary'
        ? 'bg-[#E8EFEA] text-[#2B4739] hover:bg-[#E8EFEA]/80'
        : tone === 'warning'
          ? 'bg-[#F9EFE7] text-[#A65C2A] hover:bg-[#F9EFE7]/80'
          : 'bg-[#F1EEE2] text-[#26302B] hover:bg-[#E6E1D2]';

  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 ${active ? activeBg + ' shadow-xs' : inactiveBg}`}
    >
      {label}
    </button>
  );
}

// Notifikasi push: Pesanan Online baru (v1) — research/brief-notifikasi-push-2026-11.md.
// Opt-in PER PERANGKAT (bukan per akun) — anggota yang login di HP dan
// laptop harus mengaktifkan di masing-masing.
function PushNotificationCard({
  push,
  onNavigateToGuide,
}: {
  push: ReturnType<typeof usePushNotifications>;
  onNavigateToGuide: (sectionId: string) => void;
}) {
  // isStandalone/isIos dipakai cuma untuk pilih SATU pesan "izin ditolak" yang
  // paling sesuai (brief 2026-11-11, review -c1 untuk 60dbdde) -- address bar
  // ("ikon gembok") tidak ada kalau Sewalog dibuka sebagai aplikasi terpasang.
  const { isStandalone, isIos } = useInstallPrompt();
  if (push.loading) return null;
  // Env VAPID belum diisi di server — kartu ini tidak ditampilkan sama
  // sekali (bukan ditampilkan disabled), sesuai brief #6.
  if (!push.featureAvailable) return null;

  if (!push.supported) {
    return (
      <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] p-4 text-xs text-[#6E6853]">
        Notifikasi push tidak didukung di browser ini.
      </div>
    );
  }

  if (push.iosNeedsHomeScreen) {
    return (
      <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] p-4 space-y-1">
        <p className="font-bold text-[#26302B] text-sm">Notifikasi Pesanan Online</p>
        <p className="text-xs text-[#6E6853]">
          Di iPhone, notifikasi cuma bisa aktif setelah Sewalog ditambahkan ke Layar Utama: tombol{' '}
          <span className="font-semibold">Bagikan</span> di Safari → <span className="font-semibold">Tambah ke Layar Utama</span> →
          buka Sewalog dari ikon itu, lalu aktifkan notifikasi dari sana.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] p-4 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold text-[#26302B] text-sm">Notifikasi Pesanan Online</p>
          <p className="text-xs text-[#6E6853]">
            {push.subscribed
              ? 'Aktif di perangkat ini — pemberitahuan muncul saat ada pesanan baru dari Etalase Online.'
              : 'Dapat pemberitahuan di perangkat ini saat ada pesanan baru dari Etalase Online, walau Sewalog tidak dibuka.'}
          </p>
        </div>
        {push.subscribed ? (
          <button
            onClick={push.disable}
            disabled={push.disabling}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1E3429]/10 hover:bg-[#1E3429]/20 text-[#2B4739] font-semibold text-xs transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {/* Jeda beberapa detik di HP (lepas langganan di pushManager +
                hapus di server) tanpa umpan balik apa pun -- dilaporkan Andi
                12 Nov 2026 -- spinner + disabled supaya tidak kelihatan diam
                dan tidak bisa diklik dobel. */}
            {push.disabling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {push.disabling ? 'Mematikan...' : 'Matikan'}
          </button>
        ) : (
          <button
            onClick={push.enable}
            disabled={push.enabling}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {/* Browser tidak akan menampilkan dialog izin lagi selama 'denied' --
                klik di sini cuma mengecek ulang Notification.permission (lewat
                push.enable yang sama), bukan mencoba minta izin baru. Label beda
                supaya tidak kelihatan seperti tombol "Aktifkan" yang berfungsi
                normal -- review koordinator (2026-11-11). */}
            {push.enabling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {push.enabling ? 'Mengaktifkan...' : push.permission === 'denied' ? 'Coba Lagi' : 'Aktifkan'}
          </button>
        )}
      </div>
      {push.permission === 'denied' && (
        <p className="text-xs text-[#A8412E]">
          {isStandalone && isIos
            ? 'Izin notifikasi ditolak. Buka Pengaturan HP (bukan di dalam Sewalog) → Notifikasi → Sewalog → Izinkan Notifikasi.'
            : isStandalone
              ? 'Izin notifikasi ditolak. Tekan lama ikon Sewalog di layar utama → Info aplikasi → Notifikasi → Aktifkan.'
              : 'Izin notifikasi ditolak browser. Buka pengaturan situs di browser (ikon gembok di address bar) untuk mengizinkan notifikasi, lalu coba lagi.'}
          {' '}
          <button
            type="button"
            onClick={() => onNavigateToGuide('g-notifikasi-denied')}
            className="underline font-semibold"
          >
            Lihat panduan
          </button>
        </p>
      )}
      {push.retryStillBlocked && (
        <p className="text-xs font-semibold text-[#A8412E]">
          Masih diblokir — izinnya belum berubah. Ikuti langkah di atas dulu, lalu coba lagi.
        </p>
      )}
      {push.error && <p className="text-xs text-[#A8412E]">{push.error}</p>}
      {push.subscribed && (
        <div className="flex items-center gap-2">
          <button
            onClick={push.sendTest}
            disabled={push.testSending}
            className="px-3 py-1.5 rounded-lg border border-[#DBD5C1] text-[#2B4739] font-semibold text-xs disabled:opacity-50"
          >
            {push.testSending ? 'Mengirim...' : 'Kirim notifikasi uji'}
          </button>
          {push.testResult && <p className="text-xs text-[#6E6853]">{push.testResult}</p>}
        </div>
      )}
    </div>
  );
}

// CustomerPhotoThumbnail dipindah ke file terpisah (brief optimasi log
// tahap 2a, 1 Jan 2027, lihat komentar lengkap di
// components/CustomerPhotoThumbnail.tsx) -- sekarang pakai
// IntersectionObserver, tidak lagi minta link untuk SEMUA kartu
// sekaligus saat layar ini dibuka.

function BookingCard({
  session,
  booking: b,
  onShareWA,
  onPrintInvoice,
  onPickup,
  onAddFine,
  onReturn,
  onCancel,
  onReschedule,
  onUbahAlat,
  onCatatPembayaran,
  onAddExtraCharge,
  onEditNote,
  onEditCustomerPhoto,
  onDeleteExtraCharge,
  onReminder,
  showReminderJadwalKembali,
  rescheduleDeadlineDays,
}: {
  session: Session;
  booking: TrackingBooking;
  onShareWA: () => void;
  onPrintInvoice: () => void;
  onPickup: () => void;
  onAddFine: () => void;
  onReturn: () => void;
  onCancel: () => void;
  onReschedule: () => void;
  onUbahAlat: () => void;
  onCatatPembayaran: () => void;
  onAddExtraCharge: () => void;
  onEditNote: () => void;
  onEditCustomerPhoto: () => void;
  onDeleteExtraCharge: (chargeId: string) => void;
  // Ingatkan via WhatsApp (brief 1 Des 2026) -- dua tombol berbeda,
  // gating 'telat' (b.is_overdue) dihitung di sini (sudah ada di data
  // booking), gating 'jadwal_kembali' (hari ini/besok di zona rental)
  // dihitung oleh pemanggil (butuh `timezone` yang tidak dikirim ke
  // komponen ini sebelumnya) dan dilewatkan sebagai boolean siap pakai.
  onReminder: (kind: 'telat' | 'jadwal_kembali') => void;
  showReminderJadwalKembali: boolean;
  rescheduleDeadlineDays: number | null;
}) {
  const lateFines = b.penalties.filter((p) => p.type === 'keterlambatan');
  const otherFines = b.penalties.filter((p) => p.type !== 'keterlambatan');
  const totalFines = b.penalties.reduce((sum, p) => sum + p.amount, 0);
  const activeDeposit = b.deposits.find((d) => d.status === 'ditahan');
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- cuma baris AKTIF
  // (deleted_at null), TERPISAH dari harga sewa (seperti denda).
  const activeExtraCharges = b.extra_charges.filter((c) => !c.deleted_at);
  const extraChargesTotal = activeExtraCharges.reduce((sum, c) => sum + c.amount, 0);
  // Pelunasan (brief 17 Nov 2026) -- sisa tagihan SEKARANG termasuk denda
  // (computeRemainingBalance), tidak lagi cuma total_price-dp_paid.
  // SENGAJA tidak di-clamp ke 0 -- "Lebih Bayar" ditampilkan terpisah di
  // bawah kalau negatif (mis. setelah Ubah Alat mengurangi total setelah
  // sudah dibayar), bukan disamakan dengan LUNAS.
  const remaining = computeRemainingBalance(b.total_price, totalFines, b.dp_paid, extraChargesTotal);
  const [showHistory, setShowHistory] = useState(false);
  const [showReminderHistory, setShowReminderHistory] = useState(false);
  const [showRescheduleHistory, setShowRescheduleHistory] = useState(false);
  const [showItemChangeHistory, setShowItemChangeHistory] = useState(false);

  // Cara hitung denda telat (migration 063): mode 'tanpa_denda' DIPERHALUS
  // (keputusan Andi 15 Nov 2026) -- status DB telat/is_overdue TETAP sama
  // (filter "Terlambat" tetap jalan), cuma tampilannya warning (abu/oranye)
  // bukan merah "TERLAMBAT", supaya tidak kelihatan seperti tagihan denda
  // yang memang tidak dipungut rental ini.
  const lateFeeDisabled = b.late_fee_mode === 'tanpa_denda';
  // Ingatkan via WhatsApp (brief 1 Des 2026) -- tombol HANYA kalau ada
  // nomor WA penyewa, ditambah gating per jenis (telat: b.is_overdue
  // sudah tersedia di data; jadwal_kembali: aktif+belum telat+due hari
  // ini/besok, tanggal due sudah dihitung pemanggil karena butuh timezone
  // yang tidak dikirim ke komponen ini).
  const hasCustomerPhone = !!b.customer?.phone;
  const showReminderTelat = hasCustomerPhone && b.is_overdue;
  const showReminderJadwalKembaliFinal = hasCustomerPhone && !b.is_pending_pickup && !b.is_overdue && showReminderJadwalKembali;
  const lastReminder = b.reminders[0] ?? null;

  let statusBadge = (
    <span className="px-2.5 py-1 rounded-md bg-[#E8EFEA] text-[#2B4739] text-xs font-bold border border-[#2B4739]/30">Sedang Disewa</span>
  );
  if (b.is_overdue && lateFeeDisabled) {
    statusBadge = (
      <span className="px-2.5 py-1 rounded-md bg-[#F9EFE7] text-[#A65C2A] text-xs font-extrabold border border-[#A65C2A]/40 flex items-center gap-1 w-fit">
        <AlertOctagon className="w-3.5 h-3.5" /> LEWAT BATAS KEMBALI {b.hours_late} JAM
      </span>
    );
  } else if (b.is_overdue) {
    statusBadge = (
      <span className="px-2.5 py-1 rounded-md bg-[#A8412E] text-white text-xs font-extrabold border border-[#A8412E] flex items-center gap-1 w-fit">
        <AlertOctagon className="w-3.5 h-3.5" /> TERLAMBAT {b.hours_late} JAM
      </span>
    );
  } else if (b.is_pending_pickup) {
    statusBadge = (
      <span className="px-2.5 py-1 rounded-md bg-[#F9EFE7] text-[#A65C2A] text-xs font-bold border border-[#A65C2A]/30">Siap Diambil</span>
    );
  }

  return (
    <div
      className={`bg-[#FBFAF4] rounded-2xl p-5 border shadow-xs transition ${
        b.is_overdue && lateFeeDisabled
          ? 'border-[#A65C2A]/50 bg-[#F9EFE7]/30'
          : b.is_overdue
            ? 'border-[#A8412E] bg-[#FAF0EE]/30'
            : 'border-[#DBD5C1]'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-[#E6E1D2] gap-2">
        <div className="flex items-center space-x-3">
          <span className="font-mono text-xs font-bold text-[#2B4739] bg-[#E8EFEA] px-2.5 py-1 rounded-md border border-[#2B4739]/20">
            {b.booking_number ?? '-'}
          </span>
        </div>
        {statusBadge}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-4 text-xs">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {b.has_customer_photo && <CustomerPhotoThumbnail session={session} bookingId={b.id} />}
            <h4 className="font-bold text-sm text-[#26302B]">{b.customer?.name}</h4>
          </div>
          {/* Foto menyusul (brief E#30, 2 Jan 2027) -- owner & karyawan
              boleh, terpisah dari dialog Tandai Barang Diambil. */}
          <button type="button" onClick={onEditCustomerPhoto} className="text-[11px] font-bold text-[#2B4739] underline">
            {b.has_customer_photo ? 'Ganti foto' : '+ Tambah foto penyewa'}
          </button>
          {b.customer?.phone && (
            <p className="text-[#6E6853] flex items-center gap-1">
              <Phone className="w-3.5 h-3.5 text-[#2B4739]" />
              <span>{b.customer.phone}</span>
            </p>
          )}
          {b.customer?.address && <p className="text-[#6E6853] italic">{b.customer.address}</p>}

          <div className="p-2.5 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] space-y-1 mt-2">
            <div className="flex justify-between text-[11px]">
              <span className="text-[#6E6853]">Mulai Sewa:</span>
              <strong className="text-[#26302B]">
                {formatDateIndo(b.start_date)}
                {pickedUpBeforeStart(b) && <span className="ml-1 text-[9px] font-normal text-[#A65C2A]">Diambil lebih awal</span>}
              </strong>
            </div>
            <div className="flex justify-between text-[11px]">
              <span className="text-[#6E6853]">Tanggal Kembali:</span>
              <strong className={`font-bold ${b.is_overdue ? 'text-[#A8412E]' : 'text-[#26302B]'}`}>{formatDateIndo(b.end_date)}</strong>
            </div>
            {/* "Diambil" (brief 23 Nov 2026) -- CUMA tampil kalau TANGGAL
                picked_up_at berbeda dari start_date, supaya pengambilan
                tepat waktu/walk-in biasa tetap tampil PERSIS seperti
                sebelum fitur ini ada (regresi). */}
            {b.picked_up_at && pickedUpDateStr(b.picked_up_at) !== b.start_date && (
              <div className="flex justify-between text-[11px]">
                <span className="text-[#6E6853]">Diambil:</span>
                <strong className="text-[#26302B]">{formatDateTimeIndo(b.picked_up_at)}</strong>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h5 className="font-semibold text-[#26302B] uppercase text-[10px] tracking-wider">Item Disewa ({b.items.length}):</h5>
          <ul className="space-y-1 bg-white p-2.5 rounded-xl border border-[#DBD5C1] max-h-28 overflow-y-auto">
            {b.items.map((it, idx) => {
              const detail = formatItemDetails(it.variant, it.size, it.color);
              return (
                <li key={idx} className="flex justify-between text-[11px]">
                  <span className="text-[#26302B] font-medium">
                    • {it.name}
                    {detail && <span className="text-[#6E6853] font-normal"> ({detail})</span>} ({it.quantity}x)
                  </span>
                </li>
              );
            })}
          </ul>
          {/* Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- ringkas
              saja ("+2 barang jual"), rincian lengkap ada di struk/Nota. */}
          {b.sale_items.length > 0 && (
            <p className="text-[11px] text-[#6E6853]">
              + {b.sale_items.reduce((sum, s) => sum + s.quantity, 0)} barang jual
            </p>
          )}
          {/* Catatan Transaksi (migration 095) -- kosong cuma menampilkan
              tombol kecil "+ Catatan" (pola "+ Biaya lain"). */}
          {b.note ? (
            <div className="p-2 rounded-lg bg-white border border-[#DBD5C1] text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#26302B]">Catatan</span>
                <button type="button" onClick={onEditNote} className="text-[11px] font-bold text-[#2B4739] underline">
                  Ubah
                </button>
              </div>
              <p className="text-[#26302B] whitespace-pre-line break-words mt-0.5">{b.note}</p>
            </div>
          ) : (
            <button type="button" onClick={onEditNote} className="text-[11px] font-bold text-[#2B4739] underline">
              + Catatan
            </button>
          )}
          {/* Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH
              dari harga sewa (seperti denda), kosong = regresi. */}
          {activeExtraCharges.map((c) => (
            <div key={c.id} className="flex items-center justify-between text-[11px]">
              <span className="text-[#6E6853]">{c.name}:</span>
              <span className="flex items-center gap-1.5">
                <span className="font-bold text-[#26302B]">{formatIDR(c.amount)}</span>
                <button
                  type="button"
                  onClick={() => onDeleteExtraCharge(c.id)}
                  className="text-[#A8412E] underline"
                  aria-label={`Hapus biaya ${c.name}`}
                >
                  Hapus
                </button>
              </span>
            </div>
          ))}
          <button type="button" onClick={onAddExtraCharge} className="text-[11px] font-bold text-[#2B4739] underline">
            + Biaya lain
          </button>
          <div className="flex items-center justify-between pt-1">
            <span className="text-[#6E6853]">Total Sewa:</span>
            <span className="font-extrabold text-[#26302B] text-sm">{formatIDR(b.total_price)}</span>
          </div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#6E6853]">{remaining < 0 ? 'Lebih Bayar:' : 'Sisa Tagihan:'}</span>
            <span className={`font-bold ${remaining > 0 ? 'text-[#A8412E]' : remaining < 0 ? 'text-[#A65C2A]' : 'text-[#2B4739]'}`}>
              {remaining > 0 ? formatIDR(remaining) : remaining < 0 ? formatIDR(Math.abs(remaining)) : 'LUNAS'}
            </span>
          </div>
          {/* Perbaikan koordinator 17 Nov 2026: "Bayar" cuma relevan kalau
              masih ada sisa (remaining>0) -- kalau LUNAS (remaining===0)
              tidak ada aksi yang relevan sama sekali (disembunyikan,
              bukan cuma dinonaktifkan). Kalau Lebih Bayar (remaining<0),
              bukan "Bayar" lagi (tidak ada yang perlu dibayar) -- tawarkan
              "Catat Pengembalian" (koreksi/refund, owner-only, ditegakkan
              backend) supaya vendor sadar ada uang yang mesti dikembalikan. */}
          {remaining > 0 && (
            <button
              type="button"
              onClick={onCatatPembayaran}
              className="w-full text-center text-[11px] font-bold text-[#2B4739] underline pt-1"
            >
              Catat Pembayaran
            </button>
          )}
          {remaining < 0 && (
            <button
              type="button"
              onClick={onCatatPembayaran}
              className="w-full text-center text-[11px] font-bold text-[#A65C2A] underline pt-1"
            >
              Catat Pengembalian
            </button>
          )}
        </div>

        <div className="space-y-3 bg-[#F1EEE2] p-3 rounded-xl border border-[#DBD5C1]">
          {activeDeposit && (
            <div>
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#26302B] flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#2B4739]" />
                  Jaminan ({depositLabel(activeDeposit.type)})
                </span>
                {/* Brief 15 Nov 2026: booking 'dipesan' belum sungguhan
                    menerima jaminan (barang+KTP belum diserahkan) --
                    badge netral abu, bukan "DITAHAN" oranye, sampai
                    dikonfirmasi lewat dialog Ambil. */}
                {b.is_pending_pickup ? (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DBD5C1] text-[#6E6853]">RENCANA SAAT AMBIL</span>
                ) : (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#A65C2A] text-white">DITAHAN</span>
                )}
              </div>
              {activeDeposit.type === 'uang' && activeDeposit.amount && activeDeposit.amount > 0 && (
                <p className="text-[11px] font-bold text-[#26302B] mt-1">{formatIDR(activeDeposit.amount)}</p>
              )}
              {activeDeposit.note && (
                <p className="text-[11px] text-[#6E6853] mt-1 bg-white p-2 rounded-lg border border-[#DBD5C1]">{activeDeposit.note}</p>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-[#DBD5C1] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#A8412E] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Rincian Denda ({b.penalties.length})
              </span>
              <span className="font-extrabold text-[#A8412E]">{formatIDR(totalFines)}</span>
            </div>

            {b.penalties.length === 0 ? (
              <p className="text-[10px] text-[#6E6853] italic">
                {b.is_overdue ? 'Belum ada denda tercatat.' : 'Tidak ada denda pada sewa ini.'}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {lateFines.map((f) => (
                  <div key={f.id} className="p-1.5 rounded-lg bg-[#FAF0EE] border border-[#A8412E]/30 text-[10px]">
                    <div className="flex justify-between font-bold text-[#A8412E]">
                      <span>[{fineLabel(f.type)}]</span>
                      <span>{formatIDR(f.amount)}</span>
                    </div>
                    {f.description && <p className="text-[#26302B]">{f.description}</p>}
                  </div>
                ))}
                {otherFines.map((f) => (
                  <div key={f.id} className="p-1.5 rounded-lg bg-[#F9EFE7] border border-[#A65C2A]/30 text-[10px]">
                    <div className="flex justify-between font-bold text-[#A65C2A]">
                      <span>
                        [{fineLabel(f.type)}]
                        {f.item_name && <span className="font-normal"> ({f.item_name})</span>}
                      </span>
                      <span>{formatIDR(f.amount)}</span>
                    </div>
                    {f.description && <p className="text-[#26302B]">{f.description}</p>}
                  </div>
                ))}
              </div>
            )}
            {/* Bagian C (brief lanjutan, Tahap 2, 30 Nov 2026) -- perkiraan
                LIVE dari saran yang SAMA dipakai ReturnModal (GET /trackings,
                dihitung dari SNAPSHOT booking -- bukan rumus baru di sini).
                Cuma tampilan, TIDAK menambah/mengubah total atau sisa
                tagihan kartu ini sama sekali. "saat ini" sengaja ditulis --
                batas jam bergerak terus selama belum dikembalikan. */}
            {b.is_overdue && (
              <p className="text-[10px] text-[#6E6853]">
                Perkiraan denda telat saat ini:{' '}
                <strong className={b.suggested_late_fee > 0 ? 'text-[#A8412E]' : 'text-[#26302B]'}>
                  {formatIDR(b.suggested_late_fee)}
                </strong>{' '}
                — dicatat saat Proses Pengembalian.
                {b.suggested_late_fee === 0 && b.late_fee_zero_reason && (
                  <span className="italic"> {ZERO_LATE_FEE_REASON_TEXT[b.late_fee_zero_reason]}</span>
                )}
                {/* Koreksi koordinator poin 3 -- kalau SUDAH ada denda
                    keterlambatan tercatat (mis. ditambah manual lewat
                    Tambah Denda sebelum Proses Pengembalian), perkiraan
                    ini bisa terbaca seolah TAMBAHAN di atas yang sudah
                    tercatat -- padahal ini perkiraan TOTAL independen,
                    bukan susulan. Ditulis HANYA bila ada baris begitu. */}
                {b.penalties.some((p) => p.type === 'keterlambatan') && (
                  <span className="italic"> Belum memperhitungkan denda yang sudah dicatat.</span>
                )}
              </p>
            )}
            {/* Bebaskan denda telat (migration 077) -- hanya tampil kalau
                pernah dibebaskan, TIDAK membuat baris penalties apa pun. */}
            {b.late_fee_waived_amount != null && b.late_fee_waived_amount > 0 && (
              <p className="text-[10px] text-[#A65C2A] italic">
                Denda telat dibebaskan ({formatIDR(b.late_fee_waived_amount)})
                {b.late_fee_waived_reason ? ` — ${b.late_fee_waived_reason}` : ''}
              </p>
            )}
          </div>
        </div>
      </div>

      {b.history.length > 0 && (
        <div className="pt-3 mt-3 border-t border-[#E6E1D2]">
          <button
            onClick={() => setShowHistory((v) => !v)}
            className="flex items-center gap-1.5 text-[11px] font-bold text-[#6E6853] hover:text-[#26302B] transition"
          >
            <History className="w-3.5 h-3.5" />
            <span>Riwayat Status ({b.history.length})</span>
            {showHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {showHistory && (
            <ol className="mt-2 space-y-1.5">
              {b.history.map((h, idx) => (
                <li key={idx} className="flex items-start gap-2 text-[11px]">
                  <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-[#2B4739] mt-1.5" />
                  <span className="text-[#26302B]">
                    <strong>{bookingStatusLabel(h.status)}</strong> oleh {h.changed_by_name}
                    <span className="text-[#6E6853]"> · {formatDateTimeIndo(h.created_at)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {b.reschedule_history.length > 0 && (
        <div className="pt-3 mt-3 border-t border-[#E6E1D2]">
          <button
            onClick={() => setShowRescheduleHistory((v) => !v)}
            className="flex items-center gap-1.5 text-[11px] font-bold text-[#6E6853] hover:text-[#26302B] transition"
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span>
              Riwayat Perubahan Jadwal ({b.reschedule_history.length})
              {b.reschedule_history.some((h) => h.past_deadline) && rescheduleDeadlineDays != null && (
                <span className="text-[#A65C2A]"> · lewat batas H-{rescheduleDeadlineDays}</span>
              )}
            </span>
            {showRescheduleHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {showRescheduleHistory && (
          <ol className="mt-2 space-y-1.5">
            {b.reschedule_history.map((h, idx) => (
              <li key={idx} className="text-[11px] text-[#26302B] bg-[#F1EEE2] border border-[#DBD5C1] rounded-lg p-2">
                <strong>{h.action === 'ubah_jadwal' ? 'Ubah jadwal' : 'Perpanjang'}</strong>
                {': '}
                {formatDateIndo(h.old_start_date)}–{formatDateIndo(h.old_end_date)} → {formatDateIndo(h.new_start_date)}–
                {formatDateIndo(h.new_end_date)}
                {h.past_deadline && rescheduleDeadlineDays != null && (
                  <span className="text-[#A65C2A] font-semibold"> · Melewati batas H-{rescheduleDeadlineDays}</span>
                )}
                <span className="text-[#6E6853]"> · oleh {h.changed_by_name} · {formatDateTimeIndo(h.created_at)}</span>
                {h.reason && <p className="text-[#6E6853] italic mt-0.5">Alasan: {h.reason}</p>}
              </li>
            ))}
          </ol>
          )}
        </div>
      )}

      {b.item_change_history.length > 0 && (
        <div className="pt-3 mt-3 border-t border-[#E6E1D2]">
          <button
            onClick={() => setShowItemChangeHistory((v) => !v)}
            className="flex items-center gap-1.5 text-[11px] font-bold text-[#6E6853] hover:text-[#26302B] transition"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Riwayat Ubah Alat ({b.item_change_history.length})</span>
            {showItemChangeHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {showItemChangeHistory && (
          <ol className="mt-2 space-y-1.5">
            {b.item_change_history.map((h, idx) => (
              <li key={idx} className="text-[11px] text-[#26302B] bg-[#F1EEE2] border border-[#DBD5C1] rounded-lg p-2">
                <strong>Sebelum</strong>: {h.old_items.map((it) => `${it.name} ×${it.quantity}`).join(', ') || '(tidak ada)'}{' '}
                ({formatIDR(h.old_total_price)})
                <br />
                <strong>Sesudah</strong>: {h.new_items.map((it) => `${it.name} ×${it.quantity}`).join(', ') || '(tidak ada)'}{' '}
                ({formatIDR(h.new_total_price)})
                <span className="text-[#6E6853]"> · oleh {h.changed_by_name} · {formatDateTimeIndo(h.created_at)}</span>
                {h.reason && <p className="text-[#6E6853] italic mt-0.5">Alasan: {h.reason}</p>}
              </li>
            ))}
          </ol>
          )}
        </div>
      )}

      {b.reminders.length > 0 && lastReminder && (
        <div className="pt-3 mt-3 border-t border-[#E6E1D2]">
          <p className="text-[11px] text-[#6E6853]">
            WA pengingat dibuka {formatRelativeTime(lastReminder.created_at)} oleh {lastReminder.created_by_name}
          </p>
          {b.reminders.length > 1 && (
            <>
              <button
                onClick={() => setShowReminderHistory((v) => !v)}
                className="flex items-center gap-1.5 text-[11px] font-bold text-[#6E6853] hover:text-[#26302B] transition mt-1"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Riwayat Pengingat ({b.reminders.length})</span>
                {showReminderHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showReminderHistory && (
                <ol className="mt-2 space-y-1.5">
                  {b.reminders.map((r, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-[11px]">
                      <span className="shrink-0 w-1.5 h-1.5 rounded-full bg-[#2B4739] mt-1.5" />
                      <span className="text-[#26302B]">
                        {r.kind === 'telat' ? 'Ingatkan via WA' : 'Ingatkan Jadwal Kembali'}
                        {r.include_fee && ' (sertakan denda)'} oleh {r.created_by_name}
                        <span className="text-[#6E6853]"> · {formatDateTimeIndo(r.created_at)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between pt-3 mt-3 border-t border-[#E6E1D2] gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onShareWA}
            className="px-3 py-1.5 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5 text-[#A65C2A]" />
            <span>Kirim Struk WA</span>
          </button>
          {showReminderTelat && (
            <button
              onClick={() => onReminder('telat')}
              className="px-3 py-1.5 rounded-lg bg-[#A8412E] hover:bg-[#8F3626] text-white text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Ingatkan via WA</span>
            </button>
          )}
          {showReminderJadwalKembaliFinal && (
            <button
              onClick={() => onReminder('jadwal_kembali')}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Send className="w-3.5 h-3.5 text-[#2B4739]" />
              <span>Ingatkan Jadwal Kembali</span>
            </button>
          )}
          <button
            onClick={onPrintInvoice}
            className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Printer className="w-3.5 h-3.5 text-[#2B4739]" />
            <span>Cetak Nota</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {b.is_pending_pickup && (
            <button
              onClick={onPickup}
              className="px-3 py-1.5 rounded-lg bg-[#A65C2A] hover:bg-[#9E5524] text-white text-xs font-bold transition flex items-center gap-1"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              Tandai Barang Diambil
            </button>
          )}

          {!b.is_pending_pickup && (
            <button
              onClick={onAddFine}
              className="px-3 py-1.5 rounded-lg bg-[#FAF0EE] border border-[#A8412E]/40 text-[#A8412E] hover:bg-[#A8412E] hover:text-white text-xs font-bold transition flex items-center gap-1"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              Tambah Denda
            </button>
          )}

          {!b.is_pending_pickup && (
            <button
              onClick={onReturn}
              className="px-3 py-1.5 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white text-xs font-bold shadow-xs transition flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#A65C2A]" />
              Proses Pengembalian
            </button>
          )}

          <button
            onClick={onReschedule}
            className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] text-xs font-bold transition flex items-center gap-1"
          >
            <CalendarClock className="w-3.5 h-3.5 text-[#2B4739]" />
            {b.is_pending_pickup ? 'Ubah Jadwal' : 'Perpanjang'}
          </button>

          {/* Ubah Alat untuk Sedang Disewa sampai Mulai Sewa (brief 1 Jan
             2027, migration Ubah Alat 098) -- `can_ubah_alat` dihitung
             backend (canUbahAlatForStatus(), sama dengan gerbang PATCH
             /bookings/:id/items), fallback ke is_pending_pickup (perilaku
             lama) kalau field ini absen (jeda deploy backend lama). */}
          {(b.can_ubah_alat ?? b.is_pending_pickup) && (
            <button
              onClick={onUbahAlat}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] text-xs font-bold transition flex items-center gap-1"
            >
              <Wrench className="w-3.5 h-3.5 text-[#2B4739]" />
              Ubah Alat
            </button>
          )}

          <button
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#A8412E] hover:bg-[#FAF0EE] text-xs font-bold transition"
          >
            Batalkan
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) ----

function ServiceOrderPriceEditModal({
  line,
  onClose,
  onSave,
}: {
  line: ServiceOrderLine | null;
  onClose: () => void;
  onSave: (newPrice: number, reason: string | null) => Promise<void>;
}) {
  const [price, setPrice] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPrice(line ? String(line.priceAtSale) : '');
    setReason('');
    setError(null);
  }, [line]);

  if (!line) return null;

  async function handleSave() {
    const newPrice = Number(price);
    if (!Number.isFinite(newPrice) || newPrice < 0) {
      setError('Harga tidak valid.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(newPrice, reason.trim() || null);
      onClose();
    } catch (err) {
      console.error('TrackingScreen handlePriceChange', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="p-5 space-y-3">
          <h3 className="font-bold text-[#26302B]">Ubah harga: {line.name}</h3>
          {error && <p className="text-xs font-semibold text-[#A8412E] bg-[#A8412E]/10 p-2 rounded-lg">{error}</p>}
          <div>
            <label className="block text-xs text-[#6E6853] mb-1">Harga baru</label>
            <input
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#6E6853] mb-1">Alasan (opsional)</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="mis. zipper diganti baru"
              className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-sm">
              Batal
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl bg-[#2B4739] text-white font-bold text-sm disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

function ServiceOrderPickupPaymentModal({
  order,
  onClose,
  onConfirm,
}: {
  order: ServiceOrderRow | null;
  onClose: () => void;
  onConfirm: (method: 'tunai' | 'transfer' | 'qris') => Promise<void>;
}) {
  const [method, setMethod] = useState<'tunai' | 'transfer' | 'qris'>('tunai');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMethod('tunai');
    setError(null);
  }, [order]);

  if (!order) return null;

  async function handleConfirm() {
    setSaving(true);
    setError(null);
    try {
      await onConfirm(method);
      onClose();
    } catch (err) {
      console.error('TrackingScreen handleConfirm pelunasan', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="p-5 space-y-3">
          <h3 className="font-bold text-[#26302B]">
            {order.remaining > 0 ? `Lunasi sisa ${formatIDR(order.remaining)}` : `Kembalikan lebih bayar ${formatIDR(-order.remaining)}`}
          </h3>
          <p className="text-xs text-[#6E6853]">
            {order.remaining > 0
              ? 'Order ini belum lunas — pilih cara bayar sebelum ditandai Sudah Diambil.'
              : 'Harga sudah diturunkan setelah order ini lunas — pilih cara bayar untuk mengembalikan kelebihannya sebelum ditandai Sudah Diambil.'}
          </p>
          {error && <p className="text-xs font-semibold text-[#A8412E] bg-[#A8412E]/10 p-2 rounded-lg">{error}</p>}
          <div className="flex gap-2">
            {(['tunai', 'transfer', 'qris'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                className={`flex-1 px-3 py-2 rounded-lg border text-xs font-bold transition ${
                  method === m ? 'bg-[#2B4739] text-white border-[#2B4739]' : 'bg-white text-[#26302B] border-[#DBD5C1]'
                }`}
              >
                {m === 'tunai' ? 'Tunai' : m === 'transfer' ? 'Transfer' : 'QRIS'}
              </button>
            ))}
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-sm">
              Batal
            </button>
            <button
              onClick={handleConfirm}
              disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl bg-[#2B4739] text-white font-bold text-sm disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : order.remaining > 0 ? 'Lunasi & Tandai Diambil' : 'Kembalikan & Tandai Diambil'}
            </button>
          </div>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

function ServiceOrderCancelModal({
  order,
  onClose,
  onConfirm,
}: {
  order: ServiceOrderRow | null;
  onClose: () => void;
  onConfirm: (reason: string, refundKind: 'semua' | 'sebagian' | 'tidak_ada', refundAmount: number | null) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [refundKind, setRefundKind] = useState<'semua' | 'sebagian' | 'tidak_ada'>('tidak_ada');
  const [refundAmount, setRefundAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReason('');
    setRefundKind('tidak_ada');
    setRefundAmount('');
    setError(null);
  }, [order]);

  if (!order) return null;

  const hasPaid = order.totalPrice - order.remaining > 0;

  async function handleConfirm() {
    if (!reason.trim()) {
      setError('Alasan pembatalan wajib diisi.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(reason.trim(), refundKind, refundKind === 'sebagian' ? Number(refundAmount) || null : null);
      onClose();
    } catch (err) {
      console.error('TrackingScreen handleConfirm cancel order', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="p-5 space-y-3">
          <h3 className="font-bold text-[#26302B]">Batalkan {order.saleNumber}</h3>
          <p className="text-xs text-[#6E6853]">Stok barang (non-jasa) akan dikembalikan otomatis. Tindakan ini tidak bisa dibatalkan.</p>
          {error && <p className="text-xs font-semibold text-[#A8412E] bg-[#A8412E]/10 p-2 rounded-lg">{error}</p>}
          <div>
            <label className="block text-xs text-[#6E6853] mb-1">Alasan</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>
          {hasPaid && (
            <div>
              <label className="block text-xs text-[#6E6853] mb-1">Pengembalian dana</label>
              <div className="flex gap-2">
                {([
                  ['tidak_ada', 'Tidak'],
                  ['semua', 'Semua'],
                  ['sebagian', 'Sebagian'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setRefundKind(value)}
                    className={`flex-1 px-3 py-2 rounded-lg border text-xs font-bold transition ${
                      refundKind === value ? 'bg-[#2B4739] text-white border-[#2B4739]' : 'bg-white text-[#26302B] border-[#DBD5C1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {refundKind === 'sebagian' && (
                <input
                  type="number"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  placeholder="Nominal dikembalikan"
                  className="mt-2 w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                />
              )}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-sm">
              Batal
            </button>
            <button
              onClick={handleConfirm}
              disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl bg-[#A8412E] text-white font-bold text-sm disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Batalkan Order'}
            </button>
          </div>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
