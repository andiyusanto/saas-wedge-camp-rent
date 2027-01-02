import { useEffect, useRef, useState } from 'react';
import { ListChecks, Check } from 'lucide-react';
import type { Business, BusinessUpdateInput } from '../hooks/useBusiness';
import { useItems } from '../hooks/useItems';
import { supabase } from '../lib/supabaseClient';
import {
  deriveSchemeOption,
  settingsForSchemeOption,
  labelForOption,
  nearestSchemeOption,
  type RentalSchemeOption,
  type RentalSchemeSettings,
} from '../utils/rentalScheme';
import { computePackageTierRates, formatIDR, tierAfterPackageDays, formatItemDetails } from '../utils/formatters';
import { matchesSearchQuery } from '../utils/search';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// B2 (brief denda Rp0, 30 Nov 2026) -- "Sengaja Rp0, sembunyikan" per
// alat, PER PERANGKAT (localStorage, pola sama usePrinterSettings.ts --
// try/catch, gagal diam-diam tidak boleh menjatuhkan halaman), key
// terpisah per business SUPAYA alat business lain tidak ikut
// tersembunyi (owner bisa jadi anggota banyak business).
const RP0_DISMISS_KEY = 'sewalog_rp0_dismissed_items_v1';

function readDismissedRp0(businessId: string): Set<string> {
  try {
    const raw = localStorage.getItem(RP0_DISMISS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    const ids = parsed && typeof parsed === 'object' ? parsed[businessId] : null;
    return new Set(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set();
  }
}

function writeDismissedRp0(businessId: string, ids: Set<string>): void {
  try {
    const raw = localStorage.getItem(RP0_DISMISS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const store = parsed && typeof parsed === 'object' ? parsed : {};
    store[businessId] = [...ids];
    localStorage.setItem(RP0_DISMISS_KEY, JSON.stringify(store));
  } catch {
    // localStorage penuh/diblokir -- diamkan, cuma berarti dismiss tidak tersimpan.
  }
}

// "Skema Sewa Kamu" (brief Pilih Skema Sewa 24 Nov 2026) -- satu kartu
// sederhana menggantikan perlunya owner mengerti Cara Hitung Durasi
// Sewa + Label Lama Sewa + Minimal/Maksimal Hari sekaligus (sumber
// kebingungan Wasup Outdoor & Sewainaja.yk, lihat brief). Dipakai DUA
// tempat (Kelola Usaha owner-only, dan langkah opsional pasca-
// onboarding) -- komponen yang SAMA, props yang sama (business+onSave),
// supaya tidak ada logika terduplikasi.
function roundToNearest500(value: number): number {
  return Math.round(value / 500) * 500;
}

// Brief "Keterhubungan kartu Skema Sewa ↔ Pengaturan lanjutan" (24 Nov
// 2026) -- klik ini membuka accordion Pengaturan Lanjutan (yang ada di
// BusinessInfoSection, komponen SAUDARA, bukan induk/anak) DAN scroll
// ke sana. Dihubungkan lewat CustomEvent + id DOM, bukan prop-drilling
// lewat TeamScreen -- AdvancedSettingsSection sudah berdiri sendiri
// dengan localStorage-nya sendiri, event ini cuma memaksanya terbuka
// sekali lalu tetap menghormati status localStorage seperti biasa
// untuk interaksi berikutnya.
function openAdvancedSettingsAndScroll() {
  window.dispatchEvent(new CustomEvent('sewalog:open-advanced-settings'));
  document.getElementById('pengaturan-lanjutan-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function RentalSchemeCard({
  businessId,
  business,
  onSave,
  onSkip,
}: {
  businessId: string;
  business: Business;
  onSave: (input: BusinessUpdateInput) => Promise<{ error: string | null }>;
  // Onboarding (brief bagian C) -- tombol "Lewati" eksplisit, tidak ada
  // di Kelola Usaha (selalu omit onSkip di sana).
  onSkip?: () => void;
}) {
  const currentOption = deriveSchemeOption(business);
  const [selected, setSelected] = useState<'per_hari' | 'per_malam' | 'paket' | null>(
    currentOption.kind === 'kustom' ? null : currentOption.kind,
  );
  const [packageDays, setPackageDays] = useState(currentOption.kind === 'paket' ? currentOption.days : 3);
  const [packageMaxMode, setPackageMaxMode] = useState<'tanpa_batas' | 'hanya_paket'>(
    currentOption.kind === 'paket' ? currentOption.maxMode : 'tanpa_batas',
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bantuan harga paket (opsional, cuma relevan untuk opsi Paket).
  const [showPriceHelper, setShowPriceHelper] = useState(false);
  const [priceMeaning, setPriceMeaning] = useState<'paket' | 'per_hari' | null>(null);
  const [overPercent, setOverPercent] = useState('50');
  const [applyDenda, setApplyDenda] = useState(false);
  const [priceApplying, setPriceApplying] = useState(false);
  const [priceApplyError, setPriceApplyError] = useState<string | null>(null);
  const [priceApplied, setPriceApplied] = useState(false);
  // Koreksi koordinator (lanjutan, 30 Nov 2026) -- `priceApplied` cuma
  // hidup 3 detik (murni buat pesan sukses "Diterapkan ke N alat."), tapi
  // pengingat silang Simpan/Terapkan (di bawah) butuh tahu "APAKAH PERNAH
  // diterapkan di SESI INI", bukan "apakah baru saja". Flag TERPISAH, TIDAK
  // auto-reset oleh setTimeout yang sama.
  const [hasAppliedThisSession, setHasAppliedThisSession] = useState(false);
  const [priceAppliedCount, setPriceAppliedCount] = useState(0);
  // Brief denda Rp0 Bagian B2 (30 Nov 2026) -- daftar alat kena Rp0
  // ditampilkan terlipat (collapsed) secara default, murni UI (TIDAK
  // disimpan/di-reset per reload -- banner peringatannya SENDIRI tetap
  // selalu tampil tiap kali, karena dihitung LANGSUNG dari data tiap
  // render, bukan dari state ini).
  const [showZeroTarifList, setShowZeroTarifList] = useState(false);
  // Koreksi koordinator poin 8 (30 Nov 2026) -- disimpan sebagai daftar
  // yang DIKECUALIKAN (bukan yang tercentang): alat BARU yang baru
  // muncul di katalog SETELAH owner pertama kali meng-uncheck sesuatu
  // otomatis tetap TERCENTANG (default ikut) -- kalau disimpan sebagai
  // daftar tercentang, alat baru itu absen dari set dan jadi tidak
  // tercentang tanpa sengaja.
  const [excludedItemIds, setExcludedItemIds] = useState<Set<string>>(new Set());
  // Koreksi koordinator poin 4 (B2) -- "Sengaja Rp0, sembunyikan" per
  // alat, per perangkat (localStorage, lihat readDismissedRp0 di atas).
  const [dismissedRp0Ids, setDismissedRp0Ids] = useState<Set<string>>(() => readDismissedRp0(businessId));
  // Koreksi koordinator poin 5 -- kotak cari kalau alat aktif >5.
  const [applySearchQuery, setApplySearchQuery] = useState('');
  // Koreksi koordinator poin 7 -- catatan transien "pilihan direset"
  // ditampilkan sesaat setelah packageDays berubah DAN sebelumnya ada
  // pengecualian (supaya owner tahu kenapa centangnya kembali semua).
  const [resetNotice, setResetNotice] = useState(false);
  // Koreksi koordinator poin 7 -- pilihan centang direset kalau N
  // (packageDays) berubah (angka hari paket baru bikin baris "harga
  // paket lama/baru" di pratinjau berbeda total, pengecualian lama bisa
  // jadi tidak relevan lagi). Ref murni untuk mendeteksi PERUBAHAN
  // (bukan nilai awal) -- effect pertama saat mount TIDAK mereset apa
  // pun atau menampilkan notice.
  const prevPackageDaysRef = useRef(packageDays);
  useEffect(() => {
    if (prevPackageDaysRef.current === packageDays) return;
    prevPackageDaysRef.current = packageDays;
    setExcludedItemIds((prevExcluded) => {
      if (prevExcluded.size > 0) {
        setResetNotice(true);
        setTimeout(() => setResetNotice(false), 4000);
      }
      return new Set();
    });
  }, [packageDays]);

  const { items, refresh: refreshItems } = useItems(businessId);
  const activeItems = items.filter((i) => !i.deactivated_at);

  const packageDaysSaved = currentOption.kind === 'paket' ? currentOption.days : null;
  const zeroTarifItemsAll =
    packageDaysSaved !== null ? activeItems.filter((i) => tierAfterPackageDays(i, packageDaysSaved) === 0) : [];
  const zeroTarifItems = zeroTarifItemsAll.filter((i) => !dismissedRp0Ids.has(i.id));
  const showZeroTarifWarning =
    packageDaysSaved !== null &&
    business.late_fee_mode !== 'tanpa_denda' &&
    business.late_fee_mode !== 'per_jam' &&
    zeroTarifItems.length > 0;
  const dismissedZeroTarifCount = zeroTarifItemsAll.length - zeroTarifItems.length;

  function dismissRp0(itemId: string) {
    setDismissedRp0Ids((prev) => {
      const next = new Set(prev).add(itemId);
      writeDismissedRp0(businessId, next);
      return next;
    });
  }

  function buildOption(): RentalSchemeOption | null {
    if (selected === 'per_hari') return { kind: 'per_hari' };
    if (selected === 'per_malam') return { kind: 'per_malam' };
    if (selected === 'paket') return { kind: 'paket', days: Math.max(2, packageDays), maxMode: packageMaxMode };
    return null;
  }

  const pendingOption = buildOption();
  // Koreksi koordinator poin 9 -- `priceApplied && !saved` keliru kalau
  // skema SEBENARNYA sudah tersimpan sama persis sebelum sesi ini mulai
  // (mis. owner buka kartu yang sudah "Paket 3 hari", langsung Terapkan
  // tanpa pernah menyentuh radio/Simpan -- `saved` tidak pernah jadi
  // true, padahal skemanya memang SUDAH sesuai). Dibandingkan ke DATA
  // (currentOption, bukan flag sesi), bukan flag `saved` semata.
  const pendingMatchesSaved = pendingOption !== null && JSON.stringify(pendingOption) === JSON.stringify(currentOption);

  // Setelan SEKARANG (tersimpan di DB, bukan draf radio di kartu ini) --
  // dipakai Bagian A (ringkasan "setelan yang sedang berlaku") dan
  // Bagian C (teks sebab kustom) dari brief keterhubungan 24 Nov 2026.
  const currentRaw: RentalSchemeSettings = {
    rental_day_mode: business.rental_day_mode,
    duration_label_style: business.duration_label_style,
    min_rental_days: business.min_rental_days,
    max_rental_days: business.max_rental_days,
  };
  // Koreksi koordinator 25 Nov 2026: TIDAK dihitung dari state radio
  // lokal (`selected`/`packageDays`/...) -- itu cuma benar selama
  // komponen belum remount (reload/kunjungan baru akan mengisi radio
  // dari setelan yang SUDAH kustom, menghilangkan sebab+tombol tepat di
  // kasus yang paling sering terjadi). `nearestSchemeOption()` dihitung
  // LANGSUNG dari setelan tersimpan (currentRaw), jadi tetap benar
  // kapan pun kartu ini dibuka/di-reload.
  const nearest = currentOption.kind === 'kustom' ? nearestSchemeOption(currentRaw) : null;
  const schemeDrifted = nearest !== null;
  const mismatchReason = nearest?.mismatch ?? null;
  const driftSuggestion: RentalSchemeOption | null = nearest?.option ?? null;

  function summaryLines(option: RentalSchemeOption): string[] {
    const s = settingsForSchemeOption(option as Exclude<RentalSchemeOption, { kind: 'kustom' }>);
    const lines = [
      `Cara hitung durasi sewa: ${s.rental_day_mode === 'per_malam' ? 'Per malam' : 'Per hari kalender'}`,
      `Label lama sewa: ${s.duration_label_style === 'hari_malam' ? 'Hari-malam (mis. "3H2M")' : 'Hari'}`,
      `Minimal hari: ${s.min_rental_days ?? 'tanpa batas'}`,
      `Maksimal hari: ${s.max_rental_days ?? 'tanpa batas'}`,
    ];
    return lines;
  }

  // `optionOverride` -- dipakai tombol "Kembalikan ke ..." (Bagian C,
  // brief keterhubungan) supaya bisa menyimpan `driftSuggestion`
  // langsung tanpa harus mencocokkan radio di kartu ini dulu. Simpan
  // biasa tetap memakai `pendingOption` (dari radio) seperti sebelumnya.
  async function handleSave(optionOverride?: RentalSchemeOption) {
    const optionToSave = optionOverride ?? pendingOption;
    if (!optionToSave) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    const s = settingsForSchemeOption(optionToSave as Exclude<RentalSchemeOption, { kind: 'kustom' }>);
    const { error: err } = await onSave({
      name: business.name,
      owner_name: business.owner_name,
      phone: business.phone,
      address: business.address,
      regency_id: business.regency_id,
      district_id: business.district_id,
      late_tolerance_hours: business.late_tolerance_hours,
      logo_url: business.logo_url,
      timezone: business.timezone ?? 'Asia/Jakarta',
      reschedule_deadline_days: business.reschedule_deadline_days,
      return_deadline_time: business.return_deadline_time,
      return_deadline_next_day: business.return_deadline_next_day ?? false,
      late_fee_mode: applyDenda ? 'per_hari_24jam' : business.late_fee_mode,
      late_fee_per_hour: business.late_fee_per_hour,
      late_fee_per_hour_cap_enabled: business.late_fee_per_hour_cap_enabled,
      // Kartu ini tidak pernah mengatur mode "Atur sendiri" -- apa adanya.
      late_fee_custom_tiers: business.late_fee_custom_tiers,
      // Field yang SUNGGUHAN diatur kartu ini -- lihat settingsForSchemeOption().
      rental_day_mode: s.rental_day_mode,
      // settingsForSchemeOption() SELALU mengembalikan 'hari'/'hari_malam'
      // literal (tidak pernah null) untuk opsi manapun -- tipe
      // RentalSchemeSettings cuma dibuat selebar DurationLabelStyle
      // (termasuk null) supaya bisa dipakai juga membaca setelan
      // business yang SEDANG berlaku (deriveSchemeOption), yang
      // secara teori masih bisa null untuk baris sangat lama.
      duration_label_style: s.duration_label_style ?? 'hari',
      min_rental_days: s.min_rental_days,
      max_rental_days: s.max_rental_days,
      // Kartu ini tidak pernah mengatur voucher (lihat VoucherSettingsCard.tsx) -- apa adanya.
      voucher_enabled: business.voucher_enabled,
      voucher_every_n_rentals: business.voucher_every_n_rentals,
      voucher_min_rental_value: business.voucher_min_rental_value,
      voucher_type: business.voucher_type,
      voucher_value: business.voucher_value,
      voucher_percent_cap: business.voucher_percent_cap,
      voucher_combine_with_member_discount: business.voucher_combine_with_member_discount,
      // Kartu ini tidak pernah mengatur catatan struk (lihat BusinessInfoSection.tsx) -- apa adanya.
      receipt_footer_note: business.receipt_footer_note,
    });
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
    // Onboarding (onSkip tersedia): setelah Simpan sukses, lanjut masuk
    // ke app -- tidak perlu tombol terpisah "Lanjut", "Lewati" dan
    // "setelah Simpan" sama-sama berarti "sudah selesai di langkah ini".
    // Jeda singkat supaya "Tersimpan." sempat terlihat sebelum pindah.
    if (onSkip) setTimeout(onSkip, 900);
  }

  // Pratinjau bantuan harga paket -- dihitung HANYA dari alat aktif,
  // mengecualikan field yang bukan "harga per hari sederhana" tidak
  // relevan di sini (bundle ikuti_alat otomatis ikut lewat komponennya,
  // bundle sendiri DIKECUALIKAN v1, lihat catatan di JSX).
  function previewRows() {
    if (priceMeaning === null) return [];
    return activeItems.map((item) => {
      const packagePrice = priceMeaning === 'paket' ? item.price_per_day : item.price_per_day * packageDays;
      const overRate = roundToNearest500(packagePrice * (Number(overPercent) || 0) / 100);
      return { item, packagePrice, overRate };
    });
  }

  // B2 (30 Nov 2026, koreksi koordinator poin 8) -- centang per alat di
  // pratinjau: `excludedItemIds` SELALU menyimpan daftar yang
  // DIKECUALIKAN (bukan yang tercentang), supaya alat BARU yang muncul
  // di katalog default ikut tercentang (absen dari set pengecualian).
  function isApplyChecked(itemId: string): boolean {
    return !excludedItemIds.has(itemId);
  }
  function toggleApplyItem(itemId: string) {
    setExcludedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }
  // Koreksi koordinator poin 5 -- kotak cari kalau alat aktif >5. Baris
  // yang sudah tercentang TIDAK dipaksa tetap tampil di sini (beda dari
  // pola `filterKeepingSelected` di form lain) -- brief eksplisit minta
  // "jumlah tercentang DI LUAR hasil cari" sebagai angka terpisah,
  // supaya owner tetap sadar ada baris tercentang yang sedang
  // tersembunyi oleh kata kunci, bukan dipaksa selalu kelihatan.
  const applyRows = previewRows();
  // Pencarian diperluas ikut variant/size/color (brief 24 Des 2026,
  // lanjutan Kalender varian/ukuran/warna) -- sebelumnya cuma nama/kode/
  // kategori.
  const visibleApplyRows = applyRows.filter((r) =>
    matchesSearchQuery([r.item.name, r.item.code, r.item.category, r.item.variant, r.item.size, r.item.color], applySearchQuery),
  );
  const checkedOutsideSearchCount = applyRows.filter(
    (r) => isApplyChecked(r.item.id) && !visibleApplyRows.some((v) => v.item.id === r.item.id),
  ).length;

  async function handleApplyPackagePricing() {
    const rows = previewRows().filter(({ item }) => isApplyChecked(item.id));
    if (rows.length === 0) return;
    setPriceApplying(true);
    setPriceApplyError(null);
    const updates = rows.map(({ item, packagePrice, overRate }) => {
      const tiers = computePackageTierRates(overRate, Math.min(5, Math.max(2, packageDays)) as 2 | 3 | 4 | 5);
      return { item_id: item.id, price_per_day: packagePrice, ...tiers };
    });
    const { error: rpcError } = (await supabase?.rpc('apply_package_pricing_to_items', {
      p_business_id: businessId,
      p_updates: updates,
    })) ?? { error: { message: 'Belum terhubung' } };
    setPriceApplying(false);
    if (rpcError) {
      console.error('RentalSchemeCard handleApplyPackagePricing', rpcError);
      setPriceApplyError(toFriendlyErrorMessage(rpcError, 'save'));
      return;
    }
    setPriceApplied(true);
    setHasAppliedThisSession(true);
    setPriceAppliedCount(rows.length);
    await refreshItems();
    setTimeout(() => setPriceApplied(false), 3000);
  }

  return (
    <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
      <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
        <ListChecks className="w-5 h-5 text-[#2B4739]" />
        <span>Skema Sewa Kamu</span>
      </h2>

      {/* Brief denda Rp0 (30 Nov 2026, Bagian B + B2) -- dihitung LANGSUNG
          dari `business`/`activeItems` tiap render (bukan dari state radio
          di kartu ini), jadi SELALU tampil kalau kondisinya terpenuhi --
          termasuk tepat setelah Simpan dan setelah halaman dimuat ulang. */}
      {/* Bungkus TERPISAH dari `showZeroTarifWarning` -- kalau SATU-
          SATUNYA alat Rp0 baru saja di-dismiss, `zeroTarifItems` jadi
          kosong dan `showZeroTarifWarning` jadi false, TAPI catatan
          "N alat disembunyikan" + tautan "Tampilkan lagi" harus TETAP
          ada (bukan ikut lenyap bersama bannernya) -- itu satu-satunya
          jalan untuk membatalkan dismiss. */}
      {(showZeroTarifWarning || dismissedZeroTarifCount > 0) && (
        <div className="p-2.5 rounded-xl bg-[#FAF0EE] border border-[#A65C2A]/40 space-y-1.5">
          {showZeroTarifWarning && (
            <>
              <p className="text-xs text-[#A65C2A] font-semibold">
                {zeroTarifItems.length} alat belum punya tarif lewat paket, dendanya akan Rp0.
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowZeroTarifList((v) => !v)}
                  className="text-[11px] font-semibold text-[#6E6853] hover:underline"
                >
                  {showZeroTarifList ? 'Sembunyikan daftar' : 'Lihat daftar alat'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPriceHelper(true);
                    document.getElementById('terapkan-harga-paket-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="text-[11px] font-semibold text-[#2B4739] hover:underline"
                >
                  Terapkan harga paket →
                </button>
              </div>
              {showZeroTarifList && (
                <ul className="text-[11px] text-[#6E6853] space-y-1">
                  {zeroTarifItems.map((i) => (
                    <li key={i.id} className="flex items-center justify-between gap-2">
                      <span>{i.name}</span>
                      <button type="button" onClick={() => dismissRp0(i.id)} className="text-[10px] font-semibold text-[#A65C2A] hover:underline shrink-0">
                        Sengaja Rp0, sembunyikan
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {dismissedZeroTarifCount > 0 && (
            <p className="text-[10px] text-[#6E6853]">
              {dismissedZeroTarifCount} alat disembunyikan dari peringatan ini.{' '}
              <button
                type="button"
                onClick={() => {
                  setDismissedRp0Ids((prev) => {
                    const next = new Set(prev);
                    for (const i of zeroTarifItemsAll) next.delete(i.id);
                    writeDismissedRp0(businessId, next);
                    return next;
                  });
                }}
                className="font-semibold text-[#2B4739] hover:underline"
              >
                Tampilkan lagi
              </button>
            </p>
          )}
        </div>
      )}

      {currentOption.kind === 'kustom' && schemeDrifted && (
        <div className="p-2.5 rounded-xl bg-[#FAF0EE] border border-[#A65C2A]/40 space-y-1.5">
          <p className="text-xs text-[#A65C2A] font-semibold">
            Skema kustom{mismatchReason ? `: ${mismatchReason}` : ''}, tidak cocok dengan pilihan di atas.
          </p>
          <p className="text-[11px] text-[#6E6853]">
            Biasanya karena ada setelan terkait yang diubah lewat Pengaturan Lanjutan. Tidak masalah, tetap bisa
            dibiarkan begini, atau kembalikan ke skema yang terakhir dipilih di sini.
          </p>
          <button
            type="button"
            onClick={() => handleSave(driftSuggestion ?? undefined)}
            disabled={saving}
            className="text-xs font-semibold text-[#2B4739] hover:underline disabled:opacity-60"
          >
            Kembalikan ke {labelForOption(driftSuggestion as RentalSchemeOption)}
          </button>
        </div>
      )}

      {currentOption.kind === 'kustom' && !schemeDrifted && (
        <p className="text-xs text-[#A65C2A] font-semibold">
          Skema kustom — setelanmu sekarang tidak cocok persis dengan salah satu opsi di bawah. Tidak masalah, tetap
          bisa diatur manual lewat Pengaturan Lanjutan. Pilih salah satu opsi di bawah kalau mau menyederhanakan.
        </p>
      )}

      {currentOption.kind !== 'kustom' && (
        <div className="p-2.5 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-[11px] text-[#6E6853]">
          <strong className="text-[#26302B]">{labelForOption(currentOption)}</strong> → Cara hitung:{' '}
          {currentRaw.rental_day_mode === 'per_malam' ? 'per malam' : 'per hari'} · Minimal{' '}
          {currentRaw.min_rental_days ?? 'tanpa batas'} hari · Maksimal:{' '}
          {currentRaw.max_rental_days === null ? 'terima lebih lama' : `hanya ${currentRaw.max_rental_days} hari`} ·
          Label: {currentRaw.duration_label_style === 'hari_malam' ? 'Hari-malam' : 'Hari'}
          {' — '}
          <button type="button" onClick={openAdvancedSettingsAndScroll} className="font-semibold text-[#2B4739] hover:underline">
            Detail di Pengaturan lanjutan ↓
          </button>
        </div>
      )}

      <div className="space-y-2">
        <label className="flex items-start gap-2 text-sm text-[#26302B] p-2.5 rounded-xl border border-[#DBD5C1] cursor-pointer hover:bg-[#F1EEE2]">
          <input type="radio" className="mt-0.5 accent-[#2B4739]" checked={selected === 'per_hari'} onChange={() => setSelected('per_hari')} />
          <span>
            <strong>Per hari</strong>
            <br />
            <span className="text-[11px] text-[#6E6853]">Ambil & kembali hari yang sama = 1 hari. Sabtu–Minggu = 2 hari.</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-[#26302B] p-2.5 rounded-xl border border-[#DBD5C1] cursor-pointer hover:bg-[#F1EEE2]">
          <input type="radio" className="mt-0.5 accent-[#2B4739]" checked={selected === 'per_malam'} onChange={() => setSelected('per_malam')} />
          <span>
            <strong>Per malam / 24 jam</strong>
            <br />
            <span className="text-[11px] text-[#6E6853]">Sabtu–Minggu = 1 hari.</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-[#26302B] p-2.5 rounded-xl border border-[#DBD5C1] cursor-pointer hover:bg-[#F1EEE2]">
          <input type="radio" className="mt-0.5 accent-[#2B4739]" checked={selected === 'paket'} onChange={() => setSelected('paket')} />
          <span className="flex-1">
            <strong>Paket per sekali sewa</strong>
            <br />
            <span className="text-[11px] text-[#6E6853]">
              Mis. 3 hari → label otomatis "3H2M".{' '}
              {selected === 'paket' && (
                <>
                  <input
                    type="number"
                    min={2}
                    value={packageDays}
                    onChange={(e) => setPackageDays(Math.max(2, Number(e.target.value) || 2))}
                    onClick={(e) => e.stopPropagation()}
                    className="w-16 px-2 py-1 ml-1 rounded border border-[#DBD5C1] text-[#26302B] font-bold"
                  />{' '}
                  hari
                </>
              )}
            </span>
          </span>
        </label>
        {selected === 'paket' && (
          <div className="pl-7 space-y-1.5">
            <label className="flex items-center gap-2 text-xs text-[#26302B]">
              <input type="radio" checked={packageMaxMode === 'tanpa_batas'} onChange={() => setPackageMaxMode('tanpa_batas')} className="accent-[#2B4739]" />
              Terima sewa lebih lama dari paket (walk-in boleh melebihi)
            </label>
            <label className="flex items-center gap-2 text-xs text-[#26302B]">
              <input type="radio" checked={packageMaxMode === 'hanya_paket'} onChange={() => setPackageMaxMode('hanya_paket')} className="accent-[#2B4739]" />
              Hanya paket ini (maksimal = {packageDays} hari)
            </label>
          </div>
        )}
      </div>

      {pendingOption && (
        <div className="p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] space-y-1">
          <p className="text-xs font-bold text-[#26302B]">Yang akan diatur:</p>
          <ul className="text-[11px] text-[#6E6853] list-disc pl-4 space-y-0.5">
            {summaryLines(pendingOption).map((line) => (
              <li key={line}>{line}</li>
            ))}
            {applyDenda && <li>Cara hitung denda: Per hari (24 jam)</li>}
          </ul>
        </div>
      )}

      {pendingOption?.kind === 'paket' && (
        <div id="terapkan-harga-paket-section" className="space-y-2 pt-2 border-t border-[#E6E1D2]">
          {!showPriceHelper ? (
            <button type="button" onClick={() => setShowPriceHelper(true)} className="text-xs font-semibold text-[#2B4739] hover:underline">
              Terapkan harga paket ke semua alat? (opsional) →
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-bold text-[#26302B]">Terapkan harga paket ke semua alat</p>
              <p className="text-[11px] text-[#6E6853]">
                Sebelum melanjutkan, apa arti harga yang sudah ada di katalog alatmu sekarang?
              </p>
              <label className="flex items-start gap-2 text-xs text-[#26302B]">
                <input type="radio" checked={priceMeaning === 'paket'} onChange={() => setPriceMeaning('paket')} className="mt-0.5 accent-[#2B4739]" />
                Harga di katalog = harga 1 paket ({packageDays} hari)
              </label>
              <label className="flex items-start gap-2 text-xs text-[#26302B]">
                <input type="radio" checked={priceMeaning === 'per_hari'} onChange={() => setPriceMeaning('per_hari')} className="mt-0.5 accent-[#2B4739]" />
                Harga di katalog = harga per hari → harga paket = harga × {packageDays}
              </label>
              {/* Koreksi koordinator poin 1 (lanjutan B2) -- "harga per
                  hari × N" mengalikan harga KATALOG SEKARANG, jadi alat
                  yang tidak dicentang (tidak ikut Terapkan) tetap memakai
                  harga lama APA ADANYA -- bukan ikut dikalikan diam-diam. */}
              {priceMeaning === 'per_hari' && activeItems.some((i) => !isApplyChecked(i.id)) && (
                <p className="text-[11px] text-[#6E6853] pl-6">
                  Alat yang tidak dicentang di tabel bawah tetap memakai harga lama (tidak ikut dikalikan {packageDays}).
                </p>
              )}

              {priceMeaning && (
                <>
                  <label className="flex items-center gap-2 text-xs text-[#26302B]">
                    Tarif lewat paket (persen dari harga paket, dibulatkan ke Rp500 terdekat):
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={overPercent}
                      onChange={(e) => setOverPercent(e.target.value)}
                      className="w-16 px-2 py-1 rounded border border-[#DBD5C1] text-[#26302B] font-bold"
                    />
                    %
                  </label>

                  {resetNotice && (
                    <p className="text-[11px] font-semibold text-[#A65C2A]">
                      Jumlah hari paket berubah — pilihan alat direset ke semua tercentang.
                    </p>
                  )}

                  {/* Koreksi koordinator poin 6 -- tombol teks eksplisit
                      (bukan cuma checkbox kepala tabel) supaya aksinya
                      jelas tanpa harus menebak dari simbol centang. */}
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={() => setExcludedItemIds(new Set())} className="text-[11px] font-semibold text-[#2B4739] hover:underline">
                      Pilih semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setExcludedItemIds(new Set(activeItems.map((i) => i.id)))}
                      className="text-[11px] font-semibold text-[#6E6853] hover:underline"
                    >
                      Kosongkan
                    </button>
                  </div>

                  {/* Koreksi koordinator poin 5 -- kotak cari kalau alat
                      aktif >5, dengan angka "tercentang di luar hasil
                      cari" supaya tidak terasa ada yang hilang diam-diam. */}
                  {activeItems.length > 5 && (
                    <div className="space-y-1">
                      <input
                        type="text"
                        value={applySearchQuery}
                        onChange={(e) => setApplySearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.preventDefault();
                        }}
                        placeholder="Cari alat (nama/kode)..."
                        aria-label="Cari alat di pratinjau Terapkan harga paket"
                        className="w-full px-2 py-1.5 rounded-lg border border-[#DBD5C1] text-[#26302B] text-base"
                      />
                      {checkedOutsideSearchCount > 0 && (
                        <p className="text-[11px] text-[#6E6853]">{checkedOutsideSearchCount} alat tercentang di luar hasil cari ini.</p>
                      )}
                    </div>
                  )}

                  <div className="rounded-lg border border-[#DBD5C1] overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="bg-[#F1EEE2] text-left">
                          <th className="p-1.5"></th>
                          <th className="p-1.5">Alat</th>
                          <th className="p-1.5 text-right">Harga paket lama</th>
                          <th className="p-1.5 text-right">Harga paket baru</th>
                          <th className="p-1.5 text-right">Tarif lewat paket</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleApplyRows.map(({ item, packagePrice, overRate }) => {
                          const checked = isApplyChecked(item.id);
                          return (
                            <tr key={item.id} className={`border-t border-[#E6E1D2] ${checked ? '' : 'opacity-50'}`}>
                              <td className="p-1.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleApplyItem(item.id)}
                                  className="accent-[#2B4739]"
                                  aria-label={`Terapkan ke ${item.name}`}
                                />
                              </td>
                              <td className="p-1.5">
                                {item.name}
                                {formatItemDetails(item.variant, item.size, item.color) && (
                                  <span className="block text-[10px] text-[#6E6853]">
                                    {formatItemDetails(item.variant, item.size, item.color)}
                                  </span>
                                )}
                              </td>
                              {checked ? (
                                <>
                                  <td className="p-1.5 text-right text-[#6E6853]">{formatIDR(item.price_per_day)}</td>
                                  <td className="p-1.5 text-right font-bold">{formatIDR(packagePrice)}</td>
                                  <td className="p-1.5 text-right">{formatIDR(overRate)}/hari</td>
                                </>
                              ) : (
                                <td colSpan={3} className="p-1.5 text-right text-[#6E6853] italic">
                                  tidak diubah
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-[#6E6853]">
                    Paket Alat (bundle) dengan harga sendiri TIDAK ikut — atur manual di tab Paket. Bundle yang
                    harganya mengikuti alat otomatis ikut.
                  </p>
                  {priceApplyError && <p className="text-[11px] text-[#A8412E]">{priceApplyError}</p>}
                  {priceApplied && <p className="text-[11px] font-semibold text-[#2B4739]">Diterapkan ke {priceAppliedCount} alat.</p>}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={priceApplying || activeItems.filter((i) => isApplyChecked(i.id)).length === 0}
                      onClick={handleApplyPackagePricing}
                      className="px-3 py-1.5 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs disabled:opacity-60"
                    >
                      {priceApplying ? 'Menerapkan...' : `Terapkan ke Alat Tercentang (${activeItems.filter((i) => isApplyChecked(i.id)).length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPriceHelper(false);
                        setPriceMeaning(null);
                        setExcludedItemIds(new Set());
                        setApplySearchQuery('');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DBD5C1] text-[#6E6853] text-xs"
                    >
                      Batalkan
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-[#26302B] pt-1">
            <input type="checkbox" checked={applyDenda} onChange={(e) => setApplyDenda(e.target.checked)} className="accent-[#2B4739]" />
            Terapkan: Cara hitung denda Per hari (24 jam) — telat 1 hari = tarif lewat paket
          </label>
        </div>
      )}

      {error && <p className="text-xs font-semibold text-[#A8412E]">{error}</p>}

      <div className="flex items-center gap-3 pt-1 border-t border-[#E6E1D2]">
        <button
          type="button"
          disabled={!pendingOption || saving}
          onClick={() => handleSave()}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-sm shadow-sm transition disabled:opacity-60"
        >
          <Check className="w-4 h-4" />
          {saving ? 'Menyimpan...' : 'Simpan Skema'}
        </button>
        {saved && <span className="text-xs font-semibold text-[#2B4739]">Tersimpan.</span>}
        {/* Brief denda Rp0 Bagian B (30 Nov 2026): setelah Simpan skema
            Paket tanpa pernah menekan Terapkan (atau sebaliknya) di SESI
            INI, ingatkan yang satunya belum dilakukan -- non-blocking,
            murni pengingat sesi (bukan status tersimpan, makanya tidak
            dibaca dari `business`/reload seperti banner Rp0 di atas). */}
        {saved && pendingOption?.kind === 'paket' && !hasAppliedThisSession && (
          <span className="text-[11px] font-semibold text-[#A65C2A]">
            Skema tersimpan — jangan lupa "Terapkan harga paket" juga kalau katalog belum diperbarui.
          </span>
        )}
        {hasAppliedThisSession && !saved && !pendingMatchesSaved && (
          <span className="text-[11px] font-semibold text-[#A65C2A]">
            Harga diterapkan — jangan lupa tekan "Simpan Skema" juga supaya skema Paket tersimpan.
          </span>
        )}
        {onSkip && (
          <button type="button" onClick={onSkip} className="text-xs font-semibold text-[#6E6853] hover:underline ml-auto">
            Lewati
          </button>
        )}
      </div>
      <p className="text-[11px] text-[#6E6853]">
        Setelan sekarang: <strong>{labelForOption(currentOption)}</strong>
      </p>
    </div>
  );
}
