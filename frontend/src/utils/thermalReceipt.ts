// Isi struk thermal 58/80 mm -- fungsi murni dari ReceiptData yang sama
// dengan struk WA (formatters.ts) dan Nota A4 (InvoiceModal.tsx). Semua
// aturan bisnis yang sudah ada WAJIB ikut di sini juga (lihat
// research/brief-cetak-printer-thermal-2026-11.md): jaminan "Rencana saat
// ambil", denda telat vs rusak/hilang dipisah + nama alat, "Kembali paling
// lambat", Paket "Paket X xN" + rincian komponen, rupiah dibulatkan.
import type { ReceiptData, SaleReceiptData } from './formatters';
import { saleReceiptPaymentLabel } from './formatters';
import {
  formatIDR,
  formatDateIndo,
  rentalDays,
  depositLabel,
  fineLabel,
  addDaysStr,
  groupReceiptItemsByBundle,
  formatItemDetails,
  computeRemainingBalance,
  formatRentalDuration,
  formatPickedUpEarlyLine,
  formatSaleReceiptDateTime,
  toDateStrInTz,
  PAYMENT_METHOD_LABEL,
  PAYMENT_KIND_LABEL,
} from './formatters';
import type { ThermalLine } from './escpos';
import { sanitizeAscii } from './escpos';
import type { LogoRaster } from './thermalLogo';

export type PaperWidth = 58 | 80;

export function columnsForPaperWidth(width: PaperWidth): number {
  return width === 58 ? 32 : 48;
}

// Bungkus teks ke lebar kolom (word-wrap sederhana per spasi, pecah paksa
// kalau satu kata lebih panjang dari kolom -- jarang terjadi tapi jangan
// sampai infinite loop).
function wrapText(text: string, width: number): string[] {
  const words = sanitizeAscii(text).split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    let w = word;
    while (w.length > width) {
      out.push((line ? line + ' ' : '') + w.slice(0, width - (line ? line.length + 1 : 0)));
      w = w.slice(width - (line ? line.length + 1 : 0));
      line = '';
    }
    const candidate = line ? `${line} ${w}` : w;
    if (candidate.length > width) {
      if (line) out.push(line);
      line = w;
    } else {
      line = candidate;
    }
  }
  if (line) out.push(line);
  return out.length > 0 ? out : [''];
}

// Baris "label ... nilai" rata kanan, label dibungkus kalau perlu, nilai
// selalu di baris terakhir (dipindah ke baris sendiri kalau tidak muat).
function priceRow(label: string, rawValue: string, width: number): string[] {
  // formatIDR() (Intl id-ID) menyisipkan NBSP (U+00A0) sebagai pemisah --
  // disanitasi jadi spasi biasa di sini, bukan di formatIDR itu sendiri
  // (dipakai juga di struk WA/Nota A4 yang tidak masalah dengan NBSP).
  const value = sanitizeAscii(rawValue);
  const wrapped = wrapText(label, width);
  const last = wrapped[wrapped.length - 1];
  const gap = width - last.length - value.length;
  if (gap >= 1) {
    wrapped[wrapped.length - 1] = last + ' '.repeat(gap) + value;
    return wrapped;
  }
  return [...wrapped, value.padStart(width)];
}

function centered(text: string, width: number): string {
  const t = sanitizeAscii(text);
  if (t.length >= width) return t.slice(0, width);
  const padTotal = width - t.length;
  const left = Math.floor(padTotal / 2);
  return ' '.repeat(left) + t;
}

export type ThermalReceiptDoc = { lines: ThermalLine[]; textLines: string[] };

