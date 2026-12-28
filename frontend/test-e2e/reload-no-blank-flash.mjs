// Playwright regression check — "layar tampil dua kali dengan cepat" (28 Des
// 2026). Begitu konten dashboard pertama kali tampil setelah reload, app
// TIDAK BOLEH unmount total (document.body kosong) lagi sebelum menetap --
// akar masalahnya ada di useSubscription.ts (loading lag satu render di
// belakang business.id yang baru tersedia), bukan di retry brief 28 Des,
// lihat catatan di useSubscription.ts. Bukan bagian dari `npm test` (repo
// ini belum punya infra test berbasis browser) -- jalankan manual:
//
//   npm run build && npx vite preview --port 4173 &
//   node test-e2e/reload-no-blank-flash.mjs
//
// Keluar dengan kode 0 kalau tidak ada blank setelah konten pertama, 1 kalau
// terdeteksi (atau kalau konten tidak pernah tampil sama sekali -- gagal,
// bukan lolos diam-diam).
import { chromium } from 'playwright';

const BASE_URL = process.env.PREVIEW_URL ?? 'http://localhost:4173/';
const DEMO_EMAIL = 'demo.pemilik@sewalog.test';
const DEMO_PASSWORD = 'CobaSewalog2026';

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });

  await page.goto(BASE_URL);
  await page.locator('input[type="email"]').first().fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').first().fill(DEMO_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(3000);

  await page.reload({ waitUntil: 'commit' });

  // Diarmkan selekas mungkin di dokumen baru -- reload menghancurkan
  // observer lama bareng seluruh konteks JS sebelumnya.
  await page.evaluate(() => {
    window.__muts = [];
    const obs = new MutationObserver(() => {
      const text = document.body ? document.body.innerText : '';
      window.__muts.push({ t: performance.now(), len: text.length });
    });
    const arm = () => obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    if (document.body) arm();
    else document.addEventListener('DOMContentLoaded', arm);
  });

  await page.waitForTimeout(3000);
  const muts = await page.evaluate(() => window.__muts);
  await browser.close();

  let everHadContent = false;
  for (const m of muts) {
    if (m.len > 0) {
      everHadContent = true;
      continue;
    }
    if (everHadContent) {
      console.error('GAGAL: layar blank (len=0) setelah konten pertama tampil, pada t=' + m.t + 'ms');
      console.error('Semua mutasi:', JSON.stringify(muts, null, 2));
      process.exit(1);
    }
  }

  if (!everHadContent) {
    console.error('GAGAL: konten tidak pernah tampil sama sekali selama pengamatan.');
    process.exit(1);
  }

  console.log('LOLOS: tidak ada blank setelah konten pertama tampil (' + muts.length + ' mutasi diamati).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
