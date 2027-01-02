import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Building2, Loader2, X } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { API_BASE_URL } from '../lib/api';
import { getWhatsAppShareUrl } from '../utils/formatters';
import { isDemoAccountEmail } from '../utils/demo';
import { suggestEmailDomain } from '../utils/emailTypo';
import { PasswordInput } from './PasswordInput';
import { useResendCooldown } from '../hooks/useResendCooldown';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import {
  translateAuthError,
  isEmailNotConfirmedError,
  isInvalidCredentialsError,
  isProjectWideRateLimitError,
} from '../utils/authErrors';

// Nomor dari VITE_SUPPORT_WHATSAPP_NUMBER (lihat frontend/.env.example) --
// pola sama GuideScreen.tsx/OnlineStoreScreen.tsx, BUKAN nomor baru.
const SEWALOG_SUPPORT_WHATSAPP = import.meta.env.VITE_SUPPORT_WHATSAPP_NUMBER ?? '62xxxxxxxxxx';

// Tombol bantuan WA generik (brief 13 Des 2026, rate limit cap email
// proyek) -- dipakai di beberapa tempat berbeda (lupa password, form
// masuk/daftar, kotak "cek email" setelah daftar), pesan pre-filled sama
// seperti ajakan WA lain di file ini, BUKAN nomor baru.
function WaHelpLink({ label, className }: { label: string; className?: string }) {
  return (
    <a
      href={getWhatsAppShareUrl(SEWALOG_SUPPORT_WHATSAPP, 'Halo, saya butuh bantuan soal akun Sewalog.')}
      target="_blank"
      rel="noopener noreferrer"
      className={className ?? 'self-start text-xs font-bold text-[#2B4739] underline hover:text-[#1E3429] transition'}
    >
      {label}
    </a>
  );
}

export function AuthScreen({
  inviteCode,
  forceDaftar = false,
  signupSource = null,
  sessionExpired = false,
}: {
  inviteCode: string | null;
  // Prasyarat tombol "Daftar Gratis" landing (brief 17 Nov 2026) --
  // `?daftar=1` dibaca sekali di App.tsx, diteruskan ke sini sebagai hint
  // mode awal. `inviteCode` tetap menang kalau dua-duanya ada (lihat
  // AuthForm di bawah).
  forceDaftar?: boolean;
  signupSource?: string | null;
  // "Sesi berakhir" (brief 25 Nov 2026) -- true kalau sesi mati TANPA
  // diminta (lihat useAuth.ts/App.tsx). App.tsx sudah memastikan
  // `forceDaftar` ikut dimatikan kalau ini true, jadi di sini cukup
  // tampilkan banner-nya saja di mode 'masuk' (lihat AuthForm).
  sessionExpired?: boolean;
}) {
  if (!isSupabaseConfigured) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4 bg-[#F1EEE2]">
        <div className="w-full max-w-sm bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-sm p-6">
          <Brand />
          <p className="text-xs font-semibold text-[#A8412E] bg-[#FAF0EE] border border-[#A8412E]/30 rounded-lg p-3 mt-4">
            Aplikasi belum terhubung ke server (konfigurasi Supabase belum diisi). Hubungi admin/developer — login
            &amp; daftar tidak bisa dipakai sampai ini diperbaiki.
          </p>
        </div>
      </main>
    );
  }

  return (
    <AuthForm inviteCode={inviteCode} forceDaftar={forceDaftar} signupSource={signupSource} sessionExpired={sessionExpired} />
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <img src="/logo.svg" alt="" width={36} height={36} />
      <h1 className="text-xl font-bold text-[#26302B]">Sewalog</h1>
    </div>
  );
}

type InvitePreview = { businessName: string; role: 'owner' | 'karyawan' };

const ROLE_LABEL: Record<'owner' | 'karyawan', string> = {
  owner: 'Pemilik (co-owner)',
  karyawan: 'Karyawan',
};

function InviteBanner({ inviteCode }: { inviteCode: string }) {
  const [preview, setPreview] = useState<InvitePreview | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/team/invites/preview?code=${encodeURIComponent(inviteCode)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) setPreview({ businessName: body.businessName, role: body.role });
      })
      .catch(() => {
        // Kode tidak valid/kedaluwarsa — biarkan saja, layar login tetap
        // tampil normal tanpa banner ini.
      });
    return () => {
      cancelled = true;
    };
  }, [inviteCode]);

  if (!preview) return null;

  return (
    <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-[#E8EFEA] border border-[#2B4739]/20 p-3">
      <Building2 className="w-4 h-4 text-[#2B4739] shrink-0 mt-0.5" />
      <p className="text-xs text-[#26302B]">
        Kamu diundang bergabung ke <strong>{preview.businessName}</strong> sebagai{' '}
        <strong>{ROLE_LABEL[preview.role]}</strong>. Masuk atau daftar dulu buat lanjut.
      </p>
    </div>
  );
}

