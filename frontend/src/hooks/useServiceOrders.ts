import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { apiFetch } from '../lib/api';
import { translateNetworkError } from '../utils/retryableError';

// Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) --
// dibangun DI ATAS Jual Cepat/sales. Hook ini CUMA untuk daftar "Order
// Jasa" di tab Transaksi Aktif (status dikerjakan/siap_diambil) --
// Riwayat punya fetch terpisah (useHistory.ts, semua status).
export type ServiceOrderLine = {
  lineId: string;
  saleItemId: string | null;
  name: string;
  quantity: number;
  priceAtSale: number;
  subtotal: number;
  isService: boolean;
};

export type ServiceOrderRow = {
  serviceOrderId: string;
  saleId: string;
  saleNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  workStatus: 'dikerjakan' | 'siap_diambil' | 'diambil';
  dueDate: string;
  dueTime: string | null;
  itemNote: string | null;
  createdAt: string;
  totalPrice: number;
  remaining: number;
  lines: ServiceOrderLine[];
};

type RawRow = {
  id: string;
  work_status: 'dikerjakan' | 'siap_diambil' | 'diambil';
  due_date: string;
  due_time: string | null;
  item_note: string | null;
  sales: {
    id: string;
    sale_number: string;
    customer_name: string | null;
    customers: { name: string; phone: string | null } | { name: string; phone: string | null }[] | null;
    total_price: number;
    status: 'selesai' | 'dibatalkan';
    created_at: string;
    sale_lines: { id: string; sale_item_id: string | null; name: string; quantity: number; price_at_sale: number; subtotal: number; sale_items: { is_service: boolean } | null }[] | null;
    sale_payments: { amount: number }[] | null;
  } | null;
};

function mapRow(row: RawRow): ServiceOrderRow | null {
  const sale = row.sales;
  // cancel_service_order (085) mengubah sales.status='dibatalkan' TANPA
  // menyentuh service_orders.work_status (order yang dibatalkan sebelum
  // 'diambil' tidak masuk akal diberi status kerja apa pun) -- daftar
  // "Order Jasa" aktif di Transaksi Aktif WAJIB menyaring ini sendiri,
  // supaya order yang sudah dibatalkan tidak terus nongol seolah masih
  // berjalan (ditemukan lewat Playwright: tanpa filter ini, order
  // dibatalkan tetap tampil karena work_status masih 'dikerjakan').
  if (!sale || sale.status === 'dibatalkan') return null;
  const linkedCustomer = Array.isArray(sale.customers) ? sale.customers[0] : sale.customers;
  const paid = (sale.sale_payments ?? []).reduce((sum, p) => sum + p.amount, 0);
  return {
    serviceOrderId: row.id,
    saleId: sale.id,
    saleNumber: sale.sale_number,
    customerName: sale.customer_name ?? linkedCustomer?.name ?? null,
    customerPhone: linkedCustomer?.phone ?? null,
    workStatus: row.work_status,
    dueDate: row.due_date,
    dueTime: row.due_time,
    itemNote: row.item_note,
    createdAt: sale.created_at,
    totalPrice: sale.total_price,
    remaining: sale.total_price - paid,
    lines: (sale.sale_lines ?? []).map((l) => ({
      lineId: l.id,
      saleItemId: l.sale_item_id,
      name: l.name,
      quantity: l.quantity,
      priceAtSale: l.price_at_sale,
      subtotal: l.subtotal,
      isService: l.sale_items?.is_service ?? false,
    })),
  };
}

const SELECT_FIELDS =
  'id, work_status, due_date, due_time, item_note, sales(id, sale_number, customer_name, customers(name, phone), total_price, status, created_at, ' +
  'sale_lines(id, sale_item_id, name, quantity, price_at_sale, subtotal, sale_items(is_service)), sale_payments(amount))';

export function useServiceOrders(session: Session, businessId: string) {
  const [orders, setOrders] = useState<ServiceOrderRow[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data } = await supabase
      .from('service_orders')
      .select(SELECT_FIELDS)
      .eq('business_id', businessId)
      .in('work_status', ['dikerjakan', 'siap_diambil'])
      .order('due_date')
      .order('id');
    setOrders(((data ?? []) as unknown as RawRow[]).map(mapRow).filter((r): r is ServiceOrderRow => r !== null));
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function updateLinePrice(lineId: string, newPrice: number, reason: string | null): Promise<{ error: string | null }> {
    try {
      await apiFetch(session, `/api/sales/service-orders/lines/${lineId}/price`, {
        method: 'PATCH',
        body: JSON.stringify({ new_price: newPrice, reason, businessId }),
      });
      await refresh();
      return { error: null };
    } catch (err) {
      { const message = err instanceof Error ? err.message : 'Gagal mengubah harga.'; return { error: translateNetworkError({ message }, 'save') ?? message }; }
    }
  }

  async function advance(
    serviceOrderId: string,
    newStatus: 'siap_diambil' | 'diambil',
    paymentMethod: 'tunai' | 'transfer' | 'qris' | null,
  ): Promise<{ error: string | null }> {
    try {
      await apiFetch(session, `/api/sales/service-orders/${serviceOrderId}/advance`, {
        method: 'POST',
        body: JSON.stringify({ new_status: newStatus, payment_method: paymentMethod, businessId }),
      });
      await refresh();
      return { error: null };
    } catch (err) {
      { const message = err instanceof Error ? err.message : 'Gagal mengubah status.'; return { error: translateNetworkError({ message }, 'save') ?? message }; }
    }
  }

  async function cancelOrder(
    saleId: string,
    reason: string,
    refundKind: 'semua' | 'sebagian' | 'tidak_ada',
    refundAmount: number | null,
  ): Promise<{ error: string | null }> {
    try {
      await apiFetch(session, `/api/sales/${saleId}/service-order/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason, businessId, refund_kind: refundKind, refund_amount: refundAmount }),
      });
      await refresh();
      return { error: null };
    } catch (err) {
      { const message = err instanceof Error ? err.message : 'Gagal membatalkan order.'; return { error: translateNetworkError({ message }, 'save') ?? message }; }
    }
  }

  return { orders, loading, refresh, updateLinePrice, advance, cancelOrder };
}
