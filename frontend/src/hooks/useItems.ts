import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { getCatalogCache, subscribeCatalogCache, fetchCatalogDeduped } from '../lib/catalogCache';

export type Item = {
  id: string;
  code: string | null;
  name: string;
  category: string | null;
  variant: string | null;
  size: string | null;
  color: string | null;
  total_units: number;
  price_per_day: number;
  day2_rate: number;
  day3_rate: number;
  day4_rate: number;
  day5_rate: number;
  extra_day_rate: number;
  readiness_hours: number;
  image_url: string | null;
  description: string | null;
  condition_note: string | null;
  deactivated_at: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
  deactivated_by: string | null;
};

export type ItemInput = {
  code: string | null;
  name: string;
  category: string | null;
  variant: string | null;
  size: string | null;
  color: string | null;
  total_units: number;
  price_per_day: number;
  day2_rate: number;
  day3_rate: number;
  day4_rate: number;
  day5_rate: number;
  extra_day_rate: number;
  readiness_hours: number;
  image_url: string | null;
  description: string | null;
  condition_note: string | null;
};

const SELECT_FIELDS =
  'id, code, name, category, variant, size, color, total_units, price_per_day, day2_rate, day3_rate, day4_rate, day5_rate, extra_day_rate, readiness_hours, image_url, description, condition_note, deactivated_at, created_at, created_by, updated_at, updated_by, deactivated_by';

function cacheKeyFor(businessId: string): string {
  return `items:${businessId}`;
}

export function useItems(businessId: string | undefined) {
  // Stale-while-revalidate (brief INP/CLS 2 Jan 2027, opsi A) -- mount
  // baru langsung pakai data cache yang sudah ada (tanpa loading flash),
  // sambil tetap refresh() di latar (lihat efek di bawah).
  const [allItems, setAllItems] = useState<Item[]>(() =>
    businessId ? getCatalogCache<Item[]>(cacheKeyFor(businessId)) ?? [] : [],
  );
  const [loading, setLoading] = useState<boolean>(
    () => !!businessId && getCatalogCache<Item[]>(cacheKeyFor(businessId)) === null,
  );

  const refresh = useCallback(async (options?: { force?: boolean }) => {
    if (!supabase || !businessId) {
      setAllItems([]);
      setLoading(false);
      return;
    }

    const client = supabase;
    const key = cacheKeyFor(businessId);
    try {
      await fetchCatalogDeduped(
        key,
        async () => {
          const { data, error } = await client.from('items').select(SELECT_FIELDS).order('name');
          if (error) throw error;
          return data ?? [];
        },
        options,
      );
    } catch {
      // Error sudah ditangani di catalogCache.ts (cache lama TIDAK ditimpa
      // kosong) -- di sini cukup diamkan, data lama tetap tampil.
    }
    // Baca ulang dari cache (bukan percaya hasil fetch mentah) -- kalau
    // fetch ini KALAH race (generasi lebih baru sudah menang duluan),
    // instance ini tetap menampilkan data TERBARU dari cache, bukan data
    // basi dari fetch-nya sendiri (review koordinator 2 Jan 2027).
    setAllItems(getCatalogCache<Item[]>(key) ?? []);
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    if (!businessId) {
      setAllItems([]);
      setLoading(false);
      return;
    }
    const key = cacheKeyFor(businessId);
    const cachedNow = getCatalogCache<Item[]>(key);
    setAllItems(cachedNow ?? []);
    setLoading(cachedNow === null);
    // Subscribe supaya perubahan dari instance LAIN (mis. ItemsScreen
    // menyimpan alat, sementara NewBookingModal sudah terbuka) langsung
    // terlihat di sini juga, tanpa perlu tutup-buka modal lagi.
    const unsubscribe = subscribeCatalogCache<Item[]>(key, (data) => {
      setAllItems(data);
      setLoading(false);
    });
    refresh();
    return unsubscribe;
  }, [businessId, refresh]);

  async function addItem(input: ItemInput) {
    if (!supabase || !businessId) return { error: 'Belum ada usaha' };

    const { error } = await supabase.from('items').insert({ business_id: businessId, ...input });

    // force: true -- refresh setelah tulis TIDAK BOLEH menumpang fetch
    // in-flight lama yang sudah berjalan sejak sebelum mutasi ini (akan
    // membawa data lama, menimpa balik perubahan yang baru disimpan).
    if (!error) await refresh({ force: true });

    return { error: error?.message ?? null };
  }

  async function updateItem(id: string, input: ItemInput) {
    if (!supabase) return { error: 'Belum ada usaha' };

    const { error } = await supabase.from('items').update(input).eq('id', id);

    if (!error) await refresh({ force: true });

    return { error: error?.message ?? null };
  }

  async function setItemActive(id: string, active: boolean) {
    if (!supabase) return { error: 'Belum ada usaha' };

    const { error } = await supabase
      .from('items')
      .update({ deactivated_at: active ? null : new Date().toISOString() })
      .eq('id', id);

    if (!error) await refresh({ force: true });

    return { error: error?.message ?? null };
  }

  // Memoized -- lihat catatan di useBundles.ts (bug "Maximum update depth
  // exceeded" ditemukan 16 Nov 2026 akibat pola .filter() polos yang
  // membuat referensi array baru tiap render, dipakai sebagai dependency
  // useEffect di tempat lain). Dijaga preventif di sini juga.
  const items = useMemo(() => allItems.filter((i) => !i.deactivated_at), [allItems]);
  const inactiveItems = useMemo(() => allItems.filter((i) => i.deactivated_at), [allItems]);

  return { items, inactiveItems, loading, refresh, addItem, updateItem, setItemActive };
}
