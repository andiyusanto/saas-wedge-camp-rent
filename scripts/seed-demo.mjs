// Reset & reseed satu akun demo (owner + karyawan) untuk ditunjukkan ke calon
// vendor. Dipakai lewat: npm run seed:demo
//
// Aman dijalankan berkali-kali — setiap run menghapus semua item/transaksi
// lama milik business demo lalu membuat set data baru dari nol. Akun login
// (owner & karyawan) serta business-nya sendiri TIDAK dihapus/dibuat ulang,
// supaya kredensial demo yang sudah dibagikan ke calon vendor tetap sama.
//
// Butuh SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY (baca dari backend/.env lewat
// --env-file, lihat package.json), dan backend yang sedang jalan di
// API_BASE_URL (default http://localhost:3001) — booking dibuat lewat
// endpoint backend asli (bukan insert langsung ke tabel bookings) supaya
// nomor booking, validasi kapasitas, dan audit trail tetap konsisten dengan
// alur pemakaian sungguhan.

const SUPABASE_URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
const API_BASE_URL = process.env.API_BASE_URL ?? 'http://localhost:3001';

const OWNER_EMAIL = process.env.DEMO_OWNER_EMAIL ?? 'demo.pemilik@sewalog.test';
const KARYAWAN_EMAIL = process.env.DEMO_KARYAWAN_EMAIL ?? 'demo.karyawan@sewalog.test';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'CobaSewalog2026';
const BUSINESS_NAME = 'Demo — Coba Sewalog';

// Logo placeholder demo (migration 035) — sama persis dengan DEMO_LOGO_URL
// di backend/src/lib/demoReset.ts (beda runtime, jaga tetap sinkron).
const DEMO_LOGO_URL = 'https://image.sewalog.com/logos/a8d1e327-5e1a-4d5e-b657-489c93a46e36/demo-placeholder.png';

if (!SUPABASE_URL || !ANON_KEY) {
  console.error('SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY belum ada di environment.');
  console.error('Jalankan lewat: npm run seed:demo (sudah di-set --env-file=backend/.env)');
  process.exit(1);
}

