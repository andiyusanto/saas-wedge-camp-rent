// Paritas keputusan isi otomatis tanggal kembali (brief Wasup 1 Des
// 2026, bagian 4) antara frontend (deriveAutoEndDate, utils/formatters.ts,
// dipakai NewBookingModal.tsx) dan Etalase (deriveAutoEndDateClient,
// vanilla JS DI DALAM <script> yang dirender routes/etalase.ts, runtime
// terpisah) -- pola sama pricingParity.test.ts/dueAtExampleParity.test.ts.
//
// Bedanya dari dua test paritas sebelumnya: logika Etalase di sini bukan
// fungsi TS yang bisa langsung diimpor, melainkan teks JS di dalam
// <script> yang dirender renderPage() -- jadi test ini memanggil
// renderPage() SUNGGUHAN (fixture minimal), mengekstrak <script> hasil
// render, lalu mengambil BLOK fungsi (localDateStr..deriveAutoEndDateClient)
// dari teks itu lewat pencocokan kurung kurawal dan menjalankannya lewat
// Function constructor -- bukan menyalin ulang teksnya secara manual ke
// test ini, supaya perubahan template di etalase.ts yang lupa ikut
// mengubah fungsi ini akan membuat test GAGAL (ekstraksi meleset atau
// hasilnya beda), bukan diam-diam lolos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PublicPageData } from '../../routes/etalase.js';
import { deriveAutoEndDate } from '../../../../frontend/src/utils/formatters.js';
import type { RentalDayMode } from '../../../../frontend/src/utils/formatters.js';

// Dummy SEBELUM import dinamis -- import statis ('../../routes/etalase.js')
// dieavaluasi lebih dulu dari statement APA PUN di file ini (hoisting ESM),
// jadi set env di sini TIDAK PERNAH keburu sebelum routes/etalase.ts
// (lewat lib/supabaseClient.ts) mengevaluasi `if (!url || !key) throw`.
// Dengan import DINAMIS, baris ini sungguh jalan lebih dulu -- test ini
// HARUS lulus tanpa .env sama sekali (dibuktikan dengan menjalankannya
// dari folder tanpa .env, lihat laporan). Tidak ada panggilan jaringan
// sungguhan di jalur renderPage() -- createAnonClient() cuma membuat
// instance klien, tidak connect.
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
  const withLogic = matches.find((m) => m[1].includes('deriveAutoEndDateClient'));
  if (!withLogic) throw new Error('Tidak menemukan <script> berisi deriveAutoEndDateClient di hasil render');
  return withLogic[1];
}

// Ekstrak dari penanda awal `fromMarker` sampai kurung kurawal fungsi
// `lastFunctionMarker` menutup (depth balik ke 0) -- mengambil SELURUH
// rentetan fungsi di antaranya apa adanya, termasuk komentar.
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
// localDateStr() dipakai addDaysStrClient() tapi didefinisikan FISIK lebih
// belakangan di script (dipanggil lewat var minDateStr) -- sah lewat
// hoisting fungsi dalam satu scope IIFE yang sama, tapi harus diekstrak
// TERPISAH (dua rentang berbeda di teks) lalu digabung untuk dievaluasi.
const localDateStrBlock = extractFunctionRange(scriptText, 'function localDateStr', 'function localDateStr');
const mainBlock = extractFunctionRange(scriptText, 'function addOneDayStr', 'function deriveAutoEndDateClient');
const extracted = `${localDateStrBlock}\n${mainBlock}`;

function buildClient(rentalDayMode: RentalDayMode): {
  deriveAutoEndDateClient: (
    startDateStr: string,
    currentEndDateStr: string,
    minDays: number | null,
    maxDays: number | null,
  ) => { endDate: string; minEnd: string; maxEnd: string | null };
} {
  // Teks yang diekstrak ikut membawa statement lain yang berada DI
  // ANTARA addOneDayStr dan deriveAutoEndDateClient di script asli
  // (formatDateConfirm, updateAvailConfirm, startInput.addEventListener
  // dkk) -- itu berjalan apa adanya, bukan dihapus, supaya ekstraksinya
  // tetap jujur mengikuti teks asli; cuma butuh stub `document`/
  // `startInput`/`endInput` minimal supaya tidak ReferenceError, nilainya
  // sendiri tidak memengaruhi deriveAutoEndDateClient yang diuji.
  const fakeElement = { addEventListener: () => {}, value: '', textContent: '' };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const factory = new Function(
    'rentalDayMode',
    'document',
    'startInput',
    'endInput',
    `${extracted}\nreturn { deriveAutoEndDateClient: deriveAutoEndDateClient };`,
  );
  return factory(
    rentalDayMode,
    { getElementById: () => ({ ...fakeElement }) },
    { ...fakeElement },
    { ...fakeElement },
  );
}

