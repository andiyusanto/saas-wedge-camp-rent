// Unit test struk thermal (Cetak Printer Thermal v1, brief 16 Nov 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildThermalReceiptDoc, buildThermalTestReceipt, columnsForPaperWidth } from '../thermalReceipt.js';
import type { ReceiptData, ReceiptItem } from '../formatters.js';

function item(overrides: Partial<ReceiptItem>): ReceiptItem {
  return {
    name: 'Tenda Dome',
    quantity: 1,
    price_per_day: 20_000,
    subtotal: 20_000,
    bundle_instance_id: null,
    bundle_name: null,
    bundle_quantity: null,
    ...overrides,
  };
}

function receipt(overrides: Partial<ReceiptData>): ReceiptData {
  return {
    bookingNumber: 'SWL-001',
    customerName: 'Budi',
    customerPhone: '081234567890',
    startDate: '2026-11-20',
    endDate: '2026-11-21',
    items: [item({})],
    saleItems: [],
    totalPrice: 20_000,
    dpPaid: 10_000,
    depositType: null,
    depositNote: null,
    depositStatus: null,
    status: 'aktif',
    fines: [],
    businessName: 'Sewalog Demo',
    businessAddress: 'Jl. Contoh No. 1',
    businessLogoUrl: null,
    rentalDayMode: 'per_hari_kalender',
    returnDeadlineTime: null,
    returnDeadlineNextDay: null,
    ...overrides,
  };
}

for (const width of [58, 80] as const) {
  test(`buildThermalReceiptDoc(${width}mm) tiap baris tidak melebihi kolom`, () => {
    const cols = columnsForPaperWidth(width);
    const doc = buildThermalReceiptDoc(
      receipt({
        items: [
          item({ name: 'Tenda Dome Kapasitas 4 Orang Waterproof Edisi Spesial', quantity: 2, subtotal: 100_000 }),
        ],
      }),
      width,
    );
    for (const line of doc.textLines) {
      assert.ok(line.length <= cols, `baris "${line}" (${line.length}) melebihi ${cols} kolom`);
    }
  });
}

test('nama alat panjang dibungkus, bukan terpotong diam-diam', () => {
  const doc = buildThermalReceiptDoc(
    receipt({ items: [item({ name: 'Kompor Lapangan Portable Multifungsi Tahan Angin', quantity: 1, subtotal: 15_000 })] }),
    58,
  );
  const joined = doc.textLines.join(' ');
  assert.ok(joined.includes('Kompor'));
  assert.ok(joined.includes('Angin'));
});

test('alat dengan varian/ukuran/warna: detail tampil, tetap <=32/48 kolom & ASCII; tanpa detail identik seperti sebelum fitur ini (regresi)', () => {
  // Lanjutan brief Kalender varian/ukuran/warna (24 Des 2026).
  for (const width of [58, 80] as const) {
    const cols = columnsForPaperWidth(width);
    const docWithDetail = buildThermalReceiptDoc(
      receipt({
        items: [item({ name: 'Tenda Dome', variant: 'Family Series', size: '4 Orang', color: 'Hijau Army', subtotal: 20_000 })],
      }),
      width,
    );
    const joined = docWithDetail.textLines.join(' ');
    assert.match(joined, /Family Series/);
    assert.match(joined, /4 Orang/);
    assert.match(joined, /Hijau Army/);
    for (const line of docWithDetail.textLines) {
      assert.ok(line.length <= cols, `baris "${line}" (${line.length}) melebihi ${cols} kolom`);
      assert.ok(/^[\x00-\x7F]*$/.test(line), `baris "${line}" mengandung byte di luar ASCII`);
    }
  }

  const docWithoutDetail = buildThermalReceiptDoc(receipt({ items: [item({})] }), 58);
  assert.ok(docWithoutDetail.textLines.some((l) => /Tenda Dome \(1x\)/.test(l)));
  assert.ok(!docWithoutDetail.textLines.some((l) => /Family Series/.test(l)));
});

test('Paket ditampilkan sebagai grup "Paket X ×N" + rincian komponen', () => {
  const doc = buildThermalReceiptDoc(
    receipt({
      items: [
        item({ name: 'Tenda', bundle_instance_id: 'inst1', bundle_name: 'Tektok', bundle_quantity: 2, subtotal: 30_000 }),
        item({ name: 'Matras', bundle_instance_id: 'inst1', bundle_name: 'Tektok', bundle_quantity: 2, subtotal: 10_000 }),
      ],
    }),
    58,
  );
  const joined = doc.textLines.join('\n');
  assert.match(joined, /Paket Tektok x2/);
  assert.match(joined, /Tenda/);
  assert.match(joined, /Matras/);
});

