import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Store, CheckCircle2, ExternalLink, Copy, Check, Sparkles, Loader2, XCircle, CreditCard, AlertTriangle } from 'lucide-react';
import { usePublicPage } from '../hooks/usePublicPage';
import type { PublicPageInput, DpMode, PaymentChangeLog, BankAccount } from '../hooks/usePublicPage';
import { validateBankAccounts } from '../utils/bankAccount';
import { useRegencies } from '../hooks/useRegencies';
import { RegencySelect } from './RegencySelect';
import { slugify, formatDateTimeIndo } from '../utils/formatters';
import { API_BASE_URL } from '../lib/api';
import { apiFetch } from '../lib/api';
import { resizeImageToDataUrl } from '../utils/imageResize';
import { MoneyInput } from './MoneyInput';
import { numberToCanonicalDigits } from '../utils/money';
import { normalizeSocialUsername, normalizeSocialOtherUrl } from '../utils/socialLinks';
import { validateMapsUrl, extractMapsEmbedSrc } from '../utils/mapsLink';
import { snapshotFromPage, snapshotForNewPage, serializeEtalaseSnapshot } from '../utils/etalaseSnapshot';
import type { EtalaseSnapshot } from '../utils/etalaseSnapshot';
import { UnsavedChangesBar } from './UnsavedChangesBar';
import { registerUnsavedChangesGuard } from '../lib/unsavedChangesGuard';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Pola sama seperti PHONE_RE/normalizePhone() di backend/src/routes/
// bookingRequests.ts — disalin, bukan diimpor (frontend vs backend,
// modul terpisah). Dipakai buat validasi + normalisasi nomor WA admin
// Pesanan Online (migration 051) sebelum disimpan, konsisten dengan
// cara nomor WA pelanggan dinormalkan di form pesanan.
const ADMIN_PHONE_RE = /^(\+?62|0)8[0-9]{8,12}$/;
function normalizeAdminPhone(raw: string): string {
  const stripped = raw.replace(/[\s-]/g, '').replace(/^\+/, '');
  return stripped.startsWith('0') ? `62${stripped.slice(1)}` : stripped;
}

// VITE_TOKO_PUBLIC_BASE_URL = domain publik Etalase Online kalau custom
// domain toko.sewalog.com sudah disambungkan (lihat backend/.env.example,
// TOKO_PUBLIC_HOST — dua env var ini HARUS konsisten, satu dipakai backend
// buat routing+OG tags, satu dipakai di sini cuma buat menampilkan link
// yang benar ke vendor). Kalau belum di-set (dev lokal), fallback ke
// {API_BASE_URL}/toko — cocok dengan jalur /toko/:slug yang selalu aktif
// di backend apapun konfigurasinya.
const TOKO_BASE_URL = import.meta.env.VITE_TOKO_PUBLIC_BASE_URL ?? `${API_BASE_URL}/toko`;

