import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { mapClaimGiftError } from '../utils/giftErrors';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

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
// Fetch AWAL hanya mengambil hadiah yang BELUM diklaim — kartu "Hadiah"
// di LanggananScreen.tsx cuma perlu tahu ada/tidaknya hadiah aktif,
// bukan riwayat lengkap.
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
      console.error('useSubscriptionGifts refresh', err);
      setError(toFriendlyErrorMessage(err, 'load'));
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
  // dua kali = no-op sukses, bukan error), lock FOR UPDATE di dalam RPC,
  // mengembalikan `date` (active_until BARU, baik saat klaim pertama
  // maupun klaim kedua yang idempoten) -- TIDAK PERNAH dihitung ulang di
  // sini, UI wajib memakai nilai balikan RPC apa adanya (review
  // koordinator: tanggal browser lokal vs WIB server bisa beda).
  //
  // TIDAK digerbang business_is_writable() — rental hanya-baca/terkunci
  // tetap boleh klaim.
  //
  // BUG yang diperbaiki (review koordinator): versi sebelumnya memanggil
  // refresh() penuh setelah klaim sukses -- refresh() cuma mengambil
  // baris `claimed_at is null`, jadi hadiah yang baru diklaim langsung
  // HILANG dari `gifts` sebelum sempat dirender dengan konfirmasi "Aktif
  // sampai ...". Sekarang hanya MENGUBAH baris itu di state lokal
  // (claimed_at diisi) TANPA memanggil refresh() -- baris tetap ada di
  // `gifts` untuk sesi ini, kartu tidak hilang, LanggananScreen.tsx yang
  // memutuskan cara menampilkannya (tombol Klaim -> teks "Aktif sampai").
  async function claimGift(giftId: string): Promise<{ error: string | null; newActiveUntil: string | null }> {
    if (!supabase) return { error: 'Belum terhubung', newActiveUntil: null };
    const { data, error: err } = await supabase.rpc('claim_subscription_gift', { p_gift_id: giftId });
    if (err) return { error: mapClaimGiftError(err.message), newActiveUntil: null };
    const newActiveUntil = (data as string | null) ?? null;
    setGifts((prev) => prev.map((g) => (g.id === giftId ? { ...g, claimed_at: new Date().toISOString() } : g)));
    return { error: null, newActiveUntil };
  }

  return { gifts, loading, error, refresh, claimGift };
}