test('komponen paket dengan varian/ukuran/warna ikut tampil detailnya', () => {
  const doc = buildThermalReceiptDoc(
    receipt({
      items: [
        item({ name: 'Tenda', variant: 'Dome', size: '4 Orang', bundle_instance_id: 'inst1', bundle_name: 'Tektok', bundle_quantity: 2, subtotal: 30_000 }),
        item({ name: 'Matras', bundle_instance_id: 'inst1', bundle_name: 'Tektok', bundle_quantity: 2, subtotal: 10_000 }),
      ],
    }),
    58,
  );
  const joined = doc.textLines.join('\n');
  // "·" bukan ASCII -- disanitasi jadi "?" oleh sanitizeAscii (pola yang
  // sudah ada untuk printer thermal), bukan dihapus/di-skip.
  assert.match(joined, /Tenda \(Dome \? 4 Orang\)/);
  assert.match(joined, /Matras \(1x\)/);
});

test('denda keterlambatan dan kerusakan/kehilangan dipisah dengan nama alat', () => {
  const doc = buildThermalReceiptDoc(
    receipt({
      fines: [
        { type: 'keterlambatan', amount: 15_000, description: 'Telat 1 hari', item_name: null },
        { type: 'kerusakan', amount: 25_000, description: 'Tiang patah', item_name: 'Tenda Dome' },
      ],
    }),
    58,
  );
  const joined = doc.textLines.join(' ');
  assert.match(joined, /Telat 1 hari/);
  assert.match(joined, /Tenda Dome/);
  assert.match(joined, /Total Denda/);
});

test('jaminan "Rencana saat ambil" untuk booking Siap Diambil (dipesan)', () => {
  const doc = buildThermalReceiptDoc(
    receipt({ status: 'dipesan', depositType: 'ktp', depositNote: null, depositStatus: 'ditahan' }),
    58,
  );
  assert.match(doc.textLines.join('\n'), /Akan Diminta Saat Ambil/);
});

test('jaminan "Ditahan di Kasir" untuk booking yang sudah diambil', () => {
  const doc = buildThermalReceiptDoc(receipt({ status: 'aktif', depositType: 'ktp', depositStatus: 'ditahan' }), 58);
  assert.match(doc.textLines.join('\n'), /Ditahan di Kasir/);
});

test('"Kembali paling lambat" tampil kalau diisi, tidak tampil kalau kosong', () => {
  const withDeadline = buildThermalReceiptDoc(
    receipt({ returnDeadlineTime: '22:00', returnDeadlineNextDay: false }),
    58,
  );
  assert.match(withDeadline.textLines.join('\n'), /Plg lambat/);

  const withoutDeadline = buildThermalReceiptDoc(receipt({ returnDeadlineTime: null }), 58);
  assert.doesNotMatch(withoutDeadline.textLines.join('\n'), /Plg lambat/);
});

test('rupiah dibulatkan tanpa desimal di baris harga', () => {
  const doc = buildThermalReceiptDoc(receipt({ items: [item({ subtotal: 12_555 })] }), 58);
  assert.doesNotMatch(doc.textLines.join('\n'), /,\d/);
});

test('transaksi tanpa denda dan tanpa jaminan tidak menampilkan bagian itu', () => {
  const doc = buildThermalReceiptDoc(receipt({ fines: [], depositType: null }), 58);
  const joined = doc.textLines.join('\n');
  assert.doesNotMatch(joined, /RINCIAN DENDA/);
  assert.doesNotMatch(joined, /JAMINAN SEWA/);
});

test('karakter non-ASCII pada nama disanitasi (tidak ada byte di luar ASCII)', () => {
  const doc = buildThermalReceiptDoc(receipt({ items: [item({ name: 'Tenda “Dome” – Édisi' })] }), 58);
  for (const line of doc.textLines) {
    for (const ch of line) {
      assert.ok(ch.charCodeAt(0) <= 0x7e, `karakter non-ASCII lolos: ${ch}`);
    }
  }
});

