// Backfill foto LAMA (items/bundles/sale_items) yang belum WebP ke WebP
// terkompresi -- brief foto Etalase lambat/gagal dimuat, 20 Des 2026.
// Pasangan untuk perbaikan sisi-upload di backend/src/lib/imageEncode.ts
// (foto BARU sudah otomatis WebP sejak itu) -- script ini cuma untuk foto
// yang SUDAH TERLANJUR tersimpan sebagai PNG/JPEG besar sebelum perbaikan
// itu ada.
//
// DEFAULT = DRY-RUN (tidak menulis apa pun). Mode tulis WAJIB --apply.
//
// PENTING -- batasan sengaja (CLAUDE.md bagian 10, keputusan Andi
// 12 Des 2026): perubahan data produksi (termasuk lewat skrip ini) HANYA
// Andi yang boleh menjalankannya. Sesi Claude TIDAK BOLEH menjalankan
// --apply tanpa --business-id demo.
//
// Pakai:
//   node --env-file=backend/.env scripts/backfill-photos-webp.mjs [opsi]
//
// Opsi:
//   --apply                 Tulis sungguhan (default: dry-run, tanpa tulis)
//   --business-id <uuid>    Batasi ke satu business (atau literal "demo")
//   --min-kb <n>             Anggap "besar" kalau > n KB meski sudah .webp (default 300)
//   --concurrency <n>        Jumlah foto diproses paralel (default 4)
//   --csv <path>              Lokasi log CSV (default scripts/backfill-photos-webp-log.csv)
//
// Butuh (dari environment, TIDAK PERNAH dicetak ke layar):
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY (anon -- cukup untuk --business-id demo
//     lewat login demo owner), ATAU SUPABASE_SERVICE_ROLE_KEY (wajib untuk
//     menyapu LINTAS business tanpa --business-id -- bypass RLS, HANYA
//     dipegang Andi, TIDAK ada di env sesi Claude manapun).
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME
//     (untuk upload ulang -- download cukup lewat URL publik, tanpa kredensial).
//
// Idempoten: baris yang `image_url`-nya sudah berakhiran .webp DAN berukuran
// <= --min-kb dilewati (skip), bukan diproses ulang.

import { createClient } from '@supabase/supabase-js';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import ws from 'ws';

// Node 20 (dipakai sesi ini) tidak punya WebSocket bawaan untuk
// @supabase/realtime-js -- script ini tidak pernah memakai Realtime sama
// sekali, tapi konstruktor client tetap menyiapkannya. Suplai `ws` supaya
// tidak crash, murni demi kompatibilitas Node, tidak dipakai aktif.
const SUPABASE_CLIENT_OPTIONS = { auth: { persistSession: false }, realtime: { transport: ws } };

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const CSV_PATH = argOf('--csv') ?? 'scripts/backfill-photos-webp-log.csv';
const MIN_KB = Number(argOf('--min-kb') ?? '300');
const CONCURRENCY = Math.max(1, Math.min(10, Number(argOf('--concurrency') ?? '4')));
const RAW_BUSINESS_ID = argOf('--business-id') ?? null;

const DEMO_OWNER_EMAIL = process.env.DEMO_OWNER_EMAIL ?? 'demo.pemilik@sewalog.test';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'CobaSewalog2026';

const SUPABASE_URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? null;

const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME;

const ITEM_PHOTO_MAX_DIMENSION = 1000;
const ITEM_PHOTO_WEBP_QUALITY = 80;

function argOf(flag) {
  const i = args.indexOf(flag);
  if (i === -1) return undefined;
  return args[i + 1];
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

if (!SUPABASE_URL || !ANON_KEY) {
  fail('SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY belum ada di environment (jalankan lewat --env-file=backend/.env).');
}
if (APPLY && (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME)) {
  fail('Mode --apply butuh kredensial R2 lengkap di environment (R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET_NAME).');
}

let resolvedBusinessId = RAW_BUSINESS_ID;
let supabase;

async function resolveClientAndBusiness() {
  if (RAW_BUSINESS_ID === 'demo' || RAW_BUSINESS_ID === null) {
    // Tanpa service role: satu-satunya jalur yang bisa menulis lewat RLS
    // adalah login sebagai pemilik business itu sendiri -- untuk sweep
    // lintas-business (RAW_BUSINESS_ID===null) TANPA service role, ini
    // TIDAK BISA jalan (dicegat di bawah).
    if (RAW_BUSINESS_ID === null && !SERVICE_ROLE_KEY) {
      fail(
        'Menyapu LINTAS business (tanpa --business-id) butuh SUPABASE_SERVICE_ROLE_KEY di environment (bypass RLS). ' +
          'Untuk --business-id demo, anon key + login demo sudah cukup.',
      );
    }
    if (SERVICE_ROLE_KEY) {
      supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, SUPABASE_CLIENT_OPTIONS);
    } else {
      supabase = createClient(SUPABASE_URL, ANON_KEY, SUPABASE_CLIENT_OPTIONS);
      const { data, error } = await supabase.auth.signInWithPassword({ email: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD });
      if (error) fail(`Gagal login akun demo: ${error.message}`);
      const { data: biz, error: bizErr } = await supabase
        .from('businesses')
        .select('id')
        .eq('owner_id', data.user.id)
        .limit(1)
        .maybeSingle();
      if (bizErr || !biz) fail(`Gagal menemukan business demo: ${bizErr?.message ?? 'tidak ditemukan'}`);
      resolvedBusinessId = biz.id;
    }
    return;
  }

  // --business-id <uuid> spesifik (bukan literal "demo") -- butuh service
  // role (tidak praktis minta Andi login manual sebagai tiap vendor).
  if (!SERVICE_ROLE_KEY) {
    fail('--business-id <uuid> (bukan "demo") butuh SUPABASE_SERVICE_ROLE_KEY di environment.');
  }
  supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, SUPABASE_CLIENT_OPTIONS);
}

