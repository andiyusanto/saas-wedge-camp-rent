import { useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { X, PackageCheck, ShieldCheck, Camera, Image, Trash2 } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import type { TrackingBooking } from '../hooks/useTrackings';
import { depositLabel, computeRemainingBalance, formatDateIndo, formatIDR, todayStr } from '../utils/formatters';
import { MoneyInput } from './MoneyInput';
import { numberToCanonicalDigits } from '../utils/money';
import { uploadCustomerPhoto } from '../utils/customerPhotoUpload';
import { translateNetworkError } from '../utils/retryableError';

type DepositType = '' | 'ktp' | 'sim' | 'stnk' | 'paspor' | 'uang' | 'lainnya';

// Dialog pengingat jaminan saat Ambil (brief 15 Nov 2026, Bagian B) —
// "Sewa Alat Pendakian": "sering kelupaan minta kartu jaminan ke
// costumer". Wajib dicentang sebelum lanjut, bisa ganti jenis jaminan
// (mis. KTP ketinggalan, diganti Uang/SIM) atau memilih jaminan kalau
// booking belum punya sama sekali (mis. dari Pesanan Online). TIDAK bisa
// "downgrade" jaminan yang SUDAH ADA jadi tanpa jaminan — tidak ada
// jalur hapus deposit di aplikasi ini, keputusan Andi 15 Nov 2026 (di
// luar cakupan brief ini). Satu layar, minim ketikan (CLAUDE.md bagian 5).
export function PickupConfirmModal({
  isOpen,
  onClose,
  booking,
  session,
  businessId,
  pickupBooking,
  onDone,
}: {
  isOpen: boolean;
  onClose: () => void;
  booking: TrackingBooking | null;
  session: Session;
  businessId: string;
  pickupBooking: (
    bookingId: string,
    deposit?: { type: string; amount?: number; note?: string | null },
    payment?: { amount: number; method?: string | null; note?: string | null },
    customerPhotoKey?: string,
  ) => Promise<{ error: string | null; data?: { photoWarning?: string | null; paymentWarning?: string | null } | null }>;
  onDone: () => void;
}) {
  const [depositType, setDepositType] = useState<DepositType>('');
  const [depositNote, setDepositNote] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  // Peringatan inline jumlah deposit Uang (brief 18 Des 2026) -- pola
  // sama NewBookingModal.tsx: true setelah field ini blur ATAU Simpan
  // gagal karena validasi ini, direset tiap sesi init di bawah.
  const [depositAmountTouched, setDepositAmountTouched] = useState(false);
  const depositAmountWrapperRef = useRef<HTMLDivElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialisedFor, setInitialisedFor] = useState<string | null>(null);
  // "Lunasi sekarang" (brief 17 Nov 2026) -- belum ada denda saat Ambil,
  // jadi sisa di sini cuma sewa+barang jual dikurangi yang sudah dibayar.
  const [lunasiSekarang, setLunasiSekarang] = useState(false);
  const [payMethod, setPayMethod] = useState('tunai');
  // Foto penyewa (brief Wasup 1 Des 2026, Bagian 3) -- pola sama
  // NewBookingModal.tsx (key dipisah dari preview, lihat komentar di
  // sana), TAPI komponen ini TIDAK direfactor sama sekali selain
  // menambah state baru ini (koreksi koordinator poin 13) -- fungsi
  // request-nya sendiri sudah diekstrak bersama (uploadCustomerPhoto).
  const [customerPhotoKey, setCustomerPhotoKey] = useState('');
  const [customerPhotoPreview, setCustomerPhotoPreview] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  // Guard per-sesi (koreksi koordinator poin 10) -- kalau modal
  // ditutup/dibuka lagi untuk booking LAIN selagi upload foto booking
  // SEBELUMNYA masih berjalan, respons yang terlambat itu tidak boleh
  // menempel ke booking yang baru. Dibandingkan ke booking.id SAAT
  // upload dimulai, bukan sekadar flag boolean.
  const photoUploadForBookingId = useRef<string | null>(null);
  // Setelah Ambil berhasil TAPI ada photoWarning (key tidak valid) --
  // jangan langsung onDone() (modal tertutup, pesan terlewat tanpa
  // sempat dibaca) -- tampilkan dulu, staf yang menutup sendiri.
  const [successWarning, setSuccessWarning] = useState<string | null>(null);

  // Bug Andi 16 Nov 2026 (pola sama UbahAlatModal.tsx): reset saat ditutup
  // supaya dibuka ulang untuk booking yang sama (mis. batal lalu buka
  // lagi) selalu inisialisasi ulang dari data TERBARU.
  if (!isOpen) {
    if (initialisedFor !== null) setInitialisedFor(null);
    return null;
  }
  if (!booking) return null;

  const existingDeposit = booking.deposits.find((d) => d.status === 'ditahan');

  if (initialisedFor !== booking.id) {
    setDepositType((existingDeposit?.type as DepositType) ?? '');
    setDepositNote(existingDeposit?.note ?? '');
    setDepositAmount(numberToCanonicalDigits(existingDeposit?.amount));
    setDepositAmountTouched(false);
    setConfirmed(false);
    setError(null);
    setLunasiSekarang(false);
    // Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
    // default cara bayar = rencana bayar booking ini (bisa diganti).
    setPayMethod(booking.payment_plan === 'cash' ? 'tunai' : booking.payment_plan || 'tunai');
    setCustomerPhotoKey('');
    setCustomerPhotoPreview('');
    setPhotoUploadError(null);
    setSuccessWarning(null);
    setInitialisedFor(booking.id);
  }

  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- booking bisa sudah
  // punya biaya lain dari Catat Transaksi, ikut dihitung di "Lunasi
  // sekarang" saat Ambil.
  const extraChargesTotal = booking.extra_charges.filter((c) => !c.deleted_at).reduce((sum, c) => sum + c.amount, 0);
  const remaining = computeRemainingBalance(booking.total_price, 0, booking.dp_paid, extraChargesTotal);

  // Pola sama NewBookingModal.tsx -- "berhasil" di sini cuma berarti key
  // R2 didapat, BUKAN klaim "tersimpan ke booking" (koreksi koordinator
  // poin 12: "Tersimpan" hanya dari respons pickup, bukan 201 upload).
  async function handleUploadCustomerPhoto(file: File) {
    const uploadingForId = booking?.id ?? null;
    photoUploadForBookingId.current = uploadingForId;
    setUploadingPhoto(true);
    setPhotoUploadError(null);
    try {
      const { key, previewDataUrl } = await uploadCustomerPhoto(session, businessId, file);
      // Guard per-sesi (koreksi koordinator poin 10) -- buang hasil kalau
      // modal sudah pindah ke booking lain sejak upload ini dimulai.
      if (photoUploadForBookingId.current !== uploadingForId || booking?.id !== uploadingForId) return;
      setCustomerPhotoKey(key);
      setCustomerPhotoPreview(previewDataUrl);
    } catch (err) {
      if (photoUploadForBookingId.current !== uploadingForId || booking?.id !== uploadingForId) return;
      { const message = err instanceof Error ? err.message : 'Gagal mengunggah foto.'; setPhotoUploadError(translateNetworkError({ message }, 'save') ?? message); }
    } finally {
      if (photoUploadForBookingId.current === uploadingForId) setUploadingPhoto(false);
    }
  }

  async function handleConfirm() {
    if (!booking) return;
    if (depositType === 'uang' && !(Number(depositAmount) > 0)) {
      setError('Jumlah Deposit Uang wajib diisi (lebih dari 0) untuk jenis jaminan Uang.');
      setDepositAmountTouched(true);
      const input = depositAmountWrapperRef.current?.querySelector('input');
      input?.scrollIntoView({ block: 'center' });
      input?.focus();
      return;
    }
    if (!confirmed) {
      setError('Centang konfirmasi dulu sebelum lanjut.');
      return;
    }

    setSubmitting(true);
    setError(null);

    const { error: err, data } = await pickupBooking(
      booking.id,
      depositType
        ? { type: depositType, amount: depositType === 'uang' ? Number(depositAmount) || 0 : undefined, note: depositNote || null }
        : undefined,
      lunasiSekarang && remaining > 0 ? { amount: remaining, method: payMethod } : undefined,
      customerPhotoKey || undefined,
    );

    setSubmitting(false);
    if (err) {
      setError(err);
      return;
    }
    if (data?.photoWarning) {
      // Jangan onDone() dulu -- modal akan tertutup dan pesan ini
      // terlewat tanpa sempat dibaca (koreksi koordinator poin 11:
      // "jangan diam").
      setSuccessWarning(data.photoWarning);
      return;
    }
    onDone();
  }

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-[#FBFAF4] w-full max-w-sm rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto flex flex-col">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between">
          <h3 className="font-bold text-base flex items-center gap-2">
            <PackageCheck className="w-5 h-5" />
            Tandai Barang Diambil
          </h3>
          <button onClick={onClose} className="text-white hover:opacity-80">
            <X className="w-5 h-5" />
          </button>
        </div>

        {successWarning ? (
          <div className="p-5 space-y-3 text-sm">
            <p className="font-semibold text-[#26302B]">Barang berhasil ditandai diambil.</p>
            <p className="text-[11px] text-[#A65C2A] font-semibold bg-[#FAF0EE] border border-[#A65C2A]/40 rounded-lg px-3 py-2">
              {successWarning}
            </p>
            <button
              type="button"
              onClick={onDone}
              className="w-full px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-sm shadow-sm transition"
            >
              Tutup
            </button>
          </div>
        ) : (
        <div className="p-5 space-y-3 text-sm">
          <p className="text-[#6E6853]">
            {booking.booking_number} · {booking.customer?.name}
          </p>

          {/* Pickup lebih awal (brief 23 Nov 2026, bagian C) -- info saja,
              bukan batas hari seperti "Alat diambil sekarang" di Catat
              Transaksi (dipesan boleh diambil lebih awal kapan pun,
              cukup cek stok malam itu -- 409 ramah di handleConfirm
              lewat error state yang sudah ada kalau kurang). */}
          {booking.start_date > todayStr() && (
            <p className="text-[11px] text-[#A65C2A] font-medium bg-[#F9EFE7] border border-[#A65C2A]/30 rounded-lg px-3 py-2">
              Diambil lebih awal dari Mulai Sewa ({formatDateIndo(booking.start_date, false)}). Stok terkunci sejak hari ini.
            </p>
          )}

          <div>
            <label className="block font-semibold text-[#26302B] mb-1 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#2B4739]" />
              Jenis Jaminan
            </label>
            <select
              value={depositType}
              onChange={(e) => setDepositType(e.target.value as DepositType)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] font-semibold focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            >
              <option value="">Tanpa jaminan</option>
              <option value="ktp">{depositLabel('ktp')}</option>
              <option value="sim">{depositLabel('sim')}</option>
              <option value="stnk">{depositLabel('stnk')}</option>
              <option value="paspor">{depositLabel('paspor')}</option>
              <option value="uang">{depositLabel('uang')}</option>
              <option value="lainnya">{depositLabel('lainnya')}</option>
            </select>
            <p className="text-[11px] text-[#6E6853] mt-1">
              Pelanggan tidak bawa jaminan? Ganti ke jenis lain (mis. Uang) atau batalkan transaksi.
            </p>
          </div>

          {depositType === 'uang' && (
            <div ref={depositAmountWrapperRef}>
              <label className="block font-semibold text-[#26302B] mb-1">Jumlah Deposit Uang (Rp) *</label>
              <MoneyInput
                value={depositAmount}
                onChange={setDepositAmount}
                onBlur={() => setDepositAmountTouched(true)}
                className={`w-full px-3 py-2 rounded-lg bg-white border text-[#26302B] font-bold text-base ${
                  depositAmountTouched && !(Number(depositAmount) > 0) ? 'border-[#A8412E]' : 'border-[#DBD5C1]'
                }`}
              />
              {depositAmountTouched && !(Number(depositAmount) > 0) && (
                <p className="text-xs text-[#A8412E] mt-1">Isi jumlah deposit (lebih dari 0).</p>
              )}
            </div>
          )}

          {depositType && (
            <div>
              <label className="block font-semibold text-[#26302B] mb-1">Catatan Identitas Jaminan (opsional)</label>
              <input
                type="text"
                placeholder={`Contoh: ${depositLabel(depositType)} a.n. ${booking.customer?.name ?? 'Penyewa'}`}
                value={depositNote}
                onChange={(e) => setDepositNote(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              />
            </div>
          )}

          {remaining > 0 && (
            <div className="p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lunasiSekarang}
                  onChange={(e) => setLunasiSekarang(e.target.checked)}
                  className="w-4 h-4 accent-[#2B4739] shrink-0"
                />
                <span className="text-xs font-bold text-[#26302B]">Lunasi sekarang {formatIDR(remaining)}</span>
              </label>
              {lunasiSekarang && (
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#DBD5C1] text-xs text-[#26302B]"
                >
                  <option value="tunai">Tunai</option>
                  <option value="transfer">Transfer</option>
                  <option value="qris">QRIS</option>
                </select>
              )}
            </div>
          )}

          <div>
            <label className="block font-semibold text-[#26302B] mb-1">Foto Penyewa (opsional)</label>
            {customerPhotoPreview ? (
              <div className="flex items-center gap-3">
                <img
                  src={customerPhotoPreview}
                  alt="Foto penyewa"
                  className="h-16 w-16 shrink-0 object-cover rounded-lg border border-[#DBD5C1]"
                />
                <div className="flex-1 flex flex-col gap-2">
                  <label className="flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg border border-[#2B4739] text-[#2B4739] font-semibold text-xs hover:bg-[#F1EEE2] cursor-pointer transition">
                    <Camera className="w-4 h-4" />
                    {uploadingPhoto ? 'Mengunggah...' : 'Ganti'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={uploadingPhoto}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadCustomerPhoto(file);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerPhotoKey('');
                      setCustomerPhotoPreview('');
                    }}
                    className="flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg border border-[#A8412E]/40 text-[#A8412E] font-semibold text-xs hover:bg-[#FAF0EE] transition"
                  >
                    <Trash2 className="w-4 h-4" />
                    Hapus
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* "Sudah ada foto" (brief, titik 1) -- booking yang sudah
                    punya foto (mis. diisi saat Catat Transaksi) TIDAK
                    perlu diambil ulang; mengganti HANYA lewat tombol di
                    bawah (tindakan eksplisit), tidak otomatis. */}
                {booking.has_customer_photo && (
                  <p className="text-[11px] text-[#2B4739] font-semibold mb-1.5">✓ Sudah ada foto penyewa</p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col items-center justify-center gap-1 min-h-[40px] py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-xs shadow-sm cursor-pointer transition active:scale-95">
                    <Camera className="w-5 h-5" />
                    {uploadingPhoto ? 'Mengunggah...' : 'Ambil Foto'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={uploadingPhoto}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadCustomerPhoto(file);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  <label className="flex flex-col items-center justify-center gap-1 min-h-[40px] py-2.5 rounded-xl border-2 border-[#2B4739] text-[#2B4739] font-semibold text-xs hover:bg-[#F1EEE2] cursor-pointer transition active:scale-95">
                    <Image className="w-5 h-5" />
                    {uploadingPhoto ? 'Mengunggah...' : 'Pilih dari Galeri'}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingPhoto}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadCustomerPhoto(file);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </>
            )}
            {photoUploadError && (
              <p className="mt-1.5 text-[11px] font-semibold text-[#A8412E]">
                {photoUploadError} — coba lagi, atau lanjut tanpa foto dengan menekan Ambil.
              </p>
            )}
            <p className="mt-1 text-[10px] text-[#6E6853]">Foto penyewa (opsional). Jangan memotret KTP.</p>
          </div>

          <label className="flex items-start gap-2 p-3 rounded-xl bg-[#F1EEE2] border border-[#DBD5C1] cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="w-4 h-4 accent-[#2B4739] mt-0.5 shrink-0"
            />
            <span className="text-xs font-bold text-[#26302B]">
              {depositType
                ? `Sudah terima ${depositLabel(depositType)} dari ${booking.customer?.name ?? 'pelanggan ini'}`
                : `Konfirmasi: TIDAK ada jaminan untuk transaksi ini`}
            </span>
          </label>

          {error && <p className="text-xs font-semibold text-[#A8412E]">{error}</p>}

          <div className="flex items-center gap-3 pt-2 border-t border-[#E6E1D2]">
            <button
              type="button"
              disabled={submitting || !confirmed || uploadingPhoto}
              onClick={handleConfirm}
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-semibold text-sm shadow-sm transition disabled:opacity-60"
            >
              {uploadingPhoto ? 'Menunggu foto...' : submitting ? 'Memproses...' : 'Ambil'}
            </button>
            <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] font-semibold text-sm">
              Batal
            </button>
          </div>
        </div>
        )}
      </ModalPanel>
    </ModalBackdrop>
  );
}
