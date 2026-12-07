// Unit test Pilihan Urutan + Judul per Tanggal di Transaksi Aktif (brief
// 7 Des 2026, Bumi Adventure). Fixture TrackingBooking minimal -- murni
// field yang relevan untuk sortAndGroupActiveBookings diubah per test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortAndGroupActiveBookings, formatDateGroupTitle } from '../activeBookingsSort.js';
import type { TrackingBooking } from '../../hooks/useTrackings.js';

function booking(overrides: Partial<TrackingBooking>): TrackingBooking {
  return {
    id: 'b1',
    booking_number: 'SWL-1',
    customer: null,
    has_customer_photo: false,
    start_date: '2026-12-10',
    end_date: '2026-12-12',
    picked_up_at: null,
    due_at: '2026-12-12T00:00:00Z',
    is_pending_pickup: true,
    is_overdue: false,
    hours_late: 0,
    daily_rate: 10_000,
    suggested_late_fee: 0,
    late_days_equivalent: 0,
    late_fee_breakdown: [],
    late_fee_mode: 'bertahap_12jam',
    late_fee_hourly: null,
    items: [],
    sale_items: [],
    deposits: [],
    extra_charges: [],
    penalties: [],
    history: [],
    payments: [],
    reschedule_history: [],
    item_change_history: [],
    total_price: 10_000,
    dp_paid: 0,
    rental_day_mode: 'per_hari_kalender',
    duration_label_style: null,
    min_rental_days: null,
    max_rental_days: null,
    return_deadline_time: null,
    return_deadline_next_day: null,
    discount_type_name: null,
    discount_percent: null,
    discount_amount: 0,
    voucher_discount_amount: 0,
    manual_discount_amount: 0,
    manual_discount_reason: null,
    manual_discount_by_name: null,
    customer_id: 'c1',
    payment_plan: null,
    late_fee_waived_amount: null,
    late_fee_waived_reason: null,
    late_fee_waived_by_name: null,
    late_fee_waived_at: null,
    reminders: [],
    ...overrides,
  };
}

test('formatDateGroupTitle: hari lengkap + bulan singkat, uppercase', () => {
  // 2026-12-12 adalah hari Sabtu.
  assert.equal(formatDateGroupTitle('2026-12-12'), 'SABTU, 12 DES');
});

test('array kosong -- tidak menghasilkan grup apa pun di mode manapun', () => {
  assert.deepEqual(sortAndGroupActiveBookings([], 'kembali', 'bertahap_12jam'), []);
  assert.deepEqual(sortAndGroupActiveBookings([], 'mulai', 'bertahap_12jam'), []);
  assert.deepEqual(
    sortAndGroupActiveBookings([], 'terbaru', 'bertahap_12jam').map((g) => g.bookings),
    [[]],
  );
});

test('mode kembali: booking terlambat dikumpulkan satu seksi di atas, label ikut lateFeeMode', () => {
  const a = booking({ id: 'a', is_overdue: true, hours_late: 5, end_date: '2026-12-10' });
  const b = booking({ id: 'b', is_overdue: false, end_date: '2026-12-11' });
  const groups = sortAndGroupActiveBookings([b, a], 'kembali', 'bertahap_12jam');
  assert.equal(groups[0].title, 'Terlambat');
  assert.equal(groups[0].bookings[0].id, 'a');
  assert.equal(groups[1].title, formatDateGroupTitle('2026-12-11'));
});

test('mode kembali: label "Lewat Batas Kembali" kalau lateFeeMode tanpa_denda (pola badge kartu yang sudah ada)', () => {
  const a = booking({ id: 'a', is_overdue: true, hours_late: 5 });
  const groups = sortAndGroupActiveBookings([a], 'kembali', 'tanpa_denda');
  assert.equal(groups[0].title, 'Lewat Batas Kembali');
});

test('mode kembali: dua booking terlambat -- paling lama telat duluan', () => {
  const a = booking({ id: 'a', is_overdue: true, hours_late: 5 });
  const b = booking({ id: 'b', is_overdue: true, hours_late: 30 });
  const groups = sortAndGroupActiveBookings([a, b], 'kembali', 'bertahap_12jam');
  assert.deepEqual(groups[0].bookings.map((x) => x.id), ['b', 'a']);
});