function AuthForm({
  inviteCode,
  forceDaftar = false,
  signupSource = null,
  sessionExpired = false,
}: {
  inviteCode: string | null;
  forceDaftar?: boolean;
  signupSource?: string | null;
  sessionExpired?: boolean;
}) {
  // Temuan Andi (2 Nov 2026): penerima undangan hampir selalu BELUM
  // punya akun — default ke mode Daftar begitu ada ?invite= di URL,
  // bukan Masuk (default lama). Tanpa ?invite=, perilaku tidak berubah
  // (tetap default Masuk). Link "Sudah punya akun? Masuk" tetap ada buat
  // yang kebetulan sudah pernah daftar. `forceDaftar` (?daftar=1 dari
  // landing, brief 17 Nov 2026) sama perlakuannya dengan inviteCode di
  // sini -- inviteCode tetap diperiksa duluan jadi "menang" kalau dua-duanya
  // ada, meski hasilnya sama (keduanya -> 'daftar').
  const [mode, setMode] = useState<'masuk' | 'daftar' | 'lupa'>(inviteCode || forceDaftar ? 'daftar' : 'masuk');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  // Ajakan WA setelah daftar berhasil (brief 17 Nov 2026) -- dismissible,
  // state lokal saja, bukan persistensi apa pun.
  const [showWaNudge, setShowWaNudge] = useState(false);
  // Kotak "cek email" setelah daftar sukses (brief 12 Des 2026, perbaikan
  // kebocoran akun belum-konfirmasi) -- cuma dipakai kalau signUp() TIDAK
  // langsung mengembalikan session (konfirmasi email aktif, jalur normal
  // produksi). Kalau signUp() mengembalikan session (konfirmasi dimatikan),
  // perilaku LAMA dipertahankan apa adanya -- signupDone tetap false.
  const [signupDone, setSignupDone] = useState(false);
  const [signedUpEmail, setSignedUpEmail] = useState('');
  // Countdown 60 detik (brief 2 Jan 2027, lihat useResendCooldown.ts) --
  // storageKey beda untuk konfirmasi email (daftar) vs Lupa Password,
  // supaya dua konteks resend itu tidak saling memengaruhi. Persist ke
  // sessionStorage supaya refresh halaman tidak mereset hitungan mundur.
  const signupResend = useResendCooldown('sewalog_resend_cooldown_signup');
  const resendCooldown = signupResend.remaining;
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const resetResend = useResendCooldown('sewalog_resend_cooldown_reset');
  // Error auth khusus yang butuh afordansi UI tambahan di bawah pesan
  // (brief 12 Des 2026, terjemahan error auth; diperluas 13 Des 2026 buat
  // rate limit) -- 'email_not_confirmed' menampilkan "Kirim ulang email",
  // 'invalid_credentials' menampilkan link "Lupa password?",
  // 'rate_limit_project' menampilkan tombol bantuan WA (cap email PROYEK,
  // beda dari batas resend 60 detik per-email yang sudah dipesankan lewat
  // teks translateAuthError sendiri). null = error biasa tanpa aksi
  // tambahan. Berlaku lintas mode (masuk/daftar/lupa/resend) -- bukan cuma
  // sign-in seperti nama lama `signInErrorCode`.
  const [authErrorKind, setAuthErrorKind] = useState<
    'email_not_confirmed' | 'invalid_credentials' | 'rate_limit_project' | null
  >(null);
  // Blok "Cek email kamu" setelah Lupa Password dikirim (brief 24 Des 2026)
  // -- terpisah dari `message` generik supaya teksnya terstruktur (judul +
  // bullet bantuan), bukan satu paragraf. `resetSentEmail` dibekukan saat
  // kirim sukses, supaya kalau user mengetik ulang email sebelum menekan
  // "Kirim Ulang", blok ini tetap menampilkan email yang TADI dikirimi,
  // bukan yang sedang diketik.
  const [resetSent, setResetSent] = useState(false);
  const [resetSentEmail, setResetSentEmail] = useState('');
  // Saran domain (brief ANTRE 2 Jan 2027, poin 1b) -- dihitung ulang tiap
  // `email` berubah, fungsi murni & cepat (Levenshtein atas <=6 domain
  // pendek), tidak perlu di-debounce.
  const emailDomainSuggestion = suggestEmailDomain(email);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;

    setSubmitting(true);
    setError(null);
    setMessage(null);
    setAuthErrorKind(null);

    if (mode === 'masuk') {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) {
        setError(translateAuthError(signInError));
        if (isEmailNotConfirmedError(signInError)) {
          setAuthErrorKind('email_not_confirmed');
          setResendStatus(null);
          signupResend.reset();
        } else if (isInvalidCredentialsError(signInError)) {
          setAuthErrorKind('invalid_credentials');
        } else if (isProjectWideRateLimitError(signInError)) {
          setAuthErrorKind('rate_limit_project');
        }
      }
    } else {
      // Review koordinator (2 Nov 2026): lapis kedua buat masalah kode
      // undangan hilang setelah klik link konfirmasi email — emailRedirectTo
      // membawa `?invite=...` di URL redirect Supabase SENDIRI (ditambah
      // token sesi oleh Supabase sebagai query/hash tambahan, bukan
      // menimpa yang sudah ada), independen dari localStorage (App.tsx)
      // yang cuma menutupi kasus browser/device yang sama. Dua-duanya
      // tidak saling bergantung — kalau satu gagal (mis. localStorage
      // diblokir di private browsing), yang satu lagi tetap menutupi.
      const redirectBase = `${window.location.origin}${window.location.pathname}`;
      const emailRedirectTo = inviteCode ? `${redirectBase}?invite=${encodeURIComponent(inviteCode)}` : redirectBase;
      const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo,
          // Metrik sumber pendaftaran (brief 17 Nov 2026) -- sudah
          // divalidasi whitelist+panjang di readSignupSource() (App.tsx)
          // sebelum sampai sini, bukan data pribadi, cuma label sumber
          // (mis. "landing-hero"). Null kalau tidak ada ?src= yang valid.
          data: signupSource ? { signup_source: signupSource } : undefined,
        },
      });
      if (signUpError) {
        setError(translateAuthError(signUpError));
        if (isProjectWideRateLimitError(signUpError)) {
          setAuthErrorKind('rate_limit_project');
        }
      } else if (signUpData.session) {
        // Konfirmasi email dimatikan di pengaturan Supabase -- signUp()
        // langsung mengembalikan session aktif. Perilaku LAMA dipertahankan
        // apa adanya, kotak "cek email" baru TIDAK ditampilkan di jalur ini.
        setMessage('Akun dibuat. Kalau perlu konfirmasi email, cek inbox dulu sebelum masuk.');
        setShowWaNudge(true);
      } else {
        setSignedUpEmail(email);
        setSignupDone(true);
        signupResend.start();
        setResendStatus(null);
      }
    }

    setSubmitting(false);
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    // Jaring pengaman selain `disabled` tombol (pola sama handleResendConfirmation
    // di bawah) -- countdown 60 detik berlaku sejak EMAIL PERTAMA dikirim,
    // bertahan lewat sessionStorage (`resetResend`), JADI dicek terlepas
    // dari `resetSent` (state tampilan yang hilang kalau halaman di-refresh).
    if (resetResend.remaining > 0) return;

    setSubmitting(true);
    setError(null);
    setMessage(null);
    setAuthErrorKind(null);

    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname,
    });

    setSubmitting(false);

    // Supabase sengaja tidak membedakan respons untuk email terdaftar vs
    // tidak (mencegah orang lain mengecek email siapa saja yang punya akun)
    // — resetError di sini cuma muncul untuk error teknis asli (format email
    // salah, rate limit, dsb), bukan "email tidak ditemukan", jadi pesan
    // sukses tetap generik apa pun hasilnya kalau tidak ada resetError.
    if (resetError) {
      setError(translateAuthError(resetError));
      if (isProjectWideRateLimitError(resetError)) {
        setAuthErrorKind('rate_limit_project');
      }
      return;
    }
    setResetSentEmail(email);
    setResetSent(true);
    resetResend.start();
  }

  async function handleResetDemo() {
    setResettingDemo(true);
    setError(null);
    // Reset sungguhan butuh ±1 menit (menulis ulang puluhan transaksi contoh
    // lewat endpoint/RPC produk yang sama, bukan truncate tabel) -- pesan ini
    // SENGAJA tampil sebelum request selesai supaya pemakai tidak mengira
    // tombol macet dan menekan berulang kali.
    setMessage('Menyiapkan data contoh, ±1 menit…');

    try {
      // Tanpa AbortController/timeout sisi klien -- fetch polos menunggu
      // sampai server selesai, tidak ada yang memutus di tengah jalan.
      const res = await fetch(`${API_BASE_URL}/api/demo/reset`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `Gagal reset (HTTP ${res.status})`);

      setEmail(body.ownerEmail);
      setPassword(body.password);
      setMode('masuk');
      setMessage('Data demo sudah siap. Tekan Masuk untuk lihat.');
    } catch (err) {
      console.error('AuthScreen reset demo', err);
      setMessage(null);
      setError(`Reset data demo gagal: ${toFriendlyErrorMessage(err, 'save')}`);
    } finally {
      setResettingDemo(false);
    }
  }

  async function handleResendConfirmation(targetEmail: string) {
    if (!supabase || resendCooldown > 0 || !targetEmail) return;
    setResendStatus(null);
    signupResend.start();
    const { error: resendError } = await supabase.auth.resend({ type: 'signup', email: targetEmail });
    if (resendError) {
      setResendStatus(`Gagal kirim ulang: ${translateAuthError(resendError)}`);
      if (isProjectWideRateLimitError(resendError)) {
        setAuthErrorKind('rate_limit_project');
      }
    } else {
      setResendStatus('Terkirim.');
    }
  }

  function handleRestartSignup() {
    setSignupDone(false);
    setSignedUpEmail('');
    signupResend.reset();
    setResendStatus(null);
    // Audit brief ANTRE 2 Jan 2027: sebelumnya email ikut dikosongkan di
    // sini, padahal tombolnya "Salah alamat email? Daftar ulang" -- orang
    // yang menekannya justru mau MEMPERBAIKI ketikan yang salah, bukan
    // mengetik ulang dari nol. `email` (state form, BUKAN `signedUpEmail`
    // yang baru dikosongkan di atas) sengaja DIBIARKAN terisi nilai yang
    // tadi dipakai saat daftar.
    setPassword('');
    setError(null);
    setMessage(null);
    setShowWaNudge(false);
    setAuthErrorKind(null);
  }

  if (mode === 'lupa') {
    return (
      <main className="min-h-screen flex items-center justify-center p-4 bg-[#F1EEE2]">
        <div className="w-full max-w-sm bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-sm p-6">
          <Brand />
          <h2 className="text-sm font-bold text-[#26302B] mt-4">Lupa Password</h2>
          <p className="text-xs text-[#6E6853] mt-1">
            Masukkan email akun Sewalog kamu. Kami kirim link untuk mengganti password.
          </p>

          <form onSubmit={handleForgotPassword} className="flex flex-col gap-3.5 mt-4">
            <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
                className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
              />
            </label>

            {error && <p className="text-sm text-[#A8412E]">{error}</p>}
            {error && authErrorKind === 'rate_limit_project' && (
              <WaHelpLink label="Chat kami di WhatsApp" />
            )}

            {resetSent && (
              <div className="rounded-xl bg-[#E8EFEA] border border-[#2B4739]/20 p-3.5 text-xs text-[#26302B] space-y-2">
                <p className="font-bold text-sm">Cek email kamu</p>
                <p>
                  Kami mengirim link untuk mengganti password ke <strong>{resetSentEmail}</strong>. Buka inbox, cek
                  juga folder spam.
                </p>
                <p className="font-bold mt-1">Belum masuk dalam 5 menit?</p>
                <ul className="list-disc pl-4 space-y-1">
                  <li>Pastikan email ini sama dengan yang dipakai saat daftar Sewalog.</li>
                  <li>Tekan Kirim Ulang, atau ganti email di atas lalu kirim lagi.</li>
                  <li>
                    Masih belum bisa? Hubungi kami via{' '}
                    <a
                      href={getWhatsAppShareUrl(
                        SEWALOG_SUPPORT_WHATSAPP,
                        `Halo Sewalog, saya tidak bisa masuk ke akun. Saya sudah coba reset password lewat email ${resetSentEmail}, tapi link-nya belum masuk.`,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold underline hover:text-[#1E3429]"
                    >
                      WhatsApp
                    </a>
                    .
                  </li>
                </ul>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || resetResend.remaining > 0}
              className="mt-1 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-sm transition active:scale-95 disabled:opacity-60"
            >
              {submitting
                ? 'Mengirim...'
                : resetResend.remaining > 0
                  ? `Kirim Ulang (${resetResend.remaining}s)`
                  : resetSent
                    ? 'Kirim Ulang'
                    : 'Kirim Link'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              setMode('masuk');
              setError(null);
              setMessage(null);
              setAuthErrorKind(null);
              setResetSent(false);
              setResetSentEmail('');
            }}
            className="mt-4 text-xs text-[#6E6853] underline hover:text-[#26302B] transition"
          >
            Kembali ke Masuk
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[#F1EEE2]">
      <div className="w-full max-w-sm bg-[#FBFAF4] rounded-2xl border border-[#DBD5C1] shadow-sm p-6">
        <Brand />

        {/* "Sesi berakhir" (brief 25 Nov 2026) -- cuma mode 'masuk', pisah
            dari state `error` (login salah password dkk tetap tampil
            independen, tidak ketimpa/ketimpakan). App.tsx sudah memaksa
            `forceDaftar` ke false kalau sessionExpired, jadi tidak pernah
            nabrak sama InviteBanner/mode daftar di bawah. */}
        {mode === 'masuk' && sessionExpired && (
          <p className="text-xs font-semibold text-[#A65C2A] bg-[#FAF0EE] border border-[#A65C2A]/30 rounded-lg p-2.5 mt-3">
            Sesi kamu berakhir, silakan masuk lagi.
          </p>
        )}

        {inviteCode && <InviteBanner inviteCode={inviteCode} />}

        {signupDone ? (
          <div className="flex flex-col gap-3.5 mt-5">
            <div className="rounded-xl bg-[#2B4739] text-white p-4">
              <p className="font-bold text-sm">✓ Akun dibuat. Satu langkah lagi.</p>
              <p className="text-sm mt-2">
                Kami kirim email ke <strong>{signedUpEmail}</strong>.
              </p>
              <p className="text-sm mt-2">
                Buka emailnya lalu tekan <strong>Aktifkan akun</strong>. Belum ada? Cek folder Spam atau Promosi.
              </p>
            </div>

            {resendStatus && (
              <p className={`text-sm ${resendStatus.startsWith('Gagal') ? 'text-[#A8412E]' : 'text-[#2B4739]'}`}>
                {resendStatus}
              </p>
            )}

            <button
              type="button"
              onClick={() => handleResendConfirmation(signedUpEmail)}
              disabled={resendCooldown > 0}
              className="px-4 py-2.5 rounded-xl bg-white border border-[#DBD5C1] text-[#26302B] font-bold text-sm shadow-sm transition active:scale-95 disabled:opacity-60"
            >
              {resendCooldown > 0 ? `Kirim ulang email (${resendCooldown}s)` : 'Kirim ulang email'}
            </button>

            <button
              type="button"
              onClick={handleRestartSignup}
              className="text-xs text-[#6E6853] underline hover:text-[#26302B] transition"
            >
              Salah alamat email? Daftar ulang
            </button>

            {/* Bug ditemukan Andi (13 Des 2026): kotak ini dulu memakai
                `showWaNudge`, yang TIDAK PERNAH true di jalur signupDone
                (showWaNudge cuma di-set di jalur signUp() session langsung,
                konfirmasi dimatikan) -- jadi tombol WA tidak pernah tampil
                di sini sama sekali. Sekarang SELALU tampil (tidak
                bergantung state showWaNudge, tidak dismissible) supaya
                pengguna yang baru daftar selalu punya jalur bantuan. */}
            <WaHelpLink
              label="Butuh bantuan? Chat kami di WhatsApp"
              className="text-xs text-[#6E6853] underline hover:text-[#26302B] transition"
            />
          </div>
        ) : (
          <>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 mt-5">
          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="px-3 py-2 rounded-lg bg-white border border-[#DBD5C1] text-[#26302B] text-base focus:outline-none focus:ring-1 focus:ring-[#2B4739]"
            />
          </label>

          {/* Peringatan salah ketik domain (brief ANTRE 2 Jan 2027, poin 1b,
              keputusan Andi 21 Des 2026) -- NON-BLOCKING, cuma saran. Cuma
              di mode daftar (typo di mode masuk tidak relevan, akunnya
              sudah ada dengan domain apa pun yang diketik). */}
          {mode === 'daftar' && emailDomainSuggestion && (
            <p className="-mt-2 text-xs text-[#6E6853]">
              Maksudmu{' '}
              <button
                type="button"
                onClick={() => setEmail(emailDomainSuggestion)}
                className="font-bold text-[#2B4739] underline hover:text-[#1E3429] transition"
              >
                {emailDomainSuggestion}
              </button>
              ?
            </p>
          )}

          <label className="flex flex-col gap-1.5 text-sm text-[#6E6853]">
            Password
            <PasswordInput
              value={password}
              onChange={setPassword}
              minLength={6}
              required
              showToggle={!isDemoAccountEmail(email)}
            />
          </label>

          {mode === 'masuk' && (
            <button
              type="button"
              onClick={() => {
                setMode('lupa');
                setError(null);
                setMessage(null);
                setAuthErrorKind(null);
              }}
              className="self-end -mt-2 text-xs text-[#6E6853] underline hover:text-[#26302B] transition"
            >
              Lupa Password?
            </button>
          )}

          {error && <p className="text-sm text-[#A8412E]">{error}</p>}

          {error && authErrorKind === 'email_not_confirmed' && (
            <button
              type="button"
              onClick={() => handleResendConfirmation(email)}
              disabled={resendCooldown > 0}
              className="self-start text-xs font-bold text-[#2B4739] underline hover:text-[#1E3429] transition disabled:opacity-60 disabled:no-underline"
            >
              {resendCooldown > 0 ? `Kirim ulang email (${resendCooldown}s)` : 'Kirim ulang email'}
            </button>
          )}
          {error && authErrorKind === 'invalid_credentials' && (
            <button
              type="button"
              onClick={() => {
                setMode('lupa');
                setError(null);
                setMessage(null);
                setAuthErrorKind(null);
              }}
              className="self-start text-xs font-bold text-[#2B4739] underline hover:text-[#1E3429] transition"
            >
              Lupa password?
            </button>
          )}
          {resendStatus && authErrorKind === 'email_not_confirmed' && (
            <p className={`text-sm ${resendStatus.startsWith('Gagal') ? 'text-[#A8412E]' : 'text-[#2B4739]'}`}>
              {resendStatus}
            </p>
          )}
          {error && authErrorKind === 'rate_limit_project' && (
            <WaHelpLink label="Chat kami di WhatsApp" />
          )}

          {message && <p className="text-sm text-[#2B4739]">{message}</p>}

          {showWaNudge && (
            <div className="flex items-start gap-2 rounded-xl bg-[#E8EFEA] border border-[#2B4739]/20 p-3">
              <p className="flex-1 text-xs text-[#26302B]">
                Butuh bantuan setup?{' '}
                <a
                  href={getWhatsAppShareUrl(SEWALOG_SUPPORT_WHATSAPP, 'Halo, saya baru daftar Sewalog dan butuh bantuan setup.')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold underline hover:text-[#1E3429]"
                >
                  Chat kami di WhatsApp
                </a>
                .
              </p>
              <button
                type="button"
                onClick={() => setShowWaNudge(false)}
                aria-label="Tutup"
                className="shrink-0 p-0.5 rounded hover:bg-[#2B4739]/10 text-[#6E6853]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-sm transition active:scale-95 disabled:opacity-60"
          >
            {mode === 'masuk' ? 'Masuk' : 'Daftar'}
          </button>

          {mode === 'daftar' && (
            <p className="text-[11px] text-[#6E6853] leading-relaxed text-center">
              Dengan mendaftar, kamu menyetujui{' '}
              <a
                href="https://sewalog.com/syarat"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[#26302B]"
              >
                Syarat &amp; Ketentuan
              </a>{' '}
              dan{' '}
              <a
                href="https://sewalog.com/privasi"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[#26302B]"
              >
                Kebijakan Privasi
              </a>{' '}
              Sewalog.
            </p>
          )}
        </form>

        <button
          type="button"
          onClick={() => {
            setMode(mode === 'masuk' ? 'daftar' : 'masuk');
            setError(null);
            setMessage(null);
            setAuthErrorKind(null);
          }}
          className="mt-4 text-xs text-[#6E6853] underline hover:text-[#26302B] transition"
        >
          {mode === 'masuk' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}
        </button>

        <button
          type="button"
          onClick={handleResetDemo}
          disabled={resettingDemo}
          className="mt-2 flex items-center gap-1.5 text-xs text-[#A65C2A] underline hover:text-[#8A4A20] transition disabled:opacity-60 disabled:no-underline"
        >
          {resettingDemo && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
          {resettingDemo ? 'Menyiapkan data contoh, ±1 menit…' : 'Mulai demo akun, Reset data demo'}
        </button>
          </>
        )}
      </div>
    </main>
  );
}
