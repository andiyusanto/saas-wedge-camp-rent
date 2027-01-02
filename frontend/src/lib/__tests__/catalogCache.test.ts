import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCatalogCache,
  subscribeCatalogCache,
  setCatalogCache,
  fetchCatalogDeduped,
  clearCatalogCache,
} from '../catalogCache';

// Brief INP/CLS 2 Jan 2027 -- cache stale-while-revalidate bersama untuk
// katalog (items/bundles/sale_items), dipakai useItems/useBundles/useSaleItems
// supaya NewBookingModal (dan komponen lain yang sama-sama memanggil hook ini)
// tidak re-fetch dari nol tiap kali di-mount. Lihat 4 syarat koordinator:
// dedup fetch paralel, invalidasi lintas-komponen, reset saat logout, tidak
// setState/notify kalau data sama persis.

test('catalogCache: null kalau belum pernah di-set', () => {
  clearCatalogCache();
  assert.equal(getCatalogCache('k-1'), null);
});

test('catalogCache: setCatalogCache menyimpan data yang bisa dibaca sinkron', () => {
  clearCatalogCache();
  setCatalogCache('k-2', [{ id: 'a' }]);
  assert.deepEqual(getCatalogCache('k-2'), [{ id: 'a' }]);
});

test('catalogCache: fetchCatalogDeduped -- dua pemanggil bersamaan cuma memicu SATU fetcher (dedup fetch paralel)', async () => {
  clearCatalogCache();
  let fetchCount = 0;
  const fetcher = () =>
    new Promise<string[]>((resolve) => {
      fetchCount += 1;
      setTimeout(() => resolve(['x', 'y']), 10);
    });

  const p1 = fetchCatalogDeduped('k-3', fetcher);
  const p2 = fetchCatalogDeduped('k-3', fetcher);
  assert.equal(p1, p2, 'kedua pemanggil harus dapat promise YANG SAMA (in-flight dibagi)');

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, ['x', 'y']);
  assert.deepEqual(r2, ['x', 'y']);
  assert.equal(fetchCount, 1, 'fetcher sungguhan cuma boleh jalan sekali, bukan dua kali paralel');
});

test('catalogCache: setelah in-flight selesai, pemanggilan berikutnya memicu fetch BARU (bukan promise basi)', async () => {
  clearCatalogCache();
  let fetchCount = 0;
  const fetcher = () => {
    fetchCount += 1;
    return Promise.resolve(fetchCount);
  };
  await fetchCatalogDeduped('k-4', fetcher);
  await fetchCatalogDeduped('k-4', fetcher);
  assert.equal(fetchCount, 2, 'in-flight harus dibersihkan setelah selesai, supaya refresh() berikutnya benar-benar fetch ulang');
});