test('Barang Jual: ditampilkan terpisah dari alat sewa, dengan rincian sewa+barang+total tagihan', () => {
  const doc = buildThermalReceiptDoc(
    receipt({
      items: [item({ subtotal: 20_000 })],
      saleItems: [{ name: 'Baterai AA', quantity: 2, unitPrice: 10_000, subtotal: 20_000 }],
      totalPrice: 40_000,
    }),
    58,
  );
  const joined = doc.textLines.join(' ');
  assert.match(joined, /BARANG JUAL/);
  assert.match(joined, /Baterai AA/);
  assert.match(joined, /Total Sewa/);
  assert.match(joined, /Total Barang Jual/);
  assert.match(joined, /Total Tagihan/);
});

test('Barang Jual kosong: tidak menampilkan bagian BARANG JUAL/Total Barang Jual (regresi)', () => {
  // Revisi koordinator 17 Nov 2026: "Total Tagihan" SEKARANG SELALU
  // ditampilkan (bukan cuma saat ada barang jual) -- baris lama yang
  // menegaskan "TIDAK ADA Total Tagihan tanpa barang jual" sudah tidak
  // berlaku lagi, lihat test "Total Tagihan termasuk denda" di bawah.
  const doc = buildThermalReceiptDoc(receipt({ saleItems: [] }), 58);
  const joined = doc.textLines.join(' ');
  assert.doesNotMatch(joined, /BARANG JUAL/);
  assert.doesNotMatch(joined, /Total Barang Jual/);
  assert.match(joined, /Total Sewa/);
  assert.match(joined, /Total Tagihan/);
});

test('Total Tagihan termasuk denda, Rincian Denda muncul SEBELUM Total Tagihan, label Total Dibayar (bukan DP Terbayar)', () => {
  // Bug ditemukan dari Nota reprint Pelunasan (17 Nov 2026): sewa 45rb +
  // denda kerusakan 30rb, dibayar 75rb -- Total Tagihan SEBELUMNYA cuma
  // 45rb, tidak termasuk denda.
  const doc = buildThermalReceiptDoc(
    receipt({
      items: [item({ subtotal: 45_000 })],
      totalPrice: 45_000,
      dpPaid: 75_000,
      fines: [{ type: 'kerusakan', amount: 30_000, description: 'Tiang patah', item_name: 'Tenda Dome' }],
    }),
    58,
  );
  const joined = doc.textLines.join('\n');
  assert.doesNotMatch(joined, /DP Terbayar/);
  assert.match(joined, /Total Dibayar.*Rp\s?75\.000/);
  assert.match(joined, /Total Tagihan.*Rp\s?75\.000/);
  assert.match(joined, /LUNAS/);
  assert.doesNotMatch(joined, /Lebih Bayar/);
  const dendaIdx = joined.indexOf('RINCIAN DENDA');
  const totalTagihanIdx = joined.indexOf('Total Tagihan');
  assert.ok(dendaIdx >= 0 && dendaIdx < totalTagihanIdx, 'Rincian Denda harus muncul sebelum Total Tagihan');
});

test('buildThermalTestReceipt menghasilkan struk tes ringkas', () => {
  const doc = buildThermalTestReceipt('Sewalog Demo', 58, '16 Nov 2026');
  const joined = doc.textLines.join('\n');
  assert.match(joined, /Printer siap dipakai/);
  assert.match(joined, /Sewalog/);
  for (const line of doc.textLines) assert.ok(line.length <= 32);
});

// Catatan Transaksi (migration 095)
test('struk thermal: tanpa catatan -> tidak ada baris "Catatan:" selain catatan jaminan (regresi)', () => {
  const doc = buildThermalReceiptDoc(receipt({ note: null }), 58);
  assert.ok(!doc.textLines.some((l) => l.startsWith('Catatan:')));
});

test('struk thermal: catatan multi-baris dipecah per baris, ASCII, tidak melebihi kolom', () => {
  const longLine = 'tenda dome warna hijau tua ukuran besar untuk empat orang plus flysheet';
  const doc = buildThermalReceiptDoc(receipt({ note: `${longLine}\n\ncarrier M — 🏕` }), 58);
  const idx = doc.textLines.findIndex((l) => l.startsWith('Catatan: '));
  assert.ok(idx >= 0);
  assert.ok(doc.textLines.some((l) => l.includes('carrier M')));
  for (const l of doc.textLines) {
    assert.ok(l.length <= columnsForPaperWidth(58), `terlalu panjang: "${l}"`);
    assert.ok(/^[\x20-\x7E]*$/.test(l), `non-ASCII: "${l}"`);
  }
});

