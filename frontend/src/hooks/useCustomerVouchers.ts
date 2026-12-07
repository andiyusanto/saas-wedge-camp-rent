import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

// Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) -- bacaan
// read-only lewat Supabase langsung (RLS select-only member, satu-
// satunya jalur TULIS adalah create_booking_atomic/
// reverse_voucher_effects_for_cancelled_booking). Dipakai
// NewBookingModal.tsx ("Voucher tersedia (N), terapkan?") dan
// CustomersScreen.tsx (progres + riwayat).
export type CustomerVoucher = {
  id: string;
  status: 'tersedia' | 'terpakai' | 'dicabut';
  voucher_type: 'nominal' | 'percent' | 'percent_capped';
  voucher_value: number;
  voucher_percent_cap: number | null;
  milestone_count: number;
  issued_at: string;
  used_at: string | null;
  used_by_booking_id: string | null;
  revoked_at: string | null;
};

const SELECT_FIELDS =
  'id, status, voucher_type, voucher_value, voucher_percent_cap, milestone_count, issued_at, used_at, used_by_booking_id, revoked_at';

export function useCustomerVouchers(customerId: string | null | undefined) {
  const [vouchers, setVouchers] = useState<CustomerVoucher[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabase || !customerId) {
      setVouchers([]);
      return;
    }
    setLoading(true);
    const { data } = await supabase
      .from('customer_vouchers')
      .select(SELECT_FIELDS)
      .eq('customer_id', customerId)
      .order('issued_at', { ascending: true });
    setVouchers((data as unknown as CustomerVoucher[]) ?? []);
    setLoading(false);
  }, [customerId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const available = vouchers.filter((v) => v.status === 'tersedia');

  return { vouchers, available, loading, refresh };
}

// Progres "3/5 sewa menuju voucher" (halaman Pelanggan) -- dihitung dari
// JUMLAH baris ledger yang masih berlaku (revoked_at is null) untuk
// pelanggan ini, MODULO N (sama rumus dengan sequence_no di
// create_booking_atomic). N null/0 (voucher nonaktif atau belum diatur)
// -> null (tidak ditampilkan).
export async function fetchVoucherProgress(
  customerId: string,
  everyN: number | null
): Promise<{ current: number; target: number } | null> {
  if (!supabase || !everyN || everyN < 1) return null;
  const { count } = await supabase
    .from('customer_voucher_rental_counts')
    .select('id', { count: 'exact', head: true })
    .eq('customer_id', customerId)
    .is('revoked_at', null);
  const total = count ?? 0;
  const current = total % everyN;
  return { current, target: everyN };
}
