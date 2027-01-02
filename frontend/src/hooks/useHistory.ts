import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { todayStr, tzOffsetSuffix } from '../utils/formatters';
import type { RentalDayMode } from '../utils/formatters';
import { isMoneyDepositHeld } from '../utils/depositSummary';
import { toFriendlyErrorMessage } from '../utils/friendlyError';
import type { TransactionNumberQuery } from '../utils/transactionNumberSearch';

export type HistoryBookingItem = {
  item_id: string | null;
  name: string;
  category: string | null;
  variant: string | null;
  size: string | null;
  color: string | null;
  quantity: number;
  subtotal: number | null;
  price_at_booking: number;
  // Penanda paket (migration 064, Tahap 1) — ditambah untuk "Ringkasan per
  // Paket" di Laporan (utils/reportAggregation.ts). null = alat biasa.
  bundle_id: string | null;
  bundle_instance_id: string | null;
  bundle_name: string | null;
  // total_units SAAT INI (bukan snapshot) — dipakai keterpakaian % di
  // Laporan. null kalau alat sudah dihapus dari katalog (tidak mungkin
  // sebenarnya, items tidak pernah di-hard-delete, cuma jaga-jaga join null).
  total_units: number | null;
};

// Barang Jual (habis pakai), v1 (brief 16 Nov 2026, migration 066) --
// snapshot nama+harga, dipakai sheet "Penjualan Barang" (historyExport.ts)
// dan Laporan (reportAggregation.ts).
export type HistorySaleItem = {
  sale_item_id: string;
  name: string;
  quantity: number;
  price_at_booking: number;
  subtotal: number;
  // Barang vs Jasa di Laporan (brief Varisha 2, 20 Des 2026) -- is_service
  // CURRENT dari katalog `sale_items` (join, bukan snapshot) karena
  // booking_sale_items sendiri tidak punya kolom ini -- pola PERSIS join
  // `sale_items(is_service)` yang sudah dipakai `sale_lines` (Jual Cepat)
  // di HistorySale.lines di bawah. false kalau baris katalognya sudah
  // dihapus (tidak mungkin sebenarnya, soft-delete saja, jaga-jaga null).
  is_service: boolean;
};

export type HistoryBooking = {
  id: string;
  booking_number: string | null;
  status: string;
  start_date: string;
  end_date: string;
  created_at: string;
  total_price: number;
  dp_paid: number;
  customer: { name: string; phone: string | null } | null;
  items: HistoryBookingItem[];
  saleItems: HistorySaleItem[];
  penalties: { type: string; amount: number; item_id: string | null }[];
  // Snapshot (migration 049) — mode saat booking ini DIBUAT, null untuk
  // baris dari sebelum fitur ini (ditafsirkan 'per_hari_kalender').
  rental_day_mode: RentalDayMode | null;
  // Pelunasan (brief 17 Nov 2026, migration 067) -- dipakai Laporan
  // "Uang Diterima" per bulan paid_at (reportAggregation.ts). CATATAN:
  // kelengkapannya ikut rentang start_date fetch (lihat caller), jadi
  // pembayaran yang dicatat jauh SEBELUM start_date booking tapi di
  // LUAR rentang itu (kasus langka, lintas tahun) tidak ikut terhitung —
  // didokumentasikan sebagai keterbatasan v1, bukan bug.
  payments: { amount: number; paid_at: string; kind: string }[];
  // Pelanggan + Member/Diskon (migration 073) -- snapshot per transaksi.
  discount_type_name: string | null;
  discount_percent: number | null;
  discount_amount: number;
  // Voucher Pelanggan Setia (migration 090) -- snapshot per transaksi, 0 = tanpa voucher.
  voucher_discount_amount: number;
  // Potongan Harga Manual (Rp, migration 092) -- snapshot per transaksi,
  // 0/null = tanpa potongan. Alasan+pencatat ditampilkan di baris
  // Riwayat (bukan struk/Nota -- lihat ReceiptData.manualDiscountAmount).
  manual_discount_amount: number;
  manual_discount_reason: string | null;
  manual_discount_by_name: string | null;
  // Catatan Transaksi (migration 095) -- null = tanpa catatan.
  note: string | null;
  // Rencana bayar (migration 077) -- snapshot, null = tidak diisi.
  payment_plan: 'transfer' | 'qris' | 'cash' | null;
  // Bebaskan denda telat (migration 077) -- null = tidak pernah dibebaskan.
  late_fee_waived_amount: number | null;
  late_fee_waived_reason: string | null;
  late_fee_waived_by_name: string | null;
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- cuma baris AKTIF
  // (deleted_at null), TERPISAH dari harga sewa (seperti denda).
  extra_charges: { name: string; amount: number }[];
  // DP hangus saat batal (Bagian B Gelombang 3, migration 088) --
  // cancel_settled_at null = belum diselesaikan sama sekali (booking
  // 'dibatalkan' yang pengambilan keputusannya "Lewati" saat itu, bisa
  // diselesaikan belakangan dari Riwayat). cancel_forfeit_amount cuma
  // relevan kalau sudah diselesaikan (refund_partial/forfeit).
  cancel_settled_at: string | null;
  cancel_settled_choice: 'refund_full' | 'refund_partial' | 'forfeit' | null;
  cancel_forfeit_amount: number;
  cancel_forfeit_reason: string | null;
  cancel_forfeit_by_name: string | null;
  cancel_forfeit_at: string | null;
};