// Logo + alamat + WA di struk thermal (brief 2 Jan 2027) -- logoRaster
// opsional/null (setting "Cetak logo di struk" mati, atau gagal diambil)
// supaya struk TANPA logo sama sekali menghasilkan byte IDENTIK dengan
// sebelum fitur ini ada (regresi dijamin, test wajib). Alamat+WA dicetak
// sebagai teks TEPAT di bawah nama rental (brief poin 4), MENGGANTIKAN
// baris alamat yang sebelumnya cuma muncul di footer -- satu tempat,
// bukan dobel.
export function buildThermalReceiptDoc(
  data: ReceiptData,
  paperWidth: PaperWidth,
  logoRaster?: LogoRaster | null,
): ThermalReceiptDoc {
  const width = columnsForPaperWidth(paperWidth);
  const days = rentalDays(data.startDate, data.endDate, data.rentalDayMode);
  const totalFines = data.fines.reduce((sum, f) => sum + f.amount, 0);
  // Biaya Lain (Bagian A Gelombang 3, migration 087) -- TERPISAH dari
  // harga sewa (seperti denda), kosong = regresi.
  const extraCharges = data.extraCharges ?? [];
  const extraChargesTotal = extraCharges.reduce((sum, c) => sum + c.amount, 0);
  // Pelunasan (brief 17 Nov 2026) -- sisa tagihan termasuk denda, lihat
  // computeRemainingBalance() di formatters.ts.
  const remaining = computeRemainingBalance(data.totalPrice, totalFines, data.dpPaid, extraChargesTotal);
  // Perbaikan bug tampilan (koordinator 17 Nov 2026) -- "Total Tagihan"
  // SEKARANG SELALU termasuk denda (data.totalPrice tetap sewa+barang
  // jual yang dipercaya apa adanya, tidak dihitung ulang di sini). Biaya
  // Lain (087) ikut ditambahkan, sama seperti denda.
  const totalTagihan = data.totalPrice + totalFines + extraChargesTotal;

  const lines: ThermalLine[] = [];
  const textLines: string[] = [];

  const addText = (text: string, opts: { bold?: boolean; align?: 'left' | 'center' | 'right'; doubleHeight?: boolean } = {}) => {
    const wrapped = opts.align === 'center' ? [sanitizeAscii(text)] : wrapText(text, width);
    for (const t of wrapped) {
      lines.push({ kind: 'text', text: t, bold: opts.bold, align: opts.align, doubleHeight: opts.doubleHeight });
      textLines.push(opts.align === 'center' ? centered(t, width) : t);
    }
  };
  const addRule = () => {
    lines.push({ kind: 'rule', width });
    textLines.push('-'.repeat(width));
  };
  const addPriceRow = (label: string, value: string) => {
    for (const row of priceRow(label, value, width)) {
      lines.push({ kind: 'text', text: row });
      textLines.push(row);
    }
  };
  const addBlank = () => {
    lines.push({ kind: 'text', text: '' });
    textLines.push('');
  };

  if (logoRaster) {
    lines.push({ kind: 'raster', widthBytes: logoRaster.widthBytes, heightPx: logoRaster.heightPx, data: logoRaster.data });
    // Tanpa entri textLines -- pratinjau ASCII tidak bisa menampilkan
    // gambar, jalur browser pakai <img> terpisah (lihat thermalPrint.ts).
  }
  if (data.isReprint) {
    addText(`SALINAN - dicetak ulang ${formatDateIndo(data.reprintedAt ?? '')}`, { bold: true, align: 'center' });
  }
  addText(data.businessName.toUpperCase(), { bold: true, align: 'center', doubleHeight: true });
  if (data.businessAddress) addText(data.businessAddress, { align: 'center' });
  if (data.businessPhone) addText(`WA: ${data.businessPhone}`, { align: 'center' });
  addText('Nota Sewa Alat Outdoor', { align: 'center' });
  addRule();
  addText(`Kode: ${data.bookingNumber}`);
  if (data.createdAt) addText(`Dicatat: ${formatSaleReceiptDateTime(data.createdAt, data.timezone)}`);
  addText(`Penyewa: ${data.customerName}`);
  if (data.customerPhone) addText(`WA: ${data.customerPhone}`);
  addText(`Mulai Sewa: ${formatDateIndo(data.startDate)}`);
  const pickedUpEarlyLine = formatPickedUpEarlyLine(data.startDate, data.pickedUpAt, data.timezone);
  if (pickedUpEarlyLine) addText(pickedUpEarlyLine);
  addText(`Kembali: ${formatDateIndo(data.endDate)} (${formatRentalDuration(days, data.durationLabelStyle ?? null, data.rentalDayMode)})`);
  if (data.returnDeadlineTime) {
    const dueDate =
      data.returnDeadlineNextDay || data.returnDeadlineTime === '00:00' ? addDaysStr(data.endDate, 1) : data.endDate;
    addText(`Plg lambat: ${formatDateIndo(dueDate)}, ${data.returnDeadlineTime}`);
  }
  addRule();

  for (const group of groupReceiptItemsByBundle(data.items)) {
    if (group.bundleName) {
      addText(`Paket ${group.bundleName}${group.bundleQuantity && group.bundleQuantity > 1 ? ` x${group.bundleQuantity}` : ''}`, {
        bold: true,
      });
      for (const item of group.items) {
        const subtotal = item.subtotal ?? item.price_per_day * item.quantity * days;
        const detail = formatItemDetails(item.variant, item.size, item.color);
        const label = detail ? `  - ${item.name} (${detail}) (${item.quantity}x)` : `  - ${item.name} (${item.quantity}x)`;
        addPriceRow(label, formatIDR(subtotal));
      }
    } else {
      for (const item of group.items) {
        const subtotal = item.subtotal ?? item.price_per_day * item.quantity * days;
        const detail = formatItemDetails(item.variant, item.size, item.color);
        const label = detail ? `${item.name} (${detail}) (${item.quantity}x)` : `${item.name} (${item.quantity}x)`;
        addPriceRow(label, formatIDR(subtotal));
      }
    }
  }
  addRule();

  // Barang Jual (habis pakai), v1 (brief 16 Nov 2026) -- bagian terpisah
  // dari alat sewa, flat (tidak tergantung jumlah hari). Rental tanpa
  // barang jual (data.saleItems kosong) menghasilkan struk PERSIS
  // seperti sebelum fitur ini ada (regresi aman).
  const rentalSubtotal = data.items.reduce(
    (sum, i) => sum + (i.subtotal ?? i.price_per_day * i.quantity * days),
    0,
  );
  if (data.saleItems.length > 0) {
    addText('BARANG JUAL', { bold: true });
    for (const s of data.saleItems) {
      addPriceRow(`${s.name} (${s.quantity}x)`, formatIDR(s.subtotal));
    }
    addRule();
  }

  // Catatan Transaksi (migration 095) -- kosong = tidak ada baris sama
  // sekali (regresi). Dipecah per baris baru (textarea boleh multi-baris)
  // supaya wrapText tidak menerima '\n' mentah.
  const noteText = data.note?.trim();
  if (noteText) {
    const noteLines = noteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    noteLines.forEach((l, i) => addText(i === 0 ? `Catatan: ${l}` : l));
    addRule();
  }

  // Rincian Denda (koordinator 17 Nov 2026: dipindah ke SEBELUM Total
  // Tagihan, sebelumnya muncul setelah Jaminan Sewa di bagian bawah --
  // isi/itemisasinya TIDAK berubah, cuma posisinya, supaya "Total
  // Tagihan" di bawahnya sudah mencerminkan semua denda).
  if (data.fines.length > 0) {
    addText('RINCIAN DENDA', { bold: true });
    for (const f of data.fines) {
      const label = `${fineLabel(f.type)}${f.item_name ? ` (${f.item_name})` : ''}${f.description ? ` - ${f.description}` : ''}`;
      addPriceRow(label, formatIDR(f.amount));
    }
    addPriceRow('Total Denda', formatIDR(totalFines));
    addRule();
  }

  addPriceRow('Total Sewa', formatIDR(rentalSubtotal));
  if (data.discountAmount && data.discountAmount > 0) {
    addPriceRow(`Diskon ${data.discountTypeName ?? ''} ${data.discountPercent ?? 0}%`, `-${formatIDR(data.discountAmount)}`);
  }
  if (data.voucherDiscountAmount && data.voucherDiscountAmount > 0) {
    addPriceRow('Voucher Setia', `-${formatIDR(data.voucherDiscountAmount)}`);
  }
  if (data.manualDiscountAmount && data.manualDiscountAmount > 0) {
    addPriceRow('Potongan', `-${formatIDR(data.manualDiscountAmount)}`);
  }
  if (data.saleItems.length > 0) {
    addPriceRow('Total Barang Jual', formatIDR(data.saleItems.reduce((sum, s) => sum + s.subtotal, 0)));
  }
  for (const c of extraCharges) {
    addPriceRow(`Biaya Lain (${c.name})`, formatIDR(c.amount));
  }
  addPriceRow('Total Tagihan', formatIDR(totalTagihan));
  // Perbaikan bug tampilan (koordinator 17 Nov 2026): "DP Terbayar" diganti
  // "Total Dibayar" -- baris ini SELALU total SEMUA pembayaran (dp_paid),
  // bukan cuma DP awal, meski riwayat pembayaran di bawahnya tetap
  // memberi label "DP" untuk baris pertama.
  addPriceRow('Total Dibayar', formatIDR(data.dpPaid));
  if ((data.payments ?? []).length > 0) {
    addRule();
    addText('RIWAYAT PEMBAYARAN', { bold: true });
    for (const p of data.payments ?? []) {
      const label = `${formatDateIndo(toDateStrInTz(p.paidAt, data.timezone))} ${PAYMENT_KIND_LABEL[p.kind] ?? p.kind}${p.method ? ` (${PAYMENT_METHOD_LABEL[p.method] ?? p.method})` : ''}`;
      addPriceRow(label, formatIDR(p.amount));
    }
  }
  if (remaining > 0) {
    addPriceRow('Sisa Tagihan', formatIDR(remaining));
  } else if (remaining < 0) {
    addPriceRow('Lebih Bayar', formatIDR(Math.abs(remaining)));
  } else {
    addText('LUNAS', { bold: true });
  }

  if (data.depositType) {
    addRule();
    addText('JAMINAN SEWA', { bold: true });
    addText(`Tipe: ${depositLabel(data.depositType)}`);
    if (data.depositType === 'uang' && data.depositAmount && data.depositAmount > 0) {
      addPriceRow('Jumlah', formatIDR(data.depositAmount));
    }
    if (data.depositNote) addText(`Catatan: ${data.depositNote}`);
    const statusText =
      data.depositStatus === 'dikembalikan'
        ? 'Sudah Dikembalikan'
        : data.status === 'dipesan'
          ? 'Akan Diminta Saat Ambil'
          : 'Ditahan di Kasir';
    addText(`Status: ${statusText}`);
  }

  addRule();
  addText(`Status: ${data.status === 'dipesan' ? 'Siap Diambil' : data.status.toUpperCase()}`, { align: 'center' });
  addBlank();
  addText(`Terima kasih - ${data.businessName}`, { align: 'center' });

  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104) --
  // PALING BAWAH, kosong = tidak ada baris tambahan (regresi). Dipecah
  // per baris baru dulu (pola sama Catatan Transaksi di atas -- baris
  // baru yang diketik owner DIPERTAHANKAN), lalu addText() TANPA
  // align:'center' supaya tiap baris ikut dibungkus ulang ke lebar kolom
  // (32/58mm atau 48/80mm) lewat wrapText() kalau lebih panjang dari itu
  // -- align:'center' di addText() SENGAJA tidak membungkus sama sekali
  // (dipakai untuk baris pendek seperti nama/alamat usaha), jadi tidak
  // cocok untuk catatan bebas yang bisa panjang.
  const footerNoteText = data.receiptFooterNote?.trim();
  if (footerNoteText) {
    addBlank();
    footerNoteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .forEach((l) => addText(l));
  }

  return { lines, textLines };
}

