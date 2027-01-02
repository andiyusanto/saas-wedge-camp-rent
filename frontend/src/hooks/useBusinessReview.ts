import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { mapReviewCheckViolation } from '../utils/reviewErrors';
import { toFriendlyErrorMessage } from '../utils/friendlyError';

export type ConsentType = 'named' | 'anonymized' | 'internal_only';

// Naik versinya kalau TEKS penjelasan izin di LanggananScreen.tsx
// berubah secara substansial -- disimpan apa adanya di setiap baris
// consent (append-only, pola marketplace_consents) supaya riwayat
// mencatat persetujuan itu diberikan atas penjelasan versi berapa.
export const REVIEW_CONSENT_TEXT_VERSION = 'v1-2026-11';

export type BusinessReview = {
  reviewText: string;
  rating: number | null;
  updatedAt: string | null;
  consentType: ConsentType | null;
};

// business_reviews/business_review_consents (migration 074) -- ulasan
// bisa diubah kapan saja (upsert), izin APPEND-ONLY (baris baru tiap
// disimpan, "izin saat ini" = baris created_at terbesar). Owner-only
// lewat RLS, tidak ada RPC -- langsung ke tabel.
export function useBusinessReview(businessId: string | undefined) {
  const [review, setReview] = useState<BusinessReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase || !businessId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);

    const [reviewRes, consentRes] = await Promise.all([
      supabase.from('business_reviews').select('review_text, rating, updated_at').eq('business_id', businessId).maybeSingle(),
      supabase
        .from('business_review_consents')
        .select('consent_type')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (reviewRes.error) {
      console.error('useBusinessReview refresh', reviewRes.error);
      setError(toFriendlyErrorMessage(reviewRes.error, 'load'));
    } else {
      setReview({
        reviewText: reviewRes.data?.review_text ?? '',
        rating: reviewRes.data?.rating ?? null,
        updatedAt: reviewRes.data?.updated_at ?? null,
        consentType: (consentRes.data?.consent_type as ConsentType | undefined) ?? null,
      });
    }
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Simpan ulasan + izin SEKALIGUS -- izin wajib dipilih tiap kali
  // menyimpan (brief: "wajib pilih salah satu saat menyimpan"), jadi
  // baris consent baru selalu ditulis bersamaan, bukan cuma saat izin
  // benar-benar berubah (lebih sederhana, dan tetap sesuai "append-only").
  async function save(reviewText: string, rating: number | null, consentType: ConsentType): Promise<{ error: string | null }> {
    if (!supabase || !businessId) return { error: 'Belum terhubung' };
    setSaving(true);
    setError(null);

    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id ?? null;

    // review_text kosong/hanya-spasi disimpan sebagai null, BUKAN string
    // kosong -- migration 102 (enforce_review_min_length) memperlakukan
    // null sebagai "tanpa teks" (bintang saja, tidak kena batas 50
    // karakter), string kosong BUKAN null di SQL jadi harus dikonversi
    // di sini supaya menyimpan rating tanpa komentar tetap longgar.
    const normalizedReviewText = reviewText.trim() === '' ? null : reviewText;

    const { error: reviewError } = await supabase
      .from('business_reviews')
      .upsert({ business_id: businessId, review_text: normalizedReviewText, rating, updated_by: userId });

    if (reviewError) {
      console.error('useBusinessReview save review', reviewError);
      setSaving(false);
      const friendly =
        reviewError.code === '23514' ? mapReviewCheckViolation(reviewError.message) : toFriendlyErrorMessage(reviewError, 'save');
      setError(friendly);
      return { error: friendly };
    }

    const { error: consentError } = await supabase.from('business_review_consents').insert({
      business_id: businessId,
      consent_type: consentType,
      consent_text_version: REVIEW_CONSENT_TEXT_VERSION,
      created_by: userId,
    });

    if (consentError) {
      console.error('useBusinessReview save consent', consentError);
      const friendly = toFriendlyErrorMessage(consentError, 'save');
      setSaving(false);
      setError(friendly);
      return { error: friendly };
    }

    await refresh();
    setSaving(false);
    return { error: null };
  }

  return { review, loading, saving, error, save };
}