test('mode kembali: dua booking kembali di tanggal SAMA digabung satu seksi (bukan dua grup terpisah)', () => {
  const a = booking({ id: 'a', end_date: '2026-12-11' });
  const b = booking({ id: 'b', end_date: '2026-12-11' });
  const groups = sortAndGroupActiveBookings([a, b], 'kembali', 'bertahap_12jam');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].bookings.length, 2);
});

test('mode mulai: booking aktif (sudah diambil) masuk seksi "Sudah Berjalan" di atas', () => {
  const aktif = booking({ id: 'aktif', is_pending_pickup: false, start_date: '2026-12-01' });
  const dipesan = booking({ id: 'dipesan', is_pending_pickup: true, start_date: '2026-12-15' });
  const groups = sortAndGroupActiveBookings([dipesan, aktif], 'mulai', 'bertahap_12jam');
  assert.equal(groups[0].title, 'Sudah Berjalan');
  assert.equal(groups[0].bookings[0].id, 'aktif');
  assert.equal(groups[1].title, formatDateGroupTitle('2026-12-15'));
});

test('mode mulai: booking dipesan yang start_date SUDAH LEWAT tapi belum diambil tetap tampil di bawah judul tanggalnya sendiri, tepat setelah "Sudah Berjalan" (catatan koordinator 7 Des 2026)', () => {
  const aktif = booking({ id: 'aktif', is_pending_pickup: false, start_date: '2026-12-05' });
  const terlambatAmbil = booking({ id: 'terlambat-ambil', is_pending_pickup: true, start_date: '2026-12-01' }); // sudah lewat, belum diambil
  const dipesanNanti = booking({ id: 'dipesan-nanti', is_pending_pickup: true, start_date: '2026-12-20' });
  const groups = sortAndGroupActiveBookings([dipesanNanti, aktif, terlambatAmbil], 'mulai', 'bertahap_12jam');
  assert.equal(groups[0].title, 'Sudah Berjalan');
  assert.equal(groups[1].title, formatDateGroupTitle('2026-12-01'));
  assert.equal(groups[1].bookings[0].id, 'terlambat-ambil');
  assert.equal(groups[2].title, formatDateGroupTitle('2026-12-20'));
});

test('mode mulai: tanpa booking aktif sama sekali -- tidak ada seksi "Sudah Berjalan"', () => {
  const dipesan = booking({ id: 'd1', is_pending_pickup: true, start_date: '2026-12-15' });
  const groups = sortAndGroupActiveBookings([dipesan], 'mulai', 'bertahap_12jam');
  assert.equal(groups.length, 1);
  assert.notEqual(groups[0].title, 'Sudah Berjalan');
});

test('mode terbaru: satu daftar flat (tanpa judul seksi), terurut created_at TERBARU dulu', () => {
  const lama = booking({ id: 'lama', created_at: '2026-12-01T00:00:00Z' });
  const baru = booking({ id: 'baru', created_at: '2026-12-05T00:00:00Z' });
  const groups = sortAndGroupActiveBookings([lama, baru], 'terbaru', 'bertahap_12jam');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, '');
  assert.deepEqual(groups[0].bookings.map((b) => b.id), ['baru', 'lama']);
});

test('mode terbaru: created_at absen (jeda deploy) -- jatuh ke akhir, TIDAK crash', () => {
  const tanpaCreatedAt = booking({ id: 'tanpa', created_at: undefined });
  const adaCreatedAt = booking({ id: 'ada', created_at: '2026-12-05T00:00:00Z' });
  const groups = sortAndGroupActiveBookings([tanpaCreatedAt, adaCreatedAt], 'terbaru', 'bertahap_12jam');
  assert.deepEqual(groups[0].bookings.map((b) => b.id), ['ada', 'tanpa']);
});

test('mode terbaru: SEMUA booking tanpa created_at -- urutan apa pun, tidak crash', () => {
  const a = booking({ id: 'a', created_at: undefined });
  const b = booking({ id: 'b', created_at: undefined });
  assert.doesNotThrow(() => sortAndGroupActiveBookings([a, b], 'terbaru', 'bertahap_12jam'));
});
