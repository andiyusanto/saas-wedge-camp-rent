import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';

// Lightbox sederhana — tap foto alat di Katalog & Stok Alat atau Kalender
// Ketersediaan untuk lihat gambar lebih besar, tanpa keluar dari app
// (permintaan Andi, 29 Okt), dipakai juga untuk foto penyewa di Transaksi
// Aktif (brief 18 Des 2026, permintaan vendor Varisha) -- dipakai di tiga
// tempat, jadi dipisah sendiri daripada diduplikasi. Tutup lewat tombol X,
// tap di luar foto (backdrop), atau Esc -- SELALU aktif ketiganya, sama
// untuk semua pemakai (tidak ada lagi perbedaan perilaku per layar).
export function ImagePreviewModal({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <ModalBackdrop onClick={onClose}>
      <ModalPanel className="max-w-lg w-full max-h-[85vh] flex flex-col items-center">
        <div className="relative" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={onClose}
            className="absolute -top-3 -right-3 w-10 h-10 flex items-center justify-center bg-[#FBFAF4] border border-[#DBD5C1] rounded-full text-[#26302B] shadow-sm"
            aria-label="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
          {loadError ? (
            <div className="w-72 max-w-full h-72 max-h-[80vh] rounded-2xl bg-[#F1EEE2] border border-[#DBD5C1] flex items-center justify-center p-6 text-center">
              <p className="text-sm text-[#6E6853]">Foto gagal dimuat, tutup lalu buka lagi</p>
            </div>
          ) : (
            <img
              src={url}
              alt={alt}
              className="max-w-full max-h-[80vh] rounded-2xl object-contain shadow-lg"
              onError={() => setLoadError(true)}
            />
          )}
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
