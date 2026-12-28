import { Fragment, useEffect, useMemo, useState } from 'react';
import { BookMarked, Plus, Search, ChevronDown, ChevronRight, Download, Ban, RefreshCw, Trash2, Info, UserRound, Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { formatPrice, getColombiaTodayStr } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Chip, Modal, INPUT, LABEL, fmtDate } from '@/components/common/Primitives';
import { downloadXlsx } from '@/lib/xlsx';
import { NiceSelect } from '@/components/ui/nice-select';
import { AccountPicker, useMovementAccounts } from '@/components/finance/AccountPicker';
import { expenseNumber, printDocument, escHtml, docLogo } from '@/lib/printDoc';
import { useStore } from '@/store/useStore';

const monthStart = () => `${getColombiaTodayStr().slice(0, 7)}-01`;
const SOURCES: Array<[string, string]> = [['', 'Todos'], ['sale', 'Ventas'], ['payment_in', 'Recibos de caja'], ['expense', 'Compras y gastos'], ['payment_out', 'Egresos'], ['payroll', 'Nómina'], ['advance', 'Anticipos'], ['loan', 'Préstamos a empleados'], ['tip_in', 'Propinas recibidas'], ['tip_payout', 'Pagos de propinas'], ['shift', 'Cierres de caja'], ['cash', 'Movimientos de caja'],
  ['manual', 'Notas contables'], ['note_cp', 'Notas crédito de proveedor'], ['note_dp', 'Notas débito de proveedor'], ['note_cc', 'Notas crédito a cliente'], ['note_dc', 'Notas débito a cliente']];
/** Comprobantes que se registran a mano (se pueden anular aquí). */
const HAND = ['manual', 'note_cp', 'note_dp', 'note_cc', 'note_dc'];

interface Line { id?: number; account: string; accountName?: string; debit: number; credit: number; thirdDoc?: string; thirdName?: string; description?: string; docRef?: string; ownThird?: boolean }
interface Entry { id: number; number: string; date: string; source: string; sourceLabel: string; sourceId: number | null; description: string; status: 'posted' | 'void'; voidReason?: string; createdBy?: string; lines: Line[]; total: number;
  applied?: { expenseId: number; number: number | null; invoice: string; amount: number } | null }

/** Comprobante imprimible (hoja carta) de cualquier asiento: nota contable, nota crédito/débito, venta, gasto… */
function printEntry(e: Entry) {
  const st = useStore.getState();
  const thirds = [...new Set(e.lines.filter(l => l.thirdName || l.thirdDoc).map(l => `${l.thirdName || ''}${l.thirdDoc ? ` (${l.thirdDoc})` : ''}`))];
  const deb = e.lines.reduce((a, l) => a + (l.debit || 0), 0), cred = e.lines.reduce((a, l) => a + (l.credit || 0), 0);
  const html = `
    <div class="head">
      <div class="brand">${docLogo(st.branding)}<div><h1>${escHtml(st.businessName)}</h1><div class="muted">${st.businessNit ? 'NIT ' + escHtml(st.businessNit) : ''}</div></div></div>
      <div class="num"><div class="lbl">${escHtml(e.sourceLabel)}</div><div class="big">${escHtml(e.number)}</div><div class="muted">Fecha ${fmtDate(e.date)}</div></div>
    </div>
    ${e.status === 'void' ? `<div class="void">ANULADO${e.voidReason ? ' · ' + escHtml(e.voidReason) : ''}</div>` : ''}
    <div class="grid">
      <div class="box"><div class="lbl">Concepto</div><b>${escHtml(e.description)}</b>${e.applied ? `<br>Aplicada al gasto N.º ${expenseNumber(e.applied.number)}${e.applied.invoice ? ' (factura ' + escHtml(e.applied.invoice) + ')' : ''} por ${formatPrice(e.applied.amount)}` : ''}</div>
      <div class="box"><div class="lbl">Tercero</div>${thirds.length ? thirds.map(escHtml).join('<br>') : '—'}</div>
    </div>
    <table><thead><tr><th>Cuenta</th><th>Nombre</th><th>Tercero</th><th>Detalle</th><th class="r">Débito</th><th class="r">Crédito</th></tr></thead><tbody>
      ${e.lines.map(l => `<tr><td>${escHtml(l.account)}</td><td>${escHtml(l.accountName || '')}</td><td>${escHtml(l.thirdName || '')}</td><td>${escHtml(l.description || '')}${l.docRef ? ' · ' + escHtml(l.docRef) : ''}</td><td class="r">${l.debit ? formatPrice(l.debit) : ''}</td><td class="r">${l.credit ? formatPrice(l.credit) : ''}</td></tr>`).join('')}
      <tr class="tot"><td colspan="4">Sumas iguales</td><td class="r">${formatPrice(deb)}</td><td class="r">${formatPrice(cred)}</td></tr>
    </tbody></table>
    <div class="sign"><div>Elaboró: ${escHtml(e.createdBy || '')}</div><div>Revisó / aprobó</div></div>
    <div class="foot">Comprobante generado por el POS · ${escHtml(st.businessName)}</div>`;
  printDocument(html, e.number);
}

