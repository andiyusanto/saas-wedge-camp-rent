import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { apiFetch } from '../lib/api';
import { TRANSACTION_NOTE_MAX_LENGTH } from './NewBookingModal';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Catatan Transaksi (16 Des 2026, migration 095, peminta Varisha Outdoor)
// -- ubah/hapus catatan setelah transaksi dicatat (mis. pelanggan ganti
// warna saat ambil). Dipakai Transaksi Aktif DAN Riwayat lewat
// PATCH /bookings/:id/note (owner & karyawan, status apa pun). Kosong ->
// catatan dihapus.
export function NoteEditModal({
  isOpen,
  onClose,
  session,
  bookingId,
  bookingNumber,
  initialNote,
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  session: Session;
  bookingId: string;
  bookingNumber: string;
  initialNote: string | null;
  // Boleh async: modal tetap "Menyimpan..." sampai pemanggil selesai
  // memuat ulang datanya, supaya kartu/baris tidak sempat menampilkan
  // catatan lama setelah modal tertutup (temuan E2E 16 Des: jeda ~2 dtk).
  onSaved: (note: string | null) => void | Promise<void>;
}) {
  const [note, setNote] = useState(initialNote ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setNote(initialNote ?? '');
      setError(null);
      setSaving(false);
    }
  }, [isOpen, initialNote]);

  if (!isOpen) return null;

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ id: string; note: string | null }>(session, `/api/bookings/${bookingId}/note`, {
        method: 'PATCH',
        body: JSON.stringify({ note: note.trim() || null }),
      });
      await onSaved(res.note ?? null);
      onClose();
    } catch (err) {
      console.error('NoteEditModal submit', err);
      setError(toFriendlyErrorMessage(err, 'save'));
      setSaving(false);
    }
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-white w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-[#26302B]">Catatan transaksi</h2>
          <button type="button" onClick={onClose} aria-label="Tutup" className="p-1 rounded-lg hover:bg-[#F1EEE2]">
            <X className="w-5 h-5 text-[#6E6853]" />
          </button>
        </div>
        <p className="text-xs text-[#6E6853] mb-2">{bookingNumber}</p>
        <textarea
          rows={4}
          maxLength={TRANSACTION_NOTE_MAX_LENGTH}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Contoh: diambil jam 17.00, tenda warna hijau"
          className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-base text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
        />
        <div className="flex justify-between gap-2 text-[11px] text-[#6E6853] mt-1">
          <span>Ikut tampil di nota/struk pelanggan. Maksimal {TRANSACTION_NOTE_MAX_LENGTH} karakter. Kosongkan untuk menghapus catatan.</span>
          <span className="shrink-0 tabular-nums" aria-live="polite">{note.length}/{TRANSACTION_NOTE_MAX_LENGTH}</span>
        </div>
        {error && <p className="text-xs text-[#A8412E] font-semibold mt-2">{error}</p>}
        <div className="flex gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-[#DBD5C1] text-sm font-bold text-[#26302B]"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex-1 py-2.5 rounded-xl bg-[#2B4739] text-[#FBFAF4] text-sm font-bold disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Catatan'}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
