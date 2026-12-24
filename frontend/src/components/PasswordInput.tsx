import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

// Ikon mata lihat/sembunyikan password (brief 24 Des 2026) -- dipakai di
// kolom password Masuk/Daftar (AuthScreen.tsx) dan password baru/konfirmasi
// setelah buka link reset (ResetPasswordScreen.tsx). `showToggle=false`
// (dipakai AuthScreen untuk email demo publik) memaksa kolom TETAP
// type="password" terlepas dari state internal `visible` -- bukan cuma
// menyembunyikan tombolnya, supaya tidak ada celah dari toggle yang
// sempat ditekan sebelum email demo diketik/dipilih.
export function PasswordInput({
  value,
  onChange,
  minLength,
  required,
  autoFocus,
  showToggle = true,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  minLength?: number;
  required?: boolean;
  autoFocus?: boolean;
  showToggle?: boolean;
  className?: string;
}) {
  const [visible, setVisible] = useState(false);
  const show = showToggle && visible;

  return (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        minLength={minLength}
        required={required}
        autoFocus={autoFocus}
        className={
          className ??
          'w-full px-3 py-2 pr-11 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]'
        }
      />
      {showToggle && (
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={show ? 'Sembunyikan password' : 'Tampilkan password'}
          className="absolute right-0 top-1/2 -translate-y-1/2 h-11 w-11 flex items-center justify-center text-[#6E6853] hover:text-[#2B4739] transition"
        >
          {show ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
