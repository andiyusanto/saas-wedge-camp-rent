# Panduan Gaya Artikel Blog Sewalog

Catatan internal, tidak ikut di-deploy (bukan di `landing/public/`). Dipakai sebagai acuan waktu menulis atau merapikan artikel blog.

## Bahasa

- Pakai "kamu", bukan "Anda" atau "pengguna".
- Satu kalimat maksimal sekitar 20 kata. Kalau lebih panjang, pecah jadi dua kalimat — jangan sambung pakai tanda pisah (—) kalau bisa dipisah jadi kalimat baru.
- Tanda pisah (—) dan kurung sesedikit mungkin. Satu tanda pisah per kalimat, jangan ditumpuk.
- Kata sehari-hari dulu: "untung" bukan "margin", "uang muka" bukan hanya "DP" tanpa penjelasan, "pengingat" bukan "reminder".
- Istilah rental/pendakian (DP, carrier, 2H1M, tektok, dsb) boleh dipakai, tapi:
  - dijelaskan sekali di penyebutan pertama dalam artikel,
  - dan artinya dicek dulu sebelum dipakai — jangan asumsi. Contoh: tektok = naik-turun gunung di hari yang sama, tanpa menginap. Ini BEDA dari paket 2H1M/3H2M yang menginap.

## Tingkat formalitas: semi-formal

- Sesuai `knowladge/brand-brief.md`: kata baku yang tetap ringan. Pakai "untuk, mengatur, tidak, membuat, sedang" — BUKAN "buat, ngatur, nggak, bikin, lagi". Tetap sapaan "kamu", kalimat pendek, tanpa bahasa surat resmi.
- Hindari kata percakapan berikut, ganti dengan padanan semi-formal (satu kata satu padanan, jangan menulis ulang kalimat):
  - nggak / gak / enggak → tidak
  - bikin → membuat
  - ngatur → mengatur
  - nganggur → menganggur
  - aja → saja
  - banget → sangat (perhatikan urutan kata: "sangat ramai", bukan "ramai sangat")
  - kayak / kayaknya → seperti / sepertinya
  - gimana → bagaimana
  - nunggu / nungguin → menunggu
  - ngobrol → mengobrol
  - dong / sih → biasanya dihilangkan saja (kata penegas, tidak ada padanan formal langsung)
  - udah → sudah
  - gini / gitu → begini / begitu
  - pengen → ingin
  - masukin → memasukkan
  - mutusin → memutuskan
  - balikin → mengembalikan
  - ketuker → tertukar
  - numpuk → menumpuk
  - nolak → menolak
  - ribet → boleh diganti "repot" kalau lebih wajar di kalimat itu
- Untuk judul artikel berpola "Biar Gak X", ganti jadi "Supaya Tidak X" — kata kunci utama tetap sama, slug/URL tidak berubah.
- Kutipan langsung dari pelanggan/rental (kalau ada, dalam tanda petik dan jelas atribusinya) boleh tetap pakai bahasa sehari-hari apa adanya — jangan diformalkan.
- Istilah rental/pendakian (DP, 2H1M, tektok, dsb) tidak termasuk kata yang diformalkan — tetap seperti aturan di atas.
- **Pengecualian khusus** (keputusan Andi 1 Jan 2027, lihat `research/keputusan/2027-01-01-pengecualian-ngobrol-ajakan-kontak.md`): judul ajakan penutup landing "Masih Ragu? Ngobrol Dulu Saja" dan tombol "Ngobrol Dulu Yuk" (LandingPage.tsx + semua artikel blog) sengaja TIDAK memakai padanan "mengobrol" di atas. Ini pengecualian untuk dua teks ini saja — jangan dipakai sebagai alasan mengganti kata lain jadi tidak baku, dan jangan dikembalikan ke "Mengobrol".

## Peringatan / disclaimer

- Maksimal satu kalimat peringatan per bagian (per `<h2>`), tidak lebih. Kalau ada dua paragraf dengan contoh angka di bagian yang sama, cukup satu yang menyebut "ini cuma contoh".

## Nama fitur

- Tulis nama fitur Sewalog persis seperti di aplikasi: Catat Transaksi, Etalase Online, Kalender Ketersediaan, Transaksi Aktif, Riwayat, Laporan, Paket Alat, Barang Jual, Catat Pembayaran, dst. Jangan disingkat atau diparafrase.

## Jangan hilangkan informasi

- Saat menyingkat kalimat, angka, langkah, dan syarat yang disebutkan HARUS tetap ada. Memendekkan kalimat tidak boleh membuang fakta — cuma boleh membuang kata yang tidak menambah arti.
