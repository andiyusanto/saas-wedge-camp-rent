// Reset & reseed satu akun demo (owner + karyawan) untuk ditunjukkan ke calon
// vendor. Port dari scripts/seed-demo.mjs (CLI) supaya bisa dipicu juga dari
// tombol di layar login (lihat routes/demo.ts) — logika-nya SENGAJA sama
// persis, jaga tetap sinkron kalau salah satu diubah.
//
// SELALU beroperasi cuma di satu business demo yang dikunci lewat
// DEMO_OWNER_EMAIL/DEMO_PASSWORD — tidak pernah menerima business_id dari
// pemanggil, supaya endpoint publik yang memakai ini (routes/demo.ts) tidak
// bisa disalahgunakan untuk menyentuh data vendor asli.

import { todayInWIB, addDays } from './dates.js';
import { computeItemRentalPrice, type ItemDayRates } from './pricing.js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const ANON_KEY = process.env.SUPABASE_PUBLISHABLE_KEY!;

const OWNER_EMAIL = process.env.DEMO_OWNER_EMAIL ?? 'demo.pemilik@sewalog.test';
const KARYAWAN_EMAIL = process.env.DEMO_KARYAWAN_EMAIL ?? 'demo.karyawan@sewalog.test';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'CobaSewalog2026';
const BUSINESS_NAME = 'Demo — Coba Sewalog';

// Logo placeholder demo (migration 035) — badge "DC" rekaan, warna token
// UI (#2B4739/#F1EEE2), BUKAN logo Sewalog dan tidak menyerupai brand
// nyata. Diupload SEKALI ke R2 (sama pola seperti R2_BASE foto alat di
// bawah — object sudah ada, cukup direferensikan lewat URL, bukan
// diupload ulang tiap reset).
const DEMO_LOGO_URL = 'https://image.sewalog.com/logos/a8d1e327-5e1a-4d5e-b657-489c93a46e36/demo-placeholder.png';

function selfApiBaseUrl(): string {
  // Panggil diri sendiri lewat localhost, bukan URL publik — booking dibuat
  // lewat endpoint backend asli (bukan insert langsung ke tabel) supaya
  // nomor booking/validasi kapasitas/audit trail tetap konsisten, tanpa
  // perlu tahu domain publiknya sendiri di Render.
  return `http://localhost:${process.env.PORT ?? 3001}`;
}

// Lewat todayInWIB()/addDays() (bukan Date lokal server + toISOString), biar
// tidak kena jebakan pergeseran tanggal yang sama seperti dijelaskan di
// lib/dates.ts — Sewalog pakai WIB (UTC+7) sebagai default timezone.
function todayPlus(days: number): string {
  return addDays(todayInWIB(), days);
}

// Sabtu terdekat SETELAH hari ini (kalau hari ini sendiri Sabtu, maju ke
// Sabtu minggu depan — menghindari ambiguitas "akhir pekan yang separuh
// sudah lewat"), dipakai buat skenario demo "satu alat penuh di akhir
// pekan" (lihat resetDemoData() di bawah).
function nextWeekend(): { saturday: string; sunday: string } {
  const today = todayInWIB();
  const [y, m, d] = today.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Minggu..6=Sabtu
  let toSaturday = (6 - dow + 7) % 7;
  if (toSaturday === 0) toSaturday = 7;
  const saturday = addDays(today, toSaturday);
  return { saturday, sunday: addDays(saturday, 1) };
}

// Sama persis dengan rentalDays() di frontend/src/utils/formatters.ts —
// mode HARUS cocok dengan businesses.rental_day_mode toko demo (lihat
// DEMO_RENTAL_DAY_MODE di bawah), supaya total_price yang dihitung di
// sini (lalu dikirim ke POST /bookings sungguhan) konsisten dengan
// snapshot yang backend simpan di baris bookings yang dibuat.
function rentalDays(start: string, end: string, mode: 'per_malam' | 'per_hari_kalender'): number {
  const ms = new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime();
  const nights = Math.round(ms / 86_400_000);
  return mode === 'per_malam' ? Math.max(1, nights) : Math.max(1, nights + 1);
}

// Cara hitung durasi sewa (migration 049) — toko demo SENGAJA dibiarkan
// pakai DEFAULT 'per_malam' (tidak diatur eksplisit lewat PATCH apa
// pun di sini, kolom businesses.rental_day_mode sudah default ke ini),
// jadi seed data di sini juga dihitung dengan mode yang sama supaya
// total_price yang dikirim konsisten dengan snapshot yang backend buat.
const DEMO_RENTAL_DAY_MODE: 'per_malam' | 'per_hari_kalender' = 'per_malam';

type AuthSession = { access_token: string; user: { id: string; email: string } };

async function authRequest(path: string, body: unknown): Promise<{ ok: boolean; json: any }> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, json };
}

async function signInOrSignUp(email: string, password: string): Promise<AuthSession> {
  const signIn = await authRequest('token?grant_type=password', { email, password });
  if (signIn.ok) return signIn.json;

  const signUp = await authRequest('signup', { email, password });
  if (!signUp.ok) throw new Error(`Gagal signup/login ${email}: ${JSON.stringify(signUp.json)}`);
  if (signUp.json.access_token) return signUp.json;

  const retry = await authRequest('token?grant_type=password', { email, password });
  if (retry.ok) return retry.json;
  throw new Error(
    `User ${email} kebuat tapi tidak dapat sesi login langsung — cek toggle "Confirm email" di Supabase Auth.`,
  );
}

type FetchInit = Omit<RequestInit, 'headers'> & { headers?: Record<string, string> };

async function rest<T = any>(path: string, token: string, init: FetchInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    apikey: ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...(init.headers ?? {}),
  };
  if (init.method && init.method !== 'GET' && !headers.Prefer) headers.Prefer = 'return=representation';

  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`REST ${init.method ?? 'GET'} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json as T;
}

async function selfApi<T = any>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${selfApiBaseUrl()}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`API ${init.method ?? 'GET'} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json as T;
}

// Sisa unit TERKECIL di antara startDate..startDate+days-1, lewat endpoint
// GET /api/availability yang sudah ada (dipakai juga oleh Kalender
// Ketersediaan) — SENGAJA bukan reimplementasi usedUnitsOn() sendiri di
// sini, supaya "penuh" yang dicatat di data demo selalu sepakat persis
// dengan validasi kapasitas POST /bookings yang sungguhan (termasuk
// booking 'aktif' yang sudah lewat end_date dan belum diproses — itu
// blokir TANPA BATAS WAKTU, lihat usedUnitsOn() di lib/availability.ts —
// dan jeda persiapan/readiness_hours kalau ada), bukan cuma kasus yang
// kebetulan sudah diketahui sekarang.
async function remainingUnits(itemCode: string, startDate: string, days: number, token: string): Promise<number> {
  const resp = await selfApi<{ items: { code: string; remaining: number[] }[] }>(
    `/api/availability?start_date=${startDate}&days=${days}`,
    token,
  );
  const item = resp.items.find((i) => i.code === itemCode);
  if (!item) throw new Error(`remainingUnits: item ${itemCode} tidak ditemukan di /api/availability`);
  return Math.min(...item.remaining);
}

type ItemDef = {
  code: string;
  name: string;
  category: string;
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
  description: string | null;
  condition_note: string | null;
  image_url: string | null;
};

// Foto CC-licensed dari Wikimedia Commons, diunggah sekali lewat endpoint
// upload asli (/api/uploads/item-image) ke R2 — bukan link langsung ke
// Wikimedia, supaya konsisten dengan alur foto vendor sungguhan dan tidak
// bergantung ketersediaan Wikimedia saat demo. Sumber: EurekaTent.JPG (CC
// BY-SA 3.0, SriMesh), Mummy_bag.jpg (public domain), IWATANI_PORTABLE_GAS
// _STOVE.jpg (CC BY-SA 4.0, Dinkun Chen), Self-inflating_mat.jpg (CC BY
// 3.0, Pierrelagrange), Berghaus_Vulcan.jpg (CC BY-SA 2.5, LHOON),
// Petzl_Zoom_headlamp.jpg (CC BY 2.0, Olgierd/Flickr).
const R2_BASE = 'https://image.sewalog.com/items/a8d1e327-5e1a-4d5e-b657-489c93a46e36';

