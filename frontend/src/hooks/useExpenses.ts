import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

// Catat Pengeluaran sederhana (brief D#21, 2 Jan 2027, migration 106) --
// Sewalog TETAP bukan aplikasi akuntansi, v1 SENGAJA tanpa penyusutan/
// pajak/neraca/lampiran foto nota. Sejak migration 107 (2 Jan 2027):
// pemilik tetap lihat/ubah/hapus semua tanpa batas -- karyawan cuma
// boleh lihat dan ubah/hapus punya SENDIRI, dan cuma di HARI YANG SAMA
// saat dibuat (RLS expense_editable_today(), zona waktu rental). Laporan
// (fetchExpensesInRange dkk di bawah) TETAP dipanggil hanya dari layar
// owner-only (LaporanScreen.tsx), tidak berubah. created_by_name SEKARANG
// diisi server-side oleh trigger (pemilik -> nama usaha, karyawan ->
// email akunnya) -- TIDAK dikirim dari sini lagi, supaya tidak bisa
// dipalsukan. Soft-delete lewat UPDATE deleted_at (TANPA DELETE SQL sama
// sekali, tidak ada policy untuk itu) -- lihat migrations/107_expenses_employee_access.sql.

export type ExpenseCategory = 'cuci' | 'perbaikan' | 'beli_alat' | 'lainnya';

export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  cuci: 'Cuci',
  perbaikan: 'Perbaikan',
  beli_alat: 'Beli Alat',
  lainnya: 'Lainnya',
};

export type Expense = {
  id: string;
  expense_date: string; // YYYY-MM-DD
  category: ExpenseCategory;
  amount: number;
  note: string | null;
  created_by: string;
  created_by_name: string | null;
  created_at: string;
};

const SELECT_FIELDS = 'id, expense_date, category, amount, note, created_by, created_by_name, created_at';

export function useExpenses(businessId: string, year: number, month: number) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const monthStr = String(month).padStart(2, '0');
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const { data, error: err } = await supabase
      .from('expenses')
      .select(SELECT_FIELDS)
      .eq('business_id', businessId)
      .is('deleted_at', null)
      .gte('expense_date', `${year}-${monthStr}-01`)
      .lte('expense_date', `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (err) {
      setError(err.message);
      setExpenses([]);
    } else {
      setError(null);
      setExpenses((data as Expense[]) ?? []);
    }
    setLoading(false);
  }, [businessId, year, month]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function addExpense(input: {
    expense_date: string;
    category: ExpenseCategory;
    amount: number;
    note: string | null;
  }): Promise<{ error: string | null }> {
    if (!supabase) return { error: 'Supabase tidak tersedia' };
    const { error: err } = await supabase.from('expenses').insert({
      business_id: businessId,
      expense_date: input.expense_date,
      category: input.category,
      amount: input.amount,
      note: input.note,
    });
    if (err) return { error: err.message };
    await refresh();
    return { error: null };
  }

  const NOT_ALLOWED_MESSAGE = 'Catatan ini sudah tidak bisa diubah lagi (punya orang lain, atau bukan hari ini).';

  async function updateExpense(
    id: string,
    input: { expense_date: string; category: ExpenseCategory; amount: number; note: string | null },
  ): Promise<{ error: string | null }> {
    if (!supabase) return { error: 'Supabase tidak tersedia' };
    const { data, error: err } = await supabase
      .from('expenses')
      .update({
        expense_date: input.expense_date,
        category: input.category,
        amount: input.amount,
        note: input.note,
      })
      .eq('id', id)
      .select('id');
    if (err) return { error: err.message };
    if (!data || data.length === 0) return { error: NOT_ALLOWED_MESSAGE };
    await refresh();
    return { error: null };
  }

  async function softDeleteExpense(id: string): Promise<{ error: string | null }> {
    if (!supabase) return { error: 'Supabase tidak tersedia' };
    const { data, error: err } = await supabase
      .from('expenses')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
      .select('id');
    if (err) return { error: err.message };
    if (!data || data.length === 0) return { error: NOT_ALLOWED_MESSAGE };
    await refresh();
    return { error: null };
  }

  return { expenses, loading, error, refresh, addExpense, updateExpense, softDeleteExpense };
}

// Laporan (Per Bulan & Per Hari, basis expense_date, bukan timestamp --
// DATE biasa, tidak perlu konversi zona) -- paginasi 1.000 baris (pola
// fetchBookingPaymentsInRange, useHistory.ts), dipanggil TERPISAH dari
// hook CRUD di atas supaya LaporanScreen.tsx tidak perlu render
// ExpensesScreen/subscribe ke list bulan berjalan.
async function fetchExpensesInRange(
  businessId: string,
  fromDate: string,
  toDate: string,
): Promise<{ rows: { expense_date: string; category: ExpenseCategory; amount: number; note: string | null }[]; error: string | null }> {
  if (!supabase) return { rows: [], error: null };

  const PAGE_SIZE = 1000;
  const { count, error: countError } = await supabase
    .from('expenses')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .is('deleted_at', null)
    .gte('expense_date', fromDate)
    .lte('expense_date', toDate);
  if (countError) return { rows: [], error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageResults = await Promise.all(
    Array.from({ length: totalPages }, (_, pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      return supabase!
        .from('expenses')
        .select('expense_date, category, amount, note, id')
        .eq('business_id', businessId)
        .is('deleted_at', null)
        .gte('expense_date', fromDate)
        .lte('expense_date', toDate)
        .order('expense_date', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
    }),
  );

  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { rows: [], error: firstError.message };

  const rows = pageResults.flatMap(
    (r) => (r.data ?? []) as { expense_date: string; category: ExpenseCategory; amount: number; note: string | null }[],
  );
  return { rows, error: null };
}

export async function fetchExpensesInYear(businessId: string, year: number) {
  return fetchExpensesInRange(businessId, `${year}-01-01`, `${year}-12-31`);
}

export async function fetchExpensesInMonth(businessId: string, year: number, month: number) {
  const monthStr = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return fetchExpensesInRange(businessId, `${year}-${monthStr}-01`, `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`);
}