// Sewalog pakai WIB (UTC+7) sebagai default timezone — semua vendor pilot
// ada di Malang Raya (lihat CLAUDE.md bagian 3). Tanggal dihitung relatif ke
// WIB, bukan timezone lokal mesin yang menjalankan script ini, biar tidak
// bergeser tergantung di mana script dijalankan — sama seperti
// backend/src/lib/dates.ts, dijaga tetap sinkron kalau salah satu diubah.
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function todayInWIB() {
  return new Date(Date.now() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateStr, amount) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + amount * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function todayPlus(days) {
  return addDays(todayInWIB(), days);
}

// Sabtu terdekat SETELAH hari ini (kalau hari ini sendiri Sabtu, maju ke
// Sabtu minggu depan) — sama persis dengan nextWeekend() di
// backend/src/lib/demoReset.ts, jaga tetap sinkron kalau salah satu diubah.
function nextWeekend() {
  const today = todayInWIB();
  const [y, m, d] = today.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Minggu..6=Sabtu
  let toSaturday = (6 - dow + 7) % 7;
  if (toSaturday === 0) toSaturday = 7;
  const saturday = addDays(today, toSaturday);
  return { saturday, sunday: addDays(saturday, 1) };
}

// Sama persis dengan computeItemRentalPrice() di
// frontend/src/utils/formatters.ts dan backend/src/lib/demoReset.ts
// (migration 034) — tiga runtime beda, jaga tetap sinkron. `rates` =
// { price_per_day, day2_rate, day3_rate, day4_rate, day5_rate, extra_day_rate }.
function dailyRateForDay(rates, day) {
  switch (day) {
    case 1:
      return rates.price_per_day;
    case 2:
      return rates.day2_rate;
    case 3:
      return rates.day3_rate;
    case 4:
      return rates.day4_rate;
    case 5:
      return rates.day5_rate;
    default:
      return rates.extra_day_rate;
  }
}

function computeItemRentalPrice(rates, days) {
  if (days <= 0) return 0;
  let total = 0;
  for (let day = 1; day <= Math.min(days, 5); day++) total += dailyRateForDay(rates, day);
  if (days > 5) total += (days - 5) * rates.extra_day_rate;
  return total;
}

// Sama persis dengan rentalDays() di frontend/src/utils/formatters.ts —
// jaga tetap sinkron kalau formulanya berubah di sana. mode HARUS cocok
// dengan businesses.rental_day_mode toko demo (DEMO_RENTAL_DAY_MODE di
// bawah, lihat catatan sama di backend/src/lib/demoReset.ts).
function rentalDays(start, end, mode) {
  const ms = new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime();
  const nights = Math.round(ms / 86_400_000);
  return mode === 'per_malam' ? Math.max(1, nights) : Math.max(1, nights + 1);
}

const DEMO_RENTAL_DAY_MODE = 'per_malam';

async function authRequest(path, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

async function signInOrSignUp(email, password) {
  const signIn = await authRequest('token?grant_type=password', { email, password });
  if (signIn.ok) return signIn.json;

  const signUp = await authRequest('signup', { email, password });
  if (!signUp.ok) {
    throw new Error(`Gagal signup/login ${email}: ${JSON.stringify(signUp.json)}`);
  }
  if (signUp.json.access_token) return signUp.json;

  // Signup sukses tapi tidak langsung dapat sesi (mis. confirm-email aktif) —
  // coba login sekali lagi untuk kasus di mana project ini sebenarnya sudah
  // punya user ini tapi password beda dari default (jarang terjadi, tapi
  // pesan error di sini lebih jelas daripada retry diam-diam).
  const retry = await authRequest('token?grant_type=password', { email, password });
  if (retry.ok) return retry.json;
  throw new Error(
    `User ${email} kebuat tapi tidak dapat sesi login langsung — cek toggle "Confirm email" di Supabase Auth (harus OFF untuk demo ini bisa login otomatis).`,
  );
}

async function rest(path, token, init = {}) {
  const headers = {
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
  return json;
}

async function api(path, token, init = {}) {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`API ${init.method ?? 'GET'} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
}

// Sisa unit TERKECIL di antara startDate..startDate+days-1, lewat endpoint
// GET /api/availability yang sudah ada — sama persis dengan remainingUnits()
// di backend/src/lib/demoReset.ts, jaga tetap sinkron. SENGAJA bukan
// reimplementasi usedUnitsOn() sendiri di sini, supaya "penuh" yang dicatat
// selalu sepakat dengan validasi kapasitas POST /bookings yang sungguhan.
async function remainingUnits(itemCode, startDate, days, token) {
  const resp = await api(`/api/availability?start_date=${startDate}&days=${days}`, token);
  const item = resp.items.find((i) => i.code === itemCode);
  if (!item) throw new Error(`remainingUnits: item ${itemCode} tidak ditemukan di /api/availability`);
  return Math.min(...item.remaining);
}

async function main() {
  console.log('== Seed akun demo Sewalog ==');
  console.log('Supabase:', SUPABASE_URL);
  console.log('Backend :', API_BASE_URL);

  const owner = await signInOrSignUp(OWNER_EMAIL, DEMO_PASSWORD);
  const ownerToken = owner.access_token;
  const ownerId = owner.user.id;
  console.log('OK login owner:', OWNER_EMAIL);

  let businesses = await rest(`businesses?select=id,name&owner_id=eq.${ownerId}`, ownerToken);
  let businessId;

  if (businesses.length === 0) {
    // Prefer: return=minimal di dua insert ini SENGAJA — kalau minta baris
    // balik (return=representation), PostgREST melakukan read-back yang
    // kena RLS SELECT (is_member_of()), yang di titik ini masih false
    // karena baris business_members belum ada. Sama persis kasus yang
    // dulu dipecahkan di OnboardingScreen.tsx (lihat migration 007).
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
    console.log('OK business demo dibuat:', businessId);
  } else {
    businessId = businesses[0].id;
    console.log('OK business demo sudah ada:', businessId);
  }

  // Kota Malang — dipakai sebagai baku businesses.regency_id DAN
  // public_pages.regency_id di bawah.
  const [malangRegency] = await rest(
    `regencies?select=id&name=eq.Kota Malang`,
    ownerToken,
  );

  // Idempotent di setiap reset, SELURUH Info Usaha + pengaturan rental
  // dipatch ulang ke baku (bukan cuma logo) — lihat komentar sama di
  // demoReset.ts untuk alasan lengkap (bug 10 Nov 2026).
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
      min_rental_days: null,
      max_rental_days: null,
      reschedule_deadline_days: null,
      // Batas jam kembali (migration 062) — baku null/false (ikuti jam
      // ambil), sama pola field lain di patch ini (lihat demoReset.ts).
      return_deadline_time: null,
      return_deadline_next_day: false,
      // Cara hitung denda telat (migration 063) — baku bertahap_12jam,
      // sama pola field lain di patch ini (lihat demoReset.ts).
      late_fee_mode: 'bertahap_12jam',
      late_fee_per_hour: null,
      late_fee_per_hour_cap_enabled: true,
      // Mode "Atur sendiri" (migration 084) — baku null, sama pola
      // late_fee_per_hour di atas (lihat demoReset.ts).
      late_fee_custom_tiers: null,
      logo_url: DEMO_LOGO_URL,
      // Voucher Pelanggan Setia (migration 090) -- paritas demoReset.ts,
      // lihat komentar lengkap di sana.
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
  console.log('OK login karyawan:', KARYAWAN_EMAIL);

  const existingMembership = await rest(
    `business_members?select=id&business_id=eq.${businessId}&user_id=eq.${karyawanId}`,
    karyawanToken,
  );

  if (existingMembership.length === 0) {
    const invite = await api('/api/team/invites', ownerToken, {
      method: 'POST',
      body: JSON.stringify({ businessId, role: 'karyawan' }),
    });
    await api('/api/team/invites/redeem', karyawanToken, {
      method: 'POST',
      body: JSON.stringify({ code: invite.invite.code }),
    });
    console.log('OK karyawan demo bergabung ke business');
  } else {
    console.log('OK karyawan demo sudah jadi anggota');
  }

  // --- Reset: hapus TOTAL rantai booking demo lama (status apa pun) ---
  // Dulu cuma menutup dipesan/aktif via /pickup+/cancel — booking yang
  // sudah selesai/telat tidak pernah tersentuh (tidak ada endpoint produk
  // untuk "membuka lagi" transaksi yang sudah ditutup, sengaja, demi
  // integritas data vendor asli), jadi menumpuk selamanya dan akhirnya
  // overflow kapasitas item dengan readiness_hours>0 (lihat catatan
  // panjang di migrations/036_reset_demo_bookings.sql). Sekarang lewat
  // RPC security-definer reset_demo_bookings() (migration 036), yang
  // menghapus booking_status_history/penalties/deposits/booking_items/
  // bookings untuk business demo SAJA — fungsinya sendiri memverifikasi
  // business_id + pemanggil benar-benar demo sebelum menghapus apa pun,
  // jadi tidak perlu/tidak boleh menambah policy DELETE generik yang akan
  // melanggar prinsip append-only booking_status_history untuk vendor
  // asli.
  console.log('-- Menghapus transaksi demo dari run sebelumnya --');
  await rest('rpc/reset_demo_bookings', ownerToken, {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ p_business_id: businessId }),
  });
  console.log('OK transaksi lama dihapus');

  // Hapus SEMUA customers business demo ini (SETELAH bookings dihapus di
  // atas -- urutan FK). Pola sama demoReset.ts (review koordinator 23 Nov
  // 2026) -- demo dipakai publik, baris customers menumpuk kalau tidak
  // dibersihkan tiap reset.
  await rest(`customers?business_id=eq.${businessId}`, ownerToken, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  console.log('OK customers lama dihapus');

  // --- Seed katalog alat ---
  console.log('-- Menambahkan katalog alat demo --');

  // Foto CC-licensed dari Wikimedia Commons, diunggah sekali lewat endpoint
  // upload asli (/api/uploads/item-image) ke R2 — bukan link langsung ke
  // Wikimedia, supaya konsisten dengan alur foto vendor sungguhan dan tidak
  // bergantung ketersediaan Wikimedia saat demo. Sumber: EurekaTent.JPG (CC
  // BY-SA 3.0, SriMesh), Mummy_bag.jpg (public domain), IWATANI_PORTABLE_GAS
  // _STOVE.jpg (CC BY-SA 4.0, Dinkun Chen), Self-inflating_mat.jpg (CC BY
  // 3.0, Pierrelagrange), Berghaus_Vulcan.jpg (CC BY-SA 2.5, LHOON),
  // Petzl_Zoom_headlamp.jpg (CC BY 2.0, Olgierd/Flickr). URL diikat ke
  // businessId demo yang sekarang — kalau business demo pernah dibuat ulang
  // dengan id baru, foto ini perlu diunggah ulang.
  const R2_BASE = 'https://image.sewalog.com/items/a8d1e327-5e1a-4d5e-b657-489c93a46e36';

  const itemDefs = [
    {
      code: 'TND-01',
      name: 'Tenda Dome 4 Orang',
      category: 'Tenda',
      variant: 'Family Series',
      size: null,
      color: 'Hijau Army',
      total_units: 8,
      // Contoh harga bertingkat per-hari (migration 034): hari 1 Rp30rb,
      // hari 2 Rp20rb, hari 3 dst Rp10rb/hari (4 hari = 70rb, 7 hari =
      // 100rb) — satu-satunya alat demo yang sengaja diubah polanya.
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
      // Setara perilaku lama (diskon setelah 3 hari jadi 10rb/hari).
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
      // Flat.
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
      // Setara perilaku lama (diskon setelah 5 hari jadi 25rb/hari).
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

  // Upsert by-kode, bukan delete+insert — item lama mungkin sudah dipakai di
  // booking_items pada transaksi yang ditutup (bukan dihapus) di atas, jadi
  // menghapusnya akan kena FK violation juga. Reset ke nilai seed default
  // kalau sudah ada, insert kalau belum.
  const existingItems = await rest(`items?select=id,code&business_id=eq.${businessId}`, ownerToken);
  const existingByCode = Object.fromEntries(existingItems.map((i) => [i.code, i.id]));

  const items = {};
  for (const def of itemDefs) {
    const existingId = existingByCode[def.code];
    if (existingId) {
      const [row] = await rest(`items?id=eq.${existingId}`, ownerToken, {
        method: 'PATCH',
        body: JSON.stringify({ ...def, deactivated_at: null }),
      });
      items[def.code] = row;
      console.log(`  ~ ${def.name} (diperbarui)`);
    } else {
      const [row] = await rest('items', ownerToken, {
        method: 'POST',
        body: JSON.stringify({ business_id: businessId, ...def }),
      });
      items[def.code] = row;
      console.log(`  + ${def.name}`);
    }
  }

  // Alat TAMBAHAN di luar 6 kode seed (atau tanpa kode) DIHAPUS PERMANEN
  // (revisi koordinator 17 Nov 2026) — ID dikumpulkan dulu, dihapus
  // SETELAH paket ekstra di bawah (lihat komentar sama di demoReset.ts).
  const seedCodes = new Set(itemDefs.map((d) => d.code));
  const extraItemIds = existingItems.filter((i) => !seedCodes.has(i.code)).map((i) => i.id);

  // Paket Alat contoh (Tahap 1, migration 064) — sama persis demoReset.ts
  // (upsert by-nama, bundles tidak punya kolom `code`).
  const existingBundles = await rest(`bundles?select=id,name&business_id=eq.${businessId}`, ownerToken);
  const existingBundleByName = Object.fromEntries(existingBundles.map((b) => [b.name, b.id]));

  const bundleDefs = [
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

  for (const def of bundleDefs) {
    const bundleFields =
      def.pricing_mode === 'sendiri'
        ? { pricing_mode: 'sendiri', price_per_day: 60000, day2_rate: 50000, day3_rate: 40000, day4_rate: 40000, day5_rate: 40000, extra_day_rate: 40000, discount_type: null, discount_value: null }
        : { pricing_mode: 'ikuti_alat', price_per_day: null, day2_rate: null, day3_rate: null, day4_rate: null, day5_rate: null, extra_day_rate: null, discount_type: def.discount_type, discount_value: def.discount_value };

    const existingId = existingBundleByName[def.name];
    let bundleRow;
    if (existingId) {
      [bundleRow] = await rest(`bundles?id=eq.${existingId}`, ownerToken, {
        method: 'PATCH',
        body: JSON.stringify({ description: def.description, deactivated_at: null, ...bundleFields }),
      });
    }
    // Sama perbaikan dengan demoReset.ts (review koordinator 23 Nov 2026)
    // -- PATCH baris 0 (id drift) jatuh ke INSERT, bukan crash [0].id.
    if (!bundleRow) {
      [bundleRow] = await rest('bundles', ownerToken, {
        method: 'POST',
        body: JSON.stringify({ business_id: businessId, name: def.name, description: def.description, ...bundleFields }),
      });
    }
    if (!bundleRow) throw new Error(`seed-demo: gagal upsert paket ${def.name}`);
    const bundleId = bundleRow.id;

    await rest(`bundle_items?bundle_id=eq.${bundleId}`, ownerToken, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await rest('bundle_items', ownerToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(def.components.map((c) => ({ bundle_id: bundleId, business_id: businessId, item_id: items[c.code].id, quantity: c.quantity }))),
    });
    console.log(`  + Paket ${def.name}`);
  }

  // DIHAPUS PERMANEN (revisi koordinator 17 Nov 2026) — bundle_items.bundle_id
  // ON DELETE CASCADE (migration 064) membersihkan resepnya otomatis.
  const seedBundleNames = new Set(bundleDefs.map((d) => d.name));
  const extraBundleIds = existingBundles.filter((b) => !seedBundleNames.has(b.name)).map((b) => b.id);
  if (extraBundleIds.length > 0) {
    await rest(`bundles?id=in.(${extraBundleIds.join(',')})&business_id=eq.${businessId}`, ownerToken, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
    console.log(`  - ${extraBundleIds.length} paket tambahan di luar seed dihapus`);
  }

  // Alat ekstra BARU dihapus di sini, SETELAH paket ekstra di atas --
  // lihat alasan urutan di demoReset.ts.
  if (extraItemIds.length > 0) {
    await rest(`items?id=in.(${extraItemIds.join(',')})&business_id=eq.${businessId}`, ownerToken, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
    console.log(`  - ${extraItemIds.length} alat tambahan di luar seed dihapus`);
  }

  // --- Barang Jual contoh (v1, brief 16 Nov 2026, migration 066) --
  // upsert by-nama, pola PERSIS bundles di atas.
  const existingSaleItems = await rest(`sale_items?select=id,name&business_id=eq.${businessId}`, ownerToken);
  const existingSaleItemByName = Object.fromEntries(existingSaleItems.map((s) => [s.name, s.id]));

  // Jual Cepat + Jasa tanpa stok (brief 1 Des 2026) -- "Jasa Cuci
  // Tenda" (is_service=true) ditambahkan ke seed, pola PERSIS
  // demoReset.ts. Dua jasa tambahan (Order Jasa, brief Gelombang 3,
  // migration 085) -- pola PERSIS demoReset.ts.
  const saleItemDefs = [
    { name: 'Baterai AA', price: 10000, stock: 40, low_stock_threshold: 10 },
    { name: 'Jas Hujan Plastik', price: 15000, stock: 25, low_stock_threshold: 5 },
    { name: 'Hand Warmer', price: 12000, stock: 30, low_stock_threshold: 5 },
    { name: 'Jasa Cuci Tenda', price: 25000, stock: 0, low_stock_threshold: null, is_service: true },
    { name: 'Cuci Carrier 60L', price: 35000, stock: 0, low_stock_threshold: null, is_service: true },
    { name: 'Jahit Tenda', price: 20000, stock: 0, low_stock_threshold: null, is_service: true },
  ];

  for (const def of saleItemDefs) {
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
    console.log(`  + Barang Jual ${def.name}`);
  }

  const seedSaleItemNames = new Set(saleItemDefs.map((d) => d.name));
  // DIHAPUS PERMANEN (revisi koordinator 17 Nov 2026).
  const extraSaleItemIds = existingSaleItems.filter((s) => !seedSaleItemNames.has(s.name)).map((s) => s.id);
  if (extraSaleItemIds.length > 0) {
    await rest(`sale_items?id=in.(${extraSaleItemIds.join(',')})&business_id=eq.${businessId}`, ownerToken, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
    console.log(`  - ${extraSaleItemIds.length} barang jual tambahan di luar seed dihapus`);
  }

  // --- Order Jasa contoh "Sedang dikerjakan" (brief Gelombang 3, migration
  // 085/086) -- pola PERSIS demoReset.ts, lewat RPC create_quick_sale yang
  // sama dengan jalur produk sungguhan.
  const saleItemsAfterSeed = await rest(`sale_items?select=id,name&business_id=eq.${businessId}`, ownerToken);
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
    console.log('  + Order Jasa contoh: Jasa Cuci Tenda (Sedang dikerjakan)');
  }

  // Jual Cepat BIASA -- paritas demoReset.ts.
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
    console.log('  + Jual Cepat biasa: Jas Hujan Plastik x2 (lunas, tanpa sewa)');
  }

  // --- Jenis Pelanggan contoh (Member/Mitra, brief 23 Nov 2026) -- sama
  // persis demoReset.ts.
  const existingCustomerTypes = await rest(`customer_types?select=id,name&business_id=eq.${businessId}`, ownerToken);
  const existingCustomerTypeByName = Object.fromEntries(existingCustomerTypes.map((t) => [t.name, t.id]));
  const customerTypeDefs = [
    { name: 'Member', discount_percent: 10, discount_applies_to_sale_items: false },
    { name: 'Mitra', discount_percent: 15, discount_applies_to_sale_items: false },
  ];
  const customerTypeIdByName = {};
  for (const def of customerTypeDefs) {
    const existingId = existingCustomerTypeByName[def.name];
    if (existingId) {
      await rest(`customer_types?id=eq.${existingId}`, ownerToken, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ discount_percent: def.discount_percent, discount_applies_to_sale_items: def.discount_applies_to_sale_items, deactivated_at: null }),
      });
      customerTypeIdByName[def.name] = existingId;
    } else {
      const created = await rest('customer_types', ownerToken, {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ business_id: businessId, ...def }),
      });
      customerTypeIdByName[def.name] = created[0].id;
    }
  }
  console.log('  + Jenis Pelanggan contoh: Member -10%, Mitra -15%');

  // Push subscriptions (migration 056) milik business demo — sama persis
  // demoReset.ts.
  await rest(`push_subscriptions?business_id=eq.${businessId}`, ownerToken, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });

  // --- Etalase Online contoh (published, sama persis logikanya dengan
  // demoReset.ts — supaya verifikasi hidup /toko/{slug} bisa langsung
  // dilakukan sehabis seed, tanpa perlu isi manual dulu) ---
  console.log('-- Mengaktifkan Etalase Online demo --');
  const existingPublicPage = await rest(`public_pages?select=business_id&business_id=eq.${businessId}`, ownerToken);
  // Field pembayaran/Pesanan Online juga dipatch ulang ke baku (placeholder
  // demo, bukan data vendor asli) — lihat komentar sama di demoReset.ts.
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
    // kolom lama TIDAK dikirim lagi, trigger DB mensinkronkan otomatis.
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
    // Gelombang 2 Bagian A+B (brief 1 Des 2026) -- sama persis demoReset.ts.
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

  // --- Seed transaksi contoh (dibuat lewat backend, bukan insert langsung) ---
  console.log('-- Membuat transaksi contoh --');

  async function createBooking({ customer, customer_id, start_date, end_date, deposit, entries }) {
    const days = rentalDays(start_date, end_date, DEMO_RENTAL_DAY_MODE);
    const subtotalFor = (code, qty) => qty * computeItemRentalPrice(items[code], days);
    const total_price = entries.reduce((sum, [code, qty]) => sum + subtotalFor(code, qty), 0);

    const payload = {
      businessId,
      ...(customer_id ? { customer_id } : { customer }),
      start_date,
      end_date,
      items: entries.map(([code, qty]) => ({ item_id: items[code].id, quantity: qty, subtotal: subtotalFor(code, qty) })),
      deposit,
      total_price,
    };

    const result = await api('/api/bookings', ownerToken, { method: 'POST', body: JSON.stringify(payload) });
    return result;
  }

  // Waktu ambil data demo (brief 30 Nov 2026) -- salinan PERSIS dari
  // backend/src/lib/demoReset.ts (alasan lengkap & dua pengaman WAJIB
  // ada di komentar fungsi yang sama di sana): POST /bookings selalu
  // men-stempel picked_up_at=now(), salah untuk fixture yang dibuat
  // MUNDUR di sini. TIDAK menyentuh POST /bookings sama sekali.
  async function backdatePickedUpAt(bookingId, start_date) {
    const today = todayInWIB();
    if (start_date >= today) return; // hari ini/masa depan -- biarkan now().

    const picked_up_at = `${start_date}T10:00:00+07:00`;
    const rows = await rest(`bookings?id=eq.${bookingId}&business_id=eq.${businessId}`, ownerToken, {
      method: 'PATCH',
      body: JSON.stringify({ picked_up_at }),
    });
    if (rows.length !== 1) {
      throw new Error(`seed-demo: PATCH picked_up_at booking ${bookingId} mengubah ${rows.length} baris (bukan 1) -- dibatalkan`);
    }
  }

  await createBooking({
    customer: { name: 'Dimas Prasetyo', phone: '081234000001' },
    start_date: todayPlus(3),
    end_date: todayPlus(6),
    deposit: { type: 'ktp' },
    entries: [['TND-01', 1], ['MT-04', 2]],
  });
  console.log('  + Booking "dipesan" (belum diambil, 3 hari lagi): Dimas Prasetyo');

  const rinaStart = todayPlus(-1);
  const rinaBooking = await createBooking({
    customer: { name: 'Rina Wulandari', phone: '081234000002' },
    start_date: rinaStart,
    end_date: todayPlus(3),
    deposit: { type: 'uang', amount: 100000 },
    entries: [['SB-02', 2], ['KP-03', 1], ['HL-06', 2]],
  });
  await backdatePickedUpAt(rinaBooking.id, rinaStart);
  console.log('  + Booking "aktif" (sedang berjalan, on-time): Rina Wulandari');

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
  await backdatePickedUpAt(overdueBooking.id, bagusStart);
  await api(`/api/bookings/${overdueBooking.id}/penalties`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      type: 'kerusakan',
      amount: 50000,
      description: 'Resleting tenda rusak, dilaporkan penyewa sebelum barang dikembalikan.',
    }),
  });
  console.log('  + Booking "aktif" terlambat (jatuh tempo 2 hari lalu) + denda kerusakan: Bagus Setiawan');
  // Pengingat via WhatsApp -- REUSE booking Bagus di atas (koreksi
  // koordinator: jangan buat booking overdue baru), paritas demoReset.ts.
  await api(`/api/bookings/${overdueBooking.id}/reminders`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ kind: 'telat', include_fee: true }),
  });
  console.log('  + Pengingat WA dicatat untuk booking Bagus Setiawan');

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
  const [ahmadBookingRow] = await rest(
    `bookings?select=customer_id&id=eq.${ahmadFirstBooking.id}`,
    ownerToken,
  );
  if (!ahmadBookingRow) throw new Error('seed-demo: booking pertama Ahmad Fauzi tidak ditemukan setelah dibuat');
  const ahmadCustomerId = ahmadBookingRow.customer_id;
  await api(`/api/bookings/${ahmadFirstBooking.id}/return`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ late_fee_amount: 0, extra_penalties: [], return_deposits: true }),
  });
  // WAJIB setelah /return -- lihat alasan di demoReset.ts (status/denda
  // sudah final sebelum PATCH kosmetik ini).
  await backdatePickedUpAt(ahmadFirstBooking.id, ahmadStart);
  console.log('  + Booking "selesai" (tepat waktu): Ahmad Fauzi (transaksi pertama)');

  await createBooking({
    customer_id: ahmadCustomerId,
    start_date: todayPlus(0),
    end_date: todayPlus(2),
    deposit: { type: 'stnk' },
    entries: [['SB-02', 1], ['KP-03', 1]],
  });
  console.log('  + Booking "aktif" (pelanggan lama, reuse customer_id): Ahmad Fauzi (transaksi kedua)');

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
  await api(`/api/bookings/${lateBooking.id}/return`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      late_fee_amount: 110000,
      extra_penalties: [
        { type: 'kehilangan', amount: 40000, description: '1 matras camping hilang, tidak dikembalikan pelanggan.' },
      ],
      return_deposits: true,
    }),
  });
  await backdatePickedUpAt(lateBooking.id, sitiStart);
  console.log('  + Booking "telat" (sudah ditutup, denda keterlambatan + kehilangan): Siti Rahma');

  // Satu alat PENUH di akhir pekan terdekat — lihat komentar yang sama di
  // backend/src/lib/demoReset.ts untuk alasan lengkapnya (dihitung lewat
  // remainingUnits(), bukan angka hardcode, karena TND-01 sudah dipakai
  // booking lain di atas dan jumlahnya tergantung hari script dijalankan).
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
    console.log(`  + Booking "dipesan" (PENUH, ${tndRemaining} unit): Yoga Pratama, Tenda Dome ${saturday}..${sunday}`);
  } else {
    console.log(`  (TND-01 sudah penuh di ${saturday}..${sunday} tanpa booking tambahan, dilewati)`);
  }

  // --- Label contoh Member/Mitra -- sama persis demoReset.ts (dipindah
  // ke akhir, setelah pelanggan fixture di atas benar-benar ada).
  const customerLabelDefs = [
    { name: 'Bagus Setiawan', customerType: 'Member', isWatchlisted: false, note: null },
    { name: 'Rina Wulandari', customerType: 'Mitra', isWatchlisted: true, note: 'Pernah telat 2x, tagih DP penuh di muka.' },
  ];
  for (const def of customerLabelDefs) {
    const rows = await rest(
      `customers?select=id&business_id=eq.${businessId}&name=eq.${encodeURIComponent(def.name)}&order=created_at.desc&limit=1`,
      ownerToken,
    );
    if (rows[0]) {
      await rest(`customers?id=eq.${rows[0].id}`, ownerToken, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ customer_type_id: customerTypeIdByName[def.customerType], is_watchlisted: def.isWatchlisted, note: def.note }),
      });
    }
  }
  console.log('  + Label contoh: Bagus Setiawan (Member), Rina Wulandari (Mitra, Waspada)');

  // --- Voucher Pelanggan Setia (migration 090) -- paritas demoReset.ts,
  // lihat komentar lengkap di sana. Lewat POST /bookings (create_booking_atomic)
  // yang sama, bukan insert langsung ke tabel voucher. Opsi D (koreksi
  // koordinator): /return "asli" SELALU menghasilkan 'telat' untuk end_date
  // berminggu-minggu lalu (isLate dihitung dari now=new Date() SUNGGUHAN,
  // bukan dari late_fee_amount yang cuma nominal) -- SETELAH /return (tanpa
  // penalti keterlambatan, late_fee_amount=0), PATCH kosmetik LANGSUNG
  // bookings.status='selesai'+actual_return_at=end+10:00 WIB (perluasan
  // preseden picked_up_at kosmetik), plus satu baris booking_status_history
  // 'selesai' baru -- baris 'telat' dari /return TETAP ada (append-only).
  // Endpoint /return sendiri TIDAK disentuh.
  try {
    async function seedVoucherCustomer(name, phone, dayOffsets) {
      let customerId;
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
          const [row] = await rest(`bookings?select=customer_id&id=eq.${booking.id}`, ownerToken);
          if (!row) throw new Error(`seed-demo: booking voucher pertama (${name}) tidak ditemukan setelah dibuat`);
          customerId = row.customer_id;
        }
        await api(`/api/bookings/${booking.id}/return`, ownerToken, {
          method: 'POST',
          body: JSON.stringify({ late_fee_amount: 0, extra_penalties: [], return_deposits: true }),
        });
        // WAJIB setelah /return -- lihat alasan di demoReset.ts.
        await backdatePickedUpAt(booking.id, start);
        const actual_return_at = `${end}T10:00:00+07:00`;
        const closedRows = await rest(`bookings?id=eq.${booking.id}&business_id=eq.${businessId}`, ownerToken, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'selesai', actual_return_at }),
        });
        if (closedRows.length !== 1) {
          throw new Error(`seed-demo: PATCH status selesai booking voucher ${booking.id} mengubah ${closedRows.length} baris (bukan 1) -- dibatalkan`);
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
    console.log('  + Voucher Pelanggan Setia: Budi Santoso (5/5, voucher tersedia, selesai), Citra Amelia (3/5, progres, selesai)');
  } catch (err) {
    console.warn('[seed-demo] contoh progres Voucher Pelanggan Setia gagal (non-fatal, lanjut):', err);
  }

  // --- Cakupan fitur tambahan (brief demo-cakupan-fitur-2026-12.md) --
  // paritas PERSIS demoReset.ts, lihat komentar lengkap di sana untuk
  // alasan tiap keputusan (RPC create_booking_request dipanggil langsung
  // bukan lewat Express, konsolidasi supaya Transaksi Aktif tetap ±10
  // kartu, dsb).
  const pesananStart = todayPlus(5);
  const pesananEnd = todayPlus(8);
  const pesananDays = rentalDays(pesananStart, pesananEnd, DEMO_RENTAL_DAY_MODE);
  const baterai = saleItemsAfterSeed.find((s) => s.name === 'Baterai AA');
  if (!baterai) throw new Error('seed-demo: sale_item Baterai AA tidak ditemukan untuk fixture Pesanan Online');
  // Syarat & Ketentuan -- paritas demoReset.ts, dibaca live (bukan
  // hardcode null) supaya tidak kena "syarat telah diperbarui".
  const [pesananPage] = await rest(
    `public_pages?select=current_terms_version_id&business_id=eq.${businessId}`,
    ownerToken,
  );
  const pesananEstimate = computeItemRentalPrice(items['HL-06'], pesananDays) * 1 + 10000 * 2;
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
  console.log('  + Pesanan Online masuk (belum dikonfirmasi): Wira Nugroho');

  const dpStart = todayPlus(-2);
  const dpEnd = todayPlus(1);
  const dpDays = rentalDays(dpStart, dpEnd, DEMO_RENTAL_DAY_MODE);
  const dpTotalPrice = computeItemRentalPrice(items['KP-03'], dpDays) * 1;
  const dpBooking = await api('/api/bookings', ownerToken, {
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
  await api(`/api/bookings/${dpBooking.id}/payments`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ amount: 20000, method: 'transfer', kind: 'pembayaran' }),
  });
  console.log('  + DP sebagian + Biaya Lain (ongkir), Sisa Tagihan masih ada: Wulan Kartika');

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
  await api(`/api/bookings/${earlyBooking.id}/pickup`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ payment: { amount: earlyTotalPrice, method: 'tunai' } }),
  });
  console.log('  + Diambil lebih awal + Lunasi sekarang saat ambil: Fajar Ramadhan');

  const reschedStart = todayPlus(15);
  const reschedEnd = todayPlus(17);
  const reschedBooking = await createBooking({
    customer: { name: 'Putri Lestari', phone: '081234000012' },
    start_date: reschedStart,
    end_date: reschedEnd,
    deposit: { type: 'ktp' },
    entries: [['MT-04', 2]],
  });
  await api(`/api/bookings/${reschedBooking.id}/reschedule`, ownerToken, {
    method: 'PATCH',
    body: JSON.stringify({
      start_date: todayPlus(16),
      end_date: todayPlus(19),
      reason: 'Pelanggan minta maju jadwal 1 hari',
    }),
  });
  await api(`/api/bookings/${reschedBooking.id}/items`, ownerToken, {
    method: 'PATCH',
    body: JSON.stringify({
      items: [
        { item_id: items['MT-04'].id, quantity: 2 },
        { item_id: items['SB-02'].id, quantity: 1 },
      ],
      reason: 'Pelanggan tambah 1 sleeping bag saat konfirmasi ulang',
    }),
  });
  console.log('  + Ubah Jadwal + Ubah Alat (satu kartu, dua riwayat): Putri Lestari');

  const waiveStart = todayPlus(-9);
  const waiveBooking = await createBooking({
    customer: { name: 'Doni Saputra', phone: '081234000013' },
    start_date: waiveStart,
    end_date: todayPlus(-7),
    deposit: { type: 'ktp' },
    entries: [['CR-05', 1]],
  });
  await api(`/api/bookings/${waiveBooking.id}/return`, ownerToken, {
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
  console.log('  + Denda telat dibebaskan ("Terlambat, dibebaskan"): Doni Saputra');

  const cancelStart = todayPlus(21);
  const cancelEnd = todayPlus(23);
  const cancelDays = rentalDays(cancelStart, cancelEnd, DEMO_RENTAL_DAY_MODE);
  const cancelTotalPrice = computeItemRentalPrice(items['TND-01'], cancelDays) * 1;
  const cancelBooking = await api('/api/bookings', ownerToken, {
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
  await api(`/api/bookings/${cancelBooking.id}/cancel`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Pelanggan ganti rencana, batal mendadak.' }),
  });
  await api(`/api/bookings/${cancelBooking.id}/cancel-settlement`, ownerToken, {
    method: 'POST',
    body: JSON.stringify({ choice: 'forfeit', reason: 'Kebijakan DP hangus untuk pembatalan mendadak.' }),
  });
  console.log('  + Batal + DP hangus: Eka Pratiwi');

  console.log('\n== Selesai ==');
  console.log('Business demo :', BUSINESS_NAME, `(${businessId})`);
  console.log('Login pemilik :', OWNER_EMAIL, '/', DEMO_PASSWORD);
  console.log('Login karyawan:', KARYAWAN_EMAIL, '/', DEMO_PASSWORD);
}

main().catch((err) => {
  console.error('GAGAL:', err.message);
  process.exit(1);
});
