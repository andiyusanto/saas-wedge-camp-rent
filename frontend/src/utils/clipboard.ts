// Helper salin-ke-clipboard dipakai tombol "Salin nominal"/"Salin nomor
// rekening" (LanggananScreen.tsx) -- navigator.clipboard butuh secure
// context (https/localhost), jatuh balik ke document.execCommand('copy')
// lewat textarea sementara untuk browser lama/http non-aman, supaya
// tombol tetap berfungsi di lingkungan itu alih-alih diam gagal.
export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof window !== 'undefined' && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // lanjut ke fallback di bawah
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