function needsReencode(url, sizeBytes) {
  const isWebp = /\.webp($|\?)/i.test(url);
  if (!isWebp) return true;
  return sizeBytes > MIN_KB * 1024;
}

async function fetchImageBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} saat mengunduh ${url}`);
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

let s3Client = null;
function getS3Client() {
  if (s3Client) return s3Client;
  s3Client = new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  });
  return s3Client;
}

async function uploadWebp(key, buffer) {
  await getS3Client().send(
    new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key, Body: buffer, ContentType: 'image/webp' }),
  );
  const base = process.env.R2_PUBLIC_URL ?? '';
  return `${base.replace(/\/$/, '')}/${key}`;
}

// table: nama tabel; idCol: kolom id; folderPrefix: folder R2 (pola sama
// routes/uploads.ts -- items/{businessId}/..., bundles/{businessId}/...,
// sale-items/{businessId}/...).
const TARGETS = [
  { table: 'items', folder: 'items' },
  { table: 'bundles', folder: 'bundles' },
  { table: 'sale_items', folder: 'sale-items' },
];

async function fetchCandidateRows(table, businessId) {
  let query = supabase.from(table).select('id, business_id, image_url').not('image_url', 'is', null);
  if (businessId) query = query.eq('business_id', businessId);
  const rows = [];
  const PAGE = 500;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await query.range(offset, offset + PAGE - 1).order('id');
    if (error) throw new Error(`Gagal membaca ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