// subtotal/price_at_booking (migration 034), penalties.item_id (migration
// 029), bundle_id/bundle_instance_id/bundle_name (migration 064), dan
// items.total_units ditambah buat Laporan (utils/reportAggregation.ts) &
// export Excel (utils/historyExport.ts). Pola fallback subtotal null sama
// persis InvoiceModal.tsx (baris lama sebelum migration 034, tidak
// di-backfill).
const SELECT_FIELDS =
  'id, booking_number, status, start_date, end_date, created_at, total_price, dp_paid, rental_day_mode, discount_type_name, discount_percent, discount_amount, voucher_discount_amount, manual_discount_amount, manual_discount_reason, manual_discount_by_name, note, payment_plan, late_fee_waived_amount, late_fee_waived_reason, late_fee_waived_by_name, cancel_settled_at, cancel_settled_choice, cancel_forfeit_amount, cancel_forfeit_reason, cancel_forfeit_by_name, cancel_forfeit_at, customers(name, phone), booking_items(quantity, subtotal, price_at_booking, bundle_id, bundle_instance_id, bundle_name, items(id, name, category, variant, size, color, total_units)), booking_sale_items(sale_item_id, name, quantity, price_at_booking, subtotal, sale_items(is_service)), penalties(type, amount, item_id), booking_payments(amount, paid_at, kind), booking_extra_charges(name, amount, deleted_at)';

type RawBooking = {
  id: string;
  booking_number: string | null;
  status: string;
  start_date: string;
  end_date: string;
  created_at: string;
  total_price: number;
  dp_paid: number;
  rental_day_mode: RentalDayMode | null;
  discount_type_name: string | null;
  discount_percent: number | null;
  discount_amount: number;
  voucher_discount_amount: number;
  manual_discount_amount: number;
  manual_discount_reason: string | null;
  manual_discount_by_name: string | null;
  // Catatan Transaksi (migration 095) -- null = tanpa catatan.
  note: string | null;
  payment_plan: 'transfer' | 'qris' | 'cash' | null;
  late_fee_waived_amount: number | null;
  late_fee_waived_reason: string | null;
  late_fee_waived_by_name: string | null;
  cancel_settled_at: string | null;
  cancel_settled_choice: 'refund_full' | 'refund_partial' | 'forfeit' | null;
  cancel_forfeit_amount: number;
  cancel_forfeit_reason: string | null;
  cancel_forfeit_by_name: string | null;
  cancel_forfeit_at: string | null;
  customers: { name: string; phone: string | null } | null;
  booking_items:
    | {
        quantity: number;
        subtotal: number | null;
        price_at_booking: number;
        bundle_id: string | null;
        bundle_instance_id: string | null;
        bundle_name: string | null;
        items: {
          id: string;
          name: string;
          category: string | null;
          variant: string | null;
          size: string | null;
          color: string | null;
          total_units: number;
        } | null;
      }[]
    | null;
  booking_sale_items:
    | { sale_item_id: string; name: string; quantity: number; price_at_booking: number; subtotal: number; sale_items: { is_service: boolean } | null }[]
    | null;
  penalties: { type: string; amount: number; item_id: string | null }[] | null;
  booking_payments: { amount: number; paid_at: string; kind: string }[] | null;
  booking_extra_charges: { name: string; amount: number; deleted_at: string | null }[] | null;
};

function mapBooking(row: RawBooking): HistoryBooking {
  return {
    id: row.id,
    booking_number: row.booking_number,
    status: row.status,
    start_date: row.start_date,
    end_date: row.end_date,
    created_at: row.created_at,
    total_price: row.total_price,
    dp_paid: row.dp_paid,
    rental_day_mode: row.rental_day_mode,
    discount_type_name: row.discount_type_name,
    discount_percent: row.discount_percent,
    discount_amount: row.discount_amount,
    voucher_discount_amount: row.voucher_discount_amount,
    manual_discount_amount: row.manual_discount_amount,
    manual_discount_reason: row.manual_discount_reason,
    manual_discount_by_name: row.manual_discount_by_name,
    note: row.note ?? null,
    payment_plan: row.payment_plan,
    late_fee_waived_amount: row.late_fee_waived_amount,
    late_fee_waived_reason: row.late_fee_waived_reason,
    late_fee_waived_by_name: row.late_fee_waived_by_name,
    cancel_settled_at: row.cancel_settled_at,
    cancel_settled_choice: row.cancel_settled_choice,
    cancel_forfeit_amount: row.cancel_forfeit_amount,
    cancel_forfeit_reason: row.cancel_forfeit_reason,
    cancel_forfeit_by_name: row.cancel_forfeit_by_name,
    cancel_forfeit_at: row.cancel_forfeit_at,
    customer: row.customers,
    items: (row.booking_items ?? []).map((bi) => ({
      item_id: bi.items?.id ?? null,
      name: bi.items?.name ?? '',
      category: bi.items?.category ?? null,
      variant: bi.items?.variant ?? null,
      size: bi.items?.size ?? null,
      color: bi.items?.color ?? null,
      quantity: bi.quantity,
      subtotal: bi.subtotal,
      price_at_booking: bi.price_at_booking,
      bundle_id: bi.bundle_id,
      bundle_instance_id: bi.bundle_instance_id,
      bundle_name: bi.bundle_name,
      total_units: bi.items?.total_units ?? null,
    })),
    saleItems: (row.booking_sale_items ?? []).map((si) => ({
      sale_item_id: si.sale_item_id,
      name: si.name,
      quantity: si.quantity,
      price_at_booking: si.price_at_booking,
      subtotal: si.subtotal,
      is_service: si.sale_items?.is_service ?? false,
    })),
    penalties: row.penalties ?? [],
    payments: row.booking_payments ?? [],
    extra_charges: (row.booking_extra_charges ?? []).filter((c) => !c.deleted_at).map((c) => ({ name: c.name, amount: c.amount })),
  };
}

