import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { CreditCard, MessageCircle, Receipt, QrCode, Info, Users, Copy, Check, Star, MessageSquareQuote, Gift } from 'lucide-react';
import type { Subscription, SubscriptionStatus } from '../hooks/useSubscription';
import { useSubscriptionPayments } from '../hooks/useSubscriptionPayments';
import type { SubscriptionPayment } from '../hooks/useSubscriptionPayments';
import { usePricing } from '../hooks/usePricing';
import { useReferrals } from '../hooks/useReferrals';
import { useSubscriptionGifts } from '../hooks/useSubscriptionGifts';
import { useBusinessReview, type ConsentType } from '../hooks/useBusinessReview';
import { SubscriptionReceiptModal } from './SubscriptionReceiptModal';
import {
  SUBSCRIPTION_CONFIG,
  PERIOD_DAYS,
  isFounderEligible,
  resolvePriceTier,
  founderInterviewNoteVisible,
  type BillingPeriod,
} from '../lib/subscriptionConfig';
import { getWhatsAppShareUrl, formatIDR, formatDateIndo, todayStr, addDaysStr, toDateStrInTz } from '../utils/formatters';
import { normalizedReviewLength, MIN_REVIEW_LENGTH } from '../utils/reviewTextLength';
import { REFERRAL_STATUS_LABEL } from '../lib/referralLabels';
import { copyToClipboard } from '../utils/clipboard';

// Link ajakan (brief 24 Nov 2026, diperbaiki setelah review koordinator
// 24 Nov 2026) -- domain LANDING (bukan langsung app.sewalog.com), TANPA
// `daftar=1` (parameter itu tidak bermakna apa pun di landing, cuma
// dibaca AuthScreen.tsx lewat App.tsx readForceDaftar() di app). Landing
// (sesi lain) meneruskan `ref` ke link daftarnya sendiri
// (app.sewalog.com/?daftar=1&ref=KODE&src=...) -- App.tsx readReferralCode()
// membaca `ref` dari URL app APA PUN parameter lain yang menyertainya,
// jadi tidak perlu berubah di sisi ini.
const REFERRAL_LINK_BASE = 'https://sewalog.com/';

const PERIOD_LABEL: Record<BillingPeriod, string> = { monthly: 'Bulanan', yearly: 'Tahunan' };

const STATUS_LABEL: Record<SubscriptionStatus, string> = {
  aktif: 'Aktif',
  tenggang: 'Masa Tenggang',
  'hanya-baca': 'Hanya-baca',
};

const STATUS_CLASS: Record<SubscriptionStatus, string> = {
  aktif: 'bg-[#2B4739]/10 text-[#2B4739] border-[#2B4739]/30',
  tenggang: 'bg-[#A65C2A]/10 text-[#A65C2A] border-[#A65C2A]/30',
  'hanya-baca': 'bg-[#A8412E]/10 text-[#A8412E] border-[#A8412E]/30',
};

const METHOD_LABEL: Record<string, string> = {
  transfer: 'Transfer Bank',
  qris: 'QRIS',
  tunai: 'Tunai',
  lainnya: 'Lainnya',
};

