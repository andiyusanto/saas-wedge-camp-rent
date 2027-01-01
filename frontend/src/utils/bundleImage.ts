import type { Bundle } from '../hooks/useBundles';
import type { Item } from '../hooks/useItems';

// Foto paket di daftar pilih/Katalog (brief 1 Jan 2027, lalu diekstrak 2
// Jan 2027 supaya dipakai bersama oleh NewBookingModal.tsx DAN
// BundlesScreen.tsx -- sebelumnya fungsi ini cuma ada sebagai definisi
// lokal TIDAK DIEKSPOR di NewBookingModal.tsx) -- foto paket sendiri kalau
// diisi, fallback ke foto KOMPONEN PERTAMA (pola yang sudah ada di Etalase
// publik, migration 065) -- bundle_items sudah terurut item_id dari
// useBundles.ts, jadi bundle.bundle_items[0] deterministik.
export function resolveBundleImageUrl(bundle: Bundle, items: Item[]): string | null {
  if (bundle.image_url) return bundle.image_url;
  const firstComponentId = bundle.bundle_items[0]?.item_id;
  if (!firstComponentId) return null;
  return items.find((i) => i.id === firstComponentId)?.image_url ?? null;
}
