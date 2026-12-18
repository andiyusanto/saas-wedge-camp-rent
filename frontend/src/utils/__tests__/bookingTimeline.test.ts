// Unit test buildBookingTimeline (Detail transaksi di Riwayat, brief 18
// Des 2026) -- urutan waktu, label alasan, biaya lain dihapus, zona
// WIB/WITA, dan sumber kosong (regresi: tidak error, bukan array kosong
// paksa kalau createdAt tetap ada).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBookingTimeline } from '../bookingTimeline.js';
import type { BookingTimelineInput } from '../bookingTimeline.js';

function baseInput(overrides: Partial<BookingTimelineInput> = {}): BookingTimelineInput {
  return {
    createdAt: '2026-12-01T03:00:00Z',
    statusHistory: [],
    pickedUpAt: null,
    actualReturnAt: null,
    reschedules: [],
    itemChanges: [],
    payments: [],
    extraCharges: [],
    penalties: [],
    lateFeeWaivedAmount: null,
    lateFeeWaivedReason: null,
    lateFeeWaivedByName: null,
    lateFeeWaivedAt: null,
    reminders: [],
    cancelForfeitAmount: 0,
    cancelForfeitReason: null,
    cancelForfeitByName: null,
    cancelForfeitAt: null,
    ...overrides,
  };
}

test('buildBookingTimeline: sumber kosong -> hanya satu kejadian "Transaksi dicatat"', () => {
  const events = buildBookingTimeline(baseInput(), 'Asia/Jakarta');
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Transaksi dicatat');
});

test('buildBookingTimeline: urutan berdasarkan waktu (lama -> baru), bukan urutan parameter', () => {
  const events = buildBookingTimeline(
    baseInput({
      createdAt: '2026-12-01T03:00:00Z',
      pickedUpAt: '2026-12-02T03:00:00Z',
      actualReturnAt: '2026-12-05T03:00:00Z',
      payments: [{ amount: 50_000, method: 'tunai', kind: 'dp', note: null, paid_at: '2026-12-01T05:00:00Z', created_by_name: 'Budi' }],
    }),
    'Asia/Jakarta',
  );
  const titles = events.map((e) => e.title);
  assert.deepEqual(titles, ['Transaksi dicatat', 'DP (Tunai): Rp50.000', 'Barang diambil', 'Barang dikembalikan']);
});

test('buildBookingTimeline: alasan batal tampil dari booking_status_history.reason', () => {
  const events = buildBookingTimeline(
    baseInput({
      statusHistory: [{ status: 'dibatalkan', changed_by_name: 'Andi', created_at: '2026-12-03T10:00:00Z', reason: 'Pelanggan batal mendadak' }],
    }),
    'Asia/Jakarta',
  );
  const cancelEvent = events.find((e) => e.title.includes('Dibatalkan'))!;
  assert.equal(cancelEvent.reason, 'Pelanggan batal mendadak');
  assert.equal(cancelEvent.by, 'Andi');
});

test('buildBookingTimeline: biaya lain yang dihapus berlabel "dihapus" dengan waktu hapus, bukan waktu buat', () => {
  const events = buildBookingTimeline(
    baseInput({
      extraCharges: [
        {
          name: 'Ongkir antar',
          amount: 20_000,
          created_by_name: 'Budi',
          created_at: '2026-12-01T10:00:00Z',
          deleted_at: '2026-12-02T10:00:00Z',
          deleted_by_name: 'Andi',
        },
      ],
    }),
    'Asia/Jakarta',
  );
  const deletedEvent = events.find((e) => e.title.includes('dihapus'))!;
  assert.ok(deletedEvent.title.includes('Ongkir antar'));
  assert.equal(deletedEvent.by, 'Andi');
  assert.equal(deletedEvent.atIso, '2026-12-02T10:00:00Z');
});

test('buildBookingTimeline: biaya lain AKTIF (belum dihapus) berlabel "ditambahkan" dengan pencatat', () => {
  const events = buildBookingTimeline(
    baseInput({
      extraCharges: [{ name: 'Ongkir jemput', amount: 15_000, created_by_name: 'Siti', created_at: '2026-12-01T10:00:00Z', deleted_at: null, deleted_by_name: null }],
    }),
    'Asia/Jakarta',
  );
  const addedEvent = events.find((e) => e.title.includes('ditambahkan'))!;
  assert.ok(addedEvent.title.includes('Ongkir jemput'));
  assert.equal(addedEvent.by, 'Siti');
});

test('buildBookingTimeline: waktu dini hari WIB tidak jatuh ke tanggal kemarin (pakai toDateStrInTz di bawahnya)', () => {
  // 2026-12-01T03:00:00Z -> 2026-12-01 10.00 WIB (bukan 30 Nov).
  const events = buildBookingTimeline(baseInput({ createdAt: '2026-12-01T03:00:00Z' }), 'Asia/Jakarta');
  assert.ok(events[0].timeLabel.startsWith('1 Des 2026'), events[0].timeLabel);
});

