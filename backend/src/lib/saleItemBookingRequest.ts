// Fungsi murni untuk Barang Jual di Pesanan Online (Gelombang 4 bagian 1,
// brief disetujui Andi 3 Des 2026, research/brief-barang-jual-pesanan-
// online-2026-12.md) -- diekstrak dari routes/bookingRequests.ts supaya
// bisa diuji tanpa Express/Supabase, pola persis bundleBookingRequest.ts.
// HANYA barang non-jasa, HANYA kalau keranjang sudah punya minimal 1
// alat sewa (ditegakkan di bookingRequests.ts, bukan di sini -- modul
// ini murni bentuk/jumlah baris, tidak tahu soal keranjang alat).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Sinkron dengan constraint migration 089 (quantity check 1-10) dan
// maks 10 baris -- di sini kedua batas itu kebetulan sama angkanya,
// tapi secara konsep beda (baris vs total unit), persis seperti
// MAX_ITEMS_PER_REQUEST (baris) vs batas 20 unit (bundleBookingRequest.ts).
export const MAX_SALE_ITEMS_PER_REQUEST = 10;

export type SubmitSaleItemInput = { sale_item_id: string; quantity: number };

// Sama pola validateSubmitRows (bundleBookingRequest.ts) -- quantity
// integer 1-10, sale_item_id wajib UUID. Array kosong/undefined dianggap
// VALID (barang jual opsional, beda dari p_items alat yang wajib
// non-kosong) -- caller yang memutuskan apakah array kosong berarti
// "tidak pesan barang jual sama sekali".
export function validateSaleItemRows(raw: unknown): SubmitSaleItemInput[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_SALE_ITEMS_PER_REQUEST) return null;
  const rows: SubmitSaleItemInput[] = [];
  for (const row of raw) {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    if (typeof r.sale_item_id !== 'string' || !UUID_RE.test(r.sale_item_id)) return null;
    if (typeof r.quantity !== 'number' || !Number.isInteger(r.quantity) || r.quantity < 1 || r.quantity > MAX_SALE_ITEMS_PER_REQUEST) {
      return null;
    }
    rows.push({ sale_item_id: r.sale_item_id, quantity: r.quantity });
  }
  return rows;
}

// Pola persis mergeDuplicateItems -- [{A,2},{A,1}] jadi [{A,3}] SEBELUM
// dibandingkan ke batas total 10/divalidasi ke katalog.
export function mergeDuplicateSaleItems(rows: SubmitSaleItemInput[]): SubmitSaleItemInput[] {
  const merged = new Map<string, number>();
  for (const row of rows) {
    merged.set(row.sale_item_id, (merged.get(row.sale_item_id) ?? 0) + row.quantity);
  }
  return Array.from(merged.entries()).map(([sale_item_id, quantity]) => ({ sale_item_id, quantity }));
}
