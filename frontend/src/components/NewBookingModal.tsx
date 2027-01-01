import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { X, Calendar, Plus, CheckCircle2, User, ShieldCheck, History, Search, Camera, Image, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { ImagePreviewModal } from './ImagePreviewModal';
import { CatalogThumbnail } from './CatalogThumbnail';
import { useItems } from '../hooks/useItems';
import type { Item } from '../hooks/useItems';
import { useBundles } from '../hooks/useBundles';
import type { Bundle } from '../hooks/useBundles';
import { useSaleItems } from '../hooks/useSaleItems';
import { useCustomerTypes } from '../hooks/useCustomerTypes';
import type { Business } from '../hooks/useBusiness';
import { apiFetch } from '../lib/api';
import { useCustomerSearch, fetchCustomerHistorySummary, findCustomerByPhone, findCustomerById } from '../hooks/useCustomerSearch';
import type { CustomerMatch, CustomerHistorySummary } from '../hooks/useCustomerSearch';
import { saveBookingDraft, deleteBookingDraft, getBookingDraft, isDraftDataMeaningless } from '../hooks/useBookingDrafts';
import type { BookingDraftData } from '../hooks/useBookingDrafts';
import { uploadCustomerPhoto } from '../utils/customerPhotoUpload';
import { filterKeepingSelected, matchesSearchQuery } from '../utils/search';
import { resolveAutoMatchFieldValue, resolveCustomerAddressUpdate } from '../utils/customerFieldMerge';
import { MoneyInput } from './MoneyInput';
import { sanitizePastedAmount, numberToCanonicalDigits } from '../utils/money';
import {
  formatIDR,
  formatDateIndo,
  rentalDays,
  addDaysStr,
  todayStr,
  generateWhatsAppReceipt,
  getWhatsAppShareUrl,
  depositLabel,
  computeItemRentalPrice,
  combinedComponentRates,
  applyBundleDiscount,
  allocateBundlePrice,
  resolveBundleOwnTiers,
  formatRentalDuration,
  endDateForDays,
  deriveAutoEndDate,
  computeDiscountAmount,
  computeVoucherDiscountAmount,
  computeManualDiscountAmount,
  buildTransactionSummaryLines,
  type TransactionSummaryLine,
  formatItemAttributeLines,
} from '../utils/formatters';
import { useCustomerVouchers } from '../hooks/useCustomerVouchers';
import { mapBookingSubmitError } from '../utils/bookingSubmitErrors';
import { translateNetworkError } from '../utils/retryableError';

// Paket Alat Tahap 1 (brief 15 Nov 2026, migration 064) — satu paket
// "dipecah" jadi booking_items per komponen TEPAT di sini (sebelum POST
// /bookings), item/nama/alat satuan tidak pernah melihat soal paket di
// level backend sama sekali. items (katalog, bukan cuma bundle.bundle_items
// yang hanya punya item_id+quantity) dibutuhkan untuk tarif komponen.
// overrides: quantity EFEKTIF per item_id yang sudah diubah manual dari
// resep aslinya (recipeQty × bundleQty) -- kosong/tidak ada entri =
// dipakai apa adanya dari resep (penanda paket dipertahankan). Tiap
// baris yang di-override dilepas penanda paketnya (koordinator 15 Nov
// 2026, "Alat Dalam Paket Dikurangi") TAPI subtotal baris SISA LAIN di
// grup yang sama TIDAK ikut berubah -- harga teralokasi dari
// allocateBundlePrice() dihitung SEKALI dari resep PENUH (supaya
// "jumlah alokasi sisa + porsi yang dihapus = total paket awal" persis,
// tanpa redistribusi), baris yang diubah cuma diskalakan linear dari
// porsi alokasinya SENDIRI (porsi per unit × quantity efektif baru).
// Biaya Lain (Bagian A Gelombang 3, migration 087) -- preset nama cepat,
// pola sama ExtraChargeModal di TrackingScreen.tsx.
const EXTRA_CHARGE_NAME_PRESETS = ['Ongkir antar', 'Ongkir jemput', 'Lainnya'];
// Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) -- tombol
// cepat cuma MENGISI teks alasan (teks bebas, tanpa enum tersendiri --
// konfirmasi koordinator 7 Des 2026), pola sama preset biaya lain di atas.
const MANUAL_DISCOUNT_REASON_PRESETS = ['Langganan', 'Negosiasi', 'Promo'];

function explodeBundleToComponents(
  bundle: Bundle,
  bundleQty: number,
  days: number,
  catalogItems: Item[],
  instanceId: string,
  overrides: Record<string, number> = {},
) {
  const components = bundle.bundle_items
    .map((bi) => {
      const catalogItem = catalogItems.find((i) => i.id === bi.item_id);
      if (!catalogItem) return null;
      return {
        item_id: bi.item_id,
        quantityPerBundle: bi.quantity,
        catalogRates: {
          price_per_day: catalogItem.price_per_day,
          day2_rate: catalogItem.day2_rate,
          day3_rate: catalogItem.day3_rate,
          day4_rate: catalogItem.day4_rate,
          day5_rate: catalogItem.day5_rate,
          extra_day_rate: catalogItem.extra_day_rate,
        },
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);
  if (components.length === 0) return null;

  const effectiveRates =
    bundle.pricing_mode === 'sendiri'
      ? resolveBundleOwnTiers(bundle)
      : applyBundleDiscount(combinedComponentRates(components), bundle.discount_type, bundle.discount_value);

  const totalPerInstance = computeItemRentalPrice(effectiveRates, days);
  const totalForAllInstances = totalPerInstance * bundleQty;
  const allocated = allocateBundlePrice(components, totalForAllInstances, days);

  let anyOverridden = false;
  const lines = components
    .map((c) => {
      const recipeQtyTotal = c.quantityPerBundle * bundleQty;
      const override = overrides[c.item_id];
      const effectiveQty = override == null ? recipeQtyTotal : override;
      if (effectiveQty <= 0) {
        anyOverridden = true;
        return null;
      }
      const fullAllocated = allocated.find((a) => a.item_id === c.item_id)!.subtotalPerInstance;
      const touched = effectiveQty !== recipeQtyTotal;
      if (touched) anyOverridden = true;
      const subtotal = touched ? Math.round((fullAllocated / recipeQtyTotal) * effectiveQty) : fullAllocated;
      return {
        item_id: c.item_id,
        quantity: effectiveQty,
        subtotal,
        bundle_id: touched ? null : bundle.id,
        bundle_instance_id: touched ? null : instanceId,
        bundle_name: touched ? null : bundle.name,
        bundle_quantity: touched ? null : bundleQty,
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);

  return {
    instanceId,
    // Total ditampilkan di preview = jumlah subtotal baris yang BENAR-
    // BENAR disertakan (bukan totalForAllInstances resep penuh) --
    // supaya turun persis sebesar porsi komponen yang dihapus/dikurangi.
    totalForAllInstances: lines.reduce((s, l) => s + l.subtotal, 0),
    anyOverridden,
    lines,
  };
}

type DepositType = '' | 'ktp' | 'sim' | 'stnk' | 'paspor' | 'uang' | 'lainnya';

// Harga sewa N hari untuk satu unit alat (migration 034, harga bertingkat
// per-hari) — satu tempat supaya tidak diulang di tiap pemakaian.
function itemRentalPrice(item: Item, days: number): number {
  return computeItemRentalPrice(
    {
      price_per_day: item.price_per_day,
      day2_rate: item.day2_rate,
      day3_rate: item.day3_rate,
      day4_rate: item.day4_rate,
      day5_rate: item.day5_rate,
      extra_day_rate: item.extra_day_rate,
    },
    days,
  );
}

function dayRate(item: Item, day: number): number {
  switch (day) {
    case 1:
      return item.price_per_day;
    case 2:
      return item.day2_rate;
    case 3:
      return item.day3_rate;
    case 4:
      return item.day4_rate;
    case 5:
      return item.day5_rate;
    default:
      return item.extra_day_rate;
  }
}

// Rincian tarif per unit untuk preview di Catat Transaksi (bug ditemukan
// lewat screenshot produksi: format lama selalu "{price_per_day}/hr ×
// {days} hr", yang untuk alat bertingkat (migration 034) salah secara
// aritmetika di layar — mis. Tenda Dome 30rb/20rb/10rb untuk 4 hari
// menampilkan "Rp30.000/hr × 4 hr = Rp70.000" (30.000×4 ≠ 70.000) padahal
// TOTALNYA sendiri sudah benar sejak awal, cuma rincian yang ditampilkan
// yang menyesatkan. Kembalikan null kalau harga per hari memang flat
// untuk durasi ini (termasuk days<=1, trivially flat) — caller lalu pakai
// format lama yang sudah familiar. Kalau beda, kembalikan string ringkas
// "30.000 + 20.000 + 10.000×5" (tanpa "Rp" di tiap suku, cuma di total)
// — tingkat yang berurutan dan sama nilainya digabung jadi "{tarif}×{n}"
// supaya tetap ringkas untuk durasi panjang.
function tieredBreakdown(item: Item, days: number): string | null {
  if (days <= 0) return null;
  const rates: number[] = [];
  for (let d = 1; d <= Math.min(days, 5); d++) rates.push(dayRate(item, d));
  if (days > 5) rates.push(...Array(days - 5).fill(item.extra_day_rate));

  if (rates.every((r) => r === item.price_per_day)) return null;

  const groups: { rate: number; count: number }[] = [];
  for (const r of rates) {
    const last = groups[groups.length - 1];
    if (last && last.rate === r) last.count += 1;
    else groups.push({ rate: r, count: 1 });
  }

  const short = (n: number) => n.toLocaleString('id-ID');
  return groups.map((g) => (g.count === 1 ? short(g.rate) : `${short(g.rate)}×${g.count}`)).join(' + ');
}

// Foto paket di daftar pilih (brief 1 Jan 2027) -- foto paket sendiri
// kalau diisi, fallback ke foto KOMPONEN PERTAMA (pola yang sudah ada
// di Etalase publik, migration 065) -- bundle_items sudah terurut
// item_id dari useBundles.ts, jadi bundle.bundle_items[0] deterministik.
function resolveBundleImageUrl(bundle: Bundle, items: Item[]): string | null {
  if (bundle.image_url) return bundle.image_url;
  const firstComponentId = bundle.bundle_items[0]?.item_id;
  if (!firstComponentId) return null;
  return items.find((i) => i.id === firstComponentId)?.image_url ?? null;
}

// Catatan Transaksi (migration 095) -- sama dengan constraint DB
// bookings_note_length & BOOKING_NOTE_MAX_LENGTH backend.
export const TRANSACTION_NOTE_MAX_LENGTH = 500;

// Rencana tahap 4: prefill lebih kaya dari sekadar satu alat+tanggal
// (preselectedItemId/preselectedStartDate di atas, dipakai jalur Kalender
// "pesan alat ini") — dipakai saat vendor menekan "Konfirmasi" di bagian
// "Pesanan masuk" (TrackingScreen), yang bisa multi-alat + sudah ada nama
// & nomor WA pelanggan dari booking_requests. Kedua jalur prefill ini
// SENGAJA dibiarkan terpisah (bukan disatukan ke satu prop) — prop lama
// dipakai luas di tempat lain, mengubah bentuknya berisiko regresi di
// jalur yang sudah stabil.
export type BookingRequestPrefill = {
  customerName: string;
  customerPhone: string;
  startDate: string;
  endDate: string;
  // Penanda paket (migration 065, Paket Alat Tahap 2) -- null untuk alat
  // lepas. Baris ber-bundleInstanceId sama dikelompokkan ulang jadi satu
  // pilihan paket saat prefill (lihat useEffect di bawah), KECUALI
  // bundle-nya sudah dinonaktifkan/tidak ditemukan lagi, fallback ke
  // komponen lepas + peringatan.
  items: {
    itemId: string;
    quantity: number;
    bundleId: string | null;
    bundleInstanceId: string | null;
    bundleName: string | null;
    bundleQuantity: number | null;
  }[];
  // Cuma buat ditampilkan sebagai konteks ("Dari pesanan online, perkiraan
  // Rp X") — BUKAN dipakai menghitung total_price transaksi (itu tetap
  // dihitung dari harga katalog SAAT INI seperti biasa, lihat rencana 2.13
  // "harga diubah vendor setelah pesanan masuk" — estimasi lama tidak
  // valid dijadikan harga final).
  estimatedPrice: number;
  // Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
  // dari booking_requests.payment_method, cuma PRAFILL untuk field
  // Rencana Bayar di bawah -- staf tetap bisa mengubahnya sebelum Simpan.
  paymentPlan: 'transfer' | 'qris' | 'cash' | null;
  // Barang Jual di Pesanan Online (migration 089, brief 3 Des 2026) --
  // harga TIDAK ikut diprefill (selalu dihitung ulang dari katalog SAAT
  // Konfirmasi, pola sama alat/paket) -- cuma id+quantity.
  saleItems: { saleItemId: string; quantity: number }[];
  // Catatan Transaksi (migration 095) -- catatan PELANGGAN dari formulir
  // Pesanan Online (booking_requests.note), diprefill ke catatan transaksi
  // supaya tidak hilang setelah Konfirmasi. Staf tetap bisa mengubahnya.
  note: string | null;
};

export function NewBookingModal({
  isOpen,
  onClose,
  session,
  business,
  preselectedItemId,
  preselectedBundleId,
  preselectedStartDate,
  requestPrefill,
  onSaved,
  writable = true,
  draftId = null,
}: {
  isOpen: boolean;
  onClose: () => void;
  session: Session;
  business: Business;
  // Draf Transaksi / Keranjang (brief 23 Nov 2026) -- id draf untuk
  // dilanjutkan (dari DraftListModal "Lanjutkan"), null untuk form kosong
  // biasa. TIDAK dipakai sama sekali kalau requestPrefill terisi
  // (Konfirmasi Pesanan Online tidak pernah membuat/melanjutkan draf).
  draftId?: string | null;
  preselectedItemId?: string | null;
  // Kalender Ketersediaan, grup "Paket" (17 Nov 2026) -- jalur prefill
  // TERPISAH dari preselectedItemId (bukan ganti bentuk prop lama),
  // pakai logika pilih paket yang SUDAH ADA (bundleQuantities/
  // bundleInstanceIds) supaya komponen+alokasi harga sama persis
  // seperti memilih manual lewat checkbox.
  preselectedBundleId?: string | null;
  preselectedStartDate?: string | null;
  requestPrefill?: BookingRequestPrefill | null;
  onSaved: (bookingId: string) => void;
  // Rencana langganan: "Catat Transaksi baru" dikunci kalau hanya-baca —
  // RLS (bookings INSERT, migration 044) tetap penegak sebenarnya,
  // default true supaya pemanggil lama tidak pecah.
  writable?: boolean;
}) {
  const { items, loading: itemsLoading } = useItems(business.id);
  const { bundles, loading: bundlesLoading } = useBundles(business.id);
  const { saleItems, loading: saleItemsLoading } = useSaleItems(business.id);
  const { customerTypes } = useCustomerTypes(business.id);
  const { results: customerSuggestions, search: searchCustomers, clear: clearCustomerSuggestions } =
    useCustomerSearch(business.id);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- pelanggan lama yang
  // dipilih dari daftar saran, dipakai menampilkan tanda "Member -10%"
  // dan banner Waspada. null untuk pelanggan baru (tidak mungkin punya
  // jenis/Waspada -- belum ada histori).
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerMatch | null>(null);
  // Staf bisa melepas diskon untuk transaksi INI SAJA (checkbox "Terapkan
  // diskon") -- default true, cuma relevan kalau selectedCustomer punya
  // customer_type_id.
  const [applyDiscount, setApplyDiscount] = useState(true);
  // Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- id
  // voucher 'tersedia' pelanggan ini yang staf pilih diterapkan, null =
  // tidak dipakai. Reset tiap modal dibuka/pelanggan berganti (lihat
  // didInitForOpenSessionRef dan handler pilih pelanggan di bawah).
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const { available: availableVouchers, loading: voucherLoading } = useCustomerVouchers(
    selectedCustomer?.id ?? null
  );
  // Default TERCENTANG (brief), tapi HANYA SEKALI per EPISODE pelanggan
  // terpilih (bug ditemukan 8 Des 2026: tanpa ref ini, efek jalan lagi
  // begitu staf melepas centang -- onChange set null -> kondisi
  // "!selectedVoucherId && ada voucher" langsung terpenuhi lagi -> voucher
  // SELALU terpakai). Episode baru dimulai setiap kali customer id
  // SUNGGUHAN berbeda dari sebelumnya (voucherPrevCustomerIdRef) --
  // termasuk kembali ke pelanggan yang SAMA setelah sempat pindah ke
  // pelanggan lain (brief eksplisit: "Ganti ke pelanggan lain yang punya
  // voucher -> auto-centang lagi"), bukan cuma "sekali per id selamanya
  // dalam satu sesi modal".
  //
  // voucherSawLoadingRef menunggu SATU siklus loading true->false sebelum
  // memutuskan -- begitu selectedCustomer berubah, useCustomerVouchers
  // SET customerId baru tapi `loading`/`available` di render yang sama
  // masih membawa nilai LAMA (closure efek ini dan efek internal hook itu
  // sama-sama dibekukan di render yang sama, state loading=true belum
  // sempat ter-flush ke render baru) -- memutuskan di render itu akan
  // memakai daftar voucher pelanggan SEBELUMNYA (race ditemukan+diperbaiki
  // 8 Des 2026 lewat Playwright: checkbox tidak pernah tercentang untuk
  // pelanggan dengan voucher sungguhan).
  const voucherPrevCustomerIdRef = useRef<string | null>(null);
  const voucherDecidedForEpisodeRef = useRef(false);
  const voucherSawLoadingRef = useRef(false);
  useEffect(() => {
    const customerId = selectedCustomer?.id ?? null;
    if (voucherPrevCustomerIdRef.current !== customerId) {
      voucherPrevCustomerIdRef.current = customerId;
      voucherDecidedForEpisodeRef.current = false;
      voucherSawLoadingRef.current = false;
    }
  }, [selectedCustomer]);
  useEffect(() => {
    if (voucherLoading) {
      voucherSawLoadingRef.current = true;
      return;
    }
    if (!voucherSawLoadingRef.current || voucherDecidedForEpisodeRef.current) return;
    voucherDecidedForEpisodeRef.current = true;
    setSelectedVoucherId(availableVouchers.length > 0 ? availableVouchers[0].id : null);
  }, [availableVouchers, selectedCustomer, voucherLoading]);
  // Rincian di atas "Total Tagihan Sewa" (brief 1 Des 2026) -- direset
  // tiap modal dibuka (lihat didInitForOpenSessionRef di bawah), BUKAN
  // dipertahankan lintas sesi buka-tutup (komponen ini tidak unmount,
  // pola sama dpMatchedTotal Bagian E).
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [expandedBundleKeys, setExpandedBundleKeys] = useState<Set<string>>(new Set());
  // Cocokkan pelanggan existing via nomor WA (tugas kecil 23 Nov 2026) --
  // begitu nomor yang diketik cocok dengan pelanggan lama, pilih OTOMATIS
  // (supaya tanda diskon/Waspada langsung terlihat sebelum Simpan) --
  // staf bisa membatalkan lewat "Bukan orang ini". phoneMatchDismissed
  // dilepas lagi setiap nomor berubah (onChange WA di bawah), supaya
  // nomor yang benar-benar beda tetap dicoba dicocokkan.
  const [autoMatchedByPhone, setAutoMatchedByPhone] = useState(false);
  const [phoneMatchDismissed, setPhoneMatchDismissed] = useState(false);
  const phoneMatchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [historySummary, setHistorySummary] = useState<CustomerHistorySummary | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Audit privasi 2 Nov 2026 — dipisah jadi dua: `customerPhotoKey` (key
  // R2 privat, dikirim ke server saat Simpan) dan `customerPhotoPreview`
  // (data URL LOKAL dari browser, cuma buat pratinjau di form ini sendiri
  // — tidak pernah fetch ulang dari server untuk preview, supaya tidak
  // perlu minta signed URL sebelum transaksinya bahkan tersimpan).
  const [customerPhotoKey, setCustomerPhotoKey] = useState('');
  const [customerPhotoPreview, setCustomerPhotoPreview] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  // "Alat diambil sekarang" (brief 23 Nov 2026, bagian C) -- walk-in yang
  // mencatat Mulai Sewa di masa depan tapi barangnya benar-benar dibawa
  // SEKARANG. Direset kalau startDate berubah jadi hari ini/lampau (lihat
  // handler Mulai Sewa) supaya tidak nyangkut true untuk walk-in biasa.
  const [pickedUpNow, setPickedUpNow] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [bundleQuantities, setBundleQuantities] = useState<Record<string, number>>({});
  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- stepper terpisah
  // dari alat sewa, keyed sale_item_id. TIDAK diisi lewat prefill
  // Pesanan Online (brief: belum ada di v1 itu, selalu kosong di awal).
  const [saleQuantities, setSaleQuantities] = useState<Record<string, number>>({});
  // bundle_instance_id harus STABIL selama satu paket masih dipilih di
  // form ini (bukan di-generate ulang tiap render) -- lihat
  // explodeBundleToComponents. overrides: quantity efektif per
  // item_id, PER bundle, kalau vendor mengubah/menghapus salah satu
  // komponen sebelum Simpan (brief "Alat Dalam Paket Dikurangi").
  const [bundleInstanceIds, setBundleInstanceIds] = useState<Record<string, string>>({});
  const [bundleComponentOverrides, setBundleComponentOverrides] = useState<Record<string, Record<string, number>>>({});
  const [itemSearchQuery, setItemSearchQuery] = useState('');
  // Kotak cari Paket & Barang Jual (brief 30 Nov 2026) -- kotak sendiri
  // TERPISAH dari itemSearchQuery (alat satuan), supaya mengetik di satu
  // kotak tidak ikut menyaring daftar lain. Direset ke kosong tiap kali
  // modal ini DIBUKA (lihat useEffect reset form di bawah) -- TIDAK
  // disimpan ke draf (BookingDraftData, hooks/useBookingDrafts.ts, tidak
  // punya field untuk ini sama sekali -- sengaja, lihat brief).
  const [bundleSearchQuery, setBundleSearchQuery] = useState('');
  const [saleSearchQuery, setSaleSearchQuery] = useState('');
  // Foto kecil alat/paket/barang jual (brief 1 Jan 2027, permintaan
  // Varisha) -- satu state pratinjau dipakai bersama ketiga daftar,
  // sama pola previewImageUrl di ItemsScreen.tsx.
  const [previewImage, setPreviewImage] = useState<{ url: string; alt: string } | null>(null);
  // Dipakai HANYA sebagai dependency filter list (bukan di <input value=...>,
  // yang tetap harus baca state asli supaya kotak cari tetap responsif
  // seketika) -- perbaikan INP 9 Des 2026 (Cloudflare Web Analytics, 664ms
  // di kotak cari alat): daftar alat/paket/barang jual TIDAK divirtualisasi
  // dan baris-barisnya belum di-React.memo (ditunda ke Januari), jadi tiap
  // keystroke lama memicu render ulang penuh + hitung ulang harga per
  // baris. useDeferredValue membiarkan React menunda render ulang list itu
  // (bukan menunda apa yang tampil di kotak ketikan) tanpa timer debounce
  // terpisah -- kalau user langsung Enter/Simpan, React tetap menyelesaikan
  // nilai deferred ke nilai terbaru sebelum commit berikutnya, jadi tidak
  // ada hasil basi yang bisa lolos ke submit.
  const deferredItemSearchQuery = useDeferredValue(itemSearchQuery);
  const deferredBundleSearchQuery = useDeferredValue(bundleSearchQuery);
  const deferredSaleSearchQuery = useDeferredValue(saleSearchQuery);
  const [depositType, setDepositType] = useState<DepositType>('ktp');
  const [depositNote, setDepositNote] = useState('');
  // Catatan Transaksi (16 Des 2026, migration 095, peminta Varisha
  // Outdoor) -- teks bebas opsional (mis. pilihan warna), ikut tampil di
  // struk/Nota. Modal ini TIDAK unmount antar buka-tutup -- WAJIB direset
  // eksplisit di ketiga cabang efek init (prefill/kosong/draf).
  const [transactionNote, setTransactionNote] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  // Peringatan inline jumlah deposit Uang (brief 18 Des 2026) -- pesan
  // error sebelumnya cuma muncul di bawah form (jauh dari field ini di
  // layar HP). True SETELAH field ini blur ATAU setelah Simpan gagal
  // karena validasi ini -- TIDAK langsung merah begitu "Uang" baru
  // dipilih (koreksi dari kesalahan versi awal: itu akan terasa
  // menghakimi staf yang belum sempat mengisi apa pun). Direset di
  // ketiga cabang efek init (pola sama dpMatchedTotal), modal ini tidak
  // unmount antar buka-tutup.
  const [depositAmountTouched, setDepositAmountTouched] = useState(false);
  const depositAmountWrapperRef = useRef<HTMLDivElement>(null);
  // Brief 15 Nov 2026 (Bagian B, "Sewa Alat Pendakian": "sering kelupaan
  // minta kartu jaminan ke costumer") — pendekatan PALING RINGAN: cuma
  // muncul untuk walk-in (langsung 'aktif', jaminan sungguhan diterima
  // SEKARANG, bukan nanti lewat dialog Ambil) DAN depositType kosong,
  // supaya tidak menambah friksi di kasus umum (sudah pilih jaminan).
  const [noDepositConfirmed, setNoDepositConfirmed] = useState(false);
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH dari
  // harga sewa (seperti denda), maks 5 baris, masuk ATOMIK lewat
  // create_booking_atomic (bukan panggilan RPC terpisah).
  const [extraCharges, setExtraCharges] = useState<{ name: string; amount: string }[]>([]);
  // Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) --
  // TERPISAH dari diskon member (persen) dan voucher (otomatis), bebas
  // nominal + alasan WAJIB kalau amount>0 (teks bebas, tombol cepat cuma
  // mengisi field ini, tanpa enum tersendiri).
  const [manualDiscountAmountInput, setManualDiscountAmountInput] = useState('0');
  const [manualDiscountReason, setManualDiscountReason] = useState('');
  const [dpPaid, setDpPaid] = useState('0');
  // Bagian E (brief lanjutan, Tahap 2, 30 Nov 2026) -- true SELAMA DP
  // terakhir diisi lewat tombol "Samakan dengan total" DAN belum diketik
  // ulang manual sejak itu. Dipakai MURNI untuk peringatan "Total
  // berubah, DP belum menutup total" kalau totalPrice berubah SETELAH
  // itu (mis. alat ditambah/dikurangi) -- TIDAK PERNAH mengubah dpPaid
  // secara otomatis, cuma menampilkan peringatan.
  const [dpMatchedTotal, setDpMatchedTotal] = useState(false);
  // Cara bayar DP (brief Pelunasan 17 Nov 2026) -- opsional, kolom &
  // trigger log_initial_dp_payment() sudah siap (migration 067). '' =
  // tidak dicatat, pola sama baris lama sebelum fitur ini ada.
  const [dpMethod, setDpMethod] = useState('');
  // Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
  // opsional, prefill dari requestPrefill.paymentPlan kalau dari
  // Konfirmasi Pesanan Online, tetap bisa diubah/dikosongkan manual.
  const [paymentPlan, setPaymentPlan] = useState<'' | 'transfer' | 'qris' | 'cash'>('');
  const [autoOpenWA, setAutoOpenWA] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundlePrefillWarning, setBundlePrefillWarning] = useState<string | null>(null);
  // Barang Jual di Pesanan Online (migration 089, brief 3 Des 2026).
  const [saleItemPrefillWarning, setSaleItemPrefillWarning] = useState<string | null>(null);
  // Draf Transaksi / Keranjang (brief 23 Nov 2026) -- activeDraftIdRef
  // melacak draf yang SEDANG ditulis autosave (null = belum ada draf
  // untuk sesi form ini, diisi draf pertama kali tersimpan). Ref, bukan
  // state -- tidak perlu memicu render, cuma dibaca dalam effect autosave.
  const activeDraftIdRef = useRef<string | null>(null);
  const draftSaveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draftResumeWarning, setDraftResumeWarning] = useState<string | null>(null);
  const [draftHadPhoto, setDraftHadPhoto] = useState(false);
  // Bug ditemukan saat verifikasi Playwright draf (24 Nov 2026): items/
  // bundles/saleItems di-fetch ULANG setiap modal ini dibuka (hook
  // dipanggil langsung di sini, bukan di-lift ke atas), jadi `items`/
  // `bundles`/`saleItems` BERUBAH REFERENSI begitu fetch-nya selesai --
  // efek init di bawah (yang WAJIB mendengarkan perubahan itu supaya
  // prefill paket/draf tidak salah dianggap "nonaktif" sebelum data
  // termuat) akan RE-RUN dan menimpa ulang customerName/quantities ke
  // kosong kalau staf sempat mulai mengetik SEBELUM fetch selesai. Ref
  // ini memastikan body efek cuma benar-benar menjalankan inisialisasi
  // SEKALI per sesi "modal terbuka" -- begitu katalog termuat dan init
  // pertama selesai, perubahan referensi items/bundles/saleItems
  // berikutnya (mis. refresh di belakang layar) tidak lagi menimpa isian
  // staf. Direset ke false setiap modal ditutup (isOpen false).
  const didInitForOpenSessionRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      didInitForOpenSessionRef.current = false;
      return;
    }
    if (didInitForOpenSessionRef.current) return;
    // Nunggu katalog termuat HANYA kalau memang dibutuhkan (prefill
    // paket/draf/pesanan online) -- form kosong biasa (kasus PALING
    // SERING dipakai) tidak boleh menunggu sama sekali, supaya staf yang
    // langsung mengetik begitu modal terbuka tidak kena race: menunggu
    // di sini untuk SEMUA kasus sempat menyebabkan isian staf tertimpa
    // kosong begitu fetch items/bundles/saleItems selesai beberapa saat
    // kemudian (ditemukan lewat Playwright, 24 Nov 2026).
    const needsCatalogReady = !!requestPrefill || !!draftId || !!preselectedBundleId;
    if (needsCatalogReady && (itemsLoading || bundlesLoading || saleItemsLoading)) return;
    didInitForOpenSessionRef.current = true;
    setSummaryExpanded(false);
    setExpandedBundleKeys(new Set());
    if (requestPrefill) {
      activeDraftIdRef.current = null;
      setStartDate(requestPrefill.startDate);
      setEndDate(requestPrefill.endDate);

      // Paket Alat Tahap 2 — kelompokkan baris ber-bundleInstanceId sama
      // jadi satu pilihan paket (bukan alat lepas satu-satu), KECUALI
      // bundle-nya sudah dinonaktifkan/dihapus dari katalog sejak
      // pesanan masuk — fallback ke komponen lepas (dari snapshot
      // bundleName+quantity pesanan ini, bukan resep live yang mungkin
      // sudah berubah) + peringatan non-blocking.
      const plainQuantities: Record<string, number> = {};
      const nextBundleQuantities: Record<string, number> = {};
      const nextBundleInstanceIds: Record<string, string> = {};
      const fallbackBundleNames = new Set<string>();
      const groupsByInstance = new Map<string, typeof requestPrefill.items>();
      for (const item of requestPrefill.items) {
        if (!item.bundleInstanceId) {
          plainQuantities[item.itemId] = (plainQuantities[item.itemId] ?? 0) + item.quantity;
          continue;
        }
        const group = groupsByInstance.get(item.bundleInstanceId) ?? [];
        group.push(item);
        groupsByInstance.set(item.bundleInstanceId, group);
      }
      for (const group of groupsByInstance.values()) {
        const bundleId = group[0].bundleId!;
        const liveBundle = bundles.find((b) => b.id === bundleId);
        if (liveBundle) {
          // instance_id BARU (bukan dipakai ulang dari pesanan) —
          // instance harus unik per transaksi akhir, sama seperti
          // bundle yang baru dipilih manual oleh staf.
          nextBundleQuantities[bundleId] = group[0].bundleQuantity ?? 1;
          nextBundleInstanceIds[bundleId] = crypto.randomUUID();
        } else {
          for (const item of group) {
            plainQuantities[item.itemId] = (plainQuantities[item.itemId] ?? 0) + item.quantity;
          }
          fallbackBundleNames.add(group[0].bundleName ?? 'paket');
        }
      }
      setQuantities(plainQuantities);
      setBundleQuantities(nextBundleQuantities);
      setBundleInstanceIds(nextBundleInstanceIds);
      setBundleComponentOverrides({});
      // Barang Jual di Pesanan Online (migration 089) -- harga TIDAK
      // diprefill (selalu dari katalog SAAT Konfirmasi, lewat
      // saleQuantities+saleItems live yang sudah ada). Barang yang sejak
      // pesanan masuk sudah nonaktif ATAU berubah jadi jasa dibuang
      // dengan peringatan non-blocking (bukan diam-diam hilang) --
      // deteksi "nonaktif" lewat tidak-ditemukan di `saleItems` (hook
      // sudah memfilter deactivated_at, lihat useSaleItems.ts).
      const nextSaleQuantities: Record<string, number> = {};
      const droppedSaleItemNames: string[] = [];
      const lowStockSaleItemNames: string[] = [];
      for (const s of requestPrefill.saleItems) {
        const liveSaleItem = saleItems.find((si) => si.id === s.saleItemId);
        if (!liveSaleItem || liveSaleItem.is_service) {
          droppedSaleItemNames.push(liveSaleItem?.name ?? 'barang jual');
          continue;
        }
        if (liveSaleItem.stock < s.quantity) {
          lowStockSaleItemNames.push(`${liveSaleItem.name} (stok ${liveSaleItem.stock})`);
        }
        nextSaleQuantities[s.saleItemId] = s.quantity;
      }
      setSaleQuantities(nextSaleQuantities);
      setSaleItemPrefillWarning(
        [
          droppedSaleItemNames.length > 0
            ? `${droppedSaleItemNames.join(', ')} dari pesanan ini sudah tidak aktif/berubah jadi jasa sejak pesanan masuk — dihapus dari daftar, mohon tambahkan manual kalau masih relevan.`
            : null,
          lowStockSaleItemNames.length > 0 ? `Stok tidak cukup untuk ${lowStockSaleItemNames.join(', ')} — mohon sesuaikan jumlahnya.` : null,
        ]
          .filter(Boolean)
          .join(' ') || null,
      );
      setBundlePrefillWarning(
        fallbackBundleNames.size > 0
          ? `Paket ${Array.from(fallbackBundleNames).join(', ')} sudah diubah/dinonaktifkan sejak pesanan masuk — alat tetap terisi otomatis, mohon periksa jumlah & harga.`
          : null,
      );
      setCustomerName(requestPrefill.customerName);
      setPaymentPlan(requestPrefill.paymentPlan ?? '');
      // Review -c1 (tahap 4, poin 2): customer_phone dari booking_requests
      // tersimpan dalam bentuk kanonik "628xxx" (lihat normalizePhone() di
      // backend/src/routes/bookingRequests.ts) — vendor biasa mengetik dan
      // membaca nomor dalam bentuk lokal "08xx", jadi dikonversi balik di
      // sini SAAT prefill, murni tampilan (nilai yang disimpan ke booking
      // baru tetap dari field customerPhone, boleh dalam bentuk apapun
      // vendor ketik/edit).
      const localPhone = requestPrefill.customerPhone.startsWith('62')
        ? '0' + requestPrefill.customerPhone.slice(2)
        : requestPrefill.customerPhone;
      setCustomerPhone(localPhone);
      // Pelanggan + Member/Diskon (brief 23 Nov 2026, poin D koordinator)
      // -- kalau nomor WA pemesan cocok pelanggan yang SUDAH ADA, otomatis
      // terpilih supaya diskon jenisnya ikut terpakai saat Konfirmasi
      // (bukan selalu dianggap pelanggan baru seperti sebelumnya).
      setSelectedCustomerId(null);
      setSelectedCustomer(null);
      setApplyDiscount(true);
      setSelectedVoucherId(null);
      setDpMatchedTotal(false);
      setDepositAmountTouched(false);
      // Potongan Harga Manual (migration 092) -- TIDAK pernah ikut
      // prefill Pesanan Online (bukan bagian booking_requests), dan modal
      // ini TIDAK unmount antar buka-tutup -- WAJIB direset eksplisit di
      // sini, bukan cuma andalkan default useState (temuan koordinator
      // 7 Des 2026, pola sama dpMatchedTotal/summaryExpanded).
      setManualDiscountAmountInput('0');
      setManualDiscountReason('');
      setTransactionNote(requestPrefill.note ?? '');
      findCustomerByPhone(business.id, localPhone).then((match) => {
        if (match) {
          setSelectedCustomerId(match.id);
          setSelectedCustomer(match);
          setCustomerName(match.name);
          setCustomerAddress(match.address ?? '');
        }
      });
    } else {
      function resetBlank() {
        const initialStart = preselectedStartDate || todayStr();
        setStartDate(initialStart);
        setEndDate(business.rental_day_mode === 'per_malam' ? addDaysStr(initialStart, 1) : initialStart);
        setQuantities(preselectedItemId ? { [preselectedItemId]: 1 } : {});
        setBundleQuantities(preselectedBundleId ? { [preselectedBundleId]: 1 } : {});
        setBundleInstanceIds(preselectedBundleId ? { [preselectedBundleId]: crypto.randomUUID() } : {});
        setBundleComponentOverrides({});
        setSaleQuantities({});
        setBundlePrefillWarning(null);
        setSaleItemPrefillWarning(null);
        setCustomerName('');
        setCustomerPhone('');
        setPickedUpNow(false);
        setSelectedCustomerId(null);
        setSelectedCustomer(null);
        setApplyDiscount(true);
        setSelectedVoucherId(null);
        setCustomerAddress('');
        setDepositType('ktp');
        setDepositNote('');
        setDepositAmount('');
        setNoDepositConfirmed(false);
        setExtraCharges([]);
        setDpPaid('0');
        setDpMatchedTotal(false);
        setDepositAmountTouched(false);
        setDpMethod('');
        setDraftResumeWarning(null);
        setDraftHadPhoto(false);
        // Potongan Harga Manual (migration 092) -- bukan harga, tapi TETAP
        // tidak disimpan di draf (pola sama extraCharges, keputusan
        // koordinator 7 Des 2026: cukup direset, tidak perlu field draf
        // baru) -- WAJIB direset eksplisit di sini (modal tidak unmount).
        setManualDiscountAmountInput('0');
        setManualDiscountReason('');
        setTransactionNote('');
      }

      // Draf Transaksi / Keranjang (brief 23 Nov 2026) -- draf DICEK ULANG
      // saat dilanjutkan (bagian C brief), bukan dipercaya mentah-mentah:
      // alat/paket/barang nonaktif dibuang, harga dihitung ulang dari
      // `items`/`bundles`/`saleItems` LIVE (sudah difilter aktif-saja oleh
      // hook masing-masing, lihat deactivated_at di hook-nya) bukan dari
      // draf, jenis diskon pelanggan dibaca ulang (bukan disimpan di
      // draf), dan tanggal yang sudah lewat diminta dipilih ulang (jangan
      // diam-diam diganti).
      const draft = draftId ? getBookingDraft(business.id, draftId) : null;
      if (draft) {
        activeDraftIdRef.current = draft.id;
        const d = draft.data;
        const droppedNames: string[] = [];

        const liveItemIds = new Set(items.map((i) => i.id));
        const nextQuantities: Record<string, number> = {};
        for (const [itemId, qty] of Object.entries(d.quantities)) {
          if (liveItemIds.has(itemId)) nextQuantities[itemId] = qty;
          else droppedNames.push('alat');
        }

        const liveBundleIds = new Set(bundles.map((b) => b.id));
        const nextBundleQuantities: Record<string, number> = {};
        const nextBundleInstanceIds: Record<string, string> = {};
        const nextBundleOverrides: Record<string, Record<string, number>> = {};
        for (const [bundleId, qty] of Object.entries(d.bundleQuantities)) {
          if (liveBundleIds.has(bundleId)) {
            nextBundleQuantities[bundleId] = qty;
            if (d.bundleInstanceIds[bundleId]) nextBundleInstanceIds[bundleId] = d.bundleInstanceIds[bundleId];
            if (d.bundleComponentOverrides[bundleId]) nextBundleOverrides[bundleId] = d.bundleComponentOverrides[bundleId];
          } else {
            droppedNames.push('paket');
          }
        }

        const liveSaleItemIds = new Set(saleItems.map((s) => s.id));
        const nextSaleQuantities: Record<string, number> = {};
        for (const [saleItemId, qty] of Object.entries(d.saleQuantities)) {
          if (liveSaleItemIds.has(saleItemId)) nextSaleQuantities[saleItemId] = qty;
          else droppedNames.push('barang jual');
        }

        const today = todayStr();
        const datesExpired = (d.startDate && d.startDate < today) || (d.endDate && d.endDate < today);

        setQuantities(nextQuantities);
        setBundleQuantities(nextBundleQuantities);
        setBundleInstanceIds(nextBundleInstanceIds);
        setBundleComponentOverrides(nextBundleOverrides);
        setSaleQuantities(nextSaleQuantities);
        setBundlePrefillWarning(null);
        setSaleItemPrefillWarning(null);
        setCustomerName(d.customerName);
        setCustomerPhone(d.customerPhone);
        setCustomerAddress(d.customerAddress);
        setSelectedCustomerId(d.selectedCustomerId);
        setSelectedCustomer(null); // dibaca ulang live di bawah, bukan dari draf
        setApplyDiscount(d.applyDiscount);
        setSelectedVoucherId(null); // voucher TIDAK disimpan di draf, dibaca ulang live saat dibuka
        if (datesExpired) {
          setStartDate('');
          setEndDate('');
        } else {
          setStartDate(d.startDate);
          setEndDate(d.endDate);
        }
        setPickedUpNow(datesExpired ? false : d.pickedUpNow);
        setDepositType(d.depositType as DepositType);
        setDepositNote(d.depositNote);
        // Draf lama (sebelum MoneyInput, brief kolom rupiah 30 Nov 2026) bisa
        // berisi string ketikan APA ADANYA, termasuk salah format seperti
        // "45.000" (bug asli: Number("45.000")=45) -- disanitasi ke digit
        // kanonik SEKALI saat draf dimuat, supaya tampilan & nilai submit
        // selalu konsisten, bukan menampilkan "45.000" tapi mengirim 45.
        setDepositAmount(sanitizePastedAmount(d.depositAmount));
        setNoDepositConfirmed(d.noDepositConfirmed);
        setExtraCharges([]);
        setDpPaid(sanitizePastedAmount(d.dpPaid));
        setDpMatchedTotal(false);
        setDepositAmountTouched(false);
        setDpMethod(d.dpMethod);
        setAutoOpenWA(d.autoOpenWA);
        setDraftHadPhoto(d.hadPhoto);
        // Potongan Harga Manual -- TIDAK disimpan di draf (pola extraCharges),
        // selalu direset saat draf dilanjutkan.
        setManualDiscountAmountInput('0');
        setManualDiscountReason('');
        // Catatan Transaksi -- draf lama (sebelum fitur ini) tidak punya
        // field ini sama sekali -> kosong.
        setTransactionNote(d.transactionNote ?? '');

        if (d.selectedCustomerId) {
          findCustomerById(d.selectedCustomerId).then((match) => {
            if (match) setSelectedCustomer(match);
          });
        }

        const warnings: string[] = [];
        if (droppedNames.length > 0) {
          const unique = Array.from(new Set(droppedNames));
          warnings.push(`${unique.join(', ')} yang sudah nonaktif dibuang dari draf ini.`);
        }
        if (datesExpired) warnings.push('Tanggal draf ini sudah lewat — pilih ulang Mulai Sewa/Kembali.');
        if (d.hadPhoto) warnings.push('Foto pelanggan tidak ikut tersimpan di draf — perlu diambil ulang kalau diperlukan.');
        setDraftResumeWarning(warnings.length > 0 ? warnings.join(' ') : null);
      } else {
        activeDraftIdRef.current = null;
        resetBlank();
      }
    }
    setItemSearchQuery('');
    setBundleSearchQuery('');
    setSaleSearchQuery('');
    setShowSuggestions(false);
    setHistorySummary(null);
    clearCustomerSuggestions();
    setCustomerPhotoKey('');
    setCustomerPhotoPreview('');
    setError(null);
    // bundles/items/saleItems (+ loading flag masing-masing) sengaja
    // masuk dependency -- hook masing-masing mulai dari array kosong
    // SELAMA loading=true; tanpa ini, prefill paket/resume draf yang
    // terjadi SEBELUM data termuat akan salah dianggap "tidak
    // ditemukan/nonaktif" padahal valid. didInitForOpenSessionRef di atas
    // memastikan body efek ini cuma jalan SEKALI (begitu loading selesai)
    // per sesi modal terbuka -- perubahan referensi items/bundles/
    // saleItems setelahnya (mis. refresh latar belakang) TIDAK memicu
    // reset ulang yang akan menimpa isian staf yang sedang diketik.
  }, [
    isOpen,
    itemsLoading,
    bundlesLoading,
    saleItemsLoading,
    preselectedItemId,
    preselectedBundleId,
    preselectedStartDate,
    requestPrefill,
    draftId,
    business.rental_day_mode,
    business.id,
    bundles,
    items,
    saleItems,
  ]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  const days = useMemo(
    () => rentalDays(startDate, endDate, business.rental_day_mode),
    [startDate, endDate, business.rental_day_mode],
  );

  const selectedEntries = useMemo(
    () => Object.entries(quantities).filter(([, qty]) => qty > 0),
    [quantities],
  );

  const filteredItems = useMemo(() => {
    // Koreksi koordinator (brief cari-paket-barang-jual 30 Nov 2026,
    // disetujui Andi): alat yang SUDAH DIPILIH (qty>0) tetap tampil
    // walau tidak cocok kata kunci -- sama aturan kotak cari Paket/
    // Barang Jual yang baru. Pencocokan field sendiri SEKARANG pakai
    // matchesSearchQuery (AND-per-token, OR antar-field) -- field yang
    // dicari TETAP SAMA seperti sebelumnya (nama/kategori/varian/
    // ukuran/warna), cuma cara mencocokkannya yang diseragamkan (lihat
    // utils/search.ts, dibuktikan superset dari OR-tunggal lama lewat
    // unit test, jadi tidak ada hasil lama yang hilang).
    return filterKeepingSelected(
      items,
      deferredItemSearchQuery,
      (item) => [item.name, item.category, item.variant, item.size, item.color],
      (item) => (quantities[item.id] ?? 0) > 0,
    );
  }, [items, deferredItemSearchQuery, quantities]);

  const selectedBundleEntries = useMemo(
    () => Object.entries(bundleQuantities).filter(([, qty]) => qty > 0),
    [bundleQuantities],
  );

  // Kotak cari Paket (brief 30 Nov 2026) -- haystack = nama paket + nama
  // SEMUA komponennya (brief: "Paket: cocok nama ATAU nama alat
  // komponennya"). "Terpilih" = qty>0 di bundleQuantities (sudah
  // mencakup pilihan manual, prefill Pesanan Online, DAN draf yang
  // dilanjutkan -- semuanya menulis ke state yang sama ini, bukan jalur
  // terpisah) -- tetap tampil walau tidak cocok kata kunci.
  const filteredBundles = useMemo(
    () =>
      filterKeepingSelected(
        bundles,
        deferredBundleSearchQuery,
        (bundle) => [bundle.name, ...bundle.bundle_items.map((bi) => items.find((i) => i.id === bi.item_id)?.name)],
        (bundle) => (bundleQuantities[bundle.id] ?? 0) > 0,
      ),
    [bundles, deferredBundleSearchQuery, items, bundleQuantities],
  );

  // Dipecah SEKALI di sini (bukan di handleSubmit/receipt masing-masing)
  // supaya preview harga di form dan payload yang dikirim selalu sama
  // persis — satu sumber per render.
  const explodedBundles = useMemo(
    () =>
      selectedBundleEntries
        .map(([bundleId, qty]) => {
          const bundle = bundles.find((b) => b.id === bundleId);
          if (!bundle) return null;
          const instanceId = bundleInstanceIds[bundleId];
          if (!instanceId) return null; // belum di-assign (lihat setBundleQuantity) -- hindari render transisional
          const exploded = explodeBundleToComponents(bundle, qty, days, items, instanceId, bundleComponentOverrides[bundleId] ?? {});
          return exploded ? { bundle, qty, exploded } : null;
        })
        .filter((b): b is NonNullable<typeof b> => b !== null),
    [selectedBundleEntries, bundles, days, items, bundleInstanceIds, bundleComponentOverrides],
  );

  const bundleComponentLines = useMemo(
    () => explodedBundles.flatMap((b) => b.exploded.lines),
    [explodedBundles],
  );

  // Barang Jual (habis pakai), v1 -- flat, TIDAK tergantung jumlah hari
  // (beda dari alat sewa di atas).
  const selectedSaleEntries = useMemo(
    () => Object.entries(saleQuantities).filter(([, qty]) => qty > 0),
    [saleQuantities],
  );
  const saleItemsTotal = selectedSaleEntries.reduce((sum, [saleItemId, qty]) => {
    const saleItem = saleItems.find((s) => s.id === saleItemId);
    return saleItem ? sum + qty * saleItem.price : sum;
  }, 0);

  // Kotak cari Barang Jual (brief 30 Nov 2026) -- haystack = nama saja.
  const filteredSaleItems = useMemo(
    () =>
      filterKeepingSelected(
        saleItems,
        deferredSaleSearchQuery,
        (saleItem) => [saleItem.name],
        (saleItem) => (saleQuantities[saleItem.id] ?? 0) > 0,
      ),
    [saleItems, deferredSaleSearchQuery, saleQuantities],
  );

  // Koreksi koordinator poin 4: pesan "Tidak ada ... yang cocok" harus
  // tampil kalau MEMANG tidak ada hasil cocok, WALAU baris terpilih
  // masih kelihatan (filteredBundles/filteredSaleItems bisa tidak kosong
  // cuma karena baris terpilih dipaksa tampil) -- dicek terpisah dari
  // daftar "some()" ke SELURUH bundles/saleItems, bukan cuma yang tampil.
  const bundleSearchHasMatches = useMemo(() => {
    if (!deferredBundleSearchQuery.trim()) return true;
    return bundles.some((bundle) =>
      matchesSearchQuery([bundle.name, ...bundle.bundle_items.map((bi) => items.find((i) => i.id === bi.item_id)?.name)], deferredBundleSearchQuery),
    );
  }, [bundles, deferredBundleSearchQuery, items]);
  const saleSearchHasMatches = useMemo(() => {
    if (!deferredSaleSearchQuery.trim()) return true;
    return saleItems.some((saleItem) => matchesSearchQuery([saleItem.name], deferredSaleSearchQuery));
  }, [saleItems, deferredSaleSearchQuery]);

  const rentalBruto =
    selectedEntries.reduce((sum, [itemId, qty]) => {
      const item = items.find((i) => i.id === itemId);
      if (!item) return sum;
      return sum + qty * itemRentalPrice(item, days);
    }, 0) + explodedBundles.reduce((sum, b) => sum + b.exploded.totalForAllInstances, 0);

  // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- pratinjau diskon
  // (rumus SAMA dengan create_booking_atomic migration 073, SUM bruto x
  // persen/100 dibulatkan). Cuma dihitung kalau pelanggan LAMA (bukan
  // baru -- belum punya histori/jenis) punya customer_type_id DAN
  // staf tidak melepasnya lewat checkbox "Terapkan diskon".
  const selectedCustomerType = selectedCustomer?.customer_type_id
    ? customerTypes.find((t) => t.id === selectedCustomer.customer_type_id)
    : null;
  let discountAmount =
    selectedCustomerType && applyDiscount
      ? computeDiscountAmount(rentalBruto, saleItemsTotal, selectedCustomerType.discount_percent, selectedCustomerType.discount_applies_to_sale_items)
      : 0;
  if (selectedCustomerType && selectedCustomerType.discount_max_amount != null) {
    discountAmount = Math.min(discountAmount, selectedCustomerType.discount_max_amount);
  }

  // Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- basis
  // bruto rumus SAMA dengan create_booking_atomic: alat+paket, DITAMBAH
  // barang jual kalau jenis pelanggan ini punya saklar "Diskon juga untuk
  // barang jual" aktif (saklar yang SAMA dipakai diskon member DAN
  // voucher). Kalau rental TIDAK menggabungkan, voucher dan diskon member
  // saling eksklusif -- dipilih yang potongannya lebih besar secara
  // otomatis (staf bisa melepas lewat checkbox masing-masing).
  const selectedVoucher = selectedVoucherId ? availableVouchers.find((v) => v.id === selectedVoucherId) : null;
  const voucherSaleItemsApplies = selectedCustomerType?.discount_applies_to_sale_items ?? false;
  const voucherBase = rentalBruto + (voucherSaleItemsApplies ? saleItemsTotal : 0);
  const rawVoucherAmount = selectedVoucher
    ? computeVoucherDiscountAmount(
        voucherBase,
        discountAmount,
        business.voucher_combine_with_member_discount,
        selectedVoucher.voucher_type,
        selectedVoucher.voucher_value,
        selectedVoucher.voucher_percent_cap
      )
    : 0;
  // Tidak gabung: otomatis pakai potongan yang lebih besar antara diskon
  // member vs voucher (staf bisa override lewat checkbox masing-masing --
  // melepas salah satu membuat perbandingan ini otomatis memilih yang
  // lain, tanpa kontrol "pilih manual" terpisah).
  //
  // voucherConflictActive menandai momen KEDUANYA sedang diminta
  // (checkbox member menyala + voucher tercentang) padahal rental ini
  // tidak menggabungkan -- bug ditemukan 8 Des 2026 lewat E2E: frontend
  // sebelumnya tetap mengirim KEDUA sinyal (apply_discount=true DAN
  // voucher_id terisi) ke create_booking_atomic walau discountAmount di
  // atas sudah "diputuskan" di layar, sehingga RPC menolak transaksi
  // dengan pesan Postgres mentah. discountAmount/voucherDiscountAmount di
  // bawah ini SUDAH jadi representasi yang benar untuk dikirim (pemenang
  // > 0, yang kalah 0) -- payload submit WAJIB memakai nilai ini (bukan
  // applyDiscount/selectedVoucherId mentah) supaya pengiriman payload
  // selalu konsisten dengan apa yang ditampilkan di layar.
  const voucherConflictActive = !business.voucher_combine_with_member_discount && !!selectedVoucher && discountAmount > 0;
  let voucherDiscountAmount = rawVoucherAmount;
  if (voucherConflictActive) {
    if (discountAmount >= rawVoucherAmount) {
      voucherDiscountAmount = 0;
    } else {
      discountAmount = 0;
    }
  }
  // Pemenang konflik ini -- dipakai baik untuk payload submit maupun baris
  // info UI di bawah "Voucher tersedia (N), terapkan?".
  const voucherConflictWinner: 'member' | 'voucher' | null = voucherConflictActive
    ? discountAmount > 0
      ? 'member'
      : 'voucher'
    : null;

  // Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) --
  // diterapkan TERAKHIR (setelah diskon member + voucher), diklem lewat
  // computeManualDiscountAmount() yang PERSIS sama dengan
  // backend/src/lib/pricing.ts (parity-tested, pricingParity.test.ts)
  // dan dengan blok potongan manual di create_booking_atomic SQL --
  // supaya total di form TIDAK PERNAH beda dari yang RPC akan hitung.
  const manualDiscountBruto = rentalBruto + (voucherSaleItemsApplies ? saleItemsTotal : 0);
  const manualDiscountRequested = Number(manualDiscountAmountInput) || 0;
  const manualDiscountAmount = computeManualDiscountAmount(manualDiscountBruto, discountAmount, voucherDiscountAmount, manualDiscountRequested);
  const manualDiscountReasonTrimmed = manualDiscountReason.trim();
  const manualDiscountReasonMissing = manualDiscountRequested > 0 && manualDiscountReasonTrimmed === '';

  const totalPrice = rentalBruto + saleItemsTotal - discountAmount - voucherDiscountAmount - manualDiscountAmount;
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- hanya baris
  // dengan nama DAN nominal terisi yang dihitung (baris kosong di
  // akhir, belum diisi, diabaikan -- pola sama Denda "Atur sendiri").
  const validExtraCharges = useMemo(
    () => extraCharges.filter((c) => c.name.trim() && Number(c.amount) > 0),
    [extraCharges],
  );
  const extraChargesTotal = validExtraCharges.reduce((sum, c) => sum + Number(c.amount), 0);
  // Dasar validasi DP/tombol "Bayar lunas" -- total sewa+barang-diskon
  // DITAMBAH biaya lain, supaya DP bisa menutup ongkir sekaligus.
  const totalPriceWithExtraCharges = totalPrice + extraChargesTotal;

  // Rincian di atas "Total Tagihan Sewa" (brief 1 Des 2026) -- MURNI dari
  // angka yang SUDAH dihitung di atas (selectedEntries/explodedBundles/
  // selectedSaleEntries/discountAmount), TIDAK ADA rumus baru. Jumlah
  // seluruh baris SELALU persis totalPrice (dibuktikan lewat test
  // transactionSummaryLines.test.ts, bukan diasumsikan di sini).
  // Dibungkus useMemo (perbaikan INP 8 Des 2026, Cloudflare Web Analytics
  // -- Presentation Delay 976ms/792ms pada input NewBookingModal) --
  // sebelumnya rekonstruksi array ini (map/filter atas selectedEntries/
  // explodedBundles/selectedSaleEntries) jalan ulang di SETIAP render
  // komponen, termasuk saat mengetik di field yang tidak mempengaruhi
  // angka ini sama sekali (nama penyewa, dsb). Dependensi persis variabel
  // yang dipakai di dalam -- TIDAK mengubah nilai yang dihasilkan sama
  // sekali (dibuktikan test suite transactionSummaryLines.test.ts/
  // pricingParity.test.ts tetap hijau, murni memoisasi).
  const summaryLines = useMemo(
    () =>
      buildTransactionSummaryLines({
        items: selectedEntries
          .map(([itemId, qty]) => {
            const item = items.find((i) => i.id === itemId);
            if (!item) return null;
            return {
              name: item.name,
              variant: item.variant,
              size: item.size,
              color: item.color,
              quantity: qty,
              subtotal: qty * itemRentalPrice(item, days),
            };
          })
          .filter((l): l is NonNullable<typeof l> => l !== null),
        bundles: explodedBundles.map((b) => ({
          name: b.bundle.name,
          quantity: b.qty,
          subtotal: b.exploded.totalForAllInstances,
          components: b.exploded.lines.map((l) => {
            const component = items.find((i) => i.id === l.item_id);
            return {
              name: component?.name ?? '(alat tidak dikenal)',
              variant: component?.variant,
              size: component?.size,
              color: component?.color,
              quantity: l.quantity,
              subtotal: l.subtotal,
            };
          }),
        })),
        saleItems: selectedSaleEntries
          .map(([saleItemId, qty]) => {
            const saleItem = saleItems.find((s) => s.id === saleItemId);
            if (!saleItem) return null;
            return { name: saleItem.name, quantity: qty, subtotal: qty * saleItem.price };
          })
          .filter((l): l is NonNullable<typeof l> => l !== null),
        discount:
          discountAmount > 0 && selectedCustomerType
            ? { label: `${selectedCustomerType.name} ${selectedCustomerType.discount_percent}%`, amount: discountAmount }
            : null,
        voucher: voucherDiscountAmount > 0 ? { amount: voucherDiscountAmount } : null,
        manualDiscount: manualDiscountAmount > 0 ? { amount: manualDiscountAmount, reason: manualDiscountReasonTrimmed || '-' } : null,
        extraCharges: validExtraCharges.map((c) => ({ name: c.name.trim(), amount: Number(c.amount) })),
      }),
    [
      selectedEntries,
      items,
      days,
      explodedBundles,
      selectedSaleEntries,
      saleItems,
      discountAmount,
      selectedCustomerType,
      voucherDiscountAmount,
      manualDiscountAmount,
      manualDiscountReasonTrimmed,
      validExtraCharges,
    ],
  );

  const remainingPayment = Math.max(0, totalPriceWithExtraCharges - (Number(dpPaid) || 0));

  // Draf Transaksi / Keranjang (brief 23 Nov 2026) -- disimpan otomatis
  // saat form berubah (debounce) dan saat ditutup TANPA Simpan. TIDAK
  // PERNAH untuk Konfirmasi Pesanan Online (requestPrefill terisi) --
  // sumbernya sudah tersimpan di booking_requests, draf baru di sini
  // cuma akan menduplikasi data yang sama.
  function buildDraftData(): BookingDraftData {
    return {
      customerName,
      customerPhone,
      customerAddress,
      selectedCustomerId,
      applyDiscount,
      startDate,
      endDate,
      pickedUpNow,
      quantities,
      bundleQuantities,
      bundleInstanceIds,
      bundleComponentOverrides,
      saleQuantities,
      depositType,
      depositNote,
      depositAmount,
      noDepositConfirmed,
      dpPaid,
      dpMethod,
      autoOpenWA,
      transactionNote,
      hadPhoto: draftHadPhoto || !!customerPhotoKey,
    };
  }

  function draftLabel(): string {
    const trimmed = customerName.trim();
    if (trimmed) return trimmed;
    return `Tanpa nama · ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
  }

  // Dipanggil dari autosave (debounced) DAN langsung (tanpa debounce) saat
  // form ditutup -- supaya draf terakhir tidak hilang kalau ditutup
  // sesaat setelah mengetik, sebelum timer debounce sempat jalan.
  function flushDraftSave() {
    if (requestPrefill) return;
    const data = buildDraftData();
    if (isDraftDataMeaningless(data)) return;
    const itemCount = selectedEntries.length + selectedBundleEntries.length;
    const { id } = saveBookingDraft(business.id, activeDraftIdRef.current, draftLabel(), itemCount, totalPrice, data);
    activeDraftIdRef.current = id;
  }

  useEffect(() => {
    if (!isOpen || requestPrefill) return;
    if (draftSaveDebounceRef.current) clearTimeout(draftSaveDebounceRef.current);
    draftSaveDebounceRef.current = setTimeout(() => {
      flushDraftSave();
    }, 800);
    return () => {
      if (draftSaveDebounceRef.current) clearTimeout(draftSaveDebounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOpen,
    requestPrefill,
    customerName,
    customerPhone,
    customerAddress,
    selectedCustomerId,
    applyDiscount,
    startDate,
    endDate,
    pickedUpNow,
    quantities,
    bundleQuantities,
    bundleInstanceIds,
    bundleComponentOverrides,
    saleQuantities,
    depositType,
    depositNote,
    depositAmount,
    noDepositConfirmed,
    dpPaid,
    dpMethod,
    paymentPlan,
    autoOpenWA,
    transactionNote,
    customerPhotoKey,
  ]);

  function handleClose() {
    if (draftSaveDebounceRef.current) clearTimeout(draftSaveDebounceRef.current);
    flushDraftSave();
    onClose();
  }

  function setBundleQuantity(bundleId: string, qty: number) {
    const clamped = Math.max(0, qty);
    setBundleQuantities((prev) => ({ ...prev, [bundleId]: clamped }));
    if (clamped === 0) {
      // Paket dilepas dari pilihan -- bersihkan instance id & override-nya
      // supaya kalau dipilih lagi nanti, mulai dari resep penuh yang segar.
      setBundleInstanceIds((prev) => {
        const next = { ...prev };
        delete next[bundleId];
        return next;
      });
      setBundleComponentOverrides((prev) => {
        const next = { ...prev };
        delete next[bundleId];
        return next;
      });
    } else if (!bundleInstanceIds[bundleId]) {
      setBundleInstanceIds((prev) => ({ ...prev, [bundleId]: crypto.randomUUID() }));
    } else {
      // bundleQty berubah (bukan baru dipilih) -- reset override supaya
      // tidak nyangkut ke resep lama (jumlah komponen efektif ikut
      // berubah mengikuti bundleQty baru, label TETAP karena ini
      // mengubah kontrol jumlah paket, bukan komponen individual).
      setBundleComponentOverrides((prev) => {
        const next = { ...prev };
        delete next[bundleId];
        return next;
      });
    }
  }

  function setBundleComponentOverride(bundleId: string, itemId: string, qty: number) {
    setBundleComponentOverrides((prev) => ({
      ...prev,
      [bundleId]: { ...(prev[bundleId] ?? {}), [itemId]: Math.max(0, qty) },
    }));
  }

  // Cocokkan pelanggan existing via nomor WA (tugas kecil 23 Nov 2026) --
  // debounce 500ms, cuma jalan kalau belum ada pelanggan terpilih (baik
  // manual dari saran maupun auto-match sebelumnya) dan staf belum
  // membatalkan match untuk nomor ini ("Bukan orang ini"). Dipisah dari
  // search-by-name (searchCustomers) di atas -- ini EXACT match
  // ternormalisasi, bukan pencarian fuzzy, dan auto-SELECT (bukan cuma
  // menampilkan daftar saran). Hook ini HARUS di atas early-return
  // `if (!isOpen) return null;` di bawah (rules-of-hooks -- hook tidak
  // boleh dipanggil kondisional), makanya dipindah ke sini, terpisah
  // dari dismissPhoneMatch()/selectCustomer() yang boleh di bawah karena
  // bukan hook.
  useEffect(() => {
    if (!isOpen || selectedCustomerId || phoneMatchDismissed) return;
    const digits = customerPhone.replace(/\D/g, '');
    if (digits.length < 9) return;
    if (phoneMatchDebounceRef.current) clearTimeout(phoneMatchDebounceRef.current);
    phoneMatchDebounceRef.current = setTimeout(async () => {
      const match = await findCustomerByPhone(business.id, customerPhone);
      if (match) {
        await selectCustomer(match, { preserveTyped: true });
        setAutoMatchedByPhone(true);
      }
    }, 500);
    return () => {
      if (phoneMatchDebounceRef.current) clearTimeout(phoneMatchDebounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhone, selectedCustomerId, phoneMatchDismissed, isOpen]);

  if (!isOpen) return null;

  function toggleItem(itemId: string, checked: boolean) {
    setQuantities((prev) => ({ ...prev, [itemId]: checked ? 1 : 0 }));
  }

  function setQuantity(itemId: string, qty: number, max: number) {
    setQuantities((prev) => ({ ...prev, [itemId]: Math.max(0, Math.min(qty, max)) }));
  }

  // Ketikan apapun setelah memilih pelanggan lama dianggap koreksi manual
  // (mis. nomor HP-nya beda dari catatan lama) — jangan diam-diam menimpa
  // data pelanggan lama itu, cukup lepas pilihannya dan perlakukan sebagai
  // pelanggan baru saat disimpan.
  function dropSelectionIfAny() {
    if (selectedCustomerId) {
      setSelectedCustomerId(null);
      setSelectedCustomer(null);
      setSelectedVoucherId(null);
      setHistorySummary(null);
    }
  }

  function handleNameChange(value: string) {
    setCustomerName(value);
    setShowSuggestions(true);
    dropSelectionIfAny();
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => searchCustomers(value), 300);
  }

  // `preserveTyped` dipakai HANYA oleh auto-match WA (jalur otomatis,
  // bukan staf memilih dari daftar saran nama) -- field yang staf SUDAH
  // ketik (non-kosong) tidak boleh ditimpa balik oleh data pelanggan
  // tersimpan (brief 20 Des 2026, bug alamat hilang). Memilih manual dari
  // daftar saran TETAP mengisi penuh seperti sebelumnya (preserveTyped
  // default false).
  async function selectCustomer(match: CustomerMatch, options?: { preserveTyped?: boolean }) {
    if (options?.preserveTyped) {
      setCustomerName((prev) => resolveAutoMatchFieldValue(prev, match.name));
      setCustomerAddress((prev) => resolveAutoMatchFieldValue(prev, match.address ?? null));
    } else {
      setCustomerName(match.name);
      setCustomerAddress(match.address ?? '');
    }
    setCustomerPhone(match.phone ?? '');
    setSelectedCustomerId(match.id);
    setSelectedCustomer(match);
    setApplyDiscount(true);
    setSelectedVoucherId(null);
    setPhoneMatchDismissed(false);
    setShowSuggestions(false);
    clearCustomerSuggestions();
    setHistorySummary(await fetchCustomerHistorySummary(match.id));
  }

  function dismissPhoneMatch() {
    setPhoneMatchDismissed(true);
    setAutoMatchedByPhone(false);
    dropSelectionIfAny();
  }

  async function handleUploadCustomerPhoto(file: File) {
    setUploadingPhoto(true);
    setError(null);
    try {
      const { key, previewDataUrl } = await uploadCustomerPhoto(session, business.id, file);
      setCustomerPhotoKey(key);
      setCustomerPhotoPreview(previewDataUrl);
    } catch (err) {
      { const message = err instanceof Error ? err.message : 'Gagal mengunggah foto.'; setError(translateNetworkError({ message }, 'save') ?? message); }
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    // subtotal (migration 034) dihitung sekali di sini dari tarif katalog
    // SAAT INI dan disimpan sebagai snapshot booking_items.subtotal —
    // bukan dihitung ulang dari katalog lagi nanti saat struk/Nota
    // ditampilkan, supaya tidak berubah kalau harga alat diedit belakangan.
    const selectedItems = [
      ...selectedEntries.map(([item_id, quantity]) => {
        const item = items.find((i) => i.id === item_id);
        return { item_id, quantity, subtotal: item ? quantity * itemRentalPrice(item, days) : undefined };
      }),
      ...bundleComponentLines,
    ];
    if (selectedItems.length === 0) {
      setError('Pilih minimal satu alat.');
      return;
    }
    if (business.min_rental_days != null && days < business.min_rental_days) {
      setError(`Minimal sewa ${business.min_rental_days} hari.`);
      return;
    }
    // Jaminan uang tanpa jumlah tidak masuk akal sebagai jaminan (beda
    // dari KTP/SIM/dsb yang memang cuma catatan identitas, tanpa angka)
    // — wajibkan di sini, DIPERKUAT lagi server-side (POST /bookings)
    // supaya jalur lain yang mungkin memanggil endpoint ini langsung
    // tidak bisa melewati validasi ini.
    if (depositType === 'uang' && !(Number(depositAmount) > 0)) {
      setError('Jumlah Deposit Uang wajib diisi (lebih dari 0) untuk jenis jaminan Uang.');
      // Peringatan inline (brief 18 Des 2026) -- pesan di bawah form
      // (setError di atas) tetap ada, TAPI staf di HP sering tidak
      // melihatnya karena field-nya jauh di atas -- scroll+focus ke
      // field supaya langsung kelihatan.
      setDepositAmountTouched(true);
      const input = depositAmountWrapperRef.current?.querySelector('input');
      input?.scrollIntoView({ block: 'center' });
      input?.focus();
      return;
    }
    // Brief 15 Nov 2026 Bagian B — walk-in tanpa jaminan wajib dikonfirmasi
    // sadar, bukan cuma lupa pilih. Tidak relevan untuk booking 'dipesan'
    // (jaminan sungguhan dikonfirmasi belakangan lewat dialog Ambil).
    if ((startDate <= todayStr() || pickedUpNow) && !depositType && !noDepositConfirmed) {
      setError('Centang konfirmasi tanpa jaminan dulu, atau pilih jenis jaminan.');
      return;
    }
    // Celah ditemukan koordinator 17 Nov 2026 (investigasi "Lebih Rp" di
    // Riwayat) -- DP tidak boleh melebihi Total Harga, DIPERKUAT lagi
    // server-side (POST /bookings, validateDpPaid()) supaya jalur lain
    // yang mungkin memanggil endpoint ini langsung tidak bisa melewati
    // validasi ini.
    if ((Number(dpPaid) || 0) > Math.round(totalPriceWithExtraCharges)) {
      setError('DP tidak boleh melebihi Total Harga.');
      return;
    }
    if (manualDiscountReasonMissing) {
      setError('Alasan potongan harga wajib diisi kalau ada potongan.');
      return;
    }

    setSubmitting(true);

    let body: {
      id: string;
      booking_number: string;
      status: string;
      discount_type_name: string | null;
      discount_percent: number | null;
      discount_amount: number;
      voucher_discount_amount: number;
      manual_discount_amount: number;
      // Catatan Transaksi (migration 095) -- noteWarning terisi kalau
      // transaksi tersimpan tapi catatannya gagal disimpan (non-blocking).
      note?: string | null;
      noteWarning?: string | null;
      // Alamat pelanggan lama (brief 20 Des 2026) -- non-blocking, pola
      // sama noteWarning.
      addressUpdateWarning?: string | null;
    };
    try {
      body = await apiFetch(session, '/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          ...(selectedCustomerId
            ? {
                customer_id: selectedCustomerId,
                // Alamat yang staf ketik untuk pelanggan LAMA (brief 20 Des
                // 2026) -- cuma dikirim kalau beda dari yang tersimpan
                // (trimmed) DAN tidak kosong (mengosongkan tidak pernah
                // menghapus alamat lama). null = tidak perlu menulis apa
                // pun, backend tidak menyentuh customers.address sama sekali.
                customer_address_update: resolveCustomerAddressUpdate(customerAddress, selectedCustomer?.address ?? null),
              }
            : { customer: { name: customerName, phone: customerPhone || null, address: customerAddress || null } }),
          customer_photo_key: customerPhotoKey || null,
          start_date: startDate,
          end_date: endDate,
          items: selectedItems,
          ...(selectedSaleEntries.length > 0
            ? { sale_items: selectedSaleEntries.map(([sale_item_id, quantity]) => ({ sale_item_id, quantity })) }
            : {}),
          deposit: depositType ? { type: depositType, amount: depositAmount, note: depositNote || null } : null,
          total_price: totalPrice,
          ...(validExtraCharges.length > 0
            ? { extra_charges: validExtraCharges.map((c) => ({ name: c.name.trim(), amount: Number(c.amount) })) }
            : {}),
          dp_paid: Number(dpPaid) || 0,
          dp_method: dpMethod || null,
          payment_plan: paymentPlan || null,
          ...(pickedUpNow ? { picked_up_now: true } : {}),
          // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- RPC yang
          // membaca persen sungguhan dari customer_types, nilai ini cuma
          // menentukan APAKAH dicoba sama sekali (staf melepas centang =
          // false). Kalau voucherConflictActive (member+voucher sama-sama
          // diminta, rental tidak menggabungkan) -- WAJIB kirim cuma SATU
          // sisi (bug 8 Des 2026: dulu applyDiscount mentah dikirim apa
          // adanya di sini walau sudah "kalah" di layar, RPC menolak
          // karena menerima KEDUA sinyal sekaligus). Checkbox-nya sendiri
          // (applyDiscount state) TIDAK diubah -- staf tetap lihat
          // centangnya menyala, cuma tidak ikut dikirim kalau kalah.
          apply_discount: voucherConflictActive ? discountAmount > 0 : applyDiscount,
          // Voucher Pelanggan Setia (migration 090) -- ownership/status
          // divalidasi ULANG di dalam RPC, id di sini cuma penunjuk mana
          // yang dipilih staf. Sama seperti di atas -- kalau kalah dalam
          // konflik, voucher_id dikirim null (voucher TETAP tercentang di
          // layar/tersedia untuk transaksi lain, cuma tidak dipakai di
          // transaksi ini).
          voucher_id: voucherConflictActive ? (voucherDiscountAmount > 0 ? selectedVoucherId : null) : selectedVoucher ? selectedVoucherId : null,
          // Potongan Harga Manual (Rp, migration 092) -- nominal
          // SUNGGUHAN diklem ULANG di dalam RPC (tidak dipercaya mentah
          // dari sini), alasan wajib kalau >0 (sudah divalidasi di form
          // lewat tombol Simpan yang dinonaktifkan, lihat JSX).
          manual_discount_amount: manualDiscountRequested,
          manual_discount_reason: manualDiscountRequested > 0 ? manualDiscountReasonTrimmed : null,
          // Catatan Transaksi (migration 095) -- divalidasi ulang di Express.
          note: transactionNote.trim() || null,
        }),
      });
    } catch (err) {
      setSubmitting(false);
      const message = (err as Error).message;
      // Jaringan/timeout diterjemahkan dulu (brief lanjutan 28 Des 2026,
      // data isian TIDAK hilang) -- baru kalau bukan itu, lewat
      // mapBookingSubmitError seperti biasa.
      setError(translateNetworkError({ message }, 'save') ?? mapBookingSubmitError(message));
      return;
    }
    setSubmitting(false);

    // Booking sudah tersimpan di server pada titik ini — kegagalan bikin
    // draft struk WA (mis. katalog lokal belum sempat refresh) tidak boleh
    // menahan modal ini tertutup atau bikin layar nyangkut.
    if (autoOpenWA && customerPhone) {
      try {
        const receiptItems = [
          ...selectedEntries
            .map(([itemId, qty]) => {
              const item = items.find((i) => i.id === itemId);
              return item
                ? { name: item.name, quantity: qty, price_per_day: item.price_per_day, subtotal: qty * itemRentalPrice(item, days) }
                : null;
            })
            .filter(
              (i): i is { name: string; quantity: number; price_per_day: number; subtotal: number } => i !== null,
            ),
          ...bundleComponentLines
            .map((line) => {
              const item = items.find((i) => i.id === line.item_id);
              return item
                ? {
                    name: item.name,
                    quantity: line.quantity,
                    price_per_day: item.price_per_day,
                    subtotal: line.subtotal,
                    bundle_instance_id: line.bundle_instance_id,
                    bundle_name: line.bundle_name,
                    bundle_quantity: line.bundle_quantity,
                  }
                : null;
            })
            .filter((i): i is NonNullable<typeof i> => i !== null),
        ];

        const receiptSaleItems = selectedSaleEntries
          .map(([saleItemId, qty]) => {
            const saleItem = saleItems.find((s) => s.id === saleItemId);
            return saleItem ? { name: saleItem.name, quantity: qty, unitPrice: saleItem.price, subtotal: qty * saleItem.price } : null;
          })
          .filter((s): s is NonNullable<typeof s> => s !== null);

        const receiptText = generateWhatsAppReceipt({
          bookingNumber: body.booking_number,
          customerName,
          customerPhone,
          startDate,
          endDate,
          items: receiptItems,
          saleItems: receiptSaleItems,
          totalPrice,
          dpPaid: Number(dpPaid) || 0,
          depositType: depositType || null,
          depositNote: depositNote || null,
          depositStatus: 'ditahan',
          depositAmount: depositType === 'uang' ? Number(depositAmount) || null : null,
          status: body.status,
          fines: [],
          businessName: business.name,
          rentalDayMode: business.rental_day_mode,
          durationLabelStyle: business.duration_label_style,
          discountTypeName: body.discount_type_name,
          discountPercent: body.discount_percent,
          discountAmount: body.discount_amount,
          voucherDiscountAmount: body.voucher_discount_amount,
          manualDiscountAmount: body.manual_discount_amount,
          note: body.note ?? null,
          // Biaya Lain (migration 087) -- bug 8 Des 2026: baris ini DULU
          // hilang total dari generateWhatsAppReceipt() di sini (satu-
          // satunya titik yang lupa), padahal Nota A4/struk thermal/
          // gambar Bagikan Nota (dibangun belakangan dari fetch Riwayat/
          // Transaksi Aktif, bukan dari state form ini) sudah benar --
          // akibatnya Total Tagihan di struk WA langsung-setelah-Simpan
          // lebih kecil dari yang sungguhan tersimpan. validExtraCharges
          // adalah array yang SAMA PERSIS dikirim ke body POST /bookings
          // di atas (snapshot form saat Simpan ditekan).
          extraCharges: validExtraCharges.map((c) => ({ name: c.name.trim(), amount: Number(c.amount) })),
        });
        window.open(getWhatsAppShareUrl(customerPhone, receiptText), '_blank');
      } catch {
        // struk WA gagal dibuat, transaksi tetap tersimpan — lanjutkan saja.
      }
    }

    // Simpan sukses -> draf itu dihapus (brief 23 Nov 2026, bagian A).
    if (activeDraftIdRef.current) {
      deleteBookingDraft(business.id, activeDraftIdRef.current);
      activeDraftIdRef.current = null;
    }
    if (body.noteWarning) {
      window.alert(body.noteWarning);
    }
    if (body.addressUpdateWarning) {
      window.alert(body.addressUpdateWarning);
    }
    onSaved(body.id);
  }

  // Satu baris rincian (brief 1 Des 2026) -- dipakai DUA KALI (blok
  // sm:hidden terpotong + blok hidden sm:block lengkap di bawah) supaya
  // tidak menulis ulang JSX-nya dua kali. Baris paket bisa diklik untuk
  // membuka/menutup nama komponennya sendiri (state TERPISAH dari
  // summaryExpanded keseluruhan) -- `keySuffix` membedakan id elemen
  // antara dua blok supaya tidak ada id duplikat di DOM yang sama.
  function renderSummaryLine(line: TransactionSummaryLine, index: number, keySuffix: string) {
    const bundleKey = `${keySuffix}-${index}`;
    const isBundle = line.kind === 'bundle' && line.components && line.components.length > 0;
    const isExpanded = expandedBundleKeys.has(bundleKey);
    return (
      <div key={bundleKey}>
        <div
          className={`flex items-center justify-between text-xs px-1 ${line.kind === 'discount' ? 'text-[#A65C2A] font-semibold' : 'text-[#26302B]'}`}
          {...(isBundle
            ? {
                role: 'button',
                tabIndex: 0,
                'aria-expanded': isExpanded,
                onClick: () =>
                  setExpandedBundleKeys((prev) => {
                    const next = new Set(prev);
                    if (next.has(bundleKey)) next.delete(bundleKey);
                    else next.add(bundleKey);
                    return next;
                  }),
                onKeyDown: (e: ReactKeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    (e.currentTarget as HTMLElement).click();
                  }
                },
                className: 'flex items-center justify-between text-xs px-1 text-[#26302B] cursor-pointer',
              }
            : {})}
        >
          <span className="flex items-center gap-1 truncate pr-2">
            {isBundle && (isExpanded ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />)}
            <span className="truncate">{line.label}</span>
          </span>
          <span className="shrink-0 font-semibold">
            {line.subtotal < 0 ? '-' : ''}
            {formatIDR(Math.abs(line.subtotal))}
          </span>
        </div>
        {isBundle && isExpanded && (
          <div className="pl-5 space-y-0.5 mt-0.5">
            {line.components!.map((c, ci) => (
              <div key={ci} className="flex items-center justify-between text-[11px] text-[#6E6853] px-1">
                <span className="truncate pr-2">{c.label}</span>
                <span className="shrink-0">{formatIDR(c.subtotal)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-2xl rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <Plus className="w-5 h-5 text-[#A65C2A]" />
            <h2 className="text-lg font-bold">Catat Transaksi Sewa Baru</h2>
          </div>
          <button onClick={handleClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Keranjang ringkas mobile (brief 23 Nov 2026, bagian B) --
            SELALU terlihat (bukan di dalam area scroll form) walau staf
            sedang menggulir memilih alat, supaya total & jumlah yang
            sudah dipilih tidak perlu digulir ulang ke bawah dulu untuk
            dilihat. Pakai totalPrice/selectedEntries/dkk yang SAMA
            dengan form & struk -- TIDAK ADA rumus harga baru di sini.
            Desktop cukup ringkasan yang sudah ada di bagian bawah form
            (tidak diduplikasi di sini, sm:hidden). Ketuk -> scroll ke
            bagian "3. Pilih Peralatan" (bukan panel -/+ terpisah yang
            akan menduplikasi state/logic stepper yang sudah ada di
            bagian itu -- penyederhanaan risiko rendah, kontrol +/- yang
            sesungguhnya tetap di satu tempat). */}
        {(selectedEntries.length > 0 || selectedBundleEntries.length > 0 || selectedSaleEntries.length > 0) && (
          <button
            type="button"
            onClick={() => document.getElementById('pilih-peralatan-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="sm:hidden shrink-0 bg-[#1E3429] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold active:bg-[#15251D] transition"
          >
            <span>
              🛒 {selectedEntries.length} alat · {selectedBundleEntries.length} paket
              {selectedSaleEntries.length > 0 ? ` · ${selectedSaleEntries.length} barang jual` : ''}
            </span>
            <span className="text-[#A65C2A]">{formatIDR(totalPrice)} ▲</span>
          </button>
        )}

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 text-xs sm:text-sm">
          {/* Review -c1: peringatan hanya-baca HARUS di PALING ATAS form,
              sebelum field apa pun — vendor tidak boleh baru tahu transaksi
              tidak bisa disimpan setelah mengisi seluruh form di depan
              pelanggan yang menunggu. Duplikat lagi di dekat tombol Simpan
              (di bawah) untuk yang sempat scroll lewat peringatan ini. */}
          {!writable && (
            <p className="text-xs font-semibold text-[#A8412E] bg-[#FAF0EE] border border-[#A8412E]/30 rounded-lg p-2.5">
              Masa aktif langganan sudah habis — transaksi baru tidak bisa disimpan. Hubungi Sewalog untuk memperpanjang
              sebelum melanjutkan.
            </p>
          )}
          {requestPrefill && (
            <div className="bg-[#F9EFE7] border border-[#A65C2A]/40 rounded-xl p-3 text-xs">
              <p className="font-bold text-[#A65C2A]">Dari pesanan online</p>
              <p className="text-[#6E6853]">
                Total sewa (harga katalog) saat pelanggan pesan: <strong className="text-[#26302B]">{formatIDR(requestPrefill.estimatedPrice)}</strong> —
                harga final tetap ditentukan di bawah dari katalog saat ini.
              </p>
            </div>
          )}
          {/* Paket Alat Tahap 2 -- paket yang dipesan pelanggan sudah
              dinonaktifkan/resep berubah sejak pesanan masuk: fallback ke
              komponen LEPAS (sudah terisi otomatis di langkah 3 di bawah,
              dari snapshot bundle_name+komponen saat pesanan masuk, BUKAN
              resep live) + peringatan non-blocking ini, bukan dibiarkan
              diam-diam hilang dari form. */}
          {bundlePrefillWarning && (
            <p className="text-[11px] text-[#A65C2A] font-semibold bg-[#FAF0EE] border border-[#A65C2A]/30 rounded-lg p-2.5">
              {bundlePrefillWarning}
            </p>
          )}
          {saleItemPrefillWarning && (
            <p className="text-[11px] text-[#A65C2A] font-semibold bg-[#FAF0EE] border border-[#A65C2A]/30 rounded-lg p-2.5">
              {saleItemPrefillWarning}
            </p>
          )}
          {draftResumeWarning && (
            <p className="text-[11px] text-[#A65C2A] font-semibold bg-[#FAF0EE] border border-[#A65C2A]/30 rounded-lg p-2.5">
              {draftResumeWarning}
            </p>
          )}
          {draftId && (
            <p className="text-[11px] text-[#6E6853] bg-[#F1EEE2] border border-[#DBD5C1] rounded-lg p-2">
              Draf belum mengunci alat. Stok dicek saat Simpan.
            </p>
          )}
          <div className="space-y-3 bg-[#F1EEE2] p-4 rounded-xl border border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B] flex items-center gap-2">
              <User className="w-4 h-4 text-[#2B4739]" />
              <span>1. Data Penyewa</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative">
                <label className="block font-semibold text-[#26302B] mb-1">Nama Penyewa *</label>
                <input
                  type="text"
                  required
                  autoComplete="off"
                  value={customerName}
                  onChange={(e) => handleNameChange(e.target.value)}
                  onFocus={() => customerSuggestions.length > 0 && setShowSuggestions(true)}
                  onBlur={() => setShowSuggestions(false)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
                {showSuggestions && customerSuggestions.length > 0 && (
                  <ul className="absolute z-10 top-full left-0 right-0 mt-1 bg-white border border-[#DBD5C1] rounded-lg shadow-lg overflow-hidden max-h-48 overflow-y-auto">
                    {customerSuggestions.map((match) => (
                      <li key={match.id}>
                        <button
                          type="button"
                          onMouseDown={() => {
                            setAutoMatchedByPhone(false);
                            selectCustomer(match);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-[#F1EEE2] transition"
                        >
                          <p className="font-semibold text-[#26302B]">{match.name}</p>
                          {(match.phone || match.address) && (
                            <p className="text-[11px] text-[#6E6853]">
                              {[match.phone, match.address].filter(Boolean).join('   •   ')}
                            </p>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {historySummary && historySummary.count > 0 && (
                  <p className="mt-1 text-[11px] text-[#2B4739] font-semibold flex items-center gap-1">
                    <History className="w-3 h-3" />
                    Pernah sewa {historySummary.count}x
                    {historySummary.lastBookingDate && `, terakhir ${formatDateIndo(historySummary.lastBookingDate, false)}`}
                  </p>
                )}
                {/* Pelanggan + Member/Diskon (brief 23 Nov 2026) -- tanda
                    jenis pelanggan + checkbox lepas diskon untuk transaksi
                    ini saja. Cuma muncul kalau pelanggan LAMA (selectedCustomer
                    terisi, dari daftar saran) punya customer_type_id. */}
                {selectedCustomerType && (
                  <label className="mt-1.5 flex items-center gap-2 text-[11px] font-semibold text-[#2B4739]">
                    <input type="checkbox" checked={applyDiscount} onChange={(e) => setApplyDiscount(e.target.checked)} className="accent-[#2B4739]" />
                    {selectedCustomerType.name} -{selectedCustomerType.discount_percent}%
                    {!applyDiscount && <span className="text-[#6E6853] font-normal">(dilepas untuk transaksi ini)</span>}
                  </label>
                )}
                {/* Voucher Pelanggan Setia (migration 090) -- cuma muncul
                    kalau pelanggan terpilih punya voucher status 'tersedia'.
                    Checkbox default tercentang (pilih voucher pertama yang
                    tersedia), staf bisa melepasnya per transaksi. */}
                {availableVouchers.length > 0 && (
                  <label className="mt-1.5 flex items-center gap-2 text-[11px] font-semibold text-[#A65C2A]">
                    <input
                      type="checkbox"
                      checked={selectedVoucherId !== null}
                      onChange={(e) => setSelectedVoucherId(e.target.checked ? availableVouchers[0].id : null)}
                      className="accent-[#A65C2A]"
                    />
                    Voucher tersedia ({availableVouchers.length}), terapkan?
                    {voucherConflictWinner && (
                      <span className="text-[#6E6853] font-normal">
                        (Dipakai yang lebih besar: {voucherConflictWinner === 'member' ? `Diskon ${selectedCustomerType?.name ?? 'Member'}` : 'Voucher Setia'})
                      </span>
                    )}
                  </label>
                )}
                {selectedCustomer?.is_watchlisted && (
                  <p className="mt-1.5 p-2 rounded-lg bg-[#FAF0EE] border border-[#A8412E]/30 text-[11px] font-semibold text-[#A8412E]">
                    ⚠ Pelanggan Waspada{selectedCustomer.note ? `: ${selectedCustomer.note}` : ''}
                  </p>
                )}
              </div>
              <div>
                <label className="block font-semibold text-[#26302B] mb-1">No. WhatsApp *</label>
                <input
                  type="tel"
                  required
                  placeholder="081234567890"
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    dropSelectionIfAny();
                    setPhoneMatchDismissed(false);
                    setAutoMatchedByPhone(false);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
                {autoMatchedByPhone && selectedCustomer && (
                  <div className="mt-1.5 p-2 rounded-lg bg-[#E8EFEA] border border-[#2B4739]/30 text-[11px] text-[#2B4739] flex items-center justify-between gap-2">
                    <span>
                      Pelanggan terdaftar: <strong>{selectedCustomer.name}</strong>
                      {selectedCustomerType ? ` · ${selectedCustomerType.name} -${selectedCustomerType.discount_percent}%` : ''}
                      {selectedCustomer.is_watchlisted ? ' · ⚠ Waspada' : ''}
                    </span>
                    <button type="button" onClick={dismissPhoneMatch} className="shrink-0 underline font-semibold">
                      Bukan orang ini
                    </button>
                  </div>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#26302B] mb-1">Alamat Singkat / Wilayah</label>
                <input
                  type="text"
                  value={customerAddress}
                  // Mengetik alamat TIDAK melepas pelanggan terpilih (bug
                  // 20 Des 2026: dulu dropSelectionIfAny() di sini bikin
                  // auto-match WA re-fire ~500ms kemudian dan menimpa balik
                  // ketikan staf dengan alamat lama/kosong dari DB). Beda
                  // dari Nama/No. WA yang memang sengaja tetap melepas
                  // pilihan kalau diubah (keputusan Andi, nomor/nama beda =
                  // kemungkinan pelanggan lain).
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#26302B] mb-1">Foto Penyewa (opsional)</label>
                {customerPhotoPreview ? (
                  <div className="flex items-center gap-3">
                    <img
                      src={customerPhotoPreview}
                      alt="Foto penyewa"
                      className="h-16 w-16 shrink-0 object-cover rounded-lg border border-[#DBD5C1]"
                    />
                    <div className="flex-1 flex flex-col gap-2">
                      <label className="flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-[#2B4739] text-[#2B4739] font-semibold text-xs hover:bg-[#F1EEE2] cursor-pointer transition">
                        <Camera className="w-4 h-4" />
                        {uploadingPhoto ? 'Mengunggah...' : 'Ganti'}
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          disabled={uploadingPhoto}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleUploadCustomerPhoto(file);
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomerPhotoKey('');
                          setCustomerPhotoPreview('');
                        }}
                        className="flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-[#A8412E]/40 text-[#A8412E] font-semibold text-xs hover:bg-[#FAF0EE] transition"
                      >
                        <Trash2 className="w-4 h-4" />
                        Hapus
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col items-center justify-center gap-1 min-h-[44px] py-3 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs shadow-sm cursor-pointer transition active:scale-95">
                      <Camera className="w-5 h-5" />
                      {uploadingPhoto ? 'Mengunggah...' : 'Ambil Foto'}
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleUploadCustomerPhoto(file);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <label className="flex flex-col items-center justify-center gap-1 min-h-[44px] py-3 rounded-xl border-2 border-[#2B4739] text-[#2B4739] font-semibold text-xs hover:bg-[#F1EEE2] cursor-pointer transition active:scale-95">
                      <Image className="w-5 h-5" />
                      {uploadingPhoto ? 'Mengunggah...' : 'Pilih dari Galeri'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleUploadCustomerPhoto(file);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
                <p className="mt-1 text-[10px] text-[#6E6853]">
                  Bukan foto KTP/dokumen — cukup foto orangnya, buat bukti siapa yang mengambil barang kalau ada
                  sengketa jaminan nanti.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3 bg-[#F1EEE2] p-4 rounded-xl border border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#2B4739]" />
              <span>2. Periode Sewa</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#26302B] mb-1">Mulai Sewa *</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => {
                    const newStart = e.target.value;
                    setStartDate(newStart);
                    if (newStart <= todayStr()) setPickedUpNow(false);
                    // Isi otomatis tanggal kembali (brief 23 Nov 2026, revisi
                    // brief Wasup 1 Des 2026 -- lihat deriveAutoEndDate()
                    // untuk urutan prioritas min/max lengkap). Mulai Sewa
                    // dikosongkan = tidak menghitung apa pun (hindari NaN).
                    if (!newStart) return;
                    const auto = deriveAutoEndDate(
                      newStart,
                      endDate,
                      business.min_rental_days,
                      business.max_rental_days,
                      business.rental_day_mode,
                    );
                    setEndDate(auto.endDate);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-semibold focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
                {/* Teks konfirmasi dd-mm-yyyy (keputusan Andi 10 Nov 2026) --
                    input type="date" bawaan ikut bahasa perangkat, ambigu. */}
                {startDate && <p className="text-[10px] text-[#6E6853] mt-1">{formatDateIndo(startDate, true)}</p>}
              </div>
              <div>
                <label className="block font-semibold text-[#26302B] mb-1">Tanggal Kembali *</label>
                <input
                  type="date"
                  required
                  min={
                    business.min_rental_days != null
                      ? endDateForDays(startDate, business.min_rental_days, business.rental_day_mode)
                      : business.rental_day_mode === 'per_malam'
                        ? addDaysStr(startDate, 1)
                        : startDate
                  }
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-semibold focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
                {endDate && <p className="text-[10px] text-[#6E6853] mt-1">{formatDateIndo(endDate, true)}</p>}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#E8EFEA] border border-[#2B4739]/30 text-[#2B4739] text-xs font-semibold flex items-center justify-between">
              <span>Durasi Sewa Terhitung:</span>
              <span className="text-sm font-extrabold">
                {formatRentalDuration(days, business.duration_label_style, business.rental_day_mode)}
              </span>
            </div>
            {startDate > todayStr() && (
              <>
                <p className="text-[11px] text-[#A65C2A] font-medium">
                  Mulai Sewa di masa depan → transaksi akan berstatus "Siap Diambil" sampai kamu tandai barang
                  sudah diambil.
                </p>
                {/* "Alat diambil sekarang" (brief 23 Nov 2026, bagian C) --
                    walk-in yang barangnya SUNGGUHAN dibawa sekarang,
                    meski Mulai Sewa dicatat di masa depan (mis. ambil
                    malam ini untuk sewa besok, toleransi perjalanan).
                    Dibatasi maksimal hari ini+2 (server menolak 422 kalau
                    lebih -- jaring pengaman, pesan ramah ditampilkan
                    lewat actionError seperti error lain). */}
                <label className="flex items-center gap-2 text-xs font-medium text-[#26302B]">
                  <input
                    type="checkbox"
                    checked={pickedUpNow}
                    onChange={(e) => setPickedUpNow(e.target.checked)}
                    className="rounded border-[#DBD5C1]"
                  />
                  Alat diambil sekarang
                </label>
                {pickedUpNow && startDate === addDaysStr(todayStr(), 2) && (
                  <p className="text-[10px] text-[#A65C2A]">Stok terkunci mulai hari ini.</p>
                )}
              </>
            )}
            {business.min_rental_days != null && days < business.min_rental_days && (
              <p className="text-[11px] text-[#A8412E] font-semibold">
                Minimal sewa {business.min_rental_days} hari.
              </p>
            )}
            {business.max_rental_days != null && days > business.max_rental_days && (
              <p className="text-[11px] text-[#A65C2A] font-semibold">
                Melebihi paket {business.max_rental_days} hari.
              </p>
            )}
            {/* Batas jam kembali tetap (migration 062) — peringatan NON-
                BLOCKING, cuma relevan untuk walk-in (ambil hari ini,
                langsung 'aktif') karena anchor jam ambilnya "sekarang".
                Dihitung dengan waktu lokal BROWSER (pola sama todayStr(),
                CLAUDE.md bagian 4 — bukan sumber kebenaran, backend
                computeDueAt() sudah punya jaring pengaman sendiri kalau
                due <= jam ambil sungguhan). */}
            {startDate === todayStr() && business.return_deadline_time && (() => {
              const nextDay = business.return_deadline_next_day || business.return_deadline_time === '00:00';
              const dueLocalDateStr = nextDay ? addDaysStr(endDate, 1) : endDate;
              const due = new Date(`${dueLocalDateStr}T${business.return_deadline_time}:00`);
              if (due.getTime() > Date.now()) return null;
              return (
                <p className="text-[11px] text-[#A65C2A] font-semibold">
                  Batas jam kembali ({business.return_deadline_time}) untuk tanggal ini sudah lewat — transaksi bisa
                  langsung tercatat berpotensi terlambat.
                </p>
              );
            })()}
          </div>

          {bundles.length > 0 && (
            <div className="space-y-2 bg-[#F1EEE2] p-4 rounded-xl border border-[#DBD5C1]">
              <h3 className="font-bold text-[#26302B]">Pilih Paket (opsional)</h3>
              {/* Kotak cari Paket -- tampil kalau jumlah paket >5 ATAU
                  kata kunci sedang terisi (koreksi koordinator poin 3:
                  supaya kotak tidak tiba-tiba hilang di tengah mengetik
                  gara-gara hasil yang cocok berkurang jadi <=5). */}
              {(bundles.length > 5 || bundleSearchQuery.trim() !== '') && (
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#6E6853]" />
                  <input
                    type="text"
                    value={bundleSearchQuery}
                    onChange={(e) => setBundleSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Cari paket (nama, alat komponen)..."
                    className="w-full pl-8 pr-8 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                  />
                  {bundleSearchQuery && (
                    <button
                      type="button"
                      aria-label="Hapus kata kunci pencarian paket"
                      onClick={() => setBundleSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E6853] hover:text-[#26302B]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
              {!bundleSearchHasMatches && (
                <p className="text-center text-[#6E6853] py-2 italic text-[11px]">Tidak ada paket yang cocok.</p>
              )}
              <div className="space-y-2">
                {filteredBundles.map((bundle) => {
                  const qty = bundleQuantities[bundle.id] ?? 0;
                  const checked = qty > 0;
                  // Paket komponennya dinonaktifkan -- items (useItems) sudah
                  // hanya berisi alat AKTIF, jadi komponen yang tidak ketemu di
                  // sana berarti nonaktif. Paket seperti ini tidak bisa dipilih.
                  const hasDeactivatedComponent = bundle.bundle_items.some((bi) => !items.some((i) => i.id === bi.item_id));
                  const instanceId = bundleInstanceIds[bundle.id];
                  const exploded =
                    checked && !hasDeactivatedComponent && instanceId
                      ? explodeBundleToComponents(bundle, qty, days, items, instanceId, bundleComponentOverrides[bundle.id] ?? {})
                      : null;
                  return (
                    <div key={bundle.id} className="rounded-lg bg-white border border-[#DBD5C1] overflow-hidden">
                      <div className="flex items-center justify-between p-2.5">
                        <label className={`flex-1 min-w-0 pr-2 flex items-center gap-2 ${hasDeactivatedComponent ? '' : 'cursor-pointer'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={hasDeactivatedComponent}
                            onChange={(e) => setBundleQuantity(bundle.id, e.target.checked ? 1 : 0)}
                            className="w-4 h-4 accent-[#2B4739] shrink-0"
                          />
                          <CatalogThumbnail
                            imageUrl={resolveBundleImageUrl(bundle, items)}
                            alt={bundle.name}
                            onOpenPreview={(url, alt) => setPreviewImage({ url, alt })}
                          />
                          <span className="min-w-0">
                            <p className="font-bold text-[#26302B] truncate">Paket {bundle.name}</p>
                            <p className="text-[9px] text-[#6E6853] font-semibold uppercase tracking-wide truncate">
                              {bundle.bundle_items
                                .map((bi) => `${items.find((i) => i.id === bi.item_id)?.name ?? '?'} ×${bi.quantity}`)
                                .join(', ')}
                            </p>
                            {exploded && (
                              <p className="text-[11px] text-[#6E6853]">
                                = <strong className="text-[#2B4739]">{formatIDR(exploded.totalForAllInstances)}</strong>
                              </p>
                            )}
                            {hasDeactivatedComponent && (
                              <p className="text-[11px] text-[#A8412E] font-semibold">
                                Salah satu alat di paket ini sudah nonaktif — tidak bisa dipilih.
                              </p>
                            )}
                          </span>
                        </label>
                        {checked && (
                          <div className="flex items-center gap-1 bg-[#F1EEE2] rounded-lg p-1 border border-[#DBD5C1] shrink-0">
                            <button
                              type="button"
                              onClick={() => setBundleQuantity(bundle.id, qty - 1)}
                              className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B] transition"
                            >
                              −
                            </button>
                            <span className="w-6 text-center font-bold text-[#26302B]">{qty}</span>
                            <button
                              type="button"
                              onClick={() => setBundleQuantity(bundle.id, qty + 1)}
                              className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B] transition"
                            >
                              +
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Rincian komponen -- bisa dikurangi/dihapus kalau
                          pelanggan tidak butuh salah satu alat di paket
                          (brief "Alat Dalam Paket Dikurangi", 15 Nov 2026).
                          Mengubah salah satu baris MELEPAS label paket (sama
                          aturan Ubah Alat) -- harga baris lain TIDAK berubah,
                          cuma porsi baris yang disentuh yang turun/hilang. */}
                      {exploded && (
                        <div className="px-2.5 pb-2.5 space-y-1 bg-[#F1EEE2]/60 border-t border-[#DBD5C1]">
                          {bundle.bundle_items.map((bi) => {
                            const recipeQtyTotal = bi.quantity * qty;
                            const overrideQty = bundleComponentOverrides[bundle.id]?.[bi.item_id];
                            const effectiveQty = overrideQty ?? recipeQtyTotal;
                            const itemName = items.find((i) => i.id === bi.item_id)?.name ?? '?';
                            const line = exploded.lines.find((l) => l.item_id === bi.item_id);
                            return (
                              <div key={bi.item_id} className="flex items-center justify-between py-1 text-[11px]">
                                <span className="text-[#26302B]">
                                  {itemName} {line ? `(${formatIDR(line.subtotal)})` : <span className="text-[#A8412E] font-semibold">dihapus</span>}
                                </span>
                                <div className="flex items-center gap-1 bg-white rounded p-0.5 border border-[#DBD5C1] shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setBundleComponentOverride(bundle.id, bi.item_id, effectiveQty - 1)}
                                    className="w-5 h-5 rounded bg-[#F1EEE2] font-bold hover:bg-[#DBD5C1] text-[#26302B]"
                                  >
                                    −
                                  </button>
                                  <span className="w-5 text-center font-bold text-[#26302B]">{effectiveQty}</span>
                                  <button
                                    type="button"
                                    onClick={() => setBundleComponentOverride(bundle.id, bi.item_id, Math.min(recipeQtyTotal, effectiveQty + 1))}
                                    disabled={effectiveQty >= recipeQtyTotal}
                                    className="w-5 h-5 rounded bg-[#F1EEE2] font-bold hover:bg-[#DBD5C1] text-[#26302B] disabled:opacity-40"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                          {exploded.anyOverridden && (
                            <p className="text-[10px] text-[#A65C2A] font-semibold pt-1">
                              Isi paket diubah. Harga dihitung dari porsi paket, label paket dilepas untuk baris yang
                              diubah.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-[10px] text-[#6E6853] italic">
                Ketersediaan paket dicek saat Simpan (sama seperti alat satuan) — belum ditampilkan sisa stok di sini.
              </p>
            </div>
          )}

          <div id="pilih-peralatan-section" className="space-y-3 bg-[#F1EEE2] p-4 rounded-xl border border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B]">3. Pilih Peralatan ({selectedEntries.length} Jenis)</h3>

            {items.length === 0 ? (
              <p className="text-center text-[#6E6853] py-3 italic bg-white/50 rounded-lg border border-dashed border-[#DBD5C1]">
                Belum ada alat di katalog. Tambahkan dulu di tab "Katalog & Stok Alat".
              </p>
            ) : (
              <>
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#6E6853]" />
                  <input
                    type="text"
                    value={itemSearchQuery}
                    onChange={(e) => setItemSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Cari alat, varian, ukuran"
                    className="w-full pl-8 pr-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                  />
                </div>
                {filteredItems.length === 0 && (
                  <p className="text-center text-[#6E6853] py-3 italic bg-white/50 rounded-lg border border-dashed border-[#DBD5C1]">
                    Tidak ada alat yang cocok dengan pencarian.
                  </p>
                )}
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {filteredItems.map((item) => {
                  const qty = quantities[item.id] ?? 0;
                  const checked = qty > 0;
                  const subtotal = qty * itemRentalPrice(item, days);
                  const breakdown = tieredBreakdown(item, days);

                  return (
                    <div key={item.id} className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-[#DBD5C1]">
                      <label className="flex-1 min-w-0 pr-2 flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => toggleItem(item.id, e.target.checked)}
                          className="w-4 h-4 accent-[#2B4739] shrink-0"
                        />
                        <CatalogThumbnail
                          imageUrl={item.image_url}
                          alt={item.name}
                          onOpenPreview={(url, alt) => setPreviewImage({ url, alt })}
                        />
                        <span className="min-w-0">
                          <p className="font-bold text-[#26302B] truncate">{item.name}</p>
                          {/* Baris Warna dipisah sendiri (brief 24 Des 2026,
                              lanjutan Kalender) -- digabung satu baris
                              Varian+Ukuran+Warna terpotong (truncate) di HP
                              360px kalau ketiganya terisi, Warna jadi tidak
                              terbaca. Varian+Ukuran tetap satu baris (jarang
                              sepanjang itu berdua); Warna baris sendiri HANYA
                              kalau terisi -- kalau cuma Warna yang terisi,
                              tetap satu baris saja. */}
                          {/* Mobile (brief 2 Jan 2027, susun varian/ukuran/
                              warna): satu atribut satu baris, huruf biasa
                              (bukan huruf besar semua), tanpa pemisah "•" --
                              lebih mudah dibaca di layar sempit. Desktop
                              (sm ke atas) TETAP format lama (gabungan satu
                              baris, huruf besar semua) di bawah, tidak
                              disentuh. */}
                          <span className="sm:hidden">
                            {formatItemAttributeLines(item.variant, item.size, item.color).map((line) => (
                              <p key={line} className="text-[9px] text-[#6E6853] font-semibold truncate">
                                {line}
                              </p>
                            ))}
                          </span>
                          {(item.variant || item.size) && (
                            <p className="hidden sm:block text-[9px] text-[#6E6853] font-semibold uppercase tracking-wide truncate">
                              {[item.variant && `Varian: ${item.variant}`, item.size && `Ukuran: ${item.size}`].filter(Boolean).join('   •   ')}
                            </p>
                          )}
                          {item.color && (
                            <p className="hidden sm:block text-[9px] text-[#6E6853] font-semibold uppercase tracking-wide truncate">
                              Warna: {item.color}
                            </p>
                          )}
                          <p className="text-[11px] text-[#6E6853]">
                            {!checked && <>{formatIDR(item.price_per_day)}/hr</>}
                            {checked && breakdown === null && (
                              <>
                                {formatIDR(item.price_per_day)}/hr × {days} hr
                                {qty > 1 ? ` × ${qty} unit` : ''} ={' '}
                                <strong className="text-[#2B4739]">{formatIDR(subtotal)}</strong>
                              </>
                            )}
                            {checked && breakdown !== null && (
                              <>
                                {qty > 1 ? `(${breakdown}) × ${qty} unit` : breakdown} ={' '}
                                <strong className="text-[#2B4739]">{formatIDR(subtotal)}</strong>
                              </>
                            )}
                          </p>
                        </span>
                      </label>

                      {checked && (
                        <div className="flex items-center gap-1 bg-[#F1EEE2] rounded-lg p-1 border border-[#DBD5C1] shrink-0">
                          <button
                            type="button"
                            onClick={() => setQuantity(item.id, qty - 1, item.total_units)}
                            className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B] transition"
                          >
                            -
                          </button>
                          <span className="w-6 text-center font-bold text-[#26302B] text-xs">{qty}</span>
                          <button
                            type="button"
                            onClick={() => setQuantity(item.id, qty + 1, item.total_units)}
                            disabled={qty >= item.total_units}
                            className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B] transition disabled:opacity-30"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              </>
            )}
            <p className="text-[10px] text-[#6E6853]">
              Kapasitas dicek ulang otomatis saat disimpan — kalau ada alat yang sudah kepakai di tanggal itu, akan
              ditolak dengan keterangan sisa stok.
            </p>
          </div>

          {/* Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- bagian
              lipat, HANYA tampil kalau business punya >=1 barang jual
              aktif. Flat (tanpa jumlah hari), maks stepper = stok. */}
          {saleItems.length > 0 && (
            <details className="space-y-3 bg-[#F1EEE2] p-4 rounded-xl border border-[#DBD5C1]">
              <summary className="font-bold text-[#26302B] cursor-pointer flex items-center gap-2">
                <span>Tambahan: barang jual {selectedSaleEntries.length > 0 ? `(${selectedSaleEntries.length})` : ''}</span>
              </summary>
              {(saleItems.length > 5 || saleSearchQuery.trim() !== '') && (
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#6E6853]" />
                  <input
                    type="text"
                    value={saleSearchQuery}
                    onChange={(e) => setSaleSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Cari barang jual..."
                    className="w-full pl-8 pr-8 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                  />
                  {saleSearchQuery && (
                    <button
                      type="button"
                      aria-label="Hapus kata kunci pencarian barang jual"
                      onClick={() => setSaleSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E6853] hover:text-[#26302B]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
              {!saleSearchHasMatches && (
                <p className="text-center text-[#6E6853] py-2 italic text-[11px]">Tidak ada barang yang cocok.</p>
              )}
              <div className="space-y-1.5 pt-2">
                {filteredSaleItems.map((saleItem) => {
                  const qty = saleQuantities[saleItem.id] ?? 0;
                  return (
                    <div key={saleItem.id} className="flex items-center justify-between p-2 rounded-lg bg-white border border-[#DBD5C1]">
                      <div className="flex-1 min-w-0 pr-2 flex items-center gap-2">
                        <CatalogThumbnail
                          imageUrl={saleItem.image_url}
                          alt={saleItem.name}
                          onOpenPreview={(url, alt) => setPreviewImage({ url, alt })}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-[#26302B] text-xs truncate">
                            {saleItem.name}
                            {saleItem.is_service && (
                              <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#2B4739]/10 text-[#2B4739]">Jasa</span>
                            )}
                          </p>
                          <p className="text-[11px] text-[#6E6853]">
                            {formatIDR(saleItem.price)}
                            {!saleItem.is_service && ` · Stok: ${saleItem.stock}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 bg-[#F1EEE2] rounded-lg p-1 border border-[#DBD5C1] shrink-0">
                        <button
                          type="button"
                          onClick={() => setSaleQuantities((prev) => ({ ...prev, [saleItem.id]: Math.max(0, qty - 1) }))}
                          className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B] transition"
                        >
                          -
                        </button>
                        <span className="w-6 text-center font-bold text-[#26302B] text-xs">{qty}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSaleQuantities((prev) => ({
                              ...prev,
                              [saleItem.id]: saleItem.is_service ? qty + 1 : Math.min(saleItem.stock, qty + 1),
                            }))
                          }
                          disabled={!saleItem.is_service && qty >= saleItem.stock}
                          className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B] transition disabled:opacity-30"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {saleItemsTotal > 0 && (
                <p className="text-[11px] text-[#26302B] font-semibold">Subtotal barang jual: {formatIDR(saleItemsTotal)}</p>
              )}
            </details>
          )}

          {/* Catatan Transaksi (migration 095) -- opsional, ikut tampil di
              struk/Nota pelanggan (dijelaskan di teks bantuan). */}
          <div>
            <label htmlFor="transaction-note" className="block text-sm font-semibold text-[#26302B] mb-1">
              Catatan transaksi <span className="font-normal text-[#6E6853]">(opsional)</span>
            </label>
            <textarea
              id="transaction-note"
              rows={2}
              maxLength={TRANSACTION_NOTE_MAX_LENGTH}
              placeholder="Contoh: diambil jam 17.00, tenda warna hijau"
              value={transactionNote}
              onChange={(e) => setTransactionNote(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-base text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
            <div className="flex justify-between gap-2 text-[11px] text-[#6E6853] mt-1">
              <span>Ikut tampil di nota/struk pelanggan. Maksimal {TRANSACTION_NOTE_MAX_LENGTH} karakter.</span>
              <span className="shrink-0 tabular-nums" aria-live="polite">{transactionNote.length}/{TRANSACTION_NOTE_MAX_LENGTH}</span>
            </div>
          </div>

          <div className="space-y-3 bg-[#F1EEE2] p-4 rounded-xl border border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2B4739]" />
              <span>4. Jaminan & Pembayaran</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#26302B] mb-1">Jenis Jaminan</label>
                <select
                  value={depositType}
                  onChange={(e) => setDepositType(e.target.value as DepositType)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-semibold focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                >
                  <option value="">Tanpa jaminan</option>
                  <option value="ktp">{depositLabel('ktp')}</option>
                  <option value="sim">{depositLabel('sim')}</option>
                  <option value="stnk">{depositLabel('stnk')}</option>
                  <option value="paspor">{depositLabel('paspor')}</option>
                  <option value="uang">{depositLabel('uang')}</option>
                  <option value="lainnya">{depositLabel('lainnya')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#26302B] mb-1">Catatan Identitas Jaminan</label>
                <input
                  type="text"
                  placeholder={depositType ? `Contoh: ${depositLabel(depositType)} a.n. ${customerName || 'Penyewa'}` : ''}
                  value={depositNote}
                  onChange={(e) => setDepositNote(e.target.value)}
                  disabled={!depositType}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739] disabled:opacity-50"
                />
                <p className="text-[11px] text-[#6E6853] mt-1">
                  Cukup tulis jenis &amp; nama (mis. KTP a.n. Budi) — tidak perlu menulis nomor KTP/SIM.
                </p>
              </div>

              {depositType === 'uang' && (
                <div className="sm:col-span-2" ref={depositAmountWrapperRef}>
                  <label className="block font-semibold text-[#26302B] mb-1">Jumlah Deposit Uang (Rp) *</label>
                  <MoneyInput
                    value={depositAmount}
                    onChange={setDepositAmount}
                    onBlur={() => setDepositAmountTouched(true)}
                    className={`w-full px-3 py-2 rounded-lg bg-white border text-[#26302B] font-bold text-base focus:outline-none focus:ring-1 ${
                      depositAmountTouched && !(Number(depositAmount) > 0)
                        ? 'border-[#A8412E] focus:ring-[#A8412E]'
                        : 'border-[#DBD5C1] focus:ring-[#2B4739]'
                    }`}
                  />
                  {depositAmountTouched && !(Number(depositAmount) > 0) && (
                    <p className="text-xs text-[#A8412E] mt-1">Isi jumlah deposit (lebih dari 0).</p>
                  )}
                </div>
              )}

              {/* Brief 15 Nov 2026 Bagian B — cuma muncul untuk walk-in
                  (langsung 'aktif') tanpa jaminan, supaya tidak menambah
                  friksi di kasus yang sudah mengisi jaminan atau booking
                  'dipesan' (jaminannya dikonfirmasi lewat dialog Ambil). */}
              {(startDate <= todayStr() || pickedUpNow) && !depositType && (
                <label className="sm:col-span-2 flex items-center gap-2 p-2.5 rounded-lg bg-white border border-[#DBD5C1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={noDepositConfirmed}
                    onChange={(e) => setNoDepositConfirmed(e.target.checked)}
                    className="w-4 h-4 accent-[#2B4739] shrink-0"
                  />
                  <span className="text-xs font-bold text-[#26302B]">Konfirmasi: tidak ada jaminan untuk transaksi ini</span>
                </label>
              )}

              <div>
                <label className="block font-semibold text-[#26302B] mb-1">Uang muka / dibayar sekarang</label>
                <MoneyInput
                  value={dpPaid}
                  onChange={(v) => {
                    setDpPaid(v);
                    setDpMatchedTotal(false);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-bold text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
                {/* Bagian E -- "Samakan dengan total"/"Bayar lunas" mengisi
                    DP = total SAAT INI (pola sama "Lunasi sisa" di
                    PaymentModal.tsx). Dibandingkan dengan total yang
                    DIBULATKAN (roundedTotal) secara konsisten di sini DAN
                    saat Simpan -- totalPrice pecahan bisa bikin
                    numberToCanonicalDigits membulatkan ke atas, sehingga
                    DP (hasil tombol ini) jadi > totalPrice mentah dan malah
                    kena blokir Simpan (koreksi koordinator, poin 4). */}
                {(() => {
                  const dpNum = Number(dpPaid) || 0;
                  const roundedTotal = Math.round(totalPriceWithExtraCharges);
                  const isLunas = roundedTotal > 0 && dpNum === roundedTotal;
                  if (isLunas) {
                    return <p className="mt-1 text-xs font-bold text-[#2B4739]">✓ Lunas</p>;
                  }
                  const label = dpNum > 0 ? `Samakan dengan total (${formatIDR(roundedTotal)})` : `Bayar lunas (${formatIDR(roundedTotal)})`;
                  return (
                    <button
                      type="button"
                      disabled={totalPriceWithExtraCharges <= 0}
                      onClick={() => {
                        setDpPaid(numberToCanonicalDigits(roundedTotal));
                        setDpMatchedTotal(true);
                      }}
                      className="mt-1 text-xs font-bold text-[#2B4739] underline disabled:opacity-50 disabled:no-underline"
                    >
                      {label}
                    </button>
                  );
                })()}
                {(() => {
                  const dpNum = Number(dpPaid) || 0;
                  const roundedTotal = Math.round(totalPriceWithExtraCharges);
                  if (!dpMatchedTotal || dpNum === roundedTotal) return null;
                  return (
                    <p className="mt-1 text-[11px] font-semibold text-[#A65C2A]">
                      {dpNum > roundedTotal
                        ? 'Dibayar melebihi total. Samakan dengan total dulu.'
                        : 'Total berubah, DP belum menutup total.'}
                    </p>
                  );
                })()}
              </div>
              {Number(dpPaid) > 0 && (
                <div>
                  <label className="block font-semibold text-[#6E6853] mb-1">Cara Bayar DP (opsional)</label>
                  <select
                    value={dpMethod}
                    onChange={(e) => setDpMethod(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                  >
                    <option value="">Tidak dicatat</option>
                    <option value="tunai">Tunai</option>
                    <option value="transfer">Transfer</option>
                    <option value="qris">QRIS</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block font-semibold text-[#6E6853] mb-1">Rencana Bayar (opsional)</label>
                <select
                  value={paymentPlan}
                  onChange={(e) => setPaymentPlan(e.target.value as typeof paymentPlan)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                >
                  <option value="">Tidak ditentukan</option>
                  <option value="transfer">Transfer Bank</option>
                  <option value="qris">QRIS</option>
                  <option value="cash">Tunai saat ambil</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#6E6853] mb-1">Sisa Bayar Saat Ambil</label>
                <div
                  className={
                    remainingPayment > 0
                      ? 'px-3 py-2 rounded-lg bg-[#FAF0EE] border border-[#A8412E]/30 text-[#A8412E] font-extrabold text-sm'
                      : 'px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-extrabold text-sm'
                  }
                >
                  {formatIDR(remainingPayment)}
                </div>
              </div>
            </div>

            {/* Biaya Lain (Bagian A Gelombang 3, migration 087) -- maks 5
                baris, TERPISAH dari harga sewa (summaryLines/totalPrice
                tetap murni sewa+barang-diskon, biaya lain ditambahkan
                SETELAHNYA ke totalPriceWithExtraCharges). Preset nama
                cepat mengisi baris KOSONG pertama (atau menambah baris
                baru kalau sudah penuh semua), bukan menambah baris
                duplikat tiap ditekan. */}
            <div className="space-y-2 bg-[#F1EEE2] p-3 rounded-xl border border-[#DBD5C1]">
              <p className="font-semibold text-[#26302B] text-xs">Biaya Lain (opsional)</p>
              {extraCharges.length === 0 && (
                <p className="text-[11px] text-[#6E6853]">Ongkir antar/jemput atau biaya lain di luar harga sewa.</p>
              )}
              {extraCharges.map((c, i) => (
                <div key={i} className="flex gap-2 items-center">
                  <input
                    type="text"
                    value={c.name}
                    onChange={(e) => setExtraCharges((prev) => prev.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    placeholder="mis. Ongkir antar"
                    className="flex-1 px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                  />
                  <MoneyInput
                    value={c.amount}
                    onChange={(v) => setExtraCharges((prev) => prev.map((x, j) => (j === i ? { ...x, amount: v } : x)))}
                    className="w-28 px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                  />
                  <button
                    type="button"
                    onClick={() => setExtraCharges((prev) => prev.filter((_, j) => j !== i))}
                    className="text-xs font-bold text-[#A8412E] underline"
                  >
                    Hapus
                  </button>
                </div>
              ))}
              <div className="flex gap-2 flex-wrap items-center">
                {EXTRA_CHARGE_NAME_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={extraCharges.length >= 5}
                    onClick={() => {
                      setExtraCharges((prev) => {
                        const emptyIdx = prev.findIndex((c) => !c.name.trim());
                        if (emptyIdx >= 0) {
                          return prev.map((c, j) => (j === emptyIdx ? { ...c, name: preset } : c));
                        }
                        if (prev.length >= 5) return prev;
                        return [...prev, { name: preset, amount: '' }];
                      });
                    }}
                    className="text-[11px] font-semibold text-[#2B4739] bg-white border border-[#DBD5C1] rounded-full px-2 py-1 disabled:opacity-50"
                  >
                    + {preset}
                  </button>
                ))}
                {extraCharges.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setExtraCharges((prev) => [...prev, { name: '', amount: '' }])}
                    className="text-[11px] font-bold text-[#2B4739] underline"
                  >
                    + Tambah biaya lain
                  </button>
                )}
              </div>
            </div>

            {/* Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092)
                -- TERPISAH dari diskon member (persen) dan voucher
                (otomatis), diterapkan TERAKHIR (lihat manualDiscountAmount
                di atas, diklem via computeManualDiscountAmount() yang
                parity-tested dengan RPC). Alasan WAJIB kalau nominal > 0. */}
            <div className="space-y-2 bg-[#F1EEE2] p-3 rounded-xl border border-[#DBD5C1]">
              <p className="font-semibold text-[#26302B] text-xs">Potongan Harga Manual (opsional)</p>
              <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                <div className="w-full sm:w-32 min-w-0">
                  <label className="text-[11px] text-[#6E6853] block mb-0.5 sm:hidden">Nominal</label>
                  <MoneyInput
                    value={manualDiscountAmountInput}
                    onChange={setManualDiscountAmountInput}
                    className="w-full px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <label className="text-[11px] text-[#6E6853] block mb-0.5 sm:hidden">Alasan</label>
                  <input
                    type="text"
                    value={manualDiscountReason}
                    onChange={(e) => setManualDiscountReason(e.target.value)}
                    placeholder="Alasan (wajib kalau diisi)"
                    className="w-full min-w-0 px-3 py-2 text-base rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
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
                      className="text-[11px] font-semibold text-[#2B4739] bg-white border border-[#DBD5C1] rounded-full px-2 py-1"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}
              {manualDiscountRequested > 0 && manualDiscountAmount < manualDiscountRequested && (
                <p className="text-[11px] text-[#A65C2A]">
                  Dipotong ke {formatIDR(manualDiscountAmount)} (tidak boleh melebihi sisa setelah diskon member/voucher).
                </p>
              )}
              {manualDiscountReasonMissing && <p className="text-[11px] text-[#A8412E] font-semibold">Alasan wajib diisi kalau ada potongan.</p>}
            </div>

            {/* Rincian di atas "Total Tagihan Sewa" (brief 1 Des 2026) --
                kosong (tidak ada apa pun terpilih) = tidak dirender sama
                sekali. ≤3 baris: semua baris langsung tampil di mobile
                MAUPUN desktop (tanpa tombol). >3 baris: DUA blok
                terpisah per breakpoint Tailwind (bukan JS matchMedia,
                pola mobile-first project) -- sm:hidden terpotong 3
                baris pertama + tombol buka/tutup, hidden sm:block SELALU
                lengkap. Kedua blok TIDAK PERNAH tampil bersamaan
                (display:none saling meniadakan salah satunya), jadi
                pembaca layar tidak pernah membacakan isinya dua kali
                walau keduanya ada di DOM. */}
            {summaryLines.length > 0 && (
              <div className="space-y-1">
                {summaryLines.length <= 3 ? (
                  summaryLines.map((line, i) => renderSummaryLine(line, i, 'all'))
                ) : (
                  <>
                    <div className="sm:hidden space-y-1">
                      {(summaryExpanded ? summaryLines : summaryLines.slice(0, 3)).map((line, i) => renderSummaryLine(line, i, 'mobile'))}
                      <button
                        type="button"
                        aria-expanded={summaryExpanded}
                        onClick={() => setSummaryExpanded((v) => !v)}
                        className="text-[11px] font-semibold text-[#2B4739] hover:underline px-1"
                      >
                        {summaryExpanded ? 'Sembunyikan' : `Lihat rincian (+${summaryLines.length - 3} lainnya)`}
                      </button>
                    </div>
                    <div className="hidden sm:block space-y-1">
                      {summaryLines.map((line, i) => renderSummaryLine(line, i, 'desktop'))}
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="p-3 rounded-xl bg-[#2B4739] text-[#FBFAF4] flex items-center justify-between">
              <div>
                <p className="text-[11px] text-[#DBD5C1]">Total Tagihan Sewa</p>
                <p className="text-lg font-extrabold">{formatIDR(totalPrice)}</p>
              </div>
            </div>
            {startDate && endDate && (
              <p className="text-[11px] text-[#6E6853] px-1">
                {formatRentalDuration(days, business.duration_label_style, business.rental_day_mode)} ·{' '}
                {formatDateIndo(startDate, false)} – {formatDateIndo(endDate, false)}
              </p>
            )}
          </div>

          <div className="flex items-center space-x-2 pt-1">
            <input
              type="checkbox"
              id="waCheck"
              checked={autoOpenWA}
              onChange={(e) => setAutoOpenWA(e.target.checked)}
              className="w-4 h-4 accent-[#2B4739] rounded"
            />
            <label htmlFor="waCheck" className="text-xs font-semibold text-[#26302B] cursor-pointer">
              Buka otomatis chat WhatsApp & kirim Nota Sewa Digital setelah disimpan
            </label>
          </div>

          {error && (
            <p className="text-xs font-semibold text-[#A8412E] bg-[#FAF0EE] border border-[#A8412E]/30 rounded-lg p-2.5">
              {error}
            </p>
          )}

          {!writable && (
            <p className="text-xs font-semibold text-[#A8412E] bg-[#FAF0EE] border border-[#A8412E]/30 rounded-lg p-2.5">
              Masa aktif langganan sudah habis — Catat Transaksi baru dikunci. Hubungi Sewalog untuk memperpanjang.
            </p>
          )}
          <div className="pt-3 border-t border-[#DBD5C1] flex items-center justify-end space-x-3 shrink-0">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 rounded-xl border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] font-semibold text-xs transition"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || !writable || manualDiscountReasonMissing}
              className="px-5 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-xs shadow-md transition flex items-center space-x-2 active:scale-95 disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4 text-[#A65C2A]" />
              <span>{submitting ? 'Menyimpan...' : 'Simpan & Terbitkan Nota'}</span>
            </button>
          </div>
        </form>
      </ModalPanel>
    </ModalBackdrop>
    {previewImage && (
      <ImagePreviewModal url={previewImage.url} alt={previewImage.alt} onClose={() => setPreviewImage(null)} />
    )}
    </>
  );
}