type Case = {
  label: string;
  start: string;
  currentEnd: string;
  min: number | null;
  max: number | null;
  mode: RentalDayMode;
  wantEndDate: string;
};

const cases: Case[] = [
  // Wasup: min=1, max=6, per_hari_kalender, kosong -> MIN (hari SAMA, bukan mulai+1).
  { label: 'Wasup min=1 max=6 kosong', start: '2026-12-07', currentEnd: '', min: 1, max: 6, mode: 'per_hari_kalender', wantEndDate: '2026-12-07' },
  // min & max, endDate lama masih valid (dalam [min,max]) -> dipertahankan.
  { label: 'min=1 max=6, endDate lama valid', start: '2026-12-07', currentEnd: '2026-12-09', min: 1, max: 6, mode: 'per_hari_kalender', wantEndDate: '2026-12-09' },
  // min & max, endDate lama TIDAK valid (lewat max) -> isi ulang ke MIN.
  { label: 'min=1 max=6, endDate lama lewat max', start: '2026-12-07', currentEnd: '2026-12-20', min: 1, max: 6, mode: 'per_hari_kalender', wantEndDate: '2026-12-07' },
  // Hanya max (tanpa min) -- perilaku LAMA: selalu ditimpa ke mulai+max.
  { label: 'hanya max=4', start: '2026-12-07', currentEnd: '2026-12-08', min: null, max: 4, mode: 'per_hari_kalender', wantEndDate: '2026-12-10' },
  // Hanya min -- perilaku LAMA: isi mulai+min kalau currentEnd kosong/tidak valid.
  { label: 'hanya min=2, kosong', start: '2026-12-07', currentEnd: '', min: 2, max: null, mode: 'per_hari_kalender', wantEndDate: '2026-12-08' },
  { label: 'hanya min=2, sudah valid', start: '2026-12-07', currentEnd: '2026-12-10', min: 2, max: null, mode: 'per_hari_kalender', wantEndDate: '2026-12-10' },
  // Koreksi koordinator 1 Des 2026: "hanya min" harus mengecek validitas
  // terhadap mulai+min, BUKAN cuma batas dasar mode -- currentEnd=mulai+1
  // (kurang dari 3 hari) wajib diisi ulang ke mulai+3, bukan dipertahankan.
  { label: 'hanya min=3, currentEnd kurang dari min', start: '2026-12-07', currentEnd: '2026-12-08', min: 3, max: null, mode: 'per_hari_kalender', wantEndDate: '2026-12-09' },
  // Tidak ada keduanya -- perilaku dasar mode.
  { label: 'tanpa min/max, per_hari_kalender, kosong', start: '2026-12-07', currentEnd: '', min: null, max: null, mode: 'per_hari_kalender', wantEndDate: '2026-12-07' },
  { label: 'tanpa min/max, per_malam, kosong', start: '2026-12-07', currentEnd: '', min: null, max: null, mode: 'per_malam', wantEndDate: '2026-12-08' },
  // min=1 per_malam -- tidak boleh hari sama (per_malam minimal 1 malam).
  { label: 'min=1 max=null, per_malam', start: '2026-12-07', currentEnd: '', min: 1, max: null, mode: 'per_malam', wantEndDate: '2026-12-08' },
  // min & max, per_malam.
  { label: 'min=2 max=5, per_malam, kosong', start: '2026-12-07', currentEnd: '', min: 2, max: 5, mode: 'per_malam', wantEndDate: '2026-12-09' },
];

for (const c of cases) {
  test(`deriveAutoEndDate frontend vs Etalase: ${c.label}`, () => {
    const frontendResult = deriveAutoEndDate(c.start, c.currentEnd, c.min, c.max, c.mode);
    const { deriveAutoEndDateClient } = buildClient(c.mode);
    const etalaseResult = deriveAutoEndDateClient(c.start, c.currentEnd, c.min, c.max);

    assert.equal(frontendResult.endDate, c.wantEndDate, `frontend endDate meleset untuk ${c.label}`);
    assert.equal(etalaseResult.endDate, c.wantEndDate, `Etalase endDate meleset untuk ${c.label}`);
    assert.deepEqual(etalaseResult, frontendResult, `Etalase dan frontend tidak sepakat untuk ${c.label}`);
  });
}

test('startDate kosong -- tidak menghasilkan NaN/Invalid Date di kedua sisi', () => {
  const frontendResult = deriveAutoEndDate('', '2026-12-10', 1, 6, 'per_hari_kalender');
  const { deriveAutoEndDateClient } = buildClient('per_hari_kalender');
  const etalaseResult = deriveAutoEndDateClient('', '2026-12-10', 1, 6);
  assert.deepEqual(frontendResult, { endDate: '', minEnd: '', maxEnd: null });
  assert.deepEqual(etalaseResult, frontendResult);
});