// Jual Cepat (brief 1 Des 2026) -- struk thermal TERPISAH dari sewa
// (judul "NOTA PENJUALAN", tanpa tanggal sewa/jaminan/denda sama
// sekali), tapi memakai mesin ESC/POS yang SAMA (ThermalLine/priceRow/
// wrapText/sanitizeAscii di atas, tidak diduplikasi).
export function buildThermalSaleReceiptDoc(
  data: SaleReceiptData,
  paperWidth: PaperWidth,
  logoRaster?: LogoRaster | null,
): ThermalReceiptDoc {
  const width = columnsForPaperWidth(paperWidth);
  const lines: ThermalLine[] = [];
  const textLines: string[] = [];

  const addText = (text: string, opts: { bold?: boolean; align?: 'left' | 'center' | 'right'; doubleHeight?: boolean } = {}) => {
    const wrapped = opts.align === 'center' ? [sanitizeAscii(text)] : wrapText(text, width);
    for (const t of wrapped) {
      lines.push({ kind: 'text', text: t, bold: opts.bold, align: opts.align, doubleHeight: opts.doubleHeight });
      textLines.push(opts.align === 'center' ? centered(t, width) : t);
    }
  };
  const addRule = () => {
    lines.push({ kind: 'rule', width });
    textLines.push('-'.repeat(width));
  };
  const addPriceRow = (label: string, value: string) => {
    for (const row of priceRow(label, value, width)) {
      lines.push({ kind: 'text', text: row });
      textLines.push(row);
    }
  };

  if (logoRaster) {
    lines.push({ kind: 'raster', widthBytes: logoRaster.widthBytes, heightPx: logoRaster.heightPx, data: logoRaster.data });
  }
  if (data.isReprint) {
    addText(`SALINAN - dicetak ulang ${formatDateIndo(data.reprintedAt ?? '')}`, { bold: true, align: 'center' });
  }
  addText(data.businessName.toUpperCase(), { bold: true, align: 'center', doubleHeight: true });
  if (data.businessAddress) addText(data.businessAddress, { align: 'center' });
  if (data.businessPhone) addText(`WA: ${data.businessPhone}`, { align: 'center' });
  addText(data.serviceOrder ? 'Tanda Terima Jasa' : 'Nota Penjualan', { align: 'center' });
  addRule();
  addText(`No: ${data.saleNumber}`);
  addText(`Pembeli: ${data.customerName || 'Pembeli umum'}`);
  if (data.customerPhone) addText(`WA: ${data.customerPhone}`);
  addText(`Tanggal: ${formatSaleReceiptDateTime(data.createdAt, data.timezone)}`);
  addRule();

  for (const line of data.lines) {
    addPriceRow(`${line.name} (${line.quantity}x)`, formatIDR(line.subtotal));
  }
  addRule();

  if (data.serviceOrder) {
    addText(`Janji selesai: ${formatDateIndo(data.serviceOrder.dueDate)}${data.serviceOrder.dueTime ? ` ${data.serviceOrder.dueTime}` : ''}`);
    if (data.serviceOrder.itemNote) addText(`Catatan: ${data.serviceOrder.itemNote}`);
    addRule();
  }

  if (data.manualDiscountAmount && data.manualDiscountAmount > 0) {
    addPriceRow('Potongan', `-${formatIDR(data.manualDiscountAmount)}`);
  }
  addPriceRow('Cara Bayar', saleReceiptPaymentLabel(data));
  addPriceRow('TOTAL', formatIDR(data.totalPrice));
  if (data.status === 'dibatalkan') {
    addText('PENJUALAN INI SUDAH DIBATALKAN', { bold: true, align: 'center' });
  }

  addRule();
  addText(`Terima kasih - ${data.businessName}`, { align: 'center' });

  // Catatan di bawah struk (brief D#23, 2 Jan 2027, migration 104) --
  // berlaku juga untuk Jual Cepat/Tanda Terima Jasa, pola PERSIS
  // buildThermalReceiptDoc di atas (addText TANPA align:'center' supaya
  // tiap baris ikut dibungkus ulang lewat wrapText()).
  const footerNoteText = data.receiptFooterNote?.trim();
  if (footerNoteText) {
    lines.push({ kind: 'text', text: '' });
    textLines.push('');
    footerNoteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .forEach((l) => addText(l));
  }

  return { lines, textLines };
}

export function buildThermalTestReceipt(businessName: string, paperWidth: PaperWidth, dateLabel: string): ThermalReceiptDoc {
  const width = columnsForPaperWidth(paperWidth);
  const lines: ThermalLine[] = [
    { kind: 'text', text: sanitizeAscii(businessName.toUpperCase()), bold: true, align: 'center', doubleHeight: true },
    { kind: 'rule', width },
    { kind: 'text', text: 'Printer siap dipakai OK', align: 'center' },
    { kind: 'text', text: dateLabel, align: 'center' },
    { kind: 'text', text: 'Sewalog', align: 'center' },
  ];
  const textLines = [
    centered(businessName.toUpperCase(), width),
    '-'.repeat(width),
    centered('Printer siap dipakai OK', width),
    centered(dateLabel, width),
    centered('Sewalog', width),
  ];
  return { lines, textLines };
}
