import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Sama dengan REFETCH_THROTTLE_MS di useSubscription.ts -- jaga jarak
// minimal antar refetch (buka tab Langganan / tab browser jadi visible
// lagi) supaya tidak membanjiri request.
const REFETCH_THROTTLE_MS = 30_000;

export type SubscriptionPayment = {
  id: string;
  amount: number;
  // Tabel subscription_payments (migration 044) TIDAK punya kolom
  // `period_days` -- yang tersimpan adalah `period_start`/`period_end`
  // (tanggal). `period_days` dihitung di sini (inklusif kedua ujung,
  // pola sama `period_start_date + p_period_days - 1 = new_active_until`
  // di record_subscription_payment) supaya UI yang sudah ada (label
  // "N hari" di Riwayat Pembayaran/Nota langganan) tidak perlu berubah.
  period_days: number;
  method: string;
  note: string | null;
  created_at: string;
};

type SubscriptionPaymentRow = {
  id: string;
  amount: number;
  period_start: string;
  period_end: string;
  method: string;
  note: string | null;
  created_at: string;
};

function daysBetweenInclusive(start: string, end: string): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / msPerDay) + 1;
}

async function fetchPayments(businessId: string): Promise<SubscriptionPayment[]> {
  const { data, error: err } = await supabase!
    .from('subscription_payments')
    .select('id, amount, period_start, period_end, method, note, created_at')
    .eq('business_id', businessId)
    .order('created_at', { ascending: false });
  if (err) throw err;
  return ((data ?? []) as SubscriptionPaymentRow[]).map((row) => ({
    id: row.id,
    amount: row.amount,
    period_days: daysBetweenInclusive(row.period_start, row.period_end),
    method: row.method,
    note: row.note,
    created_at: row.created_at,
  }));
}

// Baca-saja — satu-satunya jalur TULIS ke tabel ini adalah RPC
// record_subscription_payment (migration 044, admin-only); vendor cuma
// SELECT lewat policy owner_select_own_subscription_payments.
export function useSubscriptionPayments(businessId: string | null) {
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedAtRef = useRef(0);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!supabase || !businessId) {
        setPayments([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const next = await fetchPayments(businessId);
        if (!cancelled) setPayments(next);
      } catch (err) {
        if (!cancelled) {
          console.error('useSubscriptionPayments load', err);
          setPayments([]);
          setError(toFriendlyErrorMessage(err, 'load'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    lastFetchedAtRef.current = Date.now();
    load();
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  // Pola sama useSubscription.ts refetch() -- dipicu tab Langganan dibuka
  // / tab browser jadi visible lagi (bug 16 Des 2026), SILENT (tidak
  // pernah menyalakan `loading`) + throttle, supaya riwayat pembayaran
  // di Langganan ikut muncul tanpa reload manual setelah admin mencatat
  // pembayaran baru.
  const refetch = useCallback(() => {
    if (!supabase || !businessId) return;
    const now = Date.now();
    if (now - lastFetchedAtRef.current < REFETCH_THROTTLE_MS) return;
    lastFetchedAtRef.current = now;

    fetchPayments(businessId)
      .then((next) => setPayments(next))
      .catch(() => {
        // Refetch diam-diam gagal -- biarkan data lama apa adanya.
      });
  }, [businessId]);

  return { payments, loading, error, refetch };
}
