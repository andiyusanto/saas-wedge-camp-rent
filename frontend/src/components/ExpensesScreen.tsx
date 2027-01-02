import { useMemo, useState } from 'react';
import { BanknoteArrowDown, Pencil, Trash2, X } from 'lucide-react';
import { useExpenses, EXPENSE_CATEGORY_LABEL } from '../hooks/useExpenses';
import type { Expense, ExpenseCategory } from '../hooks/useExpenses';
import { MoneyInput } from './MoneyInput';
import { numberToCanonicalDigits } from '../utils/money';
import { formatIDR, formatDateIndo, todayStr, toDateStrInTz } from '../utils/formatters';
import { DateHint } from './DateHint';

// Catat Pengeluaran sederhana (brief D#21, 2 Jan 2027, keputusan
// research/keputusan/2026-12-31-catat-pengeluaran-sederhana-kandidat.md,
// peminta Benteng Outdoor). Sewalog TETAP BUKAN aplikasi akuntansi --
// v1 SENGAJA tanpa penyusutan/pajak/neraca/lampiran foto nota, murni
// catatan tanggal+kategori+nominal+catatan. Sejak migration 107 (2 Jan
// 2027, research/keputusan/2027-01-02-pengeluaran-akses-karyawan.md):
// karyawan juga boleh memakai menu ini, tapi cuma melihat dan mengubah/
// menghapus catatannya sendiri, dan cuma di hari yang sama saat dibuat
// (zona waktu rental) -- tombol Ubah/Hapus disembunyikan kalau bukan
// haknya, RLS tetap jadi penegak sungguhan kalau ada yang mencoba lewat
// jalur lain. Pemilik tetap lihat/ubah/hapus semua tanpa batas. Laporan
// (baris Pengeluaran/Sisa) TETAP owner-only, tidak dibuka di sini.

const CATEGORIES: ExpenseCategory[] = ['cuci', 'perbaikan', 'beli_alat', 'lainnya'];

type FormState = {
  id: string | null; // null = tambah baru, terisi = sedang mengubah
  expense_date: string;
  category: ExpenseCategory;
  amountDigits: string;
  note: string;
};

function emptyForm(): FormState {
  return { id: null, expense_date: todayStr(), category: 'lainnya', amountDigits: '', note: '' };
}

