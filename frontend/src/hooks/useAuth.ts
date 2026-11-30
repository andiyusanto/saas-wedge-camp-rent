import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { clearActiveTab } from '../lib/tabStorage';
import { hasIntentionalLogoutMarker, clearIntentionalLogoutMarker } from '../lib/intentionalLogout';

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  // "Sesi berakhir" (brief 25 Nov 2026) -- true kalau SIGNED_OUT terjadi
  // TANPA marker logout sengaja (lib/intentionalLogout.ts), yaitu 401 di
  // apiFetch setelah refresh gagal, ATAU supabase-js SENDIRI mematikan
  // sesi lewat timer auto-refresh latar belakang (GoTrueClient
  // _callRefreshToken -> _removeSession -- memancarkan SIGNED_OUT yang
  // bentuknya PERSIS SAMA, tidak bisa dibedakan dari event-nya sendiri).
  // State React (bukan sessionStorage) -- koreksi koordinator: StrictMode
  // memanggil initializer dua kali, baca-sekali-lalu-hapus di komponen
  // lain berisiko kehilangan nilainya sebelum sempat ditampilkan. Hilang
  // begitu saja saat reload -- itu memang perilaku yang diinginkan, tidak
  // perlu bertahan lintas reload.
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);
      // Supabase mendaratkan user di sini dengan sesi sementara setelah
      // klik link reset password di email (bukan login normal) — App.tsx
      // pakai flag ini buat menyela ke layar "Buat Password Baru" alih-alih
      // langsung masuk ke app dengan sesi itu.
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }
      // Tab terakhir (lib/tabStorage.ts) sengaja TIDAK ikut ke sesi login
      // berikutnya di device yang sama (mis. owner lupa logout, staf lain
      // login) -- login ulang selalu mulai dari Kalender.
      if (event === 'SIGNED_OUT') {
        clearActiveTab();
        setSessionExpired(!hasIntentionalLogoutMarker());
      }
      if (event === 'SIGNED_IN') {
        setSessionExpired(false);
        clearIntentionalLogoutMarker();
      }
    });

    return () => subscription.subscription.unsubscribe();
  }, []);

  return {
    session,
    loading,
    isPasswordRecovery,
    clearPasswordRecovery: () => setIsPasswordRecovery(false),
    sessionExpired,
  };
}
