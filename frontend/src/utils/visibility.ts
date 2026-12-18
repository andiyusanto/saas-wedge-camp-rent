// Helper tunggal buat cek "tab ini sedang terlihat sekarang" -- dipakai
// useApiResource.ts dan useBookingRequests.ts supaya polling berhenti
// total (bukan cuma skip fetch) saat tab tersembunyi (HP terkunci, tab
// di belakang). Brief biaya 18 Des 2026: Log Ingestion Supabase membengkak
// karena polling tetap jalan walau tab tidak terlihat.
export function isDocumentVisible(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'visible';
}
