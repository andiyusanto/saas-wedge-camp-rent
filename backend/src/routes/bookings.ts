import { Router } from 'express';
import { createRequestClient } from '../lib/supabaseClient.js';
import { fetchActiveBookingItems, usedUnitsOn, marginDaysFromReadinessHours, checkStockForNewDates } from '../lib/availability.js';
import { addDays, dateRange, todayInTz, rentalDuration } from '../lib/dates.js';
import { logBookingStatus, resolveActorName } from '../lib/audit.js';
import { isBusinessWritable, SUBSCRIPTION_LOCKED_MESSAGE } from '../lib/subscription.js';
import { getCustomerPhotoSignedUrl } from '../lib/r2.js';
import { computeBundleComponentRatesSnapshot } from '../lib/pricing.js';
import { mergeDuplicateSaleItemRequests } from '../lib/saleItems.js';
import { validateDpPaid, validateExtraCharges, validateManualDiscount, normalizeBookingNote } from '../lib/validation.js';
import { sanitizePaymentPlan } from '../lib/paymentPlan.js';
import { findCustomerIdByPhone } from '../lib/customerPhoneMatch.js';
import { sanitizeCustomerPhotoKey, canEditCustomerPhotoForStatus } from '../lib/customerPhoto.js';

const router = Router();

// subtotal (migration 034) dikirim sudah terhitung dari frontend (lewat
// computeItemRentalPrice(), sama pola trust-the-client seperti total_price
// di bawah — backend tidak pernah validasi/hitung ulang harga sendiri)
// dan disimpan apa adanya sebagai snapshot booking_items.subtotal.
//
// day2_rate_at_booking..extra_day_rate_at_booking SEBALIKNYA tidak pernah
// diterima dari klien — selalu diisi di bawah dari itemRow (tabel items
// SAAT INI), pola yang sama seperti price_at_booking. Dipakai nanti oleh
// denda keterlambatan bertingkat (lib/penalty.ts computeTieredLateFee,
// dipanggil dari routes/trackings.ts), yang TIDAK BOLEH baca harga
// katalog yang mungkin sudah vendor edit setelah transaksi ini dibuat.
// Paket Alat Tahap 1 (brief 15 Nov 2026, migration 064) -- 4 field
// penanda OPSIONAL, trust-the-client sama seperti subtotal (grouping
// key tampilan, bukan data sensitif). bundle_id DIVALIDASI di bawah
// harus milik business booking ini -- tolak kalau tidak (keamanan
// wajib dari koordinator 15 Nov 2026).
type BookingItemInput = {
  item_id: string;
  quantity: number;
  subtotal?: number;
  bundle_id?: string | null;
  bundle_instance_id?: string | null;
  bundle_name?: string | null;
  bundle_quantity?: number | null;
};

// Nomor booking (SWL-YYYYMMDD-NN) dibuat DI DALAM create_booking_atomic
// (migration 070, generate_booking_number_sql) sejak Simpan Transaksi
// Atomik Tahap 1 -- Express TIDAK LAGI menghasilkannya sendiri untuk
// jalur Catat Transaksi baru (fungsi generateBookingNumber() lama
// dihapus dari sini).