async function processRow(table, folder, row, csvRows, counters) {
  const { id, business_id: businessId, image_url: oldUrl } = row;
  try {
    const bytes = await fetchImageBytes(oldUrl);
    if (!needsReencode(oldUrl, bytes.length)) {
      counters.skipped += 1;
      return;
    }

    const webp = await sharp(bytes)
      .rotate()
      .resize(ITEM_PHOTO_MAX_DIMENSION, ITEM_PHOTO_MAX_DIMENSION, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: ITEM_PHOTO_WEBP_QUALITY })
      .toBuffer();

    counters.processed += 1;
    counters.bytesBefore += bytes.length;
    counters.bytesAfter += webp.length;

    if (!APPLY) {
      csvRows.push([table, id, oldUrl, '(dry-run, belum diunggah)', bytes.length, webp.length]);
      console.log(`[dry-run] ${table}/${id}: ${(bytes.length / 1024).toFixed(0)}KB -> ~${(webp.length / 1024).toFixed(0)}KB`);
      return;
    }

    const newKey = `${folder}/${businessId}/${randomUUID()}.webp`;
    const newUrl = await uploadWebp(newKey, webp);

    // `count: 'exact'` PostgREST kembali null lewat supabase-js untuk
    // UPDATE (header count tidak selalu tersedia bareng return=representation),
    // jadi verifikasi "tepat 1 baris" dari PANJANG `data` yang dikembalikan,
    // bukan dari `count` -- lebih diandalkan, diuji langsung terhadap demo.
    const { data: updatedRows, error: updateError } = await supabase
      .from(table)
      .update({ image_url: newUrl })
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id');
    if (updateError) throw new Error(`Gagal UPDATE ${table}/${id}: ${updateError.message}`);
    if (!updatedRows || updatedRows.length !== 1) {
      throw new Error(`UPDATE ${table}/${id} mengenai ${updatedRows?.length ?? 0} baris, diharapkan tepat 1 -- dibatalkan untuk baris ini.`);
    }

    csvRows.push([table, id, oldUrl, newUrl, bytes.length, webp.length]);
    console.log(`[apply] ${table}/${id}: ${(bytes.length / 1024).toFixed(0)}KB -> ${(webp.length / 1024).toFixed(0)}KB (${newUrl})`);
  } catch (err) {
    counters.failed += 1;
    counters.failures.push(`${table}/${id}: ${err.message}`);
    console.error(`[gagal] ${table}/${id}: ${err.message}`);
  }
}

async function runPool(items, worker, concurrency) {
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const i = cursor++;
      await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
}

async function main() {
  await resolveClientAndBusiness();

  console.log(`Mode: ${APPLY ? 'APPLY (menulis sungguhan)' : 'DRY-RUN (tidak menulis apa pun)'}`);
  console.log(`Business: ${resolvedBusinessId ?? '(semua business)'}`);
  console.log(`Ambang "besar": > ${MIN_KB}KB (atau bukan .webp sama sekali)`);

  const csvRows = [['table', 'id', 'old_url', 'new_url', 'bytes_before', 'bytes_after']];
  const counters = { processed: 0, skipped: 0, failed: 0, bytesBefore: 0, bytesAfter: 0, failures: [] };

  for (const { table, folder } of TARGETS) {
    const rows = await fetchCandidateRows(table, resolvedBusinessId);
    console.log(`\n== ${table}: ${rows.length} baris berfoto ditemukan ==`);
    await runPool(rows, (row) => processRow(table, folder, row, csvRows, counters), CONCURRENCY);
  }

  writeFileSync(CSV_PATH, csvRows.map((r) => r.map((c) => String(c).replace(/"/g, '""')).map((c) => `"${c}"`).join(',')).join('\n'));

  console.log('\n===== RINGKASAN =====');
  console.log(`Diproses: ${counters.processed}`);
  console.log(`Dilewati (sudah webp & kecil): ${counters.skipped}`);
  console.log(`Gagal: ${counters.failed}`);
  if (counters.processed > 0) {
    console.log(`Total sebelum: ${(counters.bytesBefore / 1024 / 1024).toFixed(2)}MB`);
    console.log(`Total sesudah: ${(counters.bytesAfter / 1024 / 1024).toFixed(2)}MB`);
  }
  if (counters.failures.length > 0) {
    console.log('\nDaftar gagal:');
    for (const f of counters.failures) console.log(`  - ${f}`);
  }
  console.log(`\nLog CSV ditulis ke: ${CSV_PATH}`);
  if (!APPLY) console.log('\n(Dry-run -- tidak ada file/baris yang diubah. Tambahkan --apply untuk menulis sungguhan.)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