/** Libro diario: asientos automáticos (ventas, compras, pagos, nómina, caja) y comprobantes de contabilidad manuales. */
const JournalTab = () => {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(getColombiaTodayStr());
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('posted');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [showNew, setShowNew] = useState(false);
  const [voiding, setVoiding] = useState<Entry | null>(null);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);

  const load = () => {
    setLoading(true);
    api.getJournal({ from, to, source, status, search, limit: 500 }).then(r => setEntries(r.entries)).catch(e => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(load, [from, to, source, status, search]);

  const totals = useMemo(() => entries.filter(e => e.status === 'posted').reduce((a, e) => a + e.total, 0), [entries]);
  const sync = async () => { setSyncing(true); try { const r = await api.syncLedger(); if (r.errors?.length) setError(r.errors.join(' · ')); load(); } catch (e: any) { setError(e.message); } setSyncing(false); };
  const exportXlsx = () => downloadXlsx(`libro_diario_${from}_${to}`, [
    { name: 'Libro diario', headers: ['Comprobante', 'Fecha', 'Tipo', 'Descripción', 'Cuenta', 'Nombre cuenta', 'Tercero', 'Nombre tercero', 'Detalle', 'Débito', 'Crédito', 'Estado'],
      rows: entries.flatMap(e => e.lines.map(l => [e.number, e.date, e.sourceLabel, e.description, l.account, l.accountName || '', l.thirdDoc || '', l.thirdName || '', l.description || '', l.debit || 0, l.credit || 0, e.status === 'void' ? 'Anulado' : 'Vigente'])), widths: [12, 11, 18, 40, 10, 32, 14, 28, 30, 14, 14, 10] },
  ]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div><label className={LABEL}>Desde</label><input type="date" value={from} onChange={e => setFrom(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')} /></div>
        <div><label className={LABEL}>Hasta</label><input type="date" value={to} onChange={e => setTo(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')} /></div>
        <div><label className={LABEL}>Tipo</label><NiceSelect value={source} onChange={e => setSource(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NiceSelect></div>
        <div><label className={LABEL}>Estado</label><NiceSelect value={status} onChange={e => setStatus(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')}><option value="posted">Vigentes</option><option value="void">Anulados</option><option value="all">Todos</option></NiceSelect></div>
        <div className="flex-1 min-w-[160px]"><label className={LABEL}>Buscar</label><div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Número, descripción o # de documento" className={cn(INPUT, 'py-1.5 text-xs pl-8')} /></div></div>
        <button onClick={sync} disabled={syncing} className="px-3 py-2 rounded-lg border border-border text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40" title="Contabiliza los documentos que falten"><RefreshCw size={13} className={syncing ? 'animate-spin' : ''} /> Actualizar</button>
        <button onClick={exportXlsx} className="px-3 py-2 rounded-lg border border-border text-xs font-semibold flex items-center gap-1.5"><Download size={13} /> Excel</button>
        <button onClick={() => setShowNew(true)} data-new-voucher className="px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab"><Plus size={14} /> Nota contable / crédito / débito</button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-brand-card">
          <p className="text-xs text-muted-foreground flex items-center gap-1"><BookMarked size={13} /> {entries.length} asiento(s) · clic en una fila para ver el detalle</p>
          <p className="text-sm font-bold text-brand-dark">Movimiento: {formatPrice(totals)}</p>
        </div>
        {loading ? <p className="p-4 text-xs text-muted-foreground">Cargando...</p> : entries.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">No hay asientos en este rango.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead><tr className="text-muted-foreground bg-muted/30"><th className="px-3 py-2 text-left font-semibold">Comprobante</th><th className="px-3 py-2 text-left font-semibold">Fecha</th><th className="px-3 py-2 text-left font-semibold">Tipo</th><th className="px-3 py-2 text-left font-semibold">Descripción</th><th className="px-3 py-2 text-right font-semibold">Valor</th><th className="px-3 py-2 font-semibold">Estado</th><th /></tr></thead>
              <tbody>
                {entries.map(e => (
                  <Fragment key={e.id}>
                    <tr onClick={() => setOpen(o => ({ ...o, [e.id]: !o[e.id] }))} className={cn('border-t border-border cursor-pointer hover:bg-brand-button/5', e.status === 'void' && 'opacity-60')}>
                      <td className="px-3 py-1.5 font-mono whitespace-nowrap"><span className="inline-flex items-center gap-1">{open[e.id] ? <ChevronDown size={12} className="text-brand-primary" /> : <ChevronRight size={12} className="text-muted-foreground" />}{e.number}</span></td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{fmtDate(e.date)}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{e.sourceLabel}</td>
                      <td className="px-3 py-1.5">{e.description}{e.applied ? <span className="text-emerald-700" data-applied> · aplicada al gasto N.º {expenseNumber(e.applied.number)}{e.applied.invoice ? ` (fact. ${e.applied.invoice})` : ''} por {formatPrice(e.applied.amount)}</span> : ''}{e.status === 'void' && e.voidReason ? <span className="text-red-600"> · {e.voidReason}</span> : ''}</td>
                      <td className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">{formatPrice(e.total)}</td>
                      <td className="px-3 py-1.5 text-center"><span className={cn('px-2 py-0.5 rounded-full text-[10px] font-semibold', e.status === 'void' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-800')}>{e.status === 'void' ? 'Anulado' : 'Vigente'}</span></td>
                      <td className="px-2 py-1 text-right whitespace-nowrap"><button onClick={ev => { ev.stopPropagation(); printEntry(e); }} title="Imprimir comprobante" data-print-entry className="p-1 rounded text-muted-foreground hover:text-brand-primary"><Printer size={13} /></button>{HAND.includes(e.source) && e.status === 'posted' && <button onClick={ev => { ev.stopPropagation(); setVoiding(e); }} title="Anular" className="p-1 rounded text-muted-foreground hover:text-red-600"><Ban size={13} /></button>}</td>
                    </tr>
                    {open[e.id] && (
                      <tr className="bg-muted/20"><td colSpan={7} className="px-3 py-2">
                        <table className="w-full text-[11px] rounded-lg overflow-hidden border border-border bg-card">
                          <thead><tr className="text-muted-foreground"><th className="px-2 py-1 text-left font-semibold">Cuenta</th><th className="px-2 py-1 text-left font-semibold">Nombre</th><th className="px-2 py-1 text-left font-semibold">Tercero</th><th className="px-2 py-1 text-left font-semibold">Detalle</th><th className="px-2 py-1 text-right font-semibold">Débito</th><th className="px-2 py-1 text-right font-semibold">Crédito</th></tr></thead>
                          <tbody>
                            {e.lines.map((l, i) => (
                              <tr key={l.id || i} className="border-t border-border">
                                <td className="px-2 py-1 font-mono">{l.account}</td><td className="px-2 py-1">{l.accountName}</td>
                                <td className="px-2 py-1">{l.thirdName ? `${l.thirdName}${l.thirdDoc ? ` (${l.thirdDoc})` : ''}` : ''}</td>
                                <td className="px-2 py-1 text-muted-foreground">{l.description}{l.docRef ? ` · ${l.docRef}` : ''}</td>
                                <td className="px-2 py-1 text-right">{l.debit ? formatPrice(l.debit) : ''}</td><td className="px-2 py-1 text-right">{l.credit ? formatPrice(l.credit) : ''}</td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot><tr className="border-t border-border font-bold bg-brand-card"><td colSpan={4} className="px-2 py-1 text-[10px] text-muted-foreground">{e.createdBy ? `Registrado por ${e.createdBy}` : ''}</td><td className="px-2 py-1 text-right">{formatPrice(e.lines.reduce((a, l) => a + (l.debit || 0), 0))}</td><td className="px-2 py-1 text-right">{formatPrice(e.lines.reduce((a, l) => a + (l.credit || 0), 0))}</td></tr></tfoot>
                        </table>
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[10px] text-muted-foreground flex items-center gap-1"><Info size={11} /> Los asientos automáticos se anulan desde el documento que los originó (anular el pedido, eliminar el gasto o el abono). Si un documento se modifica, el asiento anterior queda anulado y se genera uno nuevo. Las notas contables, crédito y débito se anulan aquí.</p>
      {showNew && <ManualEntryModal onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); load(); }} />}
      {voiding && <VoidModal entry={voiding} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); load(); }} />}
    </div>
  );
};

const VoidModal = ({ entry, onClose, onDone }: { entry: Entry; onClose: () => void; onDone: () => void }) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const go = async () => { try { await api.voidJournalEntry(entry.id, reason); onDone(); } catch (e: any) { setError(e.message); } };
  return (
    <Modal title={`Anular ${entry.number}`} onClose={onClose}>
      <p className="text-xs text-muted-foreground">{entry.description}</p>
      <div><label className={LABEL}>Motivo</label><input value={reason} onChange={e => setReason(e.target.value)} className={INPUT} placeholder="Ej: error de digitación" /></div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={go} disabled={reason.trim().length < 3} className="w-full py-2.5 rounded-xl bg-red-600 text-white text-sm font-bold disabled:opacity-40">Anular comprobante</button>
    </Modal>
  );
};

const emptyLine = (account = ''): Line => ({ account, debit: 0, credit: 0, thirdDoc: '', thirdName: '', description: '' });

type VoucherType = 'manual' | 'note_cp' | 'note_dp' | 'note_cc' | 'note_dc';
const VOUCHERS: Array<{ key: VoucherType; label: string; hint: string; third: 'supplier' | 'customer' | null }> = [
  { key: 'manual', label: 'Nota contable', hint: 'Ajustes, reclasificaciones, depreciaciones, aportes de capital, saldos iniciales…', third: null },
  { key: 'note_cp', label: 'Nota crédito de proveedor', hint: 'El proveedor hace un descuento o recibe una devolución: baja lo que se le debe. Débito a proveedores, crédito a la cuenta del costo, gasto o inventario (y al IVA descontable si aplica).', third: 'supplier' },
  { key: 'note_dp', label: 'Nota débito de proveedor', hint: 'El proveedor cobra un valor adicional (fletes, intereses, ajuste de precio). Débito al costo o gasto, crédito a proveedores.', third: 'supplier' },
  { key: 'note_cc', label: 'Nota crédito a cliente', hint: 'Devolución o descuento a un cliente después de la venta. Débito a devoluciones en ventas (y al impuesto generado), crédito a clientes o a caja. Si la venta tuvo factura electrónica, la nota también debe emitirse ante la DIAN.', third: 'customer' },
  { key: 'note_dc', label: 'Nota débito a cliente', hint: 'Cobro adicional a un cliente (intereses, ajuste de precio). Débito a clientes, crédito al ingreso.', third: 'customer' },
];

/** Nota contable y notas crédito/débito de proveedor y de cliente (cada tipo con su numeración: M, NCP, NDP, NCC, NDC). */
const ManualEntryModal = ({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) => {
  const accounts = useMovementAccounts();
  const [type, setType] = useState<VoucherType>('manual');
  const [map, setMap] = useState<Record<string, string>>({});
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [payables, setPayables] = useState<any[]>([]);
  const [date, setDate] = useState(getColombiaTodayStr());
  const [description, setDescription] = useState('');
  const [docRef, setDocRef] = useState('');
  const [supplierId, setSupplierId] = useState(0);
  const [customer, setCustomer] = useState<{ id: number | null; doc: string; name: string }>({ id: null, doc: '', name: '' });
  const [custQ, setCustQ] = useState('');
  const [custResults, setCustResults] = useState<any[]>([]);
  const [applyId, setApplyId] = useState(0);
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const meta = VOUCHERS.find(v => v.key === type)!;
  useEffect(() => {
    api.getAcctConfig().then(c => setMap(c.map || {})).catch(() => {});
    api.getSuppliers(undefined, true).then(setSuppliers).catch(() => {});
    api.getPayables().then(r => setPayables(r.payables || [])).catch(() => {});
  }, []);
  // Búsqueda de clientes para las notas a clientes
  useEffect(() => {
    const q = custQ.trim();
    if (q.length < 2) { setCustResults([]); return; }
    const t = setTimeout(() => api.getCustomers(q).then(r => setCustResults(r.slice(0, 6))).catch(() => setCustResults([])), 300);
    return () => clearTimeout(t);
  }, [custQ]);
  const upd = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l));
  const has = (code: string) => accounts.some(a => a.code === code);
  /** Al cambiar el tipo se proponen las cuentas de siempre (solo si aún no se ha escrito nada). */
  const changeType = (t: VoucherType) => {
    setType(t); setApplyId(0);
    if (lines.some(l => l.account || l.debit || l.credit)) return;
    const sales = has('417501') ? '417501' : map.salesIncome || '';
    const tpl: Record<VoucherType, string[]> = {
      manual: ['', ''],
      note_cp: [map.supplierPayable || '', ''],
      note_dp: ['', map.supplierPayable || ''],
      note_cc: [sales, map.customerReceivable || ''],
      note_dc: [map.customerReceivable || '', map.salesIncome || ''],
    };
    setLines(tpl[t].map(a => emptyLine(a)));
  };
  const supplier = suppliers.find(s => s.id === supplierId);
  const openInvoices = payables.filter(p => supplierId && p.supplierId === supplierId);
  const applyTo = openInvoices.find(p => p.id === applyId);
  const pickInvoice = (id: number) => {
    setApplyId(id);
    const inv = openInvoices.find(p => p.id === id);
    if (inv && map.supplierPayable) setLines(ls => ls.map(l => (l.account === map.supplierPayable && !l.debit && !l.credit ? { ...l, debit: inv.balance } : l)));
    if (inv && !docRef && inv.invoiceNumber) setDescription(d => d || `Nota crédito a la factura ${inv.invoiceNumber}`);
  };
  const debits = lines.reduce((a, l) => a + (Number(l.debit) || 0), 0), credits = lines.reduce((a, l) => a + (Number(l.credit) || 0), 0);
  const balanced = debits === credits && debits > 0;
  const thirdOk = meta.third === 'supplier' ? supplierId > 0 : meta.third === 'customer' ? Boolean(customer.id || customer.doc.trim() || customer.name.trim()) : true;
  const thirdName = meta.third === 'supplier' ? supplier?.name : meta.third === 'customer' ? customer.name : '';
  const finalDescription = description.trim() || (meta.third ? `${meta.label}${thirdName ? ' · ' + thirdName : ''}${docRef ? ' · ' + docRef : ''}` : '');
  const save = async () => {
    setSaving(true); setError('');
    const third = meta.third === 'supplier' ? { supplierId } : meta.third === 'customer' ? (customer.id ? { customerId: customer.id } : { doc: customer.doc.trim(), name: customer.name.trim() }) : (customer.doc.trim() || customer.name.trim() ? { doc: customer.doc.trim(), name: customer.name.trim() } : undefined);
    try {
      await api.addJournalEntry({
        type, date, description: finalDescription, docRef: docRef.trim(), third, ...(type === 'note_cp' && applyId ? { expenseId: applyId } : {}),
        lines: lines.filter(l => l.account).map(l => ({ account: l.account, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description || '', ...(l.ownThird ? { thirdDoc: l.thirdDoc || '', thirdName: l.thirdName || '' } : {}) })),
      });
      onSaved();
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  return (
    <Modal title={meta.label} onClose={onClose} wide="xl">
      <div className="flex flex-wrap gap-1.5" data-voucher-types>
        {VOUCHERS.map(v => <Chip key={v.key} active={type === v.key} onClick={() => changeType(v.key)}><span data-voucher-type={v.key}>{v.label}</span></Chip>)}
      </div>
      <p className="text-[11px] text-muted-foreground">{meta.hint}</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div><label className={LABEL}>Fecha</label><input type="date" value={date} onChange={e => setDate(e.target.value)} className={INPUT} /></div>
        <div><label className={LABEL}>N.º del documento (opcional)</label><input value={docRef} onChange={e => setDocRef(e.target.value)} className={INPUT} placeholder={meta.third === 'supplier' ? 'Ej: NC-123 del proveedor' : 'Ej: soporte, acta'} data-voucher-docref /></div>
        <div className="col-span-2"><label className={LABEL}>Descripción</label><input value={description} onChange={e => setDescription(e.target.value)} className={INPUT} placeholder={finalDescription || 'Ej: Aporte de capital, ajuste de inventario, depreciación'} data-voucher-desc /></div>
        {meta.third === 'supplier' && (
          <div className="col-span-2"><label className={LABEL}>Proveedor</label>
            <NiceSelect value={supplierId} onChange={e => { setSupplierId(Number(e.target.value)); setApplyId(0); }} className={INPUT}>
              <option value={0}>— Escoge el proveedor —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}{s.nit ? ` · ${s.nit}` : ''}</option>)}
            </NiceSelect>
          </div>
        )}
        {type === 'note_cp' && supplierId > 0 && (
          <div className="col-span-2"><label className={LABEL}>Aplicar a la factura pendiente (opcional)</label>
            <NiceSelect value={applyId} onChange={e => pickInvoice(Number(e.target.value))} className={INPUT}>
              <option value={0}>{openInvoices.length ? '— No aplicar (solo contabilidad) —' : 'Este proveedor no tiene facturas pendientes'}</option>
              {openInvoices.map(p => <option key={p.id} value={p.id}>N.º {expenseNumber(p.number)}{p.invoiceNumber ? ` · fact. ${p.invoiceNumber}` : ''} · saldo {formatPrice(p.balance)}</option>)}
            </NiceSelect>
            {applyTo && <p className="text-[10px] text-muted-foreground mt-1">El débito a {map.supplierPayable} se descuenta del saldo de esa factura en Por pagar.</p>}
          </div>
        )}
        {meta.third !== 'supplier' && (
          <div className="col-span-2 sm:col-span-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
            {meta.third === 'customer' && (
              <div className="col-span-2 relative"><label className={LABEL}>Buscar cliente</label>
                <input value={custQ} onChange={e => setCustQ(e.target.value)} className={INPUT} placeholder="Nombre, cédula o NIT" data-customer-search />
                {custResults.length > 0 && (
                  <div className="absolute z-10 left-0 right-0 mt-1 rounded-lg border border-border bg-white shadow-elevated text-xs max-h-48 overflow-y-auto">
                    {custResults.map(c => <button key={c.id} type="button" onClick={() => { setCustomer({ id: c.id, doc: c.documentId || '', name: c.name }); setCustQ(''); setCustResults([]); }} className="w-full text-left px-3 py-1.5 hover:bg-muted/40">{c.name} <span className="text-muted-foreground">{c.documentId}</span></button>)}
                  </div>
                )}
              </div>
            )}
            <div><label className={LABEL}>{meta.third === 'customer' ? 'Documento del cliente' : 'Tercero: documento (opcional)'}</label><input value={customer.doc} onChange={e => setCustomer({ ...customer, id: null, doc: e.target.value })} className={INPUT} placeholder="NIT o cédula" data-third-doc /></div>
            <div><label className={LABEL}>{meta.third === 'customer' ? 'Nombre del cliente' : 'Tercero: nombre'}</label><input value={customer.name} onChange={e => setCustomer({ ...customer, id: null, name: e.target.value })} className={INPUT} placeholder="Nombre o razón social" data-third-name /></div>
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <div className="hidden sm:grid grid-cols-12 gap-1.5 text-[10px] font-semibold text-muted-foreground px-0.5">
          <span className="col-span-4">Cuenta</span><span className="col-span-3">Detalle</span><span className="col-span-2 text-right">Débito</span><span className="col-span-2 text-right">Crédito</span>
        </div>
        {lines.map((l, i) => (
          <div key={i} className="space-y-1" data-voucher-line={i}>
            <div className="grid grid-cols-12 gap-1.5 items-center">
              <AccountPicker value={l.account} onChange={code => upd(i, { account: code })} accounts={accounts} className="col-span-12 sm:col-span-4" />
              <input value={l.description || ''} onChange={e => upd(i, { description: e.target.value })} placeholder="Detalle (opcional)" className={cn(INPUT, 'col-span-12 sm:col-span-3 py-1.5 text-xs')} />
              <input type="number" min={0} value={l.debit || ''} onChange={e => upd(i, { debit: Number(e.target.value), credit: Number(e.target.value) > 0 ? 0 : l.credit })} placeholder="Débito" className={cn(INPUT, 'col-span-5 sm:col-span-2 py-1.5 text-xs font-mono text-right')} data-line-debit />
              <input type="number" min={0} value={l.credit || ''} onChange={e => upd(i, { credit: Number(e.target.value), debit: Number(e.target.value) > 0 ? 0 : l.debit })} placeholder="Crédito" className={cn(INPUT, 'col-span-5 sm:col-span-2 py-1.5 text-xs font-mono text-right')} data-line-credit />
              <div className="col-span-2 sm:col-span-1 flex justify-end">
                <button type="button" onClick={() => upd(i, { ownThird: !l.ownThird })} title="Otro tercero en esta línea" className={cn('p-1.5 rounded', l.ownThird ? 'text-brand-primary' : 'text-muted-foreground hover:text-brand-primary')}><UserRound size={13} /></button>
                <button type="button" onClick={() => setLines(ls => ls.length > 2 ? ls.filter((_, j) => j !== i) : ls)} className="p-1.5 rounded text-muted-foreground hover:text-red-600"><Trash2 size={13} /></button>
              </div>
            </div>
            {l.ownThird && (
              <div className="grid grid-cols-12 gap-1.5 pl-2">
                <input value={l.thirdDoc || ''} onChange={e => upd(i, { thirdDoc: e.target.value })} placeholder="NIT/CC del tercero de esta línea" className={cn(INPUT, 'col-span-5 sm:col-span-3 py-1 text-xs')} />
                <input value={l.thirdName || ''} onChange={e => upd(i, { thirdName: e.target.value })} placeholder="Nombre del tercero" className={cn(INPUT, 'col-span-7 sm:col-span-4 py-1 text-xs')} />
              </div>
            )}
          </div>
        ))}
        <div className="flex items-center justify-between pt-1">
          <button onClick={() => setLines(ls => [...ls, emptyLine()])} className="text-xs text-brand-primary font-semibold flex items-center gap-1"><Plus size={13} /> Agregar línea</button>
          <p className={cn('text-xs font-semibold', balanced ? 'text-emerald-700' : 'text-red-600')} data-voucher-balance>Débitos {formatPrice(debits)} · Créditos {formatPrice(credits)} {balanced ? '· cuadrado' : debits || credits ? `· diferencia ${formatPrice(Math.abs(debits - credits))}` : ''}</p>
        </div>
      </div>
      {error && <p className="text-xs text-red-600" data-voucher-error>{error}</p>}
      <button onClick={save} disabled={saving || !balanced || finalDescription.length < 3 || !thirdOk} data-save-voucher className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">{saving ? 'Guardando...' : `Registrar ${meta.label.toLowerCase()}`}</button>
    </Modal>
  );
};

export { Chip };
export default JournalTab;
