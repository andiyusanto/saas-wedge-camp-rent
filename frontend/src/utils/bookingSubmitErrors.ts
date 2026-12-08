// Pesan error mentah dari create_booking_atomic (RAISE EXCEPTION plpgsql,
// diteruskan apa adanya lewat body.error di backend/src/routes/bookings.ts)
// diterjemahkan jadi kalimat yang masuk akal untuk staf -- pola sama
// mapPublicPageCheckViolation/mapBusinessCheckViolation. Beda dari dua
// fungsi itu: SEBAGIAN BESAR body.error di jalur Catat Transaksi sudah
// kalimat Indonesia yang jelas (ditulis manual di Express, bukan dari
// Postgres), jadi di sini TIDAK ADA fallback generik -- pesan yang tidak
// dikenali diteruskan apa adanya, cuma pola yang sungguh mentah/teknis
// yang diterjemahkan.
//
// Ditambahkan 8 Des 2026 setelah ditemukan lewat E2E: diskon member +
// voucher yang sama-sama diminta pada rental yang tidak menggabungkan
// menghasilkan pesan "create_booking_atomic: rental ini tidak
// menggabungkan diskon member dengan voucher -- pilih salah satu" --
// perbaikan utamanya di NewBookingModal.tsx (kirim cuma satu sisi), ini
// jaring pengaman kalau skenario itu somehow masih lolos sampai ke RPC.
const RAW_ERROR_SUBSTRINGS: { match: string; friendly: string }[] = [
  {
    match: 'tidak menggabungkan diskon member dengan voucher',
    friendly:
      'Diskon member dan Voucher Setia tidak bisa dipakai bersamaan di rental ini — lepas salah satu centangnya lalu coba lagi.',
  },
];

export function mapBookingSubmitError(message: string): string {
  for (const { match, friendly } of RAW_ERROR_SUBSTRINGS) {
    if (message.includes(match)) return friendly;
  }
  return message;
}
