import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenizeSearchQuery, matchesSearchQuery, filterKeepingSelected } from '../search';

test('tokenizeSearchQuery: trim, lowercase, pecah spasi, buang token kosong', () => {
  assert.deepEqual(tokenizeSearchQuery('  Tenda   Biru  '), ['tenda', 'biru']);
  assert.deepEqual(tokenizeSearchQuery(''), []);
  assert.deepEqual(tokenizeSearchQuery('   '), []);
  assert.deepEqual(tokenizeSearchQuery('Satu'), ['satu']);
});

test('matchesSearchQuery: query kosong cocok semua', () => {
  assert.equal(matchesSearchQuery(['Tenda Dome'], ''), true);
  assert.equal(matchesSearchQuery(['Tenda Dome'], '   '), true);
  assert.equal(matchesSearchQuery([], ''), true);
});

test('matchesSearchQuery: cocok nama (satu kata)', () => {
  assert.equal(matchesSearchQuery(['Tenda Dome 4 Orang'], 'tenda'), true);
  assert.equal(matchesSearchQuery(['Tenda Dome 4 Orang'], 'kompor'), false);
});

test('matchesSearchQuery: cocok komponen (haystack lain dalam array)', () => {
  // Simulasi paket: haystack = [nama paket, ...nama komponen].
  assert.equal(matchesSearchQuery(['Paket Tektok', 'Tenda Dome', 'Kompor Portable'], 'kompor'), true);
  assert.equal(matchesSearchQuery(['Paket Tektok', 'Tenda Dome', 'Kompor Portable'], 'matras'), false);
});

test('matchesSearchQuery: multi-kata WAJIB semua cocok (AND antar-kata, OR antar-field)', () => {
  // "tenda biru" -- field 1 cocok "tenda", field lain cocok "biru".
  assert.equal(matchesSearchQuery(['Tenda Dome', 'Nilon Biru'], 'tenda biru'), true);
  // "tenda biru" TIDAK cocok kalau "biru" tidak ada di haystack manapun.
  assert.equal(matchesSearchQuery(['Tenda Dome', 'Nilon Hijau'], 'tenda biru'), false);
  // Satu haystack gabungan juga harus tetap AND: "tenda besar" kedua
  // kata ada di SATU string yang sama.
  assert.equal(matchesSearchQuery(['Tenda Dome Besar'], 'tenda besar'), true);
  assert.equal(matchesSearchQuery(['Tenda Dome Besar'], 'tenda kecil'), false);
});

test('matchesSearchQuery: spasi berlebih di query tidak mengubah hasil', () => {
  assert.equal(matchesSearchQuery(['Tenda Dome Biru'], '  tenda   biru  '), true);
});

test('matchesSearchQuery: haystack null/undefined diabaikan dengan aman', () => {
  assert.equal(matchesSearchQuery(['Tenda Dome', null, undefined], 'tenda'), true);
  assert.equal(matchesSearchQuery([null, undefined], 'tenda'), false);
});

// Koreksi koordinator poin 2 (brief cari-paket-barang-jual): "substring
// utuh (OR biasa, pola pencarian alat yang SUDAH ADA) selalu juga lolos
// AND-per-token" -- dibuktikan lewat perbandingan SUPERSET: untuk setiap
// kasus acak, kalau pola ALAT LAMA (satu string gabungan, `includes(q)`
// sederhana) bilang "cocok", `matchesSearchQuery` (AND-per-token) JUGA
// harus bilang "cocok" -- hasil AND-per-token tidak akan pernah lebih
// SEDIKIT dari hasil lama, cuma bisa SAMA atau lebih BANYAK. Ini
// menunjukkan menyamakan alat ke aturan ini (kalau disetujui Andi)
// aman dari sisi "kehilangan hasil yang sebelumnya ketemu".
function oldSingleSubstringMatch(combinedHaystack: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return combinedHaystack.toLowerCase().includes(q);
}

