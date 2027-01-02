import { useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Search, ShieldCheck, Wallet, Star, Download, ChevronLeft, ChevronRight, Gift } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { useAdminBusinesses } from '../hooks/useAdminBusinesses';
import type { AdminBusinessRow } from '../hooks/useAdminBusinesses';
import { useAdminConfig } from '../hooks/useAdminConfig';
import { AdminPaymentModal } from './AdminPaymentModal';
import { AdminGiftModal } from './AdminGiftModal';
import { formatDateIndo, formatIDR, toDateStrInTz } from '../utils/formatters';
import { FOUNDER_CUTOFF_ISO, isFounderEligible } from '../lib/subscriptionConfig';
import { buildAdminBusinessesCsv, downloadCsv } from '../utils/adminCsv';

function currentMonthValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

// Paket final (keputusan Andi 3 Nov 2026) — ganti nama lama "Trial"/
// "Dasar" yang tidak pernah jadi harga sungguhan (lihat subscriptionConfig.ts:
// PRICING). "Pro" (rencana multi-cabang, CLAUDE.md bagian 8 non-goal)
// BELUM ada tier-nya — SENGAJA tidak di-list di bawah ini supaya tidak
// bisa dipilih sebelum fiturnya sungguhan siap; tambah satu baris di
// sini kapan pun sudah siap, select di bawah otomatis ikut tanpa
// perubahan lain.
const PLAN_OPTIONS: { value: string; label: string }[] = [
  { value: 'pendiri', label: 'Pendiri' },
  { value: 'standar', label: 'Standar' },
];

// PENTING — ini CUMA label tampilan dropdown admin, BUKAN sumber harga.
// Harga yang sungguhan ditampilkan ke vendor (halaman Langganan) dan
// disarankan Admin Tools tetap dihitung dari businesses.created_at +
// logika mulai-periode (lihat subscriptionConfig.ts: isFounderPricing(),
// pricingAnnounced()) — TIDAK PERNAH dari kolom subscriptions.plan ini.
// Kolom plan murni label administratif (riwayat/pelaporan), jangan
// bingung keduanya kalau nanti ada perbedaan.
function defaultPlanFor(createdAt: string): 'pendiri' | 'standar' {
  return new Date(createdAt).getTime() < new Date(FOUNDER_CUTOFF_ISO).getTime() ? 'pendiri' : 'standar';
}

// Baris lama (plan null, atau nilai lama 'trial'/'dasar' dari sebelum
// paket final diputuskan) belum pernah di-backfill di DB — tampilkan
// default yang masuk akal di SINI (klien) berdasarkan created_at,
// TANPA menulis apa pun ke DB diam-diam. Andi punya skrip SQL
// normalisasi satu-kali terpisah buat backfill sungguhan kalau mau.
function displayPlan(row: AdminBusinessRow): string {
  if (row.plan === 'pendiri' || row.plan === 'standar') return row.plan;
  return defaultPlanFor(row.signed_up_at);
}

const STATUS_LABEL: Record<AdminBusinessRow['status'], string> = {
  aktif: 'Aktif',
  tenggang: 'Tenggang',
  'hanya-baca': 'Hanya-baca',
};

const STATUS_CLASS: Record<AdminBusinessRow['status'], string> = {
  aktif: 'bg-[#2B4739]/10 text-[#2B4739] border-[#2B4739]/30',
  tenggang: 'bg-[#A65C2A]/10 text-[#A65C2A] border-[#A65C2A]/30',
  'hanya-baca': 'bg-[#A8412E]/10 text-[#A8412E] border-[#A8412E]/30',
};

