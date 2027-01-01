import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

export type SubscriptionGift = {
  id: string;
  days: number;
  note: string | null;
  created_at: string;
  claimed_at: string | null;
};

// subscription_gifts (migration 099) — RLS select owner-only, select
// LANGSUNG ke tabel (bukan lewat RPC pembaca seperti list_my_referrals)
// karena di sini tidak ada data lintas-business yang perlu dibatasi
// kolomnya — owner cuma bisa melihat hadiah MILIK business-nya sendiri.
//
// Hanya mengambil hadiah yang BELUM diklaim — kartu "Hadiah" di
// LanggananScreen.tsx cuma perlu tahu ada/tidaknya hadiah aktif, bukan
// riwayat lengkap.
export function useSubscriptionGifts(businessId: string | undefined) {
  const [gifts, setGifts] = useState<SubscriptionGift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase || !businessId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('subscription_gifts')
      .select('id, days, note, created_at, claimed_at')
      .eq('business_id', businessId)
      .is('claimed_at', null)
      .order('created_at', { ascending: true });
    if (err) {
      setError(err.message);
      setGifts([]);
    } else {
      setGifts((data ?? []) as SubscriptionGift[]);
    }
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // claim_subscription_gift (migration 099) — idempoten di server (klaim
  // dua kali = no-op sukses, bukan error), lock FOR UPDATE di dalam RPC.
  // TIDAK digerbang business_is_writable() — rental hanya-baca/terkunci
  // tetap boleh klaim.
  async function claimGift(giftId: string): Promise<{ error: string | null }> {
    if (!supabase) return { error: 'Belum terhubung' };
    const { error: err } = await supabase.rpc('claim_subscription_gift', { p_gift_id: giftId });
    if (err) return { error: err.message };
    await refresh();
    return { error: null };
  }

  return { gifts, loading, error, refresh, claimGift };
}
