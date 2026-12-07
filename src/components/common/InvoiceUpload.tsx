import { useRef, useState } from 'react';
import { Paperclip, Upload, X, Eye, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, type PurchaseDoc, type SupplierInvoice } from '@/lib/api';
import { cn } from '@/lib/utils';

const readAsDataUrl = (f: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error('No se pudo leer el archivo')); r.readAsDataURL(f); });

/** Las fotos del celular se achican (máx. 2000 px, JPEG) para que suban rápido y pesen poco. */
async function shrinkPhoto(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1_200_000) return readAsDataUrl(file);
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch { return readAsDataUrl(file); }
}

/** Botón para adjuntar la factura de un gasto o una compra. Si es la factura electrónica (.zip / .xml), devuelve sus datos leídos. */
export const InvoiceUpload = ({ doc, onChange, className }: {
  doc: Pick<PurchaseDoc, 'id' | 'filename'> | null; onChange: (doc: PurchaseDoc | null, invoice: SupplierInvoice | null) => void; className?: string;
}) => {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const data = await shrinkPhoto(file);
      const r = await api.uploadPurchaseDoc(file.name, data);
      onChange(r.doc, r.invoice);
      if (r.invoice) toast.success(`Factura ${r.invoice.number} leída: ${r.invoice.lines.length} producto(s)`);
    } catch (e: any) { toast.error(e.message || 'No se pudo subir la factura'); }
    setBusy(false);
    if (ref.current) ref.current.value = '';
  };
  const open = () => doc && api.openPurchaseDoc(doc.id).catch(e => toast.error(e.message));
  return (
    <div className={className} data-invoice-upload>
      <input ref={ref} type="file" accept=".pdf,.zip,.xml,.jpg,.jpeg,.png,.webp,image/*,application/pdf" className="hidden" onChange={e => pick(e.target.files?.[0])} data-invoice-file />
      {doc ? (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-brand-card px-3 py-2 text-xs" data-invoice-attached>
          <Paperclip size={14} className="text-brand-primary shrink-0" />
          <span className="font-semibold truncate flex-1" title={doc.filename}>{doc.filename}</span>
          <button type="button" onClick={open} className="flex items-center gap-1 font-semibold text-brand-primary" data-invoice-view><Eye size={13} /> Ver</button>
          <button type="button" onClick={() => onChange(null, null)} className="text-muted-foreground" title="Quitar la factura" data-invoice-remove><X size={14} /></button>
        </div>
      ) : (
        <button type="button" onClick={() => ref.current?.click()} disabled={busy}
          className={cn('w-full rounded-xl border-2 border-dashed border-border px-3 py-2.5 text-xs text-left flex items-center gap-2.5 hover:border-brand-primary/60 transition-colors', busy && 'opacity-60')} data-invoice-pick>
          {busy ? <Loader2 size={16} className="animate-spin text-brand-primary shrink-0" /> : <Upload size={16} className="text-brand-primary shrink-0" />}
          <span>
            <b className="block text-brand-dark">{busy ? 'Subiendo la factura…' : 'Subir la factura'}</b>
            <span className="text-muted-foreground">PDF o foto. Si es factura electrónica, sube el .zip que llega al correo y se llenan los datos solos.</span>
          </span>
        </button>
      )}
    </div>
  );
};
