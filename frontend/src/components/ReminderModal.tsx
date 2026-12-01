import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import { buildReminderMessage, getWhatsAppShareUrl, type ReceiptItem, type ReminderKind } from '../utils/formatters';

// Ingatkan via WhatsApp (brief 1 Des 2026) -- modal generik dipakai untuk
// kedua jenis ('telat'/'jadwal_kembali', prop `kind`), pola sama
// PaymentModal.tsx: komponen ini cuma UI + membangun pesan, TIDAK tahu
// bookingId/session -- pemanggil (TrackingScreen.tsx) yang mencatat
// riwayat lewat onSent() SETELAH window.open() dipanggil (gesture klik
// tidak boleh ditunda oleh panggilan network apa pun).
export function ReminderModal({
  isOpen,
  onClose,
  kind,
  customerName,
  customerPhone,
  businessName,
  items,
  dueAt,
  timezone,
  // Centang "Sertakan perkiraan denda" DISEMBUNYIKAN sama sekali kalau
  // false (mode tanpa_denda / saran Rp0 / needs_manual_input) -- bukan
  // ditampilkan tapi dikunci, supaya tidak menyiratkan angka yang tidak
  // ada. Cuma relevan untuk kind='telat'.
  lateFeeApplicable,
  suggestedLateFee,
  onSent,
}: {
  isOpen: boolean;
  onClose: () => void;
  kind: ReminderKind;
  customerName: string;
  customerPhone: string;
  businessName: string;
  items: ReceiptItem[];
  dueAt: string;
  timezone: string | null;
  lateFeeApplicable: boolean;
  suggestedLateFee: number;
  onSent: (includeFee: boolean) => void;
}) {
  const [includeFee, setIncludeFee] = useState(true);

  useEffect(() => {
    if (isOpen) setIncludeFee(true);
  }, [isOpen]);

  if (!isOpen) return null;

  const message = buildReminderMessage(kind, {
    customerName,
    businessName,
    items,
    dueAt,
    timezone,
    includeFee: kind === 'telat' && lateFeeApplicable && includeFee,
    suggestedLateFee,
  });

  function handleOpenWhatsApp() {
    // Gesture klik dulu, TANPA ditunda -- pencatatan riwayat (onSent)
    // terjadi SETELAH ini, non-blocking (lihat pemanggil).
    window.open(getWhatsAppShareUrl(customerPhone, message), '_blank');
    onSent(kind === 'telat' ? lateFeeApplicable && includeFee : false);
    onClose();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-white w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between">
          <h2 className="text-lg font-bold">{kind === 'telat' ? 'Ingatkan via WA' : 'Ingatkan Jadwal Kembali'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white transition">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div className="bg-[#F1EEE2] border border-[#DBD5C1] rounded-xl p-3 text-sm text-[#26302B] whitespace-pre-wrap max-h-64 overflow-y-auto">
            {message}
          </div>

          {kind === 'telat' && lateFeeApplicable && (
            <label className="flex items-center gap-2 text-sm text-[#26302B] cursor-pointer">
              <input type="checkbox" checked={includeFee} onChange={(e) => setIncludeFee(e.target.checked)} className="w-4 h-4 accent-[#2B4739]" />
              Sertakan perkiraan denda
            </label>
          )}

          <button
            type="button"
            onClick={handleOpenWhatsApp}
            className="w-full px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-md transition"
          >
            Buka WhatsApp
          </button>
          <p className="text-[11px] text-[#6E6853] text-center">
            Sewalog tidak bisa memastikan pesan ini benar-benar terkirim — cuma mencatat kalau tombol ini ditekan.
          </p>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