const ITEM_DEFS: ItemDef[] = [
  {
    code: 'TND-01',
    name: 'Tenda Dome 4 Orang',
    category: 'Tenda',
    variant: 'Family Series',
    size: null,
    color: 'Hijau Army',
    total_units: 8,
    // Contoh harga bertingkat per-hari (migration 034) — pola nyata dari
    // vendor pilot: hari 1 Rp30rb, hari 2 Rp20rb, hari 3 dst Rp10rb/hari
    // (4 hari = 30+20+10+10 = 70rb, 7 hari = 30+20+10+10+10+10+10 = 100rb).
    // Satu-satunya alat demo yang sengaja diubah pola harganya — alat lain
    // tetap dibackfill setara perilaku lamanya (lihat migration 034).
    price_per_day: 30000,
    day2_rate: 20000,
    day3_rate: 10000,
    day4_rate: 10000,
    day5_rate: 10000,
    extra_day_rate: 10000,
    // Contoh jeda persiapan (migration 028, satuan jam) — tenda butuh 24 jam
    // diangin-anginkan sebelum disewa lagi, supaya fitur ini kelihatan aktif
    // di demo. Alat lain (headlamp, kompor) sengaja tetap 0 — item-item itu
    // realistis cukup dilap sebentar, tidak butuh jeda sama sekali.
    readiness_hours: 24,
    description: 'Tenda dome kapasitas 4 orang, cocok untuk keluarga/kelompok kecil.',
    condition_note: 'Kondisi baik, sudah dicek waterproof.',
    image_url: `${R2_BASE}/06373295-e87c-48a1-8608-370aea0feceb.jpg`,
  },
  {
    code: 'SB-02',
    name: 'Sleeping Bag Dewasa',
    category: 'Perlengkapan Tidur',
    variant: null,
    size: 'Dewasa',
    color: 'Merah',
    total_units: 15,
    // Setara perilaku lama (diskon setelah 3 hari jadi 10rb/hari): hari
    // 1-3 ikut harga normal, hari 4 dst ikut tarif diskon.
    price_per_day: 15000,
    day2_rate: 15000,
    day3_rate: 15000,
    day4_rate: 10000,
    day5_rate: 10000,
    extra_day_rate: 10000,
    readiness_hours: 0,
    description: 'Sleeping bag ukuran dewasa, tahan suhu dingin dataran tinggi.',
    condition_note: null,
    image_url: `${R2_BASE}/e392549d-1895-4e68-a4b4-eae8d496a6f3.jpg`,
  },
  {
    code: 'KP-03',
    name: 'Kompor Portable + Gas',
    category: 'Perlengkapan Masak',
    variant: null,
    size: null,
    color: null,
    total_units: 6,
    // Flat (tidak pernah pakai diskon di model lama) — semua tingkat
    // sama dengan harga normal.
    price_per_day: 20000,
    day2_rate: 20000,
    day3_rate: 20000,
    day4_rate: 20000,
    day5_rate: 20000,
    extra_day_rate: 20000,
    readiness_hours: 0,
    description: 'Kompor portable lengkap dengan tabung gas kecil.',
    condition_note: null,
    image_url: `${R2_BASE}/34d26f85-c0b4-4b53-810a-5d7c8d43165a.jpg`,
  },
  {
    code: 'MT-04',
    name: 'Matras Camping',
    category: 'Perlengkapan Tidur',
    variant: null,
    size: null,
    color: null,
    total_units: 20,
    // Flat.
    price_per_day: 10000,
    day2_rate: 10000,
    day3_rate: 10000,
    day4_rate: 10000,
    day5_rate: 10000,
    extra_day_rate: 10000,
    readiness_hours: 0,
    description: null,
    condition_note: null,
    image_url: `${R2_BASE}/20f6d80c-8489-4f12-b1ba-f430615b013d.jpg`,
  },
  {
    code: 'CR-05',
    name: 'Carrier 60L',
    category: 'Tas',
    variant: 'Trekking Series',
    size: '60L',
    color: 'Hijau Army',
    total_units: 10,
    // Setara perilaku lama (diskon setelah 5 hari jadi 25rb/hari): hari
    // 1-5 ikut harga normal, hari 6 dst ikut tarif diskon.
    price_per_day: 35000,
    day2_rate: 35000,
    day3_rate: 35000,
    day4_rate: 35000,
    day5_rate: 35000,
    extra_day_rate: 25000,
    // Contoh kedua jeda persiapan (selain Tenda Dome) — carrier butuh dicek
    // jahitan/kebersihan lebih menyeluruh (48 jam = 2 hari kalender).
    readiness_hours: 48,
    description: 'Tas carrier 60 liter, cocok untuk pendakian 2-4 hari.',
    condition_note: null,
    image_url: `${R2_BASE}/eb953a9a-5339-4962-8338-c7616e5d2edc.jpg`,
  },
  {
    code: 'HL-06',
    name: 'Headlamp LED',
    category: 'Penerangan',
    variant: null,
    size: null,
    color: 'Hitam',
    total_units: 12,
    // Flat.
    price_per_day: 8000,
    day2_rate: 8000,
    day3_rate: 8000,
    day4_rate: 8000,
    day5_rate: 8000,
    extra_day_rate: 8000,
    readiness_hours: 0,
    description: null,
    condition_note: null,
    image_url: `${R2_BASE}/61a5169f-d1ec-4e7f-8ecd-ac872d7d0445.jpg`,
  },
];

export type DemoResetResult = {
  businessId: string;
  businessName: string;
  ownerEmail: string;
  karyawanEmail: string;
  password: string;
};