router.post('/bookings', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const {
    businessId,
    customer,
    customer_id,
    customer_photo_key,
    start_date,
    end_date,
    items,
    sale_items,
    deposit,
    total_price,
    dp_paid,
    dp_method,
    picked_up_now,
    // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- staf bisa melepas
    // diskon pelanggan berlabel untuk transaksi tertentu (checkbox
    // "Terapkan diskon" di NewBookingModal). Default true (diskon
    // otomatis diterapkan kalau pelanggan punya jenis) kalau field ini
    // tidak dikirim sama sekali (klien lama/belum update).
    apply_discount,
    // Rencana bayar (brief rencana-bayar-bebaskan-denda 24 Nov 2026) --
    // snapshot opsional, diisi dari booking_requests.payment_method
    // saat Konfirmasi (prefill), atau manual untuk walk-in.
    payment_plan,
    // Biaya Lain (Bagian A Gelombang 3, migration 087) -- opsional,
    // array {name, amount} bebas (preset "Ongkir antar"/"Ongkir jemput"/
    // "Lainnya" cuma tombol cepat di UI, bukan enum). Masuk ATOMIK lewat
    // create_booking_atomic (bukan panggilan terpisah) -- DP dan
    // kegagalan setengah jalan otomatis konsisten.
    extra_charges,
    // Voucher Pelanggan Setia (brief 3 Des 2026, migration 090) --
    // opsional, id voucher 'tersedia' milik pelanggan ini yang staf
    // pilih diterapkan (checkbox "Voucher tersedia (N), terapkan?" di
    // NewBookingModal, default tercentang, staf boleh melepas). Lock+
    // validasi kepemilikan/status DI DALAM create_booking_atomic --
    // tidak dipercaya dari sini sama sekali.
    voucher_id,
    // Potongan Harga Manual (Rp, brief 7 Des 2026, migration 092) --
    // opsional, nominal bebas + alasan wajib kalau > 0 (pilihan cepat
    // "Langganan"/"Negosiasi"/"Promo" di NewBookingModal cuma mengisi
    // teksnya, tanpa enum tersimpan terpisah). Diklem di dalam
    // create_booking_atomic terhadap sisa bruto setelah diskon member+
    // voucher -- tidak dipercaya mentah dari sini.
    manual_discount_amount,
    manual_discount_reason,
    // Catatan Transaksi (migration 095) -- opsional, teks bebas <=500.
    note,
    // Alamat pelanggan lama diperbarui lewat Catat Transaksi (brief 20 Des
    // 2026, bug alamat hilang) -- HANYA kalau customer_id dikirim (staf
    // sudah memilih pelanggan existing) DAN klien sudah memutuskan nilai
    // ini beda dari yang tersimpan (resolveCustomerAddressUpdate di
    // NewBookingModal.tsx) -- bukan dipakai untuk membuat pelanggan baru,
    // itu tetap lewat `customer.address` di atas.
    customer_address_update,
  } = req.body ?? {};

  const requestedItems = items as BookingItemInput[] | undefined;

  if (
    !businessId ||
    (!customer_id && !customer?.name) ||
    !start_date ||
    !end_date ||
    !Array.isArray(requestedItems) ||
    requestedItems.length === 0
  ) {
    res.status(400).json({ error: 'Data tidak lengkap' });
    return;
  }

  if (end_date < start_date) {
    res.status(400).json({ error: 'Tanggal kembali harus setelah tanggal ambil' });
    return;
  }

  // Celah ditemukan koordinator 17 Nov 2026 (dari investigasi "Lebih Rp"
  // di Riwayat): endpoint ini sebelumnya percaya mentah dp_paid dari
  // client tanpa batas atas sama sekali -- bisa membuat booking BARU
  // langsung "lebih bayar" sejak lahir. total_price sendiri TETAP
  // dipercaya dari client (pola lama, tidak diubah -- harga final tetap
  // di tangan vendor, bisa override manual) -- validateDpPaid() CUMA
  // membandingkan dp_paid terhadap total_price yang SAMA-SAMA dikirim
  // client dalam satu payload ini, bukan menghitung ulang harga apa pun.
  const { error: extraChargesError, charges: extraChargesList } = validateExtraCharges(extra_charges);
  if (extraChargesError) {
    res.status(400).json({ error: extraChargesError });
    return;
  }
  const extraChargesTotal = extraChargesList.reduce((sum, c) => sum + c.amount, 0);

  const dpError = validateDpPaid(dp_paid, total_price, extraChargesTotal);
  if (dpError) {
    res.status(400).json({ error: dpError });
    return;
  }

  const { error: manualDiscountError, amount: manualDiscountAmountNum, reason: manualDiscountReasonStr } = validateManualDiscount(
    manual_discount_amount,
    manual_discount_reason,
  );
  if (manualDiscountError) {
    res.status(400).json({ error: manualDiscountError });
    return;
  }

  // Catatan Transaksi (migration 095) -- divalidasi SEBELUM RPC supaya
  // catatan yang ditolak tidak meninggalkan transaksi tanpa catatan.
  const { error: noteError, note: noteStr } = normalizeBookingNote(note);
  if (noteError) {
    res.status(400).json({ error: noteError });
    return;
  }
  const dpPaidNum = Number(dp_paid) || 0;
  const totalPriceNum = Number(total_price) || 0;

  // Jaminan uang tanpa jumlah bukan jaminan sungguhan — divalidasi di
  // sini (SEBELUM insert bookings/booking_items apa pun, supaya tidak
  // perlu rollback kalau gagal) sebagai penegak SERVER-SIDE, bukan cuma
  // andalan validasi form NewBookingModal.tsx — endpoint ini bisa saja
  // dipanggil langsung (mis. alur konfirmasi Pesanan Online lewat form
  // yang sama, lihat TrackingScreen.tsx, otomatis ikut tercakup karena
  // satu-satunya jalur POST /bookings). Jenis jaminan lain (KTP/SIM/dsb)
  // tidak disentuh — catatan identitas tetap opsional.
  if (deposit?.type === 'uang' && !(Number(deposit.amount) > 0)) {
    res.status(400).json({ error: 'Jumlah Deposit Uang wajib diisi (lebih dari 0) untuk jenis jaminan Uang.' });
    return;
  }

  const supabase = createRequestClient(req);

  // Catat Transaksi baru = "kerja baru" (DIKUNCI, rencana langganan) —
  // RLS (migration 044, business_is_writable di WITH CHECK bookings
  // INSERT) adalah penegak SEBENARNYA; pesan ramah di sini cuma supaya
  // vendor tidak melihat error RLS mentah.
  if (!(await isBusinessWritable(supabase, businessId))) {
    res.status(403).json({ error: SUBSCRIPTION_LOCKED_MESSAGE });
    return;
  }

  // Cara hitung durasi sewa (migration 049) — SELALU dibaca dari
  // businesses SERVER-SIDE (tidak pernah dipercaya dari body request),
  // dipakai dua hal: (1) tolak ambil=kembali hari sama kalau per_malam
  // (sama seperti Bilbo — frontend NewBookingModal juga sudah mencegah
  // ini di date picker, ini jaring pengaman server), (2) disimpan
  // sebagai SNAPSHOT di baris bookings yang dibuat, supaya kalau vendor
  // ganti pengaturan ini belakangan, transaksi yang SUDAH dibuat (nota,
  // struk WA, denda telat bertingkat) tidak pernah ikut berubah.
  const { data: bizRow, error: bizError } = await supabase
    .from('businesses')
    .select(
      'rental_day_mode, timezone, min_rental_days, max_rental_days, return_deadline_time, return_deadline_next_day, late_fee_mode, late_fee_per_hour, late_fee_per_hour_cap_enabled',
    )
    .eq('id', businessId)
    .maybeSingle();

  if (bizError || !bizRow) {
    res.status(400).json({ error: bizError?.message ?? 'Business tidak ditemukan' });
    return;
  }

  if (bizRow.rental_day_mode === 'per_malam' && end_date === start_date) {
    res.status(400).json({ error: 'Tanggal ambil dan kembali tidak boleh di hari yang sama.' });
    return;
  }

  // Paket minimal hari (migration 054) -- batas KERAS, berlaku juga untuk
  // walk-in (Catat Transaksi). Maksimal SENGAJA tidak ditolak di sini --
  // itu cuma batas paket (NewBookingModal.tsx auto-fill + peringatan),
  // walk-in boleh melewatinya (lihat brief Tahap 1).
  if (bizRow.min_rental_days != null) {
    const rentalDays = rentalDuration(start_date, end_date, bizRow.rental_day_mode);
    if (rentalDays < bizRow.min_rental_days) {
      res.status(400).json({ error: `Minimal sewa ${bizRow.min_rental_days} hari.` });
      return;
    }
  }

  const { data: itemRows, error: itemsError } = await supabase
    .from('items')
    .select('id, name, total_units, price_per_day, readiness_hours, day2_rate, day3_rate, day4_rate, day5_rate, extra_day_rate')
    .in('id', requestedItems.map((i) => i.item_id));

  if (itemsError) {
    res.status(400).json({ error: itemsError.message });
    return;
  }

  // Keamanan wajib (koordinator 15 Nov 2026): bundle_id yang dikirim
  // klien harus milik business booking ini -- tolak kalau tidak (jangan
  // andalkan RLS saja, pola sama CLAUDE.md bag 7 untuk query berpotensi
  // lintas-business).
  const requestedBundleIds = [...new Set(requestedItems.map((i) => i.bundle_id).filter((v): v is string => !!v))];
  if (requestedBundleIds.length > 0) {
    const { data: bundleRows, error: bundleError } = await supabase
      .from('bundles')
      .select('id')
      .eq('business_id', businessId)
      .in('id', requestedBundleIds);
    if (bundleError || (bundleRows ?? []).length !== requestedBundleIds.length) {
      res.status(400).json({ error: 'Paket tidak valid atau bukan milik usaha ini.' });
      return;
    }
  }

  // Jalan diambil hari ini -> langsung 'aktif' (alur walk-in biasa).
  // Tanggal ambil di masa depan -> 'dipesan' (reservasi, belum diambil
  // fisik). Dipindah ke SINI (sebelum validasi stok) supaya "Alat diambil
  // sekarang" (picked_up_now, brief 23 Nov 2026) bisa ikut memperluas
  // jendela tanggal yang dicek di bawah.
  const todayStr = todayInTz(bizRow.timezone);
  let status = start_date <= todayStr ? 'aktif' : 'dipesan';

  // C. Walk-in "Alat diambil sekarang" (brief 23 Nov 2026) -- client HANYA
  // bisa MENAIKKAN status ke 'aktif' kalau Mulai Sewa (start_date) di masa
  // depan, TIDAK PERNAH menurunkannya (kalau status sudah 'aktif' lewat
  // jalur biasa di atas, picked_up_now tidak berpengaruh apa pun). Dibatasi
  // start_date maksimal hari ini+2 (keputusan koordinator 23 Nov 2026) --
  // mencegah salah pilih tanggal jauh ke depan yang mengunci stok
  // berhari-hari untuk transaksi yang sebenarnya baru mau diambil sekarang.
  if (picked_up_now === true && status === 'dipesan') {
    const maxEarlyPickupStart = addDays(todayStr, 2);
    if (start_date > maxEarlyPickupStart) {
      res.status(422).json({
        error: 'Mulai Sewa terlalu jauh untuk "Alat diambil sekarang" (maksimal 2 hari ke depan). Catat sebagai pesanan biasa, lalu Tandai Barang Diambil nanti.',
      });
      return;
    }
    status = 'aktif';
  }

  // Jendela stok yang dicek: kalau diambil lebih awal (status 'aktif'
  // tapi start_date masih di masa depan), stok hari ini s/d start_date-1
  // WAJIB ikut diperiksa (brief bagian B & C) -- bukan cuma start_date..
  // end_date seperti sebelumnya, supaya malam pengambilan awal itu sendiri
  // tidak bisa double-booking.
  const earliestBlockedDate = status === 'aktif' && start_date > todayStr ? todayStr : start_date;
  const days = dateRange(earliestBlockedDate, end_date);
  // N hari yang sama dipakai frontend saat menghitung subtotal paket
  // (computeItemRentalPrice dengan rentalDuration -- ikut mode per_malam
  // / per_hari_kalender), bukan jumlah hari kalender dari dateRange().
  const rentDuration = rentalDuration(start_date, end_date, bizRow.rental_day_mode);

  let existingBookingItems;
  try {
    existingBookingItems = await fetchActiveBookingItems(supabase, businessId, {
      windowStart: earliestBlockedDate,
      windowEnd: end_date,
      marginDays: marginDaysFromReadinessHours((itemRows ?? []).map((i) => i.readiness_hours)),
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  // Paket Alat (migration 064) membuat item_id yang sama bisa muncul di
  // lebih dari satu baris requestedItems dalam SATU request (mis. alat
  // dipilih manual DAN ikut dalam resep paket lain) -- jumlahkan dulu
  // per item_id sebelum validasi stok, supaya tidak under-count
  // permintaan gabungannya (tiap baris dicek sendiri-sendiri terhadap
  // "used" yang sama akan lolos walau totalnya sebenarnya melebihi stok).
  const requestedQuantityByItemId = new Map<string, number>();
  for (const requested of requestedItems) {
    requestedQuantityByItemId.set(requested.item_id, (requestedQuantityByItemId.get(requested.item_id) ?? 0) + requested.quantity);
  }

  for (const [itemId, totalQuantity] of requestedQuantityByItemId) {
    const itemRow = itemRows?.find((i) => i.id === itemId);
    if (!itemRow) {
      res.status(400).json({ error: 'Alat tidak ditemukan' });
      return;
    }

    for (const day of days) {
      const used = usedUnitsOn(existingBookingItems, itemId, day, itemRow.readiness_hours, bizRow.timezone);
      if (used + totalQuantity > itemRow.total_units) {
        res.status(409).json({
          error: `Alat "${itemRow.name}" tidak cukup pada ${day} (sisa ${itemRow.total_units - used}, diminta ${totalQuantity})`,
        });
        return;
      }
    }
  }

  // picked_up_at-nya sendiri dihitung DI DALAM create_booking_atomic()
  // (migration 070/072, revisi koordinator 17 Nov 2026) -- jam dicatat
  // persis saat RPC itu COMMIT, bukan saat Express menyusun payload
  // (beberapa ratus ms sebelumnya), dan tidak bisa dimanipulasi lewat
  // pemanggilan RPC langsung. Untuk pickup lebih awal (status 'aktif'
  // tapi start_date masih di masa depan, lihat earliestBlockedDate di
  // atas), RPC menjangkarkan batas bawah blokir ke least(start_date,
  // tanggal picked_up_at) -- sama dengan usedUnitsOn()/used_units_on_sql().

  // Audit privasi 2 Nov 2026 — validasi pola key SEBELUM dikirim ke RPC,
  // jangan cuma percaya migration 050's check constraint sebagai
  // satu-satunya penjaga. Key yang tidak cocok pola diam-diam dibuang
  // jadi null, bukan membuat seluruh transaksi gagal — foto penyewa
  // cuma opsional.
  const safeCustomerPhotoKey = sanitizeCustomerPhotoKey(businessId, customer_photo_key);

  // Simpan Transaksi Atomik Tahap 1 (brief 17 Nov 2026, migration 070) --
  // SELURUH penulisan (customer/booking/booking_items/deposit/barang
  // jual/riwayat status) SEKARANG satu panggilan RPC SECURITY DEFINER
  // yang mengunci business (pg_advisory_xact_lock), mengecek ULANG stok
  // DI DALAM kunci itu (sumber kebenaran -- pre-check Express di atas
  // cuma fast-path pesan ramah lebih awal, bisa saja sudah basi kalau
  // ada request lain menyelip di antaranya), lalu insert semuanya dalam
  // SATU transaksi -- TIDAK ADA LAGI compensating delete manual di sini
  // sama sekali (4 blok lama dihapus): kalau RPC gagal di langkah mana
  // pun, Postgres sendiri yang rollback seluruh transaksi, termasuk
  // trigger log_initial_dp_payment() (067) yang sebelumnya bisa
  // meninggalkan baris booking_payments yatim kalau unwind manual gagal.
  //
  // Harga/tarif bertingkat/alokasi paket TETAP dihitung di sini
  // (TypeScript, lib/pricing.ts) -- RPC cuma menerima p_items yang SUDAH
  // berisi price_at_booking/subtotal/dst siap pakai, TIDAK menghitung
  // ulang apa pun (jangan duplikasi rumus harga ke SQL, brief eksplisit).
  const bookingItemsPayload = requestedItems.map((i) => {
    const itemRow = itemRows!.find((r) => r.id === i.item_id)!;
    const catalogRates = {
      price_per_day: itemRow.price_per_day,
      day2_rate: itemRow.day2_rate,
      day3_rate: itemRow.day3_rate,
      day4_rate: itemRow.day4_rate,
      day5_rate: itemRow.day5_rate,
      extra_day_rate: itemRow.extra_day_rate,
    };
    const subtotal = typeof i.subtotal === 'number' ? i.subtotal : null;
    // Baris berpenanda paket (migration 064, keputusan koordinator 15
    // Nov 2026): *_at_booking BUKAN tarif katalog asli, melainkan tarif
    // katalog × rasio alokasi (lihat computeBundleComponentRatesSnapshot)
    // -- supaya denda telat, Perpanjang, dan Ubah Jadwal mengikuti
    // "harga paket", bukan melompat ke harga katalog alat satuan saat
    // dihitung ulang untuk hari tambahan.
    const rates =
      i.bundle_id && subtotal != null
        ? computeBundleComponentRatesSnapshot(catalogRates, i.quantity, rentDuration, subtotal)
        : catalogRates;
    return {
      item_id: i.item_id,
      quantity: i.quantity,
      price_at_booking: rates.price_per_day,
      subtotal,
      // Snapshot tarif bertingkat (migration 034) — SERVER-SIDE dari
      // tabel items saat ini (atau rasio alokasi paket di atas), BUKAN
      // dari input klien, supaya denda telat (lib/penalty.ts) tidak
      // pernah membaca harga yang bisa dimanipulasi klien.
      day2_rate_at_booking: rates.day2_rate,
      day3_rate_at_booking: rates.day3_rate,
      day4_rate_at_booking: rates.day4_rate,
      day5_rate_at_booking: rates.day5_rate,
      extra_day_rate_at_booking: rates.extra_day_rate,
      bundle_id: i.bundle_id ?? null,
      bundle_instance_id: i.bundle_instance_id ?? null,
      bundle_name: i.bundle_id ? (i.bundle_name ?? null) : null,
      bundle_quantity: i.bundle_id ? (i.bundle_quantity ?? null) : null,
    };
  });

  const requestedSaleItems = sale_items as { sale_item_id: string; quantity: number }[] | undefined;
  const mergedSaleItems =
    Array.isArray(requestedSaleItems) && requestedSaleItems.length > 0
      ? mergeDuplicateSaleItemRequests(requestedSaleItems)
      : null;

  const { data: actorData } = await supabase.auth.getUser();
  const actorName = actorData.user
    ? await resolveActorName(supabase, businessId, actorData.user.id, actorData.user.email ?? actorData.user.id)
    : 'tidak diketahui';

  // Cocokkan pelanggan existing via nomor WA (brief 23 Nov 2026) --
  // HANYA kalau klien tidak sudah memilih customer_id sendiri (staf
  // memilih dari daftar saran di NewBookingModal.tsx, jalur paling
  // umum) DAN nomor WA diisi. Nama di transaksi baru TIDAK menimpa nama
  // lama yang sudah tersimpan -- p_customer_name/phone/address di bawah
  // tetap null kalau resolvedCustomerId ketemu, sama seperti customer_id
  // yang dikirim eksplisit dari klien.
  let resolvedCustomerId: string | null = customer_id ?? null;
  if (!resolvedCustomerId && customer?.phone) {
    resolvedCustomerId = await findCustomerIdByPhone(supabase, businessId, customer.phone);
  }

  // Revisi koordinator (ronde 2): p_actor_user_id DIHAPUS -- RPC pakai
  // auth.uid() sendiri untuk booking_status_history.changed_by (member
  // bisa memalsukan id lewat payload kalau dipercaya dari sini).
  // rental_day_mode/min-max_rental_days/return_deadline_*/late_fee_*
  // JUGA DIHAPUS dari payload -- RPC membaca businesses LANGSUNG di
  // dalam kunci yang sama (bizRow di atas tetap dipakai Express buat
  // validasi awal per_malam/min hari, bukan buat payload RPC lagi).
  const { data: rpcRows, error: rpcError } = await supabase.rpc('create_booking_atomic', {
    p_business_id: businessId,
    p_customer_id: resolvedCustomerId,
    p_customer_name: resolvedCustomerId ? null : customer.name,
    p_customer_phone: resolvedCustomerId ? null : (customer.phone ?? null),
    p_customer_address: resolvedCustomerId ? null : (customer.address ?? null),
    p_customer_photo_key: safeCustomerPhotoKey,
    p_start_date: start_date,
    p_end_date: end_date,
    p_status: status,
    p_total_price: totalPriceNum,
    p_dp_paid: dpPaidNum,
    p_dp_method: ['tunai', 'transfer', 'qris'].includes(dp_method) ? dp_method : null,
    p_items: bookingItemsPayload,
    p_deposit: deposit?.type
      ? { type: deposit.type, amount: deposit.type === 'uang' ? Number(deposit.amount) || 0 : null, note: deposit.note ?? null }
      : null,
    p_sale_items: mergedSaleItems,
    p_actor_name: actorName,
    p_apply_customer_discount: apply_discount !== false,
    p_payment_plan: sanitizePaymentPlan(payment_plan),
    p_extra_charges: extraChargesList.length > 0 ? extraChargesList : null,
    p_voucher_id: typeof voucher_id === 'string' && voucher_id ? voucher_id : null,
    p_manual_discount_amount: manualDiscountAmountNum,
    p_manual_discount_reason: manualDiscountReasonStr,
  });

  if (rpcError) {
    // Error stok (SQLSTATE custom 'P0409', lihat migration 070) -> 409,
    // pesan sudah ramah (nama alat + tanggal + sisa/diminta) apa adanya
    // dari RPC. Selain itu -> 400 (validasi/kepemilikan/dsb).
    res.status(rpcError.code === 'P0409' ? 409 : 400).json({ error: rpcError.message });
    return;
  }

  const bookingRow = rpcRows?.[0];
  if (!bookingRow) {
    res.status(400).json({ error: 'Gagal menyimpan transaksi' });
    return;
  }

  // Catatan Transaksi (migration 095) -- SENGAJA ditulis TERPISAH setelah
  // create_booking_atomic sukses (fungsi inti tidak diubah di masa
  // feature freeze). Transaksi sudah tersimpan di titik ini -- kalau
  // update catatan gagal, JANGAN gagalkan respons, cukup noteWarning
  // (pola paymentWarning migration 067), staf bisa mengisinya lagi lewat
  // "Ubah Catatan" di Transaksi Aktif/Riwayat.
  let noteWarning: string | null = null;
  if (noteStr) {
    const { data: noteRows, error: noteUpdateError } = await supabase
      .from('bookings')
      .update({ note: noteStr })
      .eq('id', bookingRow.booking_id)
      .eq('business_id', businessId)
      .select('id');
    if (noteUpdateError || !noteRows || noteRows.length !== 1) {
      console.error('[bookings] gagal menyimpan catatan transaksi', bookingRow.booking_id, noteUpdateError?.message);
      noteWarning = 'Transaksi tersimpan, tapi catatannya gagal disimpan. Tambahkan lagi lewat Ubah Catatan.';
    }
  }

  // Alamat pelanggan lama diperbarui (brief 20 Des 2026, bug alamat
  // hilang) -- pola SAMA PERSIS catatan transaksi di atas: ditulis
  // TERPISAH setelah create_booking_atomic sukses (RPC inti tidak
  // diubah di masa freeze), non-blocking kalau gagal. customer_id wajib
  // ada (pelanggan existing, bukan yang baru dibuat RPC di atas) --
  // customer_address_update sendiri sudah dipastikan NewBookingModal.tsx
  // tidak pernah string kosong (resolveCustomerAddressUpdate), tapi
  // dicek ulang di sini juga (defense in depth, konsisten pola endpoint
  // lain yang tidak mempercayai payload client mentah-mentah untuk
  // keputusan "tulis atau tidak").
  let addressUpdateWarning: string | null = null;
  if (customer_id && typeof customer_address_update === 'string' && customer_address_update.trim() !== '') {
    const { data: addrRows, error: addrUpdateError } = await supabase
      .from('customers')
      .update({ address: customer_address_update.trim() })
      .eq('id', customer_id)
      .eq('business_id', businessId)
      .select('id');
    if (addrUpdateError || !addrRows || addrRows.length !== 1) {
      console.error('[bookings] gagal memperbarui alamat pelanggan', customer_id, addrUpdateError?.message);
      addressUpdateWarning = 'Transaksi tersimpan, tapi alamat pelanggan gagal diperbarui.';
    }
  }

  res.status(201).json({
    id: bookingRow.booking_id,
    booking_number: bookingRow.booking_number,
    status: bookingRow.status,
    // Pelanggan + Member/Diskon (brief 23 Nov 2026) -- dikirim balik
    // supaya NewBookingModal.tsx bisa langsung menampilkan baris Diskon
    // di struk WA tanpa round-trip tambahan.
    discount_type_name: bookingRow.discount_type_name ?? null,
    discount_percent: bookingRow.discount_percent ?? null,
    discount_amount: bookingRow.discount_amount ?? 0,
    // Voucher Pelanggan Setia (migration 090) -- voucher_issued_milestone
    // dikirim balik supaya frontend bisa menawarkan tombol WA "Selamat
    // dapat voucher" (pre-filled, Sewalog tidak mengirim WA sendiri)
    // tepat setelah Simpan, tanpa round-trip tambahan.
    voucher_id: bookingRow.voucher_id ?? null,
    voucher_discount_amount: bookingRow.voucher_discount_amount ?? 0,
    voucher_issued_milestone: bookingRow.voucher_issued_milestone ?? null,
    // Potongan Harga Manual (migration 092) -- nominal AKTUAL yang
    // tersimpan (bisa lebih kecil dari manual_discount_amount yang
    // dikirim kalau diklem terhadap sisa bruto di dalam RPC), supaya
    // NewBookingModal.tsx bisa langsung menampilkan baris struk yang
    // benar tanpa round-trip tambahan.
    manual_discount_amount: bookingRow.manual_discount_amount ?? 0,
    note: noteWarning ? null : noteStr,
    noteWarning,
    addressUpdateWarning,
  });
});

// Catatan Transaksi (migration 095) -- ubah/hapus catatan belakangan
// (mis. pelanggan ganti warna saat ambil). Anggota business mana pun
// (owner/karyawan), status APA PUN termasuk selesai/dibatalkan -- catatan
// cuma informasi, tidak memengaruhi stok/harga/denda. SENGAJA tidak dicek
// business_is_writable (pola migration 044: melengkapi transaksi yang
// sudah ada, bukan kerja baru; RLS update bookings juga tidak digerbang).
// RLS members_update_own_bookings membatasi ke booking milik business
// pemanggil -- booking business lain menghasilkan 0 baris -> 404.
router.patch('/bookings/:id/note', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }
  const { error: noteError, note: noteStr } = normalizeBookingNote(req.body?.note);
  if (noteError) {
    res.status(400).json({ error: noteError });
    return;
  }
  const supabase = createRequestClient(req);
  const { data, error } = await supabase
    .from('bookings')
    .update({ note: noteStr })
    .eq('id', req.params.id)
    .select('id, note');
  if (error) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (!data || data.length !== 1) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan' });
    return;
  }
  res.json({ id: data[0].id, note: data[0].note });
});

