import { useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import {
  Calendar,
  CalendarX,
  FileWarning,
  Plus,
  ShieldAlert,
  AlertOctagon,
  Search,
  Package,
  PlayCircle,
  ExternalLink,
  Layers,
  Timer,
  ListChecks,
  Hourglass,
  ShoppingBag,
  Wallet,
  SlidersHorizontal,
  Bell,
  Users,
  Globe,
  Camera,
} from 'lucide-react';
import { waLink, WHATSAPP_DISPLAY } from './lib/whatsapp';

const MSG_UMUM = 'Halo, saya pemilik rental alat kamping. Mau tanya-tanya soal Sewalog.';
const MSG_MULAI = 'Halo, saya mau coba Sewalog untuk usaha rental saya.';

// Teks di bawah ini HARUS sama persis dengan FAQPage schema di index.html
// (di dalam <head>). Kalau ubah jawaban di sini, update yang di sana juga.
const FAQ_ITEMS: { question: string; answer: string; steps?: string[]; stepsFooter?: string }[] = [
  {
    question: 'Apa itu Sewalog?',
    answer:
      'Sewalog adalah aplikasi pencatatan untuk usaha rental alat kamping dan outdoor. Sewalog membantu pemilik usaha kelola stok alat, catat transaksi sewa, dan pantau jaminan & denda — semua dari HP, tanpa aplikasi terpisah atau catatan manual.',
  },
  {
    question: 'Siapa yang cocok pakai Sewalog?',
    answer:
      'Sewalog cocok untuk pemilik atau staf usaha rental alat kamping dan outdoor di seluruh Indonesia. Sewalog dirancang untuk dipakai sambil melayani pelanggan langsung di depan rak alat, bukan buat kerjaan kantor di depan laptop.',
  },
  {
    question: 'Apakah Sewalog berbayar?',
    answer:
      'Rental baru bisa coba Sewalog gratis 14 hari sejak daftar, tanpa kartu kredit. Setelah itu mulai berlangganan dapat Rp49.000/bulan selama 12 bulan pertama, lalu Rp69.000/bulan seterusnya; mulai 2028 langsung Rp69.000/bulan. Bayar tahunan cukup bayar 10 bulan, fitur semua sama, dan tidak ada tagihan otomatis. Harga Pendiri (Rp39.000/bulan) sudah ditutup untuk pendaftar baru sejak 31 Desember 2026 — rental yang sudah daftar sebelum itu tetap memakai harga Pendirinya seperti biasa. Pernah diwawancara Sewalog sebelum 31 Des 2026? DM kami dulu sebelum bayar.',
  },
  {
    question: 'Bagaimana cara mulai pakai Sewalog?',
    answer: 'Ada dua cara:',
    steps: [
      'Daftar sendiri lewat tombol Daftar Gratis. Langsung bisa dipakai, gratis 14 hari.',
      'Minta dibantu lewat WhatsApp. Kirim daftar alatmu, kami siapkan file untuk kamu unggah, dan kami pandu atur cara sewa.',
    ],
    stepsFooter: 'Tanpa kontrak dan tanpa kartu kredit.',
  },
  {
    question: 'Apakah harus download aplikasi?',
    answer: 'Tidak perlu. Sewalog dibuka lewat Chrome atau Safari di HP. Caranya:',
    steps: [
      'Buka sewalog.com, lalu tekan Daftar Gratis.',
      'Isi data usaha, lalu masuk ke akunmu.',
      'Pasang di layar utama — Android: tekan tombol Pasang Aplikasi (ikon unduh di bagian atas layar, dekat tombol Keluar). iPhone: di Safari, tekan Bagikan, lalu Tambah ke Layar Utama.',
      'Ikon Sewalog muncul di layar utama HP. Tinggal ketuk untuk membuka, seperti aplikasi biasa.',
    ],
  },
  {
    question: 'Repot tidak memasukkan data alat satu-satu?',
    answer:
      'Tidak harus satu-satu. Akun pemilik bisa unggah data alat sekaligus dari file Excel (.xlsx atau .csv, maksimal 500 baris) pakai contoh file yang disediakan, dengan pratinjau sebelum disimpan. Alat yang sudah ada otomatis diperbarui, bukan dobel, dan tidak ada data yang terhapus. Foto alat bisa ditautkan lewat link Google Drive.',
  },
  {
    question: 'Bisa untuk harga sewa yang beda tiap hari?',
    answer:
      'Bisa. Tarif bisa diatur per hari sampai hari ke-5 plus tarif untuk hari ke-6 dan seterusnya (contoh: hari 1 Rp30.000, hari 2 Rp20.000, hari 3 dst Rp10.000 — sewa 4 hari jadi Rp70.000), total dihitung otomatis saat mencatat transaksi, dan denda keterlambatan ikut memakai tarif hari berikutnya. Alat dengan harga tetap cukup diisi satu harga.',
  },
  {
    question: 'Apakah data alat dan transaksi aman?',
    answer:
      'Data tiap usaha disimpan terpisah, jadi rental lain tidak bisa melihat data kamu. Data itu milik usahamu: kami tidak menjual atau memakainya untuk iklan, dan kamu bisa minta salinan atau penghapusan kapan saja. Rinciannya ada di Kebijakan Privasi.',
  },
  {
    question: 'Bisa lihat rekap pemasukan?',
    answer:
      'Bisa. Lewat menu Riwayat Transaksi → Laporan (khusus pemilik), ada pemasukan per bulan — sewa dan denda dipisah, uang yang sudah diterima, dan piutang — plus laporan per alat: berapa kali disewa, pendapatannya, dan seberapa sering terpakai. Ada juga tombol Unduh Excel untuk rekap lengkapnya.',
  },
  {
    question: 'Bisa cetak struk ke printer thermal?',
    answer:
      'Bisa. Dari HP Android, struk bisa dicetak ke printer thermal Bluetooth 58/80mm lewat aplikasi bantu gratis (RawBT), atau dari laptop lewat printer USB. Untuk iPhone, cetak ke printer Bluetooth belum bisa — ini batasan dari Apple, bukan dari Sewalog.',
  },
  {
    question: 'Bisa sewa per paket?',
    answer:
      'Bisa. Kamu bisa buat paket (misalnya Paket Camping berisi tenda, sleeping bag, dan kompor) dengan harga sendiri. Saat dipilih di transaksi, stok tiap alat di dalamnya otomatis ikut terpotong — tidak perlu diatur manual satu-satu.',
  },
  {
    question: 'Pelanggan sering minta tambah alat atau ganti tanggal, bisa diubah?',
    answer:
      'Bisa. Sebelum alat diambil, kamu bisa tambah, kurangi, atau ganti alat dan ubah jadwal. Setelah alat diambil, sewa bisa diperpanjang. Total harga otomatis dihitung ulang.',
  },
  {
    question: 'Bisa catat DP dan pelunasan bertahap?',
    answer:
      'Bisa. Saat transaksi dibuat kamu bisa catat DP dan cara bayarnya, lalu lunasi sisanya saat alat diambil atau dikembalikan. Sisa tagihan otomatis sudah termasuk denda kalau ada, dan nota bisa dicetak ulang kapan saja dari Riwayat.',
  },
  {
    question: 'Bisa jual barang atau jasa juga?',
    answer:
      'Bisa. Barang habis pakai (baterai, gas, jas hujan) atau jasa seperti cuci dan jahit alat milik pelanggan bisa dicatat lewat menu Jual Barang, bahkan tanpa ada alat yang disewa. Barang jual juga tampil di Etalase dan bisa dipesan bersama alat sewa.',
  },
  {
    question: 'Bisa kasih diskon ke pelanggan langganan?',
    answer:
      'Bisa. Kamu bisa atur jenis pelanggan (misalnya member dapat potongan 10%) dengan batas maksimal diskon, voucher otomatis setiap sewa ke berapa kali, atau potongan manual per transaksi yang alasannya tercatat.',
  },
  {
    question: 'Bisa catat ongkir antar-jemput?',
    answer: 'Bisa, lewat Biaya Lain. Biaya ini tercatat terpisah dari harga sewa dan ikut tampil di nota.',
  },
  {
    question: 'Bisa ingatkan pelanggan yang telat?',
    answer:
      'Bisa. Ada satu tombol yang membuka WhatsApp dengan pesan pengingat yang sudah disiapkan — dikirim langsung dari nomor WhatsApp kamu sendiri.',
  },
  {
    question: 'Apakah Sewalog tetap cepat kalau transaksinya sudah ribuan?',
    answer:
      'Sudah kami uji dengan 5.000 transaksi dan 600 unit alat dalam satu rental. Kalender ketersediaan tetap terbuka dalam waktu kurang dari 2 detik, dan rekap setahun penuh tetap lengkap tanpa ada transaksi yang terlewat.',
  },
  {
    question: 'Ada toko online atau link katalog buat dibagikan ke pelanggan?',
    answer:
      'Ada, namanya Etalase Online — halaman katalog publik per rental yang bisa ditautkan di link bio Instagram, berisi daftar alat, harga, jam operasional, alamat, dan tombol WhatsApp, plus formulir Pesanan Online opsional.',
  },
  {
    question: 'Bisa kirim struk atau invoice lewat WhatsApp?',
    answer:
      'Bisa. Tiap transaksi bisa dikirim sebagai struk WhatsApp, dicetak sebagai Nota PDF, atau dicetak ke printer struk thermal Bluetooth/USB.',
  },
  {
    question: 'Apakah uang pembayaran pelanggan lewat Sewalog?',
    answer:
      'Tidak. Pembayaran pelanggan selalu langsung ke rekening bank atau QRIS milik rental sendiri — Sewalog tidak pernah menerima, memproses, atau menyimpan uang pelanggan.',
  },
];

// Klip video singkat yang relevan untuk FAQ tertentu, key harus sama persis
// dengan salah satu `question` di FAQ_ITEMS di atas. Tersembunyi otomatis
// (lewat VideoClip) selama src klip terkait di VIDEO_CLIPS masih kosong.
const FAQ_CLIP_QUESTION: Partial<Record<string, 'imporExcel' | 'unduhExcel'>> = {
  'Repot tidak memasukkan data alat satu-satu?': 'imporExcel',
  'Bisa lihat rekap pemasukan?': 'unduhExcel',
};

if (import.meta.env.DEV) {
  const faqQuestions = new Set(FAQ_ITEMS.map((item) => item.question));
  for (const question of Object.keys(FAQ_CLIP_QUESTION)) {
    if (!faqQuestions.has(question)) {
      console.warn(
        `FAQ_CLIP_QUESTION punya key yang tidak cocok dengan FAQ_ITEMS lagi, klipnya jadi tidak tampil: "${question}"`,
      );
    }
  }
}

// Artikel jarang bertambah, jadi cukup data statis di sini (pola sama seperti
// FAQ_ITEMS) — judul & ringkasan disalin persis dari public/blog/index.html,
// bukan ditulis ulang. Kalau ada artikel baru yang lebih relevan, ganti salah
// satu di sini.
const BLOG_PICKS: { href: string; title: string; summary: string }[] = [
  {
    href: '/blog/cara-pilih-aplikasi-rental-alat-camping.html',
    title: 'Cara Memilih Aplikasi Rental Alat Camping: 8 Hal yang Wajib Dicek Sebelum Pakai',
    summary:
      'Bingung mau pakai aplikasi rental alat camping yang mana? Ini 8 hal yang wajib dicek dulu, plus contoh kasus nyata.',
  },
  {
    href: '/blog/cara-hitung-denda-telat-sewa-alat-camping-adil.html',
    title: 'Cara Hitung Denda Telat Balik Alat Sewa Camping yang Adil Buat Penyewa & Pemilik',
    summary:
      'Denda telat sering jadi sumber debat: kapan mulai dihitung, dan berapa besarnya. Ini cara membuat aturan yang jelas dan konsisten.',
  },
  {
    href: '/blog/cara-kelola-jaminan-denda-sewa-alat-camping.html',
    title: 'Cara Kelola Jaminan & Denda Sewa Alat Camping Supaya Tidak Rugi',
    summary:
      'KTP tertukar, denda telat lupa ditagih, denda kerusakan tidak konsisten dicatat — ini akar masalahnya dan cara membenahinya.',
  },
];

const APP_URL = import.meta.env.VITE_APP_URL || 'http://localhost:5173';

// Buka form daftar di web app langsung (param dibaca app, commit 760bcea).
// `src` menandai posisi tombol di landing untuk tracking, huruf/angka/strip saja.
// `ref` (opsional) meneruskan kode ajakan program Ajak Rental Lain ke app.
function daftarUrl(src: string, ref: string | null): string {
  return `${APP_URL}/?daftar=1&src=${src}${ref ? `&ref=${ref}` : ''}`;
}

// Kode ajakan program "Ajak Rental Lain" — ?ref=KODE di URL landing, disimpan
// di localStorage (bukan cuma session) supaya tetap terbawa walau pengunjung
// pindah ke /blog/ lalu kembali lain hari, kedaluwarsa 30 hari. Format ringan
// huruf/angka 4-16 karakter, dinormalisasi ke uppercase — validasi NAMA rental
// sungguhan sengaja tidak dilakukan di landing (butuh panggilan API ke app).
const REFERRAL_STORAGE_KEY = 'sewalog_referral_v1';
const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{4,16}$/;
const REFERRAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readStoredReferralCode(): string | null {
  try {
    const raw = window.localStorage.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: string; expiresAt?: number };
    if (!parsed.code || !parsed.expiresAt || Date.now() > parsed.expiresAt) {
      window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
      return null;
    }
    return parsed.code;
  } catch {
    return null;
  }
}

