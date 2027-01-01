import { useEffect, useRef, useState } from 'react';

// Foto kecil di daftar pilih Catat Transaksi/Ubah Alat (brief 1 Jan
// 2027, permintaan Varisha -- lihat research/keputusan/2027-01-01-foto-
// alat-di-catat-transaksi.md). Dipakai untuk alat, paket, dan barang
// jual -- satu komponen kecil supaya tidak diduplikasi di dua modal.
//
// Lazy: foto BARU dimuat (elemen <img> baru dipasang ke DOM) begitu
// baris ini terlihat di layar, pola sama CustomerPhotoThumbnail (commit
// 40ce9a1, tahap 2a) -- bedanya di sini tidak ada fetch API (image_url
// sudah langsung dari katalog, bukan lewat endpoint tertanda-tangan),
// jadi yang dihemat murni jumlah request gambar ke R2/browser, bukan
// panggilan backend.
//
// Ukuran TETAP (~40px) baik sebelum maupun sesudah gambar dimuat, dan
// sama persis untuk alat tanpa foto (placeholder kosong) -- supaya
// baris daftar tidak goyang tinggi.
export function CatalogThumbnail({
  imageUrl,
  alt,
  onOpenPreview,
}: {
  imageUrl: string | null;
  alt: string;
  onOpenPreview: (url: string, alt: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!imageUrl) return;
    const node = rootRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [imageUrl]);

  if (!imageUrl) {
    return (
      <div
        ref={rootRef}
        className="w-10 h-10 rounded-lg border border-[#DBD5C1] bg-[#F1EEE2] shrink-0"
        aria-hidden="true"
      />
    );
  }

  return (
    <div ref={rootRef} className="shrink-0">
      {/* type="button" + preventDefault/stopPropagation -- baris ini
          selalu dibungkus <label> yang punya checkbox; tanpa ini, tap
          foto akan ikut memicu toggle checkbox lewat perilaku bawaan
          label (brief eksplisit: tekan foto TIDAK BOLEH ikut mencentang/
          menambah jumlah). */}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenPreview(imageUrl, alt);
        }}
        aria-label={`Perbesar foto ${alt}`}
        className="block w-10 h-10 rounded-lg overflow-hidden border border-[#DBD5C1] bg-[#F1EEE2]"
      >
        {visible && <img src={imageUrl} alt={alt} className="w-full h-full object-cover" />}
      </button>
    </div>
  );
}