// Kontrol "Berlaku s/d" harga Pendiri (brief 26 Des 2026, perbaikan bug
// produksi) -- SEBELUMNYA input tanggal polos dengan onBlur autosave ke
// RPC set_founder_price_until TANPA tombol/konfirmasi apa pun. Insiden
// nyata: satu rental yang BELUM PERNAH BAYAR kebetulan ter-set
// founder_price_until = 2026-11-13 (kemungkinan klik-tidak-sengaja/fokus-
// lalu-blur tanpa niat ubah), yang membuat tab Langganan vendor itu
// menampilkan harga Normal 69rb alih-alih Pendiri 39rb -- sudah dikoreksi
// manual oleh Andi sebelum perbaikan ini dibuat.
//
// SEKARANG: state lokal (tidak langsung menulis ke DB), tombol "Simpan"
// HANYA muncul kalau nilainya benar-benar berubah dari semula (dirty),
// dan window.confirm() wajib menampilkan nama rental + tanggal lama ->
// baru + kalimat dampak sebelum RPC dipanggil. Batal (Cancel pada
// confirm) mengembalikan ke nilai semula, TIDAK menulis apa pun.
// Komponen ini sengaja di-key ulang oleh pemanggil (lihat `key=` di
// pemanggilan di bawah) pakai founder_price_until TERKINI -- supaya
// setelah Simpan sukses (parent refetch lewat search()), state lokalnya
// otomatis mengikuti nilai baru dari server (remount), bukan nyangkut ke
// draf lama.
//
// Revisi koordinator 26 Des 2026: draf pertama memakai `active_until ===
// null` sebagai proxy "belum pernah bayar" -- TERNYATA TIDAK COCOK,
// rental di insiden justru punya active_until terisi (masa trial) dengan
// 0 pembayaran sungguhan. admin_list_businesses tidak punya sinyal pasti
// jumlah pembayaran, jadi peringatan diganti jadi UMUM: tampil setiap
// kali tanggal diisi/diubah jadi nilai TIDAK KOSONG (bukan cuma saat
// mengosongkan balik ke otomatis, yang bukan tindakan berisiko), plus
// peringatan terpisah kalau tanggalnya sudah lewat hari ini.
function FounderPriceUntilControl({
  row,
  saving,
  onSave,
}: {
  row: AdminBusinessRow;
  saving: boolean;
  onSave: (businessId: string, until: string) => Promise<void>;
}) {
  const initial = row.founder_price_until ?? '';
  const [value, setValue] = useState(initial);
  const dirty = value !== initial;

  function handleSimpanClick() {
    const oldLabel = initial ? formatDateIndo(initial) : '(kosong)';
    const newLabel = value ? formatDateIndo(value) : '(kosong)';
    const warnings: string[] = [];
    // Peringatan UMUM setiap kali tanggal diisi/diubah jadi nilai tidak
    // kosong -- tidak ada sinyal pasti "sudah/belum pernah bayar" di
    // admin_list_businesses yang bisa dipakai andal (lihat revisi
    // koordinator di atas), jadi admin selalu diingatkan isian manual ini
    // normalnya otomatis. Mengosongkan balik ke otomatis TIDAK memicu ini.
    if (value) {
      warnings.push('Biasanya kolom ini terisi otomatis saat pembayaran pertama. Isi manual hanya untuk koreksi.');
    }
    if (value && new Date(`${value}T00:00:00`).getTime() < Date.now()) {
      warnings.push('Tanggal yang dipilih sudah lewat (masa lalu).');
    }
    const warningText = warnings.length > 0 ? `\n\n⚠ ${warnings.join(' ')}` : '';
    const confirmed = window.confirm(
      `${row.name}\n\nUbah "Berlaku s/d" harga Pendiri dari ${oldLabel} menjadi ${newLabel}?\n\n` +
        'Tanggal ini menentukan sampai kapan harga Pendiri (39rb) berlaku untuk rental ini -- ' +
        'kosong berarti diisi otomatis saat pembayaran pertama.' +
        warningText,
    );
    if (!confirmed) {
      setValue(initial);
      return;
    }
    void onSave(row.business_id, value);
  }

  return (
    <label className="text-[10px] text-[#6E6853] flex items-center gap-1">
      Berlaku s/d
      <input
        type="date"
        value={value}
        disabled={saving}
        onChange={(e) => setValue(e.target.value)}
        className="px-1.5 py-0.5 rounded border border-[#DBD5C1] text-[10px]"
      />
      {value && <span className="text-[10px] text-[#6E6853]">{formatDateIndo(value, true)}</span>}
      {dirty && (
        <button
          type="button"
          disabled={saving}
          onClick={handleSimpanClick}
          className="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[#2B4739] text-[#2B4739] hover:bg-[#2B4739]/10 transition disabled:opacity-50"
        >
          Simpan
        </button>
      )}
    </label>
  );
}

