import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import type { DurationLabelStyle, RentalDayMode } from '../utils/formatters';
import type { BusinessTimezone } from './useRegencies';
import { mapBusinessCheckViolation } from '../utils/businessCheckErrors';
import { fetchWithRetry } from '../utils/retryableError';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Error yang disurfacing ke UI (App.tsx) -- bukan cuma string pesan mentah,
// supaya layar "Gagal Memuat Usaha" bisa menampilkan kode singkat non-teknis
// (brief 28 Des 2026, poin 3) tanpa pernah menampilkan pesan Postgres asli.
export type BusinessError = { message: string; code?: string | null };

export type Business = {
  id: string;
  name: string;
  owner_name: string | null;
  phone: string | null;
  address: string | null;
  regency_id: string | null;
  district_id: string | null; // kecamatan, opsional (migration 052)
  late_tolerance_hours: number;
  logo_url: string | null;
  timezone: BusinessTimezone; // migration 053, default WIB
  // Cara hitung durasi sewa (migration 049) — setting LIVE, dipakai
  // untuk transaksi BARU (NewBookingModal). Transaksi yang sudah dibuat
  // punya snapshot sendiri di bookings.rental_day_mode, tidak ikut
  // berubah kalau ini diganti (lihat utils/formatters.ts).
  rental_day_mode: RentalDayMode;
  // Label lama sewa "2H1M" (migration 072) -- setting LIVE, owner-only,
  // cuma tampil kalau rental_day_mode='per_malam' (BusinessInfoSection.tsx).
  // Transaksi yang sudah dibuat punya snapshot sendiri di
  // bookings.duration_label_style.
  duration_label_style: Exclude<DurationLabelStyle, null>;
  // Paket minimal/maksimal hari sewa (migration 054) — setting LIVE,
  // nullable = tanpa batas. Transaksi yang sudah dibuat punya snapshot
  // sendiri di bookings.min_rental_days/max_rental_days.
  min_rental_days: number | null;
  max_rental_days: number | null;
  // "Ubah jadwal paling lambat H-N hari sebelum tanggal ambil" (Tahap 2,
  // migration 055) — nullable, null = kapan saja sebelum diambil. Cuma
  // PERINGATAN (RescheduleModal.tsx), tidak pernah menolak permintaan.
  reschedule_deadline_days: number | null;
  // Batas jam kembali tetap (migration 062) — setting LIVE, nullable =
  // ikuti jam ambil (default, perilaku sebelum fitur ini ada). Transaksi
  // yang sudah dibuat punya snapshot sendiri di bookings.return_deadline_time.
  return_deadline_time: string | null;
  return_deadline_next_day: boolean;
  // Cara hitung denda telat (migration 063) — setting LIVE, selalu ada
  // nilai (NOT NULL di DB, beda dari Batas jam kembali yang opsional).
  // Transaksi yang sudah dibuat punya snapshot sendiri di
  // bookings.late_fee_mode (null di sana = 'bertahap_12jam').
  late_fee_mode: 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';
  late_fee_per_hour: number | null;
  late_fee_per_hour_cap_enabled: boolean;
  // Mode "Atur sendiri" (migration 084) -- array 1-4 {after_hours,
  // percent}, null kalau mode ini belum pernah dipilih. Pola sama
  // late_fee_per_hour -- TIDAK dihapus saat owner pindah ke mode lain,
  // cuma dipakai kalau late_fee_mode==='custom_tiers'.
  late_fee_custom_tiers: { after_hours: number; percent: number }[] | null;
  // Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- setting
  // LIVE per rental, default voucher_enabled=false (rental lama tidak
  // berubah sama sekali). voucher_type/value/percent_cap SNAPSHOT ke
  // customer_vouchers saat terbit -- mengganti setting ini tidak pernah
  // mengubah voucher yang sudah ada.
  voucher_enabled: boolean;
  voucher_every_n_rentals: number | null;
  voucher_min_rental_value: number | null;
  voucher_type: 'nominal' | 'percent' | 'percent_capped' | null;
  voucher_value: number | null;
  voucher_percent_cap: number | null;
  voucher_combine_with_member_discount: boolean;
  // Ajak Rental Lain / referral (migration 074) — dibuat otomatis saat
  // business dibuat (trigger), tidak pernah null untuk business baru.
  referral_code: string;
  // Catatan di bawah struk (migration 104, D#23 -- peminta Varisha)
  // -- nullable, null/kosong = tidak tampil. Nilai TERKINI (bukan
  // snapshot per transaksi, pola sama public_pages.maps_url migration
  // 082) -- dibaca langsung dari sini saat struk WA/Nota A4/thermal/
  // Bagikan Nota dirender.
  receipt_footer_note: string | null;
  created_at: string;
};

