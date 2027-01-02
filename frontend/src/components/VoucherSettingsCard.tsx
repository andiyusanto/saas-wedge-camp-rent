import { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';
import type { Business, BusinessUpdateInput } from '../hooks/useBusiness';
import { MoneyInput } from './MoneyInput';
import { numberToCanonicalDigits } from '../utils/money';
import { supabase } from '../lib/supabaseClient';

// Voucher Pelanggan Setia (brief voucher-setia-batas-diskon 3 Des 2026,
// migration 090) -- kartu terpisah di Kelola Usaha, OWNER-ONLY (seluruh
// tab Kelola Usaha sudah digerbang role==='owner' di App.tsx). Default
// nonaktif -- rental lama tidak berubah sama sekali sampai owner
// mengaktifkan ini secara eksplisit. Field selain yang diatur kartu ini
// dikirim APA ADANYA dari `business` (pola RentalSchemeCard.tsx).
export function VoucherSettingsCard({
  business,
  onSave,
}: {
  business: Business;
  onSave: (input: BusinessUpdateInput) => Promise<{ error: string | null }>;
}) {
  const [enabled, setEnabled] = useState(business.voucher_enabled);
  const [everyN, setEveryN] = useState(String(business.voucher_every_n_rentals ?? 5));
  const [minValue, setMinValue] = useState(business.voucher_min_rental_value != null ? numberToCanonicalDigits(business.voucher_min_rental_value) : '');
  const [type, setType] = useState<'nominal' | 'percent' | 'percent_capped'>(business.voucher_type ?? 'nominal');
  const [value, setValue] = useState(business.voucher_value != null ? numberToCanonicalDigits(business.voucher_value) : '');
  const [percentCap, setPercentCap] = useState(business.voucher_percent_cap != null ? numberToCanonicalDigits(business.voucher_percent_cap) : '');
  const [combine, setCombine] = useState(business.voucher_combine_with_member_discount);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // D#26 (2 Jan 2027, migration 105) -- "Perbarui voucher lama" TIDAK
  // otomatis, harus centang eksplisit (opsi a, keputusan Andi 20 Des
  // 2026: research/keputusan/2026-12-20-voucher-setia-perbarui-voucher-
  // lama-januari.md). Jumlah voucher 'tersedia' dipakai buat teks
  // checkbox -- dihitung ulang tiap business.id berubah (bukan tiap
  // ketikan, supaya tidak query berlebihan saat owner masih mengetik).
  const [availableCount, setAvailableCount] = useState<number | null>(null);
  const [updateOldVouchers, setUpdateOldVouchers] = useState(false);
  const [updateResult, setUpdateResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadCount() {
      if (!supabase) return;
      const { count } = await supabase
        .from('customer_vouchers')
        .select('id', { count: 'exact', head: true })
        .eq('business_id', business.id)
        .eq('status', 'tersedia');
      if (!cancelled) setAvailableCount(count ?? 0);
    }
    loadCount();
    return () => {
      cancelled = true;
    };
  }, [business.id]);

  // Setelan yang BERUBAH dibanding tersimpan (brief: checkbox cuma
  // relevan kalau ada yang diubah) -- bandingkan ke 5 field yang
  // kartu ini atur, bukan cuma 3 yang sungguhan di-snapshot per voucher
  // (voucher_min_rental_value/combine dibaca LIVE jadi tidak perlu
  // "dikejar" RPC, tapi tetap bagian dari "setelan berubah" secara
  // keseluruhan, sesuai kalimat brief).
  const settingsChanged =
    type !== (business.voucher_type ?? 'nominal') ||
    Number(value || 0) !== (business.voucher_value ?? 0) ||
    (percentCap.trim() === '' ? null : Number(percentCap)) !== business.voucher_percent_cap ||
    (minValue.trim() === '' ? null : Number(minValue)) !== business.voucher_min_rental_value ||
    combine !== business.voucher_combine_with_member_discount;

  // Checkbox selalu tampil kalau voucher aktif -- dinonaktifkan dengan
  // catatan kenapa kalau belum bisa dipakai (tidak disembunyikan seperti
  // sebelumnya). Perilaku RPC tidak berubah: tetap butuh settingsChanged
  // dan ada voucher tersedia, itu yang sebelumnya menentukan tampil/tidak.
  const canUpdateOldVouchers = settingsChanged && !!availableCount;
  const updateOldVouchersDisabledReason =
    availableCount == null
      ? 'Memuat jumlah voucher...'
      : !settingsChanged
        ? 'Ubah bentuk, persen, atau batas voucher dulu untuk memperbarui voucher lama.'
        : 'Belum ada voucher yang belum dipakai.';

  async function handleSave() {
    setError(null);
    setUpdateResult(null);
    const everyNNum = Number(everyN);
    if (enabled) {
      if (!Number.isInteger(everyNNum) || everyNNum < 1) {
        setError('Setiap N sewa wajib bilangan bulat, minimal 1.');
        return;
      }
      const valueNum = value.trim() === '' ? null : Number(value);
      if (valueNum == null || !(valueNum > 0)) {
        setError('Nilai voucher wajib diisi (lebih dari 0).');
        return;
      }
      if (type === 'percent_capped' && (percentCap.trim() === '' || !(Number(percentCap) > 0))) {
        setError('Batas maksimal Rp wajib diisi untuk bentuk "Persen dengan batas maksimal".');
        return;
      }
    }
    setSaving(true);
    setSaved(false);
    const { error: err } = await onSave({
      name: business.name,
      owner_name: business.owner_name,
      phone: business.phone,
      address: business.address,
      regency_id: business.regency_id,
      district_id: business.district_id,
      late_tolerance_hours: business.late_tolerance_hours,
      logo_url: business.logo_url,
      rental_day_mode: business.rental_day_mode,
      duration_label_style: business.duration_label_style,
      timezone: business.timezone,
      min_rental_days: business.min_rental_days,
      max_rental_days: business.max_rental_days,
      reschedule_deadline_days: business.reschedule_deadline_days,
      return_deadline_time: business.return_deadline_time,
      return_deadline_next_day: business.return_deadline_next_day,
      late_fee_mode: business.late_fee_mode,
      late_fee_per_hour: business.late_fee_per_hour,
      late_fee_per_hour_cap_enabled: business.late_fee_per_hour_cap_enabled,
      late_fee_custom_tiers: business.late_fee_custom_tiers,
      // Field yang SUNGGUHAN diatur kartu ini.
      voucher_enabled: enabled,
      voucher_every_n_rentals: enabled ? everyNNum : business.voucher_every_n_rentals,
      voucher_min_rental_value: minValue.trim() === '' ? null : Number(minValue),
      voucher_type: enabled ? type : business.voucher_type,
      voucher_value: enabled ? Number(value) : business.voucher_value,
      voucher_percent_cap: type === 'percent_capped' && percentCap.trim() !== '' ? Number(percentCap) : null,
      voucher_combine_with_member_discount: combine,
      // Kartu ini tidak pernah mengatur catatan struk (lihat BusinessInfoSection.tsx) -- apa adanya.
      receipt_footer_note: business.receipt_footer_note,
    });
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);

    if (updateOldVouchers && enabled && canUpdateOldVouchers && supabase) {
      const { data, error: rpcErr } = await supabase.rpc('update_available_vouchers_to_current_settings', {
        p_business_id: business.id,
      });
      if (rpcErr) {
        setUpdateResult({ ok: false, message: `Voucher lama tidak ikut diperbarui: ${rpcErr.message}` });
      } else {
        const n = typeof data === 'number' ? data : 0;
        setUpdateResult({ ok: true, message: `${n} voucher lama ikut diperbarui ke setelan baru.` });
      }
      setUpdateOldVouchers(false);
    }
  }

  return (
    <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
      <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
        <Gift className="w-5 h-5 text-[#2B4739]" />
        <span>Voucher Pelanggan Setia</span>
      </h2>
      <p className="text-xs text-[#6E6853]">
        Pelanggan bernama dapat voucher otomatis tiap kali mencapai kelipatan sewa tertentu. Dihitung sejak fitur ini
        diaktifkan; sewa sebelum itu tidak ikut dihitung.
      </p>

      <label className="flex items-center gap-2 text-sm font-semibold text-[#26302B]">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Aktifkan voucher pelanggan setia
      </label>

      {enabled && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#6E6853]">Setiap</span>
            <input
              type="number"
              min={1}
              value={everyN}
              onChange={(e) => setEveryN(e.target.value)}
              className="w-20 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm"
            />
            <span className="text-xs text-[#6E6853]">kali sewa, pelanggan dapat 1 voucher.</span>
          </div>

          <div>
            <label className="text-xs text-[#6E6853] block mb-1">Minimal nilai sewa (opsional, kosong = semua sewa dihitung)</label>
            <MoneyInput
              value={minValue}
              onChange={setMinValue}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm"
              placeholder="Tanpa batas minimal"
            />
          </div>

          <div>
            <label className="text-xs text-[#6E6853] block mb-1">Bentuk voucher</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as typeof type)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm"
            >
              <option value="nominal">Nominal (Rp)</option>
              <option value="percent">Persen</option>
              <option value="percent_capped">Persen dengan batas maksimal Rp</option>
            </select>
          </div>

          <div>
            <label className="text-xs text-[#6E6853] block mb-1">{type === 'nominal' ? 'Nominal potongan (Rp)' : 'Persen potongan (%)'}</label>
            {type === 'nominal' ? (
              <MoneyInput value={value} onChange={setValue} className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm" />
            ) : (
              <input
                type="number"
                min={1}
                max={100}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="w-24 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm"
              />
            )}
          </div>

          {type === 'percent_capped' && (
            <div>
              <label className="text-xs text-[#6E6853] block mb-1">Batas maksimal potongan (Rp)</label>
              <MoneyInput value={percentCap} onChange={setPercentCap} className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm" />
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-[#26302B]">
            <input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} />
            Boleh digabung dengan diskon member (member dulu, voucher dari sisa harga)
          </label>
          <p className="text-[10px] text-[#6E6853]">
            Kalau tidak digabung, yang dipakai otomatis potongan yang lebih besar: diskon member atau voucher. Staf
            bisa menggantinya saat Catat Transaksi. Voucher dan diskon member hanya memotong harga sewa alat dan
            paket, bukan denda atau biaya lain — kecuali rental menyalakan "Diskon juga untuk barang jual" di Jenis
            Pelanggan.
          </p>
        </div>
      )}

      {enabled && (
        <div className="pt-1 border-t border-[#DBD5C1] mt-1">
          <label className="flex items-start gap-2 text-xs text-[#26302B] pt-2">
            <input
              type="checkbox"
              checked={updateOldVouchers}
              disabled={!canUpdateOldVouchers}
              onChange={(e) => setUpdateOldVouchers(e.target.checked)}
              className="mt-0.5"
            />
            <span>Perbarui juga {availableCount ?? 0} voucher yang belum dipakai ke setelan baru</span>
          </label>
          {!canUpdateOldVouchers && (
            <p className="text-[10px] text-[#6E6853] pl-5 pt-1">{updateOldVouchersDisabledReason}</p>
          )}
          {canUpdateOldVouchers && updateOldVouchers && (
            <p className="text-[10px] text-[#A65C2A] pl-5 pt-1">
              Nilai voucher pelanggan bisa turun kalau setelan baru lebih kecil.
            </p>
          )}
        </div>
      )}

      {updateResult && (
        <p className={`text-xs font-semibold ${updateResult.ok ? 'text-[#2B4739]' : 'text-[#A8412E]'}`}>
          {updateResult.message}
        </p>
      )}

      {error && <p className="text-xs font-semibold text-[#A8412E]">{error}</p>}
      <div className="flex items-center gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-[#2B4739] text-white text-sm font-semibold disabled:opacity-60"
        >
          {saving ? 'Menyimpan...' : 'Simpan Voucher'}
        </button>
        {saved && <span className="text-xs font-semibold text-[#2B4739]">Tersimpan.</span>}
      </div>
    </div>
  );
}