// Audit privasi 2 Nov 2026 — satu-satunya jalur baca foto penyewa.
// bookings.customer_photo_key (migration 050) BUKAN url yang bisa
// langsung dipakai — klien SELALU minta link baru lewat endpoint ini
// tiap kali mau menampilkan foto (TrackingScreen.tsx), tidak pernah
// menyimpan/memakai ulang link lama. RLS (createRequestClient, scoped
// ke JWT pemanggil) sudah otomatis membatasi .select() di bawah ke
// booking milik business caller sendiri — booking milik business lain
// tidak akan pernah kelihatan sama sekali (bukan "ditolak", tapi
// "tidak ada" dari sudut pandang caller), pola yang sama seperti
// endpoint pickup di atas. Validasi pola key diulang eksplisit di sini
// (bukan cuma percaya check constraint migration 050) sebelum
// menandatangani — review -c1: defense in depth, jangan andalkan satu
// lapis saja.
router.get('/bookings/:id/customer-photo', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const { id } = req.params;
  const supabase = createRequestClient(req);

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, business_id, customer_photo_key')
    .eq('id', id)
    .maybeSingle();

  if (bookingError || !booking) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan' });
    return;
  }

  if (!booking.customer_photo_key) {
    res.status(404).json({ error: 'Transaksi ini tidak punya foto penyewa' });
    return;
  }

  if (sanitizeCustomerPhotoKey(booking.business_id, booking.customer_photo_key) === null) {
    // Seharusnya tidak pernah terjadi (migration 050's check constraint
    // + validasi saat insert di POST /bookings di atas) — kalau sampai
    // terjadi, JANGAN tandatangani, lebih baik gagal daripada menyajikan
    // foto yang mungkin bukan milik business ini.
    res.status(500).json({ error: 'Data foto tidak valid, hubungi dukungan Sewalog.' });
    return;
  }

  try {
    const url = await getCustomerPhotoSignedUrl(booking.customer_photo_key);
    res.json({ url });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Foto menyusul (brief E#30, 2 Jan 2027, keputusan
// research/keputusan/2026-12-21-foto-penyewa-menyusul-januari.md) --
// Varisha: foto sebelumnya cuma bisa diambil di Catat Transaksi/Tandai
// Barang Diambil, lupa sekali berarti transaksi itu TIDAK PERNAH dapat
// foto lagi. Tombol "Tambah foto"/"Ganti foto" di kartu Transaksi Aktif
// (owner MAUPUN karyawan) memanggil endpoint kecil ini, TERPISAH dari
// /pickup -- TIDAK menyentuh status/picked_up_at/jaminan/pembayaran sama
// sekali, murni satu kolom.
//
// is_member_of ditegakkan lewat RLS (createRequestClient, scoped ke JWT
// pemanggil) -- sama pola PATCH /bookings/:id/note & GET
// /customer-photo di atas: booking milik business lain TIDAK AKAN
// PERNAH kelihatan dari .maybeSingle() di bawah (404, bukan "ditolak"
// secara eksplisit), jadi non-member tidak bisa membaca ATAU menulis
// booking yang bukan miliknya.
//
// business_id DIULANG di filter UPDATE (sesuai brief poin 3) sebagai
// defense-in-depth -- berlebihan di atas RLS yang sudah membatasi
// booking.business_id ke business caller sendiri, tapi murah dan
// konsisten dengan pola "jangan andalkan satu lapis saja" di komentar
// GET /customer-photo. Status ('dipesan'/'aktif') DIULANG juga di
// filter UPDATE yang sama (bukan cuma dicek di atas via
// canEditCustomerPhotoForStatus()) -- cek-lalu-tulis dua langkah punya
// celah race kecil (status berubah di antara SELECT dan UPDATE, mis.
// Proses Pengembalian berjalan bersamaan); dengan filter ini, baris
// yang statusnya sudah berubah tidak ikut ter-update (updated.length
// jadi 0, ditangani di bawah sebagai 404), bukan diam-diam menulis ke
// transaksi yang barusan ditutup.
//
// TIDAK ada cek business_is_writable (pola migration 044, sama seperti
// /pickup di atas: melengkapi transaksi berjalan, bukan "kerja baru").
// TANPA migration -- kolom customer_photo_key sudah ada sejak migration
// 050, endpoint ini cuma jalur tulis baru untuknya.
//
// Foto lama yang diganti TIDAK dihapus dari R2 (sesi ini tidak boleh
// menghapus data R2) -- file lama tertinggal di bucket, tidak lagi
// direferensikan oleh booking mana pun setelah kolomnya ditimpa.
router.post('/bookings/:id/customer-photo', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const { id } = req.params;
  const { customer_photo_key } = (req.body ?? {}) as { customer_photo_key?: unknown };
  const supabase = createRequestClient(req);

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, business_id, status')
    .eq('id', id)
    .maybeSingle();

  if (bookingError || !booking) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan' });
    return;
  }

  if (!canEditCustomerPhotoForStatus(booking.status)) {
    res.status(400).json({ error: 'Transaksi ini sudah selesai atau dibatalkan, jadi foto penyewa tidak bisa diubah lagi.' });
    return;
  }

  const safeKey = sanitizeCustomerPhotoKey(booking.business_id, customer_photo_key);
  if (safeKey === null) {
    res.status(400).json({ error: 'Foto tidak valid, coba unggah ulang.' });
    return;
  }

  const { data: updated, error: updateError } = await supabase
    .from('bookings')
    .update({ customer_photo_key: safeKey })
    .eq('id', id)
    .eq('business_id', booking.business_id)
    .in('status', ['dipesan', 'aktif'])
    .select('id');

  if (updateError) {
    res.status(400).json({ error: updateError.message });
    return;
  }
  if (!updated || updated.length !== 1) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan' });
    return;
  }

  res.json({ id, has_customer_photo: true });
});

