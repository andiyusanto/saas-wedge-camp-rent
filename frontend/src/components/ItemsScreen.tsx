import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Package, Plus, Edit2, Search, Trash2, X, Upload, FileSpreadsheet } from 'lucide-react';
import { useItems } from '../hooks/useItems';
import type { Item, ItemInput } from '../hooks/useItems';
import { useTeam } from '../hooks/useTeam';
import { apiFetch } from '../lib/api';
import {
  formatDateIndo,
  formatIDR,
  computeItemRentalPrice,
  computePackageTierRates,
  detectPackageDaysFromTiers,
  tierAfterPackageDays,
  toDateStrInTz,
  buildTierAnomalyMessage,
  tierColumnStatusText,
} from '../utils/formatters';
import { resizeImageToDataUrl } from '../utils/imageResize';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import { matchesSearchQuery } from '../utils/search';
import { ScrollableRow } from './ScrollableRow';
import { MoneyInput } from './MoneyInput';
import { numberToCanonicalDigits } from '../utils/money';
import { SelectOrAddField } from './SelectOrAddField';
import { ConfirmModal } from './ConfirmModal';
import { ImportItemsModal } from './ImportItemsModal';
import { ImagePreviewModal } from './ImagePreviewModal';
import { BundlesScreen } from './BundlesScreen';
import { BarangJualScreen } from './BarangJualScreen';

// Diturunkan live dari katalog sendiri, bukan tabel enum/lookup terpisah —
// sama seperti pola setara di Bilbo-Outdoors. Kategori sengaja ikut pola
// ini juga sejak sebelumnya daftar tetap (CATEGORIES) yang sama untuk
// semua vendor — tiap jenis rental (kamping, sepeda, alat event, dsb)
// bisa punya kategori yang beda sama sekali, jadi daftar kategori juga
// diturunkan per-business dari katalog sendiri, bukan hardcode.
function getDistinctValues(items: Item[], field: 'category' | 'variant' | 'size' | 'color'): string[] {
  const values = new Set(items.map((i) => i[field]).filter((v): v is string => !!v));
  return [...values].sort((a, b) => a.localeCompare(b));
}

// Pola sama `roundToNearest500()` di RentalSchemeCard.tsx -- sengaja
// disalin lokal (bukan diimpor), angka ini cuma SARAN cepat tombol "Isi
// 50%", bukan bagian dari computePackageTierRates/rumus denda yang
// brief eksplisit minta TIDAK diubah.
function roundToNearest500Local(value: number): number {
  return Math.round(value / 500) * 500;
}

const EMPTY_FORM: ItemInput = {
  code: '',
  name: '',
  category: '',
  variant: '',
  size: '',
  color: '',
  total_units: 5,
  price_per_day: 25000,
  day2_rate: 25000,
  day3_rate: 25000,
  day4_rate: 25000,
  day5_rate: 25000,
  extra_day_rate: 25000,
  readiness_hours: 0,
  image_url: '',
  description: '',
  condition_note: '',
};