// 'start_date' -- booking yang MULAI di [from,to] (pola Riwayat/sheet
// "Per Alat" yang sudah ada, dan Laporan Bulanan). 'overlap' -- booking
// yang RENTANG tanggalnya bersinggungan dengan [from,to] sama sekali
// (start <= to DAN end >= from) -- dipakai Laporan per Alat supaya
// keterpakaian bisa dipotong ke periode (koordinator 16 Nov 2026, lihat
// utils/reportAggregation.ts clipOccupiedDaysToPeriod()) tanpa
// kehilangan booking yang melintasi batas periode.
// 'created_at' -- booking yang DICATAT (bookings.created_at, di zona
// RENTAL, pola fetchPaymentsInYear/fetchHistorySales) di [from,to] --
// brief Varisha 2 (toggle Riwayat "Berdasarkan: Mulai Sewa/Tanggal
// dicatat"), default tetap 'start_date' (regresi aman). Laporan TIDAK
// memakai mode ini sama sekali.
export type HistoryDateFilterMode = 'start_date' | 'overlap' | 'created_at';

// Diekstrak dari useHistory() di bawah (TIDAK diubah perilakunya) supaya
// bisa dipakai juga oleh useLaporanData.ts dengan filter tanggal yang
// independen dari filter Riwayat. Paginasi (CLAUDE.md bagian 7): halaman
// DIJALANKAN PARALEL (koordinator 16 Nov 2026) -- jumlah total diketahui
// lebih dulu lewat count query (head:true, filter SAMA), baru semua
// request .range() ditembak sekaligus lewat Promise.all, bukan menunggu
// satu-satu. Latensi didominasi round-trip jaringan, bukan waktu
// eksekusi Postgres -- untuk ~5.000 booking/tahun (5 halaman), ini
// mengubah "5x round-trip berurutan" jadi "1x round-trip" (semua
// berjalan bersamaan), jauh lebih cepat dari sebelumnya tanpa menambah
// query N+1 apa pun.
export async function fetchHistoryBookings(
  businessId: string,
  from: string,
  to: string,
  mode: HistoryDateFilterMode = 'start_date',
  // Dipakai HANYA untuk mode 'created_at' (timestamptz, zona RENTAL --
  // pola fetchHistorySales/fetchPaymentsInYear). Diabaikan untuk
  // 'start_date'/'overlap' (kolom date, tidak perlu offset zona).
  timezone?: string | null,
): Promise<{ rows: HistoryBooking[]; error: string | null }> {
  if (!supabase) return { rows: [], error: null };

  const PAGE_SIZE = 1000;
  const tzOffset = tzOffsetSuffix(timezone);
  const createdFromTs = `${from}T00:00:00${tzOffset}`;
  const createdToTs = `${to}T23:59:59.999${tzOffset}`;

  // mode 'overlap': booking yang rentangnya bersinggungan dengan [from,to]
  // -- start_date <= to DAN end_date >= from (termasuk booking yang mulai
  // sebelum `from` tapi masih berlangsung, atau berakhir sesudah `to`).
  // mode 'created_at': booking yang DICATAT (bookings.created_at) di
  // [from,to], timestamptz dengan offset zona rental (brief Varisha 2,
  // toggle Riwayat "Tanggal dicatat").
  const countBase = supabase.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', businessId);
  const countQuery =
    mode === 'start_date'
      ? countBase.gte('start_date', from).lte('start_date', to)
      : mode === 'created_at'
        ? countBase.gte('created_at', createdFromTs).lte('created_at', createdToTs)
        : countBase.lte('start_date', to).gte('end_date', from);
  const { count, error: countError } = await countQuery;
  if (countError) return { rows: [], error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageIndexes = Array.from({ length: totalPages }, (_, i) => i);

  const orderCol = mode === 'created_at' ? 'created_at' : 'start_date';
  const pageResults = await Promise.all(
    pageIndexes.map((pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      const base = supabase!
        .from('bookings')
        .select(SELECT_FIELDS)
        .eq('business_id', businessId)
        .order(orderCol, { ascending: false })
        .order('id', { ascending: false });
      const filtered =
        mode === 'start_date'
          ? base.gte('start_date', from).lte('start_date', to)
          : mode === 'created_at'
            ? base.gte('created_at', createdFromTs).lte('created_at', createdToTs)
            : base.lte('start_date', to).gte('end_date', from);
      return filtered.range(offset, offset + PAGE_SIZE - 1);
    }),
  );

  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { rows: [], error: firstError.message };

  const rows = pageResults.flatMap((r) => (r.data ?? []) as unknown as RawBooking[]);
  return { rows: rows.map(mapBooking), error: null };
}

// "Uang Diterima" per bulan paid_at (brief Pelunasan 17 Nov 2026, revisi
// koordinator 17 Nov 2026) -- SEBELUMNYA dihitung dari payments yang
// menumpang di `bookings` yang sudah difilter per TAHUN lewat `start_date`
// (fetchHistoryBookings), jadi DP yang dibayar di tahun N untuk booking
// yang start_date-nya tahun N+1 (kasus UMUM di akhir tahun, bukan langka)
// ikut HILANG. Diperbaiki dengan fetch TERPISAH langsung ke
// `booking_payments`, difilter `business_id` + `paid_at` dalam TAHUN yang
// dipilih sendiri (bukan ikut rentang start_date booking manapun) --
// paginasi `.range()` paralel + `order()` deterministik (aturan CLAUDE.md
// bagian 7: PostgREST max_rows=1000, query tanpa urutan deterministik
// bisa dobel/terlompati antar halaman). Baris refund/koreksi (amount
// negatif) ikut terhitung APA ADANYA tanpa filter status booking apa pun
// -- itu sudah benar secara aritmatika (refund pada booking yang
// dibatalkan menetralkan payment aslinya di bulan yang sama), tidak perlu
// join ke `bookings.status` untuk itu.
// Diekstrak (brief Laporan per hari, 2 Jan 2027) supaya fetchPaymentsInYear
// (tahun) dan fetchPaymentsInMonth (bulan, baru, dipakai Laporan Per Hari)
// berbagi pagination/logika yang SAMA PERSIS -- cuma rentang [fromTs,toTs]
// yang beda, bukan rumus kedua. `method` ditambahkan ke select (sebelumnya
// tidak diambil sama sekali -- tidak dibutuhkan Laporan Bulanan) untuk
// rincian "Uang Diterima per cara bayar" yang HANYA tampil di Per Hari.
async function fetchBookingPaymentsInRange(
  businessId: string,
  fromTs: string,
  toTs: string,
): Promise<{ rows: { amount: number; paid_at: string; method: string | null }[]; error: string | null }> {
  if (!supabase) return { rows: [], error: null };

  const PAGE_SIZE = 1000;

  const { count, error: countError } = await supabase
    .from('booking_payments')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .gte('paid_at', fromTs)
    .lte('paid_at', toTs);
  if (countError) return { rows: [], error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageResults = await Promise.all(
    Array.from({ length: totalPages }, (_, pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      return supabase!
        .from('booking_payments')
        .select('amount, paid_at, method, id')
        .eq('business_id', businessId)
        .gte('paid_at', fromTs)
        .lte('paid_at', toTs)
        .order('paid_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
    }),
  );

  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { rows: [], error: firstError.message };

  const rows = pageResults.flatMap((r) => (r.data ?? []) as { amount: number; paid_at: string; method: string | null }[]);
  return { rows, error: null };
}

export async function fetchPaymentsInYear(
  businessId: string,
  year: number,
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) --
  // batas tahun SEKARANG disertai offset zona RENTAL (mis. "+07:00"),
  // bukan naive timestamp yang dibaca Postgres sebagai UTC. Opsional,
  // default 'Asia/Jakarta' (WIB) -- regresi aman untuk pemanggil lama.
  timezone?: string | null,
): Promise<{ rows: { amount: number; paid_at: string; method: string | null }[]; error: string | null }> {
  const tzOffset = tzOffsetSuffix(timezone);
  const from = `${year}-01-01T00:00:00${tzOffset}`;
  const to = `${year}-12-31T23:59:59.999${tzOffset}`;
  return fetchBookingPaymentsInRange(businessId, from, to);
}

// Laporan Per Hari (brief 2 Jan 2027, keputusan
// research/keputusan/2026-12-20-laporan-per-hari-januari.md, peminta
// Varisha) -- pola PERSIS fetchPaymentsInYear di atas, cuma rentang satu
// BULAN (month 1-12) bukan satu tahun, supaya fetch-nya tidak perlu
// menarik data setahun penuh hanya untuk menampilkan satu bulan.
export async function fetchPaymentsInMonth(
  businessId: string,
  year: number,
  month: number,
  timezone?: string | null,
): Promise<{ rows: { amount: number; paid_at: string; method: string | null }[]; error: string | null }> {
  const tzOffset = tzOffsetSuffix(timezone);
  const monthStr = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const from = `${year}-${monthStr}-01T00:00:00${tzOffset}`;
  const to = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999${tzOffset}`;
  return fetchBookingPaymentsInRange(businessId, from, to);
}

// DP hangus saat batal (Bagian B Gelombang 3, migration 088) -- basis
// cancel_forfeit_at (KAPAN keputusan hangus diambil), BUKAN start_date/
// cancelled_at -- pola persis fetchPaymentsInYear di atas, booking yang
// forfeit-nya diputuskan beda bulan/tahun dari start_date-nya tetap
// terhitung di bulan keputusan.
// Diekstrak (brief Laporan per hari, 2 Jan 2027) -- pola sama
// fetchBookingPaymentsInRange di atas, dipakai fetchCancelForfeitsInYear
// (tahun) dan fetchCancelForfeitsInMonth (bulan, baru).
async function fetchCancelForfeitsInRange(
  businessId: string,
  fromTs: string,
  toTs: string,
): Promise<{ rows: { amount: number; cancel_forfeit_at: string }[]; error: string | null }> {
  if (!supabase) return { rows: [], error: null };

  const PAGE_SIZE = 1000;

  const { count, error: countError } = await supabase
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .gt('cancel_forfeit_amount', 0)
    .gte('cancel_forfeit_at', fromTs)
    .lte('cancel_forfeit_at', toTs);
  if (countError) return { rows: [], error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageResults = await Promise.all(
    Array.from({ length: totalPages }, (_, pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      return supabase!
        .from('bookings')
        .select('id, cancel_forfeit_amount, cancel_forfeit_at')
        .eq('business_id', businessId)
        .gt('cancel_forfeit_amount', 0)
        .gte('cancel_forfeit_at', fromTs)
        .lte('cancel_forfeit_at', toTs)
        .order('cancel_forfeit_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
    }),
  );

  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { rows: [], error: firstError.message };

  const rows = pageResults.flatMap(
    (r) => (r.data ?? []) as { cancel_forfeit_amount: number; cancel_forfeit_at: string }[],
  ).map((row) => ({ amount: row.cancel_forfeit_amount, cancel_forfeit_at: row.cancel_forfeit_at }));
  return { rows, error: null };
}

export async function fetchCancelForfeitsInYear(
  businessId: string,
  year: number,
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) -- lihat
  // catatan fetchPaymentsInYear di atas.
  timezone?: string | null,
): Promise<{ rows: { amount: number; cancel_forfeit_at: string }[]; error: string | null }> {
  const tzOffset = tzOffsetSuffix(timezone);
  const from = `${year}-01-01T00:00:00${tzOffset}`;
  const to = `${year}-12-31T23:59:59.999${tzOffset}`;
  return fetchCancelForfeitsInRange(businessId, from, to);
}

// Laporan Per Hari (brief 2 Jan 2027) -- pola sama fetchPaymentsInMonth.
export async function fetchCancelForfeitsInMonth(
  businessId: string,
  year: number,
  month: number,
  timezone?: string | null,
): Promise<{ rows: { amount: number; cancel_forfeit_at: string }[]; error: string | null }> {
  const tzOffset = tzOffsetSuffix(timezone);
  const monthStr = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const from = `${year}-${monthStr}-01T00:00:00${tzOffset}`;
  const to = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999${tzOffset}`;
  return fetchCancelForfeitsInRange(businessId, from, to);
}

export type HistoryDepositRow = { type: string; amount: number | null; status: string };

// Jaminan uang di Excel Riwayat/kartu Laporan (brief 22 Des 2026, peminta
// Varisha Outdoor) -- `deposits` TIDAK punya kolom business_id sendiri
// (lihat skema-final.sql), jadi tidak bisa difilter business_id langsung
// seperti booking_payments di atas -- satu-satunya filter yang valid
// adalah booking_id IN (...), dan RLS members_select_own_deposits sendiri
// sudah menolak baris milik business lain lewat join ke bookings kalau
// bookingId itu somehow bocor dari luar (defense in depth, bukan satu-
// satunya penjaga). Diambil ON-DEMAND (bukan ikut query paginasi utama
// Riwayat) -- pola persis fetchReceiptExtras() di HistoryScreen.tsx,
// cuma versi banyak-booking-sekaligus untuk tombol Unduh Excel.
//
// Dipecah per CHUNK 200 id (bukan satu .in() raksasa) dan dijalankan
// PARALEL lewat Promise.all (pola fetchAllPages/paginasi di atas) --
// setiap booking di aplikasi ini paling banyak berisi beberapa baris
// deposit (lihat migration 062 "ganti jenis jaminan saat Ambil"), jadi
// 200 id per chunk jauh di bawah batas max_rows=1000 PostgREST tanpa
// perlu .range() tambahan di dalam chunk (CLAUDE.md bagian 7).
export async function fetchDepositsForBookings(
  bookingIds: string[],
): Promise<{ rows: Map<string, HistoryDepositRow[]>; error: string | null }> {
  const result = new Map<string, HistoryDepositRow[]>();
  if (!supabase || bookingIds.length === 0) return { rows: result, error: null };

  const CHUNK_SIZE = 200;
  const chunks: string[][] = [];
  for (let i = 0; i < bookingIds.length; i += CHUNK_SIZE) chunks.push(bookingIds.slice(i, i + CHUNK_SIZE));

  const chunkResults = await Promise.all(
    chunks.map((ids) => supabase!.from('deposits').select('booking_id, type, amount, status').in('booking_id', ids)),
  );

  const firstError = chunkResults.find((r) => r.error)?.error;
  if (firstError) return { rows: result, error: firstError.message };

  for (const r of chunkResults) {
    const rows = (r.data ?? []) as { booking_id: string; type: string; amount: number | null; status: string }[];
    for (const d of rows) {
      const existing = result.get(d.booking_id);
      const entry = { type: d.type, amount: d.amount, status: d.status };
      if (existing) existing.push(entry);
      else result.set(d.booking_id, [entry]);
    }
  }
  return { rows: result, error: null };
}

// Kartu Laporan "Uang jaminan masih ditahan" (brief 22 Des 2026) --
// SENGAJA posisi SAAT INI (snapshot booking aktif/telat SEKARANG), BUKAN
// terikat filter bulan/periode Laporan (uang jaminan bukan pemasukan
// yang "terjadi" di bulan tertentu, nilainya cuma ada/tidak SAAT INI).
// Fetch 2 tahap: (1) id booking berstatus aktif/telat (count+paginasi
// paralel, pola fetchPaymentsInYear di atas -- jumlah booking aktif
// biasanya kecil tapi tetap dijaga batas max_rows=1000), (2) deposit
// milik id-id itu lewat fetchDepositsForBookings() di atas -- rumus
// penjumlahan SAMA PERSIS sumHeldMoneyDeposits()/isMoneyDepositHeld()
// (depositSummary.ts, isHeldPhysically selalu true karena booking sudah
// difilter status aktif/telat di tahap 1).
export async function fetchHeldMoneyDepositsTotal(businessId: string): Promise<{ total: number; error: string | null }> {
  if (!supabase) return { total: 0, error: null };

  const PAGE_SIZE = 1000;
  const { count, error: countError } = await supabase
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .in('status', ['aktif', 'telat']);
  if (countError) return { total: 0, error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageResults = await Promise.all(
    Array.from({ length: totalPages }, (_, pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      return supabase!
        .from('bookings')
        .select('id')
        .eq('business_id', businessId)
        .in('status', ['aktif', 'telat'])
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
    }),
  );
  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { total: 0, error: firstError.message };

  const bookingIds = pageResults.flatMap((r) => (r.data ?? []) as { id: string }[]).map((row) => row.id);
  if (bookingIds.length === 0) return { total: 0, error: null };

  const { rows: depositsByBooking, error: depositsError } = await fetchDepositsForBookings(bookingIds);
  if (depositsError) return { total: 0, error: depositsError };

  let total = 0;
  for (const deposits of depositsByBooking.values()) {
    for (const d of deposits) {
      if (isMoneyDepositHeld(d, true)) total += d.amount ?? 0;
    }
  }
  return { total, error: null };
}

// Jual Cepat (brief 1 Des 2026) -- baris penjualan TANPA sewa alat,
// tabel TERPISAH dari bookings (lihat migration 081). Riwayat
// menampilkannya di filter "Semua"/"Penjualan" di SAMPING booking
// sewa, basis tanggal = sales.created_at (sama seperti Laporan Bagian
// A, brief eksplisit) -- BUKAN start_date (sales tidak punya konsep
// itu).
// Order Jasa (laundry & reparasi, brief Gelombang 3, migration 085) --
// serviceOrder null = penjualan BIASA (regresi, tampilan Riwayat tidak
// berubah). payments dipakai untuk menghitung sisa (total_price minus
// Σamount) -- SATU sumber kebenaran, bukan dibaca dari paid_at tunggal.
export type HistorySaleServiceOrder = {
  id: string;
  work_status: 'dikerjakan' | 'siap_diambil' | 'diambil';
  due_date: string;
  due_time: string | null;
  item_note: string | null;
};
export type HistorySalePayment = { amount: number; kind: string; method: string | null; paid_at: string };

export type HistorySale = {
  id: string;
  sale_number: string;
  customer_name: string | null;
  // Nullable sejak migration 085 (order jasa "Bayar saat ambil").
  payment_method: 'tunai' | 'transfer' | 'qris' | null;
  total_price: number;
  status: 'selesai' | 'dibatalkan';
  cancel_reason: string | null;
  created_at: string;
  // sale_item_id/is_service (join sale_items) ditambah untuk Laporan
  // Bagian B (reportAggregation.ts buildBarangJualReport) -- dikelompokkan
  // SAMA PERSIS dengan barang jual dari transaksi sewa (per sale_item_id),
  // is_service dipakai label "Jasa". sale_item_id null kalau barang
  // sudah dihapus dari katalog (tidak mungkin sebenarnya, soft-delete
  // saja, jaga-jaga join null). line_id dipakai untuk ubah harga jasa
  // per order (update_service_order_line_price).
  lines: { line_id: string; sale_item_id: string | null; name: string; quantity: number; price_at_sale: number; subtotal: number; is_service: boolean }[];
  serviceOrder: HistorySaleServiceOrder | null;
  payments: HistorySalePayment[];
  // Potongan Harga Manual (brief Varisha 2, migration 096) -- HANYA
  // Jual Cepat biasa (serviceOrder null). total_price SUDAH net-potongan.
  manual_discount_amount: number;
  manual_discount_reason: string | null;
  manual_discount_by_name: string | null;
};

type RawSale = {
  id: string;
  sale_number: string;
  customer_name: string | null;
  // customers(name) (review koordinator: create_quick_sale menyimpan
  // customer_name=null kalau customer_id diisi, pola sama bookings.
  // customer_name mentah TIDAK CUKUP untuk tampilan -- harus di-
  // COALESCE dengan nama dari customer TERTAUT, lihat mapSale di bawah.
  customers: { name: string } | { name: string }[] | null;
  payment_method: 'tunai' | 'transfer' | 'qris' | null;
  total_price: number;
  status: 'selesai' | 'dibatalkan';
  cancel_reason: string | null;
  created_at: string;
  sale_lines:
    | { id: string; sale_item_id: string | null; name: string; quantity: number; price_at_sale: number; subtotal: number; sale_items: { is_service: boolean } | null }[]
    | null;
  service_orders: HistorySaleServiceOrder | HistorySaleServiceOrder[] | null;
  sale_payments: HistorySalePayment[] | null;
  manual_discount_amount: number;
  manual_discount_reason: string | null;
  manual_discount_by_name: string | null;
};

const SALES_SELECT_FIELDS =
  'id, sale_number, customer_name, customers(name), payment_method, total_price, status, cancel_reason, created_at, ' +
  'manual_discount_amount, manual_discount_reason, manual_discount_by_name, ' +
  'sale_lines(id, sale_item_id, name, quantity, price_at_sale, subtotal, sale_items(is_service)), ' +
  'service_orders(id, work_status, due_date, due_time, item_note), sale_payments(amount, kind, method, paid_at)';

function mapSale(row: RawSale): HistorySale {
  const linkedCustomer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
  const serviceOrder = Array.isArray(row.service_orders) ? (row.service_orders[0] ?? null) : row.service_orders;
  return {
    id: row.id,
    sale_number: row.sale_number,
    // customer_name mentah diisi HANYA saat pembeli tidak ditautkan ke
    // customer_id ("Pembeli umum" diketik manual) -- kalau ditautkan,
    // RPC menyimpannya null (sengaja, hindari duplikasi nama), jadi
    // nama di sini WAJIB coalesce ke customers.name hasil join.
    customer_name: row.customer_name ?? linkedCustomer?.name ?? null,
    payment_method: row.payment_method,
    total_price: row.total_price,
    status: row.status,
    cancel_reason: row.cancel_reason,
    created_at: row.created_at,
    lines: (row.sale_lines ?? []).map((l) => ({
      line_id: l.id,
      sale_item_id: l.sale_item_id,
      name: l.name,
      quantity: l.quantity,
      price_at_sale: l.price_at_sale,
      subtotal: l.subtotal,
      is_service: l.sale_items?.is_service ?? false,
    })),
    serviceOrder: serviceOrder ?? null,
    payments: row.sale_payments ?? [],
    manual_discount_amount: row.manual_discount_amount ?? 0,
    manual_discount_reason: row.manual_discount_reason,
    manual_discount_by_name: row.manual_discount_by_name,
  };
}

// Sisa tagihan order jasa (migration 085) -- SATU rumus dipakai Riwayat
// & Transaksi Aktif, pola computeRemainingBalance (067) tapi untuk
// sales: total_price - Σsale_payments.amount, TIDAK di-clamp (Lebih
// Bayar tampil terpisah, bukan diam-diam disamakan dengan LUNAS).
export function computeSaleRemainingBalance(sale: HistorySale): number {
  const paid = sale.payments.reduce((sum, p) => sum + p.amount, 0);
  return sale.total_price - paid;
}

// Pola PERSIS fetchHistoryBookings (paginasi paralel, CLAUDE.md bagian
// 7) -- filter `created_at` dalam [from, to] (tanggal, bukan datetime,
// sama format dengan filter Riwayat yang sudah ada).
export async function fetchHistorySales(
  businessId: string,
  from: string,
  to: string,
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) -- `from`/
  // `to` adalah tanggal KALENDER (dipilih staf di filter Riwayat), batas
  // query terhadap created_at (timestamptz) WAJIB disertai offset zona
  // RENTAL supaya "hari ini" di filter benar-benar cocok dengan zona
  // tempat rental beroperasi, bukan UTC.
  timezone?: string | null,
): Promise<{ rows: HistorySale[]; error: string | null }> {
  if (!supabase) return { rows: [], error: null };

  const PAGE_SIZE = 1000;
  const tzOffset = tzOffsetSuffix(timezone);
  const fromTs = `${from}T00:00:00${tzOffset}`;
  const toTs = `${to}T23:59:59.999${tzOffset}`;

  const { count, error: countError } = await supabase
    .from('sales')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .gte('created_at', fromTs)
    .lte('created_at', toTs);
  if (countError) return { rows: [], error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageResults = await Promise.all(
    Array.from({ length: totalPages }, (_, pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      return supabase!
        .from('sales')
        .select(SALES_SELECT_FIELDS)
        .eq('business_id', businessId)
        .gte('created_at', fromTs)
        .lte('created_at', toTs)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);
    }),
  );

  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { rows: [], error: firstError.message };

  const rows = pageResults.flatMap((r) => (r.data ?? []) as unknown as RawSale[]);
  return { rows: rows.map(mapSale), error: null };
}

// Jual Cepat (brief 1 Des 2026) -- "Uang Diterima" per bulan (Laporan
// Bagian A) ikut menjumlah penjualan selesai (langsung lunas sekali,
// tanpa konsep DP/cicilan) -- dipetakan ke bentuk {amount, paid_at}
// yang SAMA dengan fetchPaymentsInYear() supaya bisa di-concat sebelum
// dipanggil ke buildCashReceivedByMonth() TANPA mengubah fungsi itu
// sama sekali. Penjualan dibatalkan TIDAK ikut dihitung.
export async function fetchSalesInYear(
  businessId: string,
  year: number,
  // Perbaikan bug tanggal dari timestamp UTC (brief 18 Des 2026) -- lihat
  // catatan fetchPaymentsInYear di atas.
  timezone?: string | null,
): Promise<{ rows: { amount: number; paid_at: string }[]; error: string | null }> {
  if (!supabase) return { rows: [], error: null };

  const PAGE_SIZE = 1000;
  const tzOffset = tzOffsetSuffix(timezone);
  const from = `${year}-01-01T00:00:00${tzOffset}`;
  const to = `${year}-12-31T23:59:59.999${tzOffset}`;

  const { count, error: countError } = await supabase
    .from('sales')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('status', 'selesai')
    .gte('created_at', from)
    .lte('created_at', to);
  if (countError) return { rows: [], error: countError.message };

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const pageResults = await Promise.all(
    Array.from({ length: totalPages }, (_, pageIndex) => {
      const offset = pageIndex * PAGE_SIZE;
      return supabase!
        .from('sales')
        .select('amount:total_price, paid_at:created_at, id')
        .eq('business_id', businessId)
        .eq('status', 'selesai')
        .gte('created_at', from)
        .lte('created_at', to)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
    }),
  );

  const firstError = pageResults.find((r) => r.error)?.error;
  if (firstError) return { rows: [], error: firstError.message };

  const rows = pageResults.flatMap((r) => (r.data ?? []) as { amount: number; paid_at: string }[]);
  return { rows, error: null };
}

// Cari nomor transaksi di Riwayat tanpa terikat rentang tanggal (brief 2
// Jan 2027, research/keputusan/2026-12-21-riwayat-cari-nomor-tanpa-
// rentang-januari.md) -- query LANGSUNG ke `bookings`/`sales`, HANYA
// difilter `business_id` (RLS masih berlaku di atasnya) -- SENGAJA tidak
// ikut filter rentang tanggal/status/jenis/"Tampilkan dibatalkan" yang
// berlaku di Riwayat, supaya transaksi dibatalkan atau di luar rentang
// (kasus nyata Varisha: SWL-20261220-12 dibatalkan DAN mulai sewa di luar
// rentang bawaan) tetap ketemu. `kind === 'booking'`/`'sale'` (nomor
// lengkap berawalan SWL-/JL-) pakai exact match (`.eq`, presisi penuh);
// `kind === 'ambiguous'` (potongan tanpa awalan, mis. "20261220-12") pakai
// `ilike` "berakhiran dengan ..." di KEDUA tabel sekaligus -- aman dari
// false-positive karena satu-satunya tanda hubung di ekor booking_number/
// sale_number (format PREFIX-8digit-urutan, urutan murni digit tanpa
// tanda hubung) selalu persis di titik yang sama, jadi "berakhiran
// DATE-URUTAN" tidak bisa salah cocok dengan nomor tanggal/urutan lain.
export async function searchTransactionByNumber(
  businessId: string,
  query: TransactionNumberQuery,
): Promise<{ booking: HistoryBooking | null; sale: HistorySale | null; error: string | null }> {
  if (!supabase) return { booking: null, sale: null, error: null };

  const bookingBase = supabase.from('bookings').select(SELECT_FIELDS).eq('business_id', businessId);
  const bookingQuery =
    query.kind === 'sale'
      ? null
      : (query.kind === 'booking' ? bookingBase.eq('booking_number', query.normalized) : bookingBase.ilike('booking_number', `%${query.normalized}`))
          .order('id', { ascending: false })
          .limit(1);

  const saleBase = supabase.from('sales').select(SALES_SELECT_FIELDS).eq('business_id', businessId);
  const saleQuery =
    query.kind === 'booking'
      ? null
      : (query.kind === 'sale' ? saleBase.eq('sale_number', query.normalized) : saleBase.ilike('sale_number', `%${query.normalized}`))
          .order('id', { ascending: false })
          .limit(1);

  const [bookingResult, saleResult] = await Promise.all([
    bookingQuery ?? Promise.resolve({ data: [] as unknown[], error: null }),
    saleQuery ?? Promise.resolve({ data: [] as unknown[], error: null }),
  ]);

  if (bookingResult.error) {
    console.error('searchTransactionByNumber booking', bookingResult.error);
    return { booking: null, sale: null, error: toFriendlyErrorMessage(bookingResult.error, 'load') };
  }
  if (saleResult.error) {
    console.error('searchTransactionByNumber sale', saleResult.error);
    return { booking: null, sale: null, error: toFriendlyErrorMessage(saleResult.error, 'load') };
  }

  const bookingRow = (bookingResult.data as unknown as RawBooking[] | null)?.[0] ?? null;
  const saleRow = (saleResult.data as unknown as RawSale[] | null)?.[0] ?? null;

  return {
    booking: bookingRow ? mapBooking(bookingRow) : null,
    sale: saleRow ? mapSale(saleRow) : null,
    error: null,
  };
}

// Riwayat cuma butuh data tersimpan (transaksi yang range tanggalnya sudah
// lewat/ditutup) — tidak perlu perhitungan live is_overdue/suggested_late_fee
// seperti useTrackings, jadi query langsung ke Supabase (pola sama seperti
// useItems.ts), bukan lewat backend.
export function useHistory(
  businessId: string | undefined,
  from: string,
  to: string,
  timezone?: string | null,
  // Toggle Riwayat "Berdasarkan: Mulai Sewa/Tanggal dicatat" (brief
  // Varisha 2) -- default 'start_date', regresi aman. 'overlap' tidak
  // dipakai di sini (khusus Laporan per Alat).
  dateMode: HistoryDateFilterMode = 'start_date',
) {
  const [bookings, setBookings] = useState<HistoryBooking[]>([]);
  const [sales, setSales] = useState<HistorySale[]>([]);
  const [dueTodayCount, setDueTodayCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase || !businessId) {
      setBookings([]);
      setSales([]);
      setDueTodayCount(0);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    const [{ rows: allRows, error: pageError }, { rows: saleRows, error: saleError }, dueTodayResult] = await Promise.all([
      fetchHistoryBookings(businessId, from, to, dateMode, timezone),
      fetchHistorySales(businessId, from, to, timezone),
      supabase
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('business_id', businessId)
        .eq('status', 'aktif')
        .eq('end_date', todayStr()),
    ]);

    if (pageError || saleError) {
      const message = pageError ?? saleError ?? '';
      console.error('useHistory fetch', message);
      // Pesan browser mentah diganti kalimat Indonesia (brief lanjutan 28
      // Des 2026, diperluas C#24 2 Jan 2027) -- friendlyError.ts sudah
      // mencakup jaringan/timeout (reuse translateApiError) SEKALIGUS
      // kasus lain (izin/RLS, teknis mentah), jadi tidak perlu lagi
      // memanggil translateNetworkError terpisah di sini.
      setError(toFriendlyErrorMessage(message, 'load'));
      setLoading(false);
      return;
    }

    setBookings(allRows);
    setSales(saleRows);
    setDueTodayCount(dueTodayResult.count ?? 0);
    setLoading(false);
  }, [businessId, from, to, timezone, dateMode]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { bookings, sales, dueTodayCount, loading, error, refresh };
}