// Halaman "Langganan" owner-only — status, tanggal aktif, info rekening
// pembayaran, tombol konfirmasi via WA, dan riwayat pembayaran (baca-saja,
// satu-satunya jalur tulis adalah RPC admin record_subscription_payment).
// Tiga tingkat harga final (Pendiri/Perkenalan/Normal, lihat
// lib/subscriptionConfig.ts & migration 074) TIDAK BOLEH ditampilkan
// sama sekali (angka ATAU status tingkat) sebelum PRICING_ANNOUNCE_AT_ISO
// (13 Des 2026) — keputusan Andi, supaya tidak membocorkan skema sebelum
// pengumuman resmi. Sebelum itu tetap tampilkan teks "harga diumumkan".
// Angka rupiah-nya sendiri diambil lewat usePricing() (GET /api/pricing)
// -- TIDAK ADA konstanta harga di bundle frontend sama sekali (review
// koordinator 24 Nov 2026: bundle JS kebaca siapa pun lewat DevTools
// bahkan sebelum login/sebelum embargo).
export function LanggananScreen({
  session,
  businessId,
  businessName,
  businessCreatedAt,
  referralCode,
  subscription,
  isDemoAccount = false,
  onSubscriptionChanged,
}: {
  session: Session;
  businessId: string;
  businessName: string;
  businessCreatedAt: string;
  referralCode: string;
  subscription: Subscription | null;
  // Akun demo publik (landing page) — review -c1: pengunjung tidak boleh
  // bisa tidak sengaja kirim WA konfirmasi-bayar ke nomor resmi Sewalog
  // dari akun ini. Deteksi dari email auth, lihat utils/demo.ts.
  isDemoAccount?: boolean;
  // Dipanggil SETELAH klaim Hadiah sukses -- App.tsx mewujudkannya sebagai
  // refetchSubscription(true) (lewati throttle 30 detik useSubscription.ts)
  // supaya banner tenggang/hanya-baca tidak nyangkut sampai 30 detik
  // setelah masa aktif sebenarnya sudah bertambah (review koordinator).
  onSubscriptionChanged?: () => void;
}) {
  const { payments, loading, error: paymentsError, refetch: refetchPayments } = useSubscriptionPayments(businessId);

  // Bug 16 Des 2026: tab ini sudah refetch otomatis tiap kali dibuka
  // (mount efek useSubscriptionPayments di atas jalan ulang), tapi KALAU
  // tab ini sudah terbuka lalu tab browser sempat pindah-balik (mis.
  // admin baru saja mencatat pembayaran di tab lain), riwayat pembayaran
  // di sini tetap diam sampai reload manual -- refetch() di sini SILENT
  // (tidak menyalakan `loading`) + sudah di-throttle di hook-nya sendiri.
  useEffect(() => {
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') refetchPayments();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [refetchPayments]);
  const { referrals, claimBonus } = useReferrals(businessId);
  const { gifts, claimGift } = useSubscriptionGifts(businessId);
  const { review, saving: savingReview, save: saveReview } = useBusinessReview(businessId);
  const [receiptTarget, setReceiptTarget] = useState<SubscriptionPayment | null>(null);
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [copied, setCopied] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [copiedAccountInfo, setCopiedAccountInfo] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [claimingGiftId, setClaimingGiftId] = useState<string | null>(null);
  // Tampilan "Aktif sampai {tanggal baru}" SETELAH klaim -- diisi LANGSUNG
  // dari nilai yang dikembalikan RPC claim_subscription_gift (migration 099,
  // `returns date`), BUKAN ditebak di klien -- review koordinator: WIB
  // server vs waktu lokal browser bisa beda, dan tebakan lama sempat salah.
  const [claimedNewActiveUntil, setClaimedNewActiveUntil] = useState<Record<string, string>>({});
  // Pesan error SETELAH klaim gagal (sudah diterjemahkan jadi kalimat
  // ramah oleh mapClaimGiftError di hook) -- sebelumnya gagal diam-diam.
  const [claimGiftError, setClaimGiftError] = useState<Record<string, string>>({});
  const [reviewText, setReviewText] = useState('');
  const [reviewRating, setReviewRating] = useState<number | null>(null);
  const [reviewConsent, setReviewConsent] = useState<ConsentType | null>(null);
  const [reviewSavedAt, setReviewSavedAt] = useState<number | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewInitialized, setReviewInitialized] = useState(false);

  // Isi form sekali dari data tersimpan (SETELAH hook selesai memuat) —
  // tidak boleh terus menimpa ulang tiap `review` berubah (mis. setelah
  // Simpan sendiri), supaya ketikan yang sedang berjalan tidak direset.
  if (review && !reviewInitialized) {
    setReviewText(review.reviewText);
    setReviewRating(review.rating);
    setReviewConsent(review.consentType);
    setReviewInitialized(true);
  }

  // Batas 50 karakter (migration 102, trigger enforce_review_min_length)
  // cuma berlaku kalau review_text BENAR-BENAR berubah dari yang
  // tersimpan -- ganti bintang saja pada ulasan lama <50 karakter TETAP
  // boleh disimpan. reviewTextLength dipakai untuk penghitung N/50 yang
  // SELALU tampil, terlepas teks berubah atau tidak.
  const reviewTextChanged = reviewText !== (review?.reviewText ?? '');
  const reviewLength = normalizedReviewLength(reviewText);
  const reviewTooShortToSave = reviewTextChanged && reviewText.trim() !== '' && reviewLength < MIN_REVIEW_LENGTH;

  // Gate pengumuman harga -- SEKARANG ditentukan BACKEND (GET /api/pricing,
  // waktu server WIB), bukan dihitung di klien -- `pricing` null berarti
  // belum diumumkan (dan bukan admin), TIDAK BOLEH ditampilkan sama
  // sekali (angka ATAU status tingkat), supaya tidak membocorkan skema
  // harga sebelum pengumuman resmi 13 Des 2026.
  const { pricing, announced } = usePricing(session);

  // Periode yang SEDANG dibayar mulai dari hari setelah active_until
  // kalau masih di masa depan, atau hari ini kalau sudah lewat/tenggang
  // — eligibility Pendiri ditentukan dari tanggal MULAI periode ini,
  // bukan hari ini (review -c1).
  const today = todayStr();
  const periodStart = subscription && subscription.activeUntil > today ? addDaysStr(subscription.activeUntil, 1) : today;
  const founderEligible = isFounderEligible(businessCreatedAt, subscription?.founderOverride ?? null);
  const tier = pricing
    ? resolvePriceTier({
        founderEligible,
        founderPriceUntil: subscription?.founderPriceUntil ?? null,
        perkenalanLockedForever: subscription?.perkenalanLockedForever ?? false,
        perkenalanPriceUntil: subscription?.perkenalanPriceUntil ?? null,
        periodStart,
      })
    : null;
  const price = tier && pricing ? pricing[tier][period] : null;

  const waUrl = getWhatsAppShareUrl(
    SUBSCRIPTION_CONFIG.supportWhatsApp,
    announced && price !== null
      ? `Halo Sewalog, saya mau konfirmasi pembayaran langganan untuk usaha "${businessName}" — paket ${PERIOD_LABEL[period]} (${formatIDR(price)}).`
      : `Halo Sewalog, saya mau konfirmasi pembayaran langganan untuk usaha "${businessName}".`,
  );

  // Pesan khusus "Kirim bukti via WhatsApp" (kartu Bayar Langganan) --
  // beda dari waUrl di atas (tombol umum di kartu Info Pembayaran):
  // eksplisit minta lampirkan bukti transfer, nomor tujuan SAMA
  // (SUBSCRIPTION_CONFIG.supportWhatsApp, satu-satunya nomor WA resmi
  // Sewalog yang sudah dipakai di app ini untuk konfirmasi langganan).
  const waProofUrl =
    price !== null
      ? getWhatsAppShareUrl(
          SUBSCRIPTION_CONFIG.supportWhatsApp,
          `Halo Sewalog, saya sudah transfer untuk usaha "${businessName}" — paket ${PERIOD_LABEL[period]} (${formatIDR(price)}). Saya lampirkan bukti transfernya.`,
        )
      : null;

  const hasBankInfo = SUBSCRIPTION_CONFIG.bankName && SUBSCRIPTION_CONFIG.bankAccountNumber;

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      {isDemoAccount && (
        <div className="bg-[#E8EFEA] border border-[#2B4739]/30 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#2B4739] flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" />
          <span>Ini akun demo — tidak perlu berlangganan.</span>
        </div>
      )}

      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-[#2B4739]" />
          <span>Langganan</span>
        </h2>

        {subscription ? (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-xs font-bold uppercase px-2.5 py-1 rounded-full border ${STATUS_CLASS[subscription.status]}`}>
                {STATUS_LABEL[subscription.status]}
              </span>
              <span className="text-xs text-[#6E6853]">
                Aktif sampai <span className="font-semibold text-[#26302B]">{formatDateIndo(subscription.activeUntil)}</span>
              </span>
            </div>

            {/* Masa gratis (belum pernah bayar): 31 Des 2026 untuk pendaftar
                2026, 14 hari sejak daftar untuk pendaftar mulai 2027
                (default_trial_active_until, migration 044). */}
            {subscription.status === 'aktif' && !loading && !paymentsError && payments.length === 0 && (
              <p className="text-xs text-[#6E6853] leading-relaxed">
                Kamu masih di masa coba gratis sampai {formatDateIndo(subscription.activeUntil)}. Setelah masa gratis
                habis ada masa tenggang 7 hari. Kalau belum bayar juga, akun jadi hanya-baca: data tetap aman, cuma
                transaksi baru yang dikunci.
              </p>
            )}

            {subscription.status === 'tenggang' && (
              <p className="text-xs font-semibold text-[#A65C2A]">
                Masa aktif sudah habis, masuk masa tenggang. Sisa {7 + subscription.daysUntilActiveUntil} hari sebelum akun ini
                jadi hanya-baca.
              </p>
            )}
            {subscription.status === 'hanya-baca' && (
              <p className="text-xs font-semibold text-[#A8412E]">
                Masa aktif sudah habis — transaksi baru dikunci. Transaksi yang sedang berjalan tetap bisa diselesaikan.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-[#6E6853]">Memuat status langganan...</p>
        )}
      </div>

      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2">
          <QrCode className="w-4 h-4 text-[#2B4739]" />
          <span>Info Pembayaran</span>
        </h3>

        {hasBankInfo ? (
          <div className="text-xs space-y-1">
            <p>
              <span className="text-[#6E6853]">Bank:</span> <span className="font-semibold">{SUBSCRIPTION_CONFIG.bankName}</span>
            </p>
            <p className="flex items-center gap-2">
              <span className="text-[#6E6853]">No. Rekening:</span>{' '}
              <span className="font-semibold">{SUBSCRIPTION_CONFIG.bankAccountNumber}</span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(SUBSCRIPTION_CONFIG.bankAccountNumber as string);
                  if (ok) {
                    setCopiedAccountInfo(true);
                    setTimeout(() => setCopiedAccountInfo(false), 2000);
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#DBD5C1] bg-white hover:bg-[#F1EEE2] text-[10px] font-semibold text-[#26302B] transition"
              >
                {copiedAccountInfo ? <Check className="w-3 h-3 text-[#2B4739]" /> : <Copy className="w-3 h-3 text-[#6E6853]" />}
                {copiedAccountInfo ? 'Tersalin' : 'Salin'}
              </button>
            </p>
            <p>
              <span className="text-[#6E6853]">Atas Nama:</span>{' '}
              <span className="font-semibold">{SUBSCRIPTION_CONFIG.bankAccountHolder}</span>
            </p>
          </div>
        ) : (
          <p className="text-xs text-[#6E6853]">
            Info rekening pembayaran segera diumumkan — hubungi Sewalog lewat WA untuk info terbaru atau kalau sudah
            siap membayar.
          </p>
        )}

        {SUBSCRIPTION_CONFIG.qrisImageUrl && (
          <img src={SUBSCRIPTION_CONFIG.qrisImageUrl} alt="QRIS pembayaran Sewalog" className="w-40 h-40 object-contain mx-auto" />
        )}

        {/* Sebelum embargo, ini satu-satunya tombol WA di layar (kartu
            "Bayar Langganan" di bawah belum dirender, pricing belum tahu).
            Setelah diumumkan, tombol "Kirim bukti via WhatsApp" di kartu
            "Bayar Langganan" lebih spesifik (sudah bawa paket+nominal)
            jadi tombol generik ini disembunyikan supaya tidak dobel. */}
        {!isDemoAccount && !announced && (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-sm transition active:scale-95"
          >
            <MessageCircle className="w-4 h-4" />
            Konfirmasi Bayar via WA
          </a>
        )}
      </div>

      {/* Kartu "Hadiah" (brief 1 Jan 2027, pengecualian scope freeze) --
          HANYA tampil kalau ada hadiah belum diklaim (subscription_gifts,
          migration 099). Rental tanpa hadiah: layar ini PERSIS seperti
          sebelum fitur ini ada (regresi aman). TANPA angka Rupiah sama
          sekali (embargo harga tetap berlaku) -- cuma hari/tanggal, dan
          TANPA mengaitkan hadiah ke kewajiban/balasan apa pun (bukan
          "terima kasih sudah membayar", bukan syarat apa pun). */}
      {!isDemoAccount && gifts.length > 0 && (
        <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#2B4739]" />
            <span>Hadiah</span>
          </h3>
          <div className="space-y-2">
            {gifts.map((g) => {
              const newActiveUntil = claimedNewActiveUntil[g.id];
              return (
                <div key={g.id} className="p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] space-y-2">
                  <p className="text-xs text-[#26302B] leading-relaxed">
                    {g.note || 'Hadiah dari Sewalog untukmu.'}
                  </p>
                  <p className="text-sm font-bold text-[#2B4739]">+{g.days} hari masa aktif</p>
                  {newActiveUntil ? (
                    <p className="text-xs font-semibold text-[#2B4739]">
                      Aktif sampai <span className="font-bold">{formatDateIndo(newActiveUntil)}</span>
                    </p>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={claimingGiftId === g.id}
                        onClick={async () => {
                          setClaimingGiftId(g.id);
                          setClaimGiftError((prev) => {
                            const next = { ...prev };
                            delete next[g.id];
                            return next;
                          });
                          const result = await claimGift(g.id);
                          setClaimingGiftId(null);
                          if (result.error) {
                            setClaimGiftError((prev) => ({ ...prev, [g.id]: result.error as string }));
                          } else if (result.newActiveUntil) {
                            setClaimedNewActiveUntil((prev) => ({ ...prev, [g.id]: result.newActiveUntil as string }));
                            onSubscriptionChanged?.();
                          }
                        }}
                        className="px-4 py-2 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs transition disabled:opacity-60"
                      >
                        {claimingGiftId === g.id ? 'Memproses...' : 'Klaim'}
                      </button>
                      {claimGiftError[g.id] && (
                        <p className="text-xs font-semibold text-[#A8412E]">{claimGiftError[g.id]}</p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Kartu "Bayar Langganan" -- EMBARGO: tidak dirender sama sekali
          sebelum PRICING_ANNOUNCE_AT_ISO (`announced`/`tier`/`pricing`/
          `price` semuanya null/false sebelum itu lewat usePricing()),
          konsisten dengan disiplin embargo yang sama di tempat lain
          (lihat komentar panjang di atas & subscriptionConfig.ts). Kartu
          "Info Pembayaran" di atas TETAP tampil sebelum embargo (bank +
          Salin nomor rekening boleh terlihat lebih awal, cuma ANGKA
          TAGIHAN & tingkat harga yang digerbang). */}
      {announced && tier && pricing && price !== null && (
        <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#2B4739]" />
            <span>Bayar Langganan</span>
          </h3>

          <div className="flex items-center gap-1.5 bg-[#F1EEE2] border border-[#DBD5C1] rounded-xl p-1 w-fit">
            {(['monthly', 'yearly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  period === p ? 'bg-[#2B4739] text-white shadow-sm' : 'text-[#6E6853]'
                }`}
              >
                {PERIOD_LABEL[p]}
              </button>
            ))}
          </div>

          <div className="bg-[#F1EEE2] border border-[#DBD5C1] rounded-xl p-3 space-y-2">
            <p className="text-xs font-bold text-[#26302B]">Yang perlu dibayar</p>
            {/* Brief 24 Nov 2026: angka BESAR = harga yang benar-benar
                berlaku untuk rental ini (39rb Pendiri / 49rb Perkenalan)
                -- harga Normal 69rb HANYA baris kecil pembanding di
                bawah, TIDAK pernah dicoret (bisa terkesan harga coret
                palsu) kalau yang berlaku memang Normal itu sendiri. */}
            <p className="text-xs text-[#6E6853]">
              Paket {PERIOD_LABEL[period]}
              {tier === 'founder' && <span className="font-semibold text-[#2B4739]"> · Pendiri</span>}
              {tier === 'perkenalan' && <span className="font-semibold text-[#2B4739]"> · Perkenalan</span>}
            </p>
            <p className="text-2xl font-extrabold text-[#2B4739] leading-tight">
              {formatIDR(price)}
              <span className="text-sm font-semibold text-[#6E6853]">/{period === 'monthly' ? 'bulan' : 'tahun'}</span>
            </p>
            {tier !== 'normal' && (
              <p className="text-[11px] text-[#6E6853]">
                Harga normal {formatIDR(pricing.normal[period])}/{period === 'monthly' ? 'bulan' : 'tahun'}.
              </p>
            )}
            {tier === 'founder' && (
              <p className="text-xs text-[#6E6853]">
                {subscription?.founderPriceUntil
                  ? `Berlaku sampai ${formatDateIndo(subscription.founderPriceUntil)}. Setelah itu, harga kamu tetap ${formatIDR(pricing.perkenalan[period])}/${period === 'monthly' ? 'bulan' : 'tahun'} SELAMANYA — tidak akan dicabut walau langganan kamu sempat terputus.`
                  : `Berlaku 12 bulan sejak pembayaran pertama. Setelah itu, harga kamu tetap ${formatIDR(pricing.perkenalan[period])}/${period === 'monthly' ? 'bulan' : 'tahun'} SELAMANYA — tidak akan dicabut walau langganan kamu sempat terputus.`}
              </p>
            )}
            {tier === 'perkenalan' && !subscription?.perkenalanLockedForever && subscription?.perkenalanPriceUntil && (
              <p className="text-xs text-[#6E6853]">
                Berlaku sampai {formatDateIndo(subscription.perkenalanPriceUntil)}, setelah itu{' '}
                {formatIDR(pricing.normal[period])}/{period === 'monthly' ? 'bulan' : 'tahun'}.
              </p>
            )}
            {tier === 'perkenalan' && subscription?.perkenalanLockedForever && (
              <p className="text-xs text-[#6E6853]">
                {subscription?.founderPriceUntil
                  ? 'Harga Pendiri setelah tahun pertama — berlaku selamanya, tidak akan dicabut walau langganan kamu sempat terputus.'
                  : 'Harga ini berlaku selama langganan tidak pernah terputus lebih dari masa tenggang.'}
              </p>
            )}
            <p className="text-xs text-[#6E6853]">
              Masa aktif bertambah {PERIOD_DAYS[period]} hari setelah pembayaran dikonfirmasi.
            </p>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(String(price));
                  if (ok) {
                    setCopiedAmount(true);
                    setTimeout(() => setCopiedAmount(false), 2000);
                  }
                }}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DBD5C1] bg-white hover:bg-[#F1EEE2] text-[#26302B] text-xs font-semibold transition"
              >
                {copiedAmount ? <Check className="w-3.5 h-3.5 text-[#2B4739]" /> : <Copy className="w-3.5 h-3.5 text-[#6E6853]" />}
                {copiedAmount ? 'Tersalin' : 'Salin nominal'}
              </button>
              {hasBankInfo && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(SUBSCRIPTION_CONFIG.bankAccountNumber as string);
                    if (ok) {
                      setCopiedAccount(true);
                      setTimeout(() => setCopiedAccount(false), 2000);
                    }
                  }}
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DBD5C1] bg-white hover:bg-[#F1EEE2] text-[#26302B] text-xs font-semibold transition"
                >
                  {copiedAccount ? <Check className="w-3.5 h-3.5 text-[#2B4739]" /> : <Copy className="w-3.5 h-3.5 text-[#6E6853]" />}
                  {copiedAccount ? 'Tersalin' : 'Salin nomor rekening'}
                </button>
              )}
            </div>
          </div>

          {tier !== 'founder' && founderInterviewNoteVisible() && (
            <p className="text-[11px] text-[#6E6853]">
              Pernah ikut wawancara Sewalog sebelum 31 Des 2026? Kirim DM dulu dari akun Instagram/TikTok yang dulu
              diwawancara sebelum transfer, supaya kami tandai harga Pendiri.
            </p>
          )}

          {!isDemoAccount && waProofUrl && (
            <a
              href={waProofUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-sm transition active:scale-95"
            >
              <MessageCircle className="w-4 h-4" />
              Kirim bukti via WhatsApp
            </a>
          )}

          <p className="text-xs text-[#6E6853] leading-relaxed">
            Pembayaran dikonfirmasi manual lewat WhatsApp, bukan otomatis. Paket tahunan lebih hemat — pertimbangkan
            kalau sudah yakin lanjut.
          </p>
        </div>
      )}

      {!isDemoAccount && (
        <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#2B4739]" />
            <span>Ajak Rental Lain</span>
          </h3>
          <p className="text-xs text-[#6E6853] leading-relaxed">
            Bagikan kode ajakanmu ke rental lain — begitu mereka mulai berlangganan, kamu dapat bonus{' '}
            <strong>+30 hari</strong> masa aktif gratis.
          </p>
          <div className="flex items-center gap-2">
            <div className="flex-1 px-3 py-2.5 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] font-mono font-bold text-sm text-[#26302B] tracking-wider text-center">
              {referralCode}
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(referralCode);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  // Clipboard API tidak tersedia (http non-secure/browser
                  // lama) — diamkan, kode tetap kelihatan buat disalin manual.
                }
              }}
              className="shrink-0 p-2.5 rounded-xl border border-[#DBD5C1] hover:bg-[#F1EEE2] transition"
              title="Salin kode"
            >
              {copied ? <Check className="w-4 h-4 text-[#2B4739]" /> : <Copy className="w-4 h-4 text-[#6E6853]" />}
            </button>
          </div>
          <a
            href={getWhatsAppShareUrl(
              '',
              `Halo! Aku pakai Sewalog buat kelola rental alat camping — gratis coba dulu. Daftar lewat link ini ya, kode ajakanku otomatis terisi: ${REFERRAL_LINK_BASE}?ref=${referralCode}`,
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-sm transition active:scale-95"
          >
            <MessageCircle className="w-4 h-4" />
            Bagikan ke WA
          </a>

          {referrals.length > 0 && (
            <div className="pt-2 border-t border-[#E6E1D2] space-y-2">
              <p className="text-xs font-bold text-[#26302B]">Daftar Ajakan</p>
              {referrals.every((r) => r.status === 'terdaftar') && (
                <p className="text-[11px] text-[#6E6853]">
                  Bonus muncul setelah rental yang kamu ajak mulai berlangganan.
                </p>
              )}
              {referrals.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#26302B] truncate">{r.referred_business_name}</p>
                    <p className="text-[#6E6853]">
                      {REFERRAL_STATUS_LABEL[r.status] ?? r.status}
                      {r.status === 'diklaim' && r.claimed_at ? ` · ${formatDateIndo(toDateStrInTz(r.claimed_at, 'Asia/Jakarta'))}` : ''}
                    </p>
                  </div>
                  {r.status === 'siap_diklaim' && (
                    <button
                      type="button"
                      disabled={claimingId === r.id}
                      onClick={async () => {
                        setClaimingId(r.id);
                        await claimBonus(r.id);
                        setClaimingId(null);
                      }}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-[11px] transition disabled:opacity-60"
                    >
                      {claimingId === r.id ? 'Memproses...' : 'Klaim +30 hari'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!isDemoAccount && (
        <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2">
            <MessageSquareQuote className="w-4 h-4 text-[#2B4739]" />
            <span>Ulasan untuk Sewalog</span>
          </h3>
          <p className="text-xs text-[#6E6853] leading-relaxed">
            Ulasan bisa dipakai di website/Instagram Sewalog sesuai izin yang kamu pilih. Izin bisa diubah atau
            ditarik kapan saja — kalau ditarik, ulasan tidak dipakai di konten baru dan dihapus dari website dalam
            ±7 hari.
          </p>
          {/* Teks hadiah (keputusan 2026-12-26, research/keputusan/2026-12-26-bonus-10-hari-ulasan.md)
              -- SENGAJA tanpa kata approval/setujui/disetujui/lolos, proses
              tetap manual lewat kartu Hadiah (migration 099), bukan otomatis. */}
          <p className="text-xs text-[#6E6853] leading-relaxed">
            Terima kasih sudah berbagi pengalaman. Tim Sewalog akan mengirim hadiah 10 hari ke tab Langganan.
          </p>

          <textarea
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value.slice(0, 1000))}
            maxLength={1000}
            rows={3}
            placeholder="Ceritakan pengalaman kamu pakai Sewalog..."
            className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm focus:outline-none focus:ring-1 focus:ring-[#2B4739] resize-none"
          />
          <div className="flex items-center justify-between -mt-1">
            {/* Penghitung N/50 (migration 102) -- SELALU tampil, terlepas
                teks berubah atau tidak, beda dari reviewTooShortToSave
                yang cuma menghalangi Simpan kalau teks BARU diubah. */}
            <p className={`text-[11px] ${reviewLength < MIN_REVIEW_LENGTH ? 'text-[#A65C2A]' : 'text-[#6E6853]'}`}>
              {reviewLength}/{MIN_REVIEW_LENGTH}
            </p>
            <p className="text-[11px] text-[#6E6853]">{reviewText.length}/1000</p>
          </div>

          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setReviewRating(reviewRating === n ? null : n)}
                title={`${n} bintang`}
                className="p-0.5"
              >
                <Star
                  className={`w-5 h-5 ${
                    reviewRating !== null && n <= reviewRating ? 'fill-[#A65C2A] text-[#A65C2A]' : 'text-[#DBD5C1]'
                  }`}
                />
              </button>
            ))}
            {reviewRating !== null && <span className="text-xs text-[#6E6853] ml-1">({reviewRating}/5, opsional)</span>}
          </div>

          <div className="space-y-1.5 pt-1 border-t border-[#E6E1D2]">
            <p className="text-xs font-semibold text-[#26302B] pt-2">Boleh ditampilkan sebagai:</p>
            {(
              [
                { value: 'named' as const, label: 'Dengan nama rental (dan kota)' },
                { value: 'anonymized' as const, label: 'Nama disamarkan, mis. "Rental alat camping di {kota}"' },
                { value: 'internal_only' as const, label: 'Hanya untuk tim Sewalog, jangan dipublikasikan' },
              ]
            ).map((opt) => (
              <label key={opt.value} className="flex items-start gap-2 text-xs text-[#26302B] cursor-pointer">
                <input
                  type="radio"
                  name="review-consent"
                  checked={reviewConsent === opt.value}
                  onChange={() => setReviewConsent(opt.value)}
                  className="mt-0.5"
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>

          {reviewError && <p className="text-xs text-[#A8412E]">{reviewError}</p>}
          {reviewSavedAt !== null && !reviewError && (
            <p className="text-xs text-[#2B4739] font-semibold">Tersimpan.</p>
          )}

          <button
            type="button"
            disabled={savingReview || !reviewConsent || reviewTooShortToSave}
            onClick={async () => {
              if (!reviewConsent || reviewTooShortToSave) return;
              setReviewSavedAt(null);
              const { error: err } = await saveReview(reviewText, reviewRating, reviewConsent);
              setReviewError(err);
              if (!err) setReviewSavedAt(Date.now());
            }}
            className="w-full px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-sm transition active:scale-95 disabled:opacity-60"
          >
            {savingReview ? 'Menyimpan...' : 'Simpan Ulasan'}
          </button>
          {!reviewConsent && <p className="text-[11px] text-[#6E6853]">Pilih salah satu izin di atas sebelum menyimpan.</p>}
          {/* Ganti bintang saja pada ulasan lama <50 karakter TETAP boleh
              disimpan (reviewTextChanged=false) -- keterangan ini cuma
              tampil kalau teks BARU-lah yang membuat tombol nonaktif. */}
          {reviewConsent && reviewTooShortToSave && (
            <p className="text-[11px] text-[#A65C2A]">
              Tulis minimal {MIN_REVIEW_LENGTH} karakter (saat ini {reviewLength}) sebelum bisa disimpan.
            </p>
          )}
        </div>
      )}

      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-2">
        <h3 className="text-sm font-bold text-[#26302B] flex items-center gap-2">
          <Receipt className="w-4 h-4 text-[#2B4739]" />
          <span>Riwayat Pembayaran</span>
        </h3>

        {loading && <p className="text-xs text-[#6E6853]">Memuat...</p>}
        {!loading && paymentsError && (
          <p className="text-xs text-[#A8412E]">Gagal memuat riwayat pembayaran. Coba muat ulang halaman.</p>
        )}
        {!loading && !paymentsError && payments.length === 0 && (
          <p className="text-xs text-[#6E6853]">Belum ada pembayaran tercatat.</p>
        )}

        {payments.map((p) => (
          <button
            key={p.id}
            onClick={() => setReceiptTarget(p)}
            className="w-full flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-xs hover:bg-[#E6E1D2] transition text-left"
          >
            <div className="min-w-0">
              <p className="font-semibold text-[#26302B]">{formatDateIndo(toDateStrInTz(p.created_at, 'Asia/Jakarta'))}</p>
              <p className="text-[#6E6853]">
                {METHOD_LABEL[p.method] ?? p.method} · {p.period_days} hari
              </p>
            </div>
            <span className="font-bold text-[#2B4739] shrink-0">{formatIDR(p.amount)}</span>
          </button>
        ))}
      </div>

      {receiptTarget && (
        <SubscriptionReceiptModal payment={receiptTarget} businessName={businessName} onClose={() => setReceiptTarget(null)} />
      )}
    </div>
  );
}
