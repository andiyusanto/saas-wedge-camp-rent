import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

// Gelombang 2 Bagian B (Google Maps, brief 1 Des 2026) -- fetch RINGAN
// (2 kolom saja, bukan usePublicPage() penuh yang membawa pengaturan
// pembayaran/Pesanan Online yang tidak relevan di sini) SEKALI per
// business, dipakai TrackingScreen/HistoryScreen/RescheduleModal/
// UbahAlatModal untuk mengisi ReceiptData.mapsUrl saat membangun Nota.
// Resolusi toggle (show_maps_on_receipt mati -> null) dilakukan DI SINI
// supaya semua pemanggil cukup pakai nilainya apa adanya tanpa mengulang
// logika kondisional show_maps_on_receipt di tiap tempat.
export function useReceiptMapsUrl(businessId: string | null) {
  const [receiptMapsUrl, setReceiptMapsUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !businessId) {
      setReceiptMapsUrl(null);
      return;
    }
    let cancelled = false;
    supabase
      .from('public_pages')
      .select('maps_url, show_maps_on_receipt')
      .eq('business_id', businessId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setReceiptMapsUrl(data?.show_maps_on_receipt && data.maps_url ? data.maps_url : null);
      });
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  return receiptMapsUrl;
}