// Baris "Dicatat" (brief 18 Des 2026, permintaan vendor Varisha).
test('buildThermalReceiptDoc: createdAt terisi -> baris Dicatat muncul, tetap <=32 kolom & ASCII (58mm)', () => {
  const doc = buildThermalReceiptDoc(receipt({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Jakarta' }), 58);
  const joined = doc.textLines.join('\n');
  assert.match(joined, /Dicatat: 18 Des 2026, 05\.00 WIB/);
  for (const line of doc.textLines) {
    assert.ok(line.length <= 32, `baris "${line}" (${line.length}) melebihi 32 kolom`);
    for (const ch of line) {
      assert.ok(ch.charCodeAt(0) <= 0x7e, `baris "${line}" mengandung karakter non-ASCII`);
    }
  }
});

test('buildThermalReceiptDoc: createdAt dengan zona WITA -> baris Dicatat benar', () => {
  const doc = buildThermalReceiptDoc(receipt({ createdAt: '2026-12-17T22:00:00Z', timezone: 'Asia/Makassar' }), 58);
  assert.match(doc.textLines.join('\n'), /Dicatat: 18 Des 2026, 06\.00 WITA/);
});

test('buildThermalReceiptDoc: createdAt kosong/undefined -> baris Dicatat tidak muncul (regresi)', () => {
  const doc = buildThermalReceiptDoc(receipt({}), 58);
  assert.doesNotMatch(doc.textLines.join('\n'), /Dicatat:/);
});

// Nominal jaminan Uang (brief 18 Des 2026) -- baris "Jumlah" lewat
// addPriceRow (NBSP dari formatIDR disanitasi jadi spasi biasa), cuma
// kalau depositType === 'uang' dan amount > 0.
test('buildThermalReceiptDoc: jaminan Uang dengan amount -> baris Jumlah muncul, ASCII & <=32 kolom', () => {
  const doc = buildThermalReceiptDoc(receipt({ depositType: 'uang', depositAmount: 500_000, depositStatus: 'ditahan' }), 58);
  const joined = doc.textLines.join('\n');
  assert.match(joined, /Jumlah/);
  assert.match(joined, /500\.000/);
  for (const line of doc.textLines) {
    assert.ok(line.length <= 32, `baris "${line}" (${line.length}) melebihi 32 kolom`);
    for (const ch of line) assert.ok(ch.charCodeAt(0) <= 0x7e, `baris "${line}" mengandung karakter non-ASCII`);
  }
});

test('buildThermalReceiptDoc: jaminan non-uang -> tidak ada baris Jumlah walau amount terisi (regresi)', () => {
  const doc = buildThermalReceiptDoc(receipt({ depositType: 'ktp', depositAmount: 500_000, depositStatus: 'ditahan' }), 58);
  assert.ok(!doc.textLines.some((l) => l.startsWith('Jumlah')));
});

test('buildThermalReceiptDoc: jaminan Uang tanpa amount -> tidak ada baris Jumlah (regresi)', () => {
  const doc = buildThermalReceiptDoc(receipt({ depositType: 'uang', depositAmount: null, depositStatus: 'ditahan' }), 58);
  assert.ok(!doc.textLines.some((l) => l.startsWith('Jumlah')));
});

// Logo + alamat + WA di struk thermal (brief 2 Jan 2027).
test('buildThermalReceiptDoc: alamat dicetak di HEADER (bawah nama rental), bukan lagi footer', () => {
  const doc = buildThermalReceiptDoc(receipt({ businessAddress: 'Jl. Contoh No. 1' }), 58);
  const nameIdx = doc.textLines.findIndex((l) => l.includes('SEWALOG DEMO'));
  const addrIdx = doc.textLines.findIndex((l) => l.includes('Jl. Contoh No. 1'));
  assert.ok(nameIdx >= 0 && addrIdx >= 0);
  assert.ok(addrIdx > nameIdx, 'alamat harus muncul setelah nama rental');
  assert.ok(addrIdx < nameIdx + 4, 'alamat harus tepat di bawah nama rental, bukan di footer');
  // Cuma satu kemunculan -- tidak dobel di footer.
  assert.equal(doc.textLines.filter((l) => l.includes('Jl. Contoh No. 1')).length, 1);
});

test('buildThermalReceiptDoc: businessAddress kosong -> tidak ada baris alamat sama sekali (regresi)', () => {
  const doc = buildThermalReceiptDoc(receipt({ businessAddress: null }), 58);
  assert.ok(!doc.textLines.some((l) => l.includes('Jl.')));
});

test('buildThermalReceiptDoc: businessPhone diisi -> baris "WA: ..." muncul di header', () => {
  const doc = buildThermalReceiptDoc(receipt({ businessPhone: '081200000000' }), 58);
  assert.match(doc.textLines.join('\n'), /WA: 081200000000/);
});

test('buildThermalReceiptDoc: businessPhone kosong -> tidak ada baris WA RENTAL (beda dari WA pelanggan yang tetap tampil, regresi)', () => {
  const doc = buildThermalReceiptDoc(receipt({ businessPhone: null, customerPhone: '089900000000' }), 58);
  const joined = doc.textLines.join('\n');
  // WA pelanggan tetap tampil (fitur lama, tidak boleh hilang).
  assert.match(joined, /089900000000/);
  // Tidak ada baris WA rental baru yang diperkenalkan fitur ini.
  assert.ok(!doc.textLines.some((l) => l.trim().startsWith('WA:') && !l.includes('089900000000')));
});

test('buildThermalReceiptDoc: logoRaster null/tidak diisi -> TIDAK ada ThermalLine kind raster (byte identik, regresi wajib)', () => {
  const withoutLogo = buildThermalReceiptDoc(receipt({}), 58);
  assert.ok(!withoutLogo.lines.some((l) => l.kind === 'raster'));
  const explicitNull = buildThermalReceiptDoc(receipt({}), 58, null);
  assert.deepEqual(explicitNull.lines, withoutLogo.lines);
  assert.deepEqual(explicitNull.textLines, withoutLogo.textLines);
});

test('buildThermalReceiptDoc: logoRaster diisi -> satu ThermalLine kind raster PALING AWAL, tanpa entri textLines', () => {
  const raster = { widthPx: 8, heightPx: 1, widthBytes: 1, data: new Uint8Array([0xff]) };
  const doc = buildThermalReceiptDoc(receipt({}), 58, raster);
  assert.equal(doc.lines[0]?.kind, 'raster');
  if (doc.lines[0]?.kind === 'raster') {
    assert.equal(doc.lines[0].widthBytes, 1);
    assert.equal(doc.lines[0].heightPx, 1);
  }
  assert.equal(doc.lines.filter((l) => l.kind === 'raster').length, 1);
});

test('buildThermalReceiptDoc: receiptFooterNote kosong -> tidak ada baris tambahan (regresi)', () => {
  const withNote = buildThermalReceiptDoc(receipt({ receiptFooterNote: null }), 58);
  const withoutNote = buildThermalReceiptDoc(receipt({}), 58);
  assert.deepEqual(withNote.lines, withoutNote.lines);
  assert.deepEqual(withNote.textLines, withoutNote.textLines);
});

test('buildThermalReceiptDoc: receiptFooterNote diisi -> tampil PALING BAWAH', () => {
  const doc = buildThermalReceiptDoc(receipt({ receiptFooterNote: 'Maks pengembalian 21.00.' }), 58);
  const lastNonEmpty = [...doc.textLines].reverse().find((l) => l.trim() !== '');
  assert.ok(lastNonEmpty?.includes('Maks pengembalian 21.00.'));
});

test('buildThermalReceiptDoc: receiptFooterNote dengan baris baru -> baris baru dipertahankan', () => {
  const doc = buildThermalReceiptDoc(receipt({ receiptFooterNote: 'Baris pertama\nBaris kedua' }), 58);
  const joined = doc.textLines.join('\n');
  assert.match(joined, /Baris pertama/);
  assert.match(joined, /Baris kedua/);
  const idxFirst = doc.textLines.findIndex((l) => l.includes('Baris pertama'));
  const idxSecond = doc.textLines.findIndex((l) => l.includes('Baris kedua'));
  assert.ok(idxFirst >= 0 && idxSecond > idxFirst);
});

test('buildThermalReceiptDoc: receiptFooterNote panjang -> dibungkus ulang sesuai lebar kolom (32 untuk 58mm)', () => {
  const longNote = 'A'.repeat(80);
  const doc = buildThermalReceiptDoc(receipt({ receiptFooterNote: longNote }), 58);
  const noteLines = doc.textLines.filter((l) => l.includes('A'));
  assert.ok(noteLines.length > 1, 'teks 80 karakter harus terbungkus jadi lebih dari satu baris di lebar 32');
  for (const l of noteLines) assert.ok(l.length <= 32);
});
