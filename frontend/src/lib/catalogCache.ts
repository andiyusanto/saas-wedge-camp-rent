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
//
// GENERASI (review koordinator 2 Jan 2027, setelah commit pertama) -- dua
// celah balapan yang WAJIB ditutup:
// 1. `refresh()` dipanggil SETELAH mutasi (simpan/nonaktifkan alat, dst)
//    sebelumnya bisa "menumpang" fetch LATAR yang sudah berjalan SEBELUM
//    mutasi itu terjadi (via dedup `inFlight`) -- kalau fetch lama itu
//    baru resolve BELAKANGAN dengan data LAMA, ia bisa menimpa balik cache
//    yang (seharusnya) sudah berisi data baru. Fetch setelah mutasi WAJIB
//    `force: true` -- selalu memulai fetch BARU (generasi baru), dan hasil
//    fetch GENERASI LEBIH LAMA yang resolve belakangan DIBUANG saat
//    menulis cache (dicek `entry.generation === myGen` di titik tulis).
// 2. Fetch yang resolve SETELAH clearCatalogCache() dipanggil (mis. logout
//    di tengah fetch sedang berjalan) tidak boleh menuliskan ulang entri
//    ke cache yang sudah sengaja dikosongkan -- clearCatalogCache() MEMBUANG
//    seluruh Map, jadi entry lama yang masih "hidup" di closure sebuah
//    fetch yang berjalan tidak lagi == entri yang terdaftar di Map untuk
//    key itu (kalau entri baru dibuat lagi, itu objek BERBEDA) -- dicek
//    `entries.get(key) === entry` di titik tulis yang sama.
// Error (reject) TIDAK PERNAH menulis apa pun ke cache -- data lama (stale
// tapi tidak kosong) dibiarkan apa adanya; pemanggil (hook) yang
// memutuskan sendiri apa yang ditampilkan kalau belum pernah ada data sama
// sekali (lihat useItems.ts dkk: `getCatalogCache(key) ?? []`).

type Listener<T> = (data: T) => void;

type Entry<T> = {
  data: T | null;
  subscribers: Set<Listener<T>>;
  inFlight: Promise<T> | null;
  generation: number;
};

const entries = new Map<string, Entry<unknown>>();

function getEntry<T>(key: string): Entry<T> {
  let entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) {
    entry = { data: null, subscribers: new Set(), inFlight: null, generation: 0 };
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
// Dipakai langsung oleh pemanggil yang SUDAH TAHU datanya otoritatif (mis.
// kode lama/pemanggil luar); fetchCatalogDeduped() di bawah memakai jalur
// internal yang sama TAPI lewat pengecekan generasi dulu.
export function setCatalogCache<T>(key: string, data: T): void {
  const entry = getEntry<T>(key);
  writeEntryData(entry, data);
}

function writeEntryData<T>(entry: Entry<T>, data: T): void {
  const changed = entry.data === null || JSON.stringify(entry.data) !== JSON.stringify(data);
  entry.data = data;
  if (changed) {
    for (const listener of entry.subscribers) listener(data);
  }
}

// Dedup + generasi: tanpa `force`, kalau fetch untuk key ini sudah berjalan
// (mis. beberapa komponen mount nyaris bersamaan), semuanya menunggu
// promise YANG SAMA alih-alih masing-masing menembak request baru. Dengan
// `force: true` (WAJIB dipakai setelah mutasi -- simpan/nonaktifkan/tambah
// stok, dst), fetch BARU selalu dimulai terlepas dari in-flight yang ada,
// dan menang atas fetch generasi lebih lama yang masih berjalan.
//
// Cache HANYA ditulis kalau generasi fetch ini masih yang TERBARU saat
// resolve, DAN entri ini masih entri yang terdaftar di Map untuk key ini
// (belum "dibuang" oleh clearCatalogCache() di tengah jalan) -- lihat
// komentar generasi di atas. Reject (error) tidak pernah menulis apa pun.
export function fetchCatalogDeduped<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: { force?: boolean },
): Promise<T> {
  const entry = getEntry<T>(key);
  if (!options?.force && entry.inFlight) return entry.inFlight;

  entry.generation += 1;
  const myGeneration = entry.generation;

  const promise = fetcher()
    .then((data) => {
      if (entry.generation === myGeneration && entries.get(key) === entry) {
        writeEntryData(entry, data);
      }
      return data;
    })
    .finally(() => {
      if (entry.inFlight === promise) {
        entry.inFlight = null;
      }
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