export function ExpensesScreen({
  businessId,
  businessTimezone,
  role,
  currentUserId,
}: {
  businessId: string;
  businessTimezone?: string | null;
  role: string | null;
  currentUserId: string;
}) {
  const isOwner = role === 'owner';
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const { expenses, loading, error, addExpense, updateExpense, softDeleteExpense } = useExpenses(businessId, year, month);

  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const totalBulanIni = useMemo(() => expenses.reduce((sum, e) => sum + e.amount, 0), [expenses]);

  const years = useMemo(() => {
    const arr: number[] = [];
    for (let y = now.getFullYear(); y >= now.getFullYear() - 3; y--) arr.push(y);
    return arr;
  }, [now]);

  function canEditExpense(e: Expense): boolean {
    if (isOwner) return true;
    if (e.created_by !== currentUserId) return false;
    return toDateStrInTz(new Date().toISOString(), businessTimezone) === toDateStrInTz(e.created_at, businessTimezone);
  }

  function startEdit(e: Expense) {
    setForm({ id: e.id, expense_date: e.expense_date, category: e.category, amountDigits: numberToCanonicalDigits(e.amount), note: e.note ?? '' });
    setFormError(null);
  }

  function cancelEdit() {
    setForm(emptyForm());
    setFormError(null);
  }

  async function handleSubmit() {
    const amount = Number(form.amountDigits || '0');
    if (!form.expense_date) {
      setFormError('Tanggal wajib diisi.');
      return;
    }
    if (!amount || amount <= 0) {
      setFormError('Nominal wajib lebih dari Rp0.');
      return;
    }
    if (form.note.length > 200) {
      setFormError('Catatan maksimal 200 karakter.');
      return;
    }
    setSaving(true);
    setFormError(null);
    const note = form.note.trim() ? form.note.trim() : null;
    const result = form.id
      ? await updateExpense(form.id, { expense_date: form.expense_date, category: form.category, amount, note })
      : await addExpense({
          expense_date: form.expense_date,
          category: form.category,
          amount,
          note,
        });
    setSaving(false);
    if (result.error) {
      setFormError(result.error);
      return;
    }
    cancelEdit();
  }

  async function handleDelete(id: string) {
    setConfirmDeleteId(null);
    await softDeleteExpense(id);
    if (form.id === id) cancelEdit();
  }

  return (
    <div className="space-y-4">
      <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h2 className="text-lg font-bold text-[#26302B] flex items-center gap-2">
          <BanknoteArrowDown className="w-5 h-5 text-[#2B4739]" /> Catat Pengeluaran
        </h2>
        <p className="text-xs text-[#6E6853]">
          Sewalog bukan aplikasi akuntansi — ini cuma catatan uang keluar (cuci, perbaikan, beli alat, dll), tanpa penyusutan, pajak, atau neraca.
        </p>
        {!isOwner && (
          <p className="text-xs text-[#6E6853]">
            Kamu cuma bisa melihat catatanmu sendiri. Catatan bisa diubah atau dihapus hanya di hari yang sama saat dibuat.
          </p>
        )}
      </div>

      <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <h3 className="font-bold text-[#26302B] text-sm">{form.id ? 'Ubah Pengeluaran' : 'Tambah Pengeluaran'}</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-[#26302B] mb-1 text-sm">Tanggal *</label>
            <input
              type="date"
              value={form.expense_date}
              onChange={(e) => setForm((f) => ({ ...f, expense_date: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
            />
            <DateHint value={form.expense_date} />
          </div>
          <div>
            <label className="block font-semibold text-[#26302B] mb-1 text-sm">Nominal (Rp) *</label>
            <MoneyInput
              value={form.amountDigits}
              onChange={(digits) => setForm((f) => ({ ...f, amountDigits: digits }))}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-bold text-base"
            />
          </div>
        </div>

        <div>
          <label className="block font-semibold text-[#26302B] mb-1 text-sm">Kategori *</label>
          <div className="grid grid-cols-4 gap-2">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setForm((f) => ({ ...f, category: cat }))}
                className={`px-2 py-2 rounded-xl border text-xs font-semibold transition ${
                  form.category === cat
                    ? 'bg-[#2B4739] border-[#2B4739] text-white'
                    : 'bg-white border-[#DBD5C1] text-[#26302B] hover:bg-[#F1EEE2]'
                }`}
              >
                {EXPENSE_CATEGORY_LABEL[cat]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block font-semibold text-[#26302B] mb-1 text-sm">Catatan (opsional)</label>
          <textarea
            value={form.note}
            onChange={(e) => setForm((f) => ({ ...f, note: e.target.value.slice(0, 200) }))}
            maxLength={200}
            rows={2}
            className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base"
            placeholder="Mis. ganti tali carrier"
          />
          <div className="text-xs text-[#6E6853] text-right mt-0.5">{form.note.length}/200</div>
        </div>

        {formError && <div className="text-sm text-[#A8412E] font-semibold">{formError}</div>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving}
            className="flex-1 px-4 py-2 rounded-xl bg-[#2B4739] text-white font-semibold text-sm disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : form.id ? 'Simpan Perubahan' : 'Tambah Pengeluaran'}
          </button>
          {form.id && (
            <button type="button" onClick={cancelEdit} className="px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-semibold text-sm">
              Batal
            </button>
          )}
        </div>
      </div>

      <div className="bg-[#FBFAF4] p-4 rounded-2xl border border-[#DBD5C1] shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="font-bold text-[#26302B] text-sm">Daftar Pengeluaran</h3>
          <div className="flex gap-2">
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="px-2 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm"
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>
                  {new Date(2000, m - 1, 1).toLocaleDateString('id-ID', { month: 'long' })}
                </option>
              ))}
            </select>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="px-2 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-sm"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-sm text-[#26302B]">
          Total bulan ini: <span className="font-bold">{formatIDR(totalBulanIni)}</span>
        </div>

        {error && <div className="text-sm text-[#A8412E] font-semibold">{error}</div>}
        {loading ? (
          <div className="text-sm text-[#6E6853]">Memuat...</div>
        ) : expenses.length === 0 ? (
          <div className="text-sm text-[#6E6853]">Belum ada pengeluaran tercatat bulan ini.</div>
        ) : (
          <div className="space-y-2">
            {expenses.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-2 p-3 rounded-xl border border-[#E6E1D2] bg-white">
                <div className="min-w-0">
                  <div className="font-semibold text-[#26302B] text-sm">
                    {formatIDR(e.amount)} <span className="text-[#6E6853] font-normal">— {EXPENSE_CATEGORY_LABEL[e.category]}</span>
                  </div>
                  <div className="text-xs text-[#6E6853]">
                    {formatDateIndo(e.expense_date)}
                    {e.note ? ` · ${e.note}` : ''}
                    {e.created_by_name ? ` · oleh ${e.created_by_name}` : ''}
                  </div>
                </div>
                {canEditExpense(e) && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEdit(e)}
                      aria-label={`Ubah pengeluaran ${formatIDR(e.amount)}`}
                      className="p-2 rounded-lg text-[#2B4739] hover:bg-[#F1EEE2]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(e.id)}
                      aria-label={`Hapus pengeluaran ${formatIDR(e.amount)}`}
                      className="p-2 rounded-lg text-[#A8412E] hover:bg-[#F1EEE2]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] p-4 max-w-sm w-full space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-[#26302B]">Hapus pengeluaran ini?</h3>
              <button type="button" onClick={() => setConfirmDeleteId(null)} aria-label="Tutup">
                <X className="w-5 h-5 text-[#6E6853]" />
              </button>
            </div>
            <p className="text-sm text-[#6E6853]">Catatan ini akan disembunyikan dari daftar. Tidak bisa dipulihkan lewat aplikasi.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleDelete(confirmDeleteId)}
                className="flex-1 px-4 py-2 rounded-xl bg-[#A8412E] text-white font-semibold text-sm"
              >
                Hapus
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 rounded-xl border border-[#DBD5C1] text-[#26302B] font-semibold text-sm"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