// Dipanggil sekali saat halaman dimuat — baca ?ref= dari URL kalau ada dan
// valid, simpan dengan kedaluwarsa baru; kalau tidak ada/tidak valid, pakai
// kode yang sudah tersimpan dari kunjungan sebelumnya (kalau belum kedaluwarsa).
function captureReferralCode(): string | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('ref');
    if (raw) {
      const code = raw.trim().toUpperCase();
      if (REFERRAL_CODE_PATTERN.test(code)) {
        window.localStorage.setItem(
          REFERRAL_STORAGE_KEY,
          JSON.stringify({ code, expiresAt: Date.now() + REFERRAL_TTL_MS }),
        );
        return code;
      }
    }
    return readStoredReferralCode();
  } catch {
    return null;
  }
}

// Klip video (demo utama + klip fitur pendek) — MP4 + poster JPG di R2
// (image.sewalog.com), ATAU embed URL YouTube unlisted lewat type: 'youtube'.
// Tiap pemutar (VideoClip) otomatis disembunyikan selama src-nya kosong, jadi
// aman di-commit/push walau salah satu belum ada.
type ClipConfig = { src: string; type: 'file' | 'youtube'; poster: string };
const EMPTY_CLIP: ClipConfig = { src: '', type: 'file', poster: '' };
const VIDEO_CLIPS: Record<'demo' | 'imporExcel' | 'etalaseOnline' | 'unduhExcel' | 'strukWa', ClipConfig> = {
  demo: {
    ...EMPTY_CLIP,
    src: 'https://image.sewalog.com/video/demo-landing-60s.mp4',
    poster: 'https://image.sewalog.com/video/demo-landing-60s-poster.jpg',
  },
  imporExcel: {
    ...EMPTY_CLIP,
    src: 'https://image.sewalog.com/video/impor-excel.mp4',
    poster: 'https://image.sewalog.com/video/impor-excel-poster.jpg',
  },
  etalaseOnline: {
    ...EMPTY_CLIP,
    src: 'https://image.sewalog.com/video/etalase-online.mp4',
    poster: 'https://image.sewalog.com/video/etalase-online-poster.jpg',
  },
  unduhExcel: {
    ...EMPTY_CLIP,
    src: 'https://image.sewalog.com/video/unduh-excel.mp4',
    poster: 'https://image.sewalog.com/video/unduh-excel-poster.jpg',
  },
  strukWa: {
    ...EMPTY_CLIP,
    src: 'https://image.sewalog.com/video/struk-wa.mp4',
    poster: 'https://image.sewalog.com/video/struk-wa-poster.jpg',
  },
};

