import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

// Jarak minimal antar refetch (dipicu buka tab Langganan / tab browser
// jadi visible lagi) -- cegah spam kalau pemicu itu terjadi berkali-kali
// dalam waktu singkat (mis. alt-tab berulang).
const REFETCH_THROTTLE_MS = 30_000;

export type SubscriptionStatus = 'aktif' | 'tenggang' | 'hanya-baca';

export type Subscription = {
  plan: string | null;
  activeUntil: string; // YYYY-MM-DD
  writable: boolean;
  status: SubscriptionStatus;
  // Hari tersisa sampai active_until (negatif kalau sudah lewat) — CUMA
  // dipakai untuk teks banner ("H-7", "sisa N hari tenggang"), BUKAN
  // untuk menentukan writable (itu SELALU dari RPC business_is_writable,
  // satu sumber kebenaran — review -c1: jangan duplikasi aturan
  // tenggang 7 hari di JS).
  daysUntilActiveUntil: number;
  // Harga Pendiri (migration 060) — lihat lib/subscriptionConfig.ts
  // isFounderEligible()/isFounderPricing().
  founderOverride: boolean | null;
  founderPriceUntil: string | null;
  // 3 tingkat harga, Opsi B Pendiri->Perkenalan (migration 074) — lihat
  // lib/subscriptionConfig.ts resolvePriceTier(). perkenalanLockedForever
  // DATA tersimpan (bukan dihitung ulang dari tanggal), diubah hanya oleh
  // record_subscription_payment()/koreksi admin.
  perkenalanPriceUntil: string | null;
  perkenalanLockedForever: boolean;
};

// todayStr() ala frontend/src/utils/formatters.ts — waktu LOKAL BROWSER
// (CLAUDE.md bagian 4: device vendor fisik di WIB, browser local sudah
// benar tanpa offset manual), dipakai CUMA untuk hitung selisih hari
// buat teks banner, bukan buat putuskan writable.
function todayLocalDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

async function fetchSubscription(businessId: string): Promise<Subscription> {
  const [{ data: subRow }, { data: writable }] = await Promise.all([
    supabase!
      .from('subscriptions')
      .select('plan, active_until, founder_override, founder_price_until, perkenalan_price_until, perkenalan_locked_forever')
      .eq('business_id', businessId)
      .maybeSingle(),
    supabase!.rpc('business_is_writable', { p_business_id: businessId }),
  ]);

  // Tidak ada baris (seharusnya tidak pernah terjadi setelah backfill
  // migration 044 + trigger businesses baru, tapi RPC sendiri sudah
  // fail-safe return true kalau ini terjadi) — tetap tampilkan 'aktif',
  // jangan pernah diam-diam kunci.
  const activeUntil = subRow?.active_until ?? '9999-12-31';
  const isWritable = writable !== false;

  const activeUntilDate = new Date(`${activeUntil}T00:00:00`);
  const diffDays = Math.round((activeUntilDate.getTime() - todayLocalDate().getTime()) / 86_400_000);

  let status: SubscriptionStatus;
  if (!isWritable) status = 'hanya-baca';
  else if (diffDays < 0) status = 'tenggang';
  else status = 'aktif';

  return {
    plan: subRow?.plan ?? null,
    activeUntil,
    writable: isWritable,
    status,
    daysUntilActiveUntil: diffDays,
    founderOverride: subRow?.founder_override ?? null,
    founderPriceUntil: subRow?.founder_price_until ?? null,
    perkenalanPriceUntil: subRow?.perkenalan_price_until ?? null,
    perkenalanLockedForever: subRow?.perkenalan_locked_forever ?? false,
  };
}

