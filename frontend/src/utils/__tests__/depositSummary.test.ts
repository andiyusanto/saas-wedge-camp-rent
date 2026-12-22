// Jaminan uang (brief 22 Des 2026, peminta Varisha Outdoor) -- rumus
// "dipegang" bersama dipakai Excel Riwayat/kartu Transaksi Aktif/kartu
// Laporan, lihat catatan panjang di depositSummary.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMoneyDepositHeld, sumHeldMoneyDeposits } from '../depositSummary.js';

test('isMoneyDepositHeld: deposit uang ditahan, booking dipegang fisik -> true', () => {
  assert.equal(isMoneyDepositHeld({ type: 'uang', amount: 500000, status: 'ditahan' }, true), true);
});

test('isMoneyDepositHeld: deposit KTP (bukan uang) -> false, tidak ikut hitung uang', () => {
  assert.equal(isMoneyDepositHeld({ type: 'ktp', amount: null, status: 'ditahan' }, true), false);
});

test('isMoneyDepositHeld: booking belum diambil fisik (dipesan) -> false walau type uang & status ditahan', () => {
  assert.equal(isMoneyDepositHeld({ type: 'uang', amount: 500000, status: 'ditahan' }, false), false);
});

test('isMoneyDepositHeld: deposit sudah dikembalikan -> false, keluar dari hitungan', () => {
  assert.equal(isMoneyDepositHeld({ type: 'uang', amount: 500000, status: 'dikembalikan' }, true), false);
});

test('sumHeldMoneyDeposits: tanpa deposit sama sekali -> 0', () => {
  const bookings = [{ deposits: [] }];
  assert.equal(sumHeldMoneyDeposits(bookings, () => true), 0);
});

test('sumHeldMoneyDeposits: booking dibatalkan/belum diambil (isHeldPhysically=false) -> deposit uang ditahan tidak ikut dihitung', () => {
  const bookings = [{ deposits: [{ type: 'uang', amount: 500000, status: 'ditahan' }] }];
  assert.equal(sumHeldMoneyDeposits(bookings, () => false), 0);
});

test('sumHeldMoneyDeposits: 1 booking, >1 deposit (ganti jenis jaminan saat Ambil) -> uang ditahan dijumlahkan semua', () => {
  const bookings = [
    {
      deposits: [
        { type: 'ktp', amount: null, status: 'dikembalikan' },
        { type: 'uang', amount: 300000, status: 'ditahan' },
        { type: 'uang', amount: 200000, status: 'ditahan' },
      ],
    },
  ];
  assert.equal(sumHeldMoneyDeposits(bookings, () => true), 500000);
});

test('sumHeldMoneyDeposits: campuran beberapa booking (tanpa deposit, dipesan, aktif dgn uang, telat dgn uang sudah dikembalikan) -> hanya yang benar-benar dipegang', () => {
  const bookings: { id: string; deposits: { type: string; amount: number | null; status: string }[] }[] = [
    { id: 'tanpaDeposit', deposits: [] },
    { id: 'dipesanBelumAmbil', deposits: [{ type: 'uang', amount: 1_000_000, status: 'ditahan' }] },
    { id: 'aktifUangDitahan', deposits: [{ type: 'uang', amount: 750000, status: 'ditahan' }] },
    { id: 'telatSudahDikembalikan', deposits: [{ type: 'uang', amount: 400000, status: 'dikembalikan' }] },
  ];
  const isHeldPhysically = (b: (typeof bookings)[number]) => b.id === 'aktifUangDitahan' || b.id === 'telatSudahDikembalikan';
  assert.equal(sumHeldMoneyDeposits(bookings, isHeldPhysically), 750000);
});
