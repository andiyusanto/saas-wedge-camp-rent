import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { getCatalogCache, subscribeCatalogCache, fetchCatalogDeduped } from '../lib/catalogCache';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration 066) --
// CRUD katalog barang jual lewat Supabase langsung dari frontend (RLS
// member-write digerbang business_is_writable, pola sama useBundles.ts/
// useItems.ts). Penambahan stok ("+ Tambah stok") TIDAK lewat update
// langsung -- itu lewat RPC add_sale_item_stock (lihat addStock di
// bawah), supaya tidak menimpa pengurangan stok bersamaan dari transaksi
// (catatan koordinator 16 Nov 2026). Koreksi manual di form Edit (field
// Stok) TETAP update langsung (nilai absolut) -- disengaja, dijelaskan
// di Panduan.

export type SaleItem = {
  id: string;
  name: string;
  image_url: string | null;
  price: number;
  stock: number;
  low_stock_threshold: number | null;
  // Jual Cepat + Jasa tanpa stok (brief 1 Des 2026, migration 081) --
  // true = barang/jasa yang TIDAK punya stok sama sekali (mis. "Jasa
  // Cuci Tenda"): tidak pernah dikurangi/dikembalikan, tidak pernah
  // "habis". Default false -- baris lama (semua barang fisik) tidak
  // berubah perilakunya.
  is_service: boolean;
  deactivated_at: string | null;
  created_at: string;
};

export type SaleItemInput = {
  name: string;
  image_url: string | null;
  price: number;
  stock: number;
  low_stock_threshold: number | null;
  is_service: boolean;
};

// Tiap layar SEBELUMNYA memanggil useSaleItems sendiri-sendiri dan fetch
// ulang dari nol (App.tsx untuk tombol Jual Barang di Navbar, Katalog ->
// Barang Jual, form edit, NewBookingModal/QuickSaleModal) -- celah
// "tombol Jual Barang tidak muncul sampai reload" (laporan vendor 17 Des
// 2026) ditutup waktu itu lewat event window kustom. Brief INP/CLS 2 Jan
// 2027 (opsi A) menggantikan event kustom itu dengan cache bersama yang
// lebih umum (lib/catalogCache.ts) -- semua instance yang subscribe ke
// key yang sama otomatis ikut ter-update begitu refresh() di mana pun
// menulis cache, event window terpisah jadi tidak perlu lagi.

const SELECT_FIELDS = 'id, name, image_url, price, stock, low_stock_threshold, is_service, deactivated_at, created_at';

function cacheKeyFor(businessId: string): string {
  return `sale_items:${businessId}`;
}

export function useSaleItems(businessId: string | undefined) {
  // Stale-while-revalidate (brief INP/CLS 2 Jan 2027, opsi A) -- lihat
  // catatan lengkap di useItems.ts/lib/catalogCache.ts.
  const [allSaleItems, setAllSaleItems] = useState<SaleItem[]>(() =>
    businessId ? getCatalogCache<SaleItem[]>(cacheKeyFor(businessId)) ?? [] : [],
  );
  const [loading, setLoading] = useState<boolean>(
    () => !!businessId && getCatalogCache<SaleItem[]>(cacheKeyFor(businessId)) === null,
  );

  const refresh = useCallback(async (options?: { force?: boolean }) => {
    if (!supabase || !businessId) {
      setAllSaleItems([]);
      setLoading(false);
      return;
    }

    const client = supabase;
    const key = cacheKeyFor(businessId);
    try {
      await fetchCatalogDeduped(
        key,
        async () => {
          const { data, error } = await client.from('sale_items').select(SELECT_FIELDS).order('name');
          if (error) throw error;
          return (data as unknown as SaleItem[]) ?? [];
        },
        options,
      );
    } catch {
      // Cache lama tetap dipakai -- lihat catatan di useItems.ts.
    }
    setAllSaleItems(getCatalogCache<SaleItem[]>(key) ?? []);
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    if (!businessId) {
      setAllSaleItems([]);
      setLoading(false);
      return;
    }
    const key = cacheKeyFor(businessId);
    const cachedNow = getCatalogCache<SaleItem[]>(key);
    setAllSaleItems(cachedNow ?? []);
    setLoading(cachedNow === null);
    const unsubscribe = subscribeCatalogCache<SaleItem[]>(key, (data) => {
      setAllSaleItems(data);
      setLoading(false);
    });
    refresh();
    return unsubscribe;
  }, [businessId, refresh]);

  async function addSaleItem(input: SaleItemInput) {
    if (!supabase || !businessId) return { error: 'Belum ada usaha' };
    const { error } = await supabase.from('sale_items').insert({ business_id: businessId, ...input });
    if (error) {
      console.error('useSaleItems addSaleItem', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }
    await refresh({ force: true });
    return { error: null };
  }

  async function updateSaleItem(id: string, input: SaleItemInput) {
    if (!supabase) return { error: 'Belum ada usaha' };
    const { error } = await supabase.from('sale_items').update(input).eq('id', id);
    if (error) {
      console.error('useSaleItems updateSaleItem', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }
    await refresh({ force: true });
    return { error: null };
  }

  async function setSaleItemActive(id: string, active: boolean) {
    if (!supabase) return { error: 'Belum ada usaha' };
    const { error } = await supabase
      .from('sale_items')
      .update({ deactivated_at: active ? null : new Date().toISOString() })
      .eq('id', id);
    if (error) {
      console.error('useSaleItems setSaleItemActive', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }
    await refresh({ force: true });
    return { error: null };
  }

  // "+ Tambah stok" -- RPC atomik (stock = stock + p_qty), bukan update
  // langsung (lihat catatan di atas berkas).
  async function addStock(id: string, qty: number) {
    if (!supabase) return { error: 'Belum ada usaha' };
    const { error } = await supabase.rpc('add_sale_item_stock', { p_sale_item_id: id, p_qty: qty });
    if (error) {
      console.error('useSaleItems addStock', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }
    await refresh({ force: true });
    return { error: null };
  }

  // Memoized (bukan .filter() polos) -- pola sama useBundles.ts, ditutup
  // setelah ketemu bug "Maximum update depth exceeded" di sana (referensi
  // array baru tiap render bisa memicu loop kalau dipakai sebagai
  // dependency useEffect di tempat lain). Tidak ada efek yang memakai ini
  // sebagai dependency SAAT INI, tapi dijaga preventif supaya konsisten.
  const saleItems = useMemo(() => allSaleItems.filter((s) => !s.deactivated_at), [allSaleItems]);
  const inactiveSaleItems = useMemo(() => allSaleItems.filter((s) => s.deactivated_at), [allSaleItems]);

  return { saleItems, inactiveSaleItems, loading, refresh, addSaleItem, updateSaleItem, setSaleItemActive, addStock };
}
