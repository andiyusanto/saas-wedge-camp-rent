import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Send, Settings2, Share2, X } from 'lucide-react';
import { ModalBackdrop, ModalPanel } from './ModalShell';
import type { SaleReceiptData } from '../utils/formatters';
import {
  formatIDR,
  formatDateIndo,
  formatSaleReceiptDateTime,
  saleReceiptPaymentLabel,
  generateSaleWhatsAppReceipt,
  getWhatsAppShareUrl,
} from '../utils/formatters';
import { usePrinterSettings } from '../hooks/usePrinterSettings';
import { buildThermalSaleReceiptDoc } from '../utils/thermalReceipt';
import { printThermalReceipt, isIosStandalone } from '../utils/thermalPrint';
import { renderSaleNotaImageCanvas, fetchLogoAsDataUrl } from '../utils/notaImage';
import { loadLogoRaster } from '../utils/thermalLogo';
import { PrinterSetupWizard } from './PrinterSetupWizard';

// Jual Cepat (brief 1 Des 2026) -- Nota untuk penjualan TANPA sewa alat.
// Komponen TERPISAH dari InvoiceModal.tsx (bukan reuse, sesuai rencana
// yang disetujui koordinator -- SaleReceiptData punya field yang jauh
// lebih sedikit), TAPI WAJIB memakai pola cetak YANG SAMA (koreksi
// koordinator poin 4): portal ke document.body dengan id yang SUDAH
// dikecualikan di CSS @media print global (index.css) -- #print-
// invoice-root dan #print-thermal-root (lewat printThermalReceipt) --
// BUKAN id baru, supaya tidak perlu menambah pengecualian CSS apa pun.
export function SaleInvoiceModal({
  isOpen,
  onClose,
  data,
}: {
  isOpen: boolean;
  onClose: () => void;
  data: SaleReceiptData | null;
}) {
  const { settings, saveSettings } = usePrinterSettings();
  const [wizardOpen, setWizardOpen] = useState(false);
  const [shareBlob, setShareBlob] = useState<Blob | null>(null);
  // Logo di struk thermal (brief 2 Jan 2027) -- pola sama InvoiceModal.tsx.
  const [thermalLogoDataUrl, setThermalLogoDataUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setThermalLogoDataUrl(null);
    if (data?.businessLogoUrl) {
      fetchLogoAsDataUrl(data.businessLogoUrl).then((url) => {
        if (!cancelled) setThermalLogoDataUrl(url);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [data?.businessLogoUrl]);

  useEffect(() => {
    if (!data) {
      setShareBlob(null);
      return;
    }
    let cancelled = false;
    setShareBlob(null);
    (async () => {
      const logoDataUrl = data.businessLogoUrl ? await fetchLogoAsDataUrl(data.businessLogoUrl) : null;
      if (cancelled) return;
      const canvas = await renderSaleNotaImageCanvas(data, logoDataUrl);
      canvas.toBlob((blob) => {
        if (!cancelled) setShareBlob(blob);
      }, 'image/png');
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.saleNumber, data?.isReprint, data?.businessLogoUrl]);

  if (!isOpen || !data) return null;

  async function handleShareNota() {
    if (!shareBlob || !data) return;
    const file = new File([shareBlob], `Nota-${data.saleNumber}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `Nota ${data.saleNumber}` });
      } catch {
        // Dibatalkan/gagal -- diamkan, pola sama InvoiceModal.tsx.
      }
      return;
    }
    const url = URL.createObjectURL(shareBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Nota-${data.saleNumber}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleShareWA() {
    if (!data?.customerPhone) return;
    window.open(getWhatsAppShareUrl(data.customerPhone, generateSaleWhatsAppReceipt(data)), '_blank');
  }

  async function handlePrintThermal() {
    if (!data) return;
    if (!settings || settings.connection === 'none') {
      setWizardOpen(true);
      return;
    }
    const logoRaster = settings.printLogo && thermalLogoDataUrl ? await loadLogoRaster(thermalLogoDataUrl, settings.paperWidth) : null;
    const doc = buildThermalSaleReceiptDoc(data, settings.paperWidth, logoRaster);
    await printThermalReceipt(
      doc,
      settings.paperWidth,
      settings.connection === 'bluetooth' ? 'bluetooth' : 'usb',
      settings.printLogo ? thermalLogoDataUrl : null,
    );
  }

  const notaBody = (
    <>
      {data.isReprint && (
        <p className="text-center font-bold text-[#A65C2A] mb-2">
          SALINAN — dicetak ulang {formatDateIndo(data.reprintedAt ?? '')}
        </p>
      )}
      <div className="text-center mb-4">
        {data.businessLogoUrl && (
          <img src={data.businessLogoUrl} alt="" className="h-14 w-14 object-contain mx-auto mb-2" />
        )}
        <h3 className="font-bold text-lg">{data.businessName}</h3>
        <p className="text-xs text-[#6E6853]">{data.serviceOrder ? 'Tanda Terima Jasa' : 'Nota Penjualan'}</p>
        {data.businessAddress && <p className="text-xs text-[#6E6853]">{data.businessAddress}</p>}
      </div>
      <div className="flex justify-between text-xs mb-3 pb-3 border-b border-[#DBD5C1]">
        <div>
          <p className="font-bold">{data.customerName || 'Pembeli umum'}</p>
          {data.customerPhone && <p>{data.customerPhone}</p>}
        </div>
        <div className="text-right">
          <p className="font-bold">{data.saleNumber}</p>
          <p>{formatSaleReceiptDateTime(data.createdAt, data.timezone)}</p>
        </div>
      </div>
      <div className="space-y-1 text-xs mb-3 pb-3 border-b border-[#DBD5C1]">
        {data.lines.map((l, i) => (
          <div key={i} className="flex justify-between">
            <span>
              {l.name} ({l.quantity}x)
            </span>
            <span>{formatIDR(l.subtotal)}</span>
          </div>
        ))}
      </div>
      {data.serviceOrder && (
        <div className="space-y-1 text-xs mb-3 pb-3 border-b border-[#DBD5C1]">
          <div className="flex justify-between">
            <span className="text-[#6E6853]">Janji selesai</span>
            <span className="font-semibold">
              {formatDateIndo(data.serviceOrder.dueDate)}
              {data.serviceOrder.dueTime ? ` ${data.serviceOrder.dueTime}` : ''}
            </span>
          </div>
          {data.serviceOrder.itemNote && (
            <div className="flex justify-between gap-2">
              <span className="text-[#6E6853] shrink-0">Catatan</span>
              <span className="text-right">{data.serviceOrder.itemNote}</span>
            </div>
          )}
        </div>
      )}
      <div className="space-y-1 text-sm">
        {!!data.manualDiscountAmount && data.manualDiscountAmount > 0 && (
          <div className="flex justify-between text-xs text-[#A65C2A]">
            <span>Potongan</span>
            <span>-{formatIDR(data.manualDiscountAmount)}</span>
          </div>
        )}
        <div className="flex justify-between text-xs text-[#6E6853]">
          <span>Cara Bayar</span>
          <span>{saleReceiptPaymentLabel(data)}</span>
        </div>
        <div className="flex justify-between font-bold text-[#2B4739]">
          <span>TOTAL</span>
          <span>{formatIDR(data.totalPrice)}</span>
        </div>
        {data.status === 'dibatalkan' && (
          <p className="text-center font-bold text-[#A8412E] mt-2">PENJUALAN INI SUDAH DIBATALKAN</p>
        )}
      </div>
      <p className="text-center text-[10px] text-[#6E6853] mt-6 pt-3 border-t border-[#DBD5C1]">
        Terima kasih — {data.businessName}.
      </p>
      {data.receiptFooterNote?.trim() && (
        <p className="text-center text-[10px] text-[#6E6853] mt-2 whitespace-pre-line">
          {data.receiptFooterNote.trim()}
        </p>
      )}
    </>
  );

  return (
    <ModalBackdrop>
      <ModalPanel className="bg-white w-full max-w-lg rounded-2xl border border-[#DBD5C1] shadow-xl overflow-hidden my-auto max-h-[92vh] flex flex-col print:max-h-none print:shadow-none print:border-0 print:rounded-none">
        <div className="bg-[#2B4739] px-5 py-4 text-white flex items-center justify-between shrink-0 print:hidden">
          <h2 className="text-lg font-bold">Nota Penjualan</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div id="nota-preview" className="p-6 overflow-y-auto text-sm text-[#26302B]">
          {notaBody}
        </div>

        {createPortal(
          <div id="print-invoice-root" className="hidden print:block p-6 text-sm text-[#26302B]">
            {notaBody}
          </div>,
          document.body,
        )}

        <div className="p-4 border-t border-[#DBD5C1] shrink-0 print:hidden space-y-2">
          {isIosStandalone() && (
            <p className="text-[11px] text-[#A65C2A] font-semibold text-center">
              Di iPhone, gunakan Bagikan Nota untuk kirim ke pelanggan.
            </p>
          )}
          {data.customerPhone && (
            <button
              onClick={handleShareWA}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-md transition"
            >
              <Send className="w-4 h-4 text-[#A65C2A]" />
              Kirim Struk WA
            </button>
          )}
          <button
            onClick={handleShareNota}
            disabled={!shareBlob}
            className={
              isIosStandalone()
                ? 'w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-md transition disabled:opacity-50'
                : 'w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#A65C2A] text-[#A65C2A] font-bold text-sm transition disabled:opacity-50'
            }
          >
            <Share2 className="w-4 h-4" />
            Bagikan Nota
          </button>
          <div className="flex gap-2">
            <button
              onClick={() => window.print()}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#2B4739] text-[#2B4739] font-bold text-sm transition"
            >
              <Printer className="w-4 h-4" />
              Nota / PDF
            </button>
            <button
              onClick={handlePrintThermal}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2B4739] hover:bg-[#1E3429] text-white font-bold text-sm shadow-md transition"
            >
              <Printer className="w-4 h-4" />
              Cetak Struk
            </button>
          </div>
          <button
            onClick={() => setWizardOpen(true)}
            className="w-full text-center text-xs text-[#6E6853] flex items-center justify-center gap-1"
          >
            <Settings2 className="w-3 h-3" />
            Printer: {settings
              ? settings.connection === 'none'
                ? 'Belum ada printer'
                : `${settings.connection === 'bluetooth' ? 'Bluetooth' : 'USB'} · ${settings.paperWidth}mm`
              : 'Belum diatur'} · Ubah
          </button>
        </div>
      </ModalPanel>

      <PrinterSetupWizard
        isOpen={wizardOpen}
        onClose={() => setWizardOpen(false)}
        businessName={data.businessName}
        logoUrl={data.businessLogoUrl ?? null}
        onSaved={(next) => {
          saveSettings(next);
          setWizardOpen(false);
        }}
      />
    </ModalBackdrop>
  );
}
