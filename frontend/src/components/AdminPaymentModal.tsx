import { useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import type { AdminBusinessRow } from '../hooks/useAdminBusinesses';
import { usePricing } from '../hooks/usePricing';
import { PERIOD_DAYS, isFounderEligible, resolvePriceTier, type BillingPeriod } from '../lib/subscriptionConfig';
import { todayStr, addDaysStr } from '../utils/formatters';
import { MoneyInput } from './MoneyInput';
import { numberToCanonicalDigits } from '../utils/money';

const PERIOD_LABEL: Record<BillingPeriod, string> = { monthly: 'Bulanan (30 hari)', yearly: 'Tahunan (365 hari)' };

// Form "Catat Pembayaran" — satu-satunya jalur tulis ke subscription_payments
// + subscriptions.active_until, lewat RPC record_subscription_payment
// (migration 044, is_app_admin() wajib di server, period math inklusif
// sudah diperbaiki di sana — jangan hitung ulang active_until di sini).
//
// Angka rupiah diambil lewat usePricing() (GET /api/pricing, review
// koordinator 24 Nov 2026) -- SENGAJA TIDAK digerbang embargo di sini
// (beda dari LanggananScreen.tsx): backend mengembalikan angka ke
// is_app_admin terlepas dari pricingAnnounced(), karena Alat Admin
// (cuma Andi yang bisa membuka tab ini) butuh saran nominal kapan pun
// untuk mencatat pembayaran manual sebelum pengumuman resmi.
export function AdminPaymentModal({
  session,
  business,
  onClose,
  onSaved,
}: {
  session: Session;
  business: AdminBusinessRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [periodDays, setPeriodDays] = useState('30');
  const [method, setMethod] = useState('transfer');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { pricing } = usePricing(session);
  const today = todayStr();
  const periodStart =
    business.active_until && business.active_until > today ? addDaysStr(business.active_until, 1) : today;
  const founderEligible = isFounderEligible(business.signed_up_at, business.founder_override);
  const tier = pricing
    ? resolvePriceTier({
        founderEligible,
        founderPriceUntil: business.founder_price_until,
        perkenalanLockedForever: business.perkenalan_locked_forever,
        perkenalanPriceUntil: business.perkenalan_price_until,
        periodStart,
      })
    : 'normal';

  function applySuggestion(period: BillingPeriod) {
    if (!pricing) return;
    setAmount(numberToCanonicalDigits(pricing[tier][period]));
    setPeriodDays(String(PERIOD_DAYS[period]));
  }

  async function handleSubmit() {
    if (!supabase) return;
    const amountNum = Number(amount);
    const periodNum = Number(periodDays);
    if (!Number.isFinite(amountNum) || amountNum < 0) {
      setError('Jumlah tidak valid.');
      return;
    }
    if (!Number.isFinite(periodNum) || periodNum < 1 || periodNum > 400) {
      setError('Jumlah hari harus antara 1-400.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.rpc('record_subscription_payment', {
      p_business_id: business.business_id,
      p_amount: amountNum,
      p_period_days: periodNum,
      p_method: method,
      p_note: note || null,
      p_proof_url: null,
    });
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    onSaved();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="w-full max-w-sm bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-lg p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[#26302B]">Catat Pembayaran</h2>
          <p className="text-xs text-[#6E6853] truncate">{business.name} · {business.owner_email}</p>
        </div>

        {pricing && (
          <div className="flex gap-2">
            {(['monthly', 'yearly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => applySuggestion(p)}
                className="flex-1 px-2 py-2 rounded-lg border border-[#2B4739]/30 bg-[#2B4739]/5 text-[#2B4739] text-xs font-semibold"
              >
                Saran {PERIOD_LABEL[p]}
                {tier === 'founder' && ' · Pendiri'}
                {tier === 'perkenalan' && ' · Perkenalan'}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-[#6E6853]">Jumlah (Rp)</label>
            <MoneyInput
              value={amount}
              onChange={setAmount}
              warnIfSmall={false}
              className="w-full mt-1 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-base"
              placeholder="0"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#6E6853]">Masa aktif (hari)</label>
            <input
              type="number"
              value={periodDays}
              onChange={(e) => setPeriodDays(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#6E6853]">Metode</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm"
            >
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
              <option value="tunai">Tunai</option>
              <option value="lainnya">Lainnya</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold text-[#6E6853]">Catatan (opsional)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-sm"
            />
          </div>
        </div>

        {error && <p className="text-xs text-[#A8412E]">{error}</p>}

        <div className="flex gap-2 pt-2">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-2.5 rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] font-semibold text-sm"
          >
            Batal
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            className="flex-1 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : 'Simpan'}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
