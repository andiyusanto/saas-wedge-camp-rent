// Cache stale-while-revalidate BERSAMA untuk useItems/useBundles/
// useSaleItems (brief INP/CLS 2 Jan 2027, opsi A disetujui koordinator)
// -- SEBELUMNYA tiap komponen yang memanggil hook2 itu (NewBookingModal,
// UbahAlatModal, ItemsScreen, BundlesScreen, BarangJualScreen,
// QuickSaleModal, CalendarScreen, LaporanScreen, RentalSchemeCard) fetch
// ULANG dari nol setiap kali mount -- klik "Catat Transaksi" selalu
// menampilkan modal dalam keadaan loading dulu, baru terisi setelah 3
// fetch (items/bundles/sale_items) selesai satu-satu, masing-masing
// memicu re-render ulang komponen raksasa itu (Cloudflare Web Analytics:
// presentation delay 239ms/59% dari INP, tombol Catat Transaksi 656ms).
//
// PRINSIP (bagian 4 CLAUDE.md -- jangan tampilkan info stok basi): cache
// di sini BUKAN cache murni, tapi stale-while-revalidate -- mount baru
// LANGSUNG pakai data cache (kalau ada) tanpa loading flash, TAPI tetap
// memicu fetch ulang di latar SEKALI per mount (dedup lewat `inFlight`
// kalau beberapa instance mount nyaris bersamaan -- bukan N fetch
// paralel), dan hasil fetch BARU cuma menulis ulang state (memicu
// re-render di semua instance yang subscribe) kalau isinya benar-benar
// beda dari yang sudah tersimpan (deep-equal lewat JSON.stringify --
// aman untuk bentuk data di sini: array plain object angka/string/null
// tanpa Date/fungsi/Map) -- supaya staf yang sedang mengetik di
// NewBookingModal tidak ikut di-render ulang kalau katalog ternyata
// tidak berubah.
//
// Di memori proses tab saja (bukan localStorage) -- WAJIB dikosongkan
// saat logout dan saat business berganti (pola sama
// lib/customerPhotoCache.ts), supaya tidak bocor data katalog lintas
// akun di HP bersama (mis. akun demo).
//
// `useAvailability` (ketersediaan/kalender) TIDAK ikut cache ini --
// validasi stok tetap selalu ke server (keputusan koordinator eksplisit
// 2 Jan 2027), jangan ditambahkan ke sini tanpa diskusi ulang.

type Listener<T> = (data: T) => void;

type Entry<T> = {
  data: T | null;
  subscribers: Set<Listener<T>>;
  inFlight: Promise<T> | null;
};

const entries = new Map<string, Entry<unknown>>();

function getEntry<T>(key: string): Entry<T> {
  let entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) {
    entry = { data: null, subscribers: new Set(), inFlight: null };
    entries.set(key, entry as Entry<unknown>);
  }
  return entry;
}

export function getCatalogCache<T>(key: string): T | null {
  return (entries.get(key) as Entry<T> | undefined)?.data ?? null;
}

export function subscribeCatalogCache<T>(key: string, listener: Listener<T>): () => void {
  const entry = getEntry<T>(key);
  entry.subscribers.add(listener);
  return () => {
    entry.subscribers.delete(listener);
  };
}

// Menulis hasil fetch baru ke cache -- subscriber cuma dipanggil (memicu
// re-render) kalau isinya benar-benar beda dari yang tersimpan sekarang.
export function setCatalogCache<T>(key: string, data: T): void {
  const entry = getEntry<T>(key);
  const changed = entry.data === null || JSON.stringify(entry.data) !== JSON.stringify(data);
  entry.data = data;
  if (changed) {
    for (const listener of entry.subscribers) listener(data);
  }
}

// Dedup: kalau fetch untuk key ini sudah berjalan (mis. beberapa komponen
// mount nyaris bersamaan, atau refresh() dipanggil dua kali beruntun),
// semuanya menunggu promise YANG SAMA alih-alih masing-masing menembak
// request baru ke Supabase.
export function fetchCatalogDeduped<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const entry = getEntry<T>(key);
  if (entry.inFlight) return entry.inFlight;
  const promise = fetcher().finally(() => {
    entry.inFlight = null;
  });
  entry.inFlight = promise;
  return promise;
}

// WAJIB dipanggil saat logout dan saat business berganti (App.tsx, pola
// sama clearCustomerPhotoCache()) -- cache ini di memori proses tab,
// bisa nyangkut lintas akun/business kalau tab yang sama dipakai
// bergantian tanpa reload penuh (mis. akun demo yang dibagi banyak
// pengunjung).
export function clearCatalogCache(): void {
  entries.clear();
}