export type BusinessUpdateInput = {
  name: string;
  owner_name: string | null;
  phone: string | null;
  address: string | null;
  regency_id: string | null;
  district_id: string | null; // kecamatan, opsional (migration 052)
  late_tolerance_hours: number;
  logo_url: string | null;
  rental_day_mode: RentalDayMode;
  duration_label_style: Exclude<DurationLabelStyle, null>;
  timezone: BusinessTimezone;
  min_rental_days: number | null;
  max_rental_days: number | null;
  reschedule_deadline_days: number | null;
  return_deadline_time: string | null;
  return_deadline_next_day: boolean;
  late_fee_mode: 'bertahap_12jam' | 'per_hari_24jam' | 'per_jam' | 'tanpa_denda' | 'custom_tiers';
  late_fee_per_hour: number | null;
  late_fee_per_hour_cap_enabled: boolean;
  late_fee_custom_tiers: { after_hours: number; percent: number }[] | null;
  voucher_enabled: boolean;
  voucher_every_n_rentals: number | null;
  voucher_min_rental_value: number | null;
  voucher_type: 'nominal' | 'percent' | 'percent_capped' | null;
  voucher_value: number | null;
  voucher_percent_cap: number | null;
  voucher_combine_with_member_discount: boolean;
  receipt_footer_note: string | null;
};

export type CustomLateFeeTierInput = { after_hours: number; percent: number };

export type MemberRole = 'owner' | 'karyawan';

