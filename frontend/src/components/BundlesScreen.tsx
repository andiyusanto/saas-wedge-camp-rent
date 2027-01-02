import { useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Package, Plus, X, Power, Upload, Search } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { ImagePreviewModal } from './ImagePreviewModal';
import { useItems } from '../hooks/useItems';
import { useBundles } from '../hooks/useBundles';
import type { Bundle, BundleComponentInput, BundleInput } from '../hooks/useBundles';
import { formatIDR, resolveBundleOwnTiers, tierColumnStatusText, computePackageTierRates, computeItemRentalPrice } from '../utils/formatters';
import { resolveBundleImageUrl } from '../utils/bundleImage';
import type { TierColumnKey } from '../utils/formatters';
import { resizeImageToDataUrl } from '../utils/imageResize';
import { apiFetch } from '../lib/api';
import { matchesSearchQuery } from '../utils/search';
import { MoneyInput } from './MoneyInput';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import { numberToCanonicalDigits } from '../utils/money';

// Paket Alat Tahap 1 (brief 15 Nov 2026, migration 064) — Katalog Paket.
// **Keputusan Andi 15 Nov 2026** (revisi dari rencana awal "owner-only"):
// paket mengikuti pola ITEMS (migration 044) -- member (karyawan) BOLEH
// membuat/mengubah/menonaktifkan paket, bukan cuma owner. Satu-satunya
// gerbang yang relevan adalah `writable` (rencana langganan hanya-baca),
// pola sama `ItemsScreen.tsx` -- tombol di sini TIDAK digerbang `role`.
// Dirender sebagai sub-tab di dalam ItemsScreen.tsx (lihat tab
// "Alat"/"Paket" di sana), bukan screen/route terpisah -- paket adalah
// fitur sekunder terhadap katalog alat, sesuai "progressive disclosure"
// (CLAUDE.md bagian 5).

function emptyBundleInput(): BundleInput {
  return {
    name: '',
    image_url: null,
    description: null,
    category: null,
    pricing_mode: 'ikuti_alat',
    price_per_day: null,
    day2_rate: null,
    day3_rate: null,
    day4_rate: null,
    day5_rate: null,
    extra_day_rate: null,
    discount_type: null,
    discount_value: null,
    components: [],
  };
}