test('matchesSearchQuery adalah SUPERSET dari pola lama (single substring OR) -- bukti untuk follow-up alat', () => {
  const cases: { combined: string; fields: string[]; queries: string[] }[] = [
    { combined: 'Tenda Dome 4 Orang Biru', fields: ['Tenda Dome 4 Orang', 'Biru'], queries: ['tenda', 'biru', 'tenda biru', 'dome orang', ''] },
    { combined: 'Kompor Portable Gas', fields: ['Kompor Portable', 'Gas'], queries: ['kompor', 'portable gas', 'kompor gas', 'xyz'] },
    { combined: 'Carrier 60L', fields: ['Carrier', '60L'], queries: ['carrier', '60l', 'carrier 60l', '  carrier   60l  '] },
  ];
  for (const { combined, fields, queries } of cases) {
    for (const query of queries) {
      const oldResult = oldSingleSubstringMatch(combined, query);
      const newResult = matchesSearchQuery(fields, query);
      if (oldResult) {
        assert.equal(
          newResult,
          true,
          `superset gagal: pola lama cocok ("${combined}" vs "${query}") tapi matchesSearchQuery tidak -- AND-per-token semestinya tidak pernah lebih sedikit dari OR tunggal`,
        );
      }
      // newResult boleh true walau oldResult false (itu justru perbaikan
      // yang dimaksud brief ini, mis. kata tersebar di field berbeda) --
      // tidak diassert sebaliknya.
    }
  }
});

test('filterKeepingSelected: query kosong mengembalikan semua entry apa adanya (urutan asli)', () => {
  const entries = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const result = filterKeepingSelected(entries, '', (e) => [e.id], () => false);
  assert.deepEqual(result, entries);
});

test('filterKeepingSelected: entry terpilih tetap tampil walau tidak cocok kata kunci', () => {
  const entries = [
    { id: 'tenda', name: 'Tenda Dome' },
    { id: 'kompor', name: 'Kompor Portable' },
  ];
  const selected = new Set(['kompor']); // dipilih, tapi tidak cocok "tenda"
  const result = filterKeepingSelected(
    entries,
    'tenda',
    (e) => [e.name],
    (e) => selected.has(e.id),
  );
  assert.deepEqual(result.map((e) => e.id), ['tenda', 'kompor']);
});

test('filterKeepingSelected: tidak memindahkan urutan -- baris terpilih yang lolos filter tetap di posisi aslinya', () => {
  const entries = [
    { id: 'a', name: 'Alpha Tenda' },
    { id: 'b', name: 'Beta Lain' },
    { id: 'c', name: 'Charlie Tenda' },
  ];
  const selected = new Set(['b']);
  const result = filterKeepingSelected(
    entries,
    'tenda',
    (e) => [e.name],
    (e) => selected.has(e.id),
  );
  // 'a' dan 'c' cocok "tenda", 'b' ikut karena terpilih -- urutan HARUS
  // tetap a, b, c (urutan asli), bukan dipindah jadi yang cocok duluan.
  assert.deepEqual(result.map((e) => e.id), ['a', 'b', 'c']);
});

test('filterKeepingSelected: tidak ada yang cocok dan tidak ada yang terpilih -> kosong', () => {
  const entries = [{ id: 'a', name: 'Alpha' }];
  const result = filterKeepingSelected(entries, 'zzz', (e) => [e.name], () => false);
  assert.deepEqual(result, []);
});

// Koreksi koordinator (disetujui Andi, 30 Nov 2026): alat ikut memakai
// matchesSearchQuery di 4 tempat -- NewBookingModal.tsx (5 field: nama,
// kategori, varian, ukuran, warna), UbahAlatModal.tsx (3 field: nama,
// kategori, varian), ItemsScreen.tsx (5 field SAMA seperti NewBookingModal
// tapi "kode" bukan "kategori", dan TIDAK men-trim query), BundlesScreen.tsx
// pemilih komponen (1 field: nama, trim). Bukti SUPERSET per tempat --
// setiap kasus yang cocok di pola OR-tunggal LAMA wajib tetap cocok di
// matchesSearchQuery, termasuk field null dan kata kunci berspasi ganda
// di tengah/pinggir.

type FakeItem = { name: string; category: string | null; variant: string | null; size: string | null; color: string | null; code: string | null };

const SEARCH_FIXTURES: FakeItem[] = [
  { name: 'Tenda Dome 4 Orang', category: 'Tenda', variant: null, size: '4P', color: 'Biru' },
  { name: 'Kompor Portable', category: 'Masak', variant: 'Gas', size: null, color: null },
  { name: 'Carrier 60L', category: null, variant: null, size: '60L', color: 'Hitam' },
].map((f) => ({ ...f, code: f.name.slice(0, 3).toUpperCase() }));

const MULTI_WORD_QUERIES = [
  'tenda', 'TENDA', 'biru', 'tenda biru', 'biru tenda', 'dome orang', 'gas', 'kompor gas',
  'carrier hitam', '60l', 'tidak-ada-ini', '',
  'tenda  biru', // dua spasi di tengah
  '  tenda  ', // spasi berlebih di pinggir
];

