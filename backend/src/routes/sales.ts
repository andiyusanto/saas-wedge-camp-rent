import { Router } from 'express';
import { createRequestClient } from '../lib/supabaseClient.js';
import { resolveActorName } from '../lib/audit.js';

const router = Router();

// Jual Cepat (brief 1 Des 2026, research/brief-jual-cepat-2026-12.md) --
// penjualan barang/jasa TANPA sewa alat, terpisah dari POST /bookings
// (yang tetap mewajibkan minimal satu alat sewa, tidak diubah sama
// sekali). Harga SELALU dibaca dari katalog di dalam RPC
// create_quick_sale (migration 081) -- Express cuma meneruskan sale_
// item_id+quantity, tidak ada override harga di v1.
router.post('/sales', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const { businessId, items, payment_method, customer_id, customer_name } = req.body as {
    businessId?: string;
    items?: { sale_item_id: string; quantity: number }[];
    payment_method?: string;
    customer_id?: string | null;
    customer_name?: string | null;
  };

  if (!businessId) {
    res.status(400).json({ error: 'businessId wajib diisi' });
    return;
  }
  if (!Array.isArray(items) || items.length < 1) {
    res.status(400).json({ error: 'Pilih minimal satu barang/jasa' });
    return;
  }
  if (!payment_method || !['tunai', 'transfer', 'qris'].includes(payment_method)) {
    res.status(400).json({ error: 'Pilih cara bayar' });
    return;
  }

  const supabase = createRequestClient(req);
  const { data: actorData } = await supabase.auth.getUser();
  if (!actorData.user) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  // Pola PERSIS add_booking_payment (routes/trackings.ts) -- nama yang
  // dikirim ke RPC DIRESOLVE dari business_members/owner_name di
  // Express, BUKAN email staf mentah, supaya created_by_name yang
  // tampil di struk/Riwayat Jual Cepat tidak pernah membocorkan alamat
  // email staf (review koordinator pada migration 081).
  const actorName = await resolveActorName(
    supabase,
    businessId,
    actorData.user.id,
    actorData.user.email ?? actorData.user.id,
  );

  const { data, error } = await supabase.rpc('create_quick_sale', {
    p_business_id: businessId,
    p_items: items.map((i) => ({ sale_item_id: i.sale_item_id, quantity: Number(i.quantity) })),
    p_payment_method: payment_method,
    p_created_by_name: actorName,
    p_customer_id: customer_id ?? null,
    p_customer_name: customer_id ? null : (customer_name ?? null),
  });

  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }

  const row = Array.isArray(data) ? data[0] : data;
  res.json({ ok: true, sale: row });
});

router.post('/sales/:id/cancel', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const { id } = req.params;
  const { reason } = req.body as { reason?: string };

  if (!reason || !reason.trim()) {
    res.status(400).json({ error: 'Alasan pembatalan wajib diisi' });
    return;
  }

  const supabase = createRequestClient(req);
  const { error } = await supabase.rpc('cancel_quick_sale', { p_sale_id: id, p_reason: reason.trim() });

  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }

  res.json({ ok: true });
});

export default router;
