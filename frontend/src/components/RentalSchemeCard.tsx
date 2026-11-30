import { useState } from 'react';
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
import { computePackageTierRates, formatIDR } from '../utils/formatters';
import type { Item } from '../hooks/useItems';

// Brief denda Rp0 (30 Nov 2026, Bagian B) -- tarif "lewat paket" untuk N
// hari paket adalah day(N+1) (day2..day5), ATAU extra_day_rate kalau
// N>=5. computePackageTierRates() SELALU menyamakan extra_day_rate
// dengan tarif ini apa pun N-nya (lihat formatters.ts) -- helper ini
// cuma membaca kolom yang sesuai, TIDAK mengubah computePackageTierRates
// atau rumus denda sama sekali.
function tierAfterPackageDays(item: Item, days: number): number {
  if (days <= 1) return item.day2_rate;
  if (days === 2) return item.day3_rate;
  if (days === 3) return item.day4_rate;
  if (days === 4) return item.day5_rate;
  return item.extra_day_rate;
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
  const [priceAppliedCount, setPriceAppliedCount] = useState(0);
  // Brief denda Rp0 Bagian B2 (30 Nov 2026) -- daftar alat kena Rp0
  // ditampilkan terlipat (collapsed) secara default, murni UI (TIDAK
  // disimpan/di-reset per reload -- banner peringatannya SENDIRI tetap
  // selalu tampil tiap kali, karena dihitung LANGSUNG dari data tiap
  // render, bukan dari state ini).
  const [showZeroTarifList, setShowZeroTarifList] = useState(false);
  // B2: centang per alat di pratinjau "Terapkan harga paket" -- default
  // SEMUA tercentang (perilaku lama = terapkan ke semua), owner boleh
  // uncheck alat tertentu sebelum menekan Terapkan.
  const [applyItemIds, setApplyItemIds] = useState<Set<string> | null>(null);

  const { items, refresh: refreshItems } = useItems(businessId);
  const activeItems = items.filter((i) => !i.deactivated_at);

  const packageDaysSaved = currentOption.kind === 'paket' ? currentOption.days : null;
  const zeroTarifItems =
    packageDaysSaved !== null ? activeItems.filter((i) => tierAfterPackageDays(i, packageDaysSaved) === 0) : [];
  const showZeroTarifWarning =
    packageDaysSaved !== null &&
    business.late_fee_mode !== 'tanpa_denda' &&
    business.late_fee_mode !== 'per_jam' &&
    zeroTarifItems.length > 0;

  function buildOption(): RentalSchemeOption | null {
    if (selected === 'per_hari') return { kind: 'per_hari' };
    if (selected === 'per_malam') return { kind: 'per_malam' };
    if (selected === 'paket') return { kind: 'paket', days: Math.max(2, packageDays), maxMode: packageMaxMode };
    return null;
  }

  const pendingOption = buildOption();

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

  // B2 (30 Nov 2026) -- centang per alat di pratinjau: default SEMUA
  // tercentang (perilaku lama = terapkan ke semua), dibaca lazy di sini
  // (bukan di useState initializer) supaya selalu ikut `activeItems`
  // terbaru kalau katalog berubah SELAGI pratinjau terbuka.
  function isApplyChecked(itemId: string): boolean {
    return applyItemIds === null ? true : applyItemIds.has(itemId);
  }
  function toggleApplyItem(itemId: string) {
    setApplyItemIds((prev) => {
      const next = new Set(prev ?? activeItems.map((i) => i.id));
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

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
      setPriceApplyError(rpcError.message);
      return;
    }
    setPriceApplied(true);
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
      {showZeroTarifWarning && (
        <div className="p-2.5 rounded-xl bg-[#FAF0EE] border border-[#A65C2A]/40 space-y-1.5">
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
            <ul className="text-[11px] text-[#6E6853] list-disc pl-4 space-y-0.5">
              {zeroTarifItems.map((i) => (
                <li key={i.id}>{i.name}</li>
              ))}
            </ul>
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

                  <div className="rounded-lg border border-[#DBD5C1] overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="bg-[#F1EEE2] text-left">
                          <th className="p-1.5">
                            <input
                              type="checkbox"
                              checked={activeItems.length > 0 && activeItems.every((i) => isApplyChecked(i.id))}
                              onChange={(e) => setApplyItemIds(e.target.checked ? null : new Set())}
                              className="accent-[#2B4739]"
                              aria-label="Pilih semua alat"
                            />
                          </th>
                          <th className="p-1.5">Alat</th>
                          <th className="p-1.5 text-right">Harga paket lama</th>
                          <th className="p-1.5 text-right">Harga paket baru</th>
                          <th className="p-1.5 text-right">Tarif lewat paket</th>
                        </tr>
                      </thead>
                      <tbody>
                        {previewRows().map(({ item, packagePrice, overRate }) => (
                          <tr key={item.id} className="border-t border-[#E6E1D2]">
                            <td className="p-1.5">
                              <input
                                type="checkbox"
                                checked={isApplyChecked(item.id)}
                                onChange={() => toggleApplyItem(item.id)}
                                className="accent-[#2B4739]"
                                aria-label={`Terapkan ke ${item.name}`}
                              />
                            </td>
                            <td className="p-1.5">{item.name}</td>
                            <td className="p-1.5 text-right text-[#6E6853]">{formatIDR(item.price_per_day)}</td>
                            <td className="p-1.5 text-right font-bold">{formatIDR(packagePrice)}</td>
                            <td className="p-1.5 text-right">{formatIDR(overRate)}/hari</td>
                          </tr>
                        ))}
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
                        setApplyItemIds(null);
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
          {saving ? 'Menyimpan...' : 'Simpan'}
        </button>
        {saved && <span className="text-xs font-semibold text-[#2B4739]">Tersimpan.</span>}
        {/* Brief denda Rp0 Bagian B (30 Nov 2026): setelah Simpan skema
            Paket tanpa pernah menekan Terapkan (atau sebaliknya) di SESI
            INI, ingatkan yang satunya belum dilakukan -- non-blocking,
            murni pengingat sesi (bukan status tersimpan, makanya tidak
            dibaca dari `business`/reload seperti banner Rp0 di atas). */}
        {saved && pendingOption?.kind === 'paket' && !priceApplied && (
          <span className="text-[11px] font-semibold text-[#A65C2A]">
            Skema tersimpan — jangan lupa "Terapkan harga paket" juga kalau katalog belum diperbarui.
          </span>
        )}
        {priceApplied && !saved && (
          <span className="text-[11px] font-semibold text-[#A65C2A]">
            Harga diterapkan — jangan lupa tekan "Simpan" juga supaya skema Paket tersimpan.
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
