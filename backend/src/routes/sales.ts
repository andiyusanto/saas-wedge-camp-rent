import { Router } from 'express';
import { createRequestClient } from '../lib/supabaseClient.js';
import { resolveActorName } from '../lib/audit.js';
import { validateManualDiscount } from '../lib/validation.js';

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

  const {
    businessId,
    items,
    payment_method,
    customer_id,
    customer_name,
    service_order,
    manual_discount_amount,
    manual_discount_reason,
  } = req.body as {
    businessId?: string;
    items?: { sale_item_id: string; quantity: number }[];
    payment_method?: string | null;
    customer_id?: string | null;
    customer_name?: string | null;
    // Order Jasa (brief Gelombang 3, migration 085) -- opsional, hanya
    // kalau keranjang punya minimal satu jasa dan staf mencentang
    // "Barang pelanggan dititipkan". pay_now=false (Bayar saat ambil)
    // WAJIB payment_method null -- cara bayarnya belum ditentukan,
    // baru dipilih nanti saat Sudah Diambil.
    service_order?: { due_date: string; due_time?: string | null; item_note?: string | null; pay_now: boolean } | null;
    // Potongan Harga Manual (brief Varisha 2, migration 096) -- HANYA
    // untuk Jual Cepat biasa, RPC menolak keras kalau dipakai bersama
    // service_order (lihat migration 096). QuickSaleModal.tsx sudah
    // menyembunyikan/mereset kontrolnya saat service order dicentang.
    manual_discount_amount?: number | null;
    manual_discount_reason?: string | null;
  };

  if (!businessId) {
    res.status(400).json({ error: 'businessId wajib diisi' });
    return;
  }
  if (!Array.isArray(items) || items.length < 1) {
    res.status(400).json({ error: 'Pilih minimal satu barang/jasa' });
    return;
  }

  const discount = validateManualDiscount(manual_discount_amount, manual_discount_reason);
  if (discount.error) {
    res.status(400).json({ error: discount.error });
    return;
  }
  if (discount.amount > 0 && service_order) {
    res.status(400).json({ error: 'Potongan belum didukung untuk Order Jasa' });
    return;
  }

  const isServiceOrderPayLater = !!service_order && !service_order.pay_now;
  if (isServiceOrderPayLater) {
    if (payment_method) {
      res.status(400).json({ error: 'Cara bayar belum ditentukan untuk order "Bayar saat ambil"' });
      return;
    }
  } else if (!payment_method || !['tunai', 'transfer', 'qris'].includes(payment_method)) {
    res.status(400).json({ error: 'Pilih cara bayar' });
    return;
  }

  if (service_order && !service_order.due_date) {
    res.status(400).json({ error: 'Janji selesai wajib diisi' });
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
    p_payment_method: payment_method ?? null,
    p_created_by_name: actorName,
    p_customer_id: customer_id ?? null,
    p_customer_name: customer_id ? null : (customer_name ?? null),
    p_service_order: service_order
      ? { due_date: service_order.due_date, due_time: service_order.due_time ?? null, item_note: service_order.item_note ?? null, pay_now: service_order.pay_now }
      : null,
    p_manual_discount_amount: discount.amount,
    p_manual_discount_reason: discount.reason,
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

// ---- Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) ----

router.patch('/sales/service-orders/lines/:lineId/price', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const { lineId } = req.params;
  const { new_price, reason, businessId } = req.body as { new_price?: number; reason?: string | null; businessId?: string };

  if (typeof new_price !== 'number' || new_price < 0) {
    res.status(400).json({ error: 'Harga tidak valid' });
    return;
  }
  if (!businessId) {
    res.status(400).json({ error: 'businessId wajib diisi' });
    return;
  }

  const supabase = createRequestClient(req);
  const { data: actorData } = await supabase.auth.getUser();
  if (!actorData.user) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const actorName = await resolveActorName(supabase, businessId, actorData.user.id, actorData.user.email ?? actorData.user.id);

  const { error } = await supabase.rpc('update_service_order_line_price', {
    p_sale_line_id: lineId,
    p_new_price: new_price,
    p_changed_by_name: actorName,
    p_reason: reason?.trim() || null,
  });

  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }
  res.json({ ok: true });
});

router.post('/sales/service-orders/:id/advance', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const { id } = req.params;
  const { new_status, payment_method, businessId } = req.body as {
    new_status?: 'siap_diambil' | 'diambil';
    payment_method?: string | null;
    businessId?: string;
  };

  if (!new_status || !['siap_diambil', 'diambil'].includes(new_status)) {
    res.status(400).json({ error: 'Status tidak valid' });
    return;
  }
  if (!businessId) {
    res.status(400).json({ error: 'businessId wajib diisi' });
    return;
  }

  const supabase = createRequestClient(req);
  const { data: actorData } = await supabase.auth.getUser();
  if (!actorData.user) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const actorName = await resolveActorName(supabase, businessId, actorData.user.id, actorData.user.email ?? actorData.user.id);

  const { error } = await supabase.rpc('advance_service_order_status', {
    p_service_order_id: id,
    p_new_status: new_status,
    p_changed_by_name: actorName,
    p_payment_method: payment_method ?? null,
  });

  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }
  res.json({ ok: true });
});

router.post('/sales/:id/service-order/cancel', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const { id } = req.params;
  const { reason, businessId, refund_kind, refund_amount } = req.body as {
    reason?: string;
    businessId?: string;
    refund_kind?: 'semua' | 'sebagian' | 'tidak_ada';
    refund_amount?: number | null;
  };

  if (!reason || !reason.trim()) {
    res.status(400).json({ error: 'Alasan pembatalan wajib diisi' });
    return;
  }
  if (!businessId) {
    res.status(400).json({ error: 'businessId wajib diisi' });
    return;
  }

  const supabase = createRequestClient(req);
  const { data: actorData } = await supabase.auth.getUser();
  if (!actorData.user) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const actorName = await resolveActorName(supabase, businessId, actorData.user.id, actorData.user.email ?? actorData.user.id);

  const { error } = await supabase.rpc('cancel_service_order', {
    p_sale_id: id,
    p_reason: reason.trim(),
    p_created_by_name: actorName,
    p_refund_kind: refund_kind ?? 'tidak_ada',
    p_refund_amount: refund_amount ?? null,
  });

  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }
  res.json({ ok: true });
});

export default router;
