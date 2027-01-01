import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import type { AdminBusinessRow } from '../hooks/useAdminBusinesses';
import { formatDateIndo } from '../utils/formatters';

type AdminGiftRow = {
  id: string;
  days: number;
  note: string | null;
  created_at: string;
  claimed_at: string | null;
};

// Kartu "Hadiah" (brief 1 Jan 2027, pengecualian scope freeze) -- satu-
// satunya jalur tulis ke subscription_gifts adalah RPC
// create_subscription_gift (migration 099, is_app_admin() wajib di
// server). Daftar hadiah rental ini dibaca lewat admin_list_subscription_gifts
// (RPC terpisah -- RLS tabel subscription_gifts membatasi select ke
// OWNER business itu sendiri, admin BUKAN owner/member business manapun,
// jadi perlu jalur security definer sendiri, pola list_my_referrals).
//
// WAJIB KERAS (brief): RPC ini TIDAK PERNAH menulis subscription_payments,
// TIDAK memicu referral, TIDAK menyentuh founder_price_until/
// perkenalan_price_until/perkenalan_locked_forever -- murni hari/tanggal,
// TANPA angka Rupiah di mana pun di modal ini (embargo harga).
export function AdminGiftModal({
  business,
  onClose,
  onSaved,
}: {
  business: AdminBusinessRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [days, setDays] = useState('30');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gifts, setGifts] = useState<AdminGiftRow[]>([]);
  const [loadingGifts, setLoadingGifts] = useState(true);

  async function loadGifts() {
    if (!supabase) return;
    setLoadingGifts(true);
    const { data, error: err } = await supabase.rpc('admin_list_subscription_gifts', {
      p_business_id: business.business_id,
    });
    if (!err) setGifts((data ?? []) as AdminGiftRow[]);
    setLoadingGifts(false);
  }

  useEffect(() => {
    void loadGifts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business.business_id]);

  async function handleSubmit() {
    if (!supabase) return;
    const daysNum = Number(days);
    if (!Number.isFinite(daysNum) || daysNum < 1 || daysNum > 90) {
      setError('Jumlah hari harus antara 1-90.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.rpc('create_subscription_gift', {
      p_business_id: business.business_id,
      p_days: daysNum,
      p_note: note || null,
    });
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    setNote('');
    await loadGifts();
    onSaved();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="w-full max-w-sm bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-lg p-5 space-y-4 max-h-[90vh] overflow-y-auto">
        <div>
          <h2 className="text-lg font-bold text-[#26302B]">Beri Hadiah</h2>
          <p className="text-xs text-[#6E6853] truncate">{business.name} · {business.owner_email}</p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-[#6E6853]">Jumlah hari</label>
            <input
              type="number"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#6E6853]">Catatan (tampil ke rental)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Mis. Program Terima Kasih 2026"
              className="w-full mt-1 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm"
            />
          </div>
        </div>

        {error && <p className="text-xs text-[#A8412E]">{error}</p>}

        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-2.5 rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] font-semibold text-sm"
          >
            Tutup
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            className="flex-1 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm disabled:opacity-60"
          >
            {saving ? 'Mengirim...' : 'Beri Hadiah'}
          </button>
        </div>

        <div className="pt-2 border-t border-[#E6E1D2] space-y-2">
          <p className="text-xs font-bold text-[#26302B]">Riwayat Hadiah</p>
          {loadingGifts && <p className="text-xs text-[#6E6853]">Memuat...</p>}
          {!loadingGifts && gifts.length === 0 && <p className="text-xs text-[#6E6853]">Belum ada hadiah untuk rental ini.</p>}
          {gifts.map((g) => (
            <div key={g.id} className="p-2.5 rounded-lg bg-[#F1EEE2] border border-[#DBD5C1] text-xs space-y-0.5">
              <p className="font-semibold text-[#26302B]">+{g.days} hari{g.note ? ` · ${g.note}` : ''}</p>
              <p className="text-[#6E6853]">
                Diberi {formatDateIndo(g.created_at.slice(0, 10))} ·{' '}
                {g.claimed_at ? `Diklaim ${formatDateIndo(g.claimed_at.slice(0, 10))}` : 'Belum diklaim'}
              </p>
            </div>
          ))}
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
