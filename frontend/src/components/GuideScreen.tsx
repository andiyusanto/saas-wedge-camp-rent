import { useEffect, type ReactNode } from 'react';
import { BookOpen, MessageCircle } from 'lucide-react';
import { getWhatsAppShareUrl } from '../utils/formatters';
import { peekPendingGuideScroll, clearPendingGuideScroll } from '../lib/guideNavigation';
import { SHOW_TOKO_ONLINE_TAB } from './Navbar';
import {
  LateFeeIllustration,
  PackageDaysIllustration,
  DurationModeIllustration,
  TieredPriceIllustration,
  ReadinessIllustration,
  RescheduleVsExtendIllustration,
  InstallDeviceIllustration,
} from './guideIllustrations';

// Panduan pemakaian in-app, mengikuti alur fitur nyata di Sewalog. Jaga tetap
// sinkron kalau alur di tab lain berubah (label tombol, urutan langkah, dsb).

// Nomor dari VITE_SUPPORT_WHATSAPP_NUMBER (lihat frontend/.env.example) —
// sama dengan nomor di OnlineStoreScreen.tsx dan landing/src/lib/whatsapp.ts,
// satu nomor support Sewalog yang sama dipakai di tiga tempat.
const SEWALOG_SUPPORT_WHATSAPP = import.meta.env.VITE_SUPPORT_WHATSAPP_NUMBER ?? '62xxxxxxxxxx';
const PRINTER_VIDEO_GUIDE_URL = 'https://sewalog.com/panduan/printer-bluetooth/';

function Ui({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block bg-[#F1EEE2] border border-[#DBD5C1] rounded-md px-1.5 py-0.5 font-mono text-[11px] text-[#26302B] whitespace-nowrap">
      {children}
    </span>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="border-l-4 border-[#A65C2A] bg-[#FBF3EA] rounded-r-lg p-3 text-xs text-[#26302B] leading-relaxed">
      {children}
    </div>
  );
}

function FieldsTable({ rows }: { rows: { label: string; desc: ReactNode }[] }) {
  return (
    <table className="w-full text-left border-collapse text-xs">
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className="border-b border-[#E6E1D2] align-top last:border-0">
            <td className="py-2 pr-3 font-bold w-32 shrink-0 text-[#26302B]">{r.label}</td>
            <td className="py-2 text-[#6E6853] leading-relaxed">{r.desc}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-2 my-1">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2.5">
          <span className="shrink-0 w-5 h-5 rounded-full bg-[#2B4739] text-[#FBFAF4] font-mono text-[10px] font-bold flex items-center justify-center mt-0.5">
            {i + 1}
          </span>
          <span className="text-xs text-[#26302B] leading-relaxed">{item}</span>
        </li>
      ))}
    </ol>
  );
}