test('catalogCache: subscribeCatalogCache -- instance LAIN diberi tahu saat satu instance menulis (invalidasi lintas-komponen)', () => {
  clearCatalogCache();
  const received: unknown[] = [];
  const unsubscribe = subscribeCatalogCache('k-5', (data) => {
    received.push(data);
  });

  setCatalogCache('k-5', [{ id: 1 }]);
  assert.deepEqual(received, [[{ id: 1 }]]);

  setCatalogCache('k-5', [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(received, [[{ id: 1 }], [{ id: 1 }, { id: 2 }]]);

  unsubscribe();
  setCatalogCache('k-5', [{ id: 3 }]);
  assert.equal(received.length, 2, 'setelah unsubscribe, listener tidak boleh dipanggil lagi');
});

test('catalogCache: setCatalogCache TIDAK memberi tahu subscriber kalau data deep-equal dengan yang tersimpan (tidak setState kalau data sama)', () => {
  clearCatalogCache();
  let notifyCount = 0;
  subscribeCatalogCache('k-6', () => {
    notifyCount += 1;
  });

  setCatalogCache('k-6', [{ id: 'a', name: 'Tenda' }]);
  assert.equal(notifyCount, 1);

  // Objek BARU (referensi beda) tapi isinya identik -- tidak boleh notify lagi.
  setCatalogCache('k-6', [{ id: 'a', name: 'Tenda' }]);
  assert.equal(notifyCount, 1, 'data deep-equal tidak boleh memicu notify kedua');

  // Isi sungguhan berubah -- harus notify.
  setCatalogCache('k-6', [{ id: 'a', name: 'Tenda Dome' }]);
  assert.equal(notifyCount, 2);
});

test('catalogCache: clearCatalogCache membuang SEMUA entri (logout/ganti business)', () => {
  clearCatalogCache();
  setCatalogCache('k-7', ['satu']);
  setCatalogCache('k-8', ['dua']);
  clearCatalogCache();
  assert.equal(getCatalogCache('k-7'), null);
  assert.equal(getCatalogCache('k-8'), null);
});

test('catalogCache: clearCatalogCache tidak meninggalkan subscriber lama menempel ke entri baru', () => {
  clearCatalogCache();
  let notifyCount = 0;
  subscribeCatalogCache('k-9', () => {
    notifyCount += 1;
  });
  clearCatalogCache();
  setCatalogCache('k-9', ['baru']);
  assert.equal(notifyCount, 0, 'subscriber dari sesi sebelum clear tidak boleh ikut dipanggil lagi');
});

test('catalogCache: key berbeda terisolasi satu sama lain', () => {
  clearCatalogCache();
  setCatalogCache('biz-1:items', ['a']);
  setCatalogCache('biz-2:items', ['b']);
  assert.deepEqual(getCatalogCache('biz-1:items'), ['a']);
  assert.deepEqual(getCatalogCache('biz-2:items'), ['b']);
});

// Koreksi koordinator 2 Jan 2027 (review commit pertama) -- dua celah
// balapan di bawah ini SEBELUMNYA tidak tertutup: refresh() setelah mutasi
// bisa menumpang fetch latar lama (data lama menimpa balik data baru), dan
// fetch yang resolve setelah clearCatalogCache() bisa menghidupkan lagi
// entri yang sudah sengaja dikosongkan.

test('catalogCache: refresh paksa (force) setelah mutasi TIDAK ditimpa balik oleh fetch lama yang resolve belakangan (race generasi)', async () => {
  clearCatalogCache();

  // Fetch A: dimulai DULUAN (mis. fetch latar biasa saat mount), lambat,
  // bawa data LAMA.
  let resolveA!: (data: string[]) => void;
  const fetcherA = () => new Promise<string[]>((resolve) => { resolveA = resolve; });
  const pA = fetchCatalogDeduped('k-race-1', fetcherA);

  // Mutasi terjadi -- refresh paksa (force) dipanggil SETELAH itu, fetch B
  // selesai LEBIH CEPAT dengan data BARU.
  const pB = fetchCatalogDeduped('k-race-1', () => Promise.resolve(['baru']), { force: true });
  await pB;
  assert.deepEqual(getCatalogCache('k-race-1'), ['baru'], 'cache harus sudah berisi data baru dari B segera setelah B selesai');

  // A (generasi lebih lama) BARU resolve sekarang, belakangan, bawa data lama.
  resolveA(['lama']);
  await pA;

  assert.deepEqual(
    getCatalogCache('k-race-1'),
    ['baru'],
    'fetch A yang generasinya lebih lama TIDAK BOLEH menimpa balik data baru dari B walau resolve belakangan',
  );
});

test('catalogCache: fetch yang resolve SETELAH clearCatalogCache() tidak menghidupkan lagi entri yang sudah dikosongkan', async () => {
  clearCatalogCache();

  let resolveFetch!: (data: string[]) => void;
  const fetcher = () => new Promise<string[]>((resolve) => { resolveFetch = resolve; });
  const pending = fetchCatalogDeduped('k-race-2', fetcher);

  // Logout/ganti business terjadi SAAT fetch masih berjalan.
  clearCatalogCache();

  resolveFetch(['basi']);
  await pending;

  assert.equal(
    getCatalogCache('k-race-2'),
    null,
    'fetch basi yang resolve setelah clear tidak boleh menulis ulang cache yang sudah sengaja dikosongkan',
  );
});

test('catalogCache: fetchCatalogDeduped YANG REJECT tidak menulis apa pun ke cache -- data lama (stale) tetap ada, tidak ditimpa kosong', async () => {
  clearCatalogCache();
  setCatalogCache('k-err-1', ['lama-masih-valid']);

  let rejected = false;
  try {
    await fetchCatalogDeduped('k-err-1', () => Promise.reject(new Error('network blip')), { force: true });
  } catch {
    rejected = true;
  }

  assert.equal(rejected, true, 'reject harus tetap terlempar ke pemanggil (hook yang menangani)');
  assert.deepEqual(
    getCatalogCache('k-err-1'),
    ['lama-masih-valid'],
    'error TIDAK BOLEH menghapus/mengosongkan data lama yang masih tersimpan di cache',
  );
});

test('catalogCache: fetchCatalogDeduped yang reject tidak memberi tahu subscriber sama sekali (tidak ada notify dengan data kosong)', async () => {
  clearCatalogCache();
  setCatalogCache('k-err-2', ['lama']);

  let notifyCount = 0;
  subscribeCatalogCache('k-err-2', () => {
    notifyCount += 1;
  });

  try {
    await fetchCatalogDeduped('k-err-2', () => Promise.reject(new Error('timeout')), { force: true });
  } catch {
    // diabaikan, diuji lewat notifyCount di bawah
  }

  assert.equal(notifyCount, 0, 'reject tidak boleh memicu notify apa pun (tidak ada penulisan cache sama sekali)');
});
