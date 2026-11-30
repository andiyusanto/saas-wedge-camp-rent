import { createClient } from '@supabase/supabase-js';

// Fallback MURNI untuk bisa diimpor di bawah `node --import tsx --test`
// (unit test apiFetch, lib/__tests__/api.test.ts), di mana `import.meta.env`
// (fitur Vite) tidak pernah terisi sama sekali -- akses `.VITE_X` di
// atasnya langsung crash "Cannot read properties of undefined". Dibaca
// lewat `globalThis.process` (bukan identifier `process` polos) supaya
// tidak perlu @types/node di tsconfig frontend (browser-only lib) DAN
// tidak pernah melempar "process is not defined" di browser -- properti
// yang tidak ada di objek cukup undefined, tidak ReferenceError. TIDAK
// mengubah perilaku build/dev Vite sungguhan: `import.meta.env.VITE_X`
// di sana SELALU sudah berupa string literal hasil static replacement
// Vite saat build, jadi fallback ini tidak pernah tereksekusi di app asli.
const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL ?? nodeEnv?.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? nodeEnv?.VITE_SUPABASE_PUBLISHABLE_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);

// null kalau .env belum diisi, supaya UI bisa menampilkan status
// "belum terhubung" alih-alih crash ke layar putih.
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey)
  : null;