function ItemFormModal({
  initial,
  businessId,
  session,
  categoryOptions,
  variantOptions,
  sizeOptions,
  colorOptions,
  lateFeeMode,
  minRentalDays,
  onSave,
  onClose,
}: {
  initial: ItemInput;
  businessId: string;
  session: Session;
  categoryOptions: string[];
  variantOptions: string[];
  sizeOptions: string[];
  colorOptions: string[];
  lateFeeMode: 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';
  minRentalDays: number | null;
  onSave: (input: ItemInput) => Promise<{ error: string | null }>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ItemInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  function set<K extends keyof ItemInput>(key: K, value: ItemInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  // Tingkat harga per-hari (migration 034) — field mentah terpisah dari
  // `form` (string, boleh kosong) supaya "kosong = warisi tingkat
  // sebelumnya" bisa diterapkan SEKALI saat Simpan (resolveTiers di
  // bawah), bukan di tiap render/hitungan — kolom DB tetap wajib terisi
  // penuh (not null), cuma UI-nya yang boleh kosong. Alat baru mulai
  // kosong semua (flat, cukup isi "Sewa /Hari"); alat yang diedit
  // ditampilkan apa adanya (nilai yang benar-benar tersimpan), bukan
  // dikosongkan lagi — supaya tidak terlihat seperti harganya hilang.
  const isNewItem = !initial.name;
  // number|null (BUKAN string) -- koreksi koordinator: menyimpan nilai
  // tingkat sebagai string kanonik yang SUDAH dibulatkan di useState
  // initializer berarti nilai pecahan asli dari DB (mis. hasil alokasi
  // harga paket) ditulis ulang jadi bilangan bulat begitu form dibuka,
  // WALAU field itu tidak pernah disentuh user -- payload "edit tanpa
  // ubah" jadi tidak identik. Dengan number|null, MoneyInput cuma dipakai
  // untuk TAMPILAN (numberToCanonicalDigits di titik render) -- nilai
  // asli dari DB tetap persis sampai user benar-benar mengetik.
  const [tierRaw, setTierRaw] = useState<{
    day2: number | null;
    day3: number | null;
    day4: number | null;
    day5: number | null;
    extra: number | null;
  }>(() => ({
    day2: isNewItem ? null : initial.day2_rate,
    day3: isNewItem ? null : initial.day3_rate,
    day4: isNewItem ? null : initial.day4_rate,
    day5: isNewItem ? null : initial.day5_rate,
    extra: isNewItem ? null : initial.extra_day_rate,
  }));
  // Input "tarif lewat paket" dipakai tombol "Paket N hari" di bawah —
  // field terpisah, bukan field tier langsung, supaya satu angka bisa
  // sekaligus mengisi day(N+1)..day5 DAN extra_day_rate (lihat komentar
  // di tombolnya untuk kenapa ini wajib diisi eksplisit, bukan kosong).
  const [templateOverRate, setTemplateOverRate] = useState('');
  const [tiersExpanded, setTiersExpanded] = useState(
    !isNewItem &&
      (initial.day2_rate !== initial.price_per_day ||
        initial.day3_rate !== initial.price_per_day ||
        initial.day4_rate !== initial.price_per_day ||
        initial.day5_rate !== initial.price_per_day ||
        initial.extra_day_rate !== initial.price_per_day),
  );

  function resolveTier(raw: number | null, previousResolved: number): number {
    if (raw === null) return previousResolved;
    return Number.isFinite(raw) ? raw : previousResolved;
  }

  function resolveTiers() {
    const day1 = Number(form.price_per_day) || 0;
    const day2 = resolveTier(tierRaw.day2, day1);
    const day3 = resolveTier(tierRaw.day3, day2);
    const day4 = resolveTier(tierRaw.day4, day3);
    const day5 = resolveTier(tierRaw.day5, day4);
    const extra = resolveTier(tierRaw.extra, day5);
    return { day2_rate: day2, day3_rate: day3, day4_rate: day4, day5_rate: day5, extra_day_rate: extra };
  }

  const resolvedTiers = resolveTiers();
  const fullResolvedTiers = {
    price_per_day: Number(form.price_per_day) || 0,
    day2_rate: resolvedTiers.day2_rate,
    day3_rate: resolvedTiers.day3_rate,
    day4_rate: resolvedTiers.day4_rate,
    day5_rate: resolvedTiers.day5_rate,
    extra_day_rate: resolvedTiers.extra_day_rate,
  };
  const previewTotal = computeItemRentalPrice(fullResolvedTiers, 3);

  // Denda Rp0 (brief 30 Nov 2026, Bagian B -- koreksi koordinator poin
  // 1) -- MURNI dari tarif HASIL (fullResolvedTiers), BUKAN dari
  // templateOverRate (yang selalu kosong saat form baru dibuka,
  // menyebabkan peringatan salah muncul di SETIAP alat termasuk yang
  // flat/bertingkat normal). Dihormati mode tanpa_denda/per_jam --
  // denda tidak relevan sama sekali di kedua mode itu.
  const packageDetection = detectPackageDaysFromTiers(fullResolvedTiers, minRentalDays);
  const tierAfterPackage = packageDetection !== null ? tierAfterPackageDays(fullResolvedTiers, packageDetection.days) : null;
  const showZeroDendaWarning =
    packageDetection !== null && tierAfterPackage === 0 && lateFeeMode !== 'tanpa_denda' && lateFeeMode !== 'per_jam';
  const suggestedOverRate = roundToNearest500Local((Number(form.price_per_day) || 0) / 2);
  // Koreksi koordinator (lanjutan, 30 Nov 2026) poin 2 -- tombol "Isi
  // 50%" cuma AMAN untuk N pasti DAN <=5 (computePackageTierRates cuma
  // menerima 2|3|4|5 -- memaksa N=6/7 ke 5 akan diam-diam membuat hari
  // ke-6/7 yang SEHARUSNYA masih termasuk paket ikut dikenai tarif
  // lewat paket, padahal seharusnya gratis) DAN saran persennya > 0
  // (price_per_day 0 -> saran 50% = 0, tombol jadi tidak berarti apa-apa).
  const canShowIsi50 = packageDetection !== null && packageDetection.certain && packageDetection.days <= 5 && suggestedOverRate > 0;

  // Peringatan tarif tidak wajar (brief Wasup 1 Des 2026, Bagian 2) --
  // SATU kalimat gabungan dari fullResolvedTiers (nilai SUDAH diresolve,
  // kosong tidak dianggap 0). Independen dari showZeroDendaWarning di
  // atas (kondisi beda: itu soal tarif-lewat-paket yang 0, ini soal
  // pola menanjak/di-atas-hari-1/lubang-nol di tingkat harganya sendiri
  // -- bisa tampil BERSAMAAN untuk alat yang sama tanpa saling
  // menumpuk/bertentangan, lihat anomalyMessage ditaruh TERPISAH dan
  // DI ATAS showZeroDendaWarning di render).
  const anomalyMessage = buildTierAnomalyMessage(fullResolvedTiers);

  async function handleUploadImage(file: File) {
    setUploadingImage(true);
    setError(null);

    try {
      const dataUrl = await resizeImageToDataUrl(file);
      const body = await apiFetch<{ url: string }>(session, '/api/uploads/item-image', {
        method: 'POST',
        body: JSON.stringify({ businessId, image: dataUrl }),
      });

      set('image_url', body.url);
    } catch (err) {
      console.error('ItemsScreen handleUploadImage', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Isi nama alat.');
      return;
    }
    if (!(Number(form.price_per_day) >= 0)) {
      setError('Isi Sewa /Hari dengan angka yang valid.');
      return;
    }
    setSubmitting(true);
    setError(null);

    const { error: saveError } = await onSave({
      ...form,
      ...resolveTiers(),
      code: form.code?.trim() || null,
      variant: form.variant?.trim() || null,
      size: form.size?.trim() || null,
      color: form.color?.trim() || null,
      image_url: form.image_url?.trim() || null,
      description: form.description?.trim() || null,
      condition_note: form.condition_note?.trim() || null,
    });

    setSubmitting(false);
    if (saveError) {
      setError(saveError);
      return;
    }
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-[#FBFAF4] w-full max-w-lg rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto flex flex-col">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between">
          <h3 className="font-bold text-base">{initial.name ? 'Edit Peralatan Katalog' : 'Tambah Peralatan Baru'}</h3>
          <button onClick={onClose} className="text-white hover:opacity-80">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs sm:text-sm overflow-y-auto">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#26302B] mb-1">Kode Alat</label>
              <input
                type="text"
                placeholder="TND-04"
                value={form.code ?? ''}
                onChange={(e) => set('code', e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
              />
            </div>
            <SelectOrAddField
              label="Kategori"
              value={form.category ?? ''}
              options={categoryOptions}
              onChange={(v) => set('category', v)}
              addButtonLabel="Tambah Kategori Baru"
              newInputPlaceholder="Contoh: Tenda"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <SelectOrAddField
              label="Varian"
              value={form.variant ?? ''}
              options={variantOptions}
              onChange={(v) => set('variant', v)}
              addButtonLabel="Tambah Varian Baru"
              newInputPlaceholder="Contoh: Reguler"
            />
            <SelectOrAddField
              label="Ukuran"
              value={form.size ?? ''}
              options={sizeOptions}
              onChange={(v) => set('size', v)}
              addButtonLabel="Tambah Ukuran Baru"
              newInputPlaceholder="Contoh: L"
            />
            <SelectOrAddField
              label="Warna"
              value={form.color ?? ''}
              options={colorOptions}
              onChange={(v) => set('color', v)}
              addButtonLabel="Tambah Warna Baru"
              newInputPlaceholder="Contoh: Hijau Army"
            />
          </div>

          <div>
            <label className="block font-semibold text-[#26302B] mb-1">Nama Alat *</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#26302B] mb-1">Total Stok *</label>
              <input
                type="number"
                required
                min={1}
                value={form.total_units}
                onChange={(e) => set('total_units', Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-bold"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#26302B] mb-1">Sewa /Hari (Rp) *</label>
              <MoneyInput
                value={numberToCanonicalDigits(form.price_per_day)}
                onChange={(digits) => set('price_per_day', Number(digits || '0'))}
                className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-bold text-base"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#26302B] mb-1">Jeda persiapan (jam)</label>
            <input
              type="number"
              min={0}
              step={1}
              value={form.readiness_hours}
              onChange={(e) => set('readiness_hours', Math.max(0, Number(e.target.value)))}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
            <p className="text-[11px] text-[#6E6853] mt-1">
              Berapa jam alat ini butuh dibersihkan/dicek sebelum siap disewa lagi setelah kembali (mis. lampu/kompor
              cukup beberapa jam, tenda bisa perlu waktu lebih lama). 0 = langsung bisa disewa lagi hari itu juga.
              Dibulatkan ke atas per hari kalender saat dipakai (kurang dari 24 jam tetap memblokir hari itu penuh,
              bukan cuma sebagian).
            </p>
          </div>

          <div className="p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] space-y-2">
            {/* Peringatan tarif tidak wajar (Bagian 2) -- DILUAR
                ternary tiersExpanded dengan SENGAJA (koreksi koordinator
                1 Des 2026 poin 2): harus tetap kelihatan WALAU bagian
                "Harga per hari" masih tertutup (kartu Katalog mengarahkan
                "buka tiap alat", tapi kalau peringatannya cuma muncul
                SETELAH dibuka, pengguna harus buka dulu tanpa tahu
                kenapa). Tombol "Atur harga per hari" di bawah juga
                berubah teks saat ada anomali supaya jelas ARAHnya. */}
            {anomalyMessage && (
              <p className="text-[11px] text-[#A65C2A] font-semibold bg-[#FAF0EE] border border-[#A65C2A]/40 rounded-lg p-2">
                {anomalyMessage}
              </p>
            )}
            {!tiersExpanded ? (
              <button
                type="button"
                onClick={() => setTiersExpanded(true)}
                className="text-xs font-semibold text-[#2B4739] hover:underline"
              >
                {anomalyMessage ? 'Buka rincian harga per hari →' : 'Atur harga per hari (opsional) →'}
              </button>
            ) : (
              <>
                <p className="font-semibold text-[#26302B]">Harga per hari (opsional)</p>
                {/* Teks diminta Andi 1 Des 2026 (lanjutan brief Wasup) --
                    menegaskan EKSPLISIT bahwa 0 ARTINYA gratis (bukan
                    "belum diisi"), beda dari kosong yang mewarisi. */}
                <p className="text-[11px] text-[#6E6853]">
                  Kosong = ikut tarif hari sebelumnya. 0 = gratis (tidak menambah biaya sewa dan denda di hari itu).
                  Alat dengan harga tetap cukup isi "Sewa /Hari" di atas saja, biarkan semua ini kosong.
                </p>
                <label className="block text-[11px] text-[#6E6853]">
                  Tarif lewat paket (Rp/hari, opsional) — dipakai kalau pelanggan sewa lebih lama dari paket. Kalau
                  diisi lewat tombol "Paket N hari" di bawah, angka ini JUGA jadi tarif hari setelah paket untuk
                  hitung denda telat — kosong/Rp0 di situ berarti denda telat alat ini jadi Rp0 (lihat peringatan di
                  bawah kalau itu terjadi).
                  <MoneyInput
                    value={templateOverRate}
                    onChange={setTemplateOverRate}
                    placeholder="mis. 20000"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
                  />
                </label>
                {/* Brief denda Rp0 (30 Nov 2026, Bagian B -- koreksi
                    koordinator poin 1-3) -- diturunkan dari TARIF HASIL
                    (fullResolvedTiers), BUKAN dari templateOverRate yang
                    selalu kosong saat form dibuka (itu salah: muncul di
                    SETIAP alat termasuk yang flat/bertingkat normal).
                    Cuma tampil kalau pola harga paket SUNGGUHAN terdeteksi
                    (day2=0) DAN tarif hari setelah paket itu juga 0, DAN
                    mode denda bukan tanpa_denda/per_jam. */}
                {showZeroDendaWarning && (
                  <div className="p-2.5 rounded-lg bg-[#FAF0EE] border border-[#A65C2A]/40 space-y-1.5">
                    {packageDetection?.certain ? (
                      packageDetection.days <= 5 ? (
                        <p className="text-[11px] text-[#A65C2A] font-semibold">
                          Denda telat alat ini akan Rp0 (terdeteksi harga paket {packageDetection.days} hari, tarif
                          hari ke-{packageDetection.days + 1} masih Rp0).{' '}
                          {suggestedOverRate > 0
                            ? `Isi tarif lewat paket kalau ingin ada denda otomatis (mis. 50% harga paket = ${formatIDR(suggestedOverRate)}).`
                            : 'Isi "Sewa /Hari" di atas dulu dengan harga paket, baru isi tarif lewat paket kalau ingin ada denda otomatis.'}
                        </p>
                      ) : (
                        // Koreksi koordinator (lanjutan, kedua) -- "isi
                        // kolom Hari ke-2 s/d Hari ke-6 dst manual" JUGA
                        // salah: kolom "Hari ke-6 dst" itu SATU tarif
                        // rata untuk SEMUA hari setelah hari ke-5, jadi
                        // mengisinya supaya hari ke-6/7 ikut paket (Rp0)
                        // otomatis membuat hari ke-8 dst (yang SEHARUSNYA
                        // sudah lewat paket, kena tarif) ikut jadi Rp0
                        // juga -- TIDAK ADA kombinasi isian yang benar
                        // untuk paket >5 hari dengan tarif bertingkat ini.
                        // Tidak diarahkan ke isian apa pun -- cukup ke
                        // Proses Pengembalian (manual, per transaksi).
                        <p className="text-[11px] text-[#A65C2A] font-semibold">
                          Paket lebih dari 5 hari belum bisa punya denda otomatis tanpa mengubah harga paketnya. Isi
                          denda manual saat Proses Pengembalian.
                        </p>
                      )
                    ) : (
                      // Koreksi koordinator (lanjutan) poin 3 -- semua
                      // tingkat 0 TANPA min_rental_days tersimpan (mis.
                      // kasus Jarum Kompas, rental per_malam tanpa skema
                      // Paket formal): N tidak diketahui, JANGAN klaim
                      // "terdeteksi harga paket 5 hari" (presisi palsu).
                      <p className="text-[11px] text-[#A65C2A] font-semibold">
                        Hari ke-2 dan seterusnya Rp0: sewa berapa hari pun harganya sama, dan denda telat juga akan
                        Rp0. Kalau ingin ada denda otomatis, isi kolom Hari ke-2 dst secara manual di atas (tombol
                        Paket tidak relevan di sini karena panjang paketnya tidak diketahui).
                      </p>
                    )}
                    {canShowIsi50 && (
                      <button
                        type="button"
                        onClick={() => {
                          // Koreksi koordinator poin 2 -- langsung terapkan
                          // ke TINGKAT HARGA (bukan cuma templateOverRate,
                          // yang kalau cuma itu yang diisi, tingkat yang
                          // sudah 0 tetap 0 -- alat tetap kena denda Rp0
                          // walau vendor merasa sudah memperbaiki). Dipakai
                          // ULANG computePackageTierRates persis N yang
                          // terdeteksi -- rumus TIDAK berubah.
                          const n = packageDetection!.days as 2 | 3 | 4 | 5;
                          const tiers = computePackageTierRates(suggestedOverRate, n);
                          setTierRaw((prev) => ({
                            ...prev,
                            day2: tiers.day2_rate,
                            day3: tiers.day3_rate,
                            day4: tiers.day4_rate,
                            day5: tiers.day5_rate,
                            extra: tiers.extra_day_rate,
                          }));
                          setTemplateOverRate(numberToCanonicalDigits(suggestedOverRate));
                        }}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white border border-[#A65C2A]/40 text-[#A65C2A] hover:bg-[#FAF0EE]"
                      >
                        Isi 50%
                      </button>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {([2, 3, 4, 5] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        // Template "Paket N hari" (Tahap 1, brief 2026-11) —
                        // tarif hari 1 = harga paket ("Sewa /Hari" di atas,
                        // isi manual), hari 2..N = 0 (sudah termasuk paket).
                        //
                        // Review -c1 (Tahap 1, 10 Nov 2026): hari ke-(N+1)
                        // sampai ke-5 TIDAK boleh dibiarkan kosong — field
                        // kosong mewarisi tingkat SEBELUMNYA (resolveTiers di
                        // atas), yang baru saja diisi '0' oleh template ini,
                        // jadi diam-diam ikut jadi Rp0 (bukan tarif lewat
                        // paket) — menghasilkan hari ke-5 gratis & denda
                        // telat hari pertama Rp0 untuk paket < 5 hari. Harus
                        // diisi EKSPLISIT dengan tarif lewat paket yang sama
                        // dengan extra_day_rate, memutus rantai warisan itu.
                        //
                        // Logikanya diekstrak ke computePackageTierRates()
                        // (brief Pilih Skema Sewa 24 Nov 2026) supaya bisa
                        // dipakai ulang oleh bulk-apply "Skema Sewa Kamu" --
                        // tombol ini cuma memanggilnya, perilaku SAMA PERSIS.
                        const over = Number(templateOverRate.trim() === '' ? '0' : templateOverRate);
                        const tiers = computePackageTierRates(over, n);
                        setTierRaw((prev) => ({
                          ...prev,
                          day2: tiers.day2_rate,
                          day3: tiers.day3_rate,
                          day4: tiers.day4_rate,
                          day5: tiers.day5_rate,
                          extra: tiers.extra_day_rate,
                        }));
                      }}
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] hover:bg-[#E8EFEA]"
                    >
                      Paket {n} hari
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#6E6853]">
                  Isi "Sewa /Hari" di atas dengan harga paket dan "Tarif lewat paket" di atas (kalau ada), lalu klik
                  salah satu tombol ini — hari ke-2 sampai tombol yang dipilih jadi Rp0 (sudah termasuk paket), hari
                  setelahnya (termasuk "Hari ke-6 dst") otomatis terisi tarif lewat paket tadi.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {(
                    [
                      ['day2', 'Hari ke-2'],
                      ['day3', 'Hari ke-3'],
                      ['day4', 'Hari ke-4'],
                      ['day5', 'Hari ke-5'],
                      ['extra', 'Hari ke-6 dst (/hari)'],
                    ] as const
                  ).map(([key, label]) => {
                    // Status pendek di bawah kolom (tambahan Andi 1 Des
                    // 2026) -- resolvedTiers[key sesuai] sudah
                    // memperhitungkan warisan, tierRaw[key] mentah (null
                    // = kosong) membedakan "kosong" dari "diisi 0".
                    const resolvedValue =
                      key === 'day2'
                        ? resolvedTiers.day2_rate
                        : key === 'day3'
                          ? resolvedTiers.day3_rate
                          : key === 'day4'
                            ? resolvedTiers.day4_rate
                            : key === 'day5'
                              ? resolvedTiers.day5_rate
                              : resolvedTiers.extra_day_rate;
                    const statusText = tierColumnStatusText(key, tierRaw[key], resolvedValue, packageDetection);
                    const statusId = `tier-status-${key}`;
                    return (
                      <div key={key}>
                        <label className="block font-semibold text-[#26302B] mb-1" htmlFor={`tier-input-${key}`}>
                          {label}
                        </label>
                        <MoneyInput
                          id={`tier-input-${key}`}
                          value={numberToCanonicalDigits(tierRaw[key])}
                          onChange={(digits) => setTierRaw((prev) => ({ ...prev, [key]: digits === '' ? null : Number(digits) }))}
                          placeholder={formatIDR(
                            key === 'day2'
                              ? Number(form.price_per_day) || 0
                              : key === 'day3'
                                ? resolvedTiers.day2_rate
                                : key === 'day4'
                                  ? resolvedTiers.day3_rate
                                  : key === 'day5'
                                    ? resolvedTiers.day4_rate
                                    : resolvedTiers.day5_rate,
                          )}
                          aria-describedby={statusText ? statusId : undefined}
                          className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
                        />
                        {statusText && (
                          <p id={statusId} className="text-[10px] text-[#6E6853] mt-0.5">
                            {statusText}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="text-[11px] text-[#6E6853]">
                  Contoh: sewa 3 hari = <strong className="text-[#2B4739]">{formatIDR(previewTotal)}</strong>
                </p>
              </>
            )}
          </div>

          <div>
            <label className="block font-semibold text-[#26302B] mb-1">Foto Alat</label>
            <div className="flex items-center gap-2">
              {form.image_url && (
                <img src={form.image_url} alt="Pratinjau" className="h-14 w-14 shrink-0 object-cover rounded-lg border border-[#DBD5C1]" />
              )}
              <label className="flex-1 flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#DBD5C1] px-3 py-2.5 text-xs font-semibold text-[#6E6853] hover:bg-[#F1EEE2] cursor-pointer transition">
                <Upload className="w-4 h-4" />
                {uploadingImage ? 'Mengunggah...' : 'Upload Gambar'}
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingImage}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadImage(file);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>
            <input
              type="url"
              placeholder="atau tempel URL gambar di sini..."
              value={form.image_url ?? ''}
              onChange={(e) => set('image_url', e.target.value)}
              className="mt-2 w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>

          <div>
            <label className="block font-semibold text-[#26302B] mb-1">Deskripsi Spesifikasi Singkat</label>
            <textarea
              rows={2}
              value={form.description ?? ''}
              onChange={(e) => set('description', e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>

          <div>
            <label className="block font-semibold text-[#26302B] mb-1">Catatan Kondisi</label>
            <input
              type="text"
              placeholder="Contoh: 6 unit kondisi bagus, 2 baru servis"
              value={form.condition_note ?? ''}
              onChange={(e) => set('condition_note', e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
            />
          </div>

          {error && <p className="text-[#A8412E] font-semibold">{error}</p>}

          <div className="pt-3 border-t border-[#DBD5C1] flex items-center justify-end space-x-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B]">
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-[#2B4739] text-white font-bold disabled:opacity-60"
            >
              Simpan Alat
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ItemCard({ item, emailByUserId, onEdit, onDeactivate, onReactivate, onPreviewImage, editDisabled, businessTimezone }: {
  item: Item;
  emailByUserId: Record<string, string>;
  onEdit: () => void;
  onDeactivate?: () => void;
  onReactivate?: () => void;
  onPreviewImage: (url: string) => void;
  // Rencana langganan: "ubah alat" dikunci kalau hanya-baca — RLS
  // (items UPDATE, migration 044) sudah menegakkan ini sungguhan, ini
  // cuma supaya tombolnya tidak kelihatan bisa diklik padahal akan gagal.
  editDisabled?: boolean;
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026).
  businessTimezone?: string | null;
}) {
  const editorEmail = item.updated_by ? emailByUserId[item.updated_by] : null;
  const creatorEmail = item.created_by ? emailByUserId[item.created_by] : null;
  // Penanda kecil (Bagian 2) -- dari tarif TERSIMPAN apa adanya (sudah
  // konkret, tidak ada "kosong" di level DB), bukan dari form terbuka.
  const tierAnomalyMessage = buildTierAnomalyMessage(item);
  return (
    <div className="bg-[#FBFAF4] rounded-2xl p-4 border border-[#DBD5C1] shadow-xs flex flex-col justify-between space-y-3 hover:border-[#2B4739]/60 transition">
      <div>
        <div className="flex items-start space-x-3">
          {item.image_url ? (
            <button type="button" onClick={() => onPreviewImage(item.image_url!)} className="shrink-0">
              <img src={item.image_url} alt={item.name} className="w-16 h-16 rounded-xl object-cover border border-[#DBD5C1] bg-[#F1EEE2]" />
            </button>
          ) : (
            <div className="w-16 h-16 rounded-xl border border-[#DBD5C1] shrink-0 bg-[#F1EEE2] flex items-center justify-center text-[#6E6853]">
              <Package className="w-6 h-6" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {item.code && (
                <span className="px-2 py-0.5 rounded bg-[#2B4739]/10 text-[#2B4739] font-mono text-[11px] font-bold border border-[#2B4739]/20">
                  {item.code}
                </span>
              )}
              {item.category && <span className="text-[10px] text-[#6E6853] font-medium truncate">{item.category}</span>}
              {tierAnomalyMessage && (
                <span
                  title={tierAnomalyMessage}
                  className="px-1.5 py-0.5 rounded bg-[#FAF0EE] text-[#A65C2A] text-[10px] font-bold border border-[#A65C2A]/40"
                >
                  ⚠ Tarif
                </span>
              )}
            </div>
            <h3 className="font-bold text-sm text-[#26302B] mt-1 line-clamp-1">{item.name}</h3>
            {(item.variant || item.size || item.color) && (
              <p className="text-[10px] text-[#6E6853] font-semibold uppercase tracking-wide mt-0.5">
                {[
                  item.variant && `Varian: ${item.variant}`,
                  item.size && `Ukuran: ${item.size}`,
                  item.color && `Warna: ${item.color}`,
                ]
                  .filter(Boolean)
                  .join('   •   ')}
              </p>
            )}
            {item.description && <p className="text-xs text-[#6E6853] line-clamp-2 mt-0.5">{item.description}</p>}
          </div>
        </div>

        <div className="mt-3 p-2.5 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] grid grid-cols-2 gap-2 text-center text-xs">
          <div>
            <p className="text-[10px] text-[#6E6853]">Total Stok</p>
            <p className="font-extrabold text-[#26302B] text-sm">
              {item.total_units} <span className="text-[10px] font-normal">unit</span>
            </p>
          </div>
          <div>
            <p className="text-[10px] text-[#6E6853]">Sewa /Hari</p>
            <p className="font-bold text-[#2B4739] text-xs">{formatIDR(item.price_per_day)}</p>
          </div>
        </div>
        {item.extra_day_rate < item.price_per_day && item.extra_day_rate > 0 && (
          <p className="text-[11px] text-[#6E6853] mt-2">
            Mulai <strong className="text-[#2B4739]">{formatIDR(item.extra_day_rate)}</strong>/hari untuk sewa panjang
          </p>
        )}
        {item.readiness_hours > 0 && (
          <p className="text-[11px] text-[#6E6853] mt-2">
            Jeda persiapan: <strong className="text-[#26302B]">{item.readiness_hours} jam</strong> setelah kembali
          </p>
        )}
        {item.condition_note && <p className="text-[11px] text-[#6E6853] mt-2 italic">{item.condition_note}</p>}
        <p className="text-[10px] text-[#6E6853] mt-2">
          {editorEmail && item.updated_at
            ? `Diperbarui oleh ${editorEmail} · ${formatDateIndo(toDateStrInTz(item.updated_at, businessTimezone), false)}`
            : `Ditambahkan${creatorEmail ? ` oleh ${creatorEmail}` : ''} · ${formatDateIndo(toDateStrInTz(item.created_at, businessTimezone), false)}`}
        </p>
      </div>

      <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#E6E1D2]">
        {onReactivate ? (
          <button
            onClick={onReactivate}
            className="px-3 py-1.5 rounded-lg bg-[#E8EFEA] border border-[#2B4739]/30 text-[#2B4739] text-xs font-semibold transition"
          >
            Aktifkan kembali
          </button>
        ) : (
          <>
            <button
              onClick={onEdit}
              disabled={editDisabled}
              title={editDisabled ? 'Masa aktif langganan sudah habis — hubungi Sewalog untuk memperpanjang.' : undefined}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] hover:bg-[#F1EEE2] text-[#26302B] text-xs font-semibold flex items-center gap-1 transition disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white"
            >
              <Edit2 className="w-3.5 h-3.5 text-[#2B4739]" />
              Edit
            </button>
            {onDeactivate && (
              <button onClick={onDeactivate} className="p-1.5 rounded-lg text-[#A8412E] hover:bg-[#FAF0EE] transition" title="Nonaktifkan">
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function ItemsScreen({
  businessId,
  session,
  role,
  writable = true,
  lateFeeMode,
  minRentalDays,
  maxRentalDays,
  businessTimezone,
}: {
  businessId: string;
  session: Session;
  role: 'owner' | 'karyawan' | null;
  // Rencana langganan — default true supaya pemanggil lama (kalau ada)
  // tidak pecah; App.tsx selalu mengirim nilai sungguhan dari useSubscription.
  writable?: boolean;
  // Brief denda Rp0 Bagian B (30 Nov 2026, koreksi koordinator poin 1) --
  // dibutuhkan ItemFormModal untuk peringatan "Denda telat alat ini akan
  // Rp0": harus dihormati mode tanpa_denda/per_jam (denda tidak relevan
  // sama sekali), dan min_rental_days TERSIMPAN membantu mendeteksi
  // panjang paket (N) lebih presisi daripada menghitung 0 beruntun saja.
  lateFeeMode: 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';
  minRentalDays: number | null;
  // Brief form Paket "Harga sendiri" (E#33, Januari 2027) -- dikirim
  // sampai ke BundlesScreen/BundleFormModal buat pratinjau "Total N hari"
  // dan peringatan skema Paket (min=max=N). Tidak dipakai langsung di sini.
  maxRentalDays: number | null;
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) -- data
  // alat milik rental ini, dipakai menampilkan "Ditambahkan/Diperbarui"
  // di zona RENTAL, bukan WIB/browser.
  businessTimezone?: string | null;
}) {
  const { items, inactiveItems, loading, addItem, updateItem, setItemActive, refresh } = useItems(businessId);
  const { members } = useTeam(session, businessId);
  // Sub-tab "Paket" (brief 15 Nov 2026, migration 064) — paket adalah
  // fitur sekunder terhadap katalog alat (progressive disclosure,
  // CLAUDE.md bagian 5), jadi disembunyikan di bawah tab ini, bukan
  // entri Navbar/App.tsx sendiri.
  const [catalogTab, setCatalogTab] = useState<'alat' | 'paket' | 'barang_jual'>('alat');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Semua');
  const [modalItem, setModalItem] = useState<Item | 'new' | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Item | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  // Buat baris "diperbarui oleh X" di kartu alat — items.updated_by cuma
  // simpan user_id, business_members yang punya email-nya (lihat migration
  // 010; auth.users tidak bisa diquery langsung dari client).
  const emailByUserId = useMemo(
    () => Object.fromEntries(members.map((m) => [m.user_id, m.email])),
    [members],
  );

  const categoryOptions = useMemo(() => getDistinctValues(items, 'category'), [items]);
  const variantOptions = useMemo(() => getDistinctValues(items, 'variant'), [items]);
  const sizeOptions = useMemo(() => getDistinctValues(items, 'size'), [items]);
  const colorOptions = useMemo(() => getDistinctValues(items, 'color'), [items]);

  // Koreksi koordinator (brief cari-paket-barang-jual 30 Nov 2026,
  // disetujui Andi): matchesSearchQuery (AND-per-token, OR antar-field) --
  // field yang dicari dan filter kategori TETAP SAMA seperti sebelumnya,
  // cuma cara mencocokkan kata kuncinya diseragamkan (lihat utils/search.ts,
  // dibuktikan superset dari OR-tunggal-tanpa-trim lama lewat unit test).
  const filtered = items.filter((item) => {
    const matchesCategory = selectedCategory === 'Semua' || item.category === selectedCategory;
    const matchesSearch = matchesSearchQuery([item.name, item.code, item.variant, item.size, item.color], searchQuery);
    return matchesCategory && matchesSearch;
  });

  // Ringkasan jumlah alat dengan tarif tidak wajar (Bagian 2 brief
  // Wasup) -- dari SEMUA alat aktif (bukan cuma `filtered`), supaya
  // ringkasannya tidak berubah-ubah ikut pencarian/filter kategori.
  const tierAnomalyCount = useMemo(
    () => items.filter((item) => buildTierAnomalyMessage(item) !== null).length,
    [items],
  );


  return (
    <div className="space-y-6">
      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
            <Package className="w-5 h-5 text-[#2B4739]" />
            <span>Katalog & Manajemen Stok Peralatan</span>
          </h2>
          <p className="text-xs text-[#6E6853]">Kelola daftar alat kamping, stok fisik toko, dan tarif sewa per hari.</p>
        </div>

        <div className="flex gap-2 pt-2 border-t border-[#E6E1D2]">
          {(['alat', 'paket', 'barang_jual'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setCatalogTab(tab)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                catalogTab === tab ? 'bg-[#2B4739] text-[#FBFAF4] shadow-xs' : 'bg-[#F1EEE2] text-[#26302B] border border-[#DBD5C1] hover:bg-[#E6E1D2]'
              }`}
            >
              {tab === 'alat' ? 'Alat' : tab === 'paket' ? 'Paket' : 'Barang Jual'}
            </button>
          ))}
        </div>

        {catalogTab === 'alat' && (
          <>
            {/* Toolbar: Cari melebar + tombol tambah, baris TERPISAH dari
                kategori di bawahnya (koordinator 17 Nov 2026) -- sebelumnya
                satu baris bersama ScrollableRow kategori, yang wrapper
                luarnya w-full (lihat ScrollableRow.tsx) jadi menyita semua
                ruang flex dan memepet Cari sampai menyempit jadi ikon saja. */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-[#E6E1D2]">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6853]" />
                <input
                  type="text"
                  placeholder="Cari alat (nama, kode)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 text-base rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {role === 'owner' && (
                  <button
                    onClick={() => setIsImportOpen(true)}
                    disabled={!writable}
                    title={!writable ? 'Masa aktif langganan sudah habis — hubungi Sewalog untuk memperpanjang.' : 'Impor banyak alat sekaligus dari file Excel/CSV'}
                    className="flex-1 sm:flex-initial px-3 py-2.5 rounded-xl border border-[#DBD5C1] text-[#26302B] hover:bg-[#F1EEE2] font-bold text-xs shadow-xs transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent basis-1/3 sm:basis-auto"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[#6E6853]" />
                    <span>Impor dari Excel</span>
                  </button>
                )}
                <button
                  onClick={() => setModalItem('new')}
                  disabled={!writable}
                  title={!writable ? 'Masa aktif langganan sudah habis — hubungi Sewalog untuk memperpanjang.' : undefined}
                  className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-xs shadow-sm transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-[#2B4739] basis-2/3 sm:basis-auto"
                >
                  <Plus className="w-4 h-4 text-[#A65C2A]" />
                  <span>Tambah Alat Baru</span>
                </button>
              </div>
            </div>

            <ScrollableRow>
              {['Semua', ...categoryOptions].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-[#2B4739] text-[#FBFAF4] shadow-xs font-bold'
                      : 'bg-[#F1EEE2] text-[#26302B] border border-[#DBD5C1] hover:bg-[#E6E1D2]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </ScrollableRow>
          </>
        )}
      </div>

      {catalogTab === 'alat' && tierAnomalyCount > 0 && (
        <p className="text-xs font-semibold text-[#A65C2A] bg-[#FAF0EE] border border-[#A65C2A]/40 rounded-lg px-3 py-2">
          ⚠ {tierAnomalyCount} alat tarifnya perlu diperiksa — buka tiap alat (penanda "⚠ Tarif" di kartu) untuk rinciannya.
        </p>
      )}

      {catalogTab === 'paket' ? (
        <BundlesScreen businessId={businessId} writable={writable} session={session} minRentalDays={minRentalDays} maxRentalDays={maxRentalDays} />
      ) : catalogTab === 'barang_jual' ? (
        <BarangJualScreen businessId={businessId} writable={writable} session={session} />
      ) : loading ? (
        // Skeleton kartu alat -- perbaikan CLS 0.858 9 Des 2026 (Cloudflare
        // Web Analytics), pola sama CalendarScreen.tsx 8 Des: sebelumnya
        // satu baris teks "Memuat..." tanpa tinggi cadangan, melompat jadi
        // grid kartu penuh begitu data datang.
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse" aria-busy="true" aria-label="Memuat katalog">
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-[#FBFAF4] rounded-2xl p-4 border border-[#DBD5C1] h-40" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-[#FBFAF4] rounded-2xl p-8 border border-[#DBD5C1] text-center text-[#6E6853] text-sm">
          Belum ada alat yang cocok. Tambahkan dulu di atas.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              emailByUserId={emailByUserId}
              onEdit={() => setModalItem(item)}
              onDeactivate={() => setDeactivateTarget(item)}
              onPreviewImage={setPreviewImageUrl}
              editDisabled={!writable}
              businessTimezone={businessTimezone}
            />
          ))}
        </div>
      )}

      {catalogTab === 'alat' && inactiveItems.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-[#6E6853] mb-2">Alat Nonaktif</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 opacity-70">
            {inactiveItems.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                emailByUserId={emailByUserId}
                onEdit={() => {}}
                onReactivate={() => setItemActive(item.id, true)}
                onPreviewImage={setPreviewImageUrl}
                businessTimezone={businessTimezone}
              />
            ))}
          </div>
        </div>
      )}

      {modalItem && (
        <ItemFormModal
          initial={
            modalItem === 'new'
              ? EMPTY_FORM
              : {
                  code: modalItem.code,
                  name: modalItem.name,
                  category: modalItem.category,
                  variant: modalItem.variant,
                  size: modalItem.size,
                  color: modalItem.color,
                  total_units: modalItem.total_units,
                  price_per_day: modalItem.price_per_day,
                  day2_rate: modalItem.day2_rate,
                  day3_rate: modalItem.day3_rate,
                  day4_rate: modalItem.day4_rate,
                  day5_rate: modalItem.day5_rate,
                  extra_day_rate: modalItem.extra_day_rate,
                  readiness_hours: modalItem.readiness_hours,
                  image_url: modalItem.image_url,
                  description: modalItem.description,
                  condition_note: modalItem.condition_note,
                }
          }
          businessId={businessId}
          session={session}
          categoryOptions={categoryOptions}
          variantOptions={variantOptions}
          sizeOptions={sizeOptions}
          colorOptions={colorOptions}
          lateFeeMode={lateFeeMode}
          minRentalDays={minRentalDays}
          onSave={(input) => (modalItem === 'new' ? addItem(input) : updateItem(modalItem.id, input))}
          onClose={() => setModalItem(null)}
        />
      )}

      <ConfirmModal
        isOpen={deactivateTarget !== null}
        title="Nonaktifkan Alat?"
        description={`"${deactivateTarget?.name}" tidak akan muncul lagi di Catat Transaksi. Riwayat transaksi lama yang memakainya tetap utuh.`}
        confirmLabel="Nonaktifkan"
        onConfirm={async () => {
          const { error: err } = await setItemActive(deactivateTarget!.id, false);
          if (err) throw new Error(err);
        }}
        onClose={() => setDeactivateTarget(null)}
      />

      {isImportOpen && (
        <ImportItemsModal
          businessId={businessId}
          session={session}
          onClose={() => setIsImportOpen(false)}
          onImported={refresh}
        />
      )}

      {previewImageUrl && (
        <ImagePreviewModal url={previewImageUrl} alt="Pratinjau foto alat" onClose={() => setPreviewImageUrl(null)} />
      )}
    </div>
  );
}