// Slug demo tetap (scripts/seed-demo.mjs) yang sengaja dipakai buat verifikasi
// /toko/{slug} tetap hidup — aman dipakai sebagai contoh publik di landing page.
const ETALASE_DEMO_URL = 'https://toko.sewalog.com/demo-coba-sewalog';

const INSTAGRAM_URL = 'https://www.instagram.com/sewalogdotcom/';
const TIKTOK_URL = 'https://www.tiktok.com/@sewalogdotcom';

function WaIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.06-1.36A10 10 0 1 0 12 2Zm0 1.8a8.2 8.2 0 0 1 6.94 12.56l-.24.4.83 3.02-3.1-.81-.39.23A8.2 8.2 0 1 1 12 3.8Zm-3.53 4a.86.86 0 0 0-.62.29c-.21.23-.82.8-.82 1.94 0 1.15.84 2.26.96 2.42.12.15 1.63 2.58 4.03 3.55 2 .8 2.4.65 2.84.6.44-.04 1.4-.57 1.6-1.12.2-.55.2-1.02.14-1.12-.06-.1-.22-.16-.46-.28-.24-.12-1.4-.7-1.62-.77-.22-.08-.37-.12-.53.12-.16.24-.6.77-.74.93-.14.16-.27.18-.5.06-.24-.12-1-.37-1.9-1.18-.7-.63-1.18-1.4-1.31-1.64-.14-.24-.01-.37.1-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.53-1.32-.74-1.8-.19-.47-.4-.4-.53-.41Z" />
    </svg>
  );
}

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M16.6 2h-3.3v13.2a2.9 2.9 0 1 1-2.9-2.9c.3 0 .6 0 .9.1V9a6.3 6.3 0 1 0 5.3 6.2V8.6a7.9 7.9 0 0 0 4.4 1.4V6.7a4.5 4.5 0 0 1-4.4-4.7Z" />
    </svg>
  );
}

function MockField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="block text-[10px] text-[#6E6853] mb-0.5">{label}</span>
      <div className="bg-white border border-[#DBD5C1] rounded-md px-2 py-1 text-[11px] text-[#26302B]">{value}</div>
    </div>
  );
}

const CALENDAR_CELL_CLASS: Record<'tersedia' | 'sisa_sedikit' | 'penuh', string> = {
  tersedia: 'bg-[#2B4739]',
  sisa_sedikit: 'bg-[#A65C2A]',
  penuh: 'bg-[#A8412E]',
};

const CALENDAR_ROWS: { code: string; name: string; status: ('tersedia' | 'sisa_sedikit' | 'penuh')[] }[] = [
  { code: 'TND-04', name: 'Tenda Dome 4P', status: ['tersedia', 'tersedia', 'sisa_sedikit', 'tersedia', 'penuh'] },
  { code: 'SLB-02', name: 'Sleeping Bag', status: ['tersedia', 'tersedia', 'tersedia', 'sisa_sedikit', 'tersedia'] },
  { code: 'KMP-01', name: 'Kompor Portable', status: ['tersedia', 'sisa_sedikit', 'tersedia', 'tersedia', 'tersedia'] },
  { code: 'CRR-05', name: 'Carrier 60L', status: ['tersedia', 'tersedia', 'tersedia', 'penuh', 'penuh'] },
  { code: 'MTR-03', name: 'Matras Lipat', status: ['tersedia', 'sisa_sedikit', 'tersedia', 'tersedia', 'tersedia'] },
];

