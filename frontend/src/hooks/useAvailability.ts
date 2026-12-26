import { useMemo } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useApiResource } from './useApiResource';

export type AvailabilityStatus = 'tersedia' | 'sisa_sedikit' | 'penuh';

// Opsi B Tahap 2 (brief 17 Nov 2026) -- transaksi aktif yang SUDAH TELAT
// (today zona rental > end_date, belum dikembalikan) yang mengunci alat
// ini. TIDAK PERNAH dikirim lewat jalur publik (Etalase/get_public_availability).
export type OverdueBooking = {
  booking_number: string | null;
  customer_name: string | null;
  end_date: string;
  quantity: number;
};

export type AvailabilityItem = {
  id: string;
  code: string | null;
  name: string;
  category: string | null;
  variant: string | null;
  size: string | null;
  color: string | null;
  image_url: string | null;
  total_units: number;
  price_per_day: number;
  remaining: number[];
  status: AvailabilityStatus[];
  overdue_bookings: OverdueBooking[];
};

export type AvailabilityResponse = {
  days: string[];
  items: AvailabilityItem[];
};

// Brief biaya 26 Des 2026 (Log Ingestion Supabase): sampel log 26 Des
// menunjukkan poll Kalender ini sendirian ~45% dari seluruh log (tiap
// poll memicu beberapa query backend). Dinaikkan dari 30 detik -- yang
// SEBELUMNYA dipilih dengan alasan "stok paling kritis dijaga segar,
// risiko double-booking" -- jadi 60 detik murni untuk MENGURANGI
// FREKUENSI POLL TAMPILAN, BUKAN melonggarkan jaminan konsistensi stok:
// validasi stok YANG SEBENARNYA MENENTUKAN (create_booking_atomic,
// migration 070/090, dalam advisory lock + cek ulang DI DALAM transaksi
// saat Simpan) TIDAK disentuh sama sekali oleh perubahan ini -- angka
// yang tampil di layar Kalender cuma bisa selisih maksimal ~1 menit lebih
// basi dari sebelumnya (30 detik -> 60 detik), tapi staf tetap TIDAK
// BISA menyimpan transaksi yang melebihi stok sungguhan: backend menolak
// 409 di titik Simpan terlepas dari kapan tampilan terakhir di-poll.
const POLL_MS = 60_000;

export function useAvailability(session: Session | null, days = 7, startDate?: string) {
  const path = useMemo(() => {
    const params = new URLSearchParams({ days: String(days) });
    if (startDate) params.set('start_date', startDate);
    return `/api/availability?${params.toString()}`;
  }, [days, startDate]);

  const { data, loading, error } = useApiResource<AvailabilityResponse>(session, path, { pollMs: POLL_MS });

  return { data, loading, error };
}