function StatusLegend({ items }: { items: { label: string; sub: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-2 my-1">
      {items.map((s) => (
        <div key={s.label} className="flex items-center gap-2 rounded-lg border border-[#DBD5C1] bg-white px-2.5 py-1.5">
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${s.color}`} />
          <span className="text-xs font-bold text-[#26302B]">{s.label}</span>
          <span className="text-[11px] text-[#6E6853]">— {s.sub}</span>
        </div>
      ))}
    </div>
  );
}

interface SectionProps {
  id: string;
  num: string;
  title: string;
  kicker?: string;
  children: ReactNode;
}

function Section({ id, num, title, kicker, children }: SectionProps) {
  return (
    <section id={id} className="bg-[#FBFAF4] border border-[#DBD5C1] rounded-2xl shadow-sm p-5">
      <h3 className="text-base font-bold text-[#26302B] flex items-baseline gap-2">
        <span className="text-[#A65C2A] font-mono text-sm">{num}</span>
        {title}
      </h3>
      {kicker && <p className="text-xs text-[#6E6853] mt-1 mb-3">{kicker}</p>}
      <div className="space-y-3">{children}</div>
    </section>
  );
}

// Navbar (Navbar.tsx) adalah satu-satunya <header> sticky di halaman ini
// (logo+tombol + baris tab, keduanya ikut sticky sebagai satu blok) —
// tingginya beda signifikan antara HP (baris tab bisa wrap/scroll) dan
// desktop, jadi offset scroll TIDAK BOLEH angka tetap (class scroll-mt-*
// lama cuma menebak satu angka, ketinggalan di satu ukuran layar). Ukur
// tinggi sungguhan header lewat getBoundingClientRect() tiap kali diklik
// (permintaan Andi) — dipakai bareng TOC maupun link rujukan di dalam
// teks (SectionLink di bawah), supaya dua-duanya konsisten.
function scrollToGuideSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const header = document.querySelector('header');
  const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
  const top = target.getBoundingClientRect().top + window.scrollY - headerBottom - 12;
  window.scrollTo({ top, behavior: 'smooth' });
}

// Link rujukan di dalam teks ("...lihat bagian 3") — sebelumnya cuma
// teks polos tidak bisa diklik. Pakai handler scroll yang sama dengan
// TOC (scrollToGuideSection) supaya offset header dihormati di sini
// juga, bukan cuma dari daftar isi di atas.
function SectionLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a
      href={`#${id}`}
      onClick={(e) => {
        e.preventDefault();
        scrollToGuideSection(id);
      }}
      className="text-[#2B4739] font-semibold underline decoration-[#2B4739]/40 hover:decoration-[#2B4739] underline-offset-2"
    >
      {children}
    </a>
  );
}

// ID section SENGAJA deskriptif, tidak terikat ke angka tampilan (num) --
// urutan/nomor bisa berubah lagi di masa depan (seperti sinkronisasi 11 Nov
// 2026 ini) tanpa perlu ganti id, jadi SectionLink di bawah tidak ikut rusak.
// Urutan di sini WAJIB sama dengan urutan tab Navbar (lihat Navbar.tsx):
// Kalender, Transaksi Aktif, Katalog, Riwayat, Kelola Usaha, Etalase &
// Pesanan Online, Langganan, Panduan -- Setup/Catat Transaksi/Pasang di
// Layar Utama bukan tab, ditaruh di posisi yang logis mengajarkan alurnya.
const TOC: { id: string; num: string; title: string }[] = [
  { id: 'g-faq', num: '0', title: 'Pertanyaan yang sering ditanya' },
  { id: 'g-setup', num: '1', title: 'Masuk & Setup Usaha' },
  { id: 'g-pasang', num: '1b', title: 'Pasang Sewalog di Layar Utama' },
  { id: 'g-kalender', num: '2', title: 'Kalender Ketersediaan' },
  { id: 'g-transaksi-aktif', num: '3', title: 'Transaksi Aktif' },
  { id: 'g-cetak-thermal', num: '3b', title: 'Cetak Struk ke Printer Thermal' },
  { id: 'g-catat', num: '4', title: 'Catat Transaksi Sewa' },
  { id: 'g-pelanggan', num: '4b', title: 'Pelanggan' },
  { id: 'g-katalog', num: '5', title: 'Katalog & Stok Alat' },
  { id: 'g-riwayat', num: '6', title: 'Riwayat Transaksi' },
  { id: 'g-pengeluaran', num: '6b', title: 'Catat Pengeluaran' },
  { id: 'g-kelola-usaha', num: '7', title: 'Kelola Usaha' },
  { id: 'g-etalase', num: '8', title: 'Etalase & Pesanan Online' },
  { id: 'g-pesanan', num: '8b', title: 'Pesanan Online' },
  { id: 'g-notifikasi', num: '8c', title: 'Notifikasi Pesanan Online' },
  // Tab-nya sendiri disembunyikan dari Navbar sejak 2 Nov 2026 (lihat
  // SHOW_TOKO_ONLINE_TAB, Navbar.tsx) — entri TOC & Section-nya ikut
  // disembunyikan di bawah (filter saat render), bukan dihapus, supaya
  // konsisten: tidak ada gunanya mengiklankan Panduan untuk tab yang
  // tidak bisa diakses sama sekali. Ditaruh sebagai "8d" (bukan "9") --
  // 10 Nov 2026 Navbar menaruh tab ini berdekatan dengan Etalase, dan "9"
  // sekarang dipakai Langganan supaya urutan Panduan sinkron dengan Navbar.
  { id: 'g-toko', num: '8d', title: 'Toko Online' },
  { id: 'g-langganan', num: '9', title: 'Langganan' },
  { id: 'g-langganan-hadiah', num: '9a', title: 'Hadiah' },
  { id: 'g-langganan-referral', num: '9b', title: 'Ajak Rental Lain' },
  { id: 'g-langganan-ulasan', num: '9c', title: 'Ulasan untuk Sewalog' },
  { id: 'g-catatan', num: 'A', title: 'Catatan Penting' },
];

export function GuideScreen({ businessName }: { businessName: string }) {
  const feedbackMessage = `Halo Sewalog, saya dari usaha "${businessName}" mau kasih masukan/keluhan soal aplikasi:\n\n`;
  const feedbackUrl = getWhatsAppShareUrl(SEWALOG_SUPPORT_WHATSAPP, feedbackMessage);

  // Dipicu dari tombol "Lihat panduan" di kartu Notifikasi (TrackingScreen.tsx)
  // lewat requestGuideScroll -- tunggu satu frame supaya section-nya sudah
  // ter-render dulu sebelum discroll.
  useEffect(() => {
    const pending = peekPendingGuideScroll();
    if (!pending) return;
    // Baru dihapus SAAT benar-benar discroll (bukan di awal efek) supaya
    // double-invoke StrictMode tidak saling menghabiskan nilainya -- lihat
    // catatan di guideNavigation.ts.
    const t = setTimeout(() => {
      clearPendingGuideScroll();
      scrollToGuideSection(pending);
    }, 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="w-9 h-9 rounded-xl bg-[#E8EFEA] text-[#2B4739] flex items-center justify-center shrink-0">
          <BookOpen className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-[#26302B]">Panduan Penggunaan</h2>
          <p className="text-xs text-[#6E6853]">Cara pakai Sewalog dari awal sampai transaksi selesai.</p>
        </div>
      </div>

      <div className="bg-white border border-[#DBD5C1] rounded-2xl p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
          {TOC.filter((t) => t.id !== 'g-toko' || SHOW_TOKO_ONLINE_TAB).map((t) => (
            <a
              key={t.id}
              href={`#${t.id}`}
              onClick={(e) => {
                e.preventDefault();
                scrollToGuideSection(t.id);
              }}
              className="text-xs font-semibold text-[#26302B] hover:text-[#2B4739] hover:underline py-0.5"
            >
              <span className="font-mono text-[#A65C2A] mr-1.5">{t.num}</span>
              {t.title}
            </a>
          ))}
        </div>
      </div>

      <Section id="g-faq" num="0" title="Pertanyaan yang sering ditanya" kicker="Jawaban singkat untuk pertanyaan yang paling sering muncul.">
        <p className="font-bold text-xs">Bagaimana melihat transaksi yang belum diambil atau sedang disewa?</p>
        <Steps
          items={[
            <>Buka tab <Ui>Transaksi Aktif</Ui>.</>,
            <>Tekan filter <Ui>Siap Diambil</Ui> untuk transaksi yang belum diambil pelanggan, atau filter{' '}
              <Ui>Sedang Disewa</Ui> untuk yang sudah diambil dan masih berjalan.</>,
            <>Angka di dalam kurung pada tiap filter menunjukkan jumlah transaksinya.</>,
          ]}
        />
        <p className="text-xs">
          Selengkapnya di <SectionLink id="g-transaksi-aktif">bagian 3, Transaksi Aktif</SectionLink>.
        </p>

        <p className="font-bold text-xs mt-3">Pelanggan mau ganti/tambah alat sebelum diambil?</p>
        <Steps
          items={[
            <>Cari transaksinya di tab <Ui>Transaksi Aktif</Ui> — statusnya harus masih <Ui>Siap Diambil</Ui>.</>,
            <>Tekan tombol <Ui>Ubah Alat</Ui> di kartu transaksi itu.</>,
            <>Tambah, kurangi jumlah, atau hapus alat. Minimal satu alat harus tetap tersisa.</>,
            <>Tekan <Ui>Simpan</Ui>, lalu <Ui>Kirim Rincian Baru via WA</Ui> ke pelanggan.</>,
          ]}
        />
        <p className="text-xs">
          Selengkapnya di <SectionLink id="g-transaksi-aktif">bagian 3, Transaksi Aktif</SectionLink>.
        </p>

        <p className="font-bold text-xs mt-3">Pelanggan mau melunasi sisa pembayaran?</p>
        <Steps
          items={[
            <>Cari transaksinya di tab <Ui>Transaksi Aktif</Ui>.</>,
            <>Tekan <Ui>Catat Pembayaran</Ui>, lalu pakai tombol cepat <Ui>Lunasi sisa</Ui> atau isi nominalnya sendiri.</>,
            <>Kalau pelanggan baru mau bayar tepat saat ambil atau kembalikan barang, centang <Ui>Lunasi sekarang</Ui>{' '}
              di dialog <Ui>Tandai Barang Diambil</Ui> atau <Ui>Proses Pengembalian</Ui> — tidak perlu buka{' '}
              <Ui>Catat Pembayaran</Ui> terpisah.</>,
          ]}
        />
        <p className="text-xs">
          Selengkapnya di <SectionLink id="g-transaksi-aktif">bagian 3, Transaksi Aktif</SectionLink>, bagian Pelunasan.
        </p>

        <p className="font-bold text-xs mt-3">Cara mencatat penjualan tanpa sewa (mis. refill gas)?</p>
        <Steps
          items={[
            <>Tekan <Ui>Jual Barang</Ui> di bagian atas layar — tombol ini cuma muncul kalau usahamu sudah punya
              minimal satu Barang Jual yang aktif.</>,
            <>Cari barang atau jasa yang mau dijual, atur jumlahnya, lalu pilih cara bayar.</>,
            <>Belum ada di daftar? Tambahkan dulu lewat <Ui>Katalog &amp; Stok Alat</Ui>, bagian Barang Jual — kalau
              barangnya tidak punya stok (misalnya jasa cuci), centang <Ui>Jasa (tanpa stok)</Ui> saat menambahkannya.</>,
          ]}
        />
        <p className="text-xs">
          Selengkapnya di <SectionLink id="g-katalog">bagian 5, Katalog &amp; Stok Alat</SectionLink>.
        </p>

        <p className="font-bold text-xs mt-3">Cara mengetik harga dan nominal uang?</p>
        <Steps
          items={[
            <>Ketik angkanya langsung, boleh pakai titik pemisah ribuan — misalnya ketik "25.000", otomatis
              terformat sambil mengetik dan tersimpan sebagai angka yang benar (25000).</>,
            <>Kalau nominal yang kamu ketik kecil (1–999), muncul peringatan kecil menanyakan apakah maksudnya
              angka itu dikali seribu — ini cuma pengingat, tidak menghalangi kamu menyimpan nominal itu kalau
              memang benar segitu.</>,
          ]}
        />

        <p className="font-bold text-xs mt-3">Kenapa denda telat Rp0?</p>
        <Steps
          items={[
            <>Buka kartu transaksinya di <Ui>Transaksi Aktif</Ui> — di bawah <Ui>Perkiraan denda telat saat ini</Ui>{' '}
              selalu ada keterangan singkat kenapa.</>,
            <>Kalau keterangannya soal tarif hari lanjutan alat itu Rp0, isi tarifnya di <Ui>Katalog &amp; Stok
              Alat</Ui> — atau pakai kartu <Ui>Skema Sewa Kamu</Ui> di Kelola Usaha, yang punya tombol untuk mengisi
              otomatis tarif lewat paket ke semua alat sekaligus.</>,
            <>Kalau keterangannya bilang usaha ini diatur mode <Ui>Tanpa denda</Ui>, dendanya memang sengaja Rp0 —
              ganti <Ui>Cara Hitung Denda Telat</Ui> di Kelola Usaha kalau mau diaktifkan lagi.</>,
          ]}
        />
        <p className="text-xs">
          Selengkapnya di <SectionLink id="g-transaksi-aktif">bagian 3, Transaksi Aktif</SectionLink>, bagian Cara
          dihitung denda keterlambatan.
        </p>

        <p className="font-bold text-xs mt-3">Cara mengatur sewa per hari, per malam, atau paket?</p>
        <Steps
          items={[
            <>Buka <Ui>Kelola Usaha</Ui>, lalu cari kartu <Ui>Skema Sewa Kamu</Ui> di bagian paling atas.</>,
            <>Pilih salah satu: Per hari, Per malam, atau Paket N hari — lalu tekan <Ui>Simpan Skema</Ui>.</>,
          ]}
        />
        <Note>Kartu ini hanya terlihat dan bisa diatur oleh pemilik usaha.</Note>
        <p className="text-xs">
          Selengkapnya di <SectionLink id="g-kelola-usaha">bagian 7, Kelola Usaha</SectionLink>.
        </p>

        <p className="font-bold text-xs mt-3">Kenapa nomor transaksi ada yang loncat?</p>
        <p className="text-xs">
          Nomor transaksi dihitung dari tanggal transaksi itu DICATAT + urutannya pada hari itu — bukan nomor urut
          seluruh usaha. Contoh: <Ui>SWL-20261220-12</Ui> berarti transaksi ke-12 yang dicatat pada 20 Desember
          2026. Transaksi yang dibatalkan tetap memegang nomornya sendiri, tidak dipakai ulang — jadi loncatan nomor
          biasanya cuma berarti ada transaksi lain di antaranya yang sudah dibatalkan.
        </p>
        <p className="text-xs">
          Riwayat Transaksi (<SectionLink id="g-riwayat">bagian 6</SectionLink>) secara default menyembunyikan
          transaksi Dibatalkan, dan memfilter tanggal berdasarkan <Ui>Mulai Sewa</Ui> — kalau mau mencari transaksi
          lewat tanggal dia DICATAT (misalnya mencocokkan ke kas hari ini), centang <Ui>Tampilkan dibatalkan</Ui>{' '}
          dan ganti <Ui>Berdasarkan</Ui> ke <Ui>Tanggal dicatat</Ui>.
        </p>
      </Section>

      <Section id="g-setup" num="1" title="Masuk & Setup Usaha" kicker="Langkah pertama saat pertama kali membuka Sewalog.">
        <p>
          Daftar dengan email &amp; password lewat tombol <Ui>Belum punya akun? Daftar</Ui> di halaman login, atau masuk
          langsung kalau sudah punya akun. Sesi login tersimpan di browser sampai kamu menekan tombol keluar (ikon
          pintu) di pojok kanan atas navbar.
        </p>
        <p>
          Lupa password? Tekan <Ui>Lupa Password?</Ui> di halaman login, isi email, lalu tekan <Ui>Kirim Link</Ui>.
          Cek inbox (termasuk folder spam) untuk link reset. Belum masuk dalam 5 menit? Pastikan emailnya sama
          dengan yang dipakai saat daftar, tekan <Ui>Kirim Ulang</Ui>, atau hubungi kami via WhatsApp lewat tautan di
          layar yang sama. Tombol <Ui>Kirim Ulang</Ui> ini (sama juga untuk kirim ulang email konfirmasi saat daftar)
          nonaktif selama 60 detik setelah email terkirim — hitungan mundurnya tampil di tombolnya sendiri, dan
          tetap berjalan walau halaman di-refresh. Klik link resetnya untuk masuk ke layar <Ui>Buat Password Baru</Ui>, isi password baru,
          dan langsung masuk memakainya. Berlaku sama untuk pemilik maupun karyawan — password itu urusan akun login,
          bukan peran usaha. Ikon mata di kolom password (Masuk, Daftar, dan Buat Password Baru) menampilkan
          sementara ketikan password kalau ditekan.
        </p>
        <p>
          Akun baru tanpa usaha akan diarahkan ke <Ui>Setup Usaha</Ui> — isi nama usaha, nama pemilik, dan nomor
          telepon, lalu <Ui>Simpan &amp; Lanjut</Ui>. Setelah itu langsung masuk ke Kalender Ketersediaan — kosong
          sampai alatnya diisi lewat tab <Ui>Katalog &amp; Stok Alat</Ui> (<SectionLink id="g-katalog">bagian 5</SectionLink>). Kalau alatnya banyak, lebih cepat
          lewat <Ui>Impor dari Excel</Ui> daripada mengetik satu per satu — lihat <SectionLink id="g-katalog">bagian 5</SectionLink>.
        </p>
        <Note>
          Kalau kamu membuka Sewalog lewat link undangan dari usaha lain (lihat <SectionLink id="g-kelola-usaha">bagian 7</SectionLink>), kamu akan diarahkan ke
          layar <Ui>Undangan Bergabung</Ui> alih-alih Setup Usaha — pilih <Ui>Gabung Sekarang</Ui> untuk masuk ke usaha
          yang mengundang, atau <Ui>Lewati</Ui> kalau memang mau bikin usaha sendiri. Satu akun hanya bisa terhubung
          ke satu usaha — kalau akunmu sudah terhubung ke usaha lain, pakai email lain untuk menerima undangan ini.
        </Note>
        <Note>
          Data usaha (nama, nama pemilik, no. telepon, dan toleransi telat sebelum kena denda) bisa diubah kapan saja
          lewat bagian <Ui>Info Usaha</Ui> di tab <Ui>Kelola Usaha</Ui> (lihat <SectionLink id="g-kelola-usaha">bagian 7</SectionLink>) — cuma terlihat dan bisa
          diakses oleh pemilik.
        </Note>
      </Section>

      <Section
        id="g-pasang"
        num="1b"
        title="Pasang Sewalog di Layar Utama"
        kicker="Sekali dipasang, Sewalog dibuka seperti aplikasi — bukan lewat browser setiap kali, dan notifikasi (bagian 8c) di iPhone butuh ini dulu."
      >
        <InstallDeviceIllustration />
        <p className="text-xs text-[#26302B] leading-relaxed">
          Android/laptop bisa juga lewat tombol <Ui>Pasang Aplikasi</Ui> di navbar (ikon unduh di dekat tombol Keluar)
          — tombol itu otomatis hilang kalau Sewalog sudah terpasang, atau kalau browsernya tidak mendukung instal.
        </p>
        <Note>
          Di iPhone/iPad, notifikasi Pesanan Online (<SectionLink id="g-notifikasi">bagian 8c</SectionLink>) baru bisa
          aktif SETELAH langkah "Tambah ke Layar Utama" di atas — browser Safari biasa (belum dipasang) tidak
          mendukung notifikasi web sama sekali.
        </Note>
      </Section>

      <Section id="g-kalender" num="2" title="Kalender Ketersediaan" kicker="Layar utama — ringkasan stok tiap alat untuk beberapa hari ke depan.">
        <p>Setiap alat ditampilkan sebagai satu baris dengan strip status harian, bukan grid kalender bulanan penuh:</p>
        <StatusLegend
          items={[
            { label: 'Tersedia', sub: 'stok masih cukup', color: 'bg-[#2B4739]' },
            { label: 'Sisa sedikit', sub: 'mendekati habis', color: 'bg-[#A65C2A]' },
            { label: 'Habis', sub: 'stok penuh terpakai', color: 'bg-[#A8412E]' },
          ]}
        />
        <p>
          Tekan tombol <Ui>+ Sewa Alat Ini</Ui> di bawah kartu alat untuk langsung membuka form <Ui>Catat Transaksi</Ui>{' '}
          dengan alat dan tanggal yang sedang dilihat sudah terisi otomatis. Ketersediaan dihitung langsung dari
          transaksi aktif — tidak ada jadwal tersimpan terpisah yang perlu disinkronkan manual.
        </p>
        <Note>
          Alat yang sedang disewa (status <Ui>Sedang Disewa</Ui>) memblokir stok sampai tanggal kembali yang
          dijadwalkan — tanggal SETELAH itu tetap tersedia untuk booking baru. Tapi kalau sudah lewat tanggal kembali
          dan belum ditandai <Ui>Kembalikan</Ui>, alat itu terkunci untuk booking baru tanpa batas waktu sampai kamu
          memproses pengembaliannya lewat <Ui>Proses Pengembalian</Ui> (<SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>) — jadi kalau Kalender menunjukkan alat
          "Habis" padahal menurutmu sudah waktunya kembali, cek dulu Transaksi Aktif, mungkin ada transaksi yang
          belum ditutup. Alat yang sedang dalam kondisi ini ditandai label <Ui>Telat, N unit terkunci sampai
          dikembalikan</Ui> di kartunya (N = total unit yang terkunci, nama penyewa menyusul setelah tanda "·") —
          tekan labelnya untuk langsung membuka Transaksi Aktif dengan filter <Ui>Terlambat</Ui> sudah aktif. Segera
          tekan <Ui>Proses Pengembalian</Ui> begitu alatnya benar-benar kembali supaya stoknya cepat terbuka lagi
          untuk pelanggan lain.
        </Note>
        <Note>
          Kalau sudah punya <Ui>Paket</Ui> aktif di Katalog, muncul grup <Ui>Paket</Ui> di atas daftar alat — sisa per
          hari dihitung dari sisa komponen paling sedikit (bukan stok terpisah). Sama seperti alat, ada tombol{' '}
          <Ui>+ Sewa Paket Ini</Ui> untuk langsung membuka Catat Transaksi dengan isi paket sudah terpilih otomatis.
          Kalau hari tertentu sisa sedikit/habis, muncul keterangan kecil "Terbatas: [nama alat]" — alat itu yang
          jumlahnya paling mepet, jadi penyebab paketnya tidak bisa dipesan lebih banyak. Grup ini bisa dilipat, dan
          status lipatnya diingat di perangkat itu saja. Paket yang salah satu alatnya dinonaktifkan tidak ditampilkan
          sama sekali, sama seperti di Catat Transaksi/Etalase. Ada juga chip filter <Ui>📦 Paket</Ui> (sesudah{' '}
          <Ui>Semua</Ui>) kalau mau lihat daftar paket saja — kotak <Ui>Cari alat atau paket</Ui> ikut mencari nama
          paket juga.
        </Note>
      </Section>

      <Section id="g-transaksi-aktif" num="3" title="Transaksi Aktif" kicker="Daftar transaksi yang masih berjalan — dari belum diambil sampai selesai dikembalikan.">
        <p>
          Empat kartu ringkasan di atas, urut dari kiri: <Ui>Transaksi Aktif</Ui> (angka besar = seluruh transaksi
          yang masih berjalan, sama persis filter <Ui>Semua</Ui>, dengan dua baris kecil "N disewa" dan "N siap
          diambil" di bawahnya), <Ui>Sewa Terlambat</Ui>/<Ui>Belum Kembali</Ui>, <Ui>Tunggakan Denda</Ui>, dan{' '}
          <Ui>Jaminan Ditahan</Ui> paling akhir. Tekan filter di bawahnya untuk melihat transaksi per status,
          misalnya <Ui>Siap Diambil</Ui> (belum diambil pelanggan) atau <Ui>Sedang Disewa</Ui> (sudah diambil,
          masih berjalan).
        </p>
        <Note>
          Jaminan untuk transaksi <Ui>Siap Diambil</Ui> belum sungguhan diterima. Barang dan identitasnya belum
          diserahkan pelanggan. Jadi tampilannya netral, "Rencana saat ambil", bukan "Ditahan" — dan belum ikut
          dihitung di kartu <Ui>Jaminan Ditahan</Ui>. Tampilannya baru berubah jadi "Ditahan" setelah dikonfirmasi
          lewat dialog <Ui>Tandai Barang Diambil</Ui>.
        </Note>
        <Note>
          Kalau jenis jaminannya <Ui>Uang</Ui>, nominalnya ikut tampil — di kartu transaksi ini, di dialog{' '}
          <Ui>Proses Pengembalian</Ui>, dan di struk WA/Nota/PDF/struk thermal/Bagikan Nota. Kolom nominalnya
          berubah merah kalau kosong atau Rp0, sebagai pengingat untuk mengisinya.
        </Note>

        <p className="font-bold text-xs mt-2">Cara memproses satu transaksi dari ambil sampai kembali</p>
        <Steps
          items={[
            <>
              Saat pelanggan mengambil barang, tekan <Ui>Tandai Barang Diambil</Ui>. Muncul dialog pengingat jaminan —
              centang dulu sebelum lanjut. Di dialog ini kamu juga bisa ganti jenis jaminan kalau pelanggan membawa
              yang beda. Contoh: pelanggan membawa SIM, padahal rencananya KTP. Kalau transaksinya belum punya
              jaminan sama sekali, pilih jenisnya di sini.
            </>,
            <>
              Saat barang dikembalikan, tekan <Ui>Proses Pengembalian</Ui>. Kalkulator denda keterlambatan langsung
              menyarankan nominalnya sesuai tanggal jatuh tempo, dan jaminan bisa dilepas dari layar yang sama.
            </>,
            <>
              Kalau alatnya rusak atau hilang, tekan <Ui>Tambah Denda</Ui> kapan saja sebelum transaksi selesai.
              Denda ini terpisah dari denda keterlambatan — keduanya bisa muncul bersamaan dalam satu transaksi.
            </>,
          ]}
        />
        <Note>
          Dialog <Ui>Tandai Barang Diambil</Ui> juga punya tombol opsional untuk memotret atau memilih foto penyewa.
          Cukup foto wajah atau setengah badan, sebagai bukti siapa yang membawa barang kalau nanti ada sengketa
          jaminan. <strong>Jangan foto KTP atau dokumen identitas apa pun</strong> — Sewalog tidak menyimpan itu.
          Kalau fotonya gagal diunggah, misalnya karena koneksi lambat, transaksi tetap bisa dilanjutkan tanpa foto.
          Foto yang sudah ada sebelumnya tidak hilang kalau kamu tidak memilih foto baru.
        </Note>
        <Note>
          Lupa memotret saat barang diambil? Kartu transaksi yang masih berjalan di <Ui>Transaksi Aktif</Ui> selalu
          punya tombol <Ui>+ Tambah foto penyewa</Ui> atau <Ui>Ganti foto</Ui>. Pemilik dan karyawan boleh
          memakainya kapan saja, tidak harus tepat saat barang diambil. Foto lama yang diganti tidak bisa
          dikembalikan lagi.
        </Note>
        <Note>
          Denda keterlambatan dan denda kerusakan/kehilangan sengaja ditampilkan sebagai dua angka terpisah, tidak
          digabung. Pemilik usaha bisa langsung tahu penyebabnya tanpa membuka rincian lebih dulu.
        </Note>

        <p className="font-bold text-xs mt-2">Cara dihitung denda keterlambatan</p>
        <p>
          Tarif denda keterlambatan mengikuti harga per hari alatnya (<SectionLink id="g-katalog">bagian 5</SectionLink>),
          bukan cuma tarif hari pertama. Kalau alatmu punya harga per hari yang lebih murah untuk sewa lama, telat
          dihitung pakai tarif hari berikutnya sesuai pola itu. Contoh: sewa 2 hari lalu telat 1 hari — dendanya pakai
          tarif hari ke-3 alat itu, bukan tarif hari ke-1. Alat dengan harga tetap (tidak bertingkat) dihitung seperti
          biasa, tidak berubah. Dendanya dihitung per alat, rinciannya tampil di layar <Ui>Proses Pengembalian</Ui>.
          Denda baru mulai dihitung setelah lewat toleransi telat (<SectionLink id="g-setup">bagian 1</SectionLink>).
          Nominalnya tetap bisa diubah manual sebelum disimpan.
        </p>
        <LateFeeIllustration />
        <Note>
          Di layar <Ui>Proses Pengembalian</Ui>, saran denda keterlambatan bisa ditekan <Ui>Bebaskan denda</Ui>.
          Contoh: pelanggan sudah mengabari telat duluan. Nominalnya jadi Rp0, lalu alasan harus diisi — ada 3 pilihan
          cepat atau bisa tulis sendiri. Masih bisa dibatalkan sebelum disimpan, kembali ke saran semula. Denda
          kerusakan/kehilangan tidak ikut terpengaruh oleh pembebasan ini. Pembebasan tercatat di kartu Riwayat
          ("Denda telat dibebaskan (Rp X) — alasan") dan kolom <Ui>Denda Dibebaskan</Ui> di Laporan — tidak muncul
          di struk atau Nota yang dilihat pelanggan.
        </Note>
        <Note>
          Kalau <Ui>Perkiraan denda telat saat ini</Ui> menunjukkan Rp0 padahal transaksinya sudah lewat batas, ada
          keterangan singkat di bawahnya yang menjelaskan kenapa. Contoh: "Cara Hitung Denda Telat diatur Tanpa denda
          otomatis", "Tarif lewat paket alat ini Rp0 (diatur saat transaksi dicatat)", atau "Nominal Rp/jam belum
          diisi". Keterangan ini dibaca dari pengaturan yang berlaku saat transaksi itu dicatat, bukan pengaturan
          yang berlaku sekarang — supaya tidak membingungkan kalau pengaturannya sudah berubah sejak itu.
        </Note>
        <Note>
          Untuk transaksi dengan lebih dari satu alat, denda kerusakan/kehilangan bisa ditautkan ke alat tertentu —
          pilih dari dropdown di <Ui>Tambah Denda</Ui> atau di layar <Ui>Proses Pengembalian</Ui>. Nama alatnya lalu
          ikut tampil di rincian denda, struk WA, dan Nota Sewa. Untuk transaksi dengan satu alat, penautan ini
          otomatis, tidak perlu dipilih manual.
        </Note>
        <Note>
          Batas waktu pengembalian dihitung dari jam <Ui>Tandai Barang Diambil</Ui> ditekan — jam pengambilan barang
          yang sungguhan, muncul sebagai baris "Diambil: ..." di kartu transaksi. Bukan dari jam transaksi pertama
          kali dicatat. Jadi untuk transaksi yang dipesan duluan lalu baru diambil beberapa hari kemudian, toleransi
          telat tetap dihitung dari jam ambil yang benar, bukan jam pesan.
        </Note>
        <Note>
          Kamu boleh menekan <Ui>Tandai Barang Diambil</Ui> sebelum tanggal <Ui>Mulai Sewa</Ui>, misalnya kalau
          pelanggan ambil lebih awal. Stok malam tambahan itu ikut dicek otomatis, sama seperti transaksi biasa.
          Kalau muncul pesan <em>"Alat ... tidak cukup pada ..."</em>, artinya alat itu sudah dipakai transaksi lain
          pada malam tersebut. Transaksinya tetap berstatus <Ui>Siap Diambil</Ui>, tidak ada yang berubah atau
          hilang — coba lagi nanti, atau tanyakan ke pelanggan apakah bisa ambil di tanggal Mulai Sewa aslinya.
        </Note>

        <p className="font-bold text-xs mt-2">Cara mengubah tanggal ambil atau kembali</p>
        <p>
          Tekan <Ui>Ubah Jadwal</Ui> kalau transaksinya masih <Ui>Siap Diambil</Ui> — tanggal ambil dan kembali
          boleh berubah dua-duanya. Tekan <Ui>Perpanjang</Ui> kalau transaksinya <Ui>Sedang Disewa</Ui> — hanya
          tanggal kembali yang bisa dimajukan. Dua tombol ini ada di tiap kartu transaksi. Stok tanggal baru dicek
          otomatis. Kalau jumlah harinya berubah, total harga dihitung ulang dari tarif alat saat transaksi ini
          dibuat (bukan harga katalog sekarang) — tetap bisa diubah manual kalau perlu. <Ui>Perpanjang</Ui> otomatis
          menggeser batas telat, jadi pelanggan yang minta tambah hari sebelum terlambat tidak kena denda. Kalau
          pelanggan sedang berdiskon, total barunya ikut dipotong persen yang sama dengan saat transaksi ini dibuat
          — bukan jenis pelanggan yang berlaku sekarang, kalau sudah diubah belakangan.
        </p>
        <RescheduleVsExtendIllustration />
        <Note>
          Pemilik usaha bisa atur <Ui>Ubah Jadwal paling lambat H-berapa</Ui> di Kelola Usaha. Ini cuma peringatan,
          bukan penolakan. Mengubah jadwal setelah batas ini lewat tetap bisa dilakukan, baik oleh pemilik maupun
          karyawan — asal kolom <Ui>Alasan perubahan</Ui> diisi. Aturan ini tidak berlaku untuk <Ui>Perpanjang</Ui>,
          karena barangnya sudah diambil. Semua perubahan tercatat di <Ui>Riwayat Perubahan Jadwal</Ui> pada kartu
          transaksi, lengkap dengan siapa, kapan, dan alasannya. Ada juga tombol <Ui>Kirim Jadwal Baru via WA</Ui>{' '}
          untuk mengabari pelanggan.
        </Note>

        <p className="font-bold text-xs mt-2">Pelanggan mau ganti atau tambah alat sebelum diambil?</p>
        <p>
          Tekan <Ui>Ubah Alat</Ui>. Tombol ini muncul untuk transaksi <Ui>Siap Diambil</Ui>, dan juga untuk{' '}
          <Ui>Sedang Disewa</Ui> kalau barangnya diambil lebih awal (hari ini belum melewati tanggal Mulai Sewa) —
          tanggalnya tidak ikut berubah di sini. Pakai untuk menambah, mengurangi jumlah, atau menghapus alat
          sebelum/sesaat setelah barang diambil.
          Alat yang sudah ada tetap pakai harga saat transaksi dibuat, alat baru pakai harga katalog sekarang, dan
          stoknya dicek ulang otomatis. Minimal satu alat harus tetap tersisa — kalau mau membatalkan seluruh
          pesanan, pakai tombol <Ui>Batalkan</Ui> sebagai gantinya. Semua perubahan tercatat di{' '}
          <Ui>Riwayat Ubah Alat</Ui>, lalu ada tombol <Ui>Kirim Rincian Baru via WA</Ui> untuk mengabari pelanggan.
        </p>
        <Note>
          Transaksi berisi paket (<SectionLink id="g-katalog">bagian 5</SectionLink>) tampil terkelompok di{' '}
          <Ui>Ubah Alat</Ui>, di bawah judul "Paket X". Selama tidak disentuh, paketnya tetap tampil sebagai satu
          kelompok. Kalau kamu mengubah jumlah atau menghapus salah satu baris komponennya, kelompok itu dilepas —
          sisa barisnya ikut lepas juga, bukan cuma baris yang diubah. Harga baris lain yang tidak disentuh tetap
          sama, tidak ikut berubah. Alat baru yang ditambah lewat <Ui>Ubah Alat</Ui> tidak pernah ikut jadi bagian
          paket.
        </Note>
        <Note>
          Di <Ui>Ubah Alat</Ui> ada kotak <Ui>Cari alat</Ui> dan <Ui>Cari barang jual</Ui> (yang kedua cuma muncul
          kalau barang jualnya lebih dari 5 jenis). Alat atau barang yang sudah dicentang tetap kelihatan walau
          tidak cocok dengan kata kuncinya. Menekan Enter di kotak cari ini tidak akan menutup atau menyimpan
          formnya secara tidak sengaja.
        </Note>

        <p className="font-bold text-xs mt-2">Cara mencetak atau mengirim nota</p>
        <p>
          Tombol <Ui>Cetak Nota</Ui> di tiap kartu transaksi membuka versi nota yang bisa langsung dicetak atau
          disimpan sebagai PDF lewat dialog print browser — pilih tujuan "Simpan sebagai PDF", tidak perlu aplikasi
          tambahan. Di jendela yang sama ada juga tombol <Ui>Cetak Struk</Ui> untuk printer struk kecil (thermal) —
          lihat <SectionLink id="g-cetak-thermal">bagian 3b</SectionLink>.
        </p>
        <Note>
          Struk WA dan Nota Sewa untuk transaksi berisi paket menampilkan "Paket X ×N" sebagai satu baris ringkas,
          dengan rincian alat penyusunnya di bawahnya — bukan daftar alat lepas tanpa pengelompokan.
        </Note>

        <p className="font-bold text-xs mt-2">Kalau ada biaya tambahan di luar harga sewa</p>
        <p>
          Tekan <Ui>+ Biaya lain</Ui> di kartu transaksi, atau isi langsung di <Ui>Catat Transaksi</Ui> maupun
          dialog <Ui>Proses Pengembalian</Ui>. Dipakai untuk biaya seperti <Ui>Ongkir antar</Ui>,{' '}
          <Ui>Ongkir jemput</Ui>, atau nama bebas lewat <Ui>Lainnya</Ui>. Nominalnya bebas, maksimal 5 baris per
          transaksi. Biaya ini terpisah dari harga sewa — <Ui>Ubah Jadwal</Ui>, <Ui>Perpanjang</Ui>,{' '}
          <Ui>Ubah Alat</Ui>, dan diskon pelanggan tidak pernah menyentuhnya. Tapi tetap ikut dijumlahkan ke{' '}
          <Ui>Sisa Tagihan</Ui> dan ke struk.
        </p>
        <Note>
          Hapus biaya lain boleh dilakukan pemilik maupun karyawan selama transaksinya belum{' '}
          <Ui>Selesai</Ui>/<Ui>Dibatalkan</Ui>. Setelah itu, cuma pemilik usaha yang bisa menghapusnya — sama
          seperti aturan membatalkan transaksi yang sudah tertutup, lihat bagian Batalkan di bawah.
        </Note>

        <p className="font-bold text-xs mt-2">Pelanggan mau melunasi sisa pembayaran?</p>
        <p>
          <Ui>Sisa Tagihan</Ui> di tiap kartu menghitung sewa + barang jual + denda + biaya lain, dikurangi yang
          sudah dibayar. Kalau hasilnya negatif, artinya pelanggan bayar lebih dari seharusnya — misalnya setelah{' '}
          <Ui>Ubah Alat</Ui> mengurangi total padahal pelanggan sudah bayar. Kondisi ini tampil sebagai{' '}
          <Ui>Lebih Bayar</Ui>, bukan "LUNAS", supaya tidak lupa dikembalikan atau dikoreksi.
        </p>
        <Steps
          items={[
            <>
              Tekan <Ui>Catat Pembayaran</Ui> di kartu transaksi — tombol ini muncul kalau sisanya belum 0. Isi
              nominalnya (ada tombol cepat <Ui>Lunasi sisa</Ui>), cara bayar, dan catatan opsional. Pemilik dan
              karyawan bisa memakai tombol ini.
            </>,
            <>
              Atau, kalau pelanggan baru mau bayar tepat saat ambil atau kembalikan barang, centang{' '}
              <Ui>Lunasi sekarang</Ui> langsung di dialog <Ui>Tandai Barang Diambil</Ui> (sisanya baru dari sewa
              dan barang jual, denda belum ada) atau di dialog <Ui>Proses Pengembalian</Ui> setelah dendanya diisi
              (sisanya sudah termasuk denda) — tidak perlu buka <Ui>Catat Pembayaran</Ui> terpisah.
            </>,
          ]}
        />
        <Note>
          Pembayaran tidak bisa melebihi sisa tagihan — sistem akan menolaknya. Riwayat pembayaran, termasuk DP awal,
          bisa dilihat di Nota (tombol <Ui>Cetak Nota</Ui>) bersama status LUNAS/Sisa/Lebih Bayar.
        </Note>
        <Note>
          Kalau transaksi ini berasal dari Pesanan Online yang memilih <Ui>Rencana Bayar</Ui> (<SectionLink id="g-etalase">bagian 8</SectionLink>),
          cara bayar di dialog pembayaran manapun otomatis terisi sesuai rencana itu. Tetap bisa diganti kalau
          pelanggan akhirnya bayar dengan cara lain.
        </Note>

        <p className="font-bold text-xs mt-2">Kalau pelanggan mau batalkan transaksi</p>
        <p>
          Tidak ada hapus permanen transaksi di Sewalog. Tombol <Ui>Batalkan</Ui> cuma mengubah status — riwayatnya
          tetap ada, lengkap dengan siapa, kapan, dan alasannya. Transaksi bisa dibatalkan kapan saja sebelum
          selesai, dan jaminan yang ditahan otomatis dilepas begitu dibatalkan. Karyawan bisa membatalkan transaksi{' '}
          <Ui>Siap Diambil</Ui>/<Ui>Sedang Disewa</Ui> seperti biasa. <strong>Pemilik usaha</strong> juga bisa
          membatalkan transaksi yang sudah <Ui>Selesai</Ui>/<Ui>Terlambat</Ui> — lewat{' '}
          <Ui>Riwayat Transaksi</Ui> (<SectionLink id="g-riwayat">bagian 6</SectionLink>), untuk kasus salah input.
          Alasan harus diisi khusus untuk pembatalan jenis ini.
        </p>
        <Note>
          Membatalkan transaksi yang sudah ada pembayarannya tidak menghapus pembayaran itu. Setelah dibatalkan,
          dialognya menawarkan 3 pilihan: <Ui>Kembalikan semua</Ui> (pemilik usaha), <Ui>Kembalikan sebagian</Ui>{' '}
          (pemilik usaha, sisanya otomatis dianggap hangus), atau <Ui>DP hangus</Ui> (pemilik dan karyawan
          sama-sama bisa, alasan harus diisi). Boleh juga ditutup tanpa memutuskan dulu lewat tombol "Lewati" — bisa
          diselesaikan belakangan dari <Ui>Riwayat Transaksi</Ui>, lewat tombol <Ui>Selesaikan</Ui>. Kalau belum
          diselesaikan sama sekali, uangnya tetap terhitung diterima di Laporan — tidak dianggap hangus diam-diam.
        </Note>

        <p className="font-bold text-xs mt-2">Cara mengingatkan pelanggan lewat WhatsApp</p>
        <p>
          Dua tombol pengingat muncul di kartu transaksi, hanya kalau nomor WA penyewanya terisi. Tombol{' '}
          <Ui>Ingatkan via WA</Ui> (merah) muncul untuk transaksi yang sudah <strong>Terlambat</strong>. Menekannya
          membuka pratinjau pesan, dengan centang <Ui>Sertakan perkiraan denda</Ui> (aktif secara default —
          disembunyikan kalau usahamu pakai mode <Ui>Tanpa denda</Ui>, atau kalau perkiraan dendanya memang Rp0).
          Tombol <Ui>Buka WhatsApp</Ui> lalu membuka chat dengan pesan yang sudah terisi. Tombol{' '}
          <Ui>Ingatkan Jadwal Kembali</Ui> (putih) muncul untuk transaksi <strong>Sedang Disewa</strong> yang batas
          kembalinya hari ini atau besok — isinya cuma pengingat jadwal, tanpa menyebut denda sama sekali.
        </p>
        <Note>
          Sewalog tidak bisa memastikan pesan WA ini benar-benar terkirim — tidak ada cara memeriksa itu dari luar
          WhatsApp. Begitu tombol <Ui>Buka WhatsApp</Ui> ditekan, kartu transaksi mencatat baris kecil "WA pengingat
          dibuka {'{'}waktu{'}'} oleh {'{'}nama{'}'}", bukan "terkirim" — supaya tim tahu siapa yang sudah
          menghubungi pelanggan, tanpa mengklaim lebih dari yang sebenarnya diketahui. Riwayat lengkap, kalau sudah
          diingatkan lebih dari sekali, bisa dilipat atau dibuka di bawah baris itu.
        </Note>
      </Section>

      <Section
        id="g-cetak-thermal"
        num="3b"
        title="Cetak Struk ke Printer Thermal"
        kicker="Bisa dari HP Android atau laptop. iPhone belum bisa ke printer Bluetooth."
      >
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#DBD5C1]">
              <th className="py-1.5 pr-2 font-bold text-[#26302B]">Perangkat</th>
              <th className="py-1.5 pr-2 font-bold text-[#26302B]">Bisa?</th>
              <th className="py-1.5 font-bold text-[#26302B]">Cara</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-[#E6E1D2]">
              <td className="py-1.5 pr-2 text-[#26302B]">Android + printer Bluetooth</td>
              <td className="py-1.5 pr-2 text-[#2B4739] font-bold">Bisa</td>
              <td className="py-1.5 text-[#6E6853]">Lewat aplikasi bantu RawBT</td>
            </tr>
            <tr className="border-b border-[#E6E1D2]">
              <td className="py-1.5 pr-2 text-[#26302B]">Laptop + USB</td>
              <td className="py-1.5 pr-2 text-[#2B4739] font-bold">Bisa</td>
              <td className="py-1.5 text-[#6E6853]">Cetak lewat browser + driver printer</td>
            </tr>
            <tr className="border-b border-[#E6E1D2]">
              <td className="py-1.5 pr-2 text-[#26302B]">iPhone + Bluetooth</td>
              <td className="py-1.5 pr-2 text-sewa-danger font-bold">Tidak bisa</td>
              <td className="py-1.5 text-[#6E6853]">Tekan <Ui>Bagikan Nota</Ui> (gambar), bukan Nota/PDF</td>
            </tr>
            <tr>
              <td className="py-1.5 pr-2 text-[#26302B]">iPhone + printer Wi-Fi (AirPrint)</td>
              <td className="py-1.5 pr-2 text-[#2B4739] font-bold">Bisa</td>
              <td className="py-1.5 text-[#6E6853]">Cetak lewat browser</td>
            </tr>
          </tbody>
        </table>

        <p className="font-bold text-xs mt-2">Siapkan sekali di tombol Cetak Struk (Nota) atau kartu Printer Struk di Kelola Usaha</p>
        <Steps
          items={[
            <>
              Pilih cara printer tersambung: <Ui>Bluetooth ke HP</Ui>, <Ui>Kabel USB ke laptop</Ui>, atau{' '}
              <Ui>Tidak punya printer</Ui>.
            </>,
            <>
              Khusus Bluetooth di Android: pasang aplikasi bantu <Ui>RawBT</Ui> (gratis, sekali saja), sambungkan
              printer lewat Pengaturan Bluetooth HP (PIN biasanya 0000/1234).
            </>,
            <>
              Beri izin RawBT: Pengaturan HP → Aplikasi → RawBT → Izin → <Ui>Perangkat di sekitar</Ui> (Nearby
              devices) → Izinkan. Kalau printer tetap tidak muncul di RawBT, izinkan juga <Ui>Lokasi</Ui>.
            </>,
            <>
              Buka RawBT → <Ui>Tambahkan printer</Ui> → Bluetooth → pilih nama printer → tekan{' '}
              <Ui>Tambahkan Printer</Ui>. Nama printer muncul dan dicentang (bukan tertulis "tidak terpilih") →
              kembali ke Sewalog.
            </>,
            <>
              Pilih ukuran kertas: <Ui>Kecil 58 mm</Ui> (paling umum) atau <Ui>Besar 80 mm</Ui> — ukur lebar gulungan
              kertas kalau tidak yakin.
            </>,
            <>
              Kalau usahamu sudah punya logo (diunggah di Kelola Usaha), centang <Ui>Cetak logo di struk</Ui> untuk
              melihat pratinjau hitam-putihnya dulu sebelum dicetak — lihat catatan di bawah.
            </>,
            <>
              Tekan <Ui>Cetak Tes</Ui> — RawBT terbuka, pilih printer, lalu tekan Cetak (bisa tertulis "Mengafdruk").
              Kalau kertas keluar, tekan <Ui>Ya</Ui>, lalu <Ui>Simpan</Ui>.
            </>,
          ]}
        />
        <Note>
          <strong>Logo di struk (opsional, bawaan MATI).</strong> Centang <Ui>Cetak logo di struk</Ui> di langkah
          pemilihan ukuran kertas untuk mencetak logo usahamu di bagian atas setiap struk thermal. Logo diubah
          otomatis jadi hitam-putih (bintik-bintik/dithering) karena printer thermal cuma bisa mencetak hitam-putih —
          pratinjau di wizard menunjukkan persis hasil cetaknya. <strong>Logo sederhana dengan warna kontras tinggi
          paling bagus</strong>; logo berwarna/gradasi halus bisa jadi bercak kalau dicetak. Pengaturan ini PER
          PERANGKAT (sama seperti ukuran kertas/jenis sambungan) — centang ulang di tiap HP/laptop yang dipakai
          mencetak. Kalau logo gagal dimuat (internet lambat/terputus saat mencetak), struk tetap tercetak seperti
          biasa TANPA logo, tidak ada pesan error yang mengganggu. Alamat dan nomor WhatsApp usaha (diisi di Kelola
          Usaha) ikut tercetak di bawah nama usaha kalau keduanya diisi — kosongkan salah satu atau keduanya di Kelola
          Usaha kalau tidak ingin muncul di struk.
        </Note>
        <p className="text-xs">
          <a
            href={PRINTER_VIDEO_GUIDE_URL}
            target="_blank"
            rel="noopener"
            className="underline hover:text-[#2B4739] font-semibold"
          >
            Tonton video cara pasang (1 menit)
          </a>
        </p>
        <Note>
          Pengaturan printer disimpan di tiap perangkat (HP/laptop itu sendiri), bukan ke akun — kalau usahamu dipakai
          di beberapa HP, tiap HP perlu disiapkan sendiri-sendiri sekali. Teks kecil <Ui>Printer: ... · Ubah</Ui> di
          bawah tombol <Ui>Cetak Struk</Ui> membuka ulang wizard ini kapan saja.
        </Note>
        <Note>
          HP Huawei tanpa Google Play (hanya AppGallery): belum ada kepastian RawBT tersedia di sana — kalau tidak
          ditemukan, cetak lewat Bluetooth belum didukung di HP tersebut untuk sekarang, pakai kirim struk lewat WA
          atau simpan PDF.
        </Note>
        <Note>
          <strong>Bagikan Nota (gambar).</strong> Di jendela Nota, tombol <Ui>Bagikan Nota</Ui> (di samping Nota/PDF
          dan Cetak Struk) membuat GAMBAR nota (format .png) langsung di HP, lalu membuka menu Bagikan bawaan
          (WhatsApp dan lainnya) — pelanggan lebih mudah membaca gambar dibanding file PDF atau teks struk WA biasa.
          Khusus iPhone yang sudah memasang aplikasi ini di layar utama ("Pasang Aplikasi"): dialog cetak iOS TIDAK
          pernah muncul sama sekali kalau dibuka dari aplikasi yang terpasang (batasan Apple, bukan error) — jendela
          Nota otomatis memberi tahu ini dan menjadikan <Ui>Bagikan Nota</Ui> tombol utama. Kalau menu Bagikan tidak
          muncul (HP/browser lama), gambar otomatis terunduh ke galeri/folder Unduhan sebagai gantinya. Tidak ada
          yang diunggah ke server — gambarnya dibuat langsung di HP.
        </Note>

        <p className="font-bold text-xs mt-2">Masalah umum</p>
        <FieldsTable
          rows={[
            { label: 'Kertas kosong', desc: 'Cek sisi kertas — gosok dengan kuku, sisi yang menghitam adalah sisi cetak, mungkin gulungannya terbalik.' },
            { label: 'Tulisan terpotong', desc: 'Ukuran kertas yang dipilih salah — ubah lewat teks "Printer: ... · Ubah" ke 58 mm atau 80 mm sesuai printer.' },
            { label: 'Printer tidak muncul', desc: 'Paling sering karena RawBT belum diberi izin "Perangkat di sekitar" (Pengaturan HP → Aplikasi → RawBT → Izin) — baru cek sudah dipasangkan (paired) di Bluetooth HP, lalu ditambahkan+dicentang di dalam RawBT.' },
            { label: 'Huruf aneh di struk', desc: 'Biasanya normal setelah dicoba ulang — struk sudah otomatis memakai huruf standar, bukan huruf khusus.' },
            { label: 'RawBT tidak terbuka', desc: 'Pastikan RawBT sudah terpasang (lihat langkah di atas) — tanpa RawBT terpasang, tombol Cetak Struk tidak bisa meneruskan ke printer Bluetooth.' },
          ]}
        />
      </Section>

      <Section id="g-catat" num="4" title="Catat Transaksi Sewa" kicker="Form input cepat, dipakai sambil melayani pelanggan yang menunggu.">
        <p className="font-bold text-xs">Cara mencatat transaksi baru</p>
        <Steps
          items={[
            <>Tekan <Ui>Catat Transaksi</Ui> di navbar — tombol ini selalu terlihat, tidak perlu pindah tab dulu.</>,
            <>
              Ketik nama penyewa. Kalau pelanggan ini pernah sewa sebelumnya, daftar saran pelanggan lama muncul
              otomatis — dicari dari nama, HP, atau alamat, jadi kamu bisa ketik salah satu yang paling diingat.
              Tiap saran menampilkan HP dan alamat sekaligus, supaya mudah dibedakan kalau ada nama yang sama. Pilih
              salah satu untuk langsung mengisi HP dan Alamat, atau lanjut ketik biasa untuk pelanggan baru.
            </>,
            <>
              Isi nomor WhatsApp penyewa, kalau belum otomatis terisi. Opsional: tekan{' '}
              <Ui>Foto Wajah / Setengah Badan</Ui> untuk ambil foto singkat penyewa dari kamera.
            </>,
            <>
              Cari alat lewat kotak pencarian (nama, varian, ukuran, atau warna) kalau katalogmu sudah banyak, lalu
              centang satu atau lebih alat — bisa lebih dari satu alat dalam satu transaksi. Varian, ukuran, atau
              warna alat, kalau diisi, ditampilkan di bawah nama alat supaya tidak salah pilih antar varian yang
              mirip. Foto kecil alat/paket/barang jual (kalau ada) ikut tampil di samping nama — tekan fotonya untuk
              memperbesar, supaya lebih cepat mengenali alat yang namanya mirip.
            </>,
            <>
              Pilih <Ui>Mulai Sewa</Ui> dan <Ui>Tanggal Kembali</Ui>. Total harga terhitung otomatis, termasuk harga
              per hari kalau alatnya punya tarif lebih murah untuk sewa lama (lihat{' '}
              <SectionLink id="g-katalog">bagian 5</SectionLink>).
            </>,
            <>
              Pilih jenis jaminan: KTP, SIM, STNK, Paspor, Uang, atau Lainnya. Kalau pilih <Ui>Uang</Ui>, jumlah
              depositnya harus diisi lebih dari Rp0 — kalau dikosongkan, sistem menolaknya. Jenis jaminan lain tidak
              wajib isi jumlah. Lalu tekan <Ui>Simpan &amp; Terbitkan Nota</Ui>.
            </>,
          ]}
        />
        <Note>
          Memilih pelanggan lama dari daftar saran menautkan transaksi baru ke data pelanggan yang sama — bukan
          membuat baris baru. Muncul catatan kecil "Pernah sewa Nx" sebagai konfirmasi. Kalau salah satu field
          diedit manual setelah memilih, pilihan itu otomatis dilepas dan dianggap pelanggan baru saat disimpan.
        </Note>
        <Note>
          Kalau muncul pesan <em>"Alat ... tidak cukup pada ... (sisa 0, diminta N)"</em> saat Simpan, artinya stok
          alat itu baru saja habis diambil kasir lain, tepat sebelum kamu — bukan kesalahan input kamu. Transaksi
          ini sengaja tidak tersimpan sama sekali, bukan tersimpan separuh, supaya stok tidak pernah dobel-dipesan.
          Kurangi jumlah alatnya, pilih tanggal lain, atau cek Kalender Ketersediaan (<SectionLink id="g-kalender">bagian 2</SectionLink>) dulu, sebelum
          coba Simpan lagi.
        </Note>
        <Note>
          Untuk transaksi yang langsung <Ui>Sedang Disewa</Ui> (ambil hari ini, bukan dipesan dulu) dan kamu tidak
          pilih jaminan sama sekali, muncul kotak centang tambahan "Konfirmasi: tidak ada jaminan untuk transaksi
          ini" — wajib dicentang sebelum bisa disimpan, supaya tidak kelupaan.
        </Note>

        <p className="font-bold text-xs mt-2">Cara mengisi jaminan dan foto penyewa dengan aman</p>
        <p>
          Catatan Identitas Jaminan bersifat opsional, dan cukup berisi jenis dan nama saja. Contoh: "KTP a.n. Budi".
          <strong> Jangan tulis nomor KTP, SIM, atau dokumen lain</strong> — Sewalog tidak pernah menyimpan nomor
          identitas semacam itu.
        </p>
        <p>
          Foto penyewa juga sengaja bukan foto KTP atau dokumen — cukup wajah atau setengah badan, sebagai bukti
          siapa yang mengambil barang kalau ada sengketa jaminan nanti, tanpa menyimpan data sensitif seperti NIK.
          Foto ini muncul sebagai foto bulat kecil di samping nama pelanggan, pada kartu transaksi di{' '}
          <SectionLink id="g-transaksi-aktif">Transaksi Aktif (bagian 3)</SectionLink>.
        </p>

        <p className="font-bold text-xs mt-2">Cara menambahkan catatan ke transaksi</p>
        <p>
          Kolom <Ui>Catatan transaksi</Ui> (opsional, maksimal 500 karakter) dipakai untuk keterangan bebas —
          misalnya warna/ukuran spesifik yang diminta pelanggan. Ikut tampil di struk WA dan Nota. Bisa diisi saat{' '}
          <Ui>Catat Transaksi</Ui>, atau diubah belakangan lewat tombol <Ui>+ Catatan</Ui>/<Ui>Ubah</Ui> di kartu
          transaksi, <SectionLink id="g-transaksi-aktif">Transaksi Aktif (bagian 3)</SectionLink>.
        </p>

        <p className="font-bold text-xs mt-2">Cara mengirim atau mencetak struk setelah transaksi tersimpan</p>
        <p>
          Struk transaksi bisa langsung dikirim ke pelanggan lewat tombol <Ui>Kirim Struk WA</Ui> di{' '}
          <SectionLink id="g-transaksi-aktif">Transaksi Aktif (bagian 3)</SectionLink> — tidak perlu mengetik ulang
          rincian secara manual. Ada juga tombol <Ui>Cetak Nota</Ui> di sebelahnya untuk versi cetak atau PDF
          (lihat <SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>).
        </p>
        <Note>
          Struk dan Nota juga mencantumkan baris <Ui>Dicatat: {'{tanggal, jam}'}</Ui> — jam transaksi itu sungguhan
          disimpan ke sistem, berguna untuk mencocokkan dengan rekaman CCTV kalau suatu saat perlu. Baris waktu yang
          sama sekarang juga tampil di struk penjualan (<SectionLink id="g-katalog">bagian 5</SectionLink>).
        </Note>

        <p className="font-bold text-xs mt-2">Kalau usahamu punya paket atau barang jual</p>
        <p>
          Kalau punya paket (<SectionLink id="g-katalog">bagian 5</SectionLink>), bagian <Ui>Pilih Paket</Ui>{' '}
          muncul di atas daftar alat satuan. Centang paketnya, atur jumlahnya, dan kamu tetap bisa menambah alat
          lain di luar paket itu lewat daftar alat biasa di bawahnya — dua baris terpisah kalau alatnya sama, karena
          harganya memang beda. Tidak butuh salah satu komponen paket? Kurangi atau hapus barisnya di rincian paket
          sebelum Simpan — muncul info "Isi paket diubah", dan harga paketnya berkurang persis sebesar porsi alat
          yang dikurangi atau dihapus itu. Komponen lain tetap harga semula. Punya lebih dari 5 paket? Kotak{' '}
          <Ui>Cari paket</Ui> muncul otomatis — bisa cari lewat nama paketnya, atau lewat nama salah satu alat di
          dalamnya. Contoh: ketik "tenda" untuk menemukan paket yang salah satu isinya tenda. Paket yang sudah
          dicentang tetap kelihatan walau tidak cocok kata kunci, supaya tidak hilang dari pandangan sebelum Simpan.
        </p>
        <p>
          Kalau punya Barang Jual (<SectionLink id="g-katalog">bagian 5</SectionLink>), bagian lipat{' '}
          <Ui>Tambahan: barang jual</Ui> muncul di bagian bawah form. Harganya flat, tidak tergantung jumlah hari
          sewa, dan langsung dijumlahkan ke Total Harga. Stoknya otomatis berkurang saat Simpan, dan kembali
          otomatis kalau transaksi ini dibatalkan nanti. Lebih dari 5 barang jual? Kotak <Ui>Cari barang jual</Ui>{' '}
          muncul otomatis, aturannya sama seperti kotak Cari Paket — barang yang sudah dipilih tetap kelihatan walau
          tidak cocok kata kunci.
        </p>

        <p className="font-bold text-xs mt-2">Kalau pelanggan mengambil barang lebih awal dari Mulai Sewa</p>
        <p>
          <Ui>Mulai Sewa</Ui> dan <Ui>Diambil</Ui> bukan hal yang sama. <Ui>Mulai Sewa</Ui> adalah tanggal masa sewa
          mulai dihitung, dan dipakai untuk harga serta denda telat. Kalau barangnya sungguhan diambil lebih awal
          dari itu — contoh: malam sebelumnya, untuk toleransi perjalanan — tanggal dan jam pengambilan sungguhan
          muncul sebagai baris terpisah "Diambil: ..." di kartu transaksi, struk, dan Nota. Malam pengambilan itu
          sendiri tetap gratis, tidak menambah hari sewa, tapi stoknya otomatis ikut terkunci sejak malam itu juga,
          supaya tidak dobel-dipesan.
        </p>
        <p>
          Kalau <Ui>Mulai Sewa</Ui> dipilih di masa depan (bukan hari ini), muncul kotak centang{' '}
          <Ui>Alat diambil sekarang</Ui>. Centang ini kalau pelanggan sungguhan membawa barangnya sekarang juga,
          bukan nanti di tanggal Mulai Sewa. Transaksinya langsung berstatus <Ui>Sedang Disewa</Ui>, sama seperti
          walk-in biasa — jaminan dan <Ui>Lunasi Sekarang</Ui> ikut muncul, dan stoknya langsung terkunci mulai hari
          ini. Kotak ini hanya bisa dipakai kalau Mulai Sewa maksimal <strong>2 hari</strong> dari hari ini. Lebih
          dari itu, catat dulu sebagai pesanan biasa, lalu tekan <Ui>Tandai Barang Diambil</Ui> belakangan di{' '}
          <SectionLink id="g-transaksi-aktif">Transaksi Aktif (bagian 3)</SectionLink>. Kalau tepat di batas 2 hari,
          muncul teks kecil "Stok terkunci mulai hari ini" sebagai pengingat.
        </p>

        <p className="font-bold text-xs mt-2">Cara dihitung lama sewa dan tanggal kembali</p>
        <p>
          Cara tanggal ambil dan kembali dihitung jadi "berapa hari" tergantung pengaturan{' '}
          <Ui>Cara Hitung Durasi Sewa</Ui> di <SectionLink id="g-kelola-usaha">Kelola Usaha (bagian 7)</SectionLink>.
          Defaultnya <strong>per malam</strong>: ambil Sabtu, kembali Minggu dihitung 1 hari, dan tanggal ambil
          dengan kembali tidak boleh sama. Kalau usahamu pakai <strong>per hari kalender</strong>, tanggal ambil dan
          kembali boleh sama (dihitung 1 hari), dan Sabtu ke Minggu jadi 2 hari.
        </p>
        <p>
          Begitu Minimal atau Maksimal hari (<SectionLink id="g-kelola-usaha">bagian 7</SectionLink>) diisi,
          tanggal kembali terisi otomatis saat tanggal mulai dipilih — tidak perlu menghitung sendiri. Kalau
          keduanya diisi, tanggal kembali otomatis mengisi ke Minimal dulu, lalu masih bisa diubah manual sampai
          Maksimal. Kalau cuma Maksimal yang diisi, tanggal kembali otomatis mengisi ke Maksimal.
        </p>

        <p className="font-bold text-xs mt-2">Kalau pelanggan punya diskon Member/Mitra, atau ditandai Waspada</p>
        <p>
          Kalau pelanggan yang dipilih punya jenis (lihat <SectionLink id="g-pelanggan">bagian 4b</SectionLink>),
          misalnya "Member", tanda "Member -10%" muncul otomatis dan diskonnya langsung mengurangi Total Tagihan
          Sewa. Centang ini bisa dilepas kalau mau membatalkan diskon untuk transaksi ini saja. Pelanggan yang
          ditandai <Ui>Waspada</Ui> menampilkan banner peringatan beserta catatannya — ini cuma peringatan, bukan
          penghalang, transaksinya tetap bisa dilanjutkan.
        </p>

        <p className="font-bold text-xs mt-2">Cara membaca rincian harga sebelum Simpan</p>
        <p>
          Sebelum Simpan, muncul rincian per baris — alat, paket, barang jual, diskon — tepat di atas kotak{' '}
          <Ui>Total Tagihan Sewa</Ui>. Jumlahnya selalu persis sama dengan Total, sudah termasuk pembulatan alokasi
          harga paket dan diskon. Kalau rinciannya lebih dari 3 baris, di HP cuma 3 baris pertama yang tampil,
          ditambah tombol <Ui>Lihat rincian (+N lainnya)</Ui> — di layar lebar, semua baris langsung tampil tanpa
          tombol. Baris paket bisa ditekan untuk melihat atau menyembunyikan rincian komponennya. Di bawah kotak
          Total ada juga baris ringkas lama sewa dan rentang tanggal. Contoh: "1 hari · 13-12-2026 – 14-12-2026".
          Kalau tidak ada alat, paket, atau barang jual yang dipilih sama sekali, bagian rincian ini tidak muncul.
        </p>

        <p className="font-bold text-xs mt-2">Kalau form ditutup sebelum Simpan (Draf)</p>
        <p>
          Isian form disimpan otomatis di <strong>perangkat ini</strong>, bukan dikirim ke server, begitu kamu mulai
          mengisi. Kalau formnya ditutup tanpa menekan Simpan — misalnya karena pelanggan masih mempertimbangkan
          alat lain — isiannya tidak hilang. Tombol <Ui>Draf (N)</Ui> muncul di navbar begitu ada draf tersimpan.
          Buka untuk melihat daftarnya (nama, jumlah alat, total sementara, kapan dibuat), lalu tekan{' '}
          <Ui>Lanjutkan</Ui> untuk membuka draf itu lagi persis seperti terakhir diisi, atau <Ui>Hapus</Ui> satu per
          satu. Maksimal 10 draf per usaha — draf paling lama otomatis dibuang kalau sudah penuh. Draf juga
          kedaluwarsa sendiri setelah 3 hari.
        </p>
        <Note>
          <strong>Draf belum mengunci stok alat.</strong> Ketersediaan tetap baru dicek saat tombol Simpan ditekan,
          sama seperti biasa. Saat draf dilanjutkan, alat, paket, atau barang jual yang sudah dinonaktifkan sejak
          draf dibuat otomatis dibuang dari draf itu (muncul info), dan harganya dihitung ulang dari harga katalog
          saat ini, bukan harga lama yang tersimpan di draf. Kalau tanggalnya sudah lewat, harus dipilih ulang. Foto
          pelanggan tidak ikut tersimpan di draf — perlu diambil ulang kalau diperlukan.
        </Note>
        <Note>
          Di HP (layar sempit), muncul bar ringkas "🛒 N alat · M paket · Rp total" menempel di atas form, begitu
          ada alat, paket, atau barang jual yang dipilih — ketuk untuk langsung digulir ke bagian pilih alat. Logout
          menghapus semua draf di perangkat ini, termasuk milik usaha lain kalau perangkatnya dipakai gantian —
          supaya data pelanggan tetap aman di HP yang dipakai bersama.
        </Note>

        <p className="font-bold text-xs mt-2">Cara melunasi DP sebagian atau sekaligus</p>
        <p>
          Kolom <Ui>Uang muka / dibayar sekarang</Ui> dan <Ui>Cara Bayar DP</Ui> bersifat opsional — isi kalau
          pelanggan sudah bayar sebagian atau lunas saat transaksi dicatat. Di bawahnya ada tombol cepat:{' '}
          <Ui>Bayar lunas (Rp X)</Ui> kalau kolomnya belum diisi sama sekali (langsung menyamakan DP dengan Total
          Harga saat ini), atau <Ui>Samakan dengan total (Rp X)</Ui> kalau sudah ada isian tapi belum pas. Kedua
          tombol ini menampilkan nominal Total Harga yang berlaku saat itu, bukan angka tetap, jadi tetap benar
          walau alat yang dipilih berubah setelahnya. Begitu nominalnya sudah pas, tombolnya berubah jadi teks{' '}
          <Ui>✓ Lunas</Ui>.
        </p>
        <Note>
          DP tidak boleh melebihi Total Harga — kalau dipaksakan, Simpan akan ditolak. Kalau Total Harga berubah
          setelah DP disamakan, misalnya karena alat ditambah atau dikurangi, muncul peringatan sesuai arahnya:
          "Total berubah, DP belum menutup total" kalau DP jadi kurang, atau "Dibayar melebihi total. Samakan
          dengan total dulu." kalau DP jadi lebih. Tekan tombolnya lagi untuk menyamakan ke nilai yang baru. Sisa
          tagihannya nanti dilunasi lewat <Ui>Catat Pembayaran</Ui> di{' '}
          <SectionLink id="g-transaksi-aktif">Transaksi Aktif (bagian 3)</SectionLink>, bagian Pelunasan.
        </Note>
      </Section>

      <Section id="g-pelanggan" num="4b" title="Pelanggan" kicker="Daftar pelanggan, label Member/Mitra/Waspada, dan diskon otomatis.">
        <p>
          Daftar semua pelanggan yang pernah tercatat di <SectionLink id="g-catat">Catat Transaksi</SectionLink> —
          nama, WA, label, jumlah sewa tahun ini, dan kapan terakhir sewa. Bisa dicari lewat nama/WA dan difilter per
          label. Owner dan karyawan sama-sama bisa melihat dan memberi label — total belanja (Rp) cuma terlihat owner.
        </p>
        <Steps
          items={[
            <>Tekan salah satu pelanggan untuk membuka detailnya — ubah nama/WA/alamat, pilih <Ui>Jenis Pelanggan</Ui> (kalau sudah diatur di Kelola Usaha, lihat di bawah), centang <Ui>Waspada</Ui> kalau perlu ditandai, dan tulis catatan bebas.</>,
            <>Tekan <Ui>Lihat riwayat transaksi</Ui> untuk melihat semua transaksi pelanggan ini — ada tombol Nota di tiap baris untuk cetak ulang.</>,
          ]}
        />
        <Note>
          Kalau mengetik alamat untuk pelanggan LAMA (bukan baru) saat <Ui>Catat Transaksi</Ui>, alamat itu otomatis
          ikut tersimpan ke data pelanggannya di sini — tidak perlu dibuka manual lagi lewat halaman Pelanggan.
          Mengosongkan kolom alamat di form Catat Transaksi TIDAK menghapus alamat lama yang sudah tersimpan.
        </Note>
        <p className="font-bold text-xs mt-2">Jenis Pelanggan (Member/Mitra) &amp; Diskon</p>
        <p>
          Diatur di Kelola Usaha (<SectionLink id="g-kelola-usaha">bagian 7</SectionLink>, owner-only) — mis.
          "Member" 10% atau "Mitra" 15%, maksimal 5 jenis. Satu pelanggan maksimal satu jenis. Diskon HANYA memotong
          total sewa alat/paket — TIDAK untuk denda keterlambatan, denda kerusakan/kehilangan, atau Barang Jual
          (kecuali toggle "Diskon juga untuk barang jual" diaktifkan saat membuat jenisnya). Bisa juga diisi
          "Maksimal potongan Rp" — diskon tidak akan pernah memotong lebih dari nominal itu, berapa pun persennya,
          berguna untuk transaksi besar yang persennya jadi kebesaran kalau dibiarkan tanpa batas.
        </p>
        <Note>
          Label <Ui>Waspada</Ui> tidak ada hubungannya dengan jenis diskon — keduanya independen, boleh dipasang
          bersamaan (mis. Mitra yang juga ditandai bermasalah). Label ini cuma terlihat oleh usahamu sendiri, tidak
          pernah dibagikan ke rental lain.
        </Note>
        <Note>
          Menaikkan label ke Member/Mitra secara otomatis (mis. setelah belanja Rp200rb atau 4x sewa setahun) BELUM
          ada — angkanya sudah ditampilkan di layar ini, pemberian label tetap manual oleh owner/karyawan.
        </Note>
        <p className="font-bold text-xs mt-2">Voucher Pelanggan Setia</p>
        <p>
          Diatur di Kelola Usaha (<SectionLink id="g-kelola-usaha">bagian 7</SectionLink>, owner-only, kartu{' '}
          <Ui>Voucher Pelanggan Setia</Ui>, default MATI) — pelanggan yang tercatat (bukan "Pembeli umum") otomatis
          mendapat satu voucher setiap kelipatan sewa tertentu (mis. tiap 5x sewa). Bentuknya bisa nominal tetap,
          persen, atau persen dengan batas maksimal — bisa diatur minimal nilai transaksi agar voucher berlaku.
          Progres menuju voucher berikutnya dan daftar voucher yang sudah didapat tampil di halaman detail pelanggan
          ini. Voucher tersedia muncul sebagai checkbox "Voucher tersedia, terapkan?" saat <SectionLink id="g-catat">
          Catat Transaksi</SectionLink> — maksimal satu voucher per transaksi. Kalau usahamu tidak mengaktifkan
          "gabung dengan diskon member", dan pelanggan punya keduanya, Sewalog otomatis memakai yang nilainya lebih
          besar (bisa diubah manual lewat checkbox).
        </p>
        <Note>
          Voucher hanya dihitung mulai saat fitur ini diaktifkan — transaksi sebelum itu tidak ikut dihitung mundur.
          Membatalkan transaksi yang memakai voucher mengembalikan vouchernya supaya bisa dipakai lagi di transaksi
          lain.
        </Note>
        <Note>
          Mengubah setelan Voucher Setia (bentuk/nilai/batas maksimal) tidak otomatis mengubah voucher yang sudah
          terbit — voucher yang belum dipakai tetap memakai nilai lama, kecuali owner mencentang "Perbarui juga N
          voucher yang belum dipakai ke setelan baru" saat menyimpan. Checkbox ini selalu tampil kalau voucher
          aktif, tapi baru bisa dicentang setelah ada perubahan setelan dan memang ada voucher yang belum dipakai —
          kalau belum, keterangan singkat di bawahnya menjelaskan kenapa. Voucher yang sudah dipakai atau dicabut
          tidak pernah ikut disentuh, dan centang ini perlu diulang tiap kali setelan diubah lagi. Nilai voucher
          pelanggan bisa turun kalau setelan barunya lebih kecil — pikirkan dulu sebelum mencentang.
        </Note>
      </Section>

      <Section id="g-katalog" num="5" title="Katalog & Stok Alat" kicker="Kelola daftar alat yang bisa disewakan, termasuk harga dan foto.">
        <FieldsTable
          rows={[
            { label: 'Kode & Nama', desc: 'Kode internal (mis. TND-04) dan nama alat yang tampil di seluruh layar lain.' },
            { label: 'Total Stok', desc: 'Jumlah unit yang dimiliki.' },
            { label: 'Harga/hari', desc: 'Tarif harian normal. Boleh ketik titik pemisah ribuan (mis. "25.000") — otomatis terformat sambil mengetik dan tersimpan sebagai angka yang benar (25000), beda dari dulu yang bisa salah tersimpan jadi 25.' },
            {
              label: 'Harga per hari',
              desc: 'Opsional, lewat "Atur harga per hari" — isi tarif hari ke-2 sampai ke-5 dan hari ke-6 dst kalau sewa lama dapat harga lebih murah per hari. Kolom yang DIKOSONGKAN otomatis ikut tarif hari sebelumnya (keterangan ini muncul di bawah tiap kolom) — beda dari diketik eksplisit angka 0 yang berarti gratis mulai hari itu. Alat dengan harga tetap cukup isi "Sewa /Hari" saja.',
            },
            {
              label: 'Paket N hari',
              desc: 'Untuk alat sewa flat per-trip (bukan per hari lepas): isi "Sewa /Hari" dengan harga paketnya, isi "Tarif lewat paket" kalau ada tarif untuk sewa melewati paket, lalu klik tombol Paket 2/3/4/5 hari — otomatis mengisi hari ke-2 sampai N dengan Rp0 dan hari setelahnya dengan "Tarif lewat paket" tadi. "Tarif lewat paket" ini JUGA jadi dasar hitung denda telat — dikosongkan/Rp0 berarti denda telat alat ini jadi Rp0 (muncul peringatan non-blocking kalau itu terjadi, dengan tombol "Isi 50%" sebagai usulan cepat). Lihat juga pengaturan Paket Minimal/Maksimal Hari Sewa (bagian 7).',
            },
            { label: 'Foto', desc: 'Unggah langsung dari galeri/kamera — foto otomatis dikompres sebelum diunggah, tidak perlu tempel URL manual.' },
            {
              label: 'Jeda persiapan',
              desc: 'Opsional, dalam JAM — berapa jam alat ini butuh dibersihkan/dicek sebelum siap disewa lagi setelah kembali (mis. lampu/kompor cukup beberapa jam, tenda bisa perlu lebih lama). 0 (default) berarti langsung bisa disewa lagi hari itu juga. Alat dengan jeda persiapan tidak akan muncul tersedia sampai jedanya lewat, baik di Kalender, saat Catat Transaksi, maupun di halaman publik Etalase Online — dihitung per hari kalender (kurang dari 24 jam tetap memblokir hari kembalinya penuh, bukan cuma sebagian jam itu saja).',
            },
          ]}
        />
        <Note>
          Foto yang diunggah (alat, paket, barang jual, foto penyewa, logo usaha) sekarang diperkecil otomatis di
          server sebelum disimpan — mempercepat loading tanpa harus mengurusnya manual.
        </Note>
        <Note>
          Kalau isian Harga per hari kelihatan janggal (mis. tarif hari lanjutan malah naik, atau ada hari di
          tengah yang Rp0 padahal hari sebelum-sesudahnya berbayar), muncul peringatan <Ui>Periksa tarif alat
          ini</Ui> langsung di atas bagian Harga per hari (tetap kelihatan walau bagian itu belum dibuka),
          plus penanda <Ui>⚠ Tarif</Ui> di daftar Katalog supaya kelihatan
          tanpa perlu buka form edit satu-satu. Ini cuma peringatan, bukan penghalang — kadang memang disengaja
          (mis. alat gratis setelah hari tertentu), jadi tetap bisa disimpan apa adanya kalau memang itu maksudnya.
        </Note>
        <p>
          Alat yang sudah tidak dipakai lagi cukup <Ui>Nonaktifkan</Ui> (ikon daya), bukan dihapus — supaya riwayat
          transaksi lama yang memakai alat tersebut tetap utuh dan bisa ditelusuri.
        </p>
        <TieredPriceIllustration />
        <PackageDaysIllustration />
        <ReadinessIllustration />

        <h4 className="text-sm font-bold text-[#26302B] pt-2">Paket Alat (gabungan beberapa alat jadi satu)</h4>
        <p>
          Untuk paket yang sering disewa bersamaan (mis. "Paket Tektok" = tenda + carrier + headlamp), buka tab{' '}
          <Ui>Paket</Ui> di samping tab <Ui>Alat</Ui> di layar ini — terlihat dan bisa dikelola oleh pemilik{' '}
          <strong>maupun karyawan</strong>, sama seperti tab Alat.
        </p>
        <Steps
          items={[
            <>Tekan <Ui>Tambah Paket</Ui>, isi nama paket dan pilih minimal 2 alat (atau 1 alat dengan jumlah
              minimal 2) dari katalog beserta jumlah masing-masing.</>,
            <>Pilih <Ui>Cara Harga Paket</Ui>: <Ui>Ikuti harga alat</Ui> (total otomatis dari harga katalog tiap
              alat komponen, bisa ditambah potongan opsional persen atau nominal Rp per hari) atau{' '}
              <Ui>Harga paket sendiri</Ui> (nominal tetap per hari, bisa bertingkat sama seperti harga alat biasa —
              isi <Ui>Hari 1</Ui> dengan harga paket, lalu tekan salah satu tombol <Ui>Paket N hari</Ui> untuk
              langsung mengisi hari-hari setelahnya; ada baris <Ui>Total N hari</Ui> di bawahnya yang menampilkan
              total sewanya).</>,
            <>Simpan — paket langsung bisa dipilih di Catat Transaksi (<SectionLink id="g-catat">bagian 4</SectionLink>).</>,
          ]}
        />
        <Note>
          Paket <strong>bukan</strong> alat baru dengan stok sendiri — saat dipilih di Catat Transaksi, paket
          otomatis dipecah jadi alat satuan penyusunnya. Kalender ketersediaan, jeda persiapan, dan denda telat
          semuanya tetap dihitung per alat seperti biasa, tidak ada rumus stok tambahan untuk paket.
        </Note>
        <Note>
          Paket yang salah satu alat penyusunnya sedang <Ui>Nonaktif</Ui> tidak bisa dipilih — muncul tanda
          peringatan di kartu paket (di layar ini) dan di Catat Transaksi, sampai alat itu diaktifkan lagi atau
          dikeluarkan dari resep paket (lewat <Ui>Ubah</Ui>).
        </Note>
        <Note>
          Kotak <Ui>Cari paket</Ui> selalu tampil di atas daftar begitu ada minimal satu paket — cari lewat nama
          paket ATAU nama salah satu alat komponennya, termasuk paket yang sedang <Ui>Nonaktif</Ui> (tetap muncul
          di hasil pencarian, sama seperti tetap muncul di daftar biasa).
        </Note>
        <p>
          Tips: foto semua isi paket dalam satu frame (ditata di lantai/alas) supaya pelanggan langsung tahu
          isinya. Kalau foto paket dikosongkan, Etalase otomatis memakai foto alat pertama dalam paket.
        </p>
        <h4 className="text-sm font-bold text-[#26302B] pt-2">Barang Jual (habis pakai)</h4>
        <p>
          Untuk barang yang dijual-belikan ke pelanggan (bukan disewakan), mis. baterai, jas hujan plastik, hand
          warmer — buka tab <Ui>Barang Jual</Ui> di samping tab <Ui>Alat</Ui>/<Ui>Paket</Ui>. Sewalog{' '}
          <strong>bukan aplikasi kasir</strong> — fitur ini sengaja ringan, tanpa modal/laba, riwayat stok masuk,
          atau barcode.
        </p>
        <p>
          Lewat <Ui>Catat Transaksi</Ui>, barang jual cuma bisa ditambahkan BERSAMA minimal satu alat sewa (tidak
          bisa dicatat sendirian di sana) — kalau penyewanya memang cuma mau membeli barang TANPA menyewa apa pun
          (mis. cuma beli refill gas), pakai tombol <Ui>Jual Barang</Ui> di Navbar (lihat bagian "Jual Barang Tanpa
          Sewa" di bawah), bukan <Ui>Catat Transaksi</Ui>.
        </p>
        <Steps
          items={[
            <>Tekan <Ui>Tambah Barang</Ui>, isi nama, harga jual per buah, stok sekarang, dan batas stok menipis
              (opsional, cuma buat badge peringatan).</>,
            <>Simpan — barang langsung bisa ditambahkan di bagian <Ui>Tambahan: barang jual</Ui> saat{' '}
              <Ui>Catat Transaksi</Ui> (<SectionLink id="g-catat">bagian 4</SectionLink>) atau <Ui>Ubah Alat</Ui> (<SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>).</>,
          ]}
        />
        <p>
          Stok baru datang? Tekan <Ui>+ Tambah stok</Ui> di daftar (cukup isi jumlahnya) — jangan edit angka Stok di
          form <Ui>Ubah</Ui> untuk menambah stok, karena itu MENIMPA angkanya langsung (bisa salah kalau ada
          transaksi lain yang baru saja mengurangi stok di saat yang bersamaan). Form <Ui>Ubah</Ui> dipakai untuk
          koreksi angka yang memang keliru, bukan penambahan rutin.
        </p>
        <Note>
          Stok berkurang OTOMATIS saat transaksi disimpan, dan KEMBALI otomatis kalau transaksi itu dibatalkan —
          tidak berubah sama sekali saat alat lain dalam transaksi yang sama ditandai Diambil/Dikembalikan/Selesai
          (barang jual sudah lepas tangan begitu transaksinya tersimpan, beda dari alat sewa yang masih berputar).
        </Note>
        <Note>
          Kotak <Ui>Cari barang jual</Ui> selalu tampil di atas daftar begitu ada minimal satu barang — cari
          lewat nama, termasuk barang yang sedang <Ui>Nonaktif</Ui>.
        </Note>
        <Note>
          Barang jual yang sudah dinonaktifkan tetap boleh dikurangi/dihapus dari transaksi yang sudah
          memuatnya lewat <Ui>Ubah Alat</Ui> (supaya stoknya bisa dikembalikan), tapi tidak bisa dipilih sebagai
          tambahan baru — sama seperti alat sewa yang dinonaktifkan.
        </Note>
        <Note>
          Di struk WA, Nota Sewa cetak, dan struk printer thermal (<SectionLink id="g-cetak-thermal">bagian 3b</SectionLink>), barang jual selalu tampil di
          bagian TERPISAH dari alat sewa (dengan Total Sewa dan Total Barang Jual sendiri-sendiri) — supaya tidak
          tercampur dengan alat yang harus dikembalikan.
        </Note>
        <Note>
          Centang <Ui>Jasa (tanpa stok)</Ui> untuk barang yang tidak punya stok fisik sama sekali (mis. "Jasa Cuci
          Tenda") — kolom Stok/Batas Stok Menipis/tombol <Ui>+ Tambah stok</Ui> ikut hilang dari tampilannya, dan
          stoknya tidak pernah dikurangi/dikembalikan apa pun yang terjadi. Mencentang/melepas centang ini pada
          barang yang SUDAH punya angka stok tidak menghapus angka lamanya — kalau nanti dikembalikan jadi barang
          biasa (bukan jasa), stok lamanya langsung kepakai lagi tanpa perlu diisi ulang.
        </Note>

        <h4 className="text-sm font-bold text-[#26302B] pt-2">Jual Barang Tanpa Sewa (Jual Cepat)</h4>
        <p>
          Untuk penjualan yang tidak melibatkan sewa alat sama sekali (mis. pelanggan cuma mau beli refill gas atau
          hand warmer, tanpa menyewa apa pun) — pakai tombol <Ui>Jual Barang</Ui> di Navbar (muncul kalau sudah ada
          minimal satu Barang Jual aktif), bukan <Ui>Catat Transaksi</Ui> yang mewajibkan minimal satu alat sewa.
          Boleh dipakai owner maupun karyawan.
        </p>
        <Steps
          items={[
            <>Tekan <Ui>Jual Barang</Ui>, pilih barang/jasa (stok 0 tetap tampil tapi tidak bisa ditambah — jasa
              selalu bisa), isi nama pembeli (opsional, kosong = "Pembeli umum", bisa juga pilih dari pelanggan
              lama lewat kotak cari), dan cara bayar.</>,
            <>Tekan <Ui>Simpan Penjualan</Ui> — nota berjudul <Ui>NOTA PENJUALAN</Ui> langsung terbuka (beda dari
              Nota Sewa), lengkap dengan tombol Kirim Struk WA (kalau nomor WA pembeli diisi), Bagikan Nota
              (gambar), Nota/PDF, dan Cetak Struk — semua memakai pengaturan printer yang sama dengan Nota Sewa.</>,
          ]}
        />
        <Note>
          Penjualan ini dicatat terpisah dari transaksi sewa (nomor sendiri, format <Ui>JL-YYYYMMDD-NN</Ui>) —
          lihat di <Ui>Riwayat Transaksi</Ui> lewat filter <Ui>Jenis: Penjualan</Ui>. Angkanya ikut masuk ke
          Laporan (Jumlah Penjualan, Penjualan Barang, Total Pemasukan, Uang Diterima) dan ke total belanja
          pelanggan kalau penjualannya ditautkan ke pelanggan tertentu.
        </Note>
        <Note>
          Ada kolom <Ui>Potongan Harga Manual (opsional)</Ui> — isi nominalnya, lalu alasan jadi wajib diisi (ketik
          bebas, atau pakai tombol cepat <Ui>Langganan</Ui>/<Ui>Negosiasi</Ui>/<Ui>Promo</Ui>). Potongan tidak boleh
          melebihi total belanja, dan ikut tampil di struk, di Riwayat, serta di Laporan sebagai{' '}
          <Ui>Potongan Penjualan</Ui>. Potongan ini tidak tersedia kalau transaksinya dijadikan Order Jasa (lihat di
          bawah).
        </Note>

        <h4 className="text-sm font-bold text-[#26302B] pt-2">Order Jasa (laundry &amp; reparasi)</h4>
        <p>
          Kalau ada jasa (mis. <Ui>Cuci Tenda</Ui>, <Ui>Jahit Tenda</Ui>) di keranjang <Ui>Jual Barang</Ui> dan
          pelanggan menitipkan barangnya (bukan langsung bawa pulang hasil jadi), centang <Ui>Barang pelanggan
          dititipkan (order jasa)</Ui>. Isi janji selesai (tanggal wajib, jam opsional) dan catatan barang/keluhan
          (opsional), lalu pilih <Ui>Lunas sekarang</Ui> atau <Ui>Bayar saat ambil</Ui> — nota berjudul{' '}
          <Ui>TANDA TERIMA JASA</Ui> ikut mencantumkan janji selesai dan catatannya.
        </p>
        <Steps
          items={[
            <>Order masuk ke bagian <Ui>Order Jasa</Ui> di <Ui>Transaksi Aktif</Ui> (status <Ui>Sedang
              dikerjakan</Ui>, urut janji selesai terdekat — yang sudah lewat tanggal ditandai merah). Harga
              barisan jasa (bukan barang biasa) bisa diubah di sini selama order belum ditandai Selesai — misalnya
              setelah dicek ternyata reparasinya lebih rumit dari perkiraan awal.</>,
            <>Tekan <Ui>Kabari via WA</Ui> kapan saja untuk mengirim perkiraan biaya atau kabar sudah selesai —
              Sewalog tidak pernah mengirim WA sendiri, tombol ini cuma membuka WhatsApp dengan pesan siap kirim.</>,
            <>Tekan <Ui>Tandai Selesai</Ui> saat jasanya rampung (pindah ke <Ui>Siap diambil</Ui>, harga tidak
              bisa diubah lagi), lalu <Ui>Sudah Diambil</Ui> saat pelanggan mengambil barangnya. Kalau order
              "Bayar saat ambil" atau harganya naik setelah lunas, <Ui>Sudah Diambil</Ui> akan meminta cara bayar
              dulu untuk melunasi sisanya dalam satu langkah.</>,
          ]}
        />
        <Note>
          Kalau harga TURUN setelah order sudah lunas (mis. reparasinya ternyata lebih murah), Sewalog otomatis
          mencatat kembalian saat <Ui>Sudah Diambil</Ui> ditekan — staf tetap wajib memilih cara bayar untuk
          kembaliannya. Membatalkan order jasa (sebelum diambil) HANYA bisa owner, alasan wajib diisi — stok barang
          non-jasa yang ikut dibeli dikembalikan otomatis.
        </Note>
        <Note>
          Membatalkan penjualan (tombol <Ui>Batalkan</Ui> di Riwayat) HANYA bisa dilakukan owner, dan alasan WAJIB
          diisi. Stok barang (bukan jasa) yang terjual di penjualan itu dikembalikan otomatis — tidak bisa
          dibatalkan dua kali, dan tidak ada jalur hapus permanen (riwayatnya tetap ada, ditandai Dibatalkan).
        </Note>

        <h4 className="text-sm font-bold text-[#26302B] pt-2">Impor dari Excel (banyak alat sekaligus)</h4>
        <p>
          Dipakai saat pertama kali mengisi banyak alat sekaligus, atau mengubah harga banyak alat dalam satu waktu —
          daripada mengetik satu per satu. Tombol <Ui>Tambah Alat Baru</Ui> dan <Ui>Impor dari Excel</Ui> ada di
          sub-tab <Ui>Alat</Ui>, sebaris dengan kotak <Ui>Cari</Ui> — <Ui>Impor dari Excel</Ui> cuma terlihat untuk
          pemilik usaha.
        </p>
        <Steps
          items={[
            <>Tekan <Ui>Impor dari Excel</Ui>, lalu unduh template Excel-nya.</>,
            <>Isi data alat di template — satu baris untuk satu jenis alat, kolom bertanda * wajib diisi, harga cukup
              angka (mis. 30000). Hapus baris contoh sebelum menyimpan.</>,
            <>Simpan file, lalu pilih file itu di layar impor.</>,
            <>Cek pratinjau — lihat alat mana yang baru, mana yang berubah (dengan rincian apa yang berubah), dan mana
              yang perlu diperbaiki dulu sebelum lanjut.</>,
            <>Tekan <Ui>Simpan</Ui>. Alat yang sudah ada diperbarui (bukan dibuat dobel), alat baru ditambahkan.</>,
          ]}
        />
        <Note>
          Beberapa aturan penting: alat dicocokkan lewat Kode (kalau Kode kosong, lewat kombinasi nama + varian +
          ukuran + warna) — isi Kode supaya pencocokan lebih aman. Sel yang dikosongkan di file TIDAK menghapus data
          lama. Alat yang tidak ada di file tetap aman, tidak dihapus. Alat yang sudah dinonaktifkan tidak otomatis
          aktif lagi hanya karena muncul di file. Harga hari ke-2 dst adalah tarif hari itu sendiri (bukan total),
          kosongkan kalau sama dengan hari sebelumnya. Foto boleh diisi lewat link Google Drive yang dibagikan "siapa
          saja yang memiliki link" — link Instagram/Facebook tidak bisa dipakai. Kalau jumlah unit diturunkan sampai
          di bawah unit yang sedang disewa/dipesan, akan muncul peringatan dan kamu perlu centang "Saya paham" dulu
          sebelum bisa menyimpan.
        </Note>
        <Note>
          Alat harga paket (sewa flat N hari, lihat <SectionLink id="g-katalog">bagian 5</SectionLink>) — isi hari 1 = harga
          paket, hari 2 sampai hari ke-N = 0, lalu isi hari setelahnya (termasuk "Harga hari 6 dst") kalau ada tarif
          lewat paket. Contoh baris di template: Paket Camping 4H (hari 1 = 100000, hari 2–4 = 0, hari 5 dst =
          20000). Jangan biarkan sel di antara hari 2 sampai 6 kosong kalau ada tarif lewat paket — sel kosong ikut
          mewarisi tarif hari sebelumnya, jadi kalau hari sebelumnya 0, sel kosong itu ikut jadi Rp0 juga (bukan
          tarif lewat paket yang kamu maksud). Pratinjau impor akan menandai baris seperti ini dengan peringatan,
          tapi impornya tetap bisa dilanjutkan — isi dulu sel yang kelewat sebelum tekan Simpan.
        </Note>
      </Section>

      <Section id="g-riwayat" num="6" title="Riwayat Transaksi" kicker="Khusus pemilik — rekap semua transaksi termasuk yang sudah selesai/dibatalkan, plus ringkasan omset & piutang.">
        <p>
          Beda dari layar Transaksi Aktif yang cuma menampilkan status yang sedang berjalan, Riwayat Transaksi menampilkan{' '}
          <Ui>semua</Ui> status — termasuk yang sudah <Ui>Selesai</Ui> atau <Ui>Dibatalkan</Ui>, yang setelah
          ditutup tidak akan muncul lagi di layar lain manapun.
        </p>
        <p>
          Dua dropdown filter baru: <Ui>Jenis</Ui> (Semua/Sewa/Penjualan — Penjualan mencakup Jual Cepat dan Order
          Jasa) dan <Ui>Berdasarkan</Ui> (Mulai Sewa/Tanggal dicatat). Default-nya <Ui>Mulai Sewa</Ui> — rentang
          tanggal menyaring transaksi berdasarkan kapan sewanya mulai. Ganti ke <Ui>Tanggal dicatat</Ui> kalau mau
          lihat transaksi berdasarkan kapan staf mencatatnya ke sistem — berguna misalnya untuk mencocokkan ke kas
          hari ini (semua yang dicatat hari ini, apa pun tanggal mulai sewanya).
        </p>
        <Note>
          Ketik <Ui>kode transaksi</Ui> (mis. <Ui>SWL-20261220-12</Ui> atau <Ui>JL-20261220-3</Ui>) di kotak{' '}
          <Ui>Cari</Ui> dan hasilnya langsung tampil di section <Ui>Hasil cari nomor (di luar filter tanggal)</Ui>{' '}
          di atas tabel — pencarian ini mengabaikan rentang Dari/Sampai, Jenis, Status, dan{' '}
          <Ui>Tampilkan dibatalkan</Ui> sepenuhnya, jadi transaksi yang tanggalnya di luar rentang atau sudah
          dibatalkan tetap ketemu. Tombol <Ui>Nota</Ui>/<Ui>Detail</Ui> di situ sama seperti di tabel biasa. Cari
          pakai nama pelanggan atau nomor WA TIDAK berubah — tetap mengikuti filter seperti biasa di tabel di
          bawahnya.
        </Note>
        <FieldsTable
          rows={[
            {
              label: 'Total Transaksi',
              desc: 'Jumlah transaksi pada rentang tanggal yang dipilih (tidak termasuk yang Dibatalkan). Labelnya berubah jadi "Total Sewa" atau "Total Penjualan" kalau Jenis dipersempit ke salah satunya.',
            },
            {
              label: 'Sudah Diterima',
              desc:
                'Total uang muka/pembayaran yang sudah tercatat masuk, dihitung dari transaksi yang ada di rentang ini (tidak termasuk yang Dibatalkan) — BEDA dari "Uang Diterima" di sub-tab Laporan di bawah, yang SELALU dihitung dari tanggal uangnya DICATAT, apa pun pilihan Berdasarkan di sini.',
            },
            { label: 'Piutang', desc: 'Sisa tagihan yang belum lunas dari transaksi yang belum dibatalkan.' },
            {
              label: 'Jatuh Tempo Hari Ini',
              desc: 'Khusus transaksi SEWA (tidak termasuk penjualan) yang jadwal kembalinya hari ini — angka ini selalu real-time, tidak ikut rentang tanggal/Jenis/Berdasarkan yang dipilih.',
            },
          ]}
        />
        <Note>
          Kalau Jenis-nya <Ui>Semua</Ui> dan usahamu punya penjualan di rentang itu, kartu <Ui>Total Transaksi</Ui>,{' '}
          <Ui>Sudah Diterima</Ui>, dan <Ui>Piutang</Ui> menambah baris kecil rincian — misalnya "3 sewa · 1
          penjualan" atau "Sewa Rp500.000 · Jual Rp50.000" — supaya jelas angka gabungannya berasal dari mana.
        </Note>
        <Note>
          Transaksi <Ui>Dibatalkan</Ui> sengaja tidak ikut dihitung di keempat angka ringkasan di atas — batal
          artinya transaksinya tidak pernah benar-benar terjadi. Daftar tabel di bawah sekarang juga default
          menyembunyikan baris Dibatalkan (centang <Ui>Tampilkan dibatalkan</Ui> untuk melihatnya lagi) —
          dropdown Status tetap bisa memilih "Dibatalkan" secara eksplisit kapan saja.
        </Note>
        <Note>
          Membatalkan transaksi yang sudah ada pembayarannya menawarkan 3 pilihan: <Ui>Kembalikan semua</Ui>,{' '}
          <Ui>Kembalikan sebagian</Ui> (sisanya otomatis dianggap hangus), atau <Ui>DP hangus</Ui> (tidak
          dikembalikan sama sekali, alasan wajib diisi). Belum siap memutuskan? Tutup dialognya saja — baris itu
          tetap tampil "Belum diselesaikan: Rp X" di tabel Riwayat, dengan tombol <Ui>Selesaikan</Ui> untuk
          memutuskan belakangan, kapan saja. Setelah diputuskan (atau "DP hangus" dipilih), baris itu menampilkan
          "DP hangus: Rp X — alasan — oleh — tanggal". Uang yang hangus dicatat terpisah sebagai pemasukan di
          Laporan ("Pendapatan dari Pembatalan"), bukan sebagai nilai transaksi — booking yang dibatalkan tetap
          tidak dihitung sebagai transaksi sungguhan.
        </Note>
        <Note>
          Tombol <Ui>Nota</Ui> di tiap baris membuka nota yang sama seperti di Transaksi Aktif, ditandai{' '}
          <Ui>SALINAN — dicetak ulang {'{tanggal}'}</Ui> karena ini cetak ulang, bukan transaksi baru — cocok kalau
          pelanggan minta bukti transaksi lama. Tombol <Ui>Bayar</Ui> (muncul kalau sisa belum 0, di status apa pun
          kecuali Dibatalkan) ada di sini juga — lihat <SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>
          untuk penjelasan Pelunasan. <Ui>Batalkan transaksi…</Ui> ada di menu titik tiga (⋯) di ujung kanan tiap
          baris, bukan tombol merah lepas — supaya tidak gampang kepencet tidak sengaja.
        </Note>
        <Note>
          Tombol <Ui>Detail</Ui> membuka rincian LENGKAP baca-saja (tidak ada yang bisa diubah dari sini): daftar
          alat/paket/barang dibeli yang bertumpuk rapi, foto penyewa (tekan untuk memperbesar, kalau ada), Catatan
          Pelanggan, jaminan beserta nominalnya, dan <Ui>Jejak Kejadian</Ui> — urutan waktu semua yang terjadi pada
          transaksi itu (dibuat, diambil, pembayaran, dikembalikan, diubah, dibatalkan, dst) lengkap dengan siapa
          yang melakukannya.
        </Note>
        <p>
          Filter tanggal (default: awal bulan berjalan sampai hari ini), status, dan pencarian nama/kode booking
          bisa dipakai bersamaan. Tombol <Ui>Unduh Excel</Ui> ada di bawah baris filter — isinya mengikuti filter
          yang sedang dipakai, sama persis dengan angka kecil di sebelahnya ("N transaksi sesuai filter").
        </p>
        <p>Isinya 3 sheet:</p>
        <ul className="list-disc pl-5 space-y-1 text-xs text-[#26302B]">
          <li>
            <span className="font-bold">Transaksi</span> — rincian per transaksi, dengan denda telat dan denda
            kerusakan/hilang dipisah jadi dua kolom sendiri.
          </li>
          <li>
            <span className="font-bold">Ringkasan</span> — jumlah transaksi, omset, sudah dibayar, piutang, dan
            total tiap jenis denda.
          </li>
          <li>
            <span className="font-bold">Per Alat</span> — alat paling laku dan pendapatannya masing-masing.
          </li>
        </ul>
        <Note>
          Kalau sedang memakai filter status atau pencarian, angka di sheet Ringkasan cuma untuk transaksi yang
          cocok dengan filter itu, bukan seluruh usaha. Transaksi <Ui>Dibatalkan</Ui> tetap tercantum di sheet
          Transaksi, tapi tidak ikut dihitung di Ringkasan.
        </Note>
        <p>
          Bagian <Ui>Peralatan Terlaris Disewa</Ui> menampilkan alat yang paling sering disewa pada rentang tanggal
          yang sama (juga tidak termasuk transaksi Dibatalkan), dikelompokkan per kategori — tekan judul kategori
          buat buka/tutup daftar alatnya. Berguna buat lihat alat mana yang perlu ditambah stoknya atau justru
          jarang dipakai. Yang tampil 3 kategori teratas; tekan <Ui>Lihat semua</Ui> untuk menampilkan kategori
          lainnya.
        </p>
        <Note>Sama seperti Kelola Usaha, tab ini cuma terlihat dan bisa diakses oleh pemilik.</Note>

        <h4 className="text-sm font-bold text-[#26302B] pt-2">Laporan</h4>
        <p>
          Sub-tab <Ui>Laporan</Ui> di samping <Ui>Transaksi</Ui> — murni dari data yang sudah tersimpan, <strong>BUKAN</strong>{' '}
          laporan keuangan/neraca lengkap (tidak ada input pengeluaran). Ada dua bagian: <Ui>Pemasukan per Bulan</Ui>{' '}
          dan <Ui>Laporan per Alat</Ui>, masing-masing punya tombol <Ui>Unduh Excel</Ui> sendiri (terpisah dari
          tombol Unduh Excel tab Transaksi, letaknya di dekat pemilih tahun/periode masing-masing bagian) yang
          berisi kedua sheet laporan sekaligus.
        </p>
        <Steps
          items={[
            <>
              <Ui>Pemasukan per Bulan</Ui>: pilih tahun, lihat grafik batang 12 bulan — tekan salah satu batang untuk
              lihat rincian bulan itu: pendapatan sewa, denda telat, denda rusak/hilang, belum lunas, jumlah
              transaksi, rata-rata per transaksi, dan naik/turun (%) dibanding bulan sebelumnya. Angka{' '}
              <Ui>Uang Diterima</Ui> di sini dihitung dari bulan uangnya dicatat masuk — bukan bulan Mulai Sewa
              seperti angka lainnya di laporan ini. Jadi uang muka yang dibayar bulan lalu untuk sewa yang baru mulai
              bulan ini akan muncul di bulan lalu, bukan bulan ini. Kalau ada pembatalan yang uangnya dikembalikan
              lewat <Ui>Catat Pengembalian</Ui> (<SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>), angka
              ini ikut berkurang di bulan pengembaliannya dicatat.
            </>,
            <>
              <Ui>Laporan per Alat</Ui>: pilih periode (bulan/tahun/rentang tanggal bebas), lihat tabel per alat
              (kolom pertama Kategori, lalu Nama Alat) — berapa kali disewa, total unit-hari, pendapatan, dan persen
              keterpakaian. Bisa diurutkan berdasarkan Pendapatan/Keterpakaian/Jumlah Sewa/Kategori. Alat aktif yang
              tidak pernah disewa di periode itu ditampilkan
              terpisah di bawah tabel, begitu juga ringkasan paket (berapa kali tiap paket dipilih) kalau usahamu
              punya Paket Alat (<SectionLink id="g-katalog">bagian 5</SectionLink>), dan ringkasan{' '}
              <Ui>Penjualan Barang</Ui> (berapa kali terjual + pendapatan) kalau usahamu punya Barang Jual (<SectionLink id="g-katalog">bagian 5</SectionLink>).
            </>,
          ]}
        />
        <Note>
          Di <Ui>Pemasukan per Bulan</Ui> ada pilihan tampilan <Ui>Per Bulan</Ui>/<Ui>Per Hari</Ui> — <Ui>Per Hari</Ui>{' '}
          memecah bulan yang dipilih jadi satu baris per hari (hari tanpa transaksi maupun uang masuk disembunyikan,
          terbaru di atas), kolom dan aturannya sama persis dengan <Ui>Per Bulan</Ui>: nilai sewa/denda/biaya
          lain/diskon/voucher ikut tanggal <Ui>Mulai Sewa</Ui>, Penjualan Barang/Jasa ikut tanggal dicatat, sedangkan{' '}
          <Ui>Uang Diterima</Ui> ikut tanggal pembayaran benar-benar dicatat — dua angka ini bisa beda per hari,
          persis seperti catatan di <Ui>Per Bulan</Ui>. Tambahan khusus <Ui>Per Hari</Ui>: <Ui>Uang Diterima</Ui>{' '}
          dirinci per cara bayar (Tunai/Transfer/QRIS/Tidak tercatat) supaya gampang dicocokkan dengan uang di laci
          kasir atau mutasi QRIS harian — rincian ini tidak ada di tampilan <Ui>Per Bulan</Ui>. Di HP, tiap hari
          tampil sebagai kartu yang bisa diketuk untuk dibuka/ditutup; di layar lebar, tampil sebagai tabel penuh.
          Ekspor <Ui>Unduh Excel</Ui> menambahkan sheet <Ui>Per Hari</Ui> kalau kamu sempat membuka tampilan ini.
          Urutan kartu ringkasan di <Ui>Per Hari</Ui> sama seperti <Ui>Per Bulan</Ui> (grafik dulu, baru kartu) — ketuk
          salah satu batang hari untuk lihat rincian hari itu di kartu, ketuk lagi (atau tidak ada yang dipilih) untuk
          kembali ke total sebulan. Di <Ui>Per Bulan</Ui>, saat satu bulan terpilih ada tombol{' '}
          <Ui>Lihat per hari {'{Bulan}'} →</Ui> yang langsung pindah ke tampilan <Ui>Per Hari</Ui> dengan bulan itu.
        </Note>
        <Note>
          Grafik di <Ui>Per Bulan</Ui> dan <Ui>Per Hari</Ui> berwarna sesuai jenis pemasukan — Sewa (hijau), Barang
          (cokelat), Jasa (biru keabu-abuan), Denda (merah, telat + rusak/hilang digabung), Lainnya (abu-abu kecokelatan,
          biaya lain + pendapatan dari pembatalan digabung) — warna yang tidak ada datanya di periode itu tidak
          ditampilkan di legenda. Arahkan atau ketuk salah satu batang untuk melihat rincian tiap warna; di grafik{' '}
          <Ui>Per Hari</Ui>, label tanggal di HP cuma tampil untuk tanggal 1/5/10/15/20/25/akhir bulan supaya tidak
          penuh, tapi SEMUA hari tetap ada batangnya (hari kosong tampil sebagai batang kosong, bukan hilang).
        </Note>
        <Note>
          Kolom <Ui>Penjualan Barang</Ui> dan <Ui>Pendapatan Jasa</Ui> di <Ui>Pemasukan per Bulan</Ui> dipisah dua
          kolom berbeda (Pendapatan Jasa cuma muncul kalau usahamu punya Order Jasa) — masing-masing cuma tampil
          kalau pernah ada datanya di tahun itu. Di <Ui>Laporan per Alat</Ui>, ringkasan Penjualan Barang juga ikut
          memecah subtotal Barang vs Jasa, dan file Excel-nya mengikuti pemisahan yang sama. <Ui>Total Pemasukan</Ui>{' '}
          sendiri TIDAK berubah rumusnya — tetap menjumlahkan sewa + barang jual + jasa + denda, tidak dihitung
          dobel. Kalau ada potongan harga di penjualan barang/jasa, nilainya dibagi proporsional antara barang dan
          jasa dalam transaksi itu.
        </Note>
        <Note>
          Bulan dihitung dari <Ui>Mulai Sewa</Ui> (konsisten dengan tab Transaksi), dan transaksi Dibatalkan tidak
          dihitung di kedua bagian. Januari (atau bulan pertama yang ada datanya) tidak punya pembanding "naik/turun"
          karena tidak ada data bulan sebelumnya dalam tahun yang sama.
        </Note>
        <Note>
          Kolom <Ui>Total Diskon & Potongan</Ui> (cuma muncul kalau pernah ada datanya) = Diskon Member + Voucher +
          Potongan Sewa + Potongan Penjualan dijumlahkan jadi satu angka — murni informasi untuk melihat seberapa
          besar potongan harga yang sudah diberikan, <Ui>Total Pemasukan</Ui> TIDAK berkurang karenanya
          (masing-masing komponennya sudah bersih di harga transaksi). <Ui>Denda Dibebaskan</Ui> TIDAK ikut dihitung
          di kolom ini, tetap tampil terpisah seperti sebelumnya. Di bawah tabel <Ui>Pemasukan per Bulan</Ui>/
          <Ui>Per Hari</Ui> ada kartu <Ui>Rincian Diskon & Potongan</Ui> (cuma muncul kalau ada datanya) untuk
          periode yang sedang dilihat — per tahun di tampilan <Ui>Per Bulan</Ui>, per bulan di tampilan{' '}
          <Ui>Per Hari</Ui>: rincian per <Ui>Jenis Pelanggan</Ui> (dari Jenis Pelanggan yang tersimpan saat transaksi
          dibuat, tanpa jenis masuk "Umum"; potongan di Jual Cepat masuk bucket terpisah "Penjualan (tanpa jenis
          pelanggan)" — BUKAN "Umum" — karena penjualan tidak menyimpan jenis pelanggan sama sekali), dan
          dua rincian per staf: <Ui>Potongan Manual per Staf</Ui> dan <Ui>Denda Telat Dibebaskan per Staf</Ui>{' '}
          (nama staf yang tercatat saat itu; kalau tidak tercatat, masuk "Tidak tercatat"). Ekspor <Ui>Unduh Excel</Ui>{' '}
          menambahkan sheet <Ui>Diskon & Potongan</Ui> berisi ketiga rincian ini kalau ada datanya.
        </Note>
        <Note>
          Keterpakaian dihitung dari hari KALENDER ambil s/d kembali yang jatuh DI DALAM periode yang dipilih —
          kalau sewanya melintasi batas periode (mis. mulai akhir bulan lalu, kembali awal bulan ini), cuma hari
          yang masuk periode ini yang dihitung, supaya angkanya tidak pernah lebih dari 100%. Dibagi stok alat SAAT
          INI × jumlah hari periode — kalau stok diubah di tengah periode, perubahan itu tidak dihitung ulang ke
          belakang.
        </Note>
        <Note>
          Pendapatan per alat dihitung dari rincian/subtotal tiap alat di transaksi — bisa sedikit berbeda dari
          total transaksi yang tampil di tab Pemasukan per Bulan kalau vendor pernah mengubah total harga transaksi
          secara manual (mis. lewat diskon khusus yang tidak tercermin di harga per alat).
        </Note>
        <Note>
          Kalau kamu mencatat pengeluaran di tab <Ui>Catat Pengeluaran</Ui> (<SectionLink id="g-pengeluaran">bagian 6b</SectionLink>),
          baris <Ui>Pengeluaran</Ui> dan <Ui>Sisa</Ui> (= Total Pemasukan − Pengeluaran) ikut muncul di kartu ringkasan dan
          tabel <Ui>Per Bulan</Ui>/<Ui>Per Hari</Ui>, berdasarkan tanggal pengeluaran dicatat — murni informasi, tidak mengubah{' '}
          <Ui>Total Pemasukan</Ui> sama sekali. Kalau <Ui>Sisa</Ui> negatif (pengeluaran lebih besar dari pemasukan periode
          itu), angkanya tetap ditampilkan apa adanya, tidak disamakan dengan Rp0. Ekspor <Ui>Unduh Excel</Ui> menambahkan
          sheet <Ui>Pengeluaran</Ui> (daftar tiap pengeluaran + total) kalau ada datanya di tahun yang dipilih.
        </Note>
      </Section>
      <Section id="g-pengeluaran" num="6b" title="Catat Pengeluaran" kicker="Catatan sederhana uang keluar (cuci, perbaikan, beli alat, dll), bukan aplikasi akuntansi.">
        <p>
          Sewalog <strong>BUKAN</strong> aplikasi akuntansi — tab ini murni catatan tanggal, kategori, dan nominal uang
          keluar, supaya kamu punya gambaran kasar pengeluaran di samping pemasukan di <Ui>Laporan</Ui>{' '}
          (<SectionLink id="g-riwayat">bagian 6</SectionLink>). Tidak ada penyusutan, pajak, neraca, atau lampiran foto
          nota.
        </p>
        <Steps
          items={[
            <>
              Isi <Ui>Tanggal</Ui> (default hari ini), pilih salah satu <Ui>Kategori</Ui> (Cuci, Perbaikan, Beli Alat,
              Lainnya), isi <Ui>Nominal</Ui>, dan catatan opsional (maks 200 karakter) — tekan{' '}
              <Ui>Tambah Pengeluaran</Ui>.
            </>,
            <>
              Daftar di bawah form menampilkan pengeluaran bulan yang sedang dipilih (ganti lewat dropdown bulan/tahun)
              plus totalnya. Tekan ikon pensil untuk mengubah, atau ikon tempat sampah untuk menghapus (disembunyikan
              dari daftar, bukan dihapus permanen dari database) — perlu konfirmasi dulu.
            </>,
          ]}
        />
        <Note>
          Karyawan juga bisa memakai tab ini dan menambah catatan, tapi cuma bisa melihat serta mengubah atau menghapus
          catatannya sendiri — dan hanya di hari yang sama saat dicatat. Besoknya, catatan itu sudah terkunci untuk
          karyawan (tetap bisa diubah pemilik kapan saja). Pemilik tetap melihat dan mengelola semua catatan tanpa
          batas. Baris <Ui>Pengeluaran</Ui> dan <Ui>Sisa</Ui> di Laporan tetap khusus pemilik, seperti Riwayat
          Transaksi.
        </Note>
      </Section>
      <Section id="g-kelola-usaha" num="7" title="Kelola Usaha" kicker="Info usaha dan kelola staf, digabung jadi satu tab karena sama-sama urusan admin sesekali, bukan dipakai harian.">
        <p className="font-bold text-xs">Skema Sewa Kamu</p>
        <p>
          Kartu paling atas di tab ini (owner-only) — pilih salah satu dari 3 cara simpel: <Ui>Per hari</Ui>, <Ui>Per
          malam</Ui>, atau <Ui>Paket N hari</Ui> (N 2-5, dengan pilihan "Maksimal tanpa batas" atau "Hanya paket, N
          hari"). Pilihan ini cuma meringkas kombinasi pengaturan <Ui>Cara Hitung Durasi Sewa</Ui>, <Ui>Label Lama
          Sewa</Ui>, dan <Ui>Paket Minimal/Maksimal Hari Sewa</Ui> di bawah (lihat masing-masing di bagian ini) —
          kalau kombinasi usahamu sekarang tidak cocok dengan salah satu dari ketiganya, kartu menampilkan "Kustom"
          dan tetap bisa diatur manual lewat pengaturan di bawah seperti biasa. Ada kotak <Ui>Yang akan diatur</Ui>
          sebelum <Ui>Simpan Skema</Ui> supaya jelas apa yang berubah.
        </p>
        <p>
          Memilih <Ui>Paket N hari</Ui> menampilkan kartu tambahan opsional <Ui>Terapkan harga paket ke semua alat?</Ui>{' '}
          — kalau diisi, kamu akan ditanya dulu arti harga di Katalog sekarang ("Harga katalog = harga 1 paket (N
          hari)" atau "Harga katalog = harga per hari, harga paket = harga × N") supaya tidak salah kali/bagi, lalu
          isi persentase <Ui>Tarif lewat paket</Ui> (default 50%, dibulatkan ke Rp500 terdekat) — pratinjau menampilkan
          harga paket lama → baru PER ALAT, dengan centang di setiap baris (ada kotak cari kalau alat lebih dari 5)
          supaya kamu bisa pilih alat mana saja yang ikut diterapkan — alat yang tidak dicentang tampil "tidak
          diubah" dan harganya tetap sama persis. Paket dengan harga <Ui>sendiri</Ui> (bukan ikut
          harga alat, lihat Paket Alat di <SectionLink id="g-katalog">bagian 5</SectionLink>) dilewati — tetap
          harus diatur manual lewat Katalog. Penerapannya atomik (satu per satu alat, atau tidak sama sekali) — kalau
          ada alat yang gagal, tidak ada satu pun harga yang berubah dan aplikasi memberi tahu alat mana yang gagal.
          Harga tiap alat tetap bisa diubah lagi satu-satu di Katalog &amp; Stok Alat sesudahnya.
        </p>
        <Note>
          Kalau skema Paket sudah tersimpan tapi ada alat aktif yang <Ui>Tarif lewat paket</Ui>-nya masih Rp0,
          kartu ini menampilkan peringatan "X alat belum punya tarif lewat paket, dendanya akan Rp0" lengkap dengan
          daftar namanya dan tautan langsung ke <Ui>Terapkan harga paket</Ui> — peringatan ini tetap muncul kapan
          pun kartu dibuka (bukan cuma sesaat setelah <Ui>Simpan Skema</Ui>) selama kondisinya masih benar. Kalau memang disengaja
          (mis. alat itu tidak pernah disewa lebih dari sekali paket), tekan <Ui>Sengaja Rp0, sembunyikan</Ui> di
          samping nama alatnya — tersimpan per perangkat, bisa dibatalkan lewat <Ui>Tampilkan lagi</Ui>. Mengubah
          angka "N hari" di radio Paket mengosongkan ulang centang pratinjau Terapkan (kembali ke semua tercentang),
          karena harga paket lama/baru di tabelnya ikut berubah.
        </Note>
        <p>
          Di bawah opsi yang dipilih, kartu ini juga menampilkan ringkasan setelan yang SEDANG berlaku (mis. "Paket 3
          hari → Cara hitung: per hari · Minimal 3 hari · Maksimal: terima lebih lama · Label: 3H2M") plus tautan{' '}
          <Ui>Detail di Pengaturan lanjutan ↓</Ui> yang membuka kartu Pengaturan Lanjutan (lihat di bawah) dan
          langsung scroll ke sana. Kalau salah satu setelan terkait diubah lewat Pengaturan Lanjutan sampai tidak
          cocok lagi dengan skema yang tersimpan, kartu ini menampilkan <Ui>Skema kustom</Ui> beserta SEBAB-nya (mis.
          "minimal 2 hari, tidak cocok dengan pilihan di atas") dan tombol <Ui>Kembalikan ke Paket N hari</Ui> untuk
          langsung mengembalikan ke skema sebelumnya.
        </p>
        <p>
          Bagian <Ui>Info Usaha</Ui> di paling atas tab ini untuk ubah nama usaha, nama pemilik, no. telepon, alamat
          usaha, dan toleransi telat (lihat <SectionLink id="g-setup">bagian 1</SectionLink>). Alamat di sini ikut tercetak otomatis di struk WhatsApp dan
          Nota Sewa cetak/PDF kalau diisi — beda dari alamat di tab <Ui>Etalase &amp; Pesanan Online</Ui> (<SectionLink id="g-etalase">bagian 8</SectionLink>) yang tampil
          publik ke siapa saja, alamat di sini murni buat kebutuhan internal/struk.
        </p>
        <p>
          Kota usaha diisi lewat dua dropdown bertingkat (Provinsi → Kota/Kabupaten) yang mencakup seluruh Indonesia,
          plus dropdown ketiga <Ui>Kecamatan (opsional)</Ui> yang muncul begitu Kota dipilih. Kecamatan ikut tampil di
          halaman Etalase publik (<SectionLink id="g-etalase">bagian 8</SectionLink>) supaya calon pelanggan tahu lokasi usahamu lebih persis — rental lama
          tidak wajib mengisinya.
        </p>
        <p>
          Kartu <Ui>Printer Struk</Ui> di tab ini membuka wizard yang sama dengan tombol <Ui>Cetak Struk</Ui> di Nota
          (<SectionLink id="g-cetak-thermal">bagian 3b</SectionLink>) — berguna kalau mau menyiapkan printer dari sini
          dulu sebelum ada transaksi.
        </p>
        <p className="font-bold text-xs mt-2">Zona Waktu</p>
        <p>
          Pilih <Ui>WIB</Ui>, <Ui>WITA</Ui>, atau <Ui>WIT</Ui> sesuai lokasi usahamu — ada saran otomatis berdasarkan
          provinsi yang dipilih di Kota, tapi tidak pernah diganti otomatis, kamu yang memutuskan. Dipakai untuk
          status transaksi (aktif/dipesan), ketersediaan kalender, batas jam denda telat, dan batas waktu Pesanan
          Online (<SectionLink id="g-pesanan">bagian 8b</SectionLink>).
        </p>
        <Note>
          Mengganti Zona Waktu CUMA berlaku ke depan — transaksi yang masih aktif ikut dihitung ulang dengan zona
          baru (koreksi ke arah benar, selisih 1-2 jam), tapi denda yang sudah tercatat tidak berubah. Rental lama
          tetap WIB sampai pemiliknya sendiri menggantinya.
        </Note>
        <p className="font-bold text-xs mt-2">Catatan di bawah struk</p>
        <p>
          Textarea bebas (maks 300 karakter, dengan penghitung), tepat di bawah Alamat usaha. Kosong = tidak ada baris
          tambahan di struk mana pun — sama persis seperti sebelum field ini ada. Diisi, ikut tercetak paling bawah di
          struk WhatsApp, Nota Sewa, struk thermal, dan gambar Bagikan Nota, untuk transaksi Sewa MAUPUN Jual
          Cepat/Tanda Terima Jasa. Contoh isian: "Maks pengembalian 21.00. Lewat dari itu harap konfirmasi via WA."
        </p>
        <Note>
          Selalu membaca nilai TERKINI yang tersimpan di Kelola Usaha (bukan snapshot per transaksi) — kalau diubah,
          struk transaksi lama yang dicetak ulang ikut menampilkan catatan yang baru, bukan yang berlaku saat
          transaksi itu dibuat.
        </Note>
        <p className="font-bold text-xs mt-2">Pengaturan Lanjutan</p>
        <p>
          <Ui>Toleransi telat</Ui>, <Ui>Batas Jam Kembali</Ui>, <Ui>Cara Hitung Denda Telat</Ui>, <Ui>Paket
          Minimal/Maksimal Hari Sewa</Ui>, dan <Ui>Ubah Jadwal paling lambat H-berapa</Ui> (<SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>) dikumpulkan di
          bawah kartu <Ui>Pengaturan Lanjutan</Ui> yang bisa dilipat/dibuka (tombol di bawah Alamat usaha) — jarang
          disentuh sehari-hari, jadi tersembunyi dulu supaya tidak membingungkan saat pertama kali buka Kelola Usaha.
          <Ui>Cara Hitung Durasi Sewa</Ui> dan <Ui>Label Lama Sewa</Ui> tetap tampil langsung di luar kartu ini (lebih
          sering relevan, dan sudah terwakili oleh kartu <Ui>Skema Sewa Kamu</Ui> di atas). Status terbuka/tertutup
          diingat per perangkat (default TERTUTUP di perangkat baru), tidak memengaruhi perangkat/staf lain. Field di
          sini yang juga dikendalikan kartu <Ui>Skema Sewa Kamu</Ui> (Minimal/Maksimal Hari, Cara Hitung Durasi Sewa,
          Label Lama Sewa) punya catatan "Bisa diatur singkat lewat kartu Skema Sewa Kamu ↑" — dan kalau perubahan di
          sini akan membuat skema jadi Kustom, muncul peringatan non-blocking sebelum ditekan <Ui>Simpan Info Usaha</Ui>.
        </p>
        <p className="font-bold text-xs mt-2">Batas Jam Kembali</p>
        <p>
          Di bawah Toleransi telat — pilih <Ui>Ikuti jam ambil</Ui> (default, sama seperti sekarang) atau{' '}
          <Ui>Jam tetap</Ui> (mis. maks 22.00, atau 00.00 + <Ui>Hari berikutnya</Ui> untuk "besoknya maks jam
          segini"). Begitu diisi, batas telat transaksi jadi jam itu di hari kembali — bukan lagi jam ambil barang
          seperti biasanya — tapi Toleransi telat (jam) tetap berlaku di atas batas ini seperti biasa. Cuma berlaku
          untuk transaksi baru yang dicatat setelah disimpan, transaksi yang sudah ada tidak ikut berubah. Kalau
          diisi, baris "Kembali paling lambat" ikut muncul di struk WhatsApp, Nota Sewa, dan halaman Etalase
          publik/status pesanan.
        </p>
        <Note>
          Begitu <Ui>Jam tetap</Ui> diisi, muncul satu kalimat contoh persis di bawah field-nya (mis. "Contoh: ambil
          Jumat 15.00, kembali Minggu. Batasnya Minggu 12.00; dengan toleransi 11 jam, kena denda kalau lewat Senin
          23.00.") — dihitung dari pengaturan Toleransi telat &amp; Jam tetap yang baru diketik, sebelum ditekan
          Simpan, supaya kelihatan dulu akibatnya sebelum benar-benar disimpan. Kalau Cara Hitung Denda Telat (di
          bawahnya) diatur <Ui>Tanpa denda otomatis</Ui>, kalimatnya berubah jadi "dianggap lewat batas" (bukan "kena
          denda") — murni soal bahasa, batas jam-nya sendiri tidak berubah.
        </Note>
        <p className="font-bold text-xs mt-2">Cara Hitung Denda Telat</p>
        <p>
          Di bawah Batas Jam Kembali — lima pilihan: <Ui>Bertahap per 12 jam</Ui> (default, sama seperti sekarang —
          50% tarif tiap blok 12 jam), <Ui>Per hari penuh (24 jam)</Ui> (lewat toleransi 1 menit pun langsung
          dihitung 1 hari, tanpa setengah hari), <Ui>Per jam</Ui> (nominal Rp tetap per transaksi, bukan per alat —
          wajib isi nominal lebih dari Rp0), <Ui>Atur sendiri</Ui> (persen bertingkat sendiri per jam telat, lihat di
          bawah), dan <Ui>Tanpa denda otomatis</Ui> (saran Rp0, rincian disembunyikan). Toleransi telat tetap jadi
          titik mulai hitung di semua pilihan, dan nominal di layar <Ui>Kembalikan</Ui> tetap bisa diisi manual apa
          pun modenya.
        </p>
        <Note>
          Mode <Ui>Per jam</Ui> punya batas atas opsional (aktif default): "Batasi maksimal setara Per hari penuh" —
          supaya telat lama tidak membengkak tanpa batas. Contoh: telat 30 jam dengan Rp10.000/jam harusnya
          Rp300.000, tapi kalau sewa 2 hari Rp30rb/hari, batas atas memotongnya jadi Rp60.000 (setara 2 hari penuh,
          sama seperti kalau pakai mode "Per hari penuh" untuk telat sejumlah jam yang sama).
        </Note>
        <Note>
          Mode <Ui>Atur sendiri</Ui>: isi sendiri sampai 4 tingkat "Setelah X jam telat → Y% dari tarif hari
          berikutnya" (jam harus naik 1-24, persen 1-100% tidak boleh turun antar tingkat — boleh sama). Tiap 24 jam
          penuh otomatis dihitung 100%, berapa pun tingkat tertinggi yang diatur. Contoh preset "25% tiap 6 jam": alat
          Rp30rb/hari, telat 30 jam (toleransi 0) = 1 hari penuh (100% × Rp30rb) + 6 jam sisa (25% × Rp30rb) =
          Rp37.500. Ada 3 tombol preset siap pakai plus "Kosong" untuk mengatur sendiri dari nol. Pindah ke mode lain
          lalu kembali tidak menghapus tingkat yang sudah diisi (pola sama nominal mode Per jam).
        </Note>
        <Note>
          Mode <Ui>Tanpa denda otomatis</Ui>: status "Terlambat" di kartu transaksi & kartu ringkasan berubah jadi
          "Lewat Batas Kembali" (warna abu/oranye, bukan merah) — supaya tidak kelihatan seperti tagihan denda yang
          memang tidak dipungut rental ini. Jumlah jam telat tetap tampil, dan filter "Terlambat" (sekarang "Belum
          Kembali") tetap berfungsi seperti biasa.
        </Note>
        <p className="text-[11px] text-[#6E6853]">
          Berlaku untuk transaksi BARU yang dicatat setelah disimpan — transaksi yang sudah ada tidak ikut berubah.
        </p>
        <p className="font-bold text-xs mt-2">Cara Hitung Durasi Sewa</p>
        <p>
          Pengaturan ini juga ada di kartu <Ui>Info Usaha</Ui>, di bawah Toleransi telat — menentukan berapa "hari"
          yang dihitung untuk harga sewa, struk, nota, dan denda telat bertingkat (<SectionLink id="g-katalog">bagian 5</SectionLink> &amp; <SectionLink id="g-transaksi-aktif">3</SectionLink>) di SELURUH
          aplikasi, termasuk Etalase &amp; Pesanan Online (<SectionLink id="g-etalase">bagian 8</SectionLink>/<SectionLink id="g-pesanan">8b</SectionLink>).
        </p>
        <FieldsTable
          rows={[
            {
              label: 'Per malam',
              desc: 'Default untuk semua usaha. Ambil Sabtu, kembali Minggu = 1 hari. Tanggal ambil dan kembali tidak boleh sama, minimal beda 1 hari — berlaku di Catat Transaksi maupun formulir Pesanan Online di Etalase.',
            },
            {
              label: 'Per hari kalender',
              desc: 'Cara lama. Ambil Sabtu, kembali Minggu = 2 hari. Ambil dan kembali di hari yang sama tetap boleh (dihitung 1 hari).',
            },
          ]}
        />
        <DurationModeIllustration />
        <Note>
          Tampilan di aplikasi selalu memakai kata "hari" (tidak pernah "malam"), apa pun pilihan di sini. Mengganti
          pengaturan ini CUMA berlaku untuk transaksi BARU — transaksi yang sudah dicatat sebelumnya tetap dihitung
          persis seperti saat dibuat, tidak ikut berubah.
        </Note>
        <p className="font-bold text-xs mt-2">Label Lama Sewa</p>
        <p>
          Tampil untuk KEDUA pilihan <Ui>Cara Hitung Durasi Sewa</Ui> di atas — pilih <Ui>Hari</Ui> (default, mis.
          "2 hari") atau <Ui>Hari-malam (2H1M)</Ui> untuk menyamakan istilah di struk/nota dengan kebiasaan sebagian
          vendor outdoor. Contohnya beda tergantung mode: di <Ui>Per malam</Ui>, 1 malam ditulis "2H1M" (2 malam
          "3H2M"); di <Ui>Per hari kalender</Ui>, 2 hari ditulis "2H1M" (4 hari "4H3M") — 1 hari tetap ditulis "1
          hari" biasa (tidak ada "1H0M"). Murni ganti teks — harga tetap dihitung dan ditampilkan "/hari" di Katalog
          &amp; Stok Alat, tidak ada yang berubah soal rumus harga/denda/stok. Tidak ditampilkan di halaman Etalase
          publik.
        </p>
        <p className="font-bold text-xs mt-2">Paket Minimal/Maksimal Hari Sewa</p>
        <p>
          Juga di kartu <Ui>Info Usaha</Ui>, di bawah Cara Hitung Durasi Sewa. Untuk usaha yang sewa per-trip/paket
          (bukan per hari lepas) — mis. maksimal 4 hari dengan harga 1 hari sama dengan 4 hari.
        </p>
        <FieldsTable
          rows={[
            {
              label: 'Minimal hari',
              desc: 'Batas KERAS. Tanggal kembali di bawah minimal tidak bisa dipilih di Catat Transaksi maupun Pesanan Online.',
            },
            {
              label: 'Maksimal hari',
              desc: 'Batas PAKET, bukan batas keras. Catat Transaksi otomatis mengisi tanggal kembali (masih bisa diubah manual, ada peringatan kalau melebihi). Pesanan Online dari Etalase tidak bisa melebihi paket sama sekali.',
            },
          ]}
        />
        <Note>
          Begitu Minimal/Maksimal hari diisi, tanggal kembali terisi otomatis saat tanggal mulai dipilih (di Catat
          Transaksi maupun Etalase) — tidak perlu menghitung sendiri. Kalau KEDUANYA diisi, tanggal kembali diisi ke
          Minimal dulu (bukan Maksimal) — tinggal diubah manual kalau pelanggan mau sewa lebih lama sampai
          Maksimal. Kalau cuma Maksimal yang diisi (tanpa Minimal), tanggal kembali tetap otomatis ke Maksimal
          seperti biasa. Tanggal kembali yang sudah diisi tangan tetap dipertahankan selama masih di antara
          Minimal dan Maksimal — tidak ditimpa ulang tanpa alasan.
        </Note>
        <Note>
          Kosongkan salah satu atau keduanya untuk tanpa batas (perilaku biasa). Harga tetap memakai Harga per hari
          di <Ui>Katalog &amp; Stok Alat</Ui> (<SectionLink id="g-katalog">bagian 5</SectionLink>) — tombol <Ui>Paket N hari</Ui> di form alat mengisi hari ke-2 sampai N
          dengan Rp0 (sudah termasuk harga paket di "Sewa /Hari") DAN hari setelahnya dengan isian <Ui>Tarif lewat
          paket</Ui>. Diganti HANYA berlaku untuk transaksi baru, sama seperti Cara Hitung Durasi Sewa di atas.
        </Note>
        <Note>
          Denda telat untuk paket tetap memakai rumus bertingkat biasa (<SectionLink id="g-transaksi-aktif">bagian 3</SectionLink>),
          dihitung dari "Tarif lewat paket". Contoh paket 4 hari Rp100rb dengan tarif lewat paket Rp20rb: telat
          setengah hari → Rp10rb, telat sehari penuh → Rp20rb. Kalau "Tarif lewat paket" dibiarkan kosong (jadi ikut
          Rp0), aplikasi tidak menyarankan denda otomatis untuk paket itu — vendor isi manual saat Proses
          Pengembalian kalau mau tetap mendenda.
        </Note>
        <p className="font-bold text-xs mt-2">Jenis Pelanggan (Member/Mitra)</p>
        <p>
          Kartu terpisah di bawah Info Usaha (owner-only) — buat jenis pelanggan (mis. "Member" 10%, "Mitra" 15%,
          maksimal 5 jenis) yang nanti dipilih di halaman <SectionLink id="g-pelanggan">Pelanggan</SectionLink> (bagian
          4b). Toggle "Diskon juga untuk barang jual" default OFF — diskon normalnya CUMA memotong total sewa
          alat/paket. Menonaktifkan jenis (ikon tempat sampah) tidak menghapusnya — pelanggan yang sudah punya jenis
          itu tetap menyimpannya, cuma tidak bisa dipilih lagi untuk pelanggan baru.
        </p>
        <p className="pt-1">
          Di bawahnya ada bagian <Ui>Kelola Karyawan</Ui> untuk undang staf lewat link, tanpa perlu bikin
          username/password dari sisi pemilik:
        </p>
        <Steps
          items={[
            <>Pilih peran (<Ui>Karyawan</Ui> atau <Ui>Pemilik (co-owner)</Ui>), lalu tekan <Ui>Buat Link Undangan</Ui>.</>,
            <>Salin link (ikon salin di samping kode) dan kirim ke calon karyawan lewat WhatsApp.</>,
            <>Karyawan membuka link tersebut, daftar/masuk dengan akunnya sendiri, lalu menekan <Ui>Gabung</Ui> — otomatis masuk ke usaha yang sama, tanpa isi form Setup Usaha lagi.</>,
          ]}
        />
        <Note>
          Satu akun hanya bisa terhubung ke satu usaha. Kalau karyawan yang diundang sudah terhubung ke usaha lain,
          dia perlu pakai email lain untuk menerima undangan ini.
        </Note>
        <Note>
          Peran <Ui>Karyawan</Ui> di sini murni label atribusi (siapa yang mencatat transaksi/perubahan) untuk semua
          fitur operasional — karyawan bisa memakai Kalender, Catat Transaksi, Transaksi Aktif, dan Katalog &amp;
          Stok Alat sama seperti pemilik. Satu pengecualian: tab <Ui>Kelola Usaha</Ui> ini sendiri (Info Usaha maupun
          Kelola Karyawan) cuma terlihat dan bisa dipakai oleh pemilik — karyawan tidak bisa mengundang atau
          mengeluarkan anggota tim. Link undangan otomatis kedaluwarsa dalam 7 hari kalau belum dipakai, dan bisa
          dicabut manual kapan saja lewat tombol hapus
          di daftar undangan.
        </Note>
      </Section>

      <Section id="g-etalase" num="8" title="Etalase & Pesanan Online" kicker="Halaman publik read-only berisi katalog alat & kontak usahamu — sudah bisa dipakai sekarang, gratis, tanpa login.">
        <p>
          Nyalakan toggle <Ui>Aktifkan Etalase Online</Ui> untuk dapat link publik (mis.{' '}
          <span className="font-mono text-xs">toko.sewalog.com/nama-usahamu</span>) yang bisa dibagikan ke siapa saja
          lewat WhatsApp/Instagram bio — dibuka tanpa perlu login, menampilkan nama usaha, kota, deskripsi, alamat,
          jam operasional (boleh satu baris ringkas, atau dipecah per hari kalau jamnya beda-beda — mis. "SENIN:
          12.00–22.00" di baris pertama, "SELASA-SABTU: 09.00–22.00" di baris berikutnya), tombol WhatsApp, dan
          katalog alat (foto, kategori, harga). Untuk alat dengan harga per hari biasa, harganya tetap tampil
          "Rp X / hari" seperti biasa. Untuk alat yang diatur harga paketnya lewat "Paket N hari" (<SectionLink id="g-katalog">bagian 5</SectionLink>),
          halaman ini otomatis menampilkan "Rp X / N hari" (harga total paketnya, bukan per hari) supaya calon
          pelanggan tidak salah kira itu tarif harian — atau "Rp X / sewa" kalau panjang paketnya belum jelas
          dari pengaturan alat itu (mis. belum diisi Minimal hari). Kalau katalognya
          punya lebih dari satu kategori, muncul pill filter di atas daftar alat supaya pengunjung bisa lompat
          langsung ke kategori yang dicari; foto tiap alat juga bisa di-zoom (tekan foto, muncul ukuran penuh)
          buat lihat detail sebelum tanya lebih lanjut. Pengunjung juga bisa isi tanggal ambil &amp; kembali di
          halaman itu untuk lihat sisa unit tersedia per alat sepanjang periode itu (bukan cuma satu hari) — kalau
          ada hari di tengah periode yang stoknya lebih sedikit, angka yang ditampilkan ikut angka terendah itu,
          bukan cuma hari pertama.
        </p>
        <Note>
          Kalau ada isian yang belum kamu simpan (termasuk toggle <Ui>Aktifkan Etalase Online</Ui> itu sendiri),
          muncul bar kecil di bagian bawah bertuliskan "Ada perubahan yang belum disimpan" dengan tombol
          <Ui>Simpan</Ui> — dan kalau kamu coba pindah tab atau menutup halaman tanpa menekan Simpan dulu, akan
          muncul konfirmasi supaya perubahanmu tidak hilang tanpa sadar. Kalau slug/link Etalase-nya sudah pernah
          disimpan tapi togglenya sedang OFF, muncul pengingat "Etalase belum aktif — pelanggan belum bisa membuka
          link ini" tepat di bawah toggle — supaya tidak ada yang mengira link-nya sudah bisa dibuka padahal belum
          disimpan aktif.
        </Note>
        <Note>
          Supaya Etalase-mu muncul di pencarian Google, isi minimal satu alat, paket, atau barang jual aktif —
          halaman yang masih kosong ("Katalog alat belum ditambahkan") sengaja ditandai agar tidak diindeks
          Google, karena belum ada isi yang berguna bagi pencari.
        </Note>
        <Note>
          Paket yang kamu buat di <Ui>Katalog &amp; Stok Alat</Ui> (<SectionLink id="g-katalog">bagian 5</SectionLink>) otomatis tampil di katalog sebagai
          kategori <Ui>📦 Paket</Ui> tersendiri di pill filter (langsung setelah <Ui>Semua</Ui>) — cuma kalau paketnya
          aktif DAN semua alat di dalamnya juga aktif. Di filter <Ui>Semua</Ui>, kartu paket tampil lebih dulu
          sebelum alat satuan. Kartu paket menampilkan foto (foto paket kalau diisi, atau otomatis foto alat
          pertama di dalamnya kalau tidak), isi paket, dan harga — termasuk harga coret + "Hemat Rp..." kalau
          paketnya pakai potongan. Sisa paket yang bisa dipesan dihitung dari sisa alat komponennya sendiri (bukan
          stok terpisah) — kalau salah satu alat di dalam paket habis, paketnya ikut tampil habis. Tips: foto semua
          isi paket dalam satu frame (ditata di lantai/alas) supaya pelanggan langsung tahu isinya.
        </Note>
        <Note>
          <strong>Ini bukan toko online/checkout</strong> — tidak ada pembayaran online sungguhan di halaman
          publiknya. Secara default calon penyewa cuma bisa cek ketersediaan lalu diarahkan chat WhatsApp, sama
          seperti alur manual yang sudah berjalan sekarang. Kalau fitur <Ui>Pesanan Online</Ui> (<SectionLink id="g-pesanan">bagian 8b</SectionLink>) kamu
          nyalakan, pengunjung bisa kirim formulir pesanan langsung dari halaman ini juga — tapi itu cuma formulir,
          bukan pembayaran, pesanannya tetap kamu yang Konfirmasi manual.
        </Note>
        <p>
          Slug (bagian akhir link) otomatis terisi dari nama usaha saat pertama diaktifkan — bisa diedit manual,
          asal masih unik dan cuma huruf kecil/angka/tanda hubung. Kalau usaha lain sudah pakai slug yang sama
          (mis. nama usaha yang mirip), langsung kelihatan sambil ketik ("Slug ini sudah dipakai usaha lain") —
          tidak perlu tunggu sampai tekan Simpan. Alamat dan nomor WhatsApp publik di sini otomatis terisi awal dari{' '}
          <Ui>Info Usaha</Ui> (<SectionLink id="g-kelola-usaha">bagian 7</SectionLink>) — tapi begitu disimpan, keduanya independen, boleh diubah beda dari Info
          Usaha kapan saja (mis. usahamu punya nomor CS terpisah, atau alamat publik yang sengaja beda dari alamat
          internal di struk).
        </p>
        <p>
          Di bagian bawah form ada kartu <Ui>Media Sosial</Ui> — isi username saja (boleh tempel link lengkap,
          otomatis diambil usernamenya) untuk Instagram, TikTok, Facebook, Threads, dan YouTube, plus satu kolom{' '}
          <Ui>Lainnya</Ui> untuk link lengkap (mis. Linktree, atau kalau link Facebook/YouTube-mu berbentuk
          profile.php/channel yang tidak punya username). Ikonnya muncul kecil di bawah nama usaha di halaman
          publik, dan diulang lagi di footer — kosongkan semuanya kalau tidak mau tampil sama sekali.
        </p>
        <p>
          Kartu <Ui>Google Maps</Ui> di bawahnya punya dua isian terpisah: <Ui>Link Bagikan Google Maps</Ui> (dari
          Google Maps: buka lokasimu → tombol "Bagikan" → salin link) jadi tombol "Buka di Google Maps" di halaman
          publik, dan <Ui>Kode Sematkan peta</Ui> opsional (dari Google Maps: tombol "Bagikan" → tab "Sematkan
          peta" → salin SELURUH kode HTML, lalu tempel di kotak ini) jadi peta kecil "Ketuk untuk lihat" di footer
          halaman publik — petanya baru benar-benar dimuat begitu pengunjung mengetuk kotak itu, supaya tidak
          menghabiskan kuota pengunjung yang cuma mau lihat katalog. Isian ini hanya menerima kode resmi dari
          Google Maps — kalau salin dari sumber lain, akan ditolak dengan pesan jelas saat Simpan. Toggle{' '}
          <Ui>Tampilkan link lokasi di struk WA &amp; Nota A4</Ui> (default mati) menambahkan baris "Lokasi:" di
          struk/nota kalau kamu mau pelanggan langsung dapat link Maps di sana juga.
        </p>
        <Note>
          Kalau usahamu punya Barang Jual aktif (<Ui>Katalog &amp; Stok Alat</Ui> → <Ui>Barang Jual</Ui>,{' '}
          <SectionLink id="g-katalog">bagian 5</SectionLink>), itu otomatis ikut tampil di Etalase sebagai kategori{' '}
          <Ui>🛒 Barang Jual</Ui> tersendiri di pill filter (paling akhir), dan kartunya muncul paling bawah di
          filter <Ui>Semua</Ui> — harganya tampil "Rp X" saja (tanpa "/hari", karena bukan alat sewa), jasa diberi
          label <Ui>Jasa</Ui>, dan stoknya menampilkan <Ui>Tersedia (N)</Ui> / <Ui>Habis</Ui> (kartunya jadi pudar)
          / <Ui>Tersedia</Ui> saja tanpa angka untuk jasa. Jasa TETAP tidak bisa masuk keranjang sama sekali
          (pengunjung diarahkan tombol "Tanya via WhatsApp" atau teks "Beli di toko") — tapi barang NON-jasa
          sekarang dapat tombol <Ui>Tambah</Ui>+stepper (maks 10 unit gabungan per pesanan), yang BARU muncul
          setelah pengunjung memilih minimal satu alat/paket sewa ke keranjang. Alat/paket terakhir dihapus dari
          keranjang → barang jual ikut dikosongkan otomatis + pesan singkat, karena pesanan Pesanan Online tidak
          boleh berisi barang jual tanpa alat sewa sama sekali. Stoknya TIDAK ditahan saat pesanan masuk — baru
          berkurang betulan setelah kamu tekan <Ui>Simpan</Ui> di <Ui>Konfirmasi</Ui> (pola sama alat sewa).
        </Note>
        <Note>Sama seperti Kelola Usaha, tab ini cuma terlihat dan bisa diakses oleh pemilik.</Note>
      </Section>

      <Section
        id="g-pesanan"
        num="8b"
        title="Pesanan Online"
        kicker="Pelanggan bisa kirim formulir pesanan langsung dari Etalase — tetap kamu yang Konfirmasi lewat Catat Transaksi biasa, bukan checkout otomatis."
      >
        <p>
          Semua pengaturan ada di tab <Ui>Etalase &amp; Pesanan Online</Ui>, di kartu "Pesanan Online" (di bawah kartu
          Etalase Online). Urutan menyalakannya:
        </p>
        <Steps
          items={[
            <>
              Aktifkan dulu <Ui>Etalase Online</Ui> (<SectionLink id="g-etalase">bagian 8</SectionLink>) — Pesanan Online tidak bisa dinyalakan kalau Etalase-nya
              masih mati.
            </>,
            <>
              Pilih minimal satu <strong>cara bayar</strong> (Transfer Bank/QRIS/Tunai saat ambil) dan isi detailnya
              (nomor rekening, gambar QRIS, dsb) — tombol <Ui>Terima pesanan online</Ui> cuma bisa dinyalakan kalau
              sudah ada minimal satu cara bayar aktif. Kalau usahamu punya lebih dari satu rekening, tekan{' '}
              <Ui>+ Tambah rekening</Ui> di bawah Transfer Bank (sampai 5) — rekening pertama otomatis jadi{' '}
              <Ui>Rekening Utama</Ui>, urutannya bisa diatur lewat tombol panah naik/turun, dan ada tombol{' '}
              <Ui>Hapus</Ui> (minta konfirmasi dulu) kalau sudah tidak dipakai. Semua rekening aktif akan ditampilkan
              ke pelanggan sebagai kartu terpisah (masing-masing punya tombol <Ui>Salin nomor</Ui> sendiri) di halaman
              status pesanannya setelah kamu Konfirmasi.
            </>,
            <>
              Kalau cara bayar yang aktif lebih dari satu, pelanggan WAJIB memilih <strong>Rencana Bayar</strong>{' '}
              (Transfer/QRIS/Tunai) sendiri di formulir pesanan — kalau cuma satu cara bayar aktif, otomatis
              terpilih. Pilihan ini cuma rencana awal (bukan pembayaran sungguhan), ditampilkan di kartu "Pesanan
              masuk" dan ikut terisi otomatis saat kamu Konfirmasi (masih bisa diubah).
            </>,
            <>
              Isi <strong>Nomor WA admin untuk pesanan online</strong> — sampai 3 nomor (label tetap <Ui>Admin
              1</Ui>/<Ui>Admin 2</Ui>/<Ui>Admin 3</Ui>, tidak bisa diganti nama), supaya lebih dari satu orang bisa
              bantu tanggapi pesanan lewat WA. <Ui>Admin 1</Ui> boleh dikosongkan — otomatis pakai nomor WA publik
              Etalase (<SectionLink id="g-etalase">bagian 8</SectionLink>). <Ui>Admin 2</Ui>/<Ui>Admin 3</Ui> opsional, isi
              kalau memang ada admin lain yang ikut pegang HP toko.
            </>,
            <>
              Atur <strong>DP (uang muka)</strong> kalau mau (opsional) — "Tidak wajib", persen dari total, atau
              nominal tetap. Pelanggan lihat angka DP-nya setelah pesanannya kamu Konfirmasi (lihat bagian "Apa yang
              pelanggan lihat" di bawah).
            </>,
            <>
              Isi <strong>Syarat &amp; Ketentuan</strong> sewa kalau mau (opsional, lihat penjelasan lengkap di bawah)
              — bisa pakai tombol <Ui>Pakai contoh</Ui> sebagai titik awal, lalu diedit sesuai usahamu.
            </>,
            <>
              Atur <strong>Batas konfirmasi (jam)</strong> — berapa lama pesanan menunggu sebelum otomatis
              kedaluwarsa kalau belum sempat kamu tanggapi (2-72 jam, default 24). Pesanan yang kedaluwarsa tidak
              bisa dikonfirmasi lagi — pelanggan diarahkan pesan ulang atau chat WA langsung.
            </>,
            <>
              Terakhir, nyalakan toggle <Ui>Terima pesanan online</Ui> lalu <Ui>Simpan</Ui>. Begitu aktif, tombol
              "Pesan Sekarang" muncul di halaman Etalase publikmu.
            </>,
          ]}
        />
        <Note>
          Kalau Pesanan Online aktif, judul kecil di halaman Etalase berubah jadi "Katalog &amp; Pesan Online",
          supaya pelanggan tahu mereka bisa memesan langsung.
        </Note>

        <p className="font-bold text-[#26302B] text-sm pt-1">Menangani pesanan yang masuk</p>
        <p>
          Pesanan baru muncul di tab <Ui>Transaksi Aktif</Ui>, bagian "Pesanan masuk" (dengan badge angka di tab
          navigasi) — bukan langsung jadi transaksi, cuma permintaan yang menunggu kamu tanggapi. Dua tombol:
        </p>
        <FieldsTable
          rows={[
            {
              label: 'Konfirmasi',
              desc: 'Membuka form Catat Transaksi yang sudah terisi dari data pesanan (nama, nomor WA, tanggal, alat/paket) — tinggal dicek/dilengkapi (jaminan, dsb) lalu Simpan seperti transaksi biasa. Begitu disimpan, pesanan ini resmi jadi transaksi aktif dan hilang dari daftar "Pesanan masuk".',
            },
            {
              label: 'Tolak',
              desc: 'Isi alasan (opsional, akan terlihat pelanggan di halaman status mereka) lalu Tolak — tidak ada transaksi yang dibuat. Pelanggan bisa lihat alasannya dan diarahkan chat WA atau pesan ulang.',
            },
          ]}
        />
        <Note>
          Pelanggan juga bisa pesan <Ui>Paket</Ui> (<SectionLink id="g-etalase">bagian 8</SectionLink>), bukan cuma alat satuan — daftar "Pesanan masuk" dan
          form Konfirmasi menampilkannya sebagai "Paket X ×N" + rincian isinya, bukan alat lepas tak terhubung.
          Kalau paketnya sudah diubah atau dinonaktifkan sejak pesanan itu masuk (mis. kamu edit resepnya di
          Katalog), form Konfirmasi tetap otomatis mengisi alat-alatnya satu per satu (dari data pesanan asli) +
          peringatan kecil supaya kamu cek ulang jumlah &amp; harganya — bukan dibiarkan kosong begitu saja.
        </Note>
        <Note>
          Pelanggan juga bisa menambahkan Barang Jual non-jasa ke pesanannya (setelah memilih minimal satu alat
          sewa, lihat <SectionLink id="g-etalase">bagian 8</SectionLink>) — daftar "Pesanan masuk" menampilkannya
          sebagai baris 🛒 terpisah dari alat, dan form Konfirmasi otomatis mengisinya juga dengan harga dari
          katalog SAAT kamu Konfirmasi (bukan harga saat pesanan masuk). Barang yang sejak itu sudah kamu
          nonaktifkan atau ubah jadi Jasa akan dihapus otomatis dari isian + peringatan singkat; stok yang kurang
          tetap diisikan + peringatan, supaya kamu yang memutuskan (tambah stok dulu, atau kurangi jumlahnya).
        </Note>
        <p>
          Kalau dibiarkan sampai lewat <Ui>Batas konfirmasi</Ui>, pesanan otomatis berubah status jadi kedaluwarsa
          (dicek ulang tiap kali kamu buka tab Transaksi Aktif) — hilang dari "Pesanan masuk", tidak bisa dikonfirmasi
          lagi, dan pelanggan lihat status "Kedaluwarsa" di halaman mereka.
        </p>

        <p className="font-bold text-[#26302B] text-sm pt-1">Apa yang pelanggan lihat</p>
        <p>
          Setelah kirim pesanan, pelanggan diarahkan ke halaman status pribadi (link unik, bukan untuk dibagikan
          sembarangan) yang menunjukkan status pesanannya (Menunggu konfirmasi, Dikonfirmasi, Ditolak, atau
          Kedaluwarsa).
          Informasi cara bayar (nomor rekening, QRIS, atau nominal DP/total yang harus dibayar) <strong>cuma muncul
          setelah kamu Konfirmasi</strong> — sebelum itu pelanggan cuma lihat ringkasan pesanannya dan Total sewa
          (harga katalog), belum ada instruksi bayar apa pun.
        </p>
        <p>
          Halaman status itu juga menampilkan tombol kirim WA — satu tombol per nomor <Ui>Admin</Ui> yang kamu isi
          (lihat langkah di atas), lengkap dengan catatan "Cukup hubungi salah satu admin" kalau nomornya lebih dari
          satu, supaya pelanggan tidak kirim pesan yang sama ke semua admin sekaligus. Tiap halaman status juga punya{' '}
          <strong>kode pesanan 6 karakter</strong> (mis. "607B5D") yang sama persis dengan yang tampil di kartu
          "Pesanan masuk"-mu di atas — kalau pelanggan kebetulan menghubungi admin yang berbeda dari yang pertama
          kali dia pakai, kode ini yang dipakai buat mencocokkan itu pesanan yang mana (pesan WA-nya sendiri juga
          sudah otomatis menyertakan kode + link status ini, jadi biasanya tidak perlu dicocokkan manual).
        </p>
        <Note>
          <strong>Sewalog tidak pernah menerima atau menyimpan dana dari pelanggan.</strong> Transfer/QRIS/tunai
          langsung ke rekening atau tangan usahamu sendiri — Sewalog cuma menampilkan info pembayaran yang kamu isi
          sendiri, tidak ikut proses transaksi uangnya sama sekali.
        </Note>
        <Note>
          Info rekening/QRIS yang dilihat pelanggan dibekukan PERSIS seperti saat kamu Konfirmasi pesanan itu — kalau
          sesudahnya kamu ganti/hapus rekening di Pesanan Online, pesanan yang SUDAH dikonfirmasi tetap menampilkan
          info lama (tidak ikut berubah diam-diam), supaya pelanggan tidak bingung tiba-tiba transfer ke rekening
          yang berbeda dari yang pertama kali ditampilkan.
        </Note>

        <p className="font-bold text-[#26302B] text-sm pt-1">Syarat &amp; Ketentuan sewa</p>
        <p>
          Kalau diisi, pelanggan WAJIB centang setuju sebelum bisa kirim pesanan — kotak centangnya di formulir
          pelanggan HANYA muncul kalau Syarat &amp; Ketentuan sudah diisi. Kalau Pesanan Online aktif tapi belum
          diisi sama sekali, muncul pengingat oranye "Belum ada Syarat &amp; Ketentuan..." di kartu ini dengan
          tombol <Ui>Isi sekarang</Ui> yang langsung menggulir ke bagian ini. Teksnya juga muncul di halaman
          Etalase (bagian "Syarat Sewa", terlihat siapa saja meski Pesanan Online sedang mati) supaya calon penyewa
          bisa baca duluan sebelum datang. Tiap kali kamu ubah teksnya, Sewalog menyimpan <strong>versi mana yang
          disetujui pelanggan saat itu</strong> sebagai bukti — kalau nanti kamu edit lagi teksnya, pesanan-pesanan
          lama tetap menunjukkan versi yang benar-benar mereka setujui waktu itu, bukan ikut berubah ke versi
          terbaru. Kalau kamu sempat ubah teksnya SETELAH pelanggan buka form tapi SEBELUM mereka kirim, sistem
          otomatis minta mereka baca ulang versi terbaru dan centang lagi — supaya tidak ada yang tercatat setuju ke
          sesuatu yang tidak pernah mereka baca.
        </p>
      </Section>

      <Section
        id="g-notifikasi"
        num="8c"
        title="Notifikasi Pesanan Online"
        kicker="Diberi tahu di perangkatmu sendiri begitu ada pesanan baru dari Etalase Online, walau Sewalog tidak sedang dibuka."
      >
        <p>
          Kartu <Ui>Notifikasi Pesanan Online</Ui> ada di tab <Ui>Transaksi Aktif</Ui>, di dekat bagian "Pesanan
          masuk" — tekan <Ui>Aktifkan</Ui> dan izinkan notifikasi saat browser bertanya. Ini{' '}
          <strong>per perangkat</strong>, bukan per akun: kalau kamu buka Sewalog dari HP dan laptop, aktifkan di
          masing-masing. Isi notifikasinya sengaja singkat (nama pelanggan, jumlah alat, tanggal ambil-kembali) —
          tanpa nomor WA, harga, atau alamat, supaya tetap aman kalau terbaca di layar kunci. Ada juga tombol{' '}
          <Ui>Kirim notifikasi uji</Ui> untuk memastikan notifikasi di perangkatmu benar-benar jalan.
        </p>
        <p>
          <strong>Di Android/desktop</strong>, langsung bisa diaktifkan dari browser biasa. <strong>Di iPhone</strong>,
          notifikasi cuma bisa aktif setelah Sewalog ditambahkan ke Layar Utama (tombol <Ui>Bagikan</Ui> di Safari →{' '}
          <Ui>Tambah ke Layar Utama</Ui>) — kartu di atas akan menunjukkan petunjuk ini otomatis kalau terdeteksi
          dibuka dari Safari biasa.
        </p>
        <div id="g-notifikasi-denied">
          <p className="font-bold text-xs mt-2">Kalau izin terlanjur ditolak</p>
          <p className="text-xs text-[#6E6853] mb-1">
            Begitu browser/HP menolak izin notifikasi, kartu di atas tidak akan bertanya lagi secara otomatis —
            harus diizinkan ulang manual lewat pengaturan, caranya beda tergantung cara Sewalog dibuka:
          </p>
          <FieldsTable
            rows={[
              { label: 'Android, lewat Chrome', desc: 'Ikon gembok/⋮ di address bar → Setelan situs → Notifikasi → Izinkan.' },
              {
                label: 'Android, sudah dipasang',
                desc: 'Tekan lama ikon Sewalog di layar utama → Info aplikasi → Notifikasi → Aktifkan.',
              },
              {
                label: 'iPhone, sudah dipasang',
                desc: 'Pengaturan (bukan di dalam Sewalog) → Notifikasi → Sewalog → Izinkan Notifikasi.',
              },
              { label: 'Laptop (Chrome/Edge)', desc: 'Ikon gembok di address bar → Notifikasi → Izinkan.' },
            ]}
          />
          <Note>
            Kartu <Ui>Notifikasi Pesanan Online</Ui> otomatis menampilkan salah satu petunjuk di atas yang paling
            sesuai begitu izin ditolak, lengkap dengan tautan balik ke sini. Selama izinnya masih diblokir, menekan{' '}
            <Ui>Coba Lagi</Ui> cuma menampilkan pesan "Masih diblokir..." (browser tidak bisa menanyakan ulang izin
            yang sudah ditolak) — begitu diizinkan lewat pengaturan dan kamu kembali ke Sewalog, status diperbarui
            OTOMATIS (tidak perlu muat ulang halaman) dan tombol <Ui>Aktifkan</Ui> muncul lagi.
          </Note>
        </div>
      </Section>

      {SHOW_TOKO_ONLINE_TAB && (
        <Section id="g-toko" num="8d" title="Toko Online" kicker="Belum jadi fitur — halaman ini buat lihat seberapa banyak pemilik usaha yang tertarik.">
          <p>
            Tab ini menjelaskan rencana <strong>toko online berbayar</strong> per usaha (mis.{' '}
            <span className="font-mono text-xs">app.sewalog.com/nama-tokomu</span>) supaya pelanggan bisa lihat
            ketersediaan dan transaksi <strong>sekaligus bayar online</strong> sendiri tanpa chat WhatsApp dulu.
            Fiturnya <strong>belum dibangun</strong> — tab ini sengaja ditampilkan lebih dulu buat lihat seberapa
            banyak pemilik usaha yang tertarik, lewat tombol <Ui>Tertarik? Kasih Tahu Kami</Ui> yang membuka WhatsApp.
          </p>
          <Note>
            Beda dari <Ui>Etalase Online</Ui> (<SectionLink id="g-etalase">bagian 8</SectionLink>) yang murni etalase informasi dan sudah bisa dipakai sekarang
            — tab ini soal transaksi/pembayaran online sungguhan, yang butuh evaluasi lebih dulu (lisensi, kesiapan
            pilot) sebelum dibangun.
          </Note>
          <Note>Sama seperti Kelola Usaha, tab ini cuma terlihat dan bisa diakses oleh pemilik.</Note>
        </Section>
      )}

      <Section id="g-langganan" num="9" title="Langganan" kicker="Status masa aktif usahamu, tingkat harga, dan cara konfirmasi pembayaran — rental baru coba gratis 14 hari sejak daftar.">
        <p>
          Rental baru bisa <strong>coba Sewalog gratis 14 hari sejak daftar</strong>, tanpa kartu kredit. Setelah itu
          harga tampil di kartu <Ui>Bayar Langganan</Ui> di tab ini, sesuai tingkat harga usahamu.
        </p>
        <FieldsTable
          rows={[
            { label: 'Aktif', desc: 'Normal, semua fitur bisa dipakai seperti biasa.' },
            {
              label: 'Masa Tenggang',
              desc: 'Masa aktif baru habis — semua fitur masih bisa dipakai, tapi usaha ini akan jadi Hanya-baca kalau tidak diperpanjang sebelum masa tenggangnya habis.',
            },
            {
              label: 'Hanya-baca',
              desc: 'Masa tenggang sudah habis — transaksi BARU terkunci (tidak bisa Catat Transaksi lagi), tapi transaksi yang sedang berjalan tetap bisa diselesaikan/dikembalikan seperti biasa.',
            },
          ]}
        />
        <p>
          Pembayaran dikonfirmasi <strong>manual lewat WhatsApp</strong>, bukan otomatis. Kartu <Ui>Info
          Pembayaran</Ui> (nomor rekening) tampil di bagian atas tab ini, langsung diikuti kartu <Ui>Bayar
          Langganan</Ui> di bawahnya — pilih paket Bulanan/Tahunan, lalu pakai tombol <Ui>Salin nominal</Ui>/<Ui>Salin
          nomor rekening</Ui> untuk transfer, dan tombol <Ui>Kirim bukti via WhatsApp</Ui> di kartu yang sama untuk
          mengirim bukti transfer sekaligus info paket yang dipilih ke Sewalog. Riwayat pembayaran yang sudah
          tercatat juga ada di tab ini, dikonfirmasi manual oleh tim Sewalog.
        </p>
        <p>
          Ada tiga tingkat harga: <strong>Pendiri</strong> (Rp39.000/bulan — untuk rental yang sudah bergabung atau
          ikut wawancara sebelum 31 Desember 2026; pendaftaran tingkat ini <strong>sudah ditutup</strong> untuk rental
          baru, tapi yang sudah mendapatkannya tetap memakainya seperti biasa), <strong>Perkenalan</strong> (Rp49.000/bulan{' '}
          <strong>selama 12 bulan pertama, lalu Rp69.000/bulan</strong> — untuk yang mulai berlangganan paling lambat
          31 Desember 2027), dan <strong>Normal</strong> (langsung Rp69.000/bulan, mulai 2028). Tingkat Pendiri lanjut
          ke harga Perkenalan (bukan langsung Normal) setelah 12 bulan pertama, dan harga itu berlaku{' '}
          <strong>selamanya</strong> — TIDAK akan dicabut walau langganan Pendiri sempat terputus dan dibayar lagi
          belakangan (beda dari tingkat Perkenalan biasa, yang kuncinya hilang kalau terputus lebih dari masa
          tenggang lalu harus mengikuti jendela Perkenalan yang masih berlaku seperti pelanggan baru). Nominal pasti
          untuk usahamu tampil di kartu <Ui>Bayar Langganan</Ui>; harga ketiga tingkat ada di bagian Harga di
          sewalog.com.
        </p>
        <Note>Sama seperti Kelola Usaha, tab ini cuma terlihat dan bisa diakses oleh pemilik.</Note>
      </Section>

      <Section
        id="g-langganan-hadiah"
        num="9a"
        title="Hadiah"
        kicker="Kadang tim Sewalog mengirim hadiah hari tambahan masa aktif — klaim sendiri lewat kartu ini."
      >
        <p>
          Kartu <Ui>Hadiah</Ui> di tab <Ui>Langganan</Ui> cuma muncul kalau ada hadiah yang BELUM kamu klaim. Hadiah
          ini dikirim manual oleh tim Sewalog (misalnya sebagai bagian dari program apresiasi pengguna) — bukan
          otomatis dari aktivitas tertentu, dan bukan pengganti klaim bonus <Ui>Ajak Rental Lain</Ui> di bagian 9b.
        </p>
        <Steps
          items={[
            <>Kalau ada hadiah, kartunya tampil dengan catatan singkat dan jumlah hari tambahan (mis. "+10 hari masa
              aktif").</>,
            <>Tekan <Ui>Klaim</Ui> — masa aktif usahamu langsung bertambah sesuai jumlah hari itu, dan tanggal aktif
              sampai yang baru langsung tampil di kartu yang sama.</>,
          ]}
        />
        <Note>
          Tanpa angka Rupiah sama sekali — murni hari tambahan. Boleh diklaim kapan saja, termasuk saat usaha sedang
          Hanya-baca (klaim langsung mengaktifkannya lagi), dan menekan <Ui>Klaim</Ui> dua kali tidak menambah hari
          dua kali.
        </Note>
      </Section>

      <Section
        id="g-langganan-referral"
        num="9b"
        title="Ajak Rental Lain"
        kicker="Bagikan kode ajakanmu — begitu rental lain mulai berlangganan, kamu dapat bonus +30 hari masa aktif gratis."
      >
        <p>
          Tiap usaha punya <strong>kode ajakan</strong> sendiri (dibuat otomatis dari nama usaha), ditampilkan di tab{' '}
          <Ui>Langganan</Ui> lengkap dengan tombol <Ui>Salin</Ui> dan <Ui>Bagikan ke WA</Ui> — pesannya sudah berisi
          link daftar dengan kode ajakanmu terisi otomatis.
        </p>
        <Steps
          items={[
            <>Bagikan kode atau link ke pemilik rental lain yang belum pakai Sewalog.</>,
            <>Mereka mendaftar lewat link itu (atau mengetik kode manual di form daftar) — kode cuma bisa dipakai SAAT
              mendaftar, tidak bisa ditambahkan belakangan.</>,
            <>Begitu rental yang diajak <strong>membayar langganan untuk pertama kalinya</strong>, ajakan itu
              berubah jadi <strong>&quot;Bonus siap diklaim&quot;</strong> di daftar ajakanmu.</>,
            <>Tekan <Ui>Klaim +30 hari</Ui> — masa aktif usahamu langsung bertambah 30 hari. Kalau langganan sedang
              terkunci, klaim langsung mengaktifkannya lagi.</>,
          ]}
        />
        <p>
          Rental yang diajak juga dapat <strong>+30 hari otomatis</strong> saat pembayaran pertamanya berhasil — tidak
          perlu klaim manual di sisi mereka. Bonus <strong>tidak hangus</strong> dan tidak ada batas jumlah ajakan
          per tahun.
        </p>
        <Note>
          Satu usaha hanya bisa diajak satu kali, dan tidak bisa mengajak/diajak dirinya sendiri. Daftar ajakan di
          tab ini hanya menampilkan nama rental yang kamu ajak, bukan data lain milik mereka.
        </Note>
      </Section>

      <Section
        id="g-langganan-ulasan"
        num="9c"
        title="Ulasan untuk Sewalog"
        kicker="Ceritakan pengalaman pakai Sewalog — boleh dipakai di website/Instagram Sewalog sesuai izin yang kamu pilih."
      >
        <p>
          Kartu <Ui>Ulasan untuk Sewalog</Ui> di tab <Ui>Langganan</Ui> punya kotak teks (maks 1.000 karakter) dan
          bintang 1–5 (opsional) — bisa diubah kapan saja lewat tombol <Ui>Simpan Ulasan</Ui>. Kalau menulis/mengubah
          teksnya, minimal <strong>50 karakter</strong> (sesudah spasi dirapikan) sebelum bisa disimpan — penghitung
          N/50 tampil di bawah kotak teks. Ganti bintang saja, tanpa mengubah teks, tidak kena batas ini walau teks
          lamanya di bawah 50 karakter.
        </p>
        <p>
          Menulis ulasan asli (minimal 50 karakter) bisa dapat hadiah +10 hari masa aktif, dicek dan dikirim manual
          oleh tim Sewalog lewat kartu <Ui>Hadiah</Ui> (<SectionLink id="g-langganan-hadiah">bagian 9a</SectionLink>)
          — bukan otomatis begitu disimpan.
        </p>
        <p>Setiap kali menyimpan, kamu wajib memilih salah satu izin publikasi:</p>
        <FieldsTable
          rows={[
            { label: 'Dengan nama', desc: 'Ulasan boleh ditampilkan dengan nama rental dan kota kamu.' },
            {
              label: 'Disamarkan',
              desc: 'Ulasan boleh ditampilkan, tapi nama rental disamarkan — mis. "Rental alat camping di {kota}".',
            },
            { label: 'Internal saja', desc: 'Ulasan tidak dipublikasikan, hanya dibaca tim Sewalog.' },
          ]}
        />
        <Note>
          Izin bisa diubah atau ditarik kapan saja. Kalau ditarik, ulasan tidak dipakai di konten baru dan dihapus
          dari website dalam ±7 hari.
        </Note>
      </Section>

      <Section id="g-catatan" num="A." title="Catatan Penting">
        <ul className="list-disc pl-5 space-y-1.5 text-xs text-[#26302B]">
          <li><strong>Mobile-first</strong> — semua alur inti (kalender, catat transaksi, transaksi aktif) didesain dipakai sambil berdiri di depan rak alat, bukan di depan laptop.</li>
          <li><strong>Data selalu real-time</strong> — Sewalog sengaja tidak menyimpan data offline/cache agresif, supaya stok yang tampil tidak pernah basi dan menyebabkan double-booking.</li>
          <li><strong>Isolasi data per usaha</strong> — setiap usaha hanya bisa melihat data miliknya sendiri. Satu akun cuma bisa terhubung ke satu usaha (lihat <SectionLink id="g-setup">bagian 1</SectionLink> &amp; <SectionLink id="g-kelola-usaha">7</SectionLink>).</li>
          <li>
            <strong>Syarat &amp; kebijakan privasi</strong> — baca{' '}
            <a
              href="https://sewalog.com/syarat"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[#2B4739]"
            >
              Syarat &amp; Ketentuan
            </a>{' '}
            dan{' '}
            <a
              href="https://sewalog.com/privasi"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[#2B4739]"
            >
              Kebijakan Privasi
            </a>{' '}
            Sewalog untuk detail lengkap soal data yang disimpan dan cara kami memperlakukannya.
          </li>
          <li><strong>Wilayah</strong>: bisa dipakai rental di seluruh Indonesia (WIB, WITA, dan WIT — atur zona waktu di Kelola Usaha).</li>
          <li>
            <strong>Keamanan &amp; keandalan data</strong> — datamu disimpan di server cloud di luar Indonesia (Asia Tenggara), terenkripsi, dan terpisah per rental. Rental lain tidak bisa melihat datamu.
            <br />
            Tips (khusus pemilik): ekspor <SectionLink id="g-riwayat">Riwayat</SectionLink> ke Excel sebulan sekali dan simpan di HP atau Google Drive-mu sendiri sebagai cadangan pribadi.
            <br />
            Kalau Sewalog sedang tidak bisa dibuka, kabari kami lewat{' '}
            <a
              href={getWhatsAppShareUrl(SEWALOG_SUPPORT_WHATSAPP, 'Halo, saya mau laporan Sewalog sedang tidak bisa dibuka.')}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[#2B4739]"
            >
              WhatsApp 0896-4945-4000
            </a>.
          </li>
        </ul>
      </Section>

      <a
        href={feedbackUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-[#DBD5C1] text-[#2B4739] text-sm font-semibold hover:bg-[#F1EEE2] transition"
      >
        <MessageCircle className="w-4 h-4" />
        Kirim Masukan / Keluhan lewat WhatsApp
      </a>
    </div>
  );
}
