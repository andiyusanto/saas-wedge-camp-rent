// Paritas pencocokan pencarian Etalase (brief 22 Des 2026, peminta
// Mahasakti, research/brief-etalase-pencarian-2026-12.md) antara
// frontend (matchesSearchQuery, frontend/src/utils/search.ts, dipakai
// NewBookingModal.tsx/UbahAlatModal.tsx/Katalog) dan Etalase
// (etalaseMatchesSearchQuery, vanilla JS DI DALAM <script> yang
// dirender routes/etalase.ts) -- pola sama autoEndDateParity.test.ts:
// panggil renderPage() sungguhan, ekstrak teks fungsi dari <script>
// hasil render lewat pencocokan kurung kurawal, jalankan lewat Function
// constructor -- bukan menyalin ulang teksnya secara manual, supaya
// perubahan di etalase.ts yang lupa ikut mengubah fungsi ini akan
// membuat test GAGAL (ekstraksi meleset atau hasilnya beda), bukan
// diam-diam lolos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData } from '../../routes/etalase.js';
import { matchesSearchQuery } from '../../../../frontend/src/utils/search.js';

// Dummy SEBELUM import dinamis -- lihat alasan lengkap di
// autoEndDateParity.test.ts (import statis dieavaluasi lebih dulu
// lewat hoisting ESM, jadi set env harus terjadi sebelum routes/
// etalase.ts dievaluasi lewat import dinamis).
process.env.SUPABASE_URL ??= 'https://example-dummy.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'dummy-publishable-key';
process.env.PUBLIC_BASE_URL ??= 'https://example.test';

const { renderPage } = await import('../../routes/etalase.js');

const fixturePage: PublicPageData = {
  business_name: 'Toko Uji Coba',
  logo_url: null,
  description: null,
  address: null,
  regency_name: null,
  district_name: null,
  timezone: 'Asia/Jakarta',
  operating_hours: null,
  public_phone: null,
  writable: true,
  terms_content: null,
  return_deadline_time: null,
  return_deadline_next_day: null,
  items: [],
  bundles: [],
};

function extractScriptBlock(html: string): string {
  const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const withLogic = matches.find((m) => m[1].includes('etalaseMatchesSearchQuery'));
  if (!withLogic) throw new Error('Tidak menemukan <script> berisi etalaseMatchesSearchQuery di hasil render');
  return withLogic[1];
}

function extractFunctionRange(scriptText: string, fromMarker: string, lastFunctionMarker: string): string {
  const start = scriptText.indexOf(fromMarker);
  if (start === -1) throw new Error(`marker awal tidak ditemukan: ${fromMarker}`);
  const lastStart = scriptText.indexOf(lastFunctionMarker, start);
  if (lastStart === -1) throw new Error(`marker akhir tidak ditemukan: ${lastFunctionMarker}`);
  const braceOpen = scriptText.indexOf('{', lastStart);
  let depth = 0;
  let i = braceOpen;
  for (; i < scriptText.length; i++) {
    if (scriptText[i] === '{') depth++;
    else if (scriptText[i] === '}') {
      depth--;
      if (depth === 0) {
        i++;
        break;
      }
    }
  }
  return scriptText.slice(start, i);
}

const renderedHtml = renderPage(fixturePage, 'toko-uji-coba', {} as unknown as import('express').Request, true);
const scriptText = extractScriptBlock(renderedHtml);
const extracted = extractFunctionRange(scriptText, 'function etalaseTokenizeSearchQuery', 'function etalaseMatchesSearchQuery');

// eslint-disable-next-line @typescript-eslint/no-implied-eval
const factory = new Function(`${extracted}\nreturn { etalaseMatchesSearchQuery: etalaseMatchesSearchQuery };`);
const { etalaseMatchesSearchQuery } = factory() as {
  etalaseMatchesSearchQuery: (haystacks: (string | null | undefined)[], query: string) => boolean;
};

type Case = {
  label: string;
  haystacks: (string | null | undefined)[];
  query: string;
  want: boolean;
};

const cases: Case[] = [
  { label: 'query kosong -> cocok semua', haystacks: ['Tenda Dome'], query: '', want: true },
  { label: 'query spasi saja -> cocok semua', haystacks: ['Tenda Dome'], query: '   ', want: true },
  { label: 'substring cocok', haystacks: ['Tenda Dome'], query: 'dome', want: true },
  { label: 'case-insensitive', haystacks: ['Tenda Dome'], query: 'TENDA', want: true },
  { label: 'AND antar-kata, satu token tidak cocok -> gagal', haystacks: ['Tenda Dome'], query: 'tenda biru', want: false },
  { label: 'AND antar-kata, semua token cocok', haystacks: ['Tenda Dome Besar'], query: 'tenda besar', want: true },
  { label: 'OR antar-field (paket + komponen)', haystacks: ['Paket Camping', 'Tenda Dome', 'Kompor'], query: 'kompor', want: true },
  // AND antar-kata tidak mensyaratkan SATU field yang sama -- tiap token
  // dicek independen ke SELURUH haystack (OR), jadi "tenda" (cocok
  // komponen 1) dan "kompor" (cocok komponen 2) tetap dianggap cocok.
  { label: 'AND antar-kata lintas haystang berbeda tetap cocok', haystacks: ['Paket Camping', 'Tenda Dome', 'Kompor'], query: 'tenda kompor', want: true },
  { label: 'OR antar-field, token tidak ketemu di haystack manapun -> gagal', haystacks: ['Paket Camping', 'Tenda Dome', 'Kompor'], query: 'tenda carrier', want: false },
  { label: 'haystack null diperlakukan string kosong', haystacks: [null, 'Kompor'], query: 'kompor', want: true },
  { label: 'haystack undefined diperlakukan string kosong', haystacks: [undefined, 'Kompor'], query: 'tidakada', want: false },
  { label: 'barang jual satu elemen', haystacks: ['Baterai AA'], query: 'baterai', want: true },
  { label: 'tidak ketemu sama sekali', haystacks: ['Tenda Dome'], query: 'carrier', want: false },
];

for (const c of cases) {
  test(`matchesSearchQuery frontend vs Etalase: ${c.label}`, () => {
    const frontendResult = matchesSearchQuery(c.haystacks, c.query);
    const etalaseResult = etalaseMatchesSearchQuery(c.haystacks, c.query);
    assert.equal(frontendResult, c.want, `frontend meleset untuk ${c.label}`);
    assert.equal(etalaseResult, c.want, `Etalase meleset untuk ${c.label}`);
    assert.equal(etalaseResult, frontendResult, `Etalase dan frontend tidak sepakat untuk ${c.label}`);
  });
}
