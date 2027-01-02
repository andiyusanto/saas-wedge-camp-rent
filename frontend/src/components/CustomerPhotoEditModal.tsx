import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { X, Camera, Image as ImageIcon } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { uploadCustomerPhoto } from '../utils/customerPhotoUpload';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

// Foto menyusul (brief E#30, 2 Jan 2027, keputusan
// research/keputusan/2026-12-21-foto-penyewa-menyusul-januari.md,
// peminta Varisha Outdoor) -- tambah/ganti foto penyewa SETELAH
// transaksi tercatat, supaya staf tidak perlu terburu-buru memotret
// saat pelanggan masih menunggu di Catat Transaksi/Tandai Barang
// Diambil. Pakai jalur upload yang SAMA dengan dua dialog itu
// (uploadCustomerPhoto -> POST /uploads/customer-photo, R2 privat),
// cuma endpoint penyimpanannya baru: POST /bookings/:id/customer-photo
// (TIDAK menyentuh status/jaminan/pembayaran -- murni satu kolom).
// Owner DAN karyawan boleh (pola tombol lain di kartu Transaksi Aktif,
// mis. "+ Catatan"/"+ Biaya lain").
export function CustomerPhotoEditModal({
  isOpen,
  onClose,
  session,
  businessId,
  bookingId,
  bookingNumber,
  hasExistingPhoto,
  updateCustomerPhoto,
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  session: Session;
  businessId: string;
  bookingId: string;
  bookingNumber: string;
  hasExistingPhoto: boolean;
  // Dari useTrackings() -- POST /bookings/:id/customer-photo, sudah
  // termasuk refresh() daftar Transaksi Aktif (pola fungsi aksi lain di
  // hook itu, mis. addExtraCharge/logReminder).
  updateCustomerPhoto: (bookingId: string, customerPhotoKey: string) => Promise<{ error: string | null }>;
  // Dipanggil SETELAH simpan sukses -- pemanggil yang menginvalidasi
  // cache thumbnail (invalidateCachedCustomerPhotoUrl), modal ini tidak
  // tahu bookingId mana yang di-cache di mana.
  onSaved: () => void | Promise<void>;
}) {
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [photoKey, setPhotoKey] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guard per-sesi (pola PickupConfirmModal.tsx) -- upload yang
  // terlambat dari booking SEBELUMNYA (modal ditutup-buka cepat untuk
  // booking lain) tidak boleh menempel ke booking yang baru.
  const uploadForBookingIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPreviewDataUrl('');
      setPhotoKey('');
      setUploading(false);
      setSaving(false);
      setError(null);
    }
  }, [isOpen, bookingId]);

  if (!isOpen) return null;

  async function handlePick(file: File) {
    uploadForBookingIdRef.current = bookingId;
    setUploading(true);
    setError(null);
    try {
      const { key, previewDataUrl: preview } = await uploadCustomerPhoto(session, businessId, file);
      if (uploadForBookingIdRef.current !== bookingId) return;
      setPhotoKey(key);
      setPreviewDataUrl(preview);
    } catch (err) {
      if (uploadForBookingIdRef.current !== bookingId) return;
      console.error('CustomerPhotoEditModal upload', err);
      setError(toFriendlyErrorMessage(err, 'save'));
    } finally {
      if (uploadForBookingIdRef.current === bookingId) setUploading(false);
    }
  }

  async function handleSave() {
    if (!photoKey) {
      setError('Ambil atau pilih foto dulu sebelum menyimpan.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await updateCustomerPhoto(bookingId, photoKey);
    if (err) {
      setSaving(false);
      setError(err);
      return;
    }
    await onSaved();
    setSaving(false);
    onClose();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-white w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-[#26302B]">{hasExistingPhoto ? 'Ganti foto penyewa' : 'Tambah foto penyewa'}</h2>
          <button type="button" onClick={onClose} aria-label="Tutup" className="p-1 rounded-lg hover:bg-[#F1EEE2]">
            <X className="w-5 h-5 text-[#6E6853]" />
          </button>
        </div>
        <p className="text-xs text-[#6E6853] mb-3">{bookingNumber}</p>

        {previewDataUrl ? (
          <div className="flex items-center gap-3 mb-3">
            <img src={previewDataUrl} alt="Foto penyewa" className="h-20 w-20 shrink-0 object-cover rounded-lg border border-[#DBD5C1]" />
            <label className="flex-1 flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg border border-[#2B4739] text-[#2B4739] font-semibold text-xs hover:bg-[#F1EEE2] cursor-pointer transition">
              <Camera className="w-4 h-4" />
              {uploading ? 'Mengunggah...' : 'Ambil ulang'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handlePick(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 mb-3">
            <label className="flex flex-col items-center justify-center gap-1 min-h-[72px] py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs shadow-sm cursor-pointer transition active:scale-95">
              <Camera className="w-5 h-5" />
              {uploading ? 'Mengunggah...' : 'Ambil Foto'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handlePick(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
            <label className="flex flex-col items-center justify-center gap-1 min-h-[72px] py-2.5 rounded-xl border-2 border-[#2B4739] text-[#2B4739] font-semibold text-xs hover:bg-[#F1EEE2] cursor-pointer transition active:scale-95">
              <ImageIcon className="w-5 h-5" />
              {uploading ? 'Mengunggah...' : 'Pilih dari Galeri'}
              <input
                type="file"
                accept="image/*"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handlePick(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        )}

        <p className="text-[10px] text-[#6E6853] mb-2">Foto penyewa saja, bukan foto KTP atau dokumen lain.</p>

        {error && <p className="text-xs text-[#A8412E] font-semibold mb-2">{error}</p>}

        <div className="flex gap-2 mt-2">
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
            disabled={saving || uploading || !photoKey}
            className="flex-1 py-2.5 rounded-xl bg-[#2B4739] text-[#FBFAF4] text-sm font-bold disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Foto'}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
