import { useEffect, useMemo, useState } from 'react';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import {
  Plus, Edit2, Trash2, X, Search, Landmark, Receipt, CalendarClock, Truck, FolderOpen, TrendingUp, TrendingDown,
  Wallet, AlertTriangle, CheckCircle2, Banknote, CreditCard, ArrowLeftRight, Clock, Filter, BookOpen, Printer, Scale, BookMarked, HandCoins, ListTree, FileCheck2, Paperclip,
} from 'lucide-react';
import { api, type PurchaseDoc, type SupplierInvoice } from '@/lib/api';
import { InvoiceUpload } from '@/components/common/InvoiceUpload';
import { useStore } from '@/store/useStore';
import { formatPrice, getColombiaTodayStr } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BRAND } from '@/lib/theme';
import { printDocument, escHtml, expenseNumber, docLogo } from '@/lib/printDoc';
import AccountingTab from '@/components/finance/AccountingTab';
import AccountsTab from '@/components/finance/AccountsTab';
import JournalTab from '@/components/finance/JournalTab';
import LedgerReportsTab from '@/components/finance/LedgerReportsTab';
import CarteraTab from '@/components/finance/CarteraTab';
import { NiceSelect } from '@/components/ui/nice-select';
import { AccountPicker, useMovementAccounts } from '@/components/finance/AccountPicker';

/* ------------------------------------------------------------------ */
/* Tipos y constantes                                                   */
/* ------------------------------------------------------------------ */
type Kind = 'cogs' | 'opex' | 'payroll' | 'other';
type PlGroup = 'cost' | 'personnel' | 'admin' | 'sales' | 'financial' | 'other';
const PL_GROUP_META: Record<PlGroup, string> = { cost: 'Costo de ventas', personnel: 'Gastos de personal', admin: 'Gastos administrativos', sales: 'Gastos de ventas', financial: 'Gastos financieros', other: 'Otros gastos' };
const defaultGroup = (k: Kind): PlGroup => (({ cogs: 'cost', payroll: 'personnel', other: 'other' } as Record<string, PlGroup>)[k] || 'admin');
type Tab = 'resumen' | 'contabilidad' | 'balances' | 'diario' | 'cartera' | 'plan' | 'gastos' | 'porpagar' | 'proveedores' | 'categorias';
type Period = 'today' | 'week' | 'month' | 'last_month' | 'year' | 'custom';

interface ExpenseCategory { id: number; name: string; emoji: string; kind: Kind; plGroup?: PlGroup; isSystem: boolean; systemKey?: string }
/** Línea del detalle por cuenta: cuenta del PUC, detalle, valor antes de IVA e IVA. */
interface ExpenseLine { account: string; accountName?: string; description: string; amount: number; taxAmount: number; nature?: 'D' | 'C' }
const isLinesCat = (c: ExpenseCategory) => c.systemKey === 'lines';
interface Supplier {
  id: number; name: string; nit: string; phone: string; email: string; address: string; category: string; notes: string; active: boolean; totalPurchased: number; pendingAmount: number; purchases: number; lastPurchase: string | null;
  docType?: string; dv?: string; legalName?: string; personType?: string; city?: string; state?: string; country?: string; postalCode?: string; ciiu?: string; ivaResponsible?: boolean; regime?: string; creditDays?: number; retentionPct?: number; rutComplete?: boolean;
}
interface Expense {
  id: number; number?: number | null; date: string; categoryId: number; categoryName: string; categoryEmoji: string; categoryKind: Kind;
  supplierId: number | null; supplierName: string | null; description: string; amount: number; paymentMethod: string;
  status: 'paid' | 'pending'; dueDate: string | null; paidAt: string | null; invoiceNumber: string; notes: string;
  fromCashRegister: boolean; source: string; overdue?: boolean; dueSoon?: boolean; taxAmount?: number;
  retention?: number; retentionPct?: number; paidAmount?: number; balance?: number; supportDoc?: boolean; supportDocNumber?: string | null; supportDocStatus?: string | null; invoiceDate?: string | null; supplierNit?: string | null; daysToDue?: number | null; voidedAt?: string | null; voidReason?: string | null; voidedBy?: string | null;
  docId?: number | null; docName?: string | null; lines?: ExpenseLine[];
}

const KIND_META: Record<Kind, { label: string; short: string; className: string }> = {
  cogs: { label: 'Costo de insumos (materia prima, empaques)', short: 'Insumos', className: 'bg-amber-100 text-amber-800' },
  opex: { label: 'Gasto operativo (arriendo, servicios, etc.)', short: 'Operativo', className: 'bg-sky-100 text-sky-800' },
  payroll: { label: 'Nómina y pagos al personal', short: 'Nómina', className: 'bg-violet-100 text-violet-800' },
  other: { label: 'Otros', short: 'Otro', className: 'bg-gray-100 text-gray-700' },
};

const PAYMENT_META: Record<string, { label: string; icon: any }> = {
  cash: { label: 'Efectivo', icon: Banknote },
  transfer: { label: 'Transferencia', icon: ArrowLeftRight },
  card: { label: 'Tarjeta', icon: CreditCard },
  credit: { label: 'Crédito (por pagar)', icon: Clock },
};

const INPUT = 'w-full px-3 py-2 rounded-lg border border-input bg-card text-sm font-sans outline-none focus:ring-2 focus:ring-primary/20';
const LABEL = 'text-xs font-medium text-muted-foreground mb-1 block';

const monthStart = () => `${getColombiaTodayStr().slice(0, 7)}-01`;
const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
};
const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

/* ------------------------------------------------------------------ */
/* Componentes auxiliares                                               */
/* ------------------------------------------------------------------ */
const Modal = ({ title, onClose, children, wide }: { title: string; onClose: () => void; children: any; wide?: boolean | 'xl' }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 !m-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className={cn('bg-white rounded-t-3xl sm:rounded-2xl w-full p-5 shadow-2xl space-y-3 max-h-[92vh] overflow-y-auto', wide === 'xl' ? 'max-w-4xl' : wide ? 'max-w-2xl' : 'max-w-md')} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h4 className="font-bold text-sm text-brand-dark">{title}</h4>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
};

const Chip = ({ active, onClick, children, className }: { active?: boolean; onClick?: () => void; children: any; className?: string }) => (
  <button type="button" onClick={onClick}
    className={cn('px-3 py-1.5 rounded-full text-xs font-semibold border transition-all whitespace-nowrap', active ? 'bg-brand-button text-brand-on-button border-brand-primary' : 'bg-white text-brand-dark border-border hover:bg-muted/40', className)}>
    {children}
  </button>
);

const PeriodBar = ({ period, from, to, onChange }: { period: Period; from: string; to: string; onChange: (p: Period, from: string, to: string) => void }) => (
  <div className="flex flex-wrap items-center gap-2">
    {([['today', 'Hoy'], ['week', '7 días'], ['month', 'Este mes'], ['last_month', 'Mes anterior'], ['year', 'Este año'], ['custom', 'Personalizado']] as Array<[Period, string]>).map(([p, l]) => (
      <Chip key={p} active={period === p} onClick={() => onChange(p, from, to)}>{l}</Chip>
    ))}
    {period === 'custom' && (
      <div className="flex items-center gap-1.5">
        <input type="date" value={from} onChange={e => onChange('custom', e.target.value, to)} className="px-2 py-1.5 rounded-lg border border-input bg-card text-xs" />
        <span className="text-xs text-muted-foreground">a</span>
        <input type="date" value={to} onChange={e => onChange('custom', from, e.target.value)} className="px-2 py-1.5 rounded-lg border border-input bg-card text-xs" />
      </div>
    )}
  </div>
);

const StatusPill = ({ e }: { e: Expense }) => {
  if (e.status === 'paid') return <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">Pagado</span>;
  if (e.overdue) return <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold">Vencido</span>;
  return <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">Pendiente</span>;
};

/* ------------------------------------------------------------------ */
/* Modal de gasto                                                       */
/* ------------------------------------------------------------------ */
/** nature: D = débito (lo comprado), C = crédito (la contrapartida que escribe el contador: caja, bancos, proveedor, retención). */
interface DraftLine { account: string; description: string; amount: string; taxAmount: string; nature: 'D' | 'C' }
const emptyDraft = (nature: 'D' | 'C' = 'D'): DraftLine => ({ account: '', description: '', amount: '', taxAmount: '', nature });
const draftUsed = (l: DraftLine) => Boolean(l.account || Number(l.amount) || Number(l.taxAmount) || l.description.trim());
/** Líneas de la factura electrónica (XML) como punto de partida del detalle por cuenta: solo falta escoger la cuenta. */
const draftsFromInvoice = (inv: SupplierInvoice): DraftLine[] => {
  const ls: DraftLine[] = inv.lines.map(l => ({ account: '', description: `${l.description}${l.quantity && l.quantity !== 1 ? ` x${l.quantity}` : ''}`.slice(0, 160), amount: String(l.base || 0), taxAmount: l.tax ? String(l.tax) : '', nature: 'D' as const }));
  if (inv.otherTax > 0) ls.push({ account: '', description: 'Otros impuestos de la factura', amount: String(inv.otherTax), taxAmount: '', nature: 'D' });
  return ls.length ? ls : [emptyDraft()];
};