export function EtalaseOnlineScreen({
  session,
  businessId,
  businessName,
  businessPhone,
  businessAddress,
}: {
  session: Session;
  businessId: string;
  businessName: string;
  businessPhone: string | null;
  businessAddress: string | null;
}) {
  const { page, loading, savePublicPage, checkSlugAvailable, fetchLatestPaymentChange, fetchCurrentTerms, saveRentalTerms } =
    usePublicPage(businessId);
  const { provinces, regencies } = useRegencies();

  const [published, setPublished] = useState(false);
  const [slug, setSlug] = useState('');
  // Rencana tahap 4 — kartu "Pesanan Online" (2.4/2.8/2.8b).
  const [acceptOnlineOrders, setAcceptOnlineOrders] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const [payTransferEnabled, setPayTransferEnabled] = useState(false);
  // Lebih dari satu rekening bank (brief 17 Nov 2026, migration 069) --
  // elemen pertama = rekening Utama. Maks 5 (ditegakkan di handleSave
  // DAN disembunyikan tombol Tambah di UI begitu mencapai 5).
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const MAX_BANK_ACCOUNTS = 5;
  const [payQrisEnabled, setPayQrisEnabled] = useState(false);
  const [qrisImageUrl, setQrisImageUrl] = useState('');
  const [uploadingQris, setUploadingQris] = useState(false);
  const [payCashEnabled, setPayCashEnabled] = useState(false);
  const [dpMode, setDpMode] = useState<DpMode>('none');
  // number|null -- koreksi koordinator: dp_value persen bisa pecahan
  // (mis. 12.5%), dan dp_value nominal (rupiah) juga tidak boleh ditulis
  // ulang/dibulatkan kalau belum disentuh. Dulu nilainya disamakan lewat
  // numberToCanonicalDigits untuk KEDUA mode, yang membulatkan persen
  // pecahan jadi bulat hanya dengan membuka+menyimpan form -- cuma mode
  // 'fixed' (rupiah) yang boleh lewat MoneyInput/canonical digits, mode
  // 'percent' pakai input number biasa & nilai number persis.
  const [dpValue, setDpValue] = useState<number | null>(null);
  // Tahap 5 (migration 046) — batas konfirmasi per-business, jam. String
  // (bukan number) supaya input kosong sementara saat diketik ulang tidak
  // dipaksa jadi 0 — divalidasi & di-clamp 2-72 cuma saat Simpan.
  const [confirmationDeadlineHours, setConfirmationDeadlineHours] = useState('24');
  // Nomor WA admin Pesanan Online (migration 051, keputusan Andi opsi B
  // 3-4 Nov 2026) — sampai 3, label tetap "Admin 1/2/3". Admin 1 kosong
  // berarti fallback ke publicPhone (diresolve di RPC
  // get_booking_request_status, bukan di sini), jadi input-nya boleh
  // dibiarkan kosong tanpa validasi "wajib".
  const [orderAdminPhone1, setOrderAdminPhone1] = useState('');
  const [orderAdminPhone2, setOrderAdminPhone2] = useState('');
  const [orderAdminPhone3, setOrderAdminPhone3] = useState('');
  // Syarat & Ketentuan (migration 047) — disimpan lewat RPC set_rental_terms
  // TERPISAH dari handleSubmit utama (lihat handleSaveTerms di bawah), jadi
  // state+status-nya juga terpisah dari form public_pages biasa.
  const [termsContent, setTermsContent] = useState('');
  const [savingTerms, setSavingTerms] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [termsSaved, setTermsSaved] = useState(false);
  const [lastPaymentChange, setLastPaymentChange] = useState<PaymentChangeLog | null>(null);
  const [slugStatus, setSlugStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const slugDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slugCheckSeq = useRef(0);
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [regencyId, setRegencyId] = useState('');
  const [districtId, setDistrictId] = useState('');
  const [operatingHours, setOperatingHours] = useState('');
  const [publicPhone, setPublicPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  // Gelombang 2 Bagian A (sosmed) + B (Maps), migration 082. Disimpan
  // sebagai STRING APA ADANYA yang vendor ketik (belum dinormalisasi) --
  // normalisasi/validasi terjadi SAAT Simpan lewat normalizeSocialUsername
  // (frontend/src/utils/socialLinks.ts), pesan error per field ditaruh di
  // socialErrors (bukan error umum tunggal, supaya jelas field mana yang
  // salah -- lihat matriks validasi).
  const [socialInstagram, setSocialInstagram] = useState('');
  const [socialTiktok, setSocialTiktok] = useState('');
  const [socialFacebook, setSocialFacebook] = useState('');
  const [socialThreads, setSocialThreads] = useState('');
  const [socialYoutube, setSocialYoutube] = useState('');
  const [socialOtherUrl, setSocialOtherUrl] = useState('');
  const [socialErrors, setSocialErrors] = useState<Record<string, string>>({});
  // Bagian B (Maps) — field+UI menyusul (brief dikerjakan setelah A),
  // state di sini cuma supaya nilai lama tidak hilang (round-trip
  // apa adanya) sambil formnya belum ada.
  const [mapsUrl, setMapsUrl] = useState('');
  const [mapsEmbedSrc, setMapsEmbedSrc] = useState<string | null>(null);
  // Textarea tempel HTML "Sematkan peta" -- TERPISAH dari mapsEmbedSrc
  // (yang menyimpan HASIL ekstraksi/src saja). Dikosongkan lagi setelah
  // ekstraksi sukses saat Simpan -- HTML mentahnya sendiri TIDAK PERNAH
  // disimpan ke mana pun, cuma dipakai sesaat untuk diekstrak.
  const [embedPasteRaw, setEmbedPasteRaw] = useState('');
  const [showMapsOnReceipt, setShowMapsOnReceipt] = useState(false);
  const [mapsErrors, setMapsErrors] = useState<Record<string, string>>({});

  // Bar-perubahan-belum-disimpan (brief 2 Jan 2027, opsi b) -- potret
  // SERIALIZED data tersimpan terakhir (dari `page`, atau default kalau
  // belum pernah disimpan), diperbarui tiap kali efek sinkron di bawah
  // jalan (termasuk SETELAH Simpan sukses -- savePublicPage() me-refresh()
  // `page`, yang memicu efek ini lagi dengan data baru). `isDirty`
  // dibandingkan terhadap ref ini di RENDER TIME (lihat di bawah return),
  // bukan disimpan sebagai state terpisah -- supaya tidak perlu
  // setState tambahan tiap kali field form berubah.
  const savedSnapshotRef = useRef<string>('');

  // Sinkron field dari data tersimpan begitu selesai dimuat — kalau belum
  // pernah disimpan sama sekali (page === null), pre-isi slug dari nama
  // usaha, dan alamat/nomor WA publik dari Info Usaha, supaya vendor tidak
  // mulai dari form kosong sama sekali (lihat poin 2 prompt: "minta vendor
  // isi field yang belum ada kalau kosong"). Sama seperti nomor WA publik:
  // ini cuma DEFAULT awal, sekali disimpan (bahkan sama persis nilainya)
  // field ini jadi independen dari Info Usaha — ubah Info Usaha sesudahnya
  // TIDAK ikut mengubah Etalase Online punya sendiri.
  useEffect(() => {
    if (loading) return;
    if (page) {
      setPublished(page.published);
      setSlug(page.slug ?? slugify(businessName));
      setDescription(page.description ?? '');
      setAddress(page.address ?? businessAddress ?? '');
      setRegencyId(page.regency_id ?? '');
      setDistrictId(page.district_id ?? '');
      setOperatingHours(page.operating_hours ?? '');
      setPublicPhone(page.public_phone ?? businessPhone ?? '');
      setAcceptOnlineOrders(page.accept_online_orders);
      setConfirmationMessage(page.confirmation_message ?? '');
      setPayTransferEnabled(page.pay_transfer_enabled);
      setBankAccounts(page.bank_accounts ?? []);
      setPayQrisEnabled(page.pay_qris_enabled);
      setQrisImageUrl(page.qris_image_url ?? '');
      setPayCashEnabled(page.pay_cash_enabled);
      setDpMode(page.dp_mode);
      setDpValue(page.dp_value);
      setConfirmationDeadlineHours(String(page.confirmation_deadline_hours));
      setOrderAdminPhone1(page.order_admin_phone_1 ?? '');
      setOrderAdminPhone2(page.order_admin_phone_2 ?? '');
      setOrderAdminPhone3(page.order_admin_phone_3 ?? '');
      setSocialInstagram(page.social_instagram ?? '');
      setSocialTiktok(page.social_tiktok ?? '');
      setSocialFacebook(page.social_facebook ?? '');
      setSocialThreads(page.social_threads ?? '');
      setSocialYoutube(page.social_youtube ?? '');
      setSocialOtherUrl(page.social_other_url ?? '');
      setMapsUrl(page.maps_url ?? '');
      setMapsEmbedSrc(page.maps_embed_src ?? null);
      setShowMapsOnReceipt(page.show_maps_on_receipt);
      savedSnapshotRef.current = serializeEtalaseSnapshot(snapshotFromPage(page));
    } else {
      setSlug(slugify(businessName));
      setAddress(businessAddress ?? '');
      setPublicPhone(businessPhone ?? '');
      savedSnapshotRef.current = serializeEtalaseSnapshot(
        snapshotForNewPage({ businessName, businessAddress, businessPhone, slugify }),
      );
    }
    setSlugStatus('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, page]);

  const publicUrl = page?.published && page.slug ? `${TOKO_BASE_URL}/${page.slug}` : null;

  // Review -c1 (tahap 4, poin 5) — dimuat sekali terpisah dari page (bukan
  // ikut refresh tiap render form) karena murni informasional, tidak perlu
  // sinkron ke state form apa pun.
  useEffect(() => {
    fetchLatestPaymentChange().then(setLastPaymentChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  // Syarat & Ketentuan — dimuat ulang tiap kali current_terms_version_id
  // BERUBAH NILAINYA (termasuk setelah disimpan, lewat refresh() di dalam
  // saveRentalTerms), bukan cuma sekali saat mount.
  //
  // BUG yang pernah terjadi (ditemukan 1 Nov 2026): `loading` SEMPAT ikut
  // jadi dependency di sini — tapi `loading` itu milik usePublicPage()
  // SECARA KESELURUHAN, ikut ber-toggle true→false tiap kali refresh()
  // dipanggil DARI MANA PUN, termasuk tombol "Simpan" utama (public_pages
  // biasa) yang SAMA SEKALI TIDAK MENYENTUH current_terms_version_id.
  // Urutan nyata yang memicu: vendor kosongkan textarea (state lokal
  // kosong) → klik "Simpan" (utama) → refresh()-nya men-toggle loading →
  // effect ini ikut nge-fire gara-gara loading berubah → fetchCurrentTerms()
  // baca ulang current_terms_version_id yang MASIH LAMA (belum sempat
  // diubah, user belum klik "Simpan Syarat") → menimpa balik textarea
  // yang baru dikosongkan dengan teks lama dari DB, SEBELUM "Simpan
  // Syarat" sempat diklik. Akibatnya tombol "Simpan Syarat" menyimpan
  // teks LAMA lagi (sudah ketimpa), bukan kosong — terlihat seperti
  // "tidak bisa dihapus". Diperbaiki: dependency HANYA pada nilai
  // current_terms_version_id itu sendiri, bukan flag loading generik —
  // effect ini cuma boleh bereaksi ke PERUBAHAN NILAI pointer syarat,
  // titik, independen dari proses simpan lain yang sedang berjalan.
  useEffect(() => {
    fetchCurrentTerms().then((v) => setTermsContent(v?.content ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.current_terms_version_id]);

  const TERMS_TEMPLATE = `1. Penyewa wajib menunjukkan identitas asli (KTP/SIM) yang sah sebagai jaminan selama masa sewa.
2. Alat yang disewa wajib dikembalikan dalam kondisi baik, bersih, dan lengkap sesuai saat diterima.
3. Keterlambatan pengembalian dikenakan denda sesuai tarif yang berlaku di tempat kami.
4. Kerusakan atau kehilangan alat menjadi tanggung jawab penyewa dan akan dikenakan ganti rugi sesuai kondisi barang.
5. Pembatalan pesanan mohon diinformasikan sesegera mungkin lewat WhatsApp.
6. Dengan menyetujui syarat ini, penyewa dianggap telah membaca dan memahami seluruh ketentuan di atas.`;

  async function handleSaveTerms() {
    setSavingTerms(true);
    setTermsError(null);
    setTermsSaved(false);
    const { error: err } = await saveRentalTerms(termsContent.trim());
    setSavingTerms(false);
    if (err) {
      setTermsError(err);
      return;
    }
    setTermsSaved(true);
    setTimeout(() => setTermsSaved(false), 2500);
  }

  const paymentChangedRecently =
    lastPaymentChange && Date.now() - new Date(lastPaymentChange.created_at).getTime() < 7 * 24 * 60 * 60 * 1000;

  async function handleUploadQris(file: File) {
    setUploadingQris(true);
    setError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file, 800);
      const body = await apiFetch<{ url: string }>(session, '/api/uploads/qris-image', {
        method: 'POST',
        body: JSON.stringify({ businessId, image: dataUrl }),
      });
      setQrisImageUrl(body.url);
    } catch (err) {
      console.error('EtalaseOnlineScreen handleUploadQris', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setUploadingQris(false);
    }
  }

  const hasAnyPaymentMethod = payTransferEnabled || payQrisEnabled || payCashEnabled;
  // Review -c1 (tahap 4, poin 6): validasi klien HARUS sama dengan check
  // constraint DB (dp_value_matches_mode, migration 037) — persen 1-100,
  // nominal > 0 — supaya error ketahuan di form, bukan pesan Postgres
  // mentah dari savePublicPage() kalau lolos ke sana.
  function dpValidationError(): string | null {
    if (dpMode === 'percent') {
      const n = Number(dpValue);
      if (!dpValue || !Number.isFinite(n) || n < 1 || n > 100) return 'Persen DP harus antara 1-100.';
    } else if (dpMode === 'fixed') {
      const n = Number(dpValue);
      if (!dpValue || !Number.isFinite(n) || n <= 0) return 'Nominal DP harus lebih dari 0.';
    }
    return null;
  }

  // Debounced (300ms, sama seperti pola pencarian pelanggan di
  // NewBookingModal.tsx) — bukan validasi utama (unique constraint di DB +
  // savePublicPage() tetap penjaga sebenarnya, lihat komentar di
  // usePublicPage.ts), cuma feedback lebih awal sebelum Simpan.
  function queueSlugCheck(rawSlug: string) {
    if (slugDebounceRef.current) clearTimeout(slugDebounceRef.current);

    const candidate = slugify(rawSlug.trim());
    // Slug kosong, atau sama persis dengan yang sudah tersimpan buat
    // business ini sendiri — tidak perlu dicek, jelas "tersedia" ke
    // dirinya sendiri.
    if (!candidate || candidate === page?.slug) {
      setSlugStatus('idle');
      return;
    }

    setSlugStatus('checking');
    const seq = ++slugCheckSeq.current;
    slugDebounceRef.current = setTimeout(async () => {
      const { available, error: checkError } = await checkSlugAvailable(candidate);
      if (seq !== slugCheckSeq.current) return; // ada input lebih baru, abaikan hasil basi ini
      if (checkError || available === null) {
        setSlugStatus('idle');
        return;
      }
      setSlugStatus(available ? 'available' : 'taken');
    }, 300);
  }

  useEffect(() => {
    return () => {
      if (slugDebounceRef.current) clearTimeout(slugDebounceRef.current);
    };
  }, []);

  async function handleCopy() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Gagal menyalin link. Salin manual dari kotak di atas.');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const cleanSlug = slugify(slug.trim());
    if (published && !cleanSlug) {
      setError('Slug wajib diisi untuk mengaktifkan Etalase Online.');
      return;
    }
    if (published && !SLUG_PATTERN.test(cleanSlug)) {
      setError('Slug cuma boleh huruf kecil, angka, dan tanda hubung (mis. "jawa-timur-outdoor").');
      return;
    }

    // Review -c1 (tahap 4, poin 6): toggle "Terima pesanan online" cuma
    // boleh ON kalau Etalase aktif DAN minimal satu cara bayar aktif —
    // ditegakkan di sini juga (bukan cuma disabled di UI), untuk kasus
    // user sempat centang transfer/qris/cash lalu matikan lagi semua
    // sebelum Simpan sambil toggle utama masih ON dari render sebelumnya.
    if (acceptOnlineOrders && !published) {
      setError('Aktifkan Etalase Online dulu sebelum menyalakan Pesanan Online.');
      return;
    }
    if (acceptOnlineOrders && !hasAnyPaymentMethod) {
      setError('Pilih minimal satu cara bayar sebelum menyalakan Pesanan Online.');
      return;
    }
    // Lebih dari satu rekening bank (brief 17 Nov 2026) -- transfer
    // aktif wajib minimal 1 rekening, DAN tiap rekening yang ada wajib
    // nama+nomor+pemilik lengkap (DB cuma menjaga bentuk array/panjang
    // ≤5, bukan isi tiap field -- lihat migration 069).
    if (payTransferEnabled) {
      const bankAccountsError = validateBankAccounts(bankAccounts);
      if (bankAccountsError) {
        setError(bankAccountsError);
        return;
      }
    }
    const dpError = dpValidationError();
    if (dpError) {
      setError(dpError);
      return;
    }
    const deadlineHoursNum = Number(confirmationDeadlineHours);
    if (!Number.isInteger(deadlineHoursNum) || deadlineHoursNum < 2 || deadlineHoursNum > 72) {
      setError('Batas konfirmasi harus berupa angka jam antara 2-72.');
      return;
    }

    // Admin 1/2/3 (migration 051) — validasi SAMA seperti form pesanan
    // (ADMIN_PHONE_RE), tapi semuanya opsional (string kosong dilewati,
    // bukan ditolak) — Admin 1 kosong fallback ke publicPhone di RPC,
    // Admin 2/3 kosong ya memang tidak dipakai.
    const adminPhoneFields: [string, string, string][] = [
      [orderAdminPhone1, 'Admin 1', 'order_admin_phone_1'],
      [orderAdminPhone2, 'Admin 2', 'order_admin_phone_2'],
      [orderAdminPhone3, 'Admin 3', 'order_admin_phone_3'],
    ];
    const normalizedAdminPhones: Record<string, string | null> = {};
    for (const [raw, label, key] of adminPhoneFields) {
      const trimmed = raw.trim();
      if (!trimmed) {
        normalizedAdminPhones[key] = null;
        continue;
      }
      if (!ADMIN_PHONE_RE.test(trimmed.replace(/[\s-]/g, ''))) {
        setError(`Nomor WA ${label} tidak valid. Pakai format 08xx atau +62xx.`);
        return;
      }
      normalizedAdminPhones[key] = normalizeAdminPhone(trimmed);
    }

    // Gelombang 2 Bagian A (sosmed) — normalisasi tiap field, kumpulkan
    // SEMUA error sekaligus (bukan berhenti di field pertama) supaya
    // vendor tidak perlu Simpan berkali-kali cuma untuk menemukan field
    // berikutnya yang salah juga.
    const nextSocialErrors: Record<string, string> = {};
    const igResult = normalizeSocialUsername('instagram', socialInstagram);
    if (igResult.error) nextSocialErrors.instagram = igResult.error;
    const ttResult = normalizeSocialUsername('tiktok', socialTiktok);
    if (ttResult.error) nextSocialErrors.tiktok = ttResult.error;
    const fbResult = normalizeSocialUsername('facebook', socialFacebook);
    if (fbResult.error) nextSocialErrors.facebook = fbResult.error;
    const thResult = normalizeSocialUsername('threads', socialThreads);
    if (thResult.error) nextSocialErrors.threads = thResult.error;
    const ytResult = normalizeSocialUsername('youtube', socialYoutube);
    if (ytResult.error) nextSocialErrors.youtube = ytResult.error;
    const otherResult = normalizeSocialOtherUrl(socialOtherUrl);
    if (otherResult.error) nextSocialErrors.other = otherResult.error;
    setSocialErrors(nextSocialErrors);
    if (Object.keys(nextSocialErrors).length > 0) {
      setError('Ada isian media sosial yang belum valid — periksa pesan di bawah tiap kolom.');
      return;
    }

    // Bagian B (Maps). Kode Sematkan: kalau textarea tempel SEDANG berisi
    // sesuatu, itu yang diekstrak dan dipakai (menggantikan nilai lama) --
    // textarea kosong berarti pertahankan nilai tersimpan apa adanya
    // (termasuk null kalau vendor memang belum pernah mengisi, atau sudah
    // dihapus lewat tombol "Hapus kode").
    const nextMapsErrors: Record<string, string> = {};
    const mapsUrlResult = validateMapsUrl(mapsUrl);
    if (mapsUrlResult.error) nextMapsErrors.mapsUrl = mapsUrlResult.error;

    let finalEmbedSrc = mapsEmbedSrc;
    if (embedPasteRaw.trim() !== '') {
      const embedResult = extractMapsEmbedSrc(embedPasteRaw);
      if (embedResult.error) {
        nextMapsErrors.embed = embedResult.error;
      } else {
        finalEmbedSrc = embedResult.value;
      }
    }
    setMapsErrors(nextMapsErrors);
    if (Object.keys(nextMapsErrors).length > 0) {
      setError('Ada isian Google Maps yang belum valid — periksa pesan di bawah tiap kolom.');
      return;
    }

    const input: PublicPageInput = {
      published,
      slug: cleanSlug,
      description: description.trim() || null,
      address: address.trim() || null,
      regency_id: regencyId || null,
      district_id: (regencyId && districtId) || null,
      operating_hours: operatingHours.trim() || null,
      public_phone: publicPhone.trim() || null,
      accept_online_orders: acceptOnlineOrders,
      confirmation_message: confirmationMessage.trim() || null,
      pay_transfer_enabled: payTransferEnabled,
      bank_accounts: payTransferEnabled
        ? bankAccounts.map((a) => ({ bank_name: a.bank_name.trim(), account_number: a.account_number.trim(), account_holder: a.account_holder.trim() }))
        : [],
      pay_qris_enabled: payQrisEnabled,
      qris_image_url: payQrisEnabled ? qrisImageUrl || null : null,
      pay_cash_enabled: payCashEnabled,
      dp_mode: dpMode,
      dp_value: dpMode === 'none' ? null : dpValue,
      confirmation_deadline_hours: deadlineHoursNum,
      order_admin_phone_1: normalizedAdminPhones.order_admin_phone_1,
      order_admin_phone_2: normalizedAdminPhones.order_admin_phone_2,
      order_admin_phone_3: normalizedAdminPhones.order_admin_phone_3,
      social_instagram: igResult.value,
      social_tiktok: ttResult.value,
      social_facebook: fbResult.value,
      social_threads: thResult.value,
      social_youtube: ytResult.value,
      social_other_url: otherResult.value,
      maps_url: mapsUrlResult.value,
      maps_embed_src: finalEmbedSrc,
      show_maps_on_receipt: showMapsOnReceipt,
    };

    setSubmitting(true);
    const { error: saveError } = await savePublicPage(input);
    setSubmitting(false);

    if (saveError) {
      setError(saveError);
      return;
    }
    setMapsEmbedSrc(finalEmbedSrc);
    setEmbedPasteRaw('');
    setSaved(true);
    fetchLatestPaymentChange().then(setLastPaymentChange);
    setTimeout(() => setSaved(false), 2500);
  }

  // Potret LIVE dari state form sekarang -- dibangun field-demi-field
  // PERSIS sama seperti snapshotFromPage()/snapshotForNewPage() (lihat
  // utils/etalaseSnapshot.ts), supaya perbandingan di bawah valid.
  const liveSnapshot: EtalaseSnapshot = {
    published,
    slug,
    description,
    address,
    regencyId,
    districtId,
    operatingHours,
    publicPhone,
    acceptOnlineOrders,
    confirmationMessage,
    payTransferEnabled,
    bankAccounts,
    payQrisEnabled,
    qrisImageUrl,
    payCashEnabled,
    dpMode,
    dpValue,
    confirmationDeadlineHours,
    orderAdminPhone1,
    orderAdminPhone2,
    orderAdminPhone3,
    socialInstagram,
    socialTiktok,
    socialFacebook,
    socialThreads,
    socialYoutube,
    socialOtherUrl,
    mapsUrl,
    mapsEmbedSrc,
    showMapsOnReceipt,
  };
  // Dirty-check SUNGGUHAN (bukan flag "pernah disentuh" sekali pakai) --
  // field APA PUN termasuk toggle "Aktifkan Etalase Online" ikut dicek,
  // dan bar hilang sendiri begitu form kembali PERSIS sama dengan data
  // tersimpan (mis. toggle di-ON lalu di-OFF lagi), bukan cuma karena
  // field pernah disentuh sekali. `embedPasteRaw` bukan field public_pages
  // (buffer tempel sementara, lihat utils/etalaseSnapshot.ts), jadi dicek
  // terpisah di luar snapshot -- isinya apa pun berarti ada kode Sematkan
  // yang belum diekstrak+disimpan, akan hilang percuma kalau pindah tanpa
  // Simpan.
  const isDirty =
    !loading && (serializeEtalaseSnapshot(liveSnapshot) !== savedSnapshotRef.current || embedPasteRaw.trim() !== '');

  // (b) Konfirmasi sebelum benar-benar menutup/reload halaman kalau masih
  // ada perubahan belum disimpan.
  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // (b) Konfirmasi sebelum pindah tab internal (App.tsx memanggil
  // confirmDiscardUnsavedChanges() sebelum benar-benar mengganti tab
  // lewat Navbar) -- lihat lib/unsavedChangesGuard.ts.
  useEffect(() => {
    if (!isDirty) {
      registerUnsavedChangesGuard(null);
      return;
    }
    registerUnsavedChangesGuard(() =>
      window.confirm('Ada perubahan yang belum disimpan di Etalase Online. Tetap pindah tanpa menyimpan?'),
    );
    return () => registerUnsavedChangesGuard(null);
  }, [isDirty]);

  if (loading) return <p className="text-sm text-[#6E6853]">Memuat...</p>;

  return (
    <form onSubmit={handleSubmit} className="max-w-xl mx-auto space-y-4">
      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
          <Store className="w-5 h-5 text-[#2B4739]" />
          <span>Etalase Online</span>
        </h2>
        <p className="text-sm text-[#6E6853] leading-relaxed">
          Halaman publik read-only berisi katalog alat &amp; kontak usahamu — bisa dilihat siapa saja lewat link,
          tanpa perlu login. Transaksi tetap manual lewat WhatsApp, <strong>bukan toko online/checkout</strong> —
          pembayaran online belum tersedia, pembayaran tetap langsung ke rekening/QRIS/tunai milikmu.
        </p>

        <div className="space-y-3 pt-2 border-t border-[#E6E1D2]">
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] cursor-pointer">
            <span className="text-sm font-semibold text-[#26302B]">Aktifkan Etalase Online</span>
            <input
              type="checkbox"
              checked={published}
              onChange={(e) => setPublished(e.target.checked)}
              className="w-5 h-5 accent-[#2B4739]"
            />
          </label>

          {/* Hint "saved-but-inactive" (brief bar-perubahan-belum-disimpan,
              poin d, 2 Jan 2027, research/keputusan/2026-12-21-saklar-
              etalase-langsung-simpan-januari.md) -- sengaja baca `page`
              (data TERSIMPAN), bukan `published` (state form yang sedang
              diedit) -- supaya hint ini soal apa yang SUNGGUHAN aktif di
              server sekarang, independen dari toggle yang belum di-Simpan. */}
          {page?.slug && !page.published && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#A65C2A] bg-[#FAF0EE] border border-[#A65C2A]/30 rounded-lg px-2.5 py-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              Etalase belum aktif — pelanggan belum bisa membuka link ini.
            </p>
          )}

          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            Slug (bagian akhir link)
            <div className="flex gap-2">
              <input
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  queueSlugCheck(e.target.value);
                }}
                placeholder="jawa-timur-outdoor"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-mono text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              />
              <button
                type="button"
                onClick={() => {
                  const auto = slugify(businessName);
                  setSlug(auto);
                  queueSlugCheck(auto);
                }}
                title="Isi otomatis dari nama usaha"
                className="shrink-0 px-2.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] hover:bg-[#E8EFEA] transition"
              >
                <Sparkles className="w-4 h-4" />
              </button>
            </div>
            <span className="text-[11px] text-[#6E6853]">Link jadinya: {TOKO_BASE_URL}/{slugify(slug) || '...'}</span>
            {slugStatus === 'checking' && (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#6E6853]">
                <Loader2 className="w-3 h-3 animate-spin" /> Mengecek ketersediaan slug...
              </span>
            )}
            {slugStatus === 'available' && (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#2B4739]">
                <Check className="w-3 h-3" /> Slug tersedia.
              </span>
            )}
            {slugStatus === 'taken' && (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#A8412E]">
                <XCircle className="w-3 h-3" /> Slug ini sudah dipakai usaha lain, coba yang lain.
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            Deskripsi singkat
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Rental alat camping & outdoor terlengkap di kota Anda, siap sewa harian."
              className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
          </label>

          <RegencySelect provinces={provinces} regencies={regencies} value={regencyId} onChange={setRegencyId} districtValue={districtId} onDistrictChange={setDistrictId} />

          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            Jam operasional
            <textarea
              value={operatingHours}
              onChange={(e) => setOperatingHours(e.target.value)}
              rows={3}
              placeholder={'SENIN: 12.00–22.00 WIB\nSELASA-SABTU: 09.00–22.00 WIB\nMINGGU: 12.00–22.00 WIB'}
              className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739] font-mono text-xs"
            />
            <span className="text-[11px] text-[#6E6853]">
              Bebas format — satu baris ringkas ("Setiap hari 08.00–17.00") atau dipecah per hari kalau jamnya
              beda-beda, seperti contoh di atas. Baris baru ikut tampil apa adanya di halaman publik.
            </span>
          </label>

          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            Alamat
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
            <span className="text-[11px] text-[#6E6853]">
              Default terisi dari Info Usaha, tapi boleh diubah beda — dilihat siapa saja lewat halaman publik.
            </span>
          </label>

          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            No. WhatsApp publik
            <input
              type="tel"
              value={publicPhone}
              onChange={(e) => setPublicPhone(e.target.value)}
              placeholder="08xxxxxxxxxx"
              className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
            <span className="text-[11px] text-[#6E6853]">
              Ditampilkan sebagai tombol "Hubungi via WhatsApp" di halaman publik. Boleh beda dari nomor di Info Usaha.
            </span>
          </label>

          {/* Gelombang 2 Bagian A (brief 1 Des 2026) — username saja,
              bukan URL (kecuali "Lainnya"). Kalau semua kosong, baris
              ikon sosmed tidak tampil sama sekali di Etalase publik. */}
          <div className="pt-2 border-t border-[#DBD5C1] space-y-3">
            <p className="text-sm font-semibold text-[#26302B]">Media Sosial</p>
            <p className="text-[11px] text-[#6E6853] -mt-1">
              Isi username saja (boleh tempel link lengkap, otomatis diambil usernamenya). Kosongkan kalau tidak punya
              — ikonnya tidak akan tampil.
            </p>
            {(
              [
                ['instagram', 'Instagram', socialInstagram, setSocialInstagram, '@namatoko'],
                ['tiktok', 'TikTok', socialTiktok, setSocialTiktok, '@namatoko'],
                ['facebook', 'Facebook', socialFacebook, setSocialFacebook, 'namatoko'],
                ['threads', 'Threads', socialThreads, setSocialThreads, '@namatoko'],
                ['youtube', 'YouTube', socialYoutube, setSocialYoutube, '@namatoko'],
              ] as const
            ).map(([key, label, value, setValue, placeholder]) => (
              <label key={key} className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
                {label}
                <input
                  type="text"
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    if (socialErrors[key]) setSocialErrors((prev) => ({ ...prev, [key]: '' }));
                  }}
                  placeholder={placeholder}
                  className={`px-3 py-2 rounded-lg bg-white border text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739] ${
                    socialErrors[key] ? 'border-[#A8412E]' : 'border-[#DBD5C1]'
                  }`}
                />
                {socialErrors[key] && <span className="text-[11px] text-[#A8412E] font-semibold">{socialErrors[key]}</span>}
              </label>
            ))}
            <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
              Lainnya (link lengkap)
              <input
                type="text"
                value={socialOtherUrl}
                onChange={(e) => {
                  setSocialOtherUrl(e.target.value);
                  if (socialErrors.other) setSocialErrors((prev) => ({ ...prev, other: '' }));
                }}
                placeholder="https://linktr.ee/namatoko"
                className={`px-3 py-2 rounded-lg bg-white border text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739] ${
                  socialErrors.other ? 'border-[#A8412E]' : 'border-[#DBD5C1]'
                }`}
              />
              {socialErrors.other && <span className="text-[11px] text-[#A8412E] font-semibold">{socialErrors.other}</span>}
              <span className="text-[11px] text-[#6E6853]">
                Untuk platform lain, atau kalau link Facebook/YouTube kamu berbentuk profile.php/channel (tidak punya
                username).
              </span>
            </label>
          </div>

          {/* Gelombang 2 Bagian B (brief 1 Des 2026) — maps_url (tombol
              "Buka di Google Maps") + maps_embed_src (HANYA src hasil
              ekstraksi, HTML mentah tidak pernah disimpan). */}
          <div className="pt-2 border-t border-[#DBD5C1] space-y-3">
            <p className="text-sm font-semibold text-[#26302B]">Google Maps</p>
            <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
              Link Bagikan Google Maps
              <input
                type="text"
                value={mapsUrl}
                onChange={(e) => {
                  setMapsUrl(e.target.value);
                  if (mapsErrors.mapsUrl) setMapsErrors((prev) => ({ ...prev, mapsUrl: '' }));
                }}
                placeholder="https://maps.app.goo.gl/..."
                className={`px-3 py-2 rounded-lg bg-white border text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739] ${
                  mapsErrors.mapsUrl ? 'border-[#A8412E]' : 'border-[#DBD5C1]'
                }`}
              />
              {mapsErrors.mapsUrl && <span className="text-[11px] text-[#A8412E] font-semibold">{mapsErrors.mapsUrl}</span>}
              <span className="text-[11px] text-[#6E6853]">
                Dari Google Maps: buka lokasi → tombol "Bagikan" → salin link. Dipakai untuk tombol "Buka di Google
                Maps" di halaman publik.
              </span>
            </label>

            <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
              Kode Sematkan peta (opsional)
              <textarea
                value={embedPasteRaw}
                onChange={(e) => {
                  setEmbedPasteRaw(e.target.value);
                  if (mapsErrors.embed) setMapsErrors((prev) => ({ ...prev, embed: '' }));
                }}
                rows={3}
                placeholder='Tempel SELURUH kode HTML dari tombol "Sematkan peta" (<iframe src="https://www.google.com/maps/embed?...">...)'
                className={`px-3 py-2 rounded-lg bg-white border text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739] font-mono text-xs ${
                  mapsErrors.embed ? 'border-[#A8412E]' : 'border-[#DBD5C1]'
                }`}
              />
              {mapsErrors.embed && <span className="text-[11px] text-[#A8412E] font-semibold">{mapsErrors.embed}</span>}
              <span className="text-[11px] text-[#6E6853]">
                Dari Google Maps: buka lokasi → tombol "Bagikan" → tab "Sematkan peta" → salin HTML, lalu tempel di
                sini. Ditampilkan sebagai peta "ketuk untuk lihat" di footer halaman publik. Kosongkan kotak ini kalau
                tidak ingin mengubah kode yang sudah tersimpan.
              </span>
              {mapsEmbedSrc && embedPasteRaw.trim() === '' && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#2B4739] bg-[#F1EEE2] rounded-lg px-3 py-2">
                  <span>✓ Kode peta sudah tersimpan.</span>
                  <button
                    type="button"
                    onClick={() => setMapsEmbedSrc(null)}
                    className="font-semibold text-[#A8412E] hover:underline"
                  >
                    Hapus
                  </button>
                </div>
              )}
            </label>

            <label className="flex items-center gap-2 text-sm text-[#26302B] cursor-pointer">
              <input
                type="checkbox"
                checked={showMapsOnReceipt}
                onChange={(e) => setShowMapsOnReceipt(e.target.checked)}
                className="w-4 h-4 accent-[#2B4739]"
              />
              Tampilkan link lokasi di struk WA &amp; Nota A4
            </label>
            {showMapsOnReceipt && !mapsUrl.trim() && (
              <p className="text-[11px] text-[#A65C2A] pl-6">
                Isi link Google Maps dulu supaya baris Lokasi muncul.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Rencana tahap 4, 2.4/2.8/2.8b — kartu baru DI BAWAH kartu
          "Aktifkan Etalase Online" di atas (bukan digabung jadi satu),
          tapi tetap satu <form>/satu tombol Simpan yang sama (lihat
          komentar di atas form) supaya tidak ada dua state "tersimpan"
          terpisah yang membingungkan. */}
      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-[#2B4739]" />
          <span>Pesanan Online</span>
        </h2>
        <p className="text-sm text-[#6E6853] leading-relaxed">
          Pelanggan bisa kirim formulir pesanan langsung dari Etalase — BUKAN checkout/pembayaran online, pesanan
          baru jadi transaksi sungguhan setelah kamu Konfirmasi lewat Catat Transaksi biasa (lihat tab Transaksi
          Aktif, bagian "Pesanan masuk").
        </p>

        {paymentChangedRecently && lastPaymentChange && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-[#F9EFE7] border border-[#A65C2A]/40">
            <AlertTriangle className="w-4 h-4 text-[#A65C2A] shrink-0 mt-0.5" />
            <p className="text-xs text-[#A65C2A]">
              Info pembayaran baru diubah {formatDateTimeIndo(lastPaymentChange.created_at)}
              {lastPaymentChange.changed_by_email ? ` oleh ${lastPaymentChange.changed_by_email}` : ''}. Kalau ini
              bukan kamu, segera periksa &amp; ganti password.
            </p>
          </div>
        )}

        <label
          className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer ${
            published && hasAnyPaymentMethod ? 'bg-[#F1EEE2] border-[#DBD5C1]' : 'bg-[#F1EEE2]/50 border-[#DBD5C1] opacity-80'
          }`}
        >
          <div>
            <span className="text-sm font-semibold text-[#26302B]">Terima pesanan online</span>
            {!published && <p className="text-[11px] text-[#A65C2A] font-semibold mt-0.5">Aktifkan Etalase dulu.</p>}
            {published && !hasAnyPaymentMethod && (
              <p className="text-[11px] text-[#A65C2A] font-semibold mt-0.5">Pilih minimal satu cara bayar dulu.</p>
            )}
          </div>
          <input
            type="checkbox"
            checked={acceptOnlineOrders}
            disabled={!published || !hasAnyPaymentMethod}
            onChange={(e) => setAcceptOnlineOrders(e.target.checked)}
            className="w-5 h-5 accent-[#2B4739] disabled:opacity-50"
          />
        </label>

        {/* Brief 14 Nov 2026 (vendor Rintis Outdoor tidak sadar kotak
            centang S&K cuma muncul kalau S&K diisi) — pengingat NON-
            BLOCKING, S&K tetap opsional. Sumber kebenaran "sudah
            tersimpan" = page.current_terms_version_id (bukan isi
            termsContent, yang bisa berupa draft belum disimpan) — sama
            persis pola dependency effect fetchCurrentTerms() di atas,
            supaya pengingat hilang TEPAT setelah "Simpan Syarat" sukses. */}
        {acceptOnlineOrders && !page?.current_terms_version_id && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-[#F9EFE7] border border-[#A65C2A]/40">
            <AlertTriangle className="w-4 h-4 text-[#A65C2A] shrink-0 mt-0.5" />
            <div className="text-xs text-[#A65C2A] space-y-1">
              <p>Belum ada Syarat &amp; Ketentuan. Penyewa tidak diminta menyetujui apa pun sebelum memesan.</p>
              <button
                type="button"
                onClick={() =>
                  document.getElementById('syarat-ketentuan')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                className="font-semibold underline"
              >
                Isi sekarang
              </button>
            </div>
          </div>
        )}

        {
          // Review -c1 (tahap 4, poin 6) bug ditemukan saat verifikasi:
          // field cara bayar/DP SEBELUMNYA cuma muncul kalau
          // acceptOnlineOrders sudah true — padahal toggle itu sendiri
          // cuma bisa dinyalakan kalau SUDAH ada cara bayar aktif (lihat
          // disabled di atas). Itu kebuntuan ayam-telur: vendor tidak
          // pernah bisa mengisi cara bayar sama sekali. Field-field ini
          // SELALU ditampilkan (supaya bisa diisi dulu SEBELUM toggle
          // dinyalakan) — bukan dikondisikan ke acceptOnlineOrders.
        }
        <>
            <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
              Pesan konfirmasi custom (opsional)
              <textarea
                value={confirmationMessage}
                onChange={(e) => setConfirmationMessage(e.target.value)}
                rows={2}
                placeholder="Terima kasih! Kami akan hubungi dalam 1x24 jam."
                className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
              Batas konfirmasi (jam)
              <input
                type="number"
                min={2}
                max={72}
                value={confirmationDeadlineHours}
                onChange={(e) => setConfirmationDeadlineHours(e.target.value)}
                className="w-28 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              />
              <span className="text-[11px] text-[#6E6853]">
                Pesanan otomatis kedaluwarsa kalau belum dikonfirmasi dalam sekian jam (2-72 jam, default 24).
              </span>
            </label>

            {/* Nomor WA admin Pesanan Online (migration 051) — sampai 3,
                label SENGAJA tetap "Admin 1/2/3" (bukan nama bebas),
                supaya pelanggan tahu persis ini admin ke berapa kalau
                harus menghubungi lebih dari satu. */}
            <div className="space-y-2 pt-1 border-t border-[#E6E1D2]">
              <p className="text-sm font-semibold text-[#26302B]">Nomor WA admin untuk pesanan online</p>
              <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
                Admin 1
                <input
                  type="tel"
                  value={orderAdminPhone1}
                  onChange={(e) => setOrderAdminPhone1(e.target.value)}
                  placeholder={publicPhone ? `Kosongkan untuk pakai ${publicPhone}` : '08xx atau +62xx'}
                  className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
                Admin 2 (opsional)
                <input
                  type="tel"
                  value={orderAdminPhone2}
                  onChange={(e) => setOrderAdminPhone2(e.target.value)}
                  placeholder="08xx atau +62xx"
                  className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
                Admin 3 (opsional)
                <input
                  type="tel"
                  value={orderAdminPhone3}
                  onChange={(e) => setOrderAdminPhone3(e.target.value)}
                  placeholder="08xx atau +62xx"
                  className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              </label>
              <span className="text-[11px] text-[#6E6853]">
                Pelanggan yang memesan online bisa hubungi salah satu nomor ini lewat halaman status pesanannya.
                Label "Admin 1/2/3" tidak bisa diganti nama.
              </span>
            </div>

            <div className="space-y-2 pt-1 border-t border-[#E6E1D2]">
              <p className="text-sm font-semibold text-[#26302B]">Cara bayar yang diterima</p>

              <label className="flex items-center gap-2 text-sm text-[#26302B]">
                <input
                  type="checkbox"
                  checked={payTransferEnabled}
                  onChange={(e) => setPayTransferEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#2B4739]"
                />
                Transfer Bank
              </label>
              {payTransferEnabled && (
                <div className="pl-6 space-y-3">
                  {bankAccounts.map((acc, i) => (
                    <div key={i} className="p-2.5 rounded-lg border border-[#DBD5C1] bg-white space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-[#6E6853]">
                          {i === 0 ? 'Rekening Utama' : `Rekening ${i + 1}`}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={i === 0}
                            onClick={() =>
                              setBankAccounts((prev) => {
                                const next = [...prev];
                                [next[i - 1], next[i]] = [next[i], next[i - 1]];
                                return next;
                              })
                            }
                            className="px-1.5 py-0.5 text-xs rounded border border-[#DBD5C1] disabled:opacity-30"
                            aria-label="Naikkan urutan"
                          >
                            &uarr;
                          </button>
                          <button
                            type="button"
                            disabled={i === bankAccounts.length - 1}
                            onClick={() =>
                              setBankAccounts((prev) => {
                                const next = [...prev];
                                [next[i], next[i + 1]] = [next[i + 1], next[i]];
                                return next;
                              })
                            }
                            className="px-1.5 py-0.5 text-xs rounded border border-[#DBD5C1] disabled:opacity-30"
                            aria-label="Turunkan urutan"
                          >
                            &darr;
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!window.confirm('Hapus rekening ini?')) return;
                              setBankAccounts((prev) => prev.filter((_, idx) => idx !== i));
                            }}
                            className="px-1.5 py-0.5 text-xs rounded border border-[#A8412E]/40 text-[#A8412E]"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={acc.bank_name}
                        onChange={(e) =>
                          setBankAccounts((prev) => prev.map((a, idx) => (idx === i ? { ...a, bank_name: e.target.value } : a)))
                        }
                        placeholder="Nama bank"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                      />
                      <input
                        type="text"
                        value={acc.account_number}
                        onChange={(e) =>
                          setBankAccounts((prev) => prev.map((a, idx) => (idx === i ? { ...a, account_number: e.target.value } : a)))
                        }
                        placeholder="Nomor rekening"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                      />
                      <input
                        type="text"
                        value={acc.account_holder}
                        onChange={(e) =>
                          setBankAccounts((prev) => prev.map((a, idx) => (idx === i ? { ...a, account_holder: e.target.value } : a)))
                        }
                        placeholder="Nama pemilik rekening (wajib)"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                      />
                    </div>
                  ))}
                  {bankAccounts.length < MAX_BANK_ACCOUNTS && (
                    <button
                      type="button"
                      onClick={() =>
                        setBankAccounts((prev) => [...prev, { bank_name: '', account_number: '', account_holder: '' }])
                      }
                      className="w-full py-2 rounded-lg border border-dashed border-[#2B4739] text-[#2B4739] text-xs font-bold"
                    >
                      + Tambah rekening
                    </button>
                  )}
                </div>
              )}

              <label className="flex items-center gap-2 text-sm text-[#26302B]">
                <input
                  type="checkbox"
                  checked={payQrisEnabled}
                  onChange={(e) => setPayQrisEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#2B4739]"
                />
                QRIS
              </label>
              {payQrisEnabled && (
                <div className="pl-6 space-y-2">
                  {qrisImageUrl && (
                    <img src={qrisImageUrl} alt="QRIS" className="w-32 h-32 object-contain rounded-lg border border-[#DBD5C1] bg-white" />
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploadingQris}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleUploadQris(file);
                    }}
                    className="text-xs text-[#6E6853]"
                  />
                  {uploadingQris && <p className="text-xs text-[#6E6853]">Mengunggah...</p>}
                </div>
              )}

              <label className="flex items-center gap-2 text-sm text-[#26302B]">
                <input
                  type="checkbox"
                  checked={payCashEnabled}
                  onChange={(e) => setPayCashEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#2B4739]"
                />
                Tunai saat ambil
              </label>
            </div>

            <div className="space-y-2 pt-1 border-t border-[#E6E1D2]">
              <p className="text-sm font-semibold text-[#26302B]">DP (uang muka)</p>
              <div className="flex gap-3">
                <label className="flex items-center gap-1.5 text-sm text-[#26302B]">
                  <input type="radio" checked={dpMode === 'none'} onChange={() => setDpMode('none')} className="accent-[#2B4739]" />
                  Tidak wajib
                </label>
                <label className="flex items-center gap-1.5 text-sm text-[#26302B]">
                  <input type="radio" checked={dpMode === 'percent'} onChange={() => setDpMode('percent')} className="accent-[#2B4739]" />
                  Persen
                </label>
                <label className="flex items-center gap-1.5 text-sm text-[#26302B]">
                  <input type="radio" checked={dpMode === 'fixed'} onChange={() => setDpMode('fixed')} className="accent-[#2B4739]" />
                  Nominal
                </label>
              </div>
              {dpMode === 'percent' && (
                <input
                  type="number"
                  min={0}
                  value={dpValue ?? ''}
                  onChange={(e) => setDpValue(e.target.value === '' ? null : Number(e.target.value))}
                  placeholder="mis. 50 (%)"
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              )}
              {dpMode === 'fixed' && (
                <MoneyInput
                  value={numberToCanonicalDigits(dpValue)}
                  onChange={(digits) => setDpValue(digits === '' ? null : Number(digits))}
                  placeholder="mis. 50000 (Rp)"
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              )}
            </div>

            <div id="syarat-ketentuan" className="space-y-2 pt-1 border-t border-[#E6E1D2]">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-[#26302B]">Syarat &amp; Ketentuan sewa</p>
                <button
                  type="button"
                  onClick={() => setTermsContent(TERMS_TEMPLATE)}
                  className="shrink-0 text-xs font-semibold text-[#2B4739] underline"
                >
                  Pakai contoh
                </button>
              </div>
              <p className="text-[11px] text-[#6E6853]">
                Kosongkan untuk tidak memakai Syarat & Ketentuan sama sekali. Kalau diisi, pelanggan wajib centang
                setuju sebelum kirim pesanan online — ditampilkan juga di halaman Etalase, terlepas dari status
                Pesanan Online.
              </p>
              <textarea
                value={termsContent}
                onChange={(e) => setTermsContent(e.target.value)}
                rows={6}
                maxLength={8000}
                placeholder="Tulis syarat & ketentuan sewa usahamu di sini..."
                className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#6E6853]">{termsContent.length}/8000 karakter</span>
                <div className="flex items-center gap-3">
                  {termsSaved && <span className="text-xs font-semibold text-[#2B4739]">Tersimpan.</span>}
                  <button
                    type="button"
                    onClick={handleSaveTerms}
                    disabled={savingTerms}
                    className="px-3 py-1.5 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs shadow-sm transition disabled:opacity-60"
                  >
                    {savingTerms ? 'Menyimpan...' : 'Simpan Syarat'}
                  </button>
                </div>
              </div>
              {termsError && <p className="text-xs font-semibold text-[#A8412E]">{termsError}</p>}
            </div>
        </>
      </div>

      {error && <p className="text-xs font-semibold text-[#A8412E]">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={submitting}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-sm shadow-sm transition disabled:opacity-60"
        >
          <CheckCircle2 className="w-4 h-4" />
          {submitting ? 'Menyimpan...' : 'Simpan'}
        </button>
        {saved && <span className="text-xs font-semibold text-[#2B4739]">Tersimpan.</span>}
      </div>

      {publicUrl && (
        <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-2">
          <h3 className="text-sm font-bold text-[#26302B]">Link Etalase Online-mu</h3>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={publicUrl}
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-[#26302B] text-xs font-mono"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="shrink-0 p-2.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] hover:bg-[#E8EFEA] transition"
              title="Salin link"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            </button>
            <a
              href={publicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 p-2.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] hover:bg-[#E8EFEA] transition"
              title="Buka halaman publik"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
          <p className="text-[11px] text-[#6E6853]">
            Bagikan link ini ke calon penyewa lewat WhatsApp/Instagram bio — bisa dibuka siapa saja tanpa login.
          </p>
        </div>
      )}

      <UnsavedChangesBar visible={isDirty} saving={submitting} type="submit" />
    </form>
  );
}