function BundleFormModal({
  businessId,
  session,
  initial,
  minRentalDays = null,
  maxRentalDays = null,
  onClose,
  onSaved,
}: {
  businessId: string;
  session: Session;
  initial: Bundle | 'new';
  minRentalDays?: number | null;
  maxRentalDays?: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { items } = useItems(businessId);
  const { addBundle, updateBundle } = useBundles(businessId);
  const isNew = initial === 'new';
  const [uploadingImage, setUploadingImage] = useState(false);
  // Tombol "Paket N hari" + pratinjau Total N hari (E#33, Januari 2027) --
  // reuse computePackageTierRates() yang sama dengan ItemsScreen.tsx,
  // murni tampilan form, tidak mengubah rumus harga sama sekali.
  const [templateOverRate, setTemplateOverRate] = useState('');

  const [form, setForm] = useState<BundleInput>(() =>
    isNew
      ? emptyBundleInput()
      : {
          name: initial.name,
          image_url: initial.image_url,
          description: initial.description,
          category: initial.category,
          pricing_mode: initial.pricing_mode,
          price_per_day: initial.price_per_day,
          day2_rate: initial.day2_rate,
          day3_rate: initial.day3_rate,
          day4_rate: initial.day4_rate,
          day5_rate: initial.day5_rate,
          extra_day_rate: initial.extra_day_rate,
          discount_type: initial.discount_type,
          discount_value: initial.discount_value,
          components: initial.bundle_items.map((bi) => ({ item_id: bi.item_id, quantity: bi.quantity })),
        },
  );
  const [itemSearch, setItemSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Koreksi koordinator (brief cari-paket-barang-jual 30 Nov 2026,
  // disetujui Andi): matchesSearchQuery (AND-per-token), lihat
  // utils/search.ts. Diperluas ikut variant/size/color (brief 24 Des 2026,
  // lanjutan Kalender varian/ukuran/warna) -- sebelumnya cuma nama.
  const filteredItems = useMemo(() => {
    return items.filter((i) => matchesSearchQuery([i.name, i.variant, i.size, i.color], itemSearch));
  }, [items, itemSearch]);

  function componentQty(itemId: string): number {
    return form.components.find((c) => c.item_id === itemId)?.quantity ?? 0;
  }

  function setComponentQty(itemId: string, quantity: number) {
    setForm((prev) => {
      const components: BundleComponentInput[] = prev.components.filter((c) => c.item_id !== itemId);
      if (quantity > 0) components.push({ item_id: itemId, quantity });
      return { ...prev, components };
    });
  }

  // Pratinjau "Total N hari" + peringatan skema Paket (E#33, keputusan
  // research/keputusan/2026-12-18-form-paket-harga-sendiri-januari.md)
  // -- N pakai min_rental_days usaha kalau ada (itu "paket resmi"-nya),
  // selain itu tampilkan 1-3 hari supaya vendor tetap dapat gambaran.
  const previewNs = minRentalDays && minRentalDays >= 1 ? [minRentalDays] : [1, 2, 3];
  const previewRows =
    form.pricing_mode === 'sendiri' && form.price_per_day && form.price_per_day > 0
      ? previewNs.map((n) => ({ n, total: computeItemRentalPrice(resolveBundleOwnTiers(form), n) }))
      : [];

  // Peringatan non-blocking (bukan error, Simpan tetap bisa ditekan) --
  // cuma muncul kalau usaha punya skema Paket tetap (min = max = N) dan
  // Hari 2..N masih kosong (field RAW, bukan hasil resolve -- kosong
  // berarti belum diisi sama sekali, beda dari sengaja diisi 0).
  const packageN =
    minRentalDays && maxRentalDays && minRentalDays === maxRentalDays && minRentalDays >= 2 ? minRentalDays : null;
  const tierFieldByDay: Record<number, keyof BundleInput> = {
    2: 'day2_rate',
    3: 'day3_rate',
    4: 'day4_rate',
    5: 'day5_rate',
  };
  const packageScopeWarning =
    form.pricing_mode === 'sendiri' && packageN
      ? (() => {
          const cappedN = Math.min(packageN, 5);
          const stillEmpty = Array.from({ length: cappedN - 1 }, (_, i) => i + 2).every(
            (day) => form[tierFieldByDay[day]] === null,
          );
          if (!stillEmpty) return null;
          const total = computeItemRentalPrice(resolveBundleOwnTiers(form), packageN);
          return `Hari 2-${packageN} masih ikut ${formatIDR(form.price_per_day ?? 0)}, total ${packageN} hari jadi ${formatIDR(total)}. Isi 0 kalau sudah termasuk paket.`;
        })()
      : null;

  async function handleUploadImage(file: File) {
    setUploadingImage(true);
    setError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      const body = await apiFetch<{ url: string }>(session, '/api/uploads/bundle-image', {
        method: 'POST',
        body: JSON.stringify({ businessId, image: dataUrl }),
      });
      setForm((p) => ({ ...p, image_url: body.url }));
    } catch (err) {
      console.error('BundlesScreen handleUploadImage', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleSubmit() {
    setError(null);
    if (!form.name.trim()) {
      setError('Nama paket wajib diisi.');
      return;
    }
    if (form.pricing_mode === 'sendiri' && !(Number(form.price_per_day) > 0)) {
      setError('Harga Sewa/Hari wajib diisi (lebih dari 0) untuk mode "Harga paket sendiri".');
      return;
    }
    setSaving(true);
    const payload: BundleInput = {
      ...form,
      name: form.name.trim(),
    };
    const result = isNew ? await addBundle(payload) : await updateBundle(initial.id, payload);
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    onSaved();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-lg rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold">{isNew ? 'Tambah Paket Baru' : `Ubah Paket ${initial.name}`}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm">
          {error && <p className="text-[#A8412E] font-semibold bg-[#A8412E]/10 p-2.5 rounded-lg">{error}</p>}

          <div>
            <label className="block font-bold text-[#26302B] mb-1">Nama Paket</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="mis. Paket Tektok"
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
          </div>

          <div>
            <label className="block font-bold text-[#26302B] mb-1">Deskripsi singkat (opsional)</label>
            <input
              type="text"
              value={form.description ?? ''}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value || null }))}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
          </div>

          <div>
            <label className="block font-bold text-[#26302B] mb-1">Foto Paket (opsional)</label>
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
            <p className="text-[11px] text-[#6E6853] mt-1">
              Kosongkan kalau tidak ada — Etalase otomatis memakai foto komponen pertama paket ini. Tips: foto semua
              isi paket dalam satu frame (ditata di lantai/alas) supaya pelanggan langsung tahu isinya.
            </p>
          </div>

          <div className="space-y-2 bg-[#F1EEE2] p-3 rounded-xl border border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B]">Isi Paket (minimal 2 alat, atau 1 alat jumlah ≥2)</h3>
            <input
              type="text"
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder="Cari alat..."
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {filteredItems.map((item) => {
                const qty = componentQty(item.id);
                return (
                  <div key={item.id} className="flex items-center justify-between p-2 rounded-lg bg-white border border-[#DBD5C1]">
                    <label className="flex-1 min-w-0 pr-2 flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={qty > 0}
                        onChange={(e) => setComponentQty(item.id, e.target.checked ? 1 : 0)}
                        className="w-4 h-4 accent-[#2B4739] shrink-0"
                      />
                      {/* Dulu satu <span> truncate membungkus nama+detail --
                          white-space:nowrap ikut diwarisi anak block-nya,
                          jadi detail (variant/size/color) ikut terpotong di
                          360px, bukan cuma nama. Dipisah per baris, masing-
                          masing truncate sendiri (brief 24 Des 2026, lanjutan
                          Kalender). Baris ini sempit (berbagi ruang dengan
                          checkbox+stepper), jadi Warna DIPISAH lagi ke baris
                          ketiga sendiri -- "Varian · Ukuran" + "Warna" gabung
                          tetap bisa terpotong di 360px kalau digabung satu
                          baris (diverifikasi: 171px dibutuhkan vs 124px
                          tersedia di layar ini). */}
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold text-[#26302B] block truncate">{item.name}</span>
                        {(item.variant || item.size) && (
                          <span className="block truncate text-[11px] font-normal text-[#6E6853]">
                            {[item.variant, item.size].filter(Boolean).join(' · ')}
                          </span>
                        )}
                        {item.color && (
                          <span className="block truncate text-[11px] font-normal text-[#6E6853]">{item.color}</span>
                        )}
                      </span>
                    </label>
                    {qty > 0 && (
                      <div className="flex items-center gap-1 bg-[#F1EEE2] rounded-lg p-1 border border-[#DBD5C1] shrink-0">
                        <button type="button" onClick={() => setComponentQty(item.id, Math.max(0, qty - 1))} className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B]">
                          −
                        </button>
                        <span className="w-6 text-center font-bold text-[#26302B]">{qty}</span>
                        <button type="button" onClick={() => setComponentQty(item.id, qty + 1)} className="w-6 h-6 rounded bg-white font-bold hover:bg-[#DBD5C1] text-[#26302B]">
                          +
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 bg-[#F1EEE2] p-3 rounded-xl border border-[#DBD5C1]">
            <h3 className="font-bold text-[#26302B]">Cara Harga Paket</h3>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                checked={form.pricing_mode === 'ikuti_alat'}
                onChange={() => setForm((p) => ({ ...p, pricing_mode: 'ikuti_alat', price_per_day: null, day2_rate: null, day3_rate: null, day4_rate: null, day5_rate: null, extra_day_rate: null }))}
                className="mt-0.5 accent-[#2B4739]"
              />
              <span>
                <span className="font-bold text-[#26302B]">Ikuti harga alat</span>
                <p className="text-[#6E6853]">Total = jumlah tarif tiap alat komponen (otomatis ikut perubahan harga katalog), dengan potongan opsional di bawah.</p>
              </span>
            </label>
            {form.pricing_mode === 'ikuti_alat' && (
              <div className="pl-6 flex items-center gap-2">
                <select
                  value={form.discount_type ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, discount_type: (e.target.value || null) as 'percent' | 'nominal' | null }))}
                  className="px-2 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                >
                  <option value="">Tanpa potongan</option>
                  <option value="percent">Potongan persen</option>
                  <option value="nominal">Potongan per hari (Rp)</option>
                </select>
                {form.discount_type === 'percent' && (
                  <input
                    type="number"
                    min={0}
                    value={form.discount_value ?? ''}
                    onChange={(e) => setForm((p) => ({ ...p, discount_value: e.target.value === '' ? null : Number(e.target.value) }))}
                    placeholder="%"
                    className="w-28 px-2 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B]"
                  />
                )}
                {form.discount_type === 'nominal' && (
                  <MoneyInput
                    value={numberToCanonicalDigits(form.discount_value)}
                    onChange={(digits) => setForm((p) => ({ ...p, discount_value: digits === '' ? null : Number(digits) }))}
                    placeholder="Rp/hari"
                    className="w-28 px-2 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
                  />
                )}
              </div>
            )}

            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                checked={form.pricing_mode === 'sendiri'}
                onChange={() => setForm((p) => ({ ...p, pricing_mode: 'sendiri', discount_type: null, discount_value: null, price_per_day: p.price_per_day ?? 0 }))}
                className="mt-0.5 accent-[#2B4739]"
              />
              <span>
                <span className="font-bold text-[#26302B]">Harga paket sendiri</span>
                <p className="text-[#6E6853]">Nominal tetap per hari, bisa bertingkat (sama seperti harga alat satuan).</p>
              </span>
            </label>
            {form.pricing_mode === 'sendiri' && (
              <>
                {/* Teks disamakan dengan ItemsScreen.tsx (Bagian 2/5 brief
                    Wasup) -- dulu placeholder tiap kolom bilang "kosong =
                    warisi" tapi SELURUH titik baca (NewBookingModal.tsx,
                    bundleBookingRequest.ts, routes/etalase.ts) memperlakukan
                    kosong sebagai Rp0 (bug nyata, 6 paket live terdampak) --
                    sudah diperbaiki lewat resolveBundleOwnTiers(), teks ini
                    sekarang BENAR mencerminkan kode. */}
                <p className="pl-6 text-[10px] text-[#6E6853]">
                  Kosong = ikut tarif hari sebelumnya. 0 = gratis (tidak menambah biaya sewa di hari itu).
                </p>
                <div className="pl-6 grid grid-cols-2 gap-2">
                  {(
                    [
                      ['price_per_day', 'Hari 1', null, null],
                      ['day2_rate', 'Hari 2', 'day2', 'day2_rate'],
                      ['day3_rate', 'Hari 3', 'day3', 'day3_rate'],
                      ['day4_rate', 'Hari 4', 'day4', 'day4_rate'],
                      ['day5_rate', 'Hari 5', 'day5', 'day5_rate'],
                      ['extra_day_rate', 'Hari 6+', 'extra', 'extra_day_rate'],
                    ] as const
                  ).map(([key, label, statusKey, resolvedKey]) => {
                    // Status pendek (Bagian 2/5) -- packageDetection
                    // SENGAJA null (paket "sendiri" tidak melalui deteksi
                    // pola paket alat satuan sama sekali di jalur manapun)
                    // -- 0 eksplisit selalu "Gratis", tidak pernah
                    // "Termasuk paket" di sini (dikonfirmasi koordinator).
                    const resolved = resolveBundleOwnTiers(form);
                    const resolvedValue = resolvedKey ? resolved[resolvedKey] : null;
                    const statusText =
                      statusKey && resolvedValue !== null
                        ? tierColumnStatusText(statusKey as TierColumnKey, form[key], resolvedValue, null)
                        : null;
                    const statusId = `bundle-tier-status-${key}`;
                    return (
                      <div key={key}>
                        <label className="block text-[10px] text-[#6E6853] font-semibold" htmlFor={`bundle-tier-input-${key}`}>
                          {label}
                        </label>
                        <MoneyInput
                          id={`bundle-tier-input-${key}`}
                          value={numberToCanonicalDigits(form[key])}
                          onChange={(digits) => setForm((p) => ({ ...p, [key]: digits === '' ? null : Number(digits) }))}
                          placeholder={key === 'price_per_day' ? 'wajib' : 'kosong = ikut sebelumnya'}
                          aria-describedby={statusText ? statusId : undefined}
                          className="w-full px-2 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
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
                <label className="pl-6 block text-[10px] text-[#6E6853]">
                  Tarif lewat paket (Rp/hari, opsional) — dipakai tombol "Paket N hari" di bawah sebagai tarif Hari
                  6+ dan hari setelah paket kalau pelanggan sewa lebih lama.
                  <MoneyInput
                    value={templateOverRate}
                    onChange={setTemplateOverRate}
                    placeholder="mis. 20000"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
                  />
                </label>
                <div className="pl-6 flex flex-wrap gap-2">
                  {([2, 3, 4, 5] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        const over = Number(templateOverRate.trim() === '' ? '0' : templateOverRate);
                        const tiers = computePackageTierRates(over, n);
                        setForm((p) => ({
                          ...p,
                          day2_rate: tiers.day2_rate,
                          day3_rate: tiers.day3_rate,
                          day4_rate: tiers.day4_rate,
                          day5_rate: tiers.day5_rate,
                          extra_day_rate: tiers.extra_day_rate,
                        }));
                      }}
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#2B4739] hover:bg-[#E8EFEA]"
                    >
                      Paket {n} hari
                    </button>
                  ))}
                </div>
                <p className="pl-6 text-[10px] text-[#6E6853]">
                  Isi "Hari 1" dengan harga paket dan "Tarif lewat paket" di atas (kalau ada), lalu klik salah satu
                  tombol ini — hari ke-2 sampai tombol yang dipilih jadi Rp0 (sudah termasuk paket), hari setelahnya
                  (termasuk "Hari 6+") otomatis terisi tarif lewat paket tadi.
                </p>
                {previewRows.length > 0 && (
                  <div className="pl-6 text-xs text-[#26302B]">
                    {previewRows.map(({ n, total }) => (
                      <p key={n}>
                        Total {n} hari = <strong>{formatIDR(total)}</strong>
                      </p>
                    ))}
                  </div>
                )}
                {packageScopeWarning && (
                  <p className="pl-6 text-[11px] text-[#A65C2A] font-semibold bg-[#FAF0EE] border border-[#A65C2A]/40 rounded-lg px-2.5 py-1.5">
                    {packageScopeWarning}
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        <div className="p-4 border-t border-[#DBD5C1] shrink-0 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2.5 rounded-xl border border-[#DBD5C1] text-[#26302B] font-bold text-xs">
            Batal
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            className="px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-xs disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Paket'}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

export function BundlesScreen({
  businessId,
  session,
  writable = true,
  minRentalDays = null,
  maxRentalDays = null,
}: {
  businessId: string;
  session: Session;
  writable?: boolean;
  // Form Paket "Harga sendiri" (E#33, Januari 2027, keputusan
  // research/keputusan/2026-12-18-form-paket-harga-sendiri-januari.md)
  // -- dipakai BundleFormModal buat pratinjau "Total N hari" dan
  // peringatan kalau skema usaha Paket (min=max=N).
  minRentalDays?: number | null;
  maxRentalDays?: number | null;
}) {
  const { items } = useItems(businessId);
  const { bundles, inactiveBundles, loading, setBundleActive } = useBundles(businessId);
  const [modalBundle, setModalBundle] = useState<Bundle | 'new' | null>(null);
  // Kotak cari paket di Katalog (brief 30 Nov 2026) -- haystack = nama
  // paket + nama komponen (sama aturan NewBookingModal.tsx). Daftar di
  // bawah SUDAH menggabungkan bundles AKTIF + inactiveBundles (ditampilkan
  // sekaligus, bukan disembunyikan per-tab) -- jadi paket nonaktif
  // otomatis ikut tersaring pencariannya juga, konsisten dengan
  // "bagiannya sedang tampil" (koreksi koordinator).
  const [catalogSearch, setCatalogSearch] = useState('');
  // Foto paket di Katalog (brief 2 Jan 2027, lanjutan commit e811fb9) --
  // pola PERSIS ItemsScreen.tsx (64px, ketuk = ImagePreviewModal).
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  function componentSummary(bundle: Bundle): string {
    return bundle.bundle_items.map((bi) => `${items.find((i) => i.id === bi.item_id)?.name ?? '(alat dihapus)'} ×${bi.quantity}`).join(', ');
  }

  function hasDeactivatedComponent(bundle: Bundle): boolean {
    return bundle.bundle_items.some((bi) => !items.some((i) => i.id === bi.item_id));
  }

  const allBundles = [...bundles, ...inactiveBundles];
  const filteredCatalogBundles = allBundles.filter((bundle) =>
    matchesSearchQuery([bundle.name, ...bundle.bundle_items.map((bi) => items.find((i) => i.id === bi.item_id)?.name)], catalogSearch),
  );

  if (loading) return <p className="text-center text-[#6E6853] py-6">Memuat...</p>;

  return (
    <div className="space-y-4">
      {/* Pola SAMA dengan toolbar Alat (ItemsScreen.tsx). */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-[#6E6853]">
          Paket dipecah jadi alat satuan saat transaksi dibuat — stok tetap tersambung ke komponennya, bukan stok sendiri.
        </p>
        <button
          onClick={() => setModalBundle('new')}
          disabled={!writable}
          title={!writable ? 'Masa aktif langganan sudah habis — hubungi Sewalog untuk memperpanjang.' : undefined}
          className="px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-xs shadow-sm transition flex items-center justify-center gap-2 disabled:opacity-50 shrink-0"
        >
          <Plus className="w-4 h-4 text-[#A65C2A]" />
          <span>Tambah Paket</span>
        </button>
      </div>

      {bundles.length === 0 && inactiveBundles.length === 0 && (
        <p className="text-center text-[#6E6853] py-6 italic bg-white/50 rounded-lg border border-dashed border-[#DBD5C1]">
          Belum ada paket. Buat paket (mis. "Paket Tektok") dari gabungan alat yang sudah ada di katalog.
        </p>
      )}

      {allBundles.length > 0 && (
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#6E6853]" />
          <input
            type="text"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
            placeholder="Cari paket (nama, alat komponen)..."
            className="w-full pl-9 pr-8 py-2 text-base rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
          />
          {catalogSearch && (
            <button
              type="button"
              aria-label="Hapus kata kunci pencarian paket"
              onClick={() => setCatalogSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6E6853] hover:text-[#26302B]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
      {allBundles.length > 0 && filteredCatalogBundles.length === 0 && (
        <p className="text-center text-[#6E6853] py-6 italic bg-white/50 rounded-lg border border-dashed border-[#DBD5C1]">
          Tidak ada paket yang cocok.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {filteredCatalogBundles.map((bundle) => {
          const deactivated = !!bundle.deactivated_at;
          const warn = hasDeactivatedComponent(bundle);
          const imageUrl = resolveBundleImageUrl(bundle, items);
          return (
            <div key={bundle.id} className={`p-3 rounded-xl border border-[#DBD5C1] bg-white space-y-1.5 ${deactivated ? 'opacity-60' : ''}`}>
              <div className="flex items-start space-x-3">
                {imageUrl ? (
                  <button type="button" onClick={() => setPreviewImageUrl(imageUrl)} className="shrink-0">
                    <img src={imageUrl} alt={bundle.name} className="w-16 h-16 rounded-xl object-cover border border-[#DBD5C1] bg-[#F1EEE2]" />
                  </button>
                ) : (
                  <div className="w-16 h-16 rounded-xl border border-[#DBD5C1] shrink-0 bg-[#F1EEE2] flex items-center justify-center text-[#6E6853]">
                    <Package className="w-6 h-6" />
                  </div>
                )}
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-[#26302B] truncate">{bundle.name}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button onClick={() => setModalBundle(bundle)} disabled={!writable} className="text-[11px] font-bold text-[#2B4739] disabled:opacity-50">
                        Ubah
                      </button>
                      <button
                        onClick={() => setBundleActive(bundle.id, deactivated)}
                        disabled={!writable}
                        title={deactivated ? 'Aktifkan' : 'Nonaktifkan'}
                        className="disabled:opacity-50"
                      >
                        <Power className={`w-4 h-4 ${deactivated ? 'text-[#6E6853]' : 'text-[#A8412E]'}`} />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#6E6853]">{componentSummary(bundle)}</p>
                  <p className="text-[11px] text-[#26302B]">
                    {bundle.pricing_mode === 'sendiri' ? (
                      <>Harga sendiri: <strong>{formatIDR(bundle.price_per_day ?? 0)}</strong>/hari</>
                    ) : (
                      <>
                        Ikuti harga alat
                        {bundle.discount_type && bundle.discount_value
                          ? ` − potongan ${bundle.discount_type === 'percent' ? `${bundle.discount_value}%` : formatIDR(bundle.discount_value) + '/hari'}`
                          : ''}
                      </>
                    )}
                  </p>
                  {deactivated && <p className="text-[11px] text-[#6E6853] font-semibold italic">Nonaktif</p>}
                  {!deactivated && warn && (
                    <p className="text-[11px] text-[#A65C2A] font-semibold">Salah satu alat di paket ini sudah nonaktif — paket tidak bisa dipilih di Catat Transaksi.</p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {previewImageUrl && (
        <ImagePreviewModal url={previewImageUrl} alt="Pratinjau foto paket" onClose={() => setPreviewImageUrl(null)} />
      )}

      {modalBundle && (
        <BundleFormModal
          businessId={businessId}
          session={session}
          initial={modalBundle}
          minRentalDays={minRentalDays}
          maxRentalDays={maxRentalDays}
          onClose={() => setModalBundle(null)}
          onSaved={() => setModalBundle(null)}
        />
      )}
    </div>
  );
}