export async function resetDemoData(): Promise<DemoResetResult> {
  if (!SUPABASE_URL || !ANON_KEY) {
    throw new Error('SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY belum dikonfigurasi di server.');
  }

  const owner = await signInOrSignUp(OWNER_EMAIL, DEMO_PASSWORD);
  const ownerToken = owner.access_token;
  const ownerId = owner.user.id;

  const businesses = await rest<{ id: string; name: string }[]>(
    `businesses?select=id,name&owner_id=eq.${ownerId}`,
    ownerToken,
  );
  let businessId: string;

  if (businesses.length === 0) {
    // Prefer: return=minimal di dua insert ini SENGAJA — lihat catatan sama
    // di scripts/seed-demo.mjs soal RLS read-back yang kena is_member_of()
    // sebelum baris business_members-nya sendiri ada.
    businessId = crypto.randomUUID();
    await rest('businesses', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        id: businessId,
        owner_id: ownerId,
        name: BUSINESS_NAME,
        owner_name: 'Pemilik Demo',
        phone: '081234567890',
        address: 'Jl. Coba Sewalog No. 1, Malang',
      }),
    });
    await rest('business_members', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ business_id: businessId, user_id: ownerId, role: 'owner', email: OWNER_EMAIL }),
    });
  } else {
    businessId = businesses[0].id;
  }

  // Kota Malang — dipakai sebagai baku businesses.regency_id DAN
  // public_pages.regency_id di bawah (lihat juga blok Etalase Online).
  const [malangRegency] = await rest<{ id: string }[]>(
    `regencies?select=id&name=eq.Kota Malang`,
    ownerToken,
  );

  // Idempotent di setiap reset (bukan cuma saat pertama dibuat) — SELALU
  // dipatch ulang ke nilai BAKU, tidak cuma logo. Bug 10 Nov 2026: Info
  // Usaha (nama, nama pemilik, telepon, alamat, kota/kecamatan, toleransi
  // telat) dan pengaturan rental (min/maks paket, batas H-N ubah jadwal)
  // bisa diubah pengunjung demo lewat tab Kelola Usaha, dan sebelum ini
  // TIDAK PERNAH direset — pengunjung berikutnya melihat data pribadi
  // orang lain. timezone/rental_day_mode/min/maks/H-N kebetulan sudah
  // null/default di DB kalau belum pernah disentuh (makanya baru ketahuan
  // lewat Info Usaha dulu), tapi tetap dipatch eksplisit di sini supaya
  // reset genuinely idempotent terlepas dari drift apa pun yang terjadi.
  // late_tolerance_hours baku = default kolom asli (migration 003, 6
  // jam) -- BUKAN nilai yang sempat kelihatan di demo (3 jam ternyata
  // juga drift dari pengunjung, bukan baku).
  await rest(`businesses?id=eq.${businessId}`, ownerToken, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      name: BUSINESS_NAME,
      owner_name: 'Pemilik Demo',
      phone: '081234567890',
      address: 'Jl. Coba Sewalog No. 1, Malang',
      regency_id: malangRegency?.id ?? null,
      district_id: null,
      timezone: 'Asia/Jakarta',
      late_tolerance_hours: 6,
      rental_day_mode: DEMO_RENTAL_DAY_MODE,
      // Label Lama Sewa "2H1M" (migration 072) -- baku 'hari' (default
      // kolom), sama alasan field lain di patch ini: ditemukan sesi
      // Playwright 25 Nov 2026 kolom ini TIDAK IKUT direset sebelumnya
      // (satu-satunya field rental_day_mode/min/maks/H-N di sekitarnya
      // yang terlewat), jadi bisa drift lintas pengunjung demo.
      duration_label_style: 'hari',
      min_rental_days: null,
      max_rental_days: null,
      reschedule_deadline_days: null,
      // Batas jam kembali (migration 062) — baku null/false (ikuti jam
      // ambil), sama alasan field lain di patch ini: pengunjung demo
      // bisa mengubahnya lewat Kelola Usaha, harus direset tiap kali.
      return_deadline_time: null,
      return_deadline_next_day: false,
      // Cara hitung denda telat (migration 063) — baku bertahap_12jam
      // (default aplikasi), sama alasan field lain di patch ini.
      late_fee_mode: 'bertahap_12jam',
      late_fee_per_hour: null,
      late_fee_per_hour_cap_enabled: true,
      // Mode "Atur sendiri" (migration 084) — baku null, sama pola
      // late_fee_per_hour di atas: pengunjung demo bisa mencoba mode ini
      // lewat Kelola Usaha, harus direset tiap kali supaya demo tidak
      // membawa sisa tiers dari pengunjung sebelumnya.
      late_fee_custom_tiers: null,
      logo_url: DEMO_LOGO_URL,
      // Voucher Pelanggan Setia (migration 090) -- dinyalakan di demo
      // (brief disetujui Andi) supaya pengunjung bisa langsung lihat
      // fiturnya tanpa perlu mengaktifkan sendiri dulu. Pola Namlea:
      // persen dengan batas, bukan nominal polos.
      voucher_enabled: true,
      voucher_every_n_rentals: 5,
      voucher_min_rental_value: 150000,
      voucher_type: 'percent_capped',
      voucher_value: 10,
      voucher_percent_cap: 25000,
      voucher_combine_with_member_discount: false,
    }),
  });

  // --- Pastikan akun karyawan demo tergabung di business yang sama ---
  const karyawan = await signInOrSignUp(KARYAWAN_EMAIL, DEMO_PASSWORD);
  const karyawanToken = karyawan.access_token;
  const karyawanId = karyawan.user.id;

  const existingMembership = await rest<{ id: string }[]>(
    `business_members?select=id&business_id=eq.${businessId}&user_id=eq.${karyawanId}`,
    karyawanToken,
  );

  if (existingMembership.length === 0) {
    const invite = await selfApi<{ invite: { code: string } }>('/api/team/invites', ownerToken, {
      method: 'POST',
      body: JSON.stringify({ businessId, role: 'karyawan' }),
    });
    await selfApi('/api/team/invites/redeem', karyawanToken, {
      method: 'POST',
      body: JSON.stringify({ code: invite.invite.code }),
    });
  }

  // --- Hapus TOTAL rantai booking demo lama (status apa pun), lewat RPC
  // security-definer reset_demo_bookings() (migration 036) — BUKAN cuma
  // menutup dipesan/aktif via /cancel seperti sebelumnya. Booking yang
  // sudah selesai/telat tidak punya endpoint produk untuk "dibuka lagi"
  // (sengaja, demi integritas data vendor asli), jadi versi lama
  // membiarkannya menumpuk selamanya — lihat catatan panjang di file
  // migrasinya untuk kronologi bug yang ditutup di sini. Fungsi ini
  // sendiri memverifikasi p_business_id benar-benar business demo DAN
  // pemanggil login sebagai owner demo, jadi aman dipakai di sini tanpa
  // menambah policy DELETE generik yang akan melanggar prinsip
  // append-only booking_status_history untuk vendor asli.
  await rest('rpc/reset_demo_bookings', ownerToken, {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ p_business_id: businessId }),
  });

  // --- Hapus SEMUA customers business demo ini (SETELAH bookings dihapus
  // di atas -- urutan FK, customer_id dirujuk oleh bookings.customer_id).
  // Demo ini dipakai PUBLIK (tombol di layar login), jadi pengunjung yang
  // coba-coba Catat Transaksi juga menambah baris customers tiap kali --
  // dibiarkan menumpuk, baris itu tidak pernah dibersihkan, dan lama-lama
  // membengkak (ditemukan 23 Nov 2026: >1.200 baris untuk SATU business
  // demo, sebagian jadi penyebab pencocokan nomor WA salah tautan --
  // lihat commit perbaikan di atas). Customers fixture dibuat ulang dari
  // nol tepat di bawah ini (createBooking), jadi reset selalu kembali ke
  // jumlah fixture yang sama, bukan terus bertambah.
  await rest(`customers?business_id=eq.${businessId}`, ownerToken, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });

  // --- Upsert katalog alat by-kode (bukan delete+insert, sama alasannya) ---
  const existingItems = await rest<{ id: string; code: string }[]>(
    `items?select=id,code&business_id=eq.${businessId}`,
    ownerToken,
  );
  const existingByCode = Object.fromEntries(existingItems.map((i) => [i.code, i.id]));

  const items: Record<string, { id: string } & ItemDayRates> = {};
  for (const def of ITEM_DEFS) {
    const existingId = existingByCode[def.code];
    let row: any;
    if (existingId) {
      [row] = await rest<any[]>(`items?id=eq.${existingId}`, ownerToken, {
        method: 'PATCH',
        body: JSON.stringify({ ...def, deactivated_at: null }),
      });
    }
    // PATCH baris 0 (id sudah tidak ada -- drift/dihapus di luar reset,
    // review koordinator 23 Nov 2026: "kalau PATCH tidak menemukan baris,
    // INSERT, jangan crash") ATAU existingId memang tidak ada sama
    // sekali -- keduanya jatuh ke INSERT di sini, bukan membiarkan `row`
    // undefined lalu meledak nanti saat `items[code].id` dipakai (bundle
    // resep/booking fixture).
    if (!row) {
      [row] = await rest<any[]>('items', ownerToken, {
        method: 'POST',
        body: JSON.stringify({ business_id: businessId, ...def }),
      });
    }
    if (!row) throw new Error(`resetDemoData: gagal upsert item ${def.code} (PATCH dan POST sama-sama tidak mengembalikan baris)`);
    items[def.code] = row;
  }

  // Bug 10 Nov 2026 (lanjutan dari perbaikan Info Usaha di atas): alat
  // TAMBAHAN yang dibuat pengunjung demo (code di luar 6 kode seed, atau
  // tanpa kode sama sekali) tetap aktif selamanya sebelum ini -- tampil
  // di Katalog & Etalase publik demo untuk pengunjung berikutnya.
  //
  // Revisi koordinator 17 Nov 2026: DIHAPUS PERMANEN (bukan dinonaktifkan
  // seperti sebelumnya) -- khusus untuk business DEMO ini, prinsip "alat
  // tidak dipakai lagi dinonaktifkan, tidak dihapus" (CLAUDE.md bagian 3)
  // berlaku untuk VENDOR ASLI yang riwayat transaksinya harus tetap
  // tertelusuri; demo sebaliknya HARUS kembali ke keadaan bersih tiap
  // reset, dan "Alat Nonaktif" yang menumpuk (reset berkali-kali sehari)
  // tampil ke setiap pengunjung publik berikutnya -- kesan berantakan,
  // bukan integritas data yang perlu dijaga. Penghapusan SUNGGUHAN aman
  // di sini karena baris apa pun yang tadinya mereferensikan item ini
  // (booking_items/booking_request_items/penalties) sudah ikut terhapus
  // lewat reset_demo_bookings() di atas -- satu-satunya referensi yang
  // tersisa adalah bundle_items (TANPA ON DELETE CASCADE ke items, lihat
  // migration 064), makanya baris ekstra ini BARU dihapus SETELAH blok
  // paket di bawah menghapus semua bundle ekstra (cascade membersihkan
  // bundle_items-nya duluan) -- lihat `extraItemIds.length > 0` di ujung
  // blok Paket. ID dikumpulkan dulu di sini (bukan langsung dihapus)
  // supaya urutannya benar.
  const seedCodes = new Set(ITEM_DEFS.map((d) => d.code));
  const extraItemIds = existingItems.filter((i) => !seedCodes.has(i.code)).map((i) => i.id);

  // --- Paket Alat contoh (Tahap 1, migration 064) -- upsert by-nama
  // (bundles tidak punya kolom `code` seperti items), supaya reset
  // berulang idempotent dan konsisten dengan pola items di atas. ---
  const existingBundles = await rest<{ id: string; name: string }[]>(
    `bundles?select=id,name&business_id=eq.${businessId}`,
    ownerToken,
  );
  const existingBundleByName = Object.fromEntries(existingBundles.map((b) => [b.name, b.id]));

  const BUNDLE_DEFS: { name: string; description: string; pricing_mode: 'ikuti_alat' | 'sendiri'; discount_type: 'percent' | null; discount_value: number | null; components: { code: string; quantity: number }[] }[] = [
    {
      name: 'Tektok',
      description: 'Paket naik-turun sehari — tenda, carrier, headlamp.',
      pricing_mode: 'ikuti_alat',
      discount_type: 'percent',
      discount_value: 10,
      components: [
        { code: 'TND-01', quantity: 1 },
        { code: 'CR-05', quantity: 1 },
        { code: 'HL-06', quantity: 1 },
      ],
    },
    {
      name: 'Camping 2 Orang',
      description: 'Paket camping santai 2 orang — tenda, 2 sleeping bag, matras, kompor.',
      pricing_mode: 'sendiri',
      discount_type: null,
      discount_value: null,
      components: [
        { code: 'TND-01', quantity: 1 },
        { code: 'SB-02', quantity: 2 },
        { code: 'MT-04', quantity: 2 },
        { code: 'KP-03', quantity: 1 },
      ],
    },
  ];

  for (const def of BUNDLE_DEFS) {
    const bundleFields =
      def.pricing_mode === 'sendiri'
        ? { pricing_mode: 'sendiri', price_per_day: 60000, day2_rate: 50000, day3_rate: 40000, day4_rate: 40000, day5_rate: 40000, extra_day_rate: 40000, discount_type: null, discount_value: null }
        : { pricing_mode: 'ikuti_alat', price_per_day: null, day2_rate: null, day3_rate: null, day4_rate: null, day5_rate: null, extra_day_rate: null, discount_type: def.discount_type, discount_value: def.discount_value };

    const existingId = existingBundleByName[def.name];
    let bundleRow: any;
    if (existingId) {
      [bundleRow] = await rest<any[]>(`bundles?id=eq.${existingId}`, ownerToken, {
        method: 'PATCH',
        body: JSON.stringify({ description: def.description, deactivated_at: null, ...bundleFields }),
      });
    }
    // Sama pola dengan items di atas -- PATCH baris 0 (id drift) jatuh ke
    // INSERT, bukan crash `[0].id` pada array kosong.
    if (!bundleRow) {
      [bundleRow] = await rest<any[]>('bundles', ownerToken, {
        method: 'POST',
        body: JSON.stringify({ business_id: businessId, name: def.name, description: def.description, ...bundleFields }),
      });
    }
    if (!bundleRow) throw new Error(`resetDemoData: gagal upsert paket ${def.name} (PATCH dan POST sama-sama tidak mengembalikan baris)`);
    const bundleId: string = bundleRow.id;

    // Resep diganti total (hapus semua baris lama, insert ulang) -- pola
    // sama useBundles.ts updateBundle(), lebih simpel daripada diff.
    await rest(`bundle_items?bundle_id=eq.${bundleId}`, ownerToken, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest('bundle_items', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(def.components.map((c) => ({ bundle_id: bundleId, business_id: businessId, item_id: items[c.code].id, quantity: c.quantity }))),
    });
  }

  // Paket TAMBAHAN yang dibuat pengunjung demo (nama di luar 2 nama seed
  // di atas) DIHAPUS PERMANEN tiap reset (revisi koordinator 17 Nov 2026,
  // sama alasan dengan alat tambahan di atas -- khusus demo, bukan
  // vendor asli). bundle_items.bundle_id sudah ON DELETE CASCADE
  // (migration 064), jadi resepnya ikut terhapus otomatis -- tidak perlu
  // DELETE terpisah ke bundle_items di sini.
  const seedBundleNames = new Set(BUNDLE_DEFS.map((d) => d.name));
  const extraBundleIds = existingBundles.filter((b) => !seedBundleNames.has(b.name)).map((b) => b.id);
  if (extraBundleIds.length > 0) {
    await rest(`bundles?id=in.(${extraBundleIds.join(',')})&business_id=eq.${businessId}`, ownerToken, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  }

  // Alat tambahan (extraItemIds, dikumpulkan di blok Alat di atas) BARU
  // dihapus DI SINI, SETELAH paket ekstra di atas sudah dihapus --
  // bundle_items.item_id TIDAK punya cascade ke items (migration 064),
  // jadi kalau alat ekstra ini kebetulan jadi komponen paket ekstra yang
  // belum dibuang, DELETE di bawah akan gagal kena FK. Paket SEED (Tektok/
  // Camping 2 Orang) cuma mereferensikan alat SEED, jadi urutan ini aman.
  if (extraItemIds.length > 0) {
    await rest(`items?id=in.(${extraItemIds.join(',')})&business_id=eq.${businessId}`, ownerToken, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  }

  // --- Barang Jual contoh (v1, brief 16 Nov 2026, migration 066) --
  // upsert by-nama (sale_items tidak punya kolom `code`), pola PERSIS
  // bundles di atas. Stok DITETAPKAN ULANG ke nilai seed tiap reset
  // (bukan dipertahankan) -- konsisten dengan prinsip reset demo
  // mengembalikan semuanya ke keadaan awal yang bisa diprediksi.
  const existingSaleItems = await rest<{ id: string; name: string }[]>(
    `sale_items?select=id,name&business_id=eq.${businessId}`,
    ownerToken,
  );
  const existingSaleItemByName = Object.fromEntries(existingSaleItems.map((s) => [s.name, s.id]));

  // Jual Cepat + Jasa tanpa stok (brief 1 Des 2026) -- "Jasa Cuci
  // Tenda" ditambahkan sebagai contoh is_service=true: stok 0/null
  // (tidak relevan untuk jasa, RPC tidak pernah membacanya untuk baris
  // ini), supaya pengunjung demo langsung lihat pola Jasa di Katalog +
  // bisa dicoba lewat tombol "Jual Barang" di Navbar.
  // Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) --
  // dua contoh jasa TAMBAHAN (Cuci Carrier 60L/laundry, Jahit Tenda/
  // reparasi), supaya pengunjung demo langsung lihat lebih dari satu
  // jasa saat mencoba "Barang pelanggan dititipkan (order jasa)" di
  // Jual Barang. CATATAN: contoh TRANSAKSI order jasa "Sedang
  // dikerjakan" BELUM diseed di sini -- reset_demo_bookings() (migration
  // 036) belum menghapus tabel sales/service_orders sama sekali, jadi
  // menyeed sample transaksi di sini akan MENUMPUK tiap reset (pola
  // masalah yang sama yang migration 036 perbaiki untuk bookings) --
  // perlu migration terpisah (perluas reset_demo_bookings menghapus
  // `sales` dulu, cascade otomatis membersihkan sale_lines/
  // service_orders/sale_payments/riwayatnya) SEBELUM transaksi contoh
  // bisa diseed dengan aman. Dicatat sebagai follow-up, bukan dilewati
  // diam-diam.
  const SALE_ITEM_DEFS: { name: string; price: number; stock: number; low_stock_threshold: number | null; is_service?: boolean }[] = [
    { name: 'Baterai AA', price: 10000, stock: 40, low_stock_threshold: 10 },
    { name: 'Jas Hujan Plastik', price: 15000, stock: 25, low_stock_threshold: 5 },
    { name: 'Hand Warmer', price: 12000, stock: 30, low_stock_threshold: 5 },
    { name: 'Jasa Cuci Tenda', price: 25000, stock: 0, low_stock_threshold: null, is_service: true },
    { name: 'Cuci Carrier 60L', price: 35000, stock: 0, low_stock_threshold: null, is_service: true },
    { name: 'Jahit Tenda', price: 20000, stock: 0, low_stock_threshold: null, is_service: true },
  ];

  for (const def of SALE_ITEM_DEFS) {
    const existingId = existingSaleItemByName[def.name];
    if (existingId) {
      await rest(`sale_items?id=eq.${existingId}`, ownerToken, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          price: def.price,
          stock: def.stock,
          low_stock_threshold: def.low_stock_threshold,
          is_service: def.is_service ?? false,
          deactivated_at: null,
        }),
      });
    } else {
      await rest('sale_items', ownerToken, {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ business_id: businessId, ...def, is_service: def.is_service ?? false }),
      });
    }
  }

  // Barang jual TAMBAHAN yang dibuat pengunjung demo DIHAPUS PERMANEN
  // tiap reset (revisi koordinator 17 Nov 2026, sama alasan alat/paket
  // tambahan di atas) -- booking_sale_items.booking_id sudah ON DELETE
  // CASCADE (migration 066), dan semua booking demo sudah dihapus lewat
  // reset_demo_bookings() di awal fungsi ini, jadi tidak ada baris
  // booking_sale_items tersisa yang mereferensikan sale_items apa pun
  // milik business ini -- aman dihapus tanpa urutan khusus.
  const seedSaleItemNames = new Set(SALE_ITEM_DEFS.map((d) => d.name));
  const extraSaleItemIds = existingSaleItems.filter((s) => !seedSaleItemNames.has(s.name)).map((s) => s.id);
  if (extraSaleItemIds.length > 0) {
    await rest(`sale_items?id=in.(${extraSaleItemIds.join(',')})&business_id=eq.${businessId}`, ownerToken, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  }

  // --- Order Jasa contoh "Sedang dikerjakan" (brief Gelombang 3, migration
  // 085/086) -- SETELAH migration 086 live, reset_demo_bookings() di atas
  // sudah menghapus `sales` business demo (termasuk order jasa lama), jadi
  // seed ini aman dijalankan tiap reset tanpa menumpuk. Dipanggil lewat RPC
  // create_quick_sale yang sama dengan jalur produk sungguhan (bukan INSERT
  // langsung) -- supaya nomor penjualan/snapshot harga/service_orders
  // konsisten dengan aturan RPC-nya sendiri.
  const saleItemsAfterSeed = await rest<{ id: string; name: string }[]>(
    `sale_items?select=id,name&business_id=eq.${businessId}`,
    ownerToken,
  );
  const cuciTendaId = saleItemsAfterSeed.find((s) => s.name === 'Jasa Cuci Tenda')?.id;
  if (cuciTendaId) {
    await rest('rpc/create_quick_sale', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        p_business_id: businessId,
        p_items: [{ sale_item_id: cuciTendaId, quantity: 1 }],
        p_payment_method: null,
        p_created_by_name: 'Demo',
        p_service_order: { due_date: todayPlus(2), pay_now: false, item_note: 'Tenda Eiger biru, bau apek' },
      }),
    });
  }

  // Jual Cepat BIASA (brief demo-cakupan-fitur) -- penjualan langsung
  // lunas TANPA sewa dan TANPA Order Jasa (p_service_order tidak
  // dikirim sama sekali, beda dari Jasa Cuci Tenda di atas), supaya
  // demo juga punya contoh jalur paling sederhana (migration 081).
  const jasHujanId = saleItemsAfterSeed.find((s) => s.name === 'Jas Hujan Plastik')?.id;
  if (jasHujanId) {
    await rest('rpc/create_quick_sale', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        p_business_id: businessId,
        p_items: [{ sale_item_id: jasHujanId, quantity: 2 }],
        p_payment_method: 'tunai',
        p_created_by_name: 'Demo',
      }),
    });
  }

  // --- Jenis Pelanggan contoh (Member/Mitra, brief 23 Nov 2026,
  // migration 073) -- upsert by-nama (pola PERSIS Barang Jual di atas).
  // 2 pelanggan seed DILABELI ULANG tiap reset (by-nama, booking
  // pelanggan itu sendiri tetap ada dari fixture booking yang dibuat
  // belakangan di fungsi ini) supaya pengunjung demo langsung lihat
  // contoh diskon otomatis di Catat Transaksi tanpa perlu setup manual.
  // Best-effort (try/catch) -- murni hiasan demo (contoh Member/Mitra),
  // BUKAN bagian inti reset (kalender/katalog/transaksi). Kalau gagal
  // (mis. drift data lama dari sesi testing panjang), JANGAN gagalkan
  // SELURUH reset -- log saja dan lanjut, pola sama paymentWarning
  // non-blocking di tempat lain.
  const customerTypeIdByName: Record<string, string> = {};
  try {
    const existingCustomerTypes = await rest<{ id: string; name: string }[]>(
      `customer_types?select=id,name&business_id=eq.${businessId}`,
      ownerToken,
    );
    const existingCustomerTypeByName = Object.fromEntries(existingCustomerTypes.map((t) => [t.name, t.id]));

    const CUSTOMER_TYPE_DEFS: { name: string; discount_percent: number; discount_applies_to_sale_items: boolean }[] = [
      { name: 'Member', discount_percent: 10, discount_applies_to_sale_items: false },
      { name: 'Mitra', discount_percent: 15, discount_applies_to_sale_items: false },
    ];
    for (const def of CUSTOMER_TYPE_DEFS) {
      const existingId = existingCustomerTypeByName[def.name];
      if (existingId) {
        await rest(`customer_types?id=eq.${existingId}`, ownerToken, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ discount_percent: def.discount_percent, discount_applies_to_sale_items: def.discount_applies_to_sale_items, deactivated_at: null }),
        });
        customerTypeIdByName[def.name] = existingId;
      } else {
        const created = await rest<{ id: string }[]>('customer_types', ownerToken, {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ business_id: businessId, ...def }),
        });
        if (created?.[0]?.id) customerTypeIdByName[def.name] = created[0].id;
      }
    }

    // Jenis TAMBAHAN yang dibuat pengunjung demo dinonaktifkan (bukan
    // dihapus -- FK dari customers.customer_type_id tidak boleh yatim kalau
    // ada pengunjung lain sempat memberi label itu ke pelanggan).
    const seedTypeNames = new Set(CUSTOMER_TYPE_DEFS.map((d) => d.name));
    const extraTypeIds = existingCustomerTypes.filter((t) => !seedTypeNames.has(t.name)).map((t) => t.id);
    if (extraTypeIds.length > 0) {
      await rest(`customer_types?id=in.(${extraTypeIds.join(',')})`, ownerToken, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ deactivated_at: new Date().toISOString() }),
      });
    }
  } catch (err) {
    console.warn('[resetDemoData] contoh Jenis Pelanggan gagal dibuat (non-fatal, lanjut reset):', err);
  }

  // Push subscriptions (migration 056) milik business demo dihapus tiap
  // reset -- pengunjung demo yang sempat menekan "Aktifkan notifikasi"
  // tidak boleh terus menerima push dari akun demo setelah reset.
  await rest(`push_subscriptions?business_id=eq.${businessId}`, ownerToken, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });

  // --- Etalase Online contoh (published, supaya verifikasi hidup /toko/{slug}
  // bisa langsung dilakukan sehabis reset, tanpa perlu isi manual dulu) ---
  const existingPublicPage = await rest<{ business_id: string }[]>(
    `public_pages?select=business_id&business_id=eq.${businessId}`,
    ownerToken,
  );
  // Bug 10 Nov 2026 (sama alasan dengan blok businesses di atas): SEMUA
  // field di bawah ini dipatch ulang ke baku tiap reset, termasuk
  // district_id dan konfigurasi Pesanan Online (accept_online_orders +
  // cara bayar) -- sebelumnya cuma sebagian field (deskripsi/alamat/dst)
  // yang di-reset, field pembayaran sama sekali tidak disentuh. Nilai
  // "Bank Contoh"/dst di bawah BUKAN data vendor asli — placeholder demo
  // yang sudah berlaku sejak Pesanan Online dibangun (lihat
  // CLAUDE.md bagian 6), supaya pengunjung bisa langsung coba alur
  // pesanan online tanpa perlu setup manual dulu.
  const publicPagePayload = {
    published: true,
    slug: 'demo-coba-sewalog',
    description: 'Rental alat camping & outdoor terlengkap di Malang — tenda, sleeping bag, kompor, hingga carrier. Siap sewa harian, alat terawat.',
    address: 'Jl. Coba Sewalog No. 1, Malang',
    regency_id: malangRegency?.id ?? null,
    district_id: null,
    operating_hours: 'SENIN: 12.00–22.00 WIB\nSELASA-SABTU: 09.00–22.00 WIB\nMINGGU: 12.00–22.00 WIB',
    public_phone: '081234567890',
    accept_online_orders: true,
    confirmation_message: 'Terima kasih sudah pesan!',
    confirmation_deadline_hours: 24,
    pay_transfer_enabled: true,
    // Lebih dari satu rekening bank (brief 17 Nov 2026, migration 069) --
    // 2 rekening contoh supaya demo langsung bisa dipakai menunjukkan
    // fitur ini tanpa perlu diisi manual dulu. Kolom lama (bank_name/
    // dst) TIDAK dikirim lagi -- trigger DB mensinkronkannya otomatis
    // dari elemen pertama.
    bank_accounts: [
      { bank_name: 'Bank Contoh', account_number: '000-111-222', account_holder: 'Demo Sewalog' },
      { bank_name: 'Bank Kedua Contoh', account_number: '333-444-555', account_holder: 'Demo Sewalog Kedua' },
    ],
    pay_qris_enabled: false,
    qris_image_url: null,
    pay_cash_enabled: true,
    dp_mode: 'none',
    dp_value: null,
    order_admin_phone_1: null,
    order_admin_phone_2: null,
    order_admin_phone_3: null,
    // Gelombang 2 Bagian A+B (brief 1 Des 2026) -- contoh sosmed + Maps
    // supaya demo langsung bisa dipakai menunjukkan fitur ini. Maps
    // menunjuk Balai Kota Malang (landmark publik, BUKAN alamat rumah
    // siapa pun -- keputusan koordinator, demo bisa dilihat & direset
    // siapa saja).
    social_instagram: 'sewalogdotcom',
    social_tiktok: 'sewalogdotcom',
    social_facebook: null,
    social_threads: null,
    social_youtube: null,
    social_other_url: null,
    maps_url: 'https://www.google.com/maps/search/?api=1&query=Alun-Alun+Kota+Malang',
    maps_embed_src:
      'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d1979.0!2d112.6304!3d-7.9797!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x2e78827a58cad0a1%3A0x1b2a8a1f3e4e2e3d!2sBalai%20Kota%20Malang!5e0!3m2!1sid!2sid',
    show_maps_on_receipt: true,
  };
  if (existingPublicPage.length === 0) {
    await rest('public_pages', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ business_id: businessId, ...publicPagePayload }),
    });
  } else {
    await rest(`public_pages?business_id=eq.${businessId}`, ownerToken, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(publicPagePayload),
    });
  }

  // --- Transaksi contoh ---
  async function createBooking(params: {
    customer?: { name: string; phone: string };
    customer_id?: string;
    start_date: string;
    end_date: string;
    deposit: { type: string; amount?: number; note?: string };
    entries: [string, number][];
  }) {
    const days = rentalDays(params.start_date, params.end_date, DEMO_RENTAL_DAY_MODE);
    const subtotalFor = (code: string, qty: number) => qty * computeItemRentalPrice(items[code], days);
    const total_price = params.entries.reduce((sum, [code, qty]) => sum + subtotalFor(code, qty), 0);

    return selfApi<{ id: string }>('/api/bookings', ownerToken, {
      method: 'POST',
      body: JSON.stringify({
        businessId,
        ...(params.customer_id ? { customer_id: params.customer_id } : { customer: params.customer }),
        start_date: params.start_date,
        end_date: params.end_date,
        items: params.entries.map(([code, qty]) => ({
          item_id: items[code].id,
          quantity: qty,
          subtotal: subtotalFor(code, qty),
        })),
        deposit: params.deposit,
        total_price,
      }),
    });
  }

  // Waktu ambil data demo (brief 30 Nov 2026, koreksi koordinator) --
  // POST /bookings (create_booking_atomic, migration 072) SELALU men-
  // stempel `picked_up_at = now()` untuk booking yang langsung 'aktif'
  // (benar untuk walk-in SUNGGUHAN, yang dicatat PAS saat barang
  // diambil) -- tapi fixture demo ini membuat booking MUNDUR
  // (start_date di masa lalu), jadi `picked_up_at` selalu "jam reset
  // dijalankan", bisa SETELAH `end_date` (kasus Bagus Setiawan: mulai
  // 24 Nov, kembali 28 Nov, diambil 30 Nov 09:28 -- jam reset). TIDAK
  // menyentuh POST /bookings/create_booking_atomic sama sekali (dilarang
  // brief, dan memang benar untuk akun ASLI) -- dikoreksi di SINI lewat
  // PATCH langsung, SETELAH booking (dan /return kalau ada, lihat
  // catatan di titik panggil) sudah selesai diproses.
  //
  // Dua pengaman WAJIB (koreksi koordinator):
  // 1. start_date = HARI INI dibiarkan (jam `now()` asli) -- 10:00 WIB
  //    bisa jatuh di MASA DEPAN kalau reset dijalankan pagi (mis. reset
  //    07:00, start_date hari ini, "diambil 10:00" belum terjadi).
  //    Cuma start_date BENAR-BENAR di masa lalu (`< hari ini`) yang
  //    dikoreksi.
  // 2. Untuk booking yang DITUTUP via /return di script ini (Ahmad
  //    Fauzi booking pertama, Siti Rahma) -- PATCH ini HARUS dipanggil
  //    SETELAH /return, TIDAK SEBELUM. computeDueAt (migration 072)
  //    memakai TANGGAL end_date tapi JAM dari picked_up_at -- kalau
  //    dikoreksi ke 10:00 SEBELUM /return dipanggil, dan reset kebetulan
  //    dijalankan setelah jam 10:00+toleransi, /return akan salah
  //    menghitung booking itu TELAT (status jadi 'telat' + denda telat
  //    ikut muncul) padahal fixture ini dirancang "selesai tepat waktu".
  //    Memanggil SETELAH /return berarti status/denda SUDAH ditentukan
  //    duluan dari picked_up_at=now() yang asli (perilaku SAMA seperti
  //    sebelum perbaikan ini) -- PATCH di sini murni kosmetik cetak
  //    ulang "Diambil" setelah keputusan status terkunci.
  async function backdatePickedUpAt(bookingId: string, start_date: string) {
    const today = todayInWIB();
    if (start_date >= today) return; // hari ini/masa depan -- lihat pengaman 1 di atas.

    // "Jam wajar" tetap (10:00 WIB) -- brief cuma minta "jam wajar, zona
    // rental demo", zona demo SELALU Asia/Jakarta (lihat PATCH businesses
    // di atas), offset WIB tetap (+07:00, tanpa DST) jadi bisa ditulis
    // literal tanpa helper konversi zona.
    const picked_up_at = `${start_date}T10:00:00+07:00`;
    // Koreksi koordinator poin 3: PATCH gagal (non-2xx) sudah melempar
    // lewat rest() -- tapi filter yang cocok 0 baris TIDAK melempar,
    // cuma balik array kosong (PostgREST). Filter id DAN business_id
    // demo sekaligus (defense-in-depth, bukan cuma percaya bookingId
    // benar), dan WAJIB persis 1 baris berubah -- kalau tidak, reset
    // gagal JELAS (exception), bukan diam-diam membiarkan picked_up_at
    // salah tanpa sepengetahuan siapa pun.
    const rows = await rest<{ id: string }[]>(`bookings?id=eq.${bookingId}&business_id=eq.${businessId}`, ownerToken, {
      method: 'PATCH',
      body: JSON.stringify({ picked_up_at }),
    });
    if (rows.length !== 1) {
      throw new Error(
        `resetDemoData: PATCH picked_up_at booking ${bookingId} mengubah ${rows.length} baris (bukan 1) -- dibatalkan`,
      );
    }
  }

  await createBooking({
    customer: { name: 'Dimas Prasetyo', phone: '081234000001' },
    start_date: todayPlus(3),
    end_date: todayPlus(6),
    deposit: { type: 'ktp' },
    entries: [['TND-01', 1], ['MT-04', 2]],
  });

  const rinaStart = todayPlus(-1);
  const rinaBooking = await createBooking({
    customer: { name: 'Rina Wulandari', phone: '081234000002' },
    start_date: rinaStart,
    end_date: todayPlus(3),
    deposit: { type: 'uang', amount: 100000 },
    entries: [['SB-02', 2], ['KP-03', 1], ['HL-06', 2]],
  });
  // Booking ini TIDAK ditutup lewat /return di script ini (tetap 'aktif'
  // sampai staf memprosesnya sendiri) -- aman dikoreksi segera, tidak ada
  // keputusan status yang bisa ikut terpengaruh urutan PATCH ini.
  await backdatePickedUpAt(rinaBooking.id, rinaStart);

  // Terlambat, BELUM diproses lewat Pengembalian — nunjukkin badge TERLAMBAT
  // + saran denda keterlambatan yang dihitung live, sebelum staf memprosesnya.
  const bagusStart = todayPlus(-6);
  const overdueBooking = await createBooking({
    customer: { name: 'Bagus Setiawan', phone: '081234000003' },
    start_date: bagusStart,
    end_date: todayPlus(-2),
    deposit: { type: 'sim' },
    entries: [['CR-05', 1], ['TND-01', 1]],
  });
  // Sama seperti Rina -- booking ini TETAP 'aktif'/terlambat, tidak pernah
  // ditutup lewat /return di script ini, aman dikoreksi segera.
  await backdatePickedUpAt(overdueBooking.id, bagusStart);
  await selfApi(`/api/bookings/${overdueBooking.id}/penalties`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      type: 'kerusakan',
      amount: 50000,
      description: 'Resleting tenda rusak, dilaporkan penyewa sebelum barang dikembalikan.',
    }),
  });
  // Pengingat via WhatsApp (brief demo-cakupan-fitur, migration 083) --
  // REUSE booking Bagus yang sudah overdue di atas (koreksi koordinator:
  // JANGAN buat booking overdue baru, supaya tidak menambah kartu
  // Transaksi Aktif). log_booking_reminder() murni mencatat "tombol
  // ditekan", tidak mengirim WA apa pun dari server -- aman dipanggil
  // kapan saja setelah booking ada.
  await selfApi(`/api/bookings/${overdueBooking.id}/reminders`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ kind: 'telat', include_fee: true }),
  });

  // Pelanggan lama (repeat customer): booking pertama langsung ditutup
  // (selesai, tepat waktu — end_date hari ini, diproses saat ini juga jadi
  // selalu dalam toleransi), lalu booking kedua reuse customer_id yang sama
  // supaya "Pernah sewa 1x" langsung ada contohnya begitu demo direset,
  // bukan cuma bisa dilihat kalau staf sendiri bikin transaksi duplikat.
  // Reuse customer_id dari booking yang baru dibuat langsung (SELECT by
  // booking id, bukan name+phone) -- lookup by nama/telepon dulu bisa salah
  // tautan sekarang karena POST /bookings mencocokkan pelanggan via nomor WA
  // (23 Nov 2026): kalau nomor fixture ini sudah pernah dipakai pelanggan lain
  // (data demo lama/pengujian manual), booking Ahmad Fauzi bisa ditautkan ke
  // customer_id ITU, bukan baris "Ahmad Fauzi" yang dicari persis by nama.
  const ahmadStart = todayPlus(-3);
  const ahmadFirstBooking = await createBooking({
    customer: { name: 'Ahmad Fauzi', phone: '081234000004' },
    start_date: ahmadStart,
    end_date: todayPlus(0),
    deposit: { type: 'paspor' },
    entries: [['MT-04', 1], ['HL-06', 1]],
  });
  const [ahmadBookingRow] = await rest<{ customer_id: string }[]>(
    `bookings?select=customer_id&id=eq.${ahmadFirstBooking.id}`,
    ownerToken,
  );
  if (!ahmadBookingRow) throw new Error('resetDemoData: booking pertama Ahmad Fauzi tidak ditemukan setelah dibuat');
  const ahmadCustomerId = ahmadBookingRow.customer_id;
  await selfApi(`/api/bookings/${ahmadFirstBooking.id}/return`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ late_fee_amount: 0, extra_penalties: [], return_deposits: true }),
  });
  // Koreksi koordinator poin 1: WAJIB SETELAH /return, tidak sebelum --
  // status 'selesai tepat waktu' dan late_fee_amount=0 di atas sudah
  // ditentukan dari picked_up_at=now() yang ASLI (perilaku sebelum
  // perbaikan ini, tidak diubah). PATCH di sini murni kosmetik cetak
  // ulang "Diambil" setelah keputusannya terkunci -- lihat catatan
  // lengkap di definisi backdatePickedUpAt().
  await backdatePickedUpAt(ahmadFirstBooking.id, ahmadStart);

  await createBooking({
    customer_id: ahmadCustomerId,
    start_date: todayPlus(0),
    end_date: todayPlus(2),
    deposit: { type: 'stnk' },
    entries: [['SB-02', 1], ['KP-03', 1]],
  });

  // Transaksi yang sudah DITUTUP tapi telat, dengan DUA jenis denda
  // sekaligus (keterlambatan + kehilangan) — supaya prinsip "dua jenis
  // denda dipisah eksplisit" punya contoh transaksi yang benar-benar
  // selesai diproses, bukan cuma tersirat dari badge TERLAMBAT yang belum
  // diproses (lihat booking Bagus Setiawan di atas untuk sisi "sebelum").
  const sitiStart = todayPlus(-4);
  const lateBooking = await createBooking({
    customer: { name: 'Siti Rahma', phone: '081234000005' },
    start_date: sitiStart,
    end_date: todayPlus(-2),
    deposit: { type: 'lainnya', note: 'Jaminan motor — kesepakatan langsung dengan pelanggan, dipegang terpisah' },
    entries: [['CR-05', 1], ['MT-04', 2]],
  });
  await selfApi(`/api/bookings/${lateBooking.id}/return`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      late_fee_amount: 110000,
      extra_penalties: [
        { type: 'kehilangan', amount: 40000, description: '1 matras camping hilang, tidak dikembalikan pelanggan.' },
      ],
      return_deposits: true,
    }),
  });
  // Sama alasan dengan Ahmad Fauzi di atas -- SETELAH /return, murni
  // kosmetik, late_fee_amount=110000 di atas sudah final.
  await backdatePickedUpAt(lateBooking.id, sitiStart);

  // --- Satu alat PENUH di akhir pekan terdekat — supaya demo bisa langsung
  // menunjukkan momen "kalender menolak transaksi bentrok" (skrip DM
  // marketing-plan-2026-q4.md bagian 3.3 memang menyebut tenda sebagai
  // contohnya) tanpa vendor harus bikin transaksi tabrakan sendiri dulu.
  // Dihitung TERAKHIR (setelah semua booking contoh lain dibuat) dan lewat
  // remainingUnits() — bukan angka hardcode — karena TND-01 sudah dipakai
  // booking lain di atas (Dimas Prasetyo, 'dipesan'; Bagus Setiawan,
  // 'aktif' terlambat yang blokir tanpa batas waktu) dan jumlahnya bisa
  // beda-beda tergantung hari reset dijalankan.
  const { saturday, sunday } = nextWeekend();
  const tndRemaining = await remainingUnits('TND-01', saturday, 2, ownerToken);
  if (tndRemaining > 0) {
    await createBooking({
      customer: { name: 'Yoga Pratama', phone: '081234000006' },
      start_date: saturday,
      end_date: sunday,
      deposit: { type: 'ktp' },
      entries: [['TND-01', tndRemaining]],
    });
  }

  // --- Label contoh Member/Mitra (brief 23 Nov 2026) -- DIPINDAH ke sini
  // (bukan dekat upsert customer_types di atas) karena pelanggan
  // "Bagus Setiawan"/"Rina Wulandari" baru benar-benar ada setelah
  // fixture booking di atas membuatnya lewat findOrCreateCustomer. Kalau
  // belum ada (jalur createBooking sempat berubah urutan), dilewati diam-
  // diam, bukan error -- demo tetap jalan tanpa contoh label ini.
  // Best-effort juga (lihat catatan try/catch di blok upsert customer_types
  // di atas) -- murni hiasan demo, tidak boleh menggagalkan reset.
  try {
    const CUSTOMER_LABEL_DEFS: { name: string; customerType: string; isWatchlisted: boolean; note: string | null }[] = [
      { name: 'Bagus Setiawan', customerType: 'Member', isWatchlisted: false, note: null },
      { name: 'Rina Wulandari', customerType: 'Mitra', isWatchlisted: true, note: 'Pernah telat 2x, tagih DP penuh di muka.' },
    ];
    for (const def of CUSTOMER_LABEL_DEFS) {
      const rows = await rest<{ id: string }[]>(
        `customers?select=id&business_id=eq.${businessId}&name=eq.${encodeURIComponent(def.name)}&order=created_at.desc&limit=1`,
        ownerToken,
      );
      if (rows[0] && customerTypeIdByName[def.customerType]) {
        await rest(`customers?id=eq.${rows[0].id}`, ownerToken, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ customer_type_id: customerTypeIdByName[def.customerType], is_watchlisted: def.isWatchlisted, note: def.note }),
        });
      }
    }
  } catch (err) {
    console.warn('[resetDemoData] label contoh Member/Mitra gagal (non-fatal, lanjut reset):', err);
  }

  // --- Voucher Pelanggan Setia (migration 090) -- contoh progres (brief
  // disetujui Andi, voucher_enabled dinyalakan di PATCH businesses di atas:
  // setiap 5 sewa, persen 10% dibatasi Rp25.000, minimal nilai sewa
  // Rp150.000). Dibuat lewat POST /bookings (create_booking_atomic) yang
  // SAMA seperti fixture lain -- bukan insert langsung ke
  // customer_vouchers/customer_voucher_rental_counts -- supaya ledger dan
  // voucher yang terbit benar-benar hasil RPC normal, bukan data palsu yang
  // bisa drift dari logika aslinya. Revisi koordinator (semula tanggal masa
  // depan "dipesan" -- bikin Transaksi Aktif/Kalender demo ramai 8 baris
  // dan label "Pernah sewa 5x" janggal karena sewanya belum terjadi):
  // SEKARANG mundur dan DITUTUP. Rentang hari ke-(-11) s/d ke-(-39),
  // DIJAUHKAN dari fixture lain yang juga pakai MT-04 (Ahmad -3..0 qty1,
  // Siti -4..-2 qty2) supaya tidak rebutan stok (20 unit) — qty 6 x 3
  // malam x Rp10.000 = Rp180.000/transaksi, di atas batas minimal supaya
  // SETIAP transaksi ini terhitung ke ledger. Voucher tetap dihitung SAAT
  // dicatat (titik atomik create_booking_atomic), tidak tersentuh oleh
  // apa pun di bawah ini -- hasil akhirnya tetap Budi 5/5 tersedia /
  // Citra 3/5.
  //
  // Opsi D (koreksi koordinator setelah opsi "/return apa adanya" ternyata
  // SELALU menghasilkan status 'telat' -- isLate di POST /bookings/:id/return
  // dihitung dari now=new Date() SUNGGUHAN dibanding end_date, jadi booking
  // yang end_date-nya berminggu-minggu lalu PASTI dianggap telat saat
  // /return dipanggil HARI INI, apa pun late_fee_amount yang dikirim --
  // itu cuma nominal denda, bukan penentu status). 8 baris 'telat' di
  // Riwayat/Laporan akan salah kesan ke calon vendor seolah semua
  // pelanggan contoh ini telat. PERLUASAN PRESEDEN picked_up_at kosmetik
  // (brief 30 Nov 2026): SETELAH /return "asli" (late_fee_amount=0, tidak
  // membuat baris penalties keterlambatan -- dicek: Number(0)>0 false),
  // PATCH LANGSUNG bookings.status='selesai' + actual_return_at=
  // end+10:00 WIB (picked_up_at=start+10:00 WIB tetap lewat
  // backdatePickedUpAt yang sudah ada) -- murni kosmetik demo, endpoint
  // /return sendiri TIDAK disentuh sama sekali, sama prinsipnya dengan
  // backdatePickedUpAt(). Ditambah SATU baris booking_status_history
  // 'selesai' baru (baris 'telat' dari /return TETAP dibiarkan ada --
  // append-only, tidak pernah diubah/dihapus di aplikasi ini) supaya
  // "Riwayat Status" di detail booking juga konsisten berakhir di
  // 'selesai', bukan cuma field status utama.
  try {
    async function seedVoucherCustomer(name: string, phone: string, dayOffsets: number[]) {
      let customerId: string | undefined;
      for (const offset of dayOffsets) {
        const start = todayPlus(offset);
        const end = todayPlus(offset + 3);
        const booking = await createBooking({
          ...(customerId ? { customer_id: customerId } : { customer: { name, phone } }),
          start_date: start,
          end_date: end,
          deposit: { type: 'ktp' },
          entries: [['MT-04', 6]],
        });
        if (!customerId) {
          const [row] = await rest<{ customer_id: string }[]>(`bookings?select=customer_id&id=eq.${booking.id}`, ownerToken);
          if (!row) throw new Error(`resetDemoData: booking voucher pertama (${name}) tidak ditemukan setelah dibuat`);
          customerId = row.customer_id;
        }
        await selfApi(`/api/bookings/${booking.id}/return`, ownerToken, {
          method: 'POST',
          body: JSON.stringify({ late_fee_amount: 0, extra_penalties: [], return_deposits: true }),
        });
        // WAJIB setelah /return -- lihat alasan lengkap di definisi
        // backdatePickedUpAt() (picked_up_at) dan komentar opsi D di atas
        // (status/actual_return_at) -- keduanya murni kosmetik, status
        // 'telat' dari /return di atas sudah final sebelum dua PATCH ini.
        await backdatePickedUpAt(booking.id, start);
        const actual_return_at = `${end}T10:00:00+07:00`;
        const closedRows = await rest<{ id: string }[]>(`bookings?id=eq.${booking.id}&business_id=eq.${businessId}`, ownerToken, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'selesai', actual_return_at }),
        });
        if (closedRows.length !== 1) {
          throw new Error(
            `resetDemoData: PATCH status selesai booking voucher ${booking.id} mengubah ${closedRows.length} baris (bukan 1) -- dibatalkan`,
          );
        }
        await rest('booking_status_history', ownerToken, {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            booking_id: booking.id,
            status: 'selesai',
            changed_by: ownerId,
            changed_by_name: 'Pemilik Demo',
            reason: null,
          }),
        });
      }
    }

    // 5/5 -- sudah mencapai kelipatan, voucher harus TERSEDIA begitu demo direset.
    await seedVoucherCustomer('Budi Santoso', '081234000007', [-11, -15, -19, -23, -27]);
    // 3/5 -- di tengah progres, belum dapat voucher.
    await seedVoucherCustomer('Citra Amelia', '081234000008', [-31, -35, -39]);
  } catch (err) {
    console.warn('[resetDemoData] contoh progres Voucher Pelanggan Setia gagal (non-fatal, lanjut reset):', err);
  }

  // --- Cakupan fitur tambahan (brief demo-cakupan-fitur-2026-12.md,
  // disetujui Andi) -- 8 celah lagi (2 lainnya dari brief: Jual Cepat
  // biasa dan pengingat WA, sudah diselipkan dekat fixture terkaitnya di
  // atas) ditambah di sini, semua lewat endpoint/RPC produk yang sama,
  // BUKAN insert langsung. Konsolidasi koordinator supaya Transaksi Aktif
  // tetap ±10 kartu: Biaya Lain digabung ke DP sebagian (poin 2), Ubah
  // Alat digabung ke Ubah Jadwal (poin 4), Ambil lebih awal digabung ke
  // Lunasi-saat-ambil (poin 2b) -- NETT cuma +3 kartu baru ke Transaksi
  // Aktif (DP sebagian, Lunas+ambil-awal, Ubah Jadwal+Alat), sisanya
  // berakhir 'telat'/'dibatalkan' (tidak tampil di Transaksi Aktif sama
  // sekali, lihat filter .in('status',['dipesan','aktif']) di
  // GET /trackings).

  // 1. Pesanan Online masuk (belum dikonfirmasi) -- RPC create_booking_
  // request DIPANGGIL LANGSUNG (anon key sebagai bearer, bukan lewat
  // Express POST /api/public/booking-requests/:slug). Endpoint publik itu
  // dibatasi perIpLimiter (5/jam) berdasar IP PEMANGGIL -- selfApi() di
  // sini SELALU lewat localhost (lihat selfApiBaseUrl()), jadi SELURUH
  // reset demo di dunia akan berbagi IP 127.0.0.1 yang sama di hadapan
  // limiter itu: lewat Express, reset publik yang dipicu >5x sejam oleh
  // siapa pun akan mematikan fixture ini untuk SEMUA reset berikutnya di
  // jam yang sama, bukan cuma milik pemanggil itu. Memanggil RPC langsung
  // tetap "lewat RPC produk yang sama" (syarat brief), cuma melewati
  // middleware anti-spam yang memang dirancang untuk trafik publik
  // asli, bukan reset server-ke-server -- dan sebagai bonus TIDAK memicu
  // push notifikasi (dikirim Express SETELAH RPC sukses lewat
  // sendPushToBusiness, bukan dari dalam RPC sendiri), jadi reset
  // berulang tidak membanjiri perangkat mana pun yang sempat subscribe.
  // Tanpa paket (menghindari reimplementasi explodeBundleRow di sini) --
  // 1 alat + 1 barang jual sudah cukup memunculkan banner "Pesanan masuk".
  const pesananStart = todayPlus(5);
  const pesananEnd = todayPlus(8);
  const pesananDays = rentalDays(pesananStart, pesananEnd, DEMO_RENTAL_DAY_MODE);
  const baterai = saleItemsAfterSeed.find((s) => s.name === 'Baterai AA');
  if (!baterai) throw new Error('resetDemoData: sale_item Baterai AA tidak ditemukan untuk fixture Pesanan Online');
  // Syarat & Ketentuan (migration 047/048) -- demo punya current_terms_
  // version_id terisi (toko contoh), create_booking_request MENOLAK
  // (pesan "syarat telah diperbarui") kalau p_terms_version_id tidak
  // cocok persis -- dibaca live dari public_pages, BUKAN hardcode null,
  // sama seperti pelanggan sungguhan membaca dari get_public_ordering_page.
  const [pesananPage] = await rest<{ current_terms_version_id: string | null }[]>(
    `public_pages?select=current_terms_version_id&business_id=eq.${businessId}`,
    ownerToken,
  );
  const pesananEstimate = computeItemRentalPrice(items['HL-06'], pesananDays) * 1 + 10000 * 2; // Baterai AA Rp10.000 (SALE_ITEM_DEFS), qty 2
  const pesananExpiresByHours = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pesananExpiresByStartDay = new Date(`${pesananStart}T00:00:00+07:00`);
  const pesananExpiresAt = pesananExpiresByHours < pesananExpiresByStartDay ? pesananExpiresByHours : pesananExpiresByStartDay;
  await rest('rpc/create_booking_request', ANON_KEY, {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      p_secret: process.env.BOOKING_REQUEST_SECRET,
      p_business_id: businessId,
      p_customer_name: 'Wira Nugroho',
      p_customer_phone: '081234000009',
      p_note: 'Mau sewa buat acara kumpul keluarga, tolong dikonfirmasi ya',
      p_start_date: pesananStart,
      p_end_date: pesananEnd,
      p_estimated_price: pesananEstimate,
      p_payment_method: 'transfer',
      p_dp_amount: null,
      p_expires_at: pesananExpiresAt.toISOString(),
      p_items: [{ item_id: items['HL-06'].id, quantity: 1, bundle_id: null, bundle_instance_id: null, bundle_name: null, bundle_quantity: null }],
      p_terms_version_id: pesananPage?.current_terms_version_id ?? null,
      p_sale_items: [{ sale_item_id: baterai.id, quantity: 2 }],
    }),
  });

  // 2a+3. DP sebagian + Biaya Lain (digabung, koreksi koordinator) --
  // POST /bookings langsung (bukan createBooking(), yang tidak men-
  // dukung dp_paid/dp_method/extra_charges) supaya ongkir dan DP masuk
  // ATOMIK dalam satu create_booking_atomic, lalu satu pembayaran
  // tambahan lewat /payments supaya Sisa Tagihan tetap > 0 (bukan
  // langsung LUNAS, yang jadi poin 2b terpisah di bawah).
  const dpStart = todayPlus(-2);
  const dpEnd = todayPlus(1);
  const dpDays = rentalDays(dpStart, dpEnd, DEMO_RENTAL_DAY_MODE);
  const dpTotalPrice = computeItemRentalPrice(items['KP-03'], dpDays) * 1;
  const dpBooking = await selfApi<{ id: string }>('/api/bookings', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId,
      customer: { name: 'Wulan Kartika', phone: '081234000010' },
      start_date: dpStart,
      end_date: dpEnd,
      items: [{ item_id: items['KP-03'].id, quantity: 1, subtotal: dpTotalPrice }],
      deposit: { type: 'ktp' },
      total_price: dpTotalPrice,
      dp_paid: 40000,
      dp_method: 'transfer',
      extra_charges: [{ name: 'Ongkir Antar', amount: 25000 }],
    }),
  });
  await backdatePickedUpAt(dpBooking.id, dpStart);
  await selfApi(`/api/bookings/${dpBooking.id}/payments`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ amount: 20000, method: 'transfer', kind: 'pembayaran' }),
  });
  // Sengaja TIDAK dilunaskan penuh (total Rp85.000, baru dibayar
  // Rp60.000) -- supaya kartu Transaksi Aktif ini menampilkan Sisa
  // Tagihan Rp25.000, mencerminkan ongkir ikut ke sisa tagihan.

  // 2b+10. Lunasi sekarang saat Ambil + Diambil lebih awal (digabung,
  // koreksi koordinator) -- booking 'dipesan' 2 hari lagi, di-/pickup
  // HARI INI (sebelum start_date) sekaligus dilunaskan penuh lewat
  // payload `payment`. picked_up_at TIDAK perlu PATCH kosmetik (start_date
  // ini hari ini/masa depan, bukan masa lalu -- lihat pengaman 1 di
  // backdatePickedUpAt()).
  const earlyStart = todayPlus(2);
  const earlyEnd = todayPlus(5);
  const earlyDays = rentalDays(earlyStart, earlyEnd, DEMO_RENTAL_DAY_MODE);
  const earlyTotalPrice = computeItemRentalPrice(items['CR-05'], earlyDays) * 1;
  const earlyBooking = await createBooking({
    customer: { name: 'Fajar Ramadhan', phone: '081234000011' },
    start_date: earlyStart,
    end_date: earlyEnd,
    deposit: { type: 'ktp' },
    entries: [['CR-05', 1]],
  });
  await selfApi(`/api/bookings/${earlyBooking.id}/pickup`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ payment: { amount: earlyTotalPrice, method: 'tunai' } }),
  });

  // 4+5. Ubah Jadwal + Ubah Alat (digabung, koreksi koordinator) --
  // booking 'dipesan' di-reschedule dulu (tanggal maju), lalu alat
  // ditambah lewat Ubah Alat -- kedua riwayat tampil di satu kartu.
  const reschedStart = todayPlus(15);
  const reschedEnd = todayPlus(17);
  const reschedBooking = await createBooking({
    customer: { name: 'Putri Lestari', phone: '081234000012' },
    start_date: reschedStart,
    end_date: reschedEnd,
    deposit: { type: 'ktp' },
    entries: [['MT-04', 2]],
  });
  await selfApi(`/api/bookings/${reschedBooking.id}/reschedule`, ownerToken, {
    method: 'PATCH',
    body: JSON.stringify({
      start_date: todayPlus(16),
      end_date: todayPlus(19),
      reason: 'Pelanggan minta maju jadwal 1 hari',
    }),
  });
  await selfApi(`/api/bookings/${reschedBooking.id}/items`, ownerToken, {
    method: 'PATCH',
    body: JSON.stringify({
      items: [
        { item_id: items['MT-04'].id, quantity: 2 },
        { item_id: items['SB-02'].id, quantity: 1 },
      ],
      reason: 'Pelanggan tambah 1 sleeping bag saat konfirmasi ulang',
    }),
  });

  // 6. Denda telat dibebaskan -- end_date SUNGGUHAN di masa lalu (bukan
  // Opsi D) supaya /return menghasilkan 'telat' secara wajar SEBELUM
  // dibebaskan -- late_fee_amount=0 (tidak ada baris penalties
  // keterlambatan) + late_fee_waived_amount tercatat sebagai audit
  // snapshot. Label "Terlambat, dibebaskan" di Riwayat memang realistis
  // (koreksi koordinator) -- status booking TETAP 'telat', bukan dipaksa
  // 'selesai'.
  const waiveStart = todayPlus(-9);
  const waiveBooking = await createBooking({
    customer: { name: 'Doni Saputra', phone: '081234000013' },
    start_date: waiveStart,
    end_date: todayPlus(-7),
    deposit: { type: 'ktp' },
    entries: [['CR-05', 1]],
  });
  await selfApi(`/api/bookings/${waiveBooking.id}/return`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      late_fee_amount: 0,
      late_fee_waived_amount: 70000,
      late_fee_waived_reason: 'Pelanggan sudah mengabari akan telat, dibebaskan sekali ini.',
      extra_penalties: [],
      return_deposits: true,
    }),
  });
  await backdatePickedUpAt(waiveBooking.id, waiveStart);

  // 7. Batal + DP hangus -- booking 'dipesan' dengan DP, dibatalkan lalu
  // diselesaikan lewat settle_cancelled_booking pilihan forfeit. Berakhir
  // 'dibatalkan' -- TIDAK menambah kartu Transaksi Aktif sama sekali.
  const cancelStart = todayPlus(21);
  const cancelEnd = todayPlus(23);
  const cancelDays = rentalDays(cancelStart, cancelEnd, DEMO_RENTAL_DAY_MODE);
  const cancelTotalPrice = computeItemRentalPrice(items['TND-01'], cancelDays) * 1;
  const cancelBooking = await selfApi<{ id: string }>('/api/bookings', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId,
      customer: { name: 'Eka Pratiwi', phone: '081234000014' },
      start_date: cancelStart,
      end_date: cancelEnd,
      items: [{ item_id: items['TND-01'].id, quantity: 1, subtotal: cancelTotalPrice }],
      deposit: { type: 'ktp' },
      total_price: cancelTotalPrice,
      dp_paid: Math.round(cancelTotalPrice / 2),
      dp_method: 'transfer',
    }),
  });
  await selfApi(`/api/bookings/${cancelBooking.id}/cancel`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Pelanggan ganti rencana, batal mendadak.' }),
  });
  await selfApi(`/api/bookings/${cancelBooking.id}/cancel-settlement`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ choice: 'forfeit', reason: 'Kebijakan DP hangus untuk pembatalan mendadak.' }),
  });

  return {
    businessId,
    businessName: BUSINESS_NAME,
    ownerEmail: OWNER_EMAIL,
    karyawanEmail: KARYAWAN_EMAIL,
    password: DEMO_PASSWORD,
  };
}
