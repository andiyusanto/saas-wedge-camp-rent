import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { apiFetch } from '../lib/api';
import {
  getCachedCustomerPhotoUrl,
  setCachedCustomerPhotoUrl,
  invalidateCachedCustomerPhotoUrl,
} from '../lib/customerPhotoCache';
import { ImagePreviewModal } from './ImagePreviewModal';

// Audit privasi 2 Nov 2026 — foto penyewa tidak lagi di bucket publik,
// jadi tidak ada URL tetap untuk ditaruh langsung di <img src>. Komponen
// ini minta link presigned (umur 15 menit dari sisi R2/backend -- lihat
// SIGNED_URL_EXPIRY_SECONDS di backend/src/lib/r2.ts).
//
// Dipindah dari TrackingScreen.tsx ke file terpisah (brief optimasi log
// tahap 2a, 1 Jan 2027) -- dua alasan: (a) branch Ubah Alat (466dde9)
// juga menyentuh TrackingScreen.tsx, file terpisah menjaga diffnya kecil;
// (b) menambah IntersectionObserver di sini TIDAK menyentuh logika
// transaksi/stok/harga apa pun, murni cara memuat gambar.
//
// Kenapa IntersectionObserver, bukan "ambil semua saat render": log
// Supabase 31 Des menunjukkan ±50 permintaan tiap kali Transaksi Aktif
// dibuka (satu per kartu ber-foto, SEKALIGUS saat layar render), puncak
// 251/15 menit -- padahal kartu yang masih di bawah layar (belum
// di-scroll) tidak perlu foto-nya sama sekali sampai benar-benar
// terlihat. Cache tahap 1 (customerPhotoCache.ts) TETAP dipakai sebagai
// lapis di bawahnya, TIDAK diganti -- kalau sudah di-cache (window
// masih berlaku), foto tampil LANGSUNG tanpa menunggu intersection sama
// sekali (tidak ada request jaringan yang perlu ditunda), observer
// cuma menggerbang PERMINTAAN JARINGAN yang benar-benar baru.
export function CustomerPhotoThumbnail({ session, bookingId }: { session: Session; bookingId: string }) {
  const [url, setUrl] = useState<string | null>(() => getCachedCustomerPhotoUrl(bookingId));
  // Perbesar foto penyewa (brief 18 Des 2026, permintaan vendor Varisha) --
  // pakai URL yang SUDAH ADA di thumbnail, tidak refetch saat dibuka.
  const [previewOpen, setPreviewOpen] = useState(false);
  const retriedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Sudah pernah memicu permintaan jaringan (cache hit ATAU request yang
  // sudah dikirim) -- mencegah IntersectionObserver memicu fetch dobel
  // kalau elemen masuk-keluar-masuk lagi viewport saat scroll naik-turun.
  const requestedRef = useRef(Boolean(getCachedCustomerPhotoUrl(bookingId)));

  useEffect(() => {
    // Sudah ada di cache -- tampil langsung, tidak perlu observer sama
    // sekali (tidak ada permintaan jaringan yang perlu ditunda).
    const cached = getCachedCustomerPhotoUrl(bookingId);
    if (cached) {
      setUrl(cached);
      return;
    }

    const node = rootRef.current;
    if (!node) return;

    function fetchPhoto() {
      if (requestedRef.current) return;
      requestedRef.current = true;
      apiFetch<{ url: string }>(session, `/api/bookings/${bookingId}/customer-photo`)
        .then((body) => {
          setCachedCustomerPhotoUrl(bookingId, body.url);
          setUrl(body.url);
        })
        .catch(() => {
          // Tidak ada foto, atau link gagal dibuat — diam saja, thumbnail
          // cuma tidak tampil (bukan error blocking, foto ini opsional).
        });
    }

    // Tanpa IntersectionObserver di lingkungan ini (mis. jsdom saat test,
    // sangat jarang di browser sungguhan) -- jatuh balik ke perilaku
    // lama (ambil langsung) daripada foto tidak pernah tampil sama sekali.
    if (typeof IntersectionObserver === 'undefined') {
      fetchPhoto();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          fetchPhoto();
          observer.disconnect();
        }
      },
      // rootMargin positif -- mulai ambil sedikit SEBELUM kartu benar-benar
      // masuk layar, supaya foto sudah siap saat staf selesai men-scroll
      // (jeda nyaris tidak terasa), bukan menunggu pas di tengah layar.
      { rootMargin: '200px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [session, bookingId]);

  const handleImgError = () => {
    // Retry tunggal -- link ternyata sudah kedaluwarsa lebih cepat dari
    // margin yang diasumsikan (mis. jam klien/server meleset). Bukan loop:
    // kalau link BARU pun gagal lagi, retriedRef sudah true, diam saja.
    if (retriedRef.current) return;
    retriedRef.current = true;
    invalidateCachedCustomerPhotoUrl(bookingId);
    apiFetch<{ url: string }>(session, `/api/bookings/${bookingId}/customer-photo`)
      .then((body) => {
        setCachedCustomerPhotoUrl(bookingId, body.url);
        setUrl(body.url);
      })
      .catch(() => {
        setUrl(null);
      });
  };

  if (!url) return <div ref={rootRef} className="w-9 h-9 shrink-0" aria-hidden="true" />;
  return (
    <>
      <div ref={rootRef} className="contents">
        <button
          type="button"
          onClick={() => setPreviewOpen(true)}
          className="shrink-0 rounded-full"
          aria-label="Perbesar foto penyewa"
        >
          <img
            src={url}
            alt="Foto penyewa"
            onError={handleImgError}
            className="w-9 h-9 rounded-full object-cover border border-[#DBD5C1]"
          />
        </button>
      </div>
      {previewOpen && <ImagePreviewModal url={url} alt="Foto penyewa" onClose={() => setPreviewOpen(false)} />}
    </>
  );
}