function CalendarMock({ compact = false }: { compact?: boolean }) {
  const days = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum'];
  const rows = compact ? CALENDAR_ROWS.slice(0, 2) : CALENDAR_ROWS;
  return (
    <div className="space-y-3">
      {!compact && (
        <>
          <div className="flex items-center gap-1.5 bg-white border border-[#DBD5C1] rounded-lg px-2.5 py-1.5">
            <Search className="w-3 h-3 text-[#6E6853] shrink-0" />
            <span className="text-[10px] text-[#6E6853]">Cari alat...</span>
          </div>
          <div className="flex gap-1.5">
            <span className="text-[9px] font-semibold bg-[#2B4739] text-white rounded-full px-2 py-0.5">Semua</span>
            <span className="text-[9px] font-semibold bg-[#F1EEE2] border border-[#DBD5C1] text-[#26302B] rounded-full px-2 py-0.5">
              Tenda
            </span>
            <span className="text-[9px] font-semibold bg-[#F1EEE2] border border-[#DBD5C1] text-[#26302B] rounded-full px-2 py-0.5">
              Sleeping Gear
            </span>
          </div>
        </>
      )}
      <div className="space-y-2.5">
        {rows.map((row) => (
          <div key={row.code} className="flex gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#F1EEE2] flex items-center justify-center shrink-0">
              <Package className="w-4 h-4 text-[#6E6853]" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 mb-1">
                <span className="font-mono text-[9px] font-bold bg-[#2B4739]/10 text-[#2B4739] border border-[#2B4739]/20 rounded px-1.5 py-0.5">
                  {row.code}
                </span>
                <span className="text-[11px] font-bold text-[#26302B] truncate">{row.name}</span>
              </div>
              <div className="grid grid-cols-5 gap-[3px]">
                {row.status.map((status, i) => (
                  <span
                    key={days[i]}
                    className={`flex items-center justify-center rounded text-[9px] font-bold text-white py-1 ${CALENDAR_CELL_CLASS[status]}`}
                  >
                    {days[i]}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MockSectionLabel({ children }: { children: string }) {
  return <span className="block text-[9px] font-bold text-[#6E6853] uppercase tracking-wide">{children}</span>;
}

function TransactionMock() {
  return (
    <div className="space-y-2">
      <MockSectionLabel>1. Data Penyewa</MockSectionLabel>
      <MockField label="Nama penyewa" value="Budi Santoso" />
      <MockSectionLabel>2. Periode &amp; Alat</MockSectionLabel>
      <MockField label="Alat" value="Tenda Dome 4P × 1" />
      <div className="grid grid-cols-2 gap-2">
        <MockField label="Ambil" value="3 Agu" />
        <MockField label="Kembali" value="5 Agu" />
      </div>
      <MockSectionLabel>3. Jaminan &amp; Pembayaran</MockSectionLabel>
      <MockField label="DP (Rp)" value="50.000" />
      <div className="mt-1 bg-[#2B4739] text-white text-center text-[11px] font-bold rounded-lg py-1.5">
        Simpan transaksi
      </div>
    </div>
  );
}

function TrackingMock() {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-[#FAF0EE] border border-[#A8412E]/20 rounded-lg px-2 py-1.5">
          <div className="text-[9px] text-[#6E6853]">Terlambat</div>
          <div className="text-sm font-extrabold text-[#A8412E]">2</div>
        </div>
        <div className="bg-[#F9EFE7] border border-[#A65C2A]/20 rounded-lg px-2 py-1.5">
          <div className="text-[9px] text-[#6E6853]">Jaminan Ditahan</div>
          <div className="text-sm font-extrabold text-[#A65C2A]">3</div>
        </div>
      </div>
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="font-mono text-[9px] font-bold bg-[#2B4739]/10 text-[#2B4739] border border-[#2B4739]/20 rounded px-1.5 py-0.5 inline-block mb-1">
            SWL-0803-02
          </span>
          <div className="text-[12px] font-bold text-[#26302B]">Rina W.</div>
          <div className="text-[10px] text-[#6E6853]">Tenda Dome 4P × 1</div>
        </div>
        <span className="inline-flex items-center gap-1 bg-[#A8412E] text-white text-[9px] font-bold rounded-full px-2 py-0.5 whitespace-nowrap">
          <AlertOctagon className="w-2.5 h-2.5" />
          Telat 5 jam
        </span>
      </div>
      <ul className="text-[10px] text-[#6E6853] pl-4 list-disc space-y-0.5">
        <li>Denda keterlambatan: Rp25.000</li>
        <li>Denda kerusakan: Rp50.000 (ritsleting)</li>
      </ul>
    </div>
  );
}

const ETALASE_ITEMS = [
  { name: 'Tenda Dome 4P', price: '60.000' },
  { name: 'Sleeping Bag', price: '15.000' },
  { name: 'Kompor Portable', price: '20.000' },
  { name: 'Paket Tektok', price: '85.000' },
];

function EtalaseMock() {
  return (
    <div className="bg-[#F1EEE2] rounded-xl border border-[#DBD5C1] p-3.5">
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[10px] font-bold uppercase tracking-wide text-[#A65C2A]">Etalase Online</span>
        <span className="text-[9px] text-[#6E6853] truncate">toko.sewalog.com/...</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {ETALASE_ITEMS.map((item) => (
          <div key={item.name} className="bg-white rounded-lg border border-[#DBD5C1] p-2">
            <div className="w-full aspect-square rounded-md bg-[#F1EEE2] flex items-center justify-center mb-1.5">
              <Package className="w-5 h-5 text-[#6E6853]" />
            </div>
            <div className="text-[10px] font-bold text-[#26302B] truncate">{item.name}</div>
            <div className="text-[10px] text-[#A65C2A] font-bold">Rp{item.price}/hari</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function HeroPreview() {
  return (
    <div className="relative w-full max-w-[300px] h-[300px] lg:max-w-[340px] lg:h-[340px]" aria-hidden="true">
      <div className="absolute inset-0 bg-[#FBFAF4] border border-[#DBD5C1] rounded-2xl shadow-xl p-3.5 overflow-hidden rotate-[6deg] translate-x-[10px] translate-y-[6px] opacity-70 z-0">
        <span className="block text-[11px] font-bold uppercase tracking-wide text-[#6E6853] mb-2.5">
          Jaminan &amp; denda
        </span>
        <TrackingMock />
      </div>
      <div className="absolute inset-0 bg-[#FBFAF4] border border-[#DBD5C1] rounded-2xl shadow-xl p-3.5 overflow-hidden -rotate-[4deg] -translate-x-[8px] translate-y-[10px] opacity-90 z-10">
        <span className="block text-[11px] font-bold uppercase tracking-wide text-[#6E6853] mb-2.5">
          Catat transaksi
        </span>
        <TransactionMock />
      </div>
      <div className="absolute inset-0 bg-[#FBFAF4] border border-[#DBD5C1] rounded-2xl shadow-xl p-3.5 overflow-hidden rotate-[1deg] z-20">
        <span className="block text-[11px] font-bold uppercase tracking-wide text-[#6E6853] mb-2.5">
          Kalender ketersediaan
        </span>
        <CalendarMock compact />
      </div>
    </div>
  );
}

function ProblemCard({
  icon: Icon,
  title,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  children: string;
}) {
  return (
    <div className="reveal bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-5 hover:border-[#2B4739]/50 transition">
      <div className="w-10 h-10 rounded-xl bg-[#FAF0EE] border border-[#A8412E]/30 flex items-center justify-center mb-3">
        <Icon className="w-5 h-5 text-[#A8412E]" />
      </div>
      <h3 className="text-base font-bold text-[#26302B] mb-1.5">{title}</h3>
      <p className="text-sm text-[#6E6853]">{children}</p>
    </div>
  );
}

function FeatureCard({
  icon: Icon,
  iconClass,
  title,
  children,
  preview,
  extra,
}: {
  icon: ComponentType<{ className?: string }>;
  iconClass: string;
  title: string;
  children: string;
  preview: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-5 flex flex-col gap-3 hover:border-[#2B4739]/50 transition">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${iconClass}`}>
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="text-base font-bold text-[#26302B]">{title}</h3>
      <p className="text-sm text-[#6E6853]">{children}</p>
      {extra}
      <div className="pt-3.5 border-t border-[#E6E1D2]">{preview}</div>
    </div>
  );
}

// Pemutar klip kecil yang bisa dipakai ulang — klik untuk putar (bukan
// autoplay di awal), tersembunyi otomatis kalau src kosong, jadi aman
// disisipkan di mana saja sebelum file videonya ada.
function VideoClip({
  clip,
  label,
  widthClass = 'w-[220px]',
}: {
  clip: ClipConfig;
  label?: string;
  widthClass?: string;
}) {
  const [playing, setPlaying] = useState(false);

  if (!clip.src) return null;

  return (
    <div className={`${widthClass} shrink-0 aspect-[9/16] rounded-2xl overflow-hidden bg-[#1E3429] shadow-md relative`}>
      {playing ? (
        clip.type === 'youtube' ? (
          <iframe
            src={`${clip.src}?autoplay=1&playsinline=1`}
            title={label || 'Video Sewalog'}
            className="w-full h-full"
            allow="autoplay; encrypted-media"
            allowFullScreen
          />
        ) : (
          <video src={clip.src} controls autoPlay playsInline className="w-full h-full object-cover" />
        )
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          className="w-full h-full flex items-center justify-center group relative"
          aria-label={`Putar video${label ? ` ${label}` : ' demo Sewalog'}`}
        >
          {clip.poster ? (
            <img src={clip.poster} alt="" className="absolute inset-0 w-full h-full object-cover" />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-b from-[#2B4739] to-[#1E3429] flex flex-col items-center justify-center gap-2 px-3">
              <img src="/logo.svg" alt="" width={32} height={32} className="w-8 h-8 opacity-70" />
              {label && <span className="text-[11px] text-white/60 text-center">{label}</span>}
            </div>
          )}
          <PlayCircle className="relative w-12 h-12 text-white drop-shadow-md group-active:scale-95 transition" />
        </button>
      )}
    </div>
  );
}

type PricingTier = {
  name: string;
  highlighted: boolean;
  closed?: boolean;
  monthly: string;
  yearly: string;
  note: string;
  badge?: string;
  showInterviewNote?: boolean;
};

const PRICING_TIERS: PricingTier[] = [
  {
    name: 'Perkenalan',
    highlighted: true,
    monthly: 'Rp49.000/bulan',
    yearly: 'atau Rp490.000/tahun',
    note: '12 bulan pertama sejak mulai berlangganan. Setelah itu Rp69.000/bulan.',
  },
  {
    name: 'Normal',
    highlighted: false,
    monthly: 'Rp69.000/bulan',
    yearly: 'atau Rp690.000/tahun',
    note: 'Mulai 2028.',
  },
  {
    name: 'Pendiri',
    highlighted: false,
    closed: true,
    monthly: 'Rp39.000/bulan',
    yearly: 'atau Rp390.000/tahun',
    note: 'Untuk rental yang sudah daftar sebelum 31 Des 2026. 12 bulan pertama, lalu Rp49.000/bulan selamanya, tetap berlaku walau sempat berhenti.',
    badge: 'Pendaftaran sudah ditutup',
    showInterviewNote: true,
  },
];

// Keputusan 30 Des 2026 (research/keputusan/2026-12-30-pendiri-peserta-
// wawancara-tanpa-batas.md): peserta wawancara dapat harga Pendiri TANPA
// batas waktu klaim -- catatan ini SELALU tampil, tidak lagi bersyarat
// tanggal (sebelumnya dibatasi sampai 1 Feb 2027).

function PricingSection({ referralCode }: { referralCode: string | null }) {
  return (
    <section id="harga" className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <h2 className="reveal text-2xl font-bold text-[#26302B] mb-1.5">Harga</h2>
      <p className="reveal text-sm text-[#6E6853] mb-5 max-w-lg">
        Rental baru bisa coba Sewalog gratis 14 hari sejak daftar, tanpa kartu kredit. Harga di bawah berlaku setelah
        masa coba gratis itu selesai.
      </p>
      <div className="reveal grid grid-cols-1 sm:grid-cols-3 sm:items-start gap-4 mb-5">
        {PRICING_TIERS.map((tier) => (
          <div
            key={tier.name}
            className={
              tier.highlighted
                ? 'bg-[#FBFAF4] rounded-2xl border-2 border-[#2B4739] shadow-md p-5 flex flex-col gap-2 relative'
                : tier.closed
                  ? 'bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-5 flex flex-col gap-2 opacity-70'
                  : 'bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-5 flex flex-col gap-2'
            }
          >
            {tier.badge && (
              <span className="inline-flex self-start items-center bg-[#6E6853] text-white text-xs font-semibold px-2.5 py-1 rounded-full mb-1">
                {tier.badge}
              </span>
            )}
            <h3 className="text-base font-bold text-[#26302B]">{tier.name}</h3>
            <p className="text-2xl font-extrabold text-[#26302B]">{tier.monthly}</p>
            <p className="text-sm text-[#6E6853]">{tier.yearly}</p>
            <p className="text-sm text-[#6E6853] mt-1">{tier.note}</p>
            {tier.showInterviewNote && (
              <p className="text-xs text-[#6E6853] mt-1">
                Pernah diwawancara Sewalog sebelum 31 Des 2026 tapi belum daftar? DM kami dulu sebelum bayar — harga
                Pendiri masih berlaku untukmu.
              </p>
            )}
            {tier.highlighted && (
              <a
                href={daftarUrl('landing-harga', referralCode)}
                className="inline-flex items-center justify-center mt-3 bg-[#A65C2A] hover:bg-[#9E5524] active:scale-95 transition text-white font-semibold px-5 py-3 rounded-xl shadow-md"
              >
                Daftar Gratis
              </a>
            )}
          </div>
        ))}
      </div>
      <p className="reveal text-sm text-[#6E6853]">
        Semua fitur sama di tiap tingkat · Bayar tahunan = 10 bulan · Coba gratis 14 hari sejak daftar · Tidak ada
        tagihan otomatis · Bayar lewat transfer bank
      </p>
    </section>
  );
}

function DemoVideoSection() {
  if (!VIDEO_CLIPS.demo.src) return null;

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <div className="reveal flex flex-col sm:flex-row items-center justify-center gap-6 sm:gap-8">
        <VideoClip clip={VIDEO_CLIPS.demo} label="Pratinjau video" widthClass="w-[260px]" />
        <div className="text-center sm:text-left max-w-xs">
          <h2 className="text-xl font-bold text-[#26302B] mb-2">Lihat Sewalog Dipakai Langsung</h2>
          <p className="text-sm text-[#6E6853] mb-5">
            Video singkat cara cek ketersediaan alat dan catat transaksi sewa, langsung dari HP.
          </p>
          <a
            href={APP_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 bg-white hover:bg-[#F1EEE2] active:scale-95 transition text-[#2B4739] font-semibold px-5 py-2.5 rounded-xl border border-[#2B4739]/30 shadow-xs"
          >
            <PlayCircle className="w-4 h-4" />
            Coba Akun Demo
          </a>
        </div>
      </div>
    </section>
  );
}

function MiniFeatureItem({
  icon: Icon,
  title,
  children,
  divider,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  children: string;
  divider: boolean;
}) {
  return (
    <div className={`flex flex-col gap-2 ${divider ? 'lg:pl-6 lg:border-l lg:border-[#E6E1D2]' : ''}`}>
      <div className="w-9 h-9 rounded-lg bg-[#F1EEE2] flex items-center justify-center">
        <Icon className="w-4 h-4 text-[#6E6853]" />
      </div>
      <h3 className="text-sm font-bold text-[#26302B]">{title}</h3>
      <p className="text-xs text-[#6E6853] leading-relaxed">{children}</p>
    </div>
  );
}

function useScrollReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('.reveal');
    if (!window.IntersectionObserver) {
      els.forEach((el) => el.classList.add('reveal--visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('reveal--visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.15 },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

export function LandingPage() {
  useScrollReveal();
  const [referralCode, setReferralCode] = useState<string | null>(null);
  useEffect(() => {
    setReferralCode(captureReferralCode());
  }, []);

  return (
    <div className="min-h-screen bg-[#F1EEE2] text-[#26302B] flex flex-col">
      <header className="sticky top-0 z-50 bg-[#2B4739] text-white shadow-md border-b border-[#1E3429]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-4 sm:gap-6">
            <a href="/" className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#F1EEE2] flex items-center justify-center shrink-0">
                <img src="/logo.svg" alt="" width={28} height={28} className="w-7 h-7" />
              </div>
              <span className="hidden min-[420px]:inline text-xl font-bold">Sewalog</span>
            </a>
            <a href="/blog/" className="text-sm font-medium text-[#DBD5C1] hover:text-white hover:underline whitespace-nowrap">
              Tips Rental
            </a>
            <a
              href="#harga"
              className="hidden sm:inline text-sm font-medium text-[#DBD5C1] hover:text-white hover:underline whitespace-nowrap"
            >
              Harga
            </a>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href={daftarUrl('landing-header', referralCode)}
              className="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 active:scale-95 transition text-white text-sm font-semibold px-3 py-2 rounded-xl border border-white/25"
            >
              Daftar
            </a>
            <a
              href={waLink(MSG_UMUM)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 bg-[#A65C2A] hover:bg-[#9E5524] active:scale-95 transition text-white text-sm font-semibold px-4 py-2 rounded-xl shadow-xs"
            >
              <WaIcon className="w-4 h-4" />
              Hubungi Kami
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-10 lg:pt-16 lg:pb-16 lg:flex lg:items-center lg:gap-12">
          <div className="lg:flex-1">
            <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold leading-tight text-[#26302B] mb-4">
              Jangan Sampai Alat yang Sama Disewa Dua Kali
            </h1>
            <p className="text-base text-[#6E6853] mb-6 max-w-md">
              Sewalog bantu kamu lihat stok alat yang masih kosong, catat transaksi sewa dalam hitungan detik, dan
              pantau jaminan &amp; denda — semua dari HP, sambil tetap layani pelanggan di depan rak.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <a
                href={daftarUrl('landing-hero', referralCode)}
                className="inline-flex items-center justify-center gap-2 bg-[#A65C2A] hover:bg-[#9E5524] active:scale-95 transition text-white font-semibold px-6 py-3.5 rounded-xl shadow-md"
              >
                Daftar Gratis
              </a>
              <a
                href={waLink(MSG_UMUM)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 bg-white hover:bg-[#F1EEE2] active:scale-95 transition text-[#2B4739] font-semibold px-6 py-3.5 rounded-xl border border-[#2B4739]/30 shadow-xs"
              >
                <WaIcon className="w-5 h-5" />
                Ngobrol Dulu Yuk
              </a>
            </div>
            <p className="text-xs text-[#6E6853] mt-3">
              Rental baru coba gratis 14 hari sejak daftar, tanpa kartu kredit.
            </p>
            <p className="text-xs text-[#6E6853] mt-1.5">
              Setelah daftar, cek email (termasuk folder Spam/Promosi) untuk aktivasi akun.
            </p>
            {referralCode && (
              <p className="text-xs text-[#2B4739] font-medium mt-1.5">
                Kamu diajak rental lain — kode {referralCode} otomatis terpakai saat daftar.
              </p>
            )}
          </div>
          <div className="mt-12 lg:mt-0 lg:flex-1 flex justify-center">
            <HeroPreview />
          </div>
        </section>

        <DemoVideoSection />

        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <h2 className="reveal text-2xl font-bold text-[#26302B] mb-5">Masalah yang Sering Membuat Pusing</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <ProblemCard icon={CalendarX} title="Alat Kesewa Dobel">
              Stok cuma diingat-ingat atau dicek manual, jadi alat yang sama bisa kesewa ke dua pelanggan di hari
              yang sama.
            </ProblemCard>
            <ProblemCard icon={FileWarning} title="Catatan Transaksi Berantakan">
              Nota kertas atau chat WhatsApp gampang hilang, susah dicari lagi waktu mau direkap.
            </ProblemCard>
            <ProblemCard icon={ShieldAlert} title="Jaminan & Denda Susah Dilacak">
              KTP, SIM, atau uang jaminan tertukar antar pelanggan, denda telat dan rusak juga gampang lupa dicatat.
            </ProblemCard>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <h2 className="reveal text-2xl font-bold text-[#26302B] mb-5">Tiga Hal yang Sewalog Bereskan</h2>
          <div className="reveal grid grid-cols-1 lg:grid-cols-2 gap-4 lg:items-start">
            <FeatureCard
              icon={Calendar}
              iconClass="bg-[#E8EFEA] border border-[#2B4739]/20 text-[#2B4739]"
              title="Kalender Ketersediaan"
              preview={<CalendarMock />}
            >
              Langsung kelihatan alat mana yang masih kosong, tanpa buka-buka catatan lama.
            </FeatureCard>
            <div className="flex flex-col gap-4">
              <FeatureCard
                icon={Plus}
                iconClass="bg-[#F9EFE7] border border-[#A65C2A]/30 text-[#A65C2A]"
                title="Catat Transaksi"
                preview={<TransactionMock />}
                extra={
                  VIDEO_CLIPS.strukWa.src ? (
                    <VideoClip clip={VIDEO_CLIPS.strukWa} label="Struk WhatsApp" widthClass="w-[160px]" />
                  ) : undefined
                }
              >
                Isi form singkat sambil pelanggan menunggu — alat, tanggal, sampai total harga otomatis kehitung,
                termasuk DP dan cetak struk. Harga bertingkat juga didukung: hari pertama bisa beda tarif dari
                hari berikutnya, tetap terhitung otomatis.
              </FeatureCard>
              <FeatureCard
                icon={ShieldAlert}
                iconClass="bg-[#FAF0EE] border border-[#A8412E]/30 text-[#A8412E]"
                title="Transaksi Aktif (jaminan & denda)"
                preview={<TrackingMock />}
              >
                Lihat alat mana yang belum diambil, sedang disewa, atau telat kembali. Denda telat dan denda
                rusak/hilang dicatat terpisah, rapi.
              </FeatureCard>
            </div>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <div className="reveal bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-6 sm:p-8">
            <h2 className="text-xl font-bold text-[#26302B] mb-1.5">Dibuat Khusus untuk Rental Kamping</h2>
            <p className="text-sm text-[#6E6853] mb-6 max-w-lg">
              Hal-hal kecil yang sering terlewat di aplikasi umum, tapi penting untuk usaha rental alat outdoor.
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-6">
              <MiniFeatureItem icon={Layers} title="Harga Bertingkat" divider={false}>
                Atur tarif berbeda tiap hari, misalnya hari pertama Rp30.000 lalu lebih murah di hari berikutnya.
                Total sewa dan denda telat ikut terhitung otomatis.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Timer} title="Jeda Persiapan Alat" divider>
                Alat yang baru kembali, misalnya tenda yang perlu dijemur, tidak langsung tersedia sebelum siap
                disewakan lagi.
              </MiniFeatureItem>
              <MiniFeatureItem icon={ListChecks} title="Denda Dipisah Rapi" divider>
                Denda telat dan denda kerusakan atau kehilangan dicatat terpisah, dan kerusakan bisa ditautkan ke
                alat yang bermasalah.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Hourglass} title="Toleransi Keterlambatan" divider>
                Tentukan sendiri berapa jam toleransi sebelum denda telat mulai dihitung.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Package} title="Paket Alat" divider={false}>
                Sewakan paket (misal Paket Camping: tenda + sleeping bag + kompor). Stok tiap alat di dalamnya
                otomatis ikut terpotong.
              </MiniFeatureItem>
              <MiniFeatureItem icon={ShoppingBag} title="Barang Jual" divider>
                Baterai, gas, jas hujan — barang habis pakai yang ikut dijual saat transaksi, tercatat terpisah
                dari sewa di nota dan laporan.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Wallet} title="DP & Pelunasan" divider>
                Catat DP saat transaksi, lunasi saat ambil atau kembali — sisa tagihan otomatis sudah termasuk
                denda kalau ada.
              </MiniFeatureItem>
              <MiniFeatureItem icon={SlidersHorizontal} title="Cara Hitung Denda, Sesuai Aturanmu" divider>
                Pilih cara hitung denda telat yang cocok: bertahap per 12 jam, per hari, per jam, atau tanpa denda.
                Bisa juga atur jam batas kembali tetap, misalnya maks jam 22.00.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Bell} title="Notifikasi Pesanan Masuk di HP" divider={false}>
                Pesanan online dari Etalase langsung muncul di HP pemilik, walau Sewalog sedang tidak dibuka
                (nyalakan sendiri di tiap HP).
              </MiniFeatureItem>
              <MiniFeatureItem icon={Users} title="Pakai Bareng Karyawan" divider>
                Undang staf untuk bantu catat transaksi sehari-hari. Riwayat, Laporan, dan pengaturan tetap
                khusus pemilik.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Globe} title="Zona Waktu WIB/WITA/WIT" divider>
                Batas kembali dan denda telat ikut zona waktu usahamu — atur sendiri di Kelola Usaha.
              </MiniFeatureItem>
              <MiniFeatureItem icon={Camera} title="Bukti Rapi Kalau Ada Masalah" divider>
                Tiap transaksi punya catatan dan jam "Dicatat" di nota yang bisa dicocokkan dengan rekaman CCTV, plus
                foto penyewa opsional (wajah/setengah badan) saat ambil barang. Detail transaksi lama tetap bisa
                dibuka lagi dari Riwayat, dan laporan barang jual/jasa dipisah dari sewa.
              </MiniFeatureItem>
            </div>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <div className="reveal bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-6 sm:p-8 lg:flex lg:items-center lg:gap-8">
            <div className="lg:flex-1">
              <span className="inline-block text-[11px] font-bold uppercase tracking-wide text-[#A65C2A] bg-[#F9EFE7] border border-[#A65C2A]/30 rounded-full px-3 py-1 mb-3">
                Bonus, Bukan Fitur Terpisah
              </span>
              <h2 className="text-2xl font-bold text-[#26302B] mb-3">Etalase Online Buat Pelanggan Kamu</h2>
              <p className="text-sm text-[#6E6853] mb-4 max-w-md">
                Sewalog juga punya halaman katalog online yang bisa kamu bagikan ke pelanggan. Tinggal aktifkan.
                Pelanggan bisa lihat foto alat dan paket, pilih per kategori, dan cek ketersediaan langsung. Kalau
                kamu nyalakan Pesanan Online, pelanggan juga bisa kirim pesanan dari halaman ini. Kamu yang
                konfirmasi. Setelah itu baru info bayar kamu tampil ke pelanggan: rekening, QRIS, atau tunai.
                Uangnya langsung ke kamu. Sewalog tidak pernah memegangnya.
              </p>
              <p className="text-sm text-[#6E6853] mb-4 max-w-md">
                Pelanggan juga bisa ikut beli barang jual di pesanan yang sama, lihat lokasi kamu di Google Maps,
                dan pantau status pesanannya sendiri. Saat link dibagikan di WhatsApp, logo rental kamu ikut
                tampil.
              </p>
              <a
                href={ETALASE_DEMO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 bg-[#2B4739] hover:bg-[#1E3429] active:scale-95 transition text-white font-semibold px-5 py-2.5 rounded-xl shadow-xs"
              >
                Lihat Contohnya Langsung
                <ExternalLink className="w-4 h-4" />
              </a>
              {VIDEO_CLIPS.etalaseOnline.src && (
                <div className="mt-5">
                  <VideoClip clip={VIDEO_CLIPS.etalaseOnline} label="Etalase Online" widthClass="w-[200px]" />
                </div>
              )}
            </div>
            <div className="mt-6 lg:mt-0 lg:flex-1 lg:max-w-xs">
              <EtalaseMock />
            </div>
          </div>
        </section>

        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <h2 className="reveal text-2xl font-bold text-[#26302B] mb-5">Cara Mulai</h2>
          <ol className="reveal space-y-5">
            {[
              {
                title: 'Chat Kami Duluan',
                desc: 'Ceritakan alat dan cara sewa di tempat kamu lewat WhatsApp, tidak perlu isi form apa-apa.',
              },
              {
                title: 'Kami Bantu Isi Data',
                desc: 'Kamu daftar sendiri, lalu kami bantu masukkan data alat dan atur cara sewanya — kamu tinggal pakai.',
              },
              {
                title: 'Coba Gratis Dulu',
                desc: 'Coba langsung di tempat kamu, gratis 14 hari sejak daftar — tanpa kontrak, tanpa kartu kredit.',
              },
            ].map((step, i) => (
              <li key={step.title} className="flex items-start gap-3.5">
                <span className="shrink-0 w-8 h-8 rounded-full bg-[#2B4739] text-white font-bold text-sm flex items-center justify-center">
                  {i + 1}
                </span>
                <div>
                  <h3 className="text-[15px] font-bold text-[#26302B] mb-0.5">{step.title}</h3>
                  <p className="text-sm text-[#6E6853]">{step.desc}</p>
                  {i === 2 && (
                    <a
                      href={daftarUrl('landing-caramulai', referralCode)}
                      className="inline-block mt-1.5 text-sm font-semibold text-[#2B4739] hover:underline"
                    >
                      Daftar sekarang →
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="reveal max-w-4xl mx-auto px-4 sm:px-6 py-8">
          <div className="bg-[#F1EEE2] border border-dashed border-[#DBD5C1] rounded-2xl text-center px-6 py-8">
            <h2 className="text-lg font-bold text-[#26302B] mb-2">Mau Coba Sendiri Dulu?</h2>
            <p className="text-sm text-[#6E6853] max-w-md mx-auto mb-5">
              Tidak perlu mengobrol dulu kalau mau lihat-lihat sendiri — tekan tombol di bawah buat buka halaman masuk,
              lalu klik tombol <strong className="text-[#26302B]">&quot;Mulai demo akun, Reset data demo&quot;</strong>{' '}
              buat langsung masuk lihat contoh alat dan transaksi.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3">
              <a
                href={daftarUrl('landing-coba', referralCode)}
                className="inline-flex items-center justify-center gap-2 bg-[#A65C2A] hover:bg-[#9E5524] active:scale-95 transition text-white font-semibold px-5 py-2.5 rounded-xl shadow-xs"
              >
                Daftar Gratis
              </a>
              <a
                href={APP_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 bg-white hover:bg-[#F1EEE2] active:scale-95 transition text-[#2B4739] font-semibold px-5 py-2.5 rounded-xl border border-[#2B4739]/30 shadow-xs"
              >
                <PlayCircle className="w-4 h-4" />
                Buka Demo
              </a>
            </div>
          </div>
        </section>

        <PricingSection referralCode={referralCode} />

        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <h2 className="reveal text-2xl font-bold text-[#26302B] mb-1.5">Tips untuk Usaha Rental</h2>
          <p className="reveal text-sm text-[#6E6853] mb-5 max-w-lg">
            Cerita dan cara praktis dari blog Sewalog buat pemilik usaha rental alat kamping &amp; outdoor.
          </p>
          <div className="reveal grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
            {BLOG_PICKS.map((post) => (
              <a
                key={post.href}
                href={post.href}
                className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-5 hover:border-[#2B4739]/50 transition flex flex-col gap-1.5"
              >
                <h3 className="text-base font-bold text-[#26302B]">{post.title}</h3>
                <p className="text-sm text-[#6E6853]">{post.summary}</p>
              </a>
            ))}
          </div>
          <a href="/blog/" className="reveal inline-flex items-center gap-1 text-sm font-semibold text-[#2B4739] hover:underline">
            Lihat semua tips →
          </a>
          <p className="reveal text-sm text-[#6E6853] mt-2">
            Cari tahu lebih lengkap soal{' '}
            <a href="/aplikasi-rental-alat-camping/" className="font-semibold text-[#2B4739] hover:underline">
              aplikasi rental alat camping
            </a>{' '}
            Sewalog.
          </p>
        </section>

        <section className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
          <h2 className="reveal text-2xl font-bold text-[#26302B] mb-5">Pertanyaan yang Sering Ditanya</h2>
          <div className="reveal space-y-4">
            {FAQ_ITEMS.map((item) => {
              const clipKey = FAQ_CLIP_QUESTION[item.question];
              const clip = clipKey ? VIDEO_CLIPS[clipKey] : undefined;
              return (
                <div key={item.question} className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs p-5 sm:flex sm:items-start sm:gap-5">
                  <div className="flex-1">
                    <h3 className="text-base font-bold text-[#26302B] mb-1.5">{item.question}</h3>
                    <p className="text-sm text-[#6E6853]">{item.answer}</p>
                    {item.steps && (
                      <ol className="mt-2 space-y-1 text-sm text-[#6E6853] list-decimal list-inside">
                        {item.steps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    )}
                    {item.stepsFooter && (
                      <p className="mt-2 text-sm text-[#6E6853]">{item.stepsFooter}</p>
                    )}
                  </div>
                  {clip && clip.src && (
                    <div className="mt-4 sm:mt-0 flex justify-center">
                      <VideoClip clip={clip} label={item.question} widthClass="w-[160px]" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className="reveal max-w-4xl mx-auto px-4 sm:px-6 py-9">
          <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-xs text-center px-6 py-9 sm:py-11">
            <h2 className="text-2xl font-bold text-[#26302B] mb-3">Masih Ragu? Ngobrol Dulu Saja</h2>
            <p className="text-[#6E6853] max-w-md mx-auto mb-6">
              Tidak perlu buru-buru memutuskan. Ceritakan cara sewa alat di tempat kamu, biar kami bantu lihat apakah
              Sewalog cocok buat usaha kamu.
            </p>
            <a
              href={waLink(MSG_MULAI)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 bg-[#A65C2A] hover:bg-[#9E5524] active:scale-95 transition text-white font-semibold px-6 py-3.5 rounded-xl shadow-md"
            >
              <WaIcon className="w-5 h-5" />
              Hubungi Kami Sekarang
            </a>
            <p className="text-sm text-[#6E6853] mt-4">
              atau{' '}
              <a href={daftarUrl('landing-penutup', referralCode)} className="font-semibold text-[#2B4739] hover:underline">
                langsung daftar di sini
              </a>
            </p>
          </div>
        </section>
      </main>

      <footer className="bg-[#1E3429] border-t border-[#3A5C4A] text-[#DBD5C1] text-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-2 text-[#FBFAF4] font-bold text-sm">
            <img src="/logo.svg" alt="" width={20} height={20} className="w-5 h-5" />
            Sewalog
          </div>
          <p>Aplikasi pencatatan rental alat kamping &amp; outdoor · Seluruh Indonesia</p>
          <a href={waLink(MSG_UMUM)} target="_blank" rel="noreferrer" className="text-[#F1EEE2] font-semibold hover:underline">
            WhatsApp: {WHATSAPP_DISPLAY}
          </a>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            <a href="/aplikasi-rental-alat-camping/" className="text-[#DBD5C1] hover:text-[#F1EEE2] hover:underline">
              Aplikasi Rental Alat Camping
            </a>
            <a href="/blog/" className="text-[#DBD5C1] hover:text-[#F1EEE2] hover:underline">
              Tips Rental Alat Kamping
            </a>
            <a
              href={INSTAGRAM_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[#DBD5C1] hover:text-[#F1EEE2] hover:underline"
            >
              <InstagramIcon className="w-3.5 h-3.5" />
              @sewalogdotcom
            </a>
            <a
              href={TIKTOK_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="TikTok Sewalog"
              className="inline-flex items-center gap-1.5 text-[#DBD5C1] hover:text-[#F1EEE2] hover:underline"
            >
              <TikTokIcon className="w-3.5 h-3.5" />
              @sewalogdotcom
            </a>
          </div>
          <div className="flex items-center gap-4 text-[11px]">
            <a href="/syarat/" className="text-[#DBD5C1] hover:text-[#F1EEE2] hover:underline">
              Syarat &amp; Ketentuan
            </a>
            <a href="/privasi/" className="text-[#DBD5C1] hover:text-[#F1EEE2] hover:underline">
              Kebijakan Privasi
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