// Dropdown pilih Paket (brief 26 Des 2026 poin 3) -- SEBELUMNYA onChange
// langsung memanggil RPC tanpa konfirmasi. confirm() dipasang langsung di
// onChange (bukan state+tombol Simpan terpisah, pola sama tiga tombol di
// atas), TAPI select ini beda dari tombol biasa: browser SUDAH mengubah
// DOM-nya ke pilihan baru begitu onChange fire, SEBELUM confirm() bahkan
// muncul. Kalau admin menekan Batal, `value` prop (dari displayPlan(row),
// belum berubah karena RPC belum dipanggil) tetap sama seperti semula,
// tapi React TIDAK otomatis menulis ulang DOM select kalau tidak ada
// render baru dipicu -- select akan tampak "nyangkut" di pilihan baru
// padahal sebenarnya belum tersimpan. `resetNonce` di sini MURNI buat
// memaksa re-render (bukan dipakai sebagai key/dibaca di tempat lain)
// supaya React menyinkronkan ulang DOM ke `value` terkini begitu dibatalkan.
function PlanSelectControl({
  row,
  saving,
  onChange,
}: {
  row: AdminBusinessRow;
  saving: boolean;
  onChange: (businessId: string, plan: string) => Promise<void>;
}) {
  const [, setResetNonce] = useState(0);

  function handleSelectChange(e: ChangeEvent<HTMLSelectElement>) {
    const newPlan = e.target.value;
    const oldPlan = displayPlan(row);
    if (newPlan === oldPlan) return;
    const oldLabel = PLAN_OPTIONS.find((opt) => opt.value === oldPlan)?.label ?? oldPlan;
    const newLabel = PLAN_OPTIONS.find((opt) => opt.value === newPlan)?.label ?? newPlan;
    const confirmed = window.confirm(
      `${row.name}\n\nUbah label Paket dari ${oldLabel} menjadi ${newLabel}?\n\n` +
        'Catatan: field ini MURNI label administratif/pelaporan -- harga sungguhan yang ditampilkan ke vendor tetap dihitung dari tanggal daftar + aturan harga otomatis, bukan dari paket ini.',
    );
    if (!confirmed) {
      setResetNonce((n) => n + 1); // paksa re-render supaya DOM select disinkronkan ulang ke value lama
      return;
    }
    void onChange(row.business_id, newPlan);
  }

  return (
    <select
      value={displayPlan(row)}
      disabled={saving}
      onChange={handleSelectChange}
      className="px-2.5 py-2 rounded-lg bg-white border border-[#DBD5C1] text-xs"
    >
      {PLAN_OPTIONS.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

// Alat admin internal — HANYA untuk akun di app_admins (migration 044),
// dicek Navbar via is_app_admin() SEBELUM tab ini bahkan dirender (lihat
// App.tsx), RLS lintas-business sendiri ditegakkan di RPC
// admin_list_businesses (migration 045), bukan di sini.
export function AdminScreen({ session }: { session: Session }) {
  const { rows, loading, error, search, totalCount, page, pageSize, goToPage } = useAdminBusinesses();
  const { showTxnValue } = useAdminConfig(session);
  const [query, setQuery] = useState('');
  // Bulan DAFTAR (filter businesses.created_at) dan bulan TRANSAKSI
  // (kolom Transaksi/Nilai transaksi) SENGAJA terpisah (brief) -- bulan
  // transaksi default bulan berjalan, bulan daftar default kosong
  // (tanpa filter, tampilkan semua).
  const [signupMonth, setSignupMonth] = useState('');
  const [metricsMonth, setMetricsMonth] = useState(currentMonthValue());
  const [paymentTarget, setPaymentTarget] = useState<AdminBusinessRow | null>(null);
  const [giftTarget, setGiftTarget] = useState<AdminBusinessRow | null>(null);
  const [planSavingId, setPlanSavingId] = useState<string | null>(null);
  const [founderSavingId, setFounderSavingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function applyFilters() {
    search(query, { signupMonth: signupMonth || null, metricsMonth: metricsMonth || null, page: 0 });
  }

  async function handlePlanChange(businessId: string, plan: string) {
    if (!supabase) return;
    setPlanSavingId(businessId);
    setActionError(null);
    const { error: err } = await supabase.rpc('set_subscription_plan', { p_business_id: businessId, p_plan: plan });
    setPlanSavingId(null);
    if (err) {
      setActionError(err.message);
      return;
    }
    search(query);
  }

  // Tandai/batalkan status Pendiri manual (migration 060) — untuk
  // peserta wawancara yang baru daftar di bulan Januari (tidak lolos
  // aturan otomatis created_at < FOUNDER_CUTOFF_ISO). p_clear mengembalikan
  // ke otomatis; menandai BARU (p_override=true, p_clear=false) ditolak
  // server-side kalau sudah lewat 31 Jan 2027.
  async function handleFounderOverride(businessId: string, override: boolean, clear: boolean) {
    if (!supabase) return;
    setFounderSavingId(businessId);
    setActionError(null);
    const { error: err } = await supabase.rpc('set_founder_override', {
      p_business_id: businessId,
      p_override: override,
      p_clear: clear,
    });
    setFounderSavingId(null);
    if (err) {
      setActionError(err.message);
      return;
    }
    search(query);
  }

  // Override manual founder_price_until — kasus khusus (mis. koreksi
  // tanggal), admin isi langsung tanggalnya.
  async function handleFounderPriceUntilChange(businessId: string, until: string) {
    if (!supabase) return;
    setFounderSavingId(businessId);
    setActionError(null);
    const { error: err } = await supabase.rpc('set_founder_price_until', {
      p_business_id: businessId,
      p_until: until || null,
    });
    setFounderSavingId(null);
    if (err) {
      setActionError(err.message);
      return;
    }
    search(query);
  }

  // Koreksi manual kunci "Perkenalan 49rb selamanya" (migration 074 Opsi
  // B untuk non-Pendiri; migration 094 untuk Pendiri -- kunci Pendiri
  // TIDAK PERNAH dicabut otomatis walau putus, lihat catatan di bagian
  // "Kunci 49rb Pendiri" di bawah) — data tersimpan, bukan dihitung ulang
  // dari tanggal, jadi butuh jalur koreksi admin kalau ada kesalahan.
  async function handlePerkenalanLockedForeverToggle(businessId: string, locked: boolean) {
    if (!supabase) return;
    setFounderSavingId(businessId);
    setActionError(null);
    const { error: err } = await supabase.rpc('set_perkenalan_locked_forever', {
      p_business_id: businessId,
      p_locked: locked,
    });
    setFounderSavingId(null);
    if (err) {
      setActionError(err.message);
      return;
    }
    search(query);
  }

  return (
    <div className="space-y-4">
      <div className="bg-[#FBFAF4] p-4 sm:p-5 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#2B4739]" />
          <span>Alat Admin — Langganan</span>
        </h2>
        <p className="text-xs text-[#6E6853]">
          Cari business lintas-vendor, catat pembayaran langganan, dan ubah paket. Alat ini cuma kelihatan untuk akun admin.
          Akun demo tidak ditampilkan.
        </p>

        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6E6853] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
              placeholder="Cari nama usaha atau email pemilik..."
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white border border-[#DBD5C1] text-sm"
            />
          </div>
          <button
            onClick={applyFilters}
            className="px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-sm shadow-sm transition"
          >
            Cari
          </button>
        </div>

        {/* Dua filter bulan TERPISAH (brief): bulan DAFTAR (businesses.
            created_at) vs bulan TRANSAKSI (kolom Transaksi/Nilai
            transaksi) -- tidak saling memengaruhi. */}
        <div className="flex gap-2 flex-wrap items-end">
          <label className="flex flex-col gap-1 text-[11px] text-[#6E6853]">
            Bulan daftar
            <input
              type="month"
              value={signupMonth}
              onChange={(e) => setSignupMonth(e.target.value)}
              onBlur={applyFilters}
              className="px-2.5 py-2 rounded-lg bg-white border border-[#DBD5C1] text-xs"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[#6E6853]">
            Bulan transaksi
            <input
              type="month"
              value={metricsMonth}
              onChange={(e) => setMetricsMonth(e.target.value)}
              onBlur={applyFilters}
              className="px-2.5 py-2 rounded-lg bg-white border border-[#DBD5C1] text-xs"
            />
          </label>
          {signupMonth && (
            <button
              onClick={() => {
                setSignupMonth('');
                search(query, { signupMonth: null, metricsMonth: metricsMonth || null, page: 0 });
              }}
              className="text-[11px] font-semibold text-[#6E6853] underline underline-offset-2"
            >
              Hapus filter bulan daftar
            </button>
          )}
          <button
            onClick={() => downloadCsv(buildAdminBusinessesCsv(rows, showTxnValue), `rental-admin-${metricsMonth || 'semua'}.csv`)}
            disabled={rows.length === 0}
            className="ml-auto flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-semibold text-xs hover:bg-[#F1EEE2] transition disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh CSV
          </button>
        </div>

        {error && <p className="text-xs text-[#A8412E]">Gagal memuat: {error}</p>}
        {actionError && <p className="text-xs text-[#A8412E]">{actionError}</p>}
      </div>

      <div className="space-y-2">
        {loading && <p className="text-sm text-[#6E6853]">Memuat...</p>}
        {!loading && rows.length === 0 && (
          <p className="text-sm text-[#6E6853]">Tidak ada business yang cocok.</p>
        )}
        {rows.map((row) => (
          <div
            key={row.business_id}
            className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs flex flex-col sm:flex-row sm:items-center gap-3"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                {/* Review -c1 3 Nov 2026: owner_email (dan nama usaha)
                    bisa jadi satu token panjang tanpa spasi (mis. alamat
                    Gmail "+tag") — `truncate` (white-space:nowrap)
                    sendirian butuh min-width:0 EKSPLISIT di elemen flex
                    ITU SENDIRI untuk benar-benar terpotong, bukan cuma
                    di parent-nya (min-width default flex item adalah
                    content-based, bukan 0). Di Safari/WebKit lama ini
                    pernah tidak konsisten, jadi dipakai `break-all`
                    (ganti ke baris baru per-karakter kalau perlu) +
                    `min-w-0` di elemen teksnya sendiri sebagai jalan
                    paling pasti lintas-browser, bukan cuma andalan
                    truncate+ellipsis satu baris. */}
                <p className="font-bold text-[#26302B] break-all min-w-0">{row.name}</p>
                <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${STATUS_CLASS[row.status]}`}>
                  {STATUS_LABEL[row.status]}
                </span>
              </div>
              <p className="text-xs text-[#6E6853] break-all min-w-0">{row.owner_email}</p>
              <p className="text-xs text-[#6E6853]">
                Aktif sampai {row.active_until ? formatDateIndo(row.active_until) : '-'} · sejak {formatDateIndo(toDateStrInTz(row.signed_up_at, 'Asia/Jakarta'))}
              </p>
              {/* Metrik per rental (migration 076, brief admin-metrik-rental) --
                  "Nilai transaksi" ikut gerbang showTxnValue, konsisten CSV. */}
              <p className="text-xs text-[#6E6853]">
                {row.active_items_count} alat aktif · {row.txn_count_month} transaksi bulan ini
                {showTxnValue && ` (${formatIDR(row.txn_value_month)})`}
                {row.last_active_date && ` · terakhir aktif ${formatDateIndo(row.last_active_date)}`}
              </p>
              {row.referred_by_name && (
                <p className="text-[11px] text-[#6E6853]">Diajak oleh: {row.referred_by_name}</p>
              )}
              {/* Barang Jual aktif / Jasa aktif / Pesanan Online (migration 100) --
                  tanpa angka Rupiah sama sekali, konsisten dengan non-goal
                  kolom ini. ordering_enabled null = belum pernah punya
                  public_pages (Etalase belum disentuh), beda dari false. */}
              <p className="text-xs text-[#6E6853]">
                {row.sale_items_active_count} barang jual aktif · {row.service_items_active_count} jasa aktif
              </p>
              <p className="text-xs text-[#6E6853]">
                Pesanan Online: {row.ordering_enabled === true ? 'Aktif' : row.ordering_enabled === false ? 'Tidak aktif' : 'Belum diatur'}
                {' · '}
                {row.booking_requests_count_month} masuk ({row.booking_requests_confirmed_month} dikonfirmasi) bulan ini
              </p>
              {/* Harga Pendiri (migration 060) — badge eligibility + kontrol
                  override manual admin, dan tanggal masa berlaku kalau sudah
                  pernah bayar (null = belum, masih saran pembayaran pertama). */}
              <div className="flex items-center gap-2 flex-wrap mt-1">
                {isFounderEligible(row.signed_up_at, row.founder_override) && (
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border bg-[#2B4739]/10 text-[#2B4739] border-[#2B4739]/30 flex items-center gap-1">
                    <Star className="w-3 h-3" />
                    Pendiri{row.founder_override === true && ' (manual)'}
                  </span>
                )}
                <button
                  disabled={founderSavingId === row.business_id}
                  onClick={() => {
                    const willBeFounder = !isFounderEligible(row.signed_up_at, row.founder_override);
                    // Brief 26 Des 2026 poin 3 (lanjutan perbaikan "Berlaku
                    // s/d") -- tombol ini SEBELUMNYA autosave langsung tanpa
                    // konfirmasi apa pun, pola yang sama dengan insiden
                    // founder_price_until. window.confirm() di sini, BUKAN
                    // state lokal + tombol Simpan terpisah (beda dari
                    // founder_price_until) -- tombol ini murni toggle,
                    // tidak ada nilai menengah untuk didraf.
                    const confirmed = window.confirm(
                      `${row.name}\n\n${willBeFounder ? 'Tandai' : 'Batalkan'} status Pendiri (override manual) untuk rental ini?\n\n` +
                        `Dampak: harga yang ditampilkan ke vendor ${willBeFounder ? 'langsung jadi Pendiri (39rb)' : 'kembali mengikuti aturan otomatis berdasarkan tanggal daftar (bisa Pendiri/Perkenalan/Normal)'}.`,
                    );
                    if (!confirmed) return;
                    void handleFounderOverride(row.business_id, willBeFounder, false);
                  }}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[#DBD5C1] text-[#6E6853] hover:bg-[#F1EEE2] transition disabled:opacity-50"
                >
                  {isFounderEligible(row.signed_up_at, row.founder_override) ? 'Batalkan Pendiri' : 'Tandai Pendiri'}
                </button>
                {row.founder_override !== null && (
                  <button
                    disabled={founderSavingId === row.business_id}
                    onClick={() => {
                      const confirmed = window.confirm(
                        `${row.name}\n\nKembalikan status Pendiri ke aturan OTOMATIS (hapus override manual: ${row.founder_override ? 'Pendiri' : 'Bukan Pendiri'})?\n\n` +
                          'Dampak: status Pendiri rental ini akan mengikuti aturan tanggal daftar lagi, bukan override manual yang sedang aktif sekarang.',
                      );
                      if (!confirmed) return;
                      void handleFounderOverride(row.business_id, false, true);
                    }}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[#DBD5C1] text-[#6E6853] hover:bg-[#F1EEE2] transition disabled:opacity-50"
                  >
                    Kembalikan ke otomatis
                  </button>
                )}
                <FounderPriceUntilControl
                  key={`founder-until-${row.business_id}-${row.founder_price_until ?? 'none'}`}
                  row={row}
                  saving={founderSavingId === row.business_id}
                  onSave={handleFounderPriceUntilChange}
                />
              </div>
              {/* 3 tingkat harga — kunci "Perkenalan 49rb selamanya" adalah
                  data tersimpan, bisa dikoreksi manual di sini kalau perlu
                  audit. Sejak migration 094 (keputusan Andi 11 Des 2026),
                  aturan soal "putus langganan" beda untuk dua kelompok:
                  non-Pendiri (founder_price_until kosong) masih pakai
                  aturan lama, kuncinya tercabut otomatis kalau
                  langganannya putus lebih dari masa tenggang. Pendiri
                  (founder_price_until terisi) kuncinya tidak pernah
                  tercabut otomatis lagi, bahkan kalau putus — badge
                  "Pendiri selamanya" di bawah menandai kasus ini supaya
                  admin tidak keliru menyamakan perilakunya dengan
                  non-Pendiri. */}
              <div className="flex items-center gap-2 flex-wrap mt-1">
                {row.perkenalan_locked_forever && row.founder_price_until && (
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border bg-[#2B4739]/10 text-[#2B4739] border-[#2B4739]/30">
                    Pendiri selamanya (tidak tercabut walau putus)
                  </span>
                )}
                {row.perkenalan_locked_forever && !row.founder_price_until && (
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border bg-[#A65C2A]/10 text-[#A65C2A] border-[#A65C2A]/30">
                    Perkenalan selamanya
                  </span>
                )}
                {row.perkenalan_price_until && !row.perkenalan_locked_forever && (
                  <span className="text-[10px] text-[#6E6853]">Perkenalan s/d {formatDateIndo(row.perkenalan_price_until)}</span>
                )}
                <button
                  disabled={founderSavingId === row.business_id}
                  onClick={() => {
                    const willBeLocked = !row.perkenalan_locked_forever;
                    const confirmed = window.confirm(
                      `${row.name}\n\n${willBeLocked ? 'Kunci' : 'Cabut kunci'} status "harga 49rb selamanya" untuk rental ini?\n\n` +
                        (willBeLocked
                          ? 'Dampak: rental ini tidak akan kembali ke harga Normal (69rb) lagi, walau langganannya putus.'
                          : 'Dampak: rental ini kembali mengikuti aturan harga normal (bisa naik ke Normal/69rb kalau langganannya putus, tergantung status Pendiri).'),
                    );
                    if (!confirmed) return;
                    void handlePerkenalanLockedForeverToggle(row.business_id, willBeLocked);
                  }}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[#DBD5C1] text-[#6E6853] hover:bg-[#F1EEE2] transition disabled:opacity-50"
                >
                  {row.perkenalan_locked_forever ? 'Cabut kunci 49 selamanya' : 'Kunci 49 selamanya'}
                </button>
              </div>
            </div>

            {/* shrink-0 lama diganti flex-wrap — select+tombol dulu
                dipaksa satu baris (shrink-0 mencegah dua-duanya
                menyusut), yang di layar sempit bisa ikut mendorong
                lebar kartu melebihi viewport kalau ruang kiri sudah
                habis dipakai nama/email panjang. flex-wrap membiarkan
                tombol turun ke baris sendiri kalau memang tidak muat. */}
            <div className="flex items-center gap-2 flex-wrap">
              <PlanSelectControl
                row={row}
                saving={planSavingId === row.business_id}
                onChange={handlePlanChange}
              />
              <button
                onClick={() => setPaymentTarget(row)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#A65C2A] hover:bg-[#9E5524] text-white font-semibold text-xs shadow-sm transition"
              >
                <Wallet className="w-3.5 h-3.5" />
                Catat Pembayaran
              </button>
              <button
                onClick={() => setGiftTarget(row)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs shadow-sm transition"
              >
                <Gift className="w-3.5 h-3.5" />
                Beri Hadiah
              </button>
            </div>
          </div>
        ))}
      </div>

      {totalCount > pageSize && (
        <div className="flex items-center justify-center gap-3 text-xs text-[#6E6853]">
          <button
            disabled={page === 0 || loading}
            onClick={() => goToPage(page - 1)}
            className="p-2 rounded-lg border border-[#DBD5C1] disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span>
            Halaman {page + 1} dari {Math.ceil(totalCount / pageSize)} ({totalCount} business)
          </span>
          <button
            disabled={(page + 1) * pageSize >= totalCount || loading}
            onClick={() => goToPage(page + 1)}
            className="p-2 rounded-lg border border-[#DBD5C1] disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {paymentTarget && (
        <AdminPaymentModal
          session={session}
          business={paymentTarget}
          onClose={() => setPaymentTarget(null)}
          onSaved={() => {
            setPaymentTarget(null);
            search(query);
          }}
        />
      )}

      {giftTarget && (
        <AdminGiftModal
          business={giftTarget}
          onClose={() => setGiftTarget(null)}
          onSaved={() => search(query)}
        />
      )}
    </div>
  );
}