test('buildBookingTimeline: WITA (+8) menampilkan jam berbeda dari WIB untuk timestamp yang sama', () => {
  const eventsWib = buildBookingTimeline(baseInput({ createdAt: '2026-12-01T18:00:00Z' }), 'Asia/Jakarta');
  const eventsWita = buildBookingTimeline(baseInput({ createdAt: '2026-12-01T18:00:00Z' }), 'Asia/Makassar');
  assert.notEqual(eventsWib[0].timeLabel, eventsWita[0].timeLabel);
  assert.ok(eventsWib[0].timeLabel.includes('WIB'));
  assert.ok(eventsWita[0].timeLabel.includes('WITA'));
});

test('buildBookingTimeline: pengingat WA berlabel jujur "dibuka" dan menyebut info denda kalau disertakan', () => {
  const events = buildBookingTimeline(
    baseInput({
      reminders: [{ kind: 'telat', include_fee: true, created_by_name: 'Budi', created_at: '2026-12-04T10:00:00Z' }],
    }),
    'Asia/Jakarta',
  );
  const reminderEvent = events.find((e) => e.title.includes('WA pengingat'))!;
  assert.ok(reminderEvent.title.includes('dibuka'));
  assert.ok(reminderEvent.title.includes('dengan info denda'));
});

test('buildBookingTimeline: DP hangus menampilkan nominal + alasan, DP dikembalikan penuh tanpa nominal', () => {
  const hangus = buildBookingTimeline(
    baseInput({ cancelForfeitAt: '2026-12-05T10:00:00Z', cancelForfeitAmount: 50_000, cancelForfeitReason: 'Sudah lewat H-2', cancelForfeitByName: 'Andi' }),
    'Asia/Jakarta',
  );
  const forfeitEvent = hangus.find((e) => e.title.includes('hangus'))!;
  assert.ok(forfeitEvent.title.includes('Rp50.000'));
  assert.equal(forfeitEvent.reason, 'Sudah lewat H-2');

  const refund = buildBookingTimeline(
    baseInput({ cancelForfeitAt: '2026-12-05T10:00:00Z', cancelForfeitAmount: 0, cancelForfeitByName: 'Andi' }),
    'Asia/Jakarta',
  );
  const refundEvent = refund.find((e) => e.title.includes('dikembalikan'))!;
  assert.ok(refundEvent.title.includes('penuh'));
});

test('buildBookingTimeline: denda dibebaskan menampilkan nominal dan alasan', () => {
  const events = buildBookingTimeline(
    baseInput({ lateFeeWaivedAt: '2026-12-06T10:00:00Z', lateFeeWaivedAmount: 30_000, lateFeeWaivedReason: 'Pelanggan sudah mengabari', lateFeeWaivedByName: 'Andi' }),
    'Asia/Jakarta',
  );
  const waivedEvent = events.find((e) => e.title.includes('dibebaskan'))!;
  assert.ok(waivedEvent.title.includes('Rp30.000'));
  assert.equal(waivedEvent.reason, 'Pelanggan sudah mengabari');
});

test('buildBookingTimeline: denda per alat menampilkan nama alat dan deskripsi', () => {
  const events = buildBookingTimeline(
    baseInput({
      penalties: [{ type: 'kerusakan', amount: 40_000, description: 'Tenda robek', item_name: 'Tenda Dome', created_at: '2026-12-03T10:00:00Z' }],
    }),
    'Asia/Jakarta',
  );
  const penaltyEvent = events.find((e) => e.title.startsWith('Denda kerusakan'))!;
  assert.ok(penaltyEvent.title.includes('Tenda Dome'));
  assert.ok(penaltyEvent.title.includes('Rp40.000'));
  assert.equal(penaltyEvent.reason, 'Tenda robek');
});

test('buildBookingTimeline: Ubah Jadwal vs Perpanjang berlabel berbeda, menandai lewat batas', () => {
  const events = buildBookingTimeline(
    baseInput({
      reschedules: [
        {
          action: 'perpanjang',
          old_start_date: '2026-12-01',
          old_end_date: '2026-12-03',
          new_start_date: '2026-12-01',
          new_end_date: '2026-12-05',
          reason: null,
          past_deadline: true,
          changed_by_name: 'Budi',
          created_at: '2026-12-02T10:00:00Z',
        },
      ],
    }),
    'Asia/Jakarta',
  );
  const rescheduleEvent = events.find((e) => e.title.includes('Diperpanjang'))!;
  assert.ok(rescheduleEvent.title.includes('lewat batas'));
});