router.post('/bookings/:id/pickup', async (req, res) => {
  if (!req.headers.authorization) {
    res.status(401).json({ error: 'Belum login' });
    return;
  }

  const { id } = req.params;
  const { deposit, payment, customer_photo_key } = (req.body ?? {}) as {
    deposit?: { type: string; amount?: number; note?: string | null } | null;
    payment?: { amount: number; method?: string | null; note?: string | null } | null;
    customer_photo_key?: string | null;
  };
  const supabase = createRequestClient(req);

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status, business_id, start_date')
    .eq('id', id)
    .maybeSingle();

  if (bookingError || !booking) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan' });
    return;
  }

  if (booking.status !== 'dipesan') {
    res.status(400).json({ error: 'Transaksi ini bukan status "dipesan"' });
    return;
  }

  // Pickup lebih awal (brief 23 Nov 2026, bagian B) -- kalau ditekan
  // SEBELUM start_date, malam-malam tambahan (hari ini s/d start_date-1)
  // belum pernah dicek stoknya sama sekali sebelumnya (endpoint ini TIDAK
  // mengecek stok apa pun, cuma pindah status). Dicek biasa TANPA advisory
  // lock (disetujui koordinator -- risiko setara Ubah Jadwal/Perpanjang
  // yang juga tidak dikunci, ditunda ke "Tahap 2 atomik"). start_date
  // sendiri TIDAK berubah di sini -- cuma malam sebelum start_date yang
  // ditambahkan ke jendela yang diperiksa.
  const { data: pickupBizRow } = await supabase.from('businesses').select('timezone').eq('id', booking.business_id).maybeSingle();
  const todayForPickup = todayInTz(pickupBizRow?.timezone ?? null);
  if (todayForPickup < booking.start_date) {
    const { data: pickupItems } = await supabase.from('booking_items').select('item_id, quantity').eq('booking_id', id);
    const stockError = await checkStockForNewDates(
      supabase,
      booking.business_id,
      id,
      todayForPickup,
      addDays(booking.start_date, -1),
      pickupItems ?? [],
    );
    if (stockError) {
      res.status(409).json({ error: stockError });
      return;
    }
  }

  // Dialog konfirmasi jaminan saat Ambil (brief 15 Nov 2026, Bagian B) —
  // validasi payload SEBELUM menulis apa pun, pola sama POST /bookings.
  if (deposit?.type === 'uang' && !(Number(deposit.amount) > 0)) {
    res.status(400).json({ error: 'Jumlah Deposit Uang wajib diisi (lebih dari 0) untuk jenis jaminan Uang.' });
    return;
  }

  // Review -c1 poin 1: tulis/ubah jaminan DULU, baru ubah status ke
  // 'aktif' — kalau update status di bawah gagal, transaksi tetap
  // 'dipesan' dengan jaminan yang sudah benar tersimpan (aman diulang,
  // staf cukup tekan Ambil lagi). Urutan terbalik (status dulu) bisa
  // meninggalkan transaksi 'aktif' tanpa jaminan tercatat kalau tulis
  // jaminan gagal belakangan — lebih berisiko daripada sebaliknya.
  //
  // Baris deposits existing (dari Catat Transaksi, "rencana" jaminan)
  // DI-UPDATE kalau vendor ganti jenisnya di dialog — bukan insert baris
  // baru. Booking yang belum punya jaminan sama sekali (mis. dari
  // Pesanan Online tanpa jaminan) dapat baris baru. "Tanpa jaminan"
  // (deposit null/tidak dikirim) kalau SUDAH ada baris existing TIDAK
  // menghapusnya — tidak ada jalur hapus deposit di aplikasi ini sama
  // sekali, di luar cakupan brief ini (keputusan Andi 15 Nov 2026).
  if (deposit?.type) {
    const { data: existingDeposit } = await supabase
      .from('deposits')
      .select('id')
      .eq('booking_id', id)
      .eq('status', 'ditahan')
      .maybeSingle();

    const depositPayload = {
      type: deposit.type,
      amount: deposit.type === 'uang' ? Number(deposit.amount) || 0 : null,
      note: deposit.note ?? null,
    };

    const { error: depositError } = existingDeposit
      ? await supabase.from('deposits').update(depositPayload).eq('id', existingDeposit.id)
      : await supabase.from('deposits').insert({ booking_id: id, status: 'ditahan', ...depositPayload });

    if (depositError) {
      res.status(400).json({ error: depositError.message });
      return;
    }
  }

  // Jam pengambilan sungguhan (migration 027) — sebelumnya endpoint ini
  // cuma pindah status, tidak pernah menyimpan momen ambil fisik yang
  // nyata, jadi computeDueAt() (lib/penalty.ts) terpaksa jatuh balik ke
  // created_at (jam booking DICATAT, bisa berhari-hari sebelum pengambilan
  // sungguhan untuk booking yang dipesan duluan) — celah yang ditutup di sini.
  //
  // TIDAK ada cek business_is_writable di sini (keputusan Andi, migration
  // 044: pickup/return/cancel + SEMUA operasi deposits termasuk
  // "selesaikan transaksi berjalan" yang TETAP terbuka walau akun
  // hanya-baca) — jangan tambahkan cek writable baru di jalur ini.
  //
  // Foto penyewa (brief Wasup 1 Des 2026, Bagian 3) — business diambil
  // dari BOOKING yang sudah di-fetch (bukan payload), pola sama POST
  // /bookings. Key hilang/undefined (tidak dikirim sama sekali) = foto
  // lama TIDAK disentuh (field itu dihilangkan dari payload update,
  // bukan di-set null) — mengganti HANYA lewat tindakan eksplisit di
  // UI (pilih foto baru). Key dikirim tapi tidak valid TIDAK
  // menggagalkan Ambil (foto opsional) TAPI tidak diam-diam dibuang
  // seperti di POST /bookings — photoWarning dikembalikan supaya UI
  // bisa memberi tahu staf, bukan mengklaim tersimpan padahal tidak.
  let photoWarning: string | null = null;
  const bookingUpdate: { status: 'aktif'; picked_up_at: string; customer_photo_key?: string } = {
    status: 'aktif',
    picked_up_at: new Date().toISOString(),
  };
  if (customer_photo_key !== undefined && customer_photo_key !== null) {
    const safeCustomerPhotoKey = sanitizeCustomerPhotoKey(booking.business_id, customer_photo_key);
    if (safeCustomerPhotoKey !== null) {
      bookingUpdate.customer_photo_key = safeCustomerPhotoKey;
    } else {
      photoWarning = 'Foto penyewa tidak tersimpan (data tidak valid) — foto lama (kalau ada) tidak berubah.';
    }
  }

  const { error: updateError } = await supabase.from('bookings').update(bookingUpdate).eq('id', id);

  if (updateError) {
    res.status(400).json({ error: updateError.message });
    return;
  }

  const { data: actorData } = await supabase.auth.getUser();
  if (actorData.user) {
    await logBookingStatus(supabase, id, 'aktif', actorData.user.id, actorData.user.email ?? actorData.user.id);
  }

  // "Lunasi sekarang" di PickupConfirmModal (brief 17 Nov 2026) — LANGKAH
  // TERAKHIR, non-blocking: status+jaminan di atas SUDAH tersimpan duluan
  // (pola yang sama seperti restore_sale_item_stock_for_booking saat
  // Batalkan) — kalau pelunasan gagal (mis. race sisa tagihan berubah),
  // pickup TETAP sukses, staf cukup pakai "Catat Pembayaran" manual
  // belakangan. Dicatat kind='pelunasan' (bukan 'dp' — itu cuma untuk
  // trigger DP awal saat booking dibuat).
  let paymentWarning: string | null = null;
  if (payment && Number(payment.amount) > 0) {
    const actorName = actorData.user
      ? await resolveActorName(supabase, booking.business_id, actorData.user.id, actorData.user.email ?? actorData.user.id)
      : 'Konfirmasi Ambil';
    const { error: paymentError } = await supabase.rpc('add_booking_payment', {
      p_booking_id: id,
      p_amount: Number(payment.amount),
      p_method: payment.method ?? null,
      p_note: payment.note ?? null,
      p_kind: 'pelunasan',
      p_created_by_name: actorName,
    });
    if (paymentError) {
      console.error(`add_booking_payment gagal saat pickup booking ${id}:`, paymentError.message);
      paymentWarning = 'Barang sudah ditandai diambil, tapi pelunasan gagal dicatat — coba lagi lewat Catat Pembayaran.';
    }
  }

  res.json({ ok: true, paymentWarning, photoWarning });
});

export default router;
