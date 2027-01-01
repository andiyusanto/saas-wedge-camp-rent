// Kartu "Hadiah" (migration 099) -- pola PERSIS mapBusinessCheckViolation
// (businessCheckErrors.ts)/mapPublicPageCheckViolation (publicPageErrors.ts):
// menerjemahkan pesan `raise exception` Postgres dari claim_subscription_gift
// jadi kalimat jelas, fallback umum untuk yang tidak dikenali -- TIDAK
// PERNAH tampilkan teks Postgres mentah ke pengguna.
const GENERIC_CLAIM_GIFT_ERROR = 'Gagal mengklaim hadiah. Coba lagi beberapa saat lagi.';

const MESSAGE_FRAGMENTS: { fragment: string; friendly: string }[] = [
  { fragment: 'tidak ditemukan', friendly: 'Hadiah ini tidak ditemukan. Muat ulang halaman, lalu coba lagi.' },
  { fragment: 'tidak berhak', friendly: 'Kamu tidak berhak mengklaim hadiah ini.' },
  {
    fragment: 'belum punya baris subscriptions',
    friendly: 'Ada masalah pada data langganan rental ini. Hubungi kami lewat WhatsApp.',
  },
];

export function mapClaimGiftError(errorMessage: string): string {
  for (const { fragment, friendly } of MESSAGE_FRAGMENTS) {
    if (errorMessage.includes(fragment)) return friendly;
  }
  return GENERIC_CLAIM_GIFT_ERROR;
}
