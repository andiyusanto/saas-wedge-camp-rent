import { AlertCircle, Loader2 } from 'lucide-react';

// Bar sticky "ada perubahan belum disimpan" (brief bar-perubahan-belum-
// disimpan Etalase, 2 Jan 2027, poin e) -- dibuat REUSABLE (dipakai
// pertama kali di EtalaseOnlineScreen.tsx), TAPI BELUM dipasang ke layar
// lain (mis. Kelola Usaha) -- tunggu instruksi eksplisit sebelum dipasang
// di sana juga.
export function UnsavedChangesBar({
  visible,
  saving,
  onSave,
  message = 'Ada perubahan yang belum disimpan.',
  saveLabel = 'Simpan',
  type = 'button',
}: {
  visible: boolean;
  saving?: boolean;
  // Opsional -- kalau bar ini dirender DI DALAM <form> yang sudah punya
  // onSubmit sendiri (pola EtalaseOnlineScreen.tsx), pakai type="submit"
  // dan biarkan onSave kosong -- tombol memicu onSubmit form yang SUDAH
  // ADA, bukan handler baru (sesuai brief: reuse save handler existing).
  onSave?: () => void;
  message?: string;
  saveLabel?: string;
  type?: 'button' | 'submit';
}) {
  if (!visible) return null;

  return (
    <div className="sticky bottom-3 z-20 mt-2">
      <div className="mx-auto max-w-xl rounded-xl border border-[#A65C2A]/40 bg-[#FBFAF4] shadow-md px-3.5 py-2.5 flex items-center gap-2.5">
        <AlertCircle className="w-4 h-4 text-[#A65C2A] shrink-0" />
        <p className="flex-1 text-xs font-semibold text-[#26302B]">{message}</p>
        <button
          type={type}
          onClick={type === 'button' ? onSave : undefined}
          disabled={saving}
          className="shrink-0 px-3.5 py-1.5 rounded-lg bg-[#2B4739] hover:bg-[#1E3429] text-white text-xs font-bold shadow-sm transition active:scale-95 disabled:opacity-60 flex items-center gap-1.5"
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {saving ? 'Menyimpan...' : saveLabel}
        </button>
      </div>
    </div>
  );
}