test('NewBookingModal.tsx (5 field: nama/kategori/varian/ukuran/warna) -- matchesSearchQuery superset dari OR-tunggal lama', () => {
  function oldMatch(item: FakeItem, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      (item.category ?? '').toLowerCase().includes(q) ||
      (item.variant ?? '').toLowerCase().includes(q) ||
      (item.size ?? '').toLowerCase().includes(q) ||
      (item.color ?? '').toLowerCase().includes(q)
    );
  }
  for (const item of SEARCH_FIXTURES) {
    for (const query of MULTI_WORD_QUERIES) {
      const oldResult = oldMatch(item, query);
      const newResult = matchesSearchQuery([item.name, item.category, item.variant, item.size, item.color], query);
      if (oldResult) {
        assert.equal(newResult, true, `NewBookingModal superset gagal: "${item.name}" vs "${query}"`);
      }
    }
  }
});

test('UbahAlatModal.tsx (3 field: nama/kategori/varian) -- matchesSearchQuery superset dari OR-tunggal lama', () => {
  function oldMatch(item: FakeItem, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      (item.category ?? '').toLowerCase().includes(q) ||
      (item.variant ?? '').toLowerCase().includes(q)
    );
  }
  for (const item of SEARCH_FIXTURES) {
    for (const query of MULTI_WORD_QUERIES) {
      const oldResult = oldMatch(item, query);
      const newResult = matchesSearchQuery([item.name, item.category, item.variant], query);
      if (oldResult) {
        assert.equal(newResult, true, `UbahAlatModal superset gagal: "${item.name}" vs "${query}"`);
      }
    }
  }
});

test('ItemsScreen.tsx (5 field: nama/kode/varian/ukuran/warna, TIDAK trim) -- matchesSearchQuery superset dari OR-tunggal lama', () => {
  // Pola lama di ItemsScreen SENGAJA tidak .trim() query sebelum
  // dicocokkan -- dicek di sini supaya kasus itu TETAP superset walau
  // matchesSearchQuery sendiri trim duluan.
  function oldMatch(item: FakeItem, query: string): boolean {
    const q = query.toLowerCase(); // TIDAK di-trim, sengaja sama seperti kode lama.
    return (
      item.name.toLowerCase().includes(q) ||
      (item.code ?? '').toLowerCase().includes(q) ||
      (item.variant ?? '').toLowerCase().includes(q) ||
      (item.size ?? '').toLowerCase().includes(q) ||
      (item.color ?? '').toLowerCase().includes(q)
    );
  }
  for (const item of SEARCH_FIXTURES) {
    for (const query of MULTI_WORD_QUERIES) {
      const oldResult = oldMatch(item, query);
      const newResult = matchesSearchQuery([item.name, item.code, item.variant, item.size, item.color], query);
      if (oldResult) {
        assert.equal(newResult, true, `ItemsScreen superset gagal (query tidak di-trim di kode lama): "${item.name}" vs "${query}"`);
      }
    }
  }
});

test('BundlesScreen.tsx pemilih komponen (1 field: nama, trim) -- matchesSearchQuery superset dari OR-tunggal lama', () => {
  function oldMatch(item: FakeItem, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return item.name.toLowerCase().includes(q);
  }
  for (const item of SEARCH_FIXTURES) {
    for (const query of MULTI_WORD_QUERIES) {
      const oldResult = oldMatch(item, query);
      const newResult = matchesSearchQuery([item.name], query);
      if (oldResult) {
        assert.equal(newResult, true, `BundlesScreen superset gagal: "${item.name}" vs "${query}"`);
      }
    }
  }
});

// Brief 24 Des 2026 (kalender varian/ukuran/warna) -- kotak "Cari alat"
// Kalender Ketersediaan sebelumnya cuma OR-tunggal nama+kode (TANPA trim,
// sama pola ItemsScreen), diperluas ikut mencari varian/ukuran/warna.
test('CalendarScreen.tsx kotak cari alat (5 field: nama/kode/varian/ukuran/warna, TIDAK trim) -- matchesSearchQuery superset dari OR-tunggal lama', () => {
  function oldMatch(item: FakeItem, query: string): boolean {
    const q = query.toLowerCase(); // TIDAK di-trim, sengaja sama seperti kode lama.
    return item.name.toLowerCase().includes(q) || (item.code ?? '').toLowerCase().includes(q);
  }
  for (const item of SEARCH_FIXTURES) {
    for (const query of MULTI_WORD_QUERIES) {
      const oldResult = oldMatch(item, query);
      const newResult = matchesSearchQuery([item.name, item.code, item.variant, item.size, item.color], query);
      if (oldResult) {
        assert.equal(newResult, true, `CalendarScreen superset gagal: "${item.name}" vs "${query}"`);
      }
    }
  }
});