export function useBusiness(session: Session | null, authLoading: boolean) {
  const [business, setBusiness] = useState<Business | null>(null);
  const [role, setRole] = useState<MemberRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<BusinessError | null>(null);
  // User id TERAKHIR yang hasil fetch-nya sudah tersimpan di business/role
  // di atas (null = belum pernah fetch sama sekali, atau fetch terakhir
  // untuk "tidak ada session"). Dipakai di bawah untuk mendeteksi momen
  // LOGIN SEGAR (layar login sudah terbuka, session berubah dari null ke
  // user baru) -- tanpa ini, render pertama setelah session berubah masih
  // membawa `loading=false`/`business=null` SISA dari sebelum login (gate
  // `!session` di refresh() lama), bikin OnboardingScreen kelihatan 1
  // frame sebelum effect di bawah sempat refresh ulang untuk user baru
  // ini. Beda kasus dari fix Tugas 1 (authLoading, race getSession()) --
  // ini soal transisi session null->ada SETELAH authLoading sudah settle.
  const [fetchedForUserId, setFetchedForUserId] = useState<string | null>(null);

  // Generasi invocation refresh() TERAKHIR -- useEffect di bawah memanggil
  // refresh() ulang tiap kali `session` berganti IDENTITAS objek (bukan
  // cuma user id-nya), dan ditemukan lewat Playwright (brief 28 Des 2026)
  // bahwa ini bisa terjadi BEBERAPA KALI dalam hitungan detik pada satu
  // reload halaman yang sama (supabase-js memancarkan event auth beberapa
  // kali berurutan) -- sebelum retry ditambahkan ini harmless (tiap
  // invocation instan, yang terakhir menang begitu saja), tapi SEKARANG
  // tiap invocation bisa menghabiskan waktu lama (retry+timeout), jadi
  // invocation LAMA yang baru selesai belakangan (lebih lambat dari yang
  // lebih baru) tidak boleh menimpa state dengan hasil basi. Dicek sebelum
  // tiap setState hasil fetch DAN diteruskan ke fetchWithRetry supaya
  // invocation basi berhenti retry secepatnya, bukan terus mencoba di
  // latar belakang sampai timeout/retry-nya sendiri habis.
  const refreshGenerationRef = useRef(0);

  const refresh = useCallback(async () => {
    const myGeneration = ++refreshGenerationRef.current;
    const isStale = () => refreshGenerationRef.current !== myGeneration;

    if (!supabase || !session) {
      if (isStale()) return;
      setBusiness(null);
      setRole(null);
      setError(null);
      setLoading(false);
      setFetchedForUserId(null);
      return;
    }

    setLoading(true);
    // RLS (members_select_own_business) sudah membatasi ke baris milik user ini.
    // Retry otomatis (brief 28 Des 2026) -- "Gagal Memuat Usaha" sering
    // muncul di HP vendor untuk gangguan SEMENTARA (jaringan putus sesaat,
    // 401/JWT expired tepat saat token sedang disegarkan -- dikonfirmasi
    // nyata lewat log Supabase 26 Des: refresh_token dan request ber-token-
    // lama terjadi di detik yang sama -- ATAU request yang menggantung
    // tanpa pernah sampai/balik dari server sama sekali, lihat log Supabase
    // 24 jam yang menunjukkan SEMUA request businesses berstatus 200,
    // konsisten dengan video vendor "layar abu-abu lama dulu" sebelum
    // error, makanya tiap percobaan dibatasi timeout lewat AbortController,
    // lihat DEFAULT_ATTEMPT_TIMEOUT_MS) yang sebenarnya bisa pulih sendiri
    // kalau dicoba ulang. `loading` TETAP true sepanjang retry (tidak
    // pernah flip ke error sampai retry benar-benar habis), lihat
    // fetchWithRetry (utils/retryableError.ts) untuk klasifikasi
    // retryable-vs-tidak (PGRST116 "multiple rows" TIDAK pernah diretry --
    // itu soal data, bukan gangguan sementara, lihat komentar di bawah).
    const client = supabase;
    // `.retry(false)`: postgrest-js (sejak 2.x versi terbaru) PUNYA retry
    // bawaan sendiri (3x, exponential 1s/2s/4s, aktif default) untuk error
    // jaringan mentah -- kalau TIDAK dimatikan, retry kita di bawah
    // (fetchWithRetry) jadi BERSARANG di atas retry bawaan itu (sampai 4×4
    // percobaan, ~35 detik sebelum benar-benar menyerah), ditemukan lewat
    // Playwright nyata (bukan dugaan) saat layar error tidak kunjung
    // muncul walau sudah ditunggu 20 detik. Retry bawaan itu juga TIDAK
    // tahu soal 401/PGRST301 (cuma network-error mentah + status
    // 520/503) jadi tidak menggantikan klasifikasi kita. Mematikannya di
    // sini membuat satu panggilan `run()` = SATU percobaan sungguhan,
    // selaras dengan hitungan percobaan/timeout di fetchWithRetry.
    const { data, error: queryError, cancelled } = await fetchWithRetry<Business>(
      async (signal) =>
        client
          .from('businesses')
          .select('id, name, owner_name, phone, address, regency_id, district_id, late_tolerance_hours, logo_url, rental_day_mode, duration_label_style, timezone, min_rental_days, max_rental_days, reschedule_deadline_days, return_deadline_time, return_deadline_next_day, late_fee_mode, late_fee_per_hour, late_fee_per_hour_cap_enabled, late_fee_custom_tiers, voucher_enabled, voucher_every_n_rentals, voucher_min_rental_value, voucher_type, voucher_value, voucher_percent_cap, voucher_combine_with_member_discount, referral_code, receipt_footer_note, created_at')
          .abortSignal(signal)
          .retry(false)
          .maybeSingle(),
      { isCancelled: isStale },
    );
    if (cancelled || isStale()) return;

    // PENTING: error di sini (mis. PGRST116 "multiple rows" kalau akun ini
    // somehow jadi anggota lebih dari satu business — lihat diskusi soal
    // redeem undangan ganda) dulu diam-diam dibuang, jadi business jatuh
    // ke null tanpa pesan apapun dan App.tsx mengira "user baru belum
    // punya business" lalu merender OnboardingScreen — padahal yang benar
    // terjadi adalah ERROR, bukan "belum ada data". Sekarang errornya
    // disimpan dan ditampilkan (lihat App.tsx), bukan ditimpa jadi
    // OnboardingScreen yang bisa bikin user tanpa sadar membuat business
    // baru lagi. Ini BUKAN fitur pindah-bisnis/multi-bisnis — cuma
    // berhenti menyembunyikan errornya. PGRST116 jenis ini TIDAK diretry
    // (lihat isRetryableError) karena mengulang query tidak mengubah
    // jumlah baris di database -- hasilnya akan selalu sama.
    if (queryError) {
      setBusiness(null);
      setRole(null);
      setError({ message: queryError.message ?? '', code: queryError.code });
      setLoading(false);
      setFetchedForUserId(session.user.id);
      return;
    }

    setError(null);
    setBusiness(data);

    if (data) {
      // Dipakai buat menyembunyikan menu Kelola Karyawan dari karyawan
      // (lihat migration 014 — pengecualian pertama dari prinsip "karyawan
      // akses penuh", khusus manajemen tim). Query ringan (satu baris by
      // PK+unique), tapi tetap lewat retry yang sama supaya gangguan
      // sementara yang sama (401/jaringan) tidak membuat role "hilang"
      // (null) padahal business-nya sendiri berhasil dimuat.
      const { data: memberRow, cancelled: roleCancelled } = await fetchWithRetry<{ role: string }>(
        async (signal) =>
          client
            .from('business_members')
            .select('role')
            .eq('business_id', data.id)
            .eq('user_id', session.user.id)
            .abortSignal(signal)
            .retry(false)
            .maybeSingle(),
        { isCancelled: isStale },
      );
      if (roleCancelled || isStale()) return;
      setRole((memberRow?.role as MemberRole) ?? null);
    } else {
      setRole(null);
    }

    if (isStale()) return;
    setLoading(false);
    setFetchedForUserId(session.user.id);
    // Sengaja memoize di user id, BUKAN identitas objek `session` --
    // ditemukan lewat Playwright (brief 28 Des 2026) bahwa supabase-js
    // memancarkan `onAuthStateChange` dengan objek `session` BARU
    // beberapa kali berturut-turut untuk USER YANG SAMA (mis. token
    // internal disegarkan tanpa user berganti), dan effect di bawah yang
    // bergantung ke identitas `refresh` ini akan memulai ULANG seluruh
    // siklus retry dari nol tiap kali itu terjadi -- membuat error
    // sementara yang gagal terus-menerus TIDAK PERNAH sempat tersurfacing
    // (selalu "diselamatkan" oleh invocation baru sebelum retry lama
    // habis). Query di dalam closure ini cuma membaca `session.user.id`
    // (tidak pernah membaca token mentahnya) -- Supabase client sendiri
    // yang mengurus token aktif secara internal -- jadi closure yang
    // "basi" terhadap objek `session` lama aman dipakai selama user id-
    // nya sama persis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  // Belum settled untuk session SAAT INI selama user id-nya belum cocok
  // dengan fetch terakhir yang tersimpan -- lihat komentar fetchedForUserId
  // di atas. `loading` mentah dari refresh() TIDAK diubah sama sekali
  // (dibaca di tempat lain lewat businessLoading seperti biasa); ini
  // cuma gate TAMBAHAN yang dipakai App.tsx bareng businessLoading.
  const settledForSession = session === null
    ? fetchedForUserId === null
    : fetchedForUserId === session.user.id;

  useEffect(() => {
    // Tunggu useAuth() selesai resolve sesi dulu (getSession() async) --
    // kalau refresh() dipanggil selagi authLoading masih true, session
    // masih null SEMENTARA (bukan "memang belum login"), dan cabang
    // `!session` di atas langsung men-set loading=false dengan
    // business=null. Itu membuat gate `!business` di App.tsx sempat
    // lolos SEBELUM authLoading berubah+session asli terpasang di render
    // yang sama, menampilkan OnboardingScreen sekejap (~1 frame) pada
    // akun yang SUDAH login -- ditemukan dari kedipan di video demo.
    // Menunda effect ini sampai authLoading selesai membuat `loading`
    // tetap di nilai awal true (bukan false-lalu-true lagi) di seluruh
    // jendela itu, jadi gate `businessLoading && !business` tetap blank.
    if (authLoading) return;
    refresh();
  }, [refresh, authLoading]);

  // RLS (owner_update_own_business, migration 018) menolak update kalau
  // pemanggil bukan owner — pesan error dari Supabase yang muncul di UI
  // kalau karyawan somehow memanggil ini (seharusnya tidak bisa, tombolnya
  // sudah disembunyikan dari UI untuk karyawan).
  async function updateBusiness(input: BusinessUpdateInput) {
    if (!supabase || !business) return { error: 'Belum login' };
    const { error } = await supabase
      .from('businesses')
      .update({
        name: input.name,
        owner_name: input.owner_name,
        phone: input.phone,
        address: input.address,
        regency_id: input.regency_id,
        district_id: input.district_id,
        late_tolerance_hours: input.late_tolerance_hours,
        logo_url: input.logo_url,
        rental_day_mode: input.rental_day_mode,
        duration_label_style: input.duration_label_style,
        timezone: input.timezone,
        min_rental_days: input.min_rental_days,
        max_rental_days: input.max_rental_days,
        reschedule_deadline_days: input.reschedule_deadline_days,
        return_deadline_time: input.return_deadline_time,
        return_deadline_next_day: input.return_deadline_next_day,
        late_fee_mode: input.late_fee_mode,
        late_fee_per_hour: input.late_fee_per_hour,
        late_fee_per_hour_cap_enabled: input.late_fee_per_hour_cap_enabled,
        late_fee_custom_tiers: input.late_fee_custom_tiers,
        voucher_enabled: input.voucher_enabled,
        voucher_every_n_rentals: input.voucher_every_n_rentals,
        voucher_min_rental_value: input.voucher_min_rental_value,
        voucher_type: input.voucher_type,
        voucher_value: input.voucher_value,
        voucher_percent_cap: input.voucher_percent_cap,
        voucher_combine_with_member_discount: input.voucher_combine_with_member_discount,
        receipt_footer_note: input.receipt_footer_note,
      })
      .eq('id', business.id);

    // 23514 = check_violation -- jaring pengaman form (validateIntegerSetting/
    // validateCustomLateFeeTiers) SEHARUSNYA sudah menolak nilai tidak valid
    // sebelum sampai sini, tapi kalau somehow lolos (mis. frontend lama
    // yang belum tahu constraint baru), tampilkan pesan jelas -- bukan
    // teks Postgres mentah (pola sama usePublicPage.ts/migration 082).
    if (error && error.code === '23514') {
      return { error: mapBusinessCheckViolation(error.message) };
    }
    if (error) {
      console.error('useBusiness updateBusiness', error);
      return { error: toFriendlyErrorMessage(error, 'save') };
    }
    await refresh();
    return { error: null };
  }

  return { business, role, loading: loading || !settledForSession, error, refresh, updateBusiness };
}