export function useSubscription(businessId: string | null) {
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  // Dibaca BARENG `loading` lewat `settledForBusinessId` di bawah -- bug
  // "layar dua kali" 28 Des 2026 (Playwright): efek ini cuma SET
  // loading=true SETELAH commit (effects jalan pasca-render), jadi pada
  // render PERTAMA `businessId` berubah dari null ke id asli (begitu
  // useBusiness selesai), `loading` di sini masih nilai LAMA (false, dari
  // mount awal businessId=null) selama SATU render -- App.tsx sempat
  // lolos gate (subscriptionLoading saat itu false) dan merender penuh,
  // baru di render BERIKUTNYA efek ini benar2 set loading=true, bikin
  // app blank total LAGI sesaat setelah sempat tampil. Dengan
  // `fetchedForBusinessId` (pola sama `fetchedForUserId`/
  // `settledForSession` di useBusiness.ts), gate-nya SUDAH true pada
  // render yang sama business.id pertama kali tersedia -- tidak ada lagi
  // celah satu-render itu.
  const [fetchedForBusinessId, setFetchedForBusinessId] = useState<string | null>(null);
  const lastFetchedAtRef = useRef(0);

  useEffect(() => {
    let cancelled = false;

    // App.tsx (brief 14 Nov 2026, CLS SubscriptionBanner) menahan render
    // <main> sampai `loading` ini selesai (lihat gate di App.tsx) --
    // try/catch/finally DI SINI jadi wajib: tanpa ini, request yang
    // REJECT (bukan cuma balik {error}, mis. jaringan putus total) akan
    // melempar sebelum sempat setLoading(false), bikin app blank
    // SELAMANYA, bukan cuma sebentar. Error dari Supabase sendiri (field
    // `error` di respons, bukan reject) SUDAH ditangani fail-safe lewat
    // `subRow?.x ?? default`/`writable !== false` di fetchSubscription().
    async function load() {
      if (!supabase || !businessId) {
        setSubscription(null);
        setLoading(false);
        setFetchedForBusinessId(null);
        return;
      }
      setLoading(true);
      try {
        const next = await fetchSubscription(businessId);
        if (cancelled) return;
        setSubscription(next);
      } catch {
        // Jaringan putus total dkk — subscription tetap null (banner
        // diam-diam tidak tampil, SubscriptionBanner sudah fail-safe
        // untuk null), tapi App.tsx TIDAK boleh blank selamanya karena
        // itu loading di bawah ini tetap harus jadi false.
        if (cancelled) return;
        setSubscription(null);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setFetchedForBusinessId(businessId);
        }
      }
    }

    lastFetchedAtRef.current = Date.now();
    load();
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  const settledForBusinessId = businessId === null
    ? fetchedForBusinessId === null
    : fetchedForBusinessId === businessId;

  // Dipanggil dari luar (App.tsx) saat tab Langganan dibuka / tab browser
  // jadi visible lagi -- lihat bug report 16 Des 2026: Catat Pembayaran
  // admin tidak pernah membuat tab Langganan vendor sendiri refresh tanpa
  // reload manual, karena fetch awal di atas cuma jalan sekali per
  // businessId. SILENT -- tidak pernah menyentuh `loading` (beda dari
  // fetch awal), supaya <main> tidak blank sesaat tiap refetch. Throttle
  // supaya pemicu berulang (alt-tab bolak-balik) tidak membanjiri request.
  //
  // `force` (review koordinator, kartu "Hadiah" migration 099) --
  // melewati throttle SEKALI untuk pemicu yang kita TAHU benar2 mengubah
  // active_until (klaim hadiah berhasil) -- tanpa ini, banner tenggang/
  // hanya-baca bisa tetap tampil sampai 30 detik berikutnya padahal
  // rental baru saja klaim dan seharusnya sudah aktif lagi.
  const refetch = useCallback((force = false) => {
    if (!supabase || !businessId) return;
    const now = Date.now();
    if (!force && now - lastFetchedAtRef.current < REFETCH_THROTTLE_MS) return;
    lastFetchedAtRef.current = now;

    fetchSubscription(businessId)
      .then((next) => setSubscription(next))
      .catch(() => {
        // Refetch diam-diam gagal -- biarkan data lama apa adanya, bukan
        // ditimpa null (beda dari fetch awal di efek utama di atas).
      });
  }, [businessId]);

  return { subscription, loading: loading || !settledForBusinessId, refetch };
}
