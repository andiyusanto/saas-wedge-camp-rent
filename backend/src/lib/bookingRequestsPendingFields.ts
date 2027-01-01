// SELECT_FIELDS untuk GET /api/booking-requests/pending (optimasi log
// tahap 2b, 1 Jan 2027) -- diekstrak ke file tanpa dependency (tidak
// mengimpor supabaseClient.ts/express) supaya test paritas
// (__tests__/bookingRequestsPendingParity.test.ts) bisa mengimpornya
// langsung tanpa memicu efek samping modul Express/Supabase apa pun.
// WAJIB SAMA PERSIS (kolom, nested join, urutan) dengan SELECT_FIELDS di
// frontend/src/hooks/useBookingRequests.ts.
export const SELECT_FIELDS =
  'id, status, customer_name, customer_phone, note, start_date, end_date, estimated_price, expires_at, created_at, confirmation_token, payment_method, booking_request_items(item_id, quantity, items(name, variant, size, color), bundle_id, bundle_instance_id, bundle_name, bundle_quantity), booking_request_sale_items(sale_item_id, name, price, quantity, subtotal)';