const ExpenseModal = ({ categories, suppliers, expense, isAdmin, onClose, onSaved }: {
  categories: ExpenseCategory[]; suppliers: Supplier[]; expense: Expense | null; isAdmin: boolean; onClose: () => void; onSaved: (e: Expense) => void;
}) => {
  const currentShift = useStore(s => s.currentShift);
  const refreshCurrentShift = useStore(s => s.refreshCurrentShift);
  const pickable = categories.filter(c => !isLinesCat(c));
  // Detalle por cuenta (contador): varias líneas, cada una con su cuenta del PUC
  const [byAccount, setByAccount] = useState(Boolean(expense?.lines?.length));
  const [lines, setLines] = useState<DraftLine[]>(expense?.lines?.length ? expense.lines.map(l => ({ account: l.account, description: l.description || '', amount: String(l.amount || ''), taxAmount: l.taxAmount ? String(l.taxAmount) : '', nature: l.nature === 'C' ? 'C' as const : 'D' as const })) : [emptyDraft(), emptyDraft()]);
  const accounts = useMovementAccounts(isAdmin);
  // Cuentas del mapa contable: saber si un crédito va a proveedores (queda por pagar) o a retención
  const [acctMap, setAcctMap] = useState<Record<string, string>>({});
  useEffect(() => { if (isAdmin) api.getAcctConfig().then(c => setAcctMap(c.map || {})).catch(() => {}); }, [isAdmin]);
  const [form, setForm] = useState({
    date: expense?.date || getColombiaTodayStr(),
    categoryId: (expense && !expense.lines?.length && expense.categoryId) || pickable[0]?.id || 0,
    supplierId: expense?.supplierId || 0,
    description: expense?.description || '',
    amount: expense ? String(expense.amount) : '',
    taxAmount: expense && expense.taxAmount ? String(expense.taxAmount) : '',
    paymentMethod: expense?.paymentMethod || 'cash',
    status: expense?.status || 'paid',
    dueDate: expense?.dueDate || '',
    invoiceNumber: expense?.invoiceNumber || '',
    notes: expense?.notes || '',
    fromCashRegister: false,
    retentionPct: expense && expense.retentionPct ? String(expense.retentionPct) : '',
    invoiceDate: expense?.invoiceDate || '',
    supportDoc: Boolean(expense?.supportDoc),
  });
  const [newSupplier, setNewSupplier] = useState('');
  const [supplierList, setSupplierList] = useState(suppliers);
  // Factura adjunta; si es la electrónica (.zip / .xml) llena proveedor, número, fechas, IVA y total
  const [doc, setDoc] = useState<Pick<PurchaseDoc, 'id' | 'filename'> | null>(expense?.docId ? { id: expense.docId, filename: expense.docName || 'Factura' } : null);
  const [invoice, setInvoice] = useState<SupplierInvoice | null>(null);
  const onInvoice = (d: PurchaseDoc | null, inv: SupplierInvoice | null) => {
    setDoc(d); setInvoice(inv);
    if (!inv) return;
    if (byAccount && inv.lines.length && !lines.some(l => l.account)) setLines(draftsFromInvoice(inv));
    const items = inv.lines.map(l => l.description).slice(0, 3).join(', ');
    set({
      supplierId: inv.supplier.id || 0, amount: String(inv.total), taxAmount: inv.iva ? String(inv.iva) : '', invoiceNumber: inv.number,
      ...(inv.issueDate ? { invoiceDate: inv.issueDate, date: inv.issueDate } : {}), ...(inv.dueDate ? { dueDate: inv.dueDate } : {}),
      description: `Factura ${inv.number}${inv.supplier.name ? ' de ' + inv.supplier.name : ''}${items ? ': ' + items : ''}`.slice(0, 200),
    });
  };
  const invSupplier = invoice && !invoice.supplier.id && !form.supplierId && invoice.supplier.name ? invoice.supplier : null;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }));
  const supplier = supplierList.find(s => s.id === Number(form.supplierId));
  const used = lines.filter(draftUsed);
  const num = (v: string) => Math.round(Number(v) || 0);
  const debitLines = used.filter(l => l.nature !== 'C');
  const creditLines = used.filter(l => l.nature === 'C');
  // Registro completo: alguna línea al crédito; el asiento queda tal cual y debe cuadrar (forma de pago y estado salen de las cuentas)
  const fullEntry = byAccount && creditLines.length > 0;
  const lineBase = debitLines.reduce((a, l) => a + num(l.amount), 0);
  const lineTax = debitLines.reduce((a, l) => a + num(l.taxAmount), 0);
  const lineCredits = creditLines.reduce((a, l) => a + num(l.amount), 0);
  const entryDiff = lineBase + lineTax - lineCredits;
  const creditsPayable = fullEntry && creditLines.some(l => l.account && (l.account === acctMap.supplierPayable || l.account === acctMap.expensePayable));
  const isCredit = form.paymentMethod === 'credit';
  const status = fullEntry ? (creditsPayable ? 'pending' : 'paid') : isCredit ? 'pending' : form.status;
  const canCash = !fullEntry && form.paymentMethod === 'cash' && status === 'paid' && !expense;
  const retentionPct = fullEntry ? 0 : form.retentionPct !== '' ? Number(form.retentionPct) || 0 : (supplier?.retentionPct || 0);
  const total = byAccount ? lineBase + lineTax : (Number(form.amount) || 0);
  const taxTotal = byAccount ? lineTax : (Number(form.taxAmount) || 0);
  const retention = Math.round((total - taxTotal) * retentionPct / 100);
  const toPay = Math.max(0, total - retention);
  const linesOk = used.length > 0 && lineBase + lineTax > 0 && (!fullEntry || entryDiff === 0)
    && used.every(l => l.account && accounts.some(a => a.code === l.account) && num(l.amount) + (l.nature === 'C' ? 0 : num(l.taxAmount)) > 0 && Number(l.amount) >= 0 && Number(l.taxAmount || 0) >= 0);
  const description = form.description.trim() || (byAccount ? [form.invoiceNumber ? `Factura ${form.invoiceNumber}` : 'Compra', supplier?.name ? `de ${supplier.name}` : ''].filter(Boolean).join(' ') : '');
  const canSave = description.length >= 2 && (byAccount ? linesOk : total > 0);
  const updLine = (i: number, patch: Partial<DraftLine>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const switchMode = (on: boolean) => {
    if (on === byAccount) return;
    if (on && !lines.some(draftUsed)) {
      if (invoice && invoice.lines.length) setLines(draftsFromInvoice(invoice));
      else if (Number(form.amount) > 0) setLines([{ account: '', description: form.description, amount: String((Number(form.amount) || 0) - (Number(form.taxAmount) || 0)), taxAmount: form.taxAmount, nature: 'D' }, emptyDraft()]);
    }
    if (!on && lineBase + lineTax > 0) set({ amount: String(lineBase + lineTax), taxAmount: lineTax ? String(lineTax) : '' });
    setByAccount(on);
  };

  const quickAddSupplier = async () => {
    if (newSupplier.trim().length < 2) return;
    try {
      const s = await api.addSupplier({ name: newSupplier.trim() });
      setSupplierList(l => [...l, s].sort((a, b) => a.name.localeCompare(b.name)));
      set({ supplierId: s.id });
      setNewSupplier('');
    } catch (e: any) { setError(e.message); }
  };

  const save = async (andPrint = false) => {
    setSaving(true);
    setError('');
    try {
      // Proveedor de la factura electrónica que aún no está creado
      let supId = form.supplierId ? Number(form.supplierId) : null;
      if (!supId && invSupplier && isAdmin) {
        const s = await api.addSupplier({ name: invSupplier.name, legalName: invSupplier.name, nit: invSupplier.nit, dv: invSupplier.dv, docType: 'NIT' });
        setSupplierList(l => [...l, s]); set({ supplierId: s.id }); supId = s.id;
      }
      const payload = {
        docId: doc?.id ?? null,
        date: form.date, categoryId: Number(form.categoryId), supplierId: supId,
        description, amount: total, taxAmount: taxTotal, paymentMethod: form.paymentMethod, status,
        // Detalle por cuenta; [] = el gasto vuelve a ser de un solo concepto con su categoría
        ...(byAccount ? { lines: used.map(l => ({ account: l.account, description: l.description.trim(), amount: num(l.amount), taxAmount: l.nature === 'C' ? 0 : num(l.taxAmount), nature: l.nature })) } : expense?.lines?.length ? { lines: [] } : {}),
        dueDate: status === 'pending' ? form.dueDate || null : null, invoiceNumber: form.invoiceNumber, notes: form.notes,
        fromCashRegister: canCash && form.fromCashRegister,
        retentionPct, invoiceDate: form.invoiceDate || null, supportDoc: form.supportDoc,
      };
      const saved = expense ? await api.updateExpense(expense.id, payload) : await api.addExpense(payload);
      if (payload.fromCashRegister) refreshCurrentShift();
      onSaved(saved);
      if (andPrint) printExpenseVoucher(saved);
    } catch (e: any) { setError(e.message || 'No se pudo guardar'); }
    setSaving(false);
  };

  return (
    <Modal title={expense ? 'Editar gasto' : 'Registrar gasto o compra'} onClose={onClose} wide={byAccount ? 'xl' : true}>
      <InvoiceUpload doc={doc} onChange={onInvoice} />
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2" data-expense-mode>
          <Chip active={!byAccount} onClick={() => switchMode(false)}>Un solo concepto (categoría)</Chip>
          <Chip active={byAccount} onClick={() => switchMode(true)}><span data-mode-lines>Varias líneas con cuenta contable</span></Chip>
        </div>
      )}
      {invoice && (
        <div className="rounded-xl bg-brand-card border border-border p-3 text-xs space-y-1" data-invoice-summary>
          <p><b>Factura {invoice.number}</b>{invoice.supplier.name ? ` · ${invoice.supplier.name}` : ''} · total {formatPrice(invoice.total)}{invoice.iva ? ` · IVA ${formatPrice(invoice.iva)}` : ''}</p>
          {invSupplier && <p className="text-amber-700">{isAdmin ? `El proveedor ${invSupplier.name} (NIT ${invSupplier.nit}) no está creado: se crea al guardar.` : `El proveedor ${invSupplier.name} no está creado.`}</p>}
          {invoice.duplicate && <p className="text-red-700 font-semibold" data-invoice-duplicate>Ojo: esta factura ya está registrada (gasto N.º {expenseNumber(invoice.duplicate.number)}).</p>}
          {invoice.lines.length > 0 && <p className="text-muted-foreground">Si son insumos y quieres que entren al inventario, regístrala mejor en <b>Menú → Inventario → Ingresar compra</b>: ahí queda también este gasto.</p>}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Fecha</label>
          <input type="date" value={form.date} onChange={e => set({ date: e.target.value })} className={INPUT} />
        </div>
        {byAccount ? (
          <div>
            <label className={LABEL}>Total del documento</label>
            <p className="px-3 py-2 rounded-lg bg-muted/40 font-mono text-base font-semibold" data-lines-total>{formatPrice(total)}</p>
          </div>
        ) : (
          <div>
            <label className={LABEL}>Categoría</label>
            <NiceSelect value={form.categoryId} onChange={e => set({ categoryId: Number(e.target.value) })} className={INPUT}>
              {pickable.map(c => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
            </NiceSelect>
          </div>
        )}
        <div className="sm:col-span-2">
          <label className={LABEL}>Descripción</label>
          <input value={form.description} onChange={e => set({ description: e.target.value })} placeholder={byAccount ? (description || 'Ej: Factura 123 de Muebles XYZ: sillas, mesas y lámparas') : 'Ej: compra de carne y pan, factura #123'} className={INPUT} />
        </div>
        {byAccount && (
          <div className="sm:col-span-2 space-y-1.5" data-expense-lines>
            <p className="text-[11px] text-muted-foreground">Cada línea va a la cuenta que escojas: activos fijos (15…), inventarios (14…), gastos (51…, 52…, 53…) o costos (61…, 62…). Escribe el código o parte del nombre. Las líneas de activo no cuentan como gasto en el resumen.</p>
            <p className="text-[11px] text-muted-foreground" data-entry-mode={fullEntry ? 'full' : 'auto'}>
              {fullEntry
                ? <><b className="text-brand-dark">Registro completo:</b> el asiento queda tal cual lo escribes y debe cuadrar. Lo que acredites a proveedores ({acctMap.supplierPayable || '220501'}) o a costos y gastos por pagar ({acctMap.expensePayable || '233595'}) queda por pagar; caja o bancos quedan pagados; la retención va en su propia línea (2365…).</>
                : <>Todas las líneas al débito: el sistema pone la contrapartida (proveedor, retención, caja o banco según la forma de pago). Si quieres escribir tú la contrapartida, agrega una línea al <b>crédito</b>.</>}
            </p>
            <div className="hidden sm:grid grid-cols-12 gap-1.5 text-[10px] font-semibold text-muted-foreground px-0.5 pr-8">
              <span className="col-span-4">Cuenta</span><span className="col-span-2">Detalle</span><span className="col-span-2 text-center">Naturaleza</span><span className="col-span-2 text-right">{fullEntry ? 'Valor' : 'Valor antes de IVA'}</span><span className="col-span-2 text-right">IVA</span>
            </div>
            {lines.map((l, i) => (
              <div key={i} className="flex items-center gap-1.5" data-expense-line={i}>
                <div className="flex-1 min-w-0 grid grid-cols-12 gap-1.5 items-center">
                  <AccountPicker value={l.account} onChange={code => updLine(i, { account: code })} accounts={accounts} className="col-span-12 sm:col-span-4" />
                  <input value={l.description} onChange={e => updLine(i, { description: e.target.value })} placeholder="Detalle (opcional)" className={cn(INPUT, 'col-span-12 sm:col-span-2 py-1.5 text-xs')} data-line-desc />
                  <div className="col-span-4 sm:col-span-2 flex rounded-lg border border-input overflow-hidden text-[10px] font-bold" data-line-nature={l.nature}>
                    {(['D', 'C'] as const).map(n => (
                      <button key={n} type="button" onClick={() => updLine(i, { nature: n, ...(n === 'C' ? { taxAmount: '' } : {}) })} data-nature={n}
                        className={cn('flex-1 py-1.5 transition-colors', l.nature === n ? (n === 'D' ? 'bg-sky-600 text-white' : 'bg-amber-500 text-white') : 'bg-card text-muted-foreground hover:bg-muted/40')}>
                        {n === 'D' ? 'Débito' : 'Crédito'}
                      </button>
                    ))}
                  </div>
                  <input type="number" min={0} value={l.amount} onChange={e => updLine(i, { amount: e.target.value })} placeholder="0" className={cn(INPUT, 'col-span-4 sm:col-span-2 py-1.5 text-xs font-mono text-right')} data-line-amount />
                  <div className="col-span-4 sm:col-span-2 relative">
                    {l.nature === 'C' ? (
                      <p className="py-1.5 text-[10px] text-muted-foreground text-right pr-1">—</p>
                    ) : (
                      <>
                        <input type="number" min={0} value={l.taxAmount} onChange={e => updLine(i, { taxAmount: e.target.value })} placeholder="0" className={cn(INPUT, 'py-1.5 text-xs font-mono text-right pl-9')} data-line-tax />
                        <button type="button" title="IVA del 19 % sobre el valor" onClick={() => updLine(i, { taxAmount: String(Math.round((Number(l.amount) || 0) * 0.19)) })} className="absolute left-1 top-1/2 -translate-y-1/2 px-1 rounded text-[9px] font-bold text-brand-primary bg-brand-button/10">19%</button>
                      </>
                    )}
                  </div>
                </div>
                <button type="button" onClick={() => setLines(ls => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [emptyDraft()]))} title="Quitar línea" className="shrink-0 p-1.5 rounded text-muted-foreground hover:text-red-600"><Trash2 size={13} /></button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => setLines(ls => [...ls, emptyDraft()])} className="text-xs text-brand-primary font-semibold flex items-center gap-1" data-add-line><Plus size={13} /> Agregar línea</button>
                <button type="button" onClick={() => setLines(ls => [...ls, { ...emptyDraft('C'), amount: entryDiff > 0 ? String(entryDiff) : '' }])} className="text-xs text-amber-700 font-semibold flex items-center gap-1" data-add-credit-line><Plus size={13} /> Línea al crédito (contrapartida)</button>
              </div>
              {fullEntry ? (
                <p className="text-xs text-muted-foreground" data-entry-balance>
                  Débitos {formatPrice(lineBase + lineTax)} · Créditos {formatPrice(lineCredits)} · {entryDiff === 0
                    ? <b className="text-emerald-700">Cuadrado</b>
                    : <b className="text-red-600">Diferencia {formatPrice(Math.abs(entryDiff))} {entryDiff > 0 ? 'falta al crédito' : 'sobra al crédito'}</b>}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">Base {formatPrice(lineBase)} · IVA {formatPrice(lineTax)} · <b className="text-brand-dark">Total {formatPrice(total)}</b></p>
              )}
            </div>
            {fullEntry && entryDiff === 0 && total > 0 && (
              <p className="text-[11px] text-muted-foreground" data-entry-status>{creditsPayable ? 'Queda pendiente por pagar al proveedor lo acreditado a proveedores; se paga desde Por pagar.' : 'Queda pagada en este mismo registro (no se hace comprobante de egreso aparte).'}</p>
            )}
            {invoice && invoice.total > 0 && invoice.total !== total && <p className="text-[11px] text-amber-700" data-lines-mismatch>El total de las líneas ({formatPrice(total)}) no coincide con el de la factura ({formatPrice(invoice.total)}).</p>}
            {used.some(l => !l.account) && <p className="text-[11px] text-amber-700">Falta escoger la cuenta en {used.filter(l => !l.account).length} línea(s).</p>}
          </div>
        )}
        {!byAccount && (
          <div>
            <label className={LABEL}>Monto</label>
            <input type="number" min={0} value={form.amount} onChange={e => set({ amount: e.target.value })} placeholder="0" className={cn(INPUT, 'font-mono text-base')} />
          </div>
        )}
        <div>
          <label className={LABEL}>Proveedor (opcional)</label>
          <NiceSelect value={form.supplierId} onChange={e => set({ supplierId: Number(e.target.value) })} className={INPUT}>
            <option value={0}>— Sin proveedor —</option>
            {supplierList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NiceSelect>
          {isAdmin && (
            <div className="flex gap-1.5 mt-1.5">
              <input value={newSupplier} onChange={e => setNewSupplier(e.target.value)} placeholder="Nuevo proveedor rápido" className={cn(INPUT, 'text-xs py-1.5')} />
              <button type="button" onClick={quickAddSupplier} disabled={newSupplier.trim().length < 2} className="px-3 rounded-lg bg-brand-button/10 text-brand-primary text-xs font-semibold disabled:opacity-40"><Plus size={14} /></button>
            </div>
          )}
        </div>
        {!fullEntry && (
          <div className="sm:col-span-2">
            <label className={LABEL}>Método de pago</label>
            <div className="flex flex-wrap gap-2">
              {Object.entries(PAYMENT_META).map(([k, m]) => {
                const Icon = m.icon;
                return <Chip key={k} active={form.paymentMethod === k} onClick={() => set({ paymentMethod: k, status: k === 'credit' ? 'pending' : form.status })}><span className="flex items-center gap-1"><Icon size={13} /> {m.label}</span></Chip>;
              })}
            </div>
          </div>
        )}
        {!isCredit && !fullEntry && (
          <div>
            <label className={LABEL}>Estado</label>
            <div className="flex gap-2">
              <Chip active={status === 'paid'} onClick={() => set({ status: 'paid' })}>Pagado</Chip>
              <Chip active={status === 'pending'} onClick={() => set({ status: 'pending' })}>Pendiente por pagar</Chip>
            </div>
          </div>
        )}
        {status === 'pending' && (
          <div>
            <label className={LABEL}>Fecha de vencimiento</label>
            <input type="date" value={form.dueDate} onChange={e => set({ dueDate: e.target.value })} className={INPUT} />
          </div>
        )}
        <div>
          <label className={LABEL}>N° factura / soporte</label>
          <input value={form.invoiceNumber} onChange={e => set({ invoiceNumber: e.target.value })} className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Fecha de la factura</label>
          <input type="date" value={form.invoiceDate} onChange={e => set({ invoiceDate: e.target.value })} className={INPUT} />
        </div>
        {!byAccount && (
          <div>
            <label className={LABEL}>IVA incluido en el monto (opcional)</label>
            <input type="number" min={0} value={form.taxAmount} onChange={e => set({ taxAmount: e.target.value })} placeholder="0" className={cn(INPUT, 'font-mono')} />
          </div>
        )}
        {!fullEntry && (
          <div>
            <label className={LABEL}>Retención en la fuente (% sobre la base)</label>
            <input type="number" min={0} max={100} step={0.1} value={form.retentionPct} onChange={e => set({ retentionPct: e.target.value })} placeholder={supplier?.retentionPct ? `${supplier.retentionPct} (del proveedor)` : '0'} className={cn(INPUT, 'font-mono')} />
            {retention > 0 && <p className="text-[10px] text-muted-foreground mt-1">Retención {formatPrice(retention)} · a pagar al proveedor {formatPrice(toPay)}</p>}
          </div>
        )}
        <label className="sm:col-span-2 flex items-start gap-2 p-3 rounded-lg border border-border text-xs cursor-pointer">
          <input type="checkbox" checked={form.supportDoc} onChange={e => set({ supportDoc: e.target.checked })} className="mt-0.5" />
          <span><span className="font-semibold text-brand-dark block">Documento soporte (proveedor no obligado a facturar)</span><span className="text-muted-foreground">Compras a personas naturales sin factura electrónica. Se numera como documento soporte (DSP, numeración interna de prueba) para sustentar el costo o gasto.</span></span>
        </label>
        <div className="sm:col-span-2">
          <label className={LABEL}>Notas</label>
          <input value={form.notes} onChange={e => set({ notes: e.target.value })} className={INPUT} />
        </div>
        {canCash && (
          <label className={cn('sm:col-span-2 flex items-start gap-2 p-3 rounded-lg border text-xs', currentShift ? 'border-brand-accent/40 bg-brand-card cursor-pointer' : 'border-border bg-muted/30 opacity-70')}>
            <input type="checkbox" disabled={!currentShift} checked={form.fromCashRegister} onChange={e => set({ fromCashRegister: e.target.checked })} className="mt-0.5" />
            <span>
              <span className="font-semibold text-brand-dark block">Descontar de la caja abierta</span>
              <span className="text-muted-foreground">{currentShift ? `Se registra como retiro de efectivo en el turno de ${currentShift.cashierName} y cuadra con el cierre.` : 'No hay un turno de caja abierto; el gasto se registra sin afectar la caja.'}</span>
            </span>
          </label>
        )}
      </div>
      {error && <p className="text-xs text-red-600 font-medium">{error}</p>}
      <button onClick={() => save(false)} disabled={saving || !canSave} data-save-expense
        className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">
        {saving ? 'Guardando...' : expense ? 'Guardar cambios' : 'Registrar gasto'}
      </button>
      {!expense && <button onClick={() => save(true)} disabled={saving || !canSave} data-save-print className="w-full py-2.5 rounded-xl border-2 border-brand-primary text-brand-primary text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"><Printer size={15} /> Guardar e imprimir comprobante</button>}
    </Modal>
  );
};

/* ------------------------------------------------------------------ */
/* Modal de pago (cuentas por pagar)                                    */
/* ------------------------------------------------------------------ */
const PayModal = ({ expense, onClose, onPaid }: { expense: Expense; onClose: () => void; onPaid: (e: Expense) => void }) => {
  const currentShift = useStore(s => s.currentShift);
  const refreshCurrentShift = useStore(s => s.refreshCurrentShift);
  const [method, setMethod] = useState('transfer');
  const [fromCash, setFromCash] = useState(false);
  const [paidAt, setPaidAt] = useState(getColombiaTodayStr());
  const balance = expense.balance ?? (expense.amount - (expense.retention || 0) - (expense.paidAmount || 0));
  const [amount, setAmount] = useState(String(balance));
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const n = Math.round(Number(amount) || 0);
  const pay = async () => {
    setSaving(true);
    setError('');
    try {
      const r = await api.payExpense(expense.id, { paymentMethod: method, fromCashRegister: method === 'cash' && fromCash, paidAt, amount: n, notes });
      if (method === 'cash' && fromCash) refreshCurrentShift();
      onPaid(r);
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  return (
    <Modal title="Registrar pago" onClose={onClose}>
      <div className="p-3 rounded-lg bg-brand-card border border-border">
        <p className="text-sm font-semibold text-brand-dark">{expense.description}</p>
        <p className="text-xs text-muted-foreground">{expense.supplierName || 'Sin proveedor'} · vence {fmtDate(expense.dueDate)}</p>
        <p className="text-lg font-bold text-brand-primary mt-1">Saldo {formatPrice(balance)}</p>
        {(expense.paidAmount || expense.retention) ? <p className="text-[11px] text-muted-foreground">Valor {formatPrice(expense.amount)}{expense.retention ? ` · retención ${formatPrice(expense.retention)}` : ''}{expense.paidAmount ? ` · abonado ${formatPrice(expense.paidAmount)}` : ''}</p> : null}
      </div>
      <div>
        <label className={LABEL}>Valor a pagar</label>
        <input type="number" min={1} max={balance} value={amount} onChange={e => setAmount(e.target.value)} className={cn(INPUT, 'font-mono text-base')} />
        <div className="flex gap-1 mt-1"><Chip active={n === balance} onClick={() => setAmount(String(balance))}>Saldo total</Chip><Chip onClick={() => setAmount(String(Math.round(balance / 2)))}>Mitad</Chip></div>
      </div>
      <div>
        <label className={LABEL}>Método</label>
        <div className="flex flex-wrap gap-2">
          {['cash', 'transfer', 'card'].map(k => { const Icon = PAYMENT_META[k].icon; return <Chip key={k} active={method === k} onClick={() => setMethod(k)}><span className="flex items-center gap-1"><Icon size={13} /> {PAYMENT_META[k].label}</span></Chip>; })}
        </div>
      </div>
      <div>
        <label className={LABEL}>Fecha de pago</label>
        <input type="date" value={paidAt} onChange={e => setPaidAt(e.target.value)} className={INPUT} />
      </div>
      <div>
        <label className={LABEL}>Nota (opcional)</label>
        <input value={notes} onChange={e => setNotes(e.target.value)} className={INPUT} placeholder="Ej: pago semanal, consignación" />
      </div>
      {method === 'cash' && (
        <label className={cn('flex items-start gap-2 p-3 rounded-lg border text-xs', currentShift ? 'border-brand-accent/40 bg-brand-card cursor-pointer' : 'border-border bg-muted/30 opacity-70')}>
          <input type="checkbox" disabled={!currentShift} checked={fromCash} onChange={e => setFromCash(e.target.checked)} className="mt-0.5" />
          <span><span className="font-semibold text-brand-dark block">Descontar de la caja abierta</span><span className="text-muted-foreground">{currentShift ? 'Se registra como retiro en el turno actual.' : 'No hay turno abierto.'}</span></span>
        </label>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={pay} disabled={saving || n <= 0 || n > balance} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">{saving ? 'Registrando...' : n >= balance ? 'Confirmar pago total' : `Registrar abono de ${formatPrice(n)}`}</button>
    </Modal>
  );
};

/* ------------------------------------------------------------------ */
/* Pestaña Resumen (P&L)                                                */
/* ------------------------------------------------------------------ */
const SummaryTab = ({ goTo }: { goTo: (t: Tab) => void }) => {
  const [period, setPeriod] = useState<Period>('month');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(getColombiaTodayStr());
  const [months, setMonths] = useState<6 | 12>(6);
  const [summary, setSummary] = useState<any>(null);
  const [pnl, setPnl] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.getFinanceSummary({ period, from, to }).then(setSummary).catch(() => setSummary(null)).finally(() => setLoading(false));
  }, [period, from, to]);
  useEffect(() => { api.getPnl(months).then(setPnl).catch(() => setPnl([])); }, [months]);

  const kpis = summary ? [
    { label: 'Ventas', value: summary.sales, sub: `${summary.salesCount} comprobantes`, icon: TrendingUp, tone: 'text-brand-primary' },
    { label: 'Costo de insumos', value: summary.cogs, sub: `${pct(summary.cogs, summary.sales)}% de las ventas`, icon: Receipt, tone: 'text-amber-700' },
    { label: 'Gastos operativos', value: summary.opex + summary.other, sub: `${pct(summary.opex + summary.other, summary.sales)}% de las ventas`, icon: Wallet, tone: 'text-sky-700' },
    { label: 'Nómina', value: summary.payroll, sub: `${pct(summary.payroll, summary.sales)}% de las ventas`, icon: Landmark, tone: 'text-violet-700' },
  ] : [];

  return (
    <div className="space-y-4">
      <PeriodBar period={period} from={from} to={to} onChange={(p, f, t) => { setPeriod(p); setFrom(f); setTo(t); }} />

      {loading || !summary ? <p className="text-xs text-muted-foreground">{loading ? 'Calculando...' : 'Sin datos'}</p> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {kpis.map(k => (
              <div key={k.label} className="bg-card rounded-xl border border-border p-3.5 shadow-card">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{k.label}</p>
                  <k.icon size={15} className={k.tone} />
                </div>
                <p className={cn('font-display font-bold text-lg leading-tight', k.tone)}>{formatPrice(k.value)}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">{k.sub}</p>
              </div>
            ))}
            <div className={cn('rounded-xl border p-3.5 shadow-card col-span-2 lg:col-span-1', summary.net >= 0 ? 'bg-emerald-600 border-emerald-700 text-white' : 'bg-red-600 border-red-700 text-white')}>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide opacity-90">Utilidad neta</p>
                {summary.net >= 0 ? <TrendingUp size={15} /> : <TrendingDown size={15} />}
              </div>
              <p className="font-display font-bold text-lg leading-tight">{formatPrice(summary.net)}</p>
              <p className="text-[10px] opacity-90 mt-0.5">Margen neto {summary.netMargin}% · bruto {summary.grossMargin}%</p>
            </div>
          </div>

          <div className="grid lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-card rounded-xl border border-border p-4 shadow-card">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="font-bold text-sm text-brand-dark">Estado de resultados mes a mes</h3>
                  <p className="text-[11px] text-muted-foreground">Ventas − insumos − gastos − nómina = utilidad</p>
                </div>
                <div className="flex gap-1">
                  <Chip active={months === 6} onClick={() => setMonths(6)}>6 meses</Chip>
                  <Chip active={months === 12} onClick={() => setMonths(12)}>12 meses</Chip>
                </div>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={pnl} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={BRAND.card2} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: BRAND.muted }} />
                    <YAxis tick={{ fontSize: 10, fill: BRAND.muted }} tickFormatter={v => (v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : `${Math.round(v / 1000)}k`)} width={44} />
                    <Tooltip formatter={(v: any, name: any) => [formatPrice(Number(v)), name]} contentStyle={{ fontSize: 12, borderRadius: 10 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="sales" name="Ventas" fill={BRAND.primary} radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expenses" name="Gastos totales" fill={BRAND.accent} radius={[6, 6, 0, 0]} />
                    <Line type="monotone" dataKey="net" name="Utilidad" stroke="#059669" strokeWidth={2.5} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead><tr className="text-muted-foreground"><th className="text-left py-1 font-semibold">Mes</th><th className="text-right font-semibold">Ventas</th><th className="text-right font-semibold">Insumos</th><th className="text-right font-semibold">Operativos</th><th className="text-right font-semibold">Nómina</th><th className="text-right font-semibold">Utilidad</th><th className="text-right font-semibold">Margen</th></tr></thead>
                  <tbody>
                    {pnl.map(r => (
                      <tr key={r.month} className="border-t border-border">
                        <td className="py-1.5 font-semibold text-brand-dark">{r.label}</td>
                        <td className="text-right">{formatPrice(r.sales)}</td>
                        <td className="text-right">{formatPrice(r.cogs)}</td>
                        <td className="text-right">{formatPrice(r.opex + r.other)}</td>
                        <td className="text-right">{formatPrice(r.payroll)}</td>
                        <td className={cn('text-right font-bold', r.net >= 0 ? 'text-emerald-700' : 'text-red-600')}>{formatPrice(r.net)}</td>
                        <td className="text-right">{r.netMargin}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-4">
              <div className="bg-card rounded-xl border border-border p-4 shadow-card">
                <h3 className="font-bold text-sm text-brand-dark mb-2">Gastos por categoría</h3>
                <p className="text-[11px] text-muted-foreground mb-3">{summary.period.label} · total {formatPrice(summary.totalExpenses)}</p>
                <ul className="space-y-2">
                  {summary.byCategory.filter((c: any) => c.total > 0).map((c: any) => (
                    <li key={c.id}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-brand-dark">{c.emoji} {c.name}</span>
                        <span className="font-semibold">{formatPrice(c.total)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted mt-1 overflow-hidden">
                        <div className="h-full rounded-full bg-brand-button" style={{ width: `${pct(c.total, summary.totalExpenses)}%` }} />
                      </div>
                    </li>
                  ))}
                  {summary.byCategory.every((c: any) => c.total === 0) && <li className="text-xs text-muted-foreground">Sin gastos registrados en el período.</li>}
                </ul>
              </div>
              <button onClick={() => goTo('porpagar')} className="w-full text-left bg-card rounded-xl border border-border p-4 shadow-card hover:shadow-elevated transition-shadow">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">Cuentas por pagar</p>
                    <p className="font-display font-bold text-lg text-brand-dark">{formatPrice(summary.pendingPayables)}</p>
                    <p className="text-[10px] text-muted-foreground">{summary.pendingPayablesCount} factura(s) pendientes</p>
                  </div>
                  <CalendarClock size={22} className="text-brand-accent" />
                </div>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Pestaña Gastos                                                       */
/* ------------------------------------------------------------------ */
/** Comprobante de gasto imprimible (hoja carta): consecutivo, proveedor con NIT, cuenta contable, IVA, retención, pagos y firmas. */
async function printExpenseVoucher(e: Expense) {
  try {
    const d = await api.getExpensePayments(e.id);
    const x = d.expense, s = d.supplier, acc = d.account || {};
    const st = useStore.getState();
    const PM: Record<string, string> = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta', credit: 'Crédito', credit_note: 'Nota crédito', in_entry: 'En el mismo registro' };
    const dl = (d.lines || []) as ExpenseLine[];
    const full = dl.some(l => l.nature === 'C');
    const base = x.amount - (x.taxAmount || 0);
    const rows = [
      ['Valor antes de IVA', base], ...(x.taxAmount ? [['IVA', x.taxAmount]] : []), ['Total de la factura / soporte', x.amount],
      ...(x.retention ? [[`Retención en la fuente${x.retentionPct ? ` (${x.retentionPct}%)` : ''}`, -x.retention]] : []), ['Neto a pagar', x.amount - (x.retention || 0)],
    ] as Array<[string, number]>;
    const pays = (d.payments || []) as any[];
    const html = `
      <div class="head">
        <div class="brand">${docLogo(st.branding)}<div><h1>${escHtml(st.businessName)}</h1><div class="muted">${st.businessNit ? 'NIT ' + escHtml(st.businessNit) + ' · ' : ''}${escHtml(st.businessAddress || '')} ${st.businessPhone ? '· Tel. ' + escHtml(st.businessPhone) : ''}</div></div></div>
        <div class="num"><div class="lbl">Comprobante de gasto</div><div class="big">N.º ${expenseNumber(x.number)}</div><div class="muted">Fecha ${fmtDate(x.date)}</div></div>
      </div>
      ${x.voidedAt ? `<div class="void">ANULADO · ${escHtml(x.voidReason || '')} · ${escHtml(x.voidedBy || '')} ${fmtDate(String(x.voidedAt).slice(0, 10))}</div>` : ''}
      <div class="grid">
        <div class="box"><div class="lbl">Pagado a</div><b>${escHtml(s ? s.name : 'Sin proveedor')}</b><br>${s ? `${escHtml(s.docType || 'NIT')} ${escHtml(s.nit || '—')}${s.dv ? '-' + escHtml(s.dv) : ''}<br>${escHtml([s.address, s.city].filter(Boolean).join(', '))}${s.phone ? ' · ' + escHtml(s.phone) : ''}` : ''}</div>
        <div class="box"><div class="lbl">Concepto</div><b>${escHtml(x.description)}</b>${dl.length ? '<br>Detalle por cuenta: ver líneas' : `<br>Categoría: ${escHtml(x.categoryName)}<br>Cuenta contable: ${escHtml(acc.code || '')} ${escHtml(acc.name || '')}`}</div>
        <div class="box"><div class="lbl">Soporte</div>${x.invoiceNumber ? 'Factura N.º ' + escHtml(x.invoiceNumber) : 'Sin factura'}${x.invoiceDate ? ' del ' + fmtDate(x.invoiceDate) : ''}${x.supportDocNumber ? '<br>Documento soporte ' + escHtml(x.supportDocNumber) : ''}</div>
        <div class="box"><div class="lbl">Estado</div>${x.status === 'paid' ? 'Pagado' : 'Pendiente por pagar'}${x.dueDate && x.status !== 'paid' ? ' · vence ' + fmtDate(x.dueDate) : ''}<br>Medio: ${PM[x.paymentMethod] || x.paymentMethod}${x.fromCashRegister ? ' · salió de la caja' : ''}</div>
      </div>
      ${full ? `<table><thead><tr><th>Cuenta</th><th>Detalle</th><th class="r">Débito</th><th class="r">Crédito</th></tr></thead><tbody>${dl.map(l => `<tr><td>${escHtml(l.account)} ${escHtml(l.accountName || '')}</td><td>${escHtml(l.description || '')}${l.taxAmount ? ' · incluye IVA ' + formatPrice(l.taxAmount) : ''}</td><td class="r">${l.nature === 'C' ? '' : formatPrice(l.amount + (l.taxAmount || 0))}</td><td class="r">${l.nature === 'C' ? formatPrice(l.amount) : ''}</td></tr>`).join('')}</tbody></table>` : dl.length ? `<table><thead><tr><th>Cuenta</th><th>Detalle</th><th class="r">Valor antes de IVA</th><th class="r">IVA</th><th class="r">Total</th></tr></thead><tbody>${dl.map(l => `<tr><td>${escHtml(l.account)} ${escHtml(l.accountName || '')}</td><td>${escHtml(l.description || '')}</td><td class="r">${formatPrice(l.amount)}</td><td class="r">${l.taxAmount ? formatPrice(l.taxAmount) : ''}</td><td class="r">${formatPrice(l.amount + (l.taxAmount || 0))}</td></tr>`).join('')}</tbody></table>` : ''}
      <table><thead><tr><th>Detalle</th><th class="r">Valor</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="${i === rows.length - 1 ? 'tot' : ''}"><td>${escHtml(r[0])}</td><td class="r">${formatPrice(r[1])}</td></tr>`).join('')}
      </tbody></table>
      ${pays.length ? `<table><thead><tr><th>Pagos / abonos</th><th>Medio</th><th>Nota</th><th class="r">Valor</th></tr></thead><tbody>${pays.map(p => `<tr><td>${fmtDate(p.date)}</td><td>${PM[p.method] || p.method}</td><td>${escHtml(p.notes || '')}</td><td class="r">${formatPrice(p.amount)}</td></tr>`).join('')}<tr class="tot"><td colspan="3">Saldo pendiente</td><td class="r">${formatPrice(x.balance || 0)}</td></tr></tbody></table>` : ''}
      ${x.notes ? `<p><b>Notas:</b> ${escHtml(x.notes)}</p>` : ''}
      <div class="sign"><div>Elaboró: ${escHtml(x.createdBy || '')}</div><div>Recibí conforme (firma y documento)</div></div>
      <div class="foot">Comprobante generado por el POS · ${escHtml(st.businessName)}</div>`;
    printDocument(html, `Gasto-${expenseNumber(x.number)}`);
  } catch (err: any) { alert(err.message || 'No se pudo imprimir'); }
}

const ExpensesTab = ({ categories, suppliers, isAdmin }: { categories: ExpenseCategory[]; suppliers: Supplier[]; isAdmin: boolean }) => {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(getColombiaTodayStr());
  const [categoryId, setCategoryId] = useState(0);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<{ expenses: Expense[]; total: number }>({ expenses: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<{ open: boolean; expense: Expense | null }>({ open: false, expense: null });
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    api.getExpenses({ from, to, categoryId: categoryId || undefined, status: status || undefined, search: search || undefined })
      .then(setData).catch(e => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(load, [from, to, categoryId, status, search]);

  const refreshCurrentShift = useStore(st => st.refreshCurrentShift);
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const doVoid = async () => {
    if (!voiding) return;
    try { await api.voidExpense(voiding.id, voidReason.trim()); setVoiding(null); setVoidReason(''); refreshCurrentShift(); load(); } catch (err: any) { setError(err.message); }
  };
  void confirmDelete; void setConfirmDelete;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div><label className={LABEL}>Desde</label><input type="date" value={from} onChange={e => setFrom(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')} /></div>
        <div><label className={LABEL}>Hasta</label><input type="date" value={to} onChange={e => setTo(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')} /></div>
        <div><label className={LABEL}>Categoría</label>
          <NiceSelect value={categoryId} onChange={e => setCategoryId(Number(e.target.value))} className={cn(INPUT, 'py-1.5 text-xs')}>
            <option value={0}>Todas</option>{categories.map(c => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
          </NiceSelect></div>
        <div><label className={LABEL}>Estado</label>
          <NiceSelect value={status} onChange={e => setStatus(e.target.value)} className={cn(INPUT, 'py-1.5 text-xs')}>
            <option value="">Todos</option><option value="paid">Pagados</option><option value="pending">Pendientes</option>
          </NiceSelect></div>
        <div className="flex-1 min-w-[160px]"><label className={LABEL}>Buscar</label>
          <div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="N.º, descripción, proveedor o factura" className={cn(INPUT, 'py-1.5 text-xs pl-8')} /></div></div>
        <button onClick={() => setModal({ open: true, expense: null })} className="px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab hover:opacity-90">
          <Plus size={14} /> Nuevo gasto
        </button>
      </div>

      <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-brand-card">
          <p className="text-xs text-muted-foreground">{data.expenses.length} registro(s)</p>
          <p className="text-sm font-bold text-brand-dark">Total: {formatPrice(data.total)}</p>
        </div>
        {loading ? <p className="p-4 text-xs text-muted-foreground">Cargando...</p> : data.expenses.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground"><Receipt size={28} className="mx-auto mb-2 opacity-40" /><p className="text-sm">No hay gastos en este rango.</p></div>
        ) : (
          <ul className="divide-y divide-border">
            {data.expenses.map(e => {
              const PM = PAYMENT_META[e.paymentMethod]?.icon || Banknote;
              return (
                <li key={e.id} className={cn('flex items-center gap-3 px-4 py-2.5 hover:bg-muted/20', e.voidedAt && 'opacity-60')} data-expense-row={e.number}>
                  <div className="w-9 h-9 rounded-lg bg-brand-card border border-border flex items-center justify-center text-lg shrink-0">{e.categoryEmoji}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-brand-dark truncate"><span className="font-mono text-[11px] text-muted-foreground mr-1.5" data-expense-number>N.º {expenseNumber(e.number)}</span><span className={cn(e.voidedAt && 'line-through')}>{e.description}</span>{e.voidedAt && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold" title={e.voidReason || ''}>ANULADO</span>}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {fmtDate(e.date)} · {e.lines?.length ? <span data-expense-lines-count>{e.categoryName} ({e.lines.length} {e.lines.length === 1 ? 'línea' : 'líneas'}: {[...new Set(e.lines.map(l => l.account))].join(', ')})</span> : e.categoryName}{e.supplierName ? ` · ${e.supplierName}` : ''}{e.invoiceNumber ? ` · Fac. ${e.invoiceNumber}` : ''}{e.fromCashRegister ? ' · desde caja' : ''}{e.retention ? ` · ret. ${formatPrice(e.retention)}` : ''}{e.supportDocNumber ? ` · DS ${e.supportDocNumber}` : ''}
                    </p>
                  </div>
                  <span className="hidden sm:flex items-center gap-1 text-[11px] text-muted-foreground"><PM size={12} /> {PAYMENT_META[e.paymentMethod]?.label}</span>
                  {!e.voidedAt && <StatusPill e={e} />}
                  <p className="text-sm font-bold text-brand-primary w-24 text-right">{formatPrice(e.amount)}</p>
                  {e.docId ? <button onClick={() => api.openPurchaseDoc(e.docId!).catch(err => setError(err.message))} title={`Ver la factura (${e.docName || ''})`} data-expense-doc className="p-1.5 rounded-lg text-brand-primary hover:bg-brand-button/5"><Paperclip size={14} /></button> : null}
                  <button onClick={() => printExpenseVoucher(e)} title="Imprimir comprobante" data-print-expense className="p-1.5 rounded-lg text-muted-foreground hover:text-brand-primary hover:bg-brand-button/5"><Printer size={14} /></button>
                  {e.source === 'manual' && !e.voidedAt && (
                    <div className="flex items-center">
                      {isAdmin && <button onClick={() => setModal({ open: true, expense: e })} title="Editar" className="p-1.5 rounded-lg text-muted-foreground hover:text-brand-primary hover:bg-brand-button/5"><Edit2 size={14} /></button>}
                      <button onClick={() => { setVoiding(e); setVoidReason(''); }} title="Anular (eliminar) este gasto" data-void-expense className="p-1.5 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-50"><Trash2 size={14} /></button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {modal.open && <ExpenseModal categories={categories} suppliers={suppliers} expense={modal.expense} isAdmin={isAdmin} onClose={() => setModal({ open: false, expense: null })} onSaved={() => { setModal({ open: false, expense: null }); load(); }} />}
      {voiding && (
        <Modal title={`Anular gasto N.º ${expenseNumber(voiding.number)}`} onClose={() => setVoiding(null)}>
          <p className="text-xs text-muted-foreground">{voiding.description} · {formatPrice(voiding.amount)}</p>
          <p className="text-xs text-muted-foreground">El gasto queda ANULADO con su mismo número (así el consecutivo no tiene huecos), sale de los totales, de cuentas por pagar y de los informes, y se reversa su asiento contable. Si salió de una caja que sigue abierta, se devuelve el dinero a la caja.</p>
          <div><label className={LABEL}>Motivo de la anulación</label><input autoFocus value={voidReason} onChange={e => setVoidReason(e.target.value)} className={INPUT} placeholder="Ej. registrado dos veces, valor equivocado" data-void-reason /></div>
          <button onClick={doVoid} disabled={voidReason.trim().length < 3} className="w-full py-2.5 rounded-xl bg-red-600 text-white text-sm font-bold disabled:opacity-40" data-void-confirm>Anular gasto</button>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Pestaña Cuentas por pagar                                            */
/* ------------------------------------------------------------------ */
const PayablesTab = () => {
  const [data, setData] = useState<any>({ payables: [], total: 0, overdue: 0, dueSoon: 0 });
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState<Expense | null>(null);
  const load = () => { setLoading(true); api.getPayables().then(setData).catch(() => {}).finally(() => setLoading(false)); };
  useEffect(load, []);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-card rounded-xl border border-border p-3.5 shadow-card"><p className="text-[11px] font-semibold text-muted-foreground uppercase">Pendiente total</p><p className="font-display font-bold text-lg text-brand-dark">{formatPrice(data.total)}</p></div>
        <div className="bg-red-50 rounded-xl border border-red-200 p-3.5 shadow-card"><p className="text-[11px] font-semibold text-red-700 uppercase flex items-center gap-1"><AlertTriangle size={12} /> Vencido</p><p className="font-display font-bold text-lg text-red-700">{formatPrice(data.overdue)}</p></div>
        <div className="bg-amber-50 rounded-xl border border-amber-200 p-3.5 shadow-card"><p className="text-[11px] font-semibold text-amber-800 uppercase flex items-center gap-1"><Clock size={12} /> Próximos 7 días</p><p className="font-display font-bold text-lg text-amber-800">{formatPrice(data.dueSoon)}</p></div>
      </div>
      <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
        {loading ? <p className="p-4 text-xs text-muted-foreground">Cargando...</p> : data.payables.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground"><CheckCircle2 size={28} className="mx-auto mb-2 text-emerald-500" /><p className="text-sm">No tienes cuentas pendientes por pagar.</p></div>
        ) : (
          <ul className="divide-y divide-border">
            {data.payables.map((e: Expense) => (
              <li key={e.id} className={cn('flex items-center gap-3 px-4 py-3', e.overdue && 'bg-red-50/60')}>
                <div className="w-9 h-9 rounded-lg bg-brand-card border border-border flex items-center justify-center text-lg shrink-0">{e.categoryEmoji}</div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-brand-dark truncate"><span className="font-mono text-[11px] text-muted-foreground mr-1.5">N.º {expenseNumber(e.number)}</span>{e.description}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{e.supplierName || 'Sin proveedor'} · registrado {fmtDate(e.date)}{e.invoiceNumber ? ` · Fac. ${e.invoiceNumber}` : ''}</p>
                </div>
                <div className="text-right">
                  <p className={cn('text-[11px] font-semibold', e.overdue ? 'text-red-600' : e.dueSoon ? 'text-amber-700' : 'text-muted-foreground')}>{e.dueDate ? `Vence ${fmtDate(e.dueDate)}` : 'Sin fecha'}</p>
                  <StatusPill e={e} />
                </div>
                <div className="w-28 text-right"><p className="text-sm font-bold text-brand-primary">{formatPrice(e.balance ?? e.amount)}</p>{(e.paidAmount || 0) > 0 && <p className="text-[10px] text-muted-foreground">abonado {formatPrice(e.paidAmount || 0)}</p>}</div>
                <button onClick={() => printExpenseVoucher(e)} title="Imprimir comprobante" className="p-1.5 rounded-lg text-muted-foreground hover:text-brand-primary"><Printer size={14} /></button>
                <button onClick={() => setPaying(e)} className="px-3 py-1.5 rounded-lg bg-brand-button text-brand-on-button text-xs font-semibold whitespace-nowrap">{(e.paidAmount || 0) > 0 ? 'Abonar' : 'Pagar'}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {paying && <PayModal expense={paying} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); load(); }} />}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Pestaña Proveedores                                                  */
/* ------------------------------------------------------------------ */
const SuppliersTab = ({ suppliers, isAdmin, reload }: { suppliers: Supplier[]; isAdmin: boolean; reload: () => void }) => {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Supplier | null | 'new'>(null);
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const open = (s: Supplier | 'new') => {
    setEditing(s);
    setForm(s === 'new' ? { name: '', nit: '', phone: '', email: '', address: '', category: '', notes: '', docType: 'NIT', dv: '', legalName: '', personType: 'juridica', city: '', state: '', country: 'Colombia', postalCode: '', ciiu: '', ivaResponsible: false, regime: 'ordinario', creditDays: 0, retentionPct: 0 } : { ...s });
    setError('');
  };
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      if (editing === 'new') await api.addSupplier(form); else if (editing) await api.updateSupplier(editing.id, form);
      setEditing(null); reload();
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  const remove = async (s: Supplier) => {
    if (confirmDelete !== s.id) { setConfirmDelete(s.id); setTimeout(() => setConfirmDelete(null), 3000); return; }
    try { await api.deleteSupplier(s.id); setConfirmDelete(null); reload(); } catch (e: any) { setError(e.message); }
  };
  const list = suppliers.filter(s => !search || `${s.name} ${s.nit} ${s.category}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar proveedor" className={cn(INPUT, 'pl-8')} /></div>
        {isAdmin && <button onClick={() => open('new')} className="px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab"><Plus size={14} /> Nuevo proveedor</button>}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {list.map(s => (
          <div key={s.id} className={cn('bg-card rounded-xl border border-border p-4 shadow-card', !s.active && 'opacity-50')}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-brand-button/10 text-brand-primary flex items-center justify-center shrink-0"><Truck size={18} /></div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-brand-dark truncate">{s.name}</p>
                <p className="text-[11px] text-muted-foreground truncate">{s.category || 'Sin categoría'}{s.nit ? ` · ${s.docType || 'NIT'} ${s.nit}${s.dv ? '-' + s.dv : ''}` : ''}</p>
                <span className={cn('inline-block mt-0.5 text-[9px] px-1.5 py-0.5 rounded-full font-semibold', s.rutComplete ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')}>{s.rutComplete ? 'RUT completo' : 'Faltan datos del RUT'}</span>
                {s.phone && <p className="text-[11px] text-muted-foreground">{s.phone}</p>}
              </div>
              {isAdmin && (
                <div className="flex">
                  <button onClick={() => open(s)} className="p-1.5 text-muted-foreground hover:text-brand-primary"><Edit2 size={14} /></button>
                  <button onClick={() => remove(s)} className={cn('p-1.5 rounded-lg', confirmDelete === s.id ? 'bg-red-600 text-white' : 'text-muted-foreground hover:text-red-600')}><Trash2 size={14} /></button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3 text-[11px]">
              <div className="bg-brand-card rounded-lg p-2"><p className="text-muted-foreground">Comprado</p><p className="font-bold text-brand-dark">{formatPrice(s.totalPurchased)}</p><p className="text-muted-foreground">{s.purchases} compra(s)</p></div>
              <div className={cn('rounded-lg p-2', s.pendingAmount > 0 ? 'bg-amber-50' : 'bg-brand-card')}><p className="text-muted-foreground">Por pagar</p><p className={cn('font-bold', s.pendingAmount > 0 ? 'text-amber-800' : 'text-brand-dark')}>{formatPrice(s.pendingAmount)}</p><p className="text-muted-foreground">Última: {fmtDate(s.lastPurchase)}</p></div>
            </div>
          </div>
        ))}
        {list.length === 0 && <p className="text-xs text-muted-foreground">No hay proveedores registrados.</p>}
      </div>
      {editing && (
        <Modal title={editing === 'new' ? 'Nuevo proveedor' : 'Editar proveedor'} onClose={() => setEditing(null)} wide>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="col-span-2 sm:col-span-4 flex gap-2">
              <Chip active={form.personType !== 'natural'} onClick={() => setForm({ ...form, personType: 'juridica', docType: 'NIT' })}>Persona jurídica (NIT)</Chip>
              <Chip active={form.personType === 'natural'} onClick={() => setForm({ ...form, personType: 'natural', docType: form.docType === 'NIT' ? 'CC' : form.docType })}>Persona natural</Chip>
            </div>
            <div className="col-span-2 sm:col-span-3"><label className={LABEL}>{form.personType === 'natural' ? 'Nombre completo' : 'Razón social'}</label><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Tipo doc.</label><NiceSelect value={form.docType || ''} onChange={e => setForm({ ...form, docType: e.target.value })} className={INPUT}><option value="">—</option>{['NIT', 'CC', 'CE', 'PAS', 'TI', 'PEP', 'NUIP'].map(d => <option key={d} value={d}>{d}</option>)}</NiceSelect></div>
            <div className="col-span-2"><label className={LABEL}>{form.docType === 'NIT' ? 'NIT' : 'Número de documento'}</label><input value={form.nit} onChange={e => setForm({ ...form, nit: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>
            <div><label className={LABEL}>DV</label><input value={form.dv || ''} onChange={e => setForm({ ...form, dv: e.target.value.replace(/\D/g, '').slice(0, 1) })} className={cn(INPUT, 'font-mono')} /></div>
            <div><label className={LABEL}>Qué provee</label><input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} placeholder="Insumos, empaques..." className={INPUT} /></div>
            {form.personType !== 'natural' && <div className="col-span-2 sm:col-span-4"><label className={LABEL}>Nombre comercial (si difiere)</label><input value={form.legalName || ''} onChange={e => setForm({ ...form, legalName: e.target.value })} className={INPUT} /></div>}
            <div className="col-span-2"><label className={LABEL}>Dirección</label><input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Ciudad</label><input value={form.city || ''} onChange={e => setForm({ ...form, city: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Departamento</label><input value={form.state || ''} onChange={e => setForm({ ...form, state: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Código postal</label><input value={form.postalCode || ''} onChange={e => setForm({ ...form, postalCode: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Teléfono</label><input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} className={INPUT} /></div>
            <div className="col-span-2"><label className={LABEL}>Correo</label><input value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Actividad económica (CIIU)</label><input value={form.ciiu || ''} onChange={e => setForm({ ...form, ciiu: e.target.value })} placeholder="Ej: 1040" className={cn(INPUT, 'font-mono')} /></div>
            <div><label className={LABEL}>Régimen</label><NiceSelect value={form.regime || ''} onChange={e => setForm({ ...form, regime: e.target.value })} className={INPUT}><option value="">—</option><option value="ordinario">Ordinario (responsable IVA)</option><option value="simple">Régimen simple</option><option value="no_responsable">No responsable de IVA</option></NiceSelect></div>
            <div><label className={LABEL}>Días de crédito</label><input type="number" min={0} value={form.creditDays ?? 0} onChange={e => setForm({ ...form, creditDays: Number(e.target.value) })} className={cn(INPUT, 'font-mono')} /></div>
            <div><label className={LABEL}>Retención en la fuente %</label><input type="number" min={0} max={100} step={0.1} value={form.retentionPct ?? 0} onChange={e => setForm({ ...form, retentionPct: Number(e.target.value) })} className={cn(INPUT, 'font-mono')} /></div>
            <label className="col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={Boolean(form.ivaResponsible)} onChange={e => setForm({ ...form, ivaResponsible: e.target.checked, regime: e.target.checked && form.regime === 'no_responsable' ? 'ordinario' : form.regime })} /> Responsable de IVA (sus facturas traen IVA)</label>
            <div className="col-span-2 sm:col-span-4"><label className={LABEL}>Notas</label><input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={INPUT} /></div>
          </div>
          <p className="text-[10px] text-muted-foreground">Dirección, ciudad, teléfono, correo y actividad económica son los datos que pide la información exógena y el documento soporte.</p>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button onClick={save} disabled={saving || !form.name || form.name.trim().length < 2} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">{saving ? 'Guardando...' : 'Guardar'}</button>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Pestaña Categorías                                                   */
/* ------------------------------------------------------------------ */
const CategoriesTab = ({ categories, reload }: { categories: ExpenseCategory[]; reload: () => void }) => {
  const [form, setForm] = useState<{ id: number | null; name: string; emoji: string; kind: Kind; plGroup: PlGroup }>({ id: null, name: '', emoji: '💸', kind: 'opex', plGroup: 'admin' });
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try {
      if (form.id) await api.updateExpenseCategory(form.id, form); else await api.addExpenseCategory(form);
      setShowForm(false); setForm({ id: null, name: '', emoji: '💸', kind: 'opex', plGroup: 'admin' }); reload();
    } catch (e: any) { setError(e.message); }
  };
  const remove = async (c: ExpenseCategory) => {
    if (!window.confirm(`¿Eliminar la categoría "${c.name}"?`)) return;
    try { await api.deleteExpenseCategory(c.id); reload(); } catch (e: any) { setError(e.message); }
  };
  return (
    <div className="max-w-xl space-y-3">
      <div className="bg-card rounded-xl border border-border p-4 shadow-card space-y-2">
        <div className="flex items-center justify-between">
          <div><h3 className="font-bold text-sm">Categorías de gasto</h3><p className="text-[11px] text-muted-foreground">El tipo y el grupo definen dónde cae cada gasto en el estado de resultados.</p></div>
          <button onClick={() => { setForm({ id: null, name: '', emoji: '💸', kind: 'opex', plGroup: 'admin' }); setShowForm(true); }} className="text-xs text-primary font-medium flex items-center gap-1"><Plus size={14} /> Agregar</button>
        </div>
        {categories.filter(c => !isLinesCat(c)).map(c => (
          <div key={c.id} className="flex items-center gap-2 p-2 rounded-lg bg-muted/30">
            <span className="text-lg">{c.emoji}</span>
            <span className="text-sm font-medium flex-1">{c.name}</span>
            <span className="text-[10px] text-muted-foreground hidden sm:inline">{PL_GROUP_META[c.plGroup || defaultGroup(c.kind)]}</span>
            <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-semibold', KIND_META[c.kind].className)}>{KIND_META[c.kind].short}</span>
            <button onClick={() => { setForm({ id: c.id, name: c.name, emoji: c.emoji, kind: c.kind, plGroup: c.plGroup || defaultGroup(c.kind) }); setShowForm(true); }} className="text-muted-foreground hover:text-primary"><Edit2 size={14} /></button>
            {!c.isSystem && <button onClick={() => remove(c)} className="text-muted-foreground hover:text-destructive"><Trash2 size={14} /></button>}
          </div>
        ))}
        {showForm && (
          <div className="p-3 rounded-lg border border-primary/20 bg-primary/5 space-y-2">
            <div className="grid grid-cols-4 gap-2">
              <div><label className={LABEL}>Emoji</label><input value={form.emoji} onChange={e => setForm({ ...form, emoji: e.target.value })} className={cn(INPUT, 'text-center')} /></div>
              <div className="col-span-3"><label className={LABEL}>Nombre</label><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={INPUT} /></div>
            </div>
            <div><label className={LABEL}>Tipo</label>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(KIND_META) as Kind[]).map(k => <Chip key={k} active={form.kind === k} onClick={() => setForm({ ...form, kind: k, plGroup: defaultGroup(k) })} className="justify-start text-left">{KIND_META[k].label}</Chip>)}
              </div></div>
            <div><label className={LABEL}>Grupo en el estado de resultados</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {(Object.keys(PL_GROUP_META) as PlGroup[]).map(g => <Chip key={g} active={form.plGroup === g} onClick={() => setForm({ ...form, plGroup: g })} className="justify-start text-left">{PL_GROUP_META[g]}</Chip>)}
              </div></div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button onClick={save} disabled={form.name.trim().length < 2} className="flex-1 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold disabled:opacity-40">{form.id ? 'Guardar' : 'Crear categoría'}</button>
              <button onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg border border-border text-xs">Cancelar</button>
            </div>
          </div>
        )}
        {error && !showForm && <p className="text-xs text-red-600">{error}</p>}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Página                                                               */
/* ------------------------------------------------------------------ */
const FinancePage = () => {
  const user = useStore(s => s.user);
  const isAdmin = user?.role === 'admin';
  const [tab, setTab] = useState<Tab>(isAdmin ? 'resumen' : 'gastos');
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  const loadCategories = () => api.getExpenseCategories().then(setCategories).catch(() => {});
  const loadSuppliers = () => api.getSuppliers(undefined, true).then(setSuppliers).catch(() => {});
  useEffect(() => { loadCategories(); loadSuppliers(); }, []);

  const tabs = useMemo(() => [
    { id: 'resumen' as Tab, label: 'Resumen', icon: Landmark, admin: true },
    { id: 'contabilidad' as Tab, label: 'Informe contable', icon: BookOpen, admin: true },
    { id: 'balances' as Tab, label: 'Balances', icon: Scale, admin: true },
    { id: 'diario' as Tab, label: 'Libro diario', icon: BookMarked, admin: true },
    { id: 'cartera' as Tab, label: 'Cartera', icon: HandCoins },
    { id: 'plan' as Tab, label: 'Plan de cuentas', icon: ListTree, admin: true },
    { id: 'gastos' as Tab, label: 'Gastos', icon: Receipt },
    { id: 'porpagar' as Tab, label: 'Por pagar', icon: CalendarClock },
    { id: 'proveedores' as Tab, label: 'Proveedores', icon: Truck },
    { id: 'categorias' as Tab, label: 'Categorías', icon: FolderOpen, admin: true },
  ].filter(t => !t.admin || isAdmin), [isAdmin]);

  return (
    <div className="space-y-4 font-sans">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="font-display font-bold text-lg text-brand-dark">Finanzas</h2>
          <p className="text-xs text-muted-foreground">Gastos, proveedores, cartera, contabilidad de partida doble (PUC) y estados financieros.</p>
        </div>
        <div className="flex gap-1 overflow-x-auto">
          {tabs.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={cn('px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap border transition-all',
                tab === t.id ? 'bg-brand-button text-brand-on-button border-brand-primary shadow-card' : 'bg-card text-brand-dark border-border hover:bg-muted/40')}>
              <t.icon size={14} /> {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'resumen' && isAdmin && <SummaryTab goTo={setTab} />}
      {tab === 'contabilidad' && isAdmin && <AccountingTab />}
      {tab === 'balances' && isAdmin && <LedgerReportsTab />}
      {tab === 'diario' && isAdmin && <JournalTab />}
      {tab === 'cartera' && <CarteraTab isAdmin={isAdmin} />}
      {tab === 'plan' && isAdmin && <AccountsTab />}
      {tab === 'gastos' && <ExpensesTab categories={categories} suppliers={suppliers.filter(s => s.active)} isAdmin={isAdmin} />}
      {tab === 'porpagar' && <PayablesTab />}
      {tab === 'proveedores' && <SuppliersTab suppliers={suppliers} isAdmin={isAdmin} reload={loadSuppliers} />}
      {tab === 'categorias' && isAdmin && <CategoriesTab categories={categories} reload={loadCategories} />}
      <p className="text-[10px] text-muted-foreground flex items-center gap-1"><Filter size={10} /> Los gastos cuentan en el estado de resultados por su fecha, estén pagados o pendientes.</p>
    </div>
  );
};

export default FinancePage;
