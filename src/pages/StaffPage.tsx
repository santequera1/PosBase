import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Edit2, Trash2, UsersRound, CalendarCheck, HandCoins, PiggyBank, FileSpreadsheet, Search, Banknote, ArrowLeftRight, CreditCard,
  CheckCircle2, Clock, AlertTriangle, Calculator, Link2, Info, Settings2, ClipboardList, Upload, CalendarDays, Gift,
} from 'lucide-react';
import { TipsAccountPanel, NoveltiesTab, ImportEmployeesModal, LoansPanel } from '@/components/staff/StaffExtras';
import { EmployeeDetail } from '@/components/staff/EmployeeDetail';
import { HolidaysTab } from '@/components/staff/HolidaysTab';
import { PrimaTab } from '@/components/staff/PrimaTab';
import { downloadXlsx } from '@/lib/xlsx';
import { openPayslip } from '@/lib/payslip';
import { api } from '@/lib/api';
import { useStore } from '@/store/useStore';
import { formatPrice, getColombiaTodayStr } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Modal, Chip, KpiCard, INPUT, LABEL, fmtDate, fmtTime, periodPresets } from '@/components/common/Primitives';
import { NiceSelect } from '@/components/ui/nice-select';

/* ------------------------------------------------------------------ */
/* Tipos y constantes                                                   */
/* ------------------------------------------------------------------ */
type Tab = 'colaboradores' | 'asistencia' | 'propinas' | 'anticipos' | 'novedades' | 'festivos' | 'liquidaciones' | 'prima';
type PayMode = 'monthly' | 'biweekly' | 'per_shift' | 'per_day' | 'hourly';

interface Employee {
  id: number; userId: number | null; name: string; document: string; phone: string; email: string; position: string;
  payMode: PayMode; payModeLabel: string; baseAmount: number; startDate: string | null; active: boolean; notes: string;
  monthAttendance: number; monthHours: number; unsettledAdvances: number; loansBalance?: number; consumosBalance?: number;
  hoursPerDay: number; overtime: boolean; legalDeductions: boolean; transportAllowance: boolean; tipPoints: number; bankAccount?: string;
  /** Sede donde trabaja (null = todas o la de su usuario) */
  branchId?: number | null;
}

const PAY_MODES: Array<{ id: PayMode; label: string; hint: string }> = [
  { id: 'per_shift', label: 'Por turno', hint: 'Se paga cada turno/asistencia registrada' },
  { id: 'per_day', label: 'Por día', hint: 'Igual que por turno, cuenta días asistidos' },
  { id: 'hourly', label: 'Por hora', hint: 'Se multiplican las horas registradas' },
  { id: 'biweekly', label: 'Quincenal fijo', hint: 'Sueldo de la quincena (15 días); con faltas se paga por días' },
  { id: 'monthly', label: 'Mensual fijo', hint: 'Sueldo del mes; cada quincena se paga la mitad o los días trabajados' },
];
const POSITIONS = ['Mesero', 'Cajero', 'Cocina', 'Auxiliar de cocina', 'Bartender', 'Administrador', 'Domiciliario', 'Oficios varios', 'Heladero', 'Ayudante', 'Otro'];
const METHOD_META: Record<string, { label: string; icon: any }> = {
  cash: { label: 'Efectivo', icon: Banknote },
  transfer: { label: 'Transferencia', icon: ArrowLeftRight },
  card: { label: 'Tarjeta / datáfono', icon: CreditCard },
};

const unitLabel = (m: PayMode) => ({ monthly: 'mes', biweekly: 'quincena', per_shift: 'turno', per_day: 'día', hourly: 'hora' }[m]);

/* ------------------------------------------------------------------ */
/* Colaboradores                                                        */
/* ------------------------------------------------------------------ */
const EmployeeModal = ({ employee, users, onClose, onSaved }: { employee: Employee | null; users: any[]; onClose: () => void; onSaved: () => void }) => {
  const [form, setForm] = useState<any>({
    name: employee?.name || '', document: employee?.document || '', phone: employee?.phone || '', email: employee?.email || '',
    position: employee?.position || 'Cajero', payMode: employee?.payMode || 'per_shift', baseAmount: employee ? String(employee.baseAmount) : '',
    startDate: employee?.startDate || '', userId: employee?.userId || 0, notes: employee?.notes || '', active: employee ? employee.active : true,
    hoursPerDay: employee ? String(employee.hoursPerDay || 8) : '8', overtime: employee ? employee.overtime : true,
    legalDeductions: employee ? employee.legalDeductions : false, transportAllowance: employee ? employee.transportAllowance : false,
    tipPoints: employee ? String(employee.tipPoints ?? 1) : '1',
    bankAccount: employee?.bankAccount || '',
    branchId: employee?.branchId ? String(employee.branchId) : '',
  });
  const branches = useStore(s => s.branches);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (p: any) => setForm((f: any) => ({ ...f, ...p }));
  const save = async () => {
    setSaving(true); setError('');
    try {
      const payload = { ...form, baseAmount: Number(form.baseAmount) || 0, userId: form.userId || null, startDate: form.startDate || null, hoursPerDay: Number(form.hoursPerDay) || 8, tipPoints: form.tipPoints === '' ? 1 : Number(form.tipPoints), branchId: form.branchId ? Number(form.branchId) : null };
      if (employee) await api.updateEmployee(employee.id, payload); else await api.addEmployee(payload);
      onSaved();
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  return (
    <Modal title={employee ? `Editar a ${employee.name}` : 'Nuevo colaborador'} onClose={onClose} wide>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2"><label className={LABEL}>Nombre completo</label><input value={form.name} onChange={e => set({ name: e.target.value })} className={INPUT} /></div>
        <div><label className={LABEL}>Documento</label><input value={form.document} onChange={e => set({ document: e.target.value })} className={INPUT} /></div>
        <div><label className={LABEL}>Teléfono</label><input value={form.phone} onChange={e => set({ phone: e.target.value })} className={INPUT} /></div>
        <div><label className={LABEL}>Cargo</label>
          <NiceSelect value={form.position} onChange={e => set({ position: e.target.value })} className={INPUT}>{[...new Set([...POSITIONS, form.position].filter(Boolean))].map(p => <option key={p}>{p}</option>)}</NiceSelect></div>
        <div><label className={LABEL}>Fecha de ingreso</label><input type="date" value={form.startDate} onChange={e => set({ startDate: e.target.value })} className={INPUT} /></div>
        <div className="sm:col-span-2">
          <label className={LABEL}>Modalidad de pago</label>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {PAY_MODES.map(m => (
              <button key={m.id} type="button" onClick={() => set({ payMode: m.id })} className={cn('p-2 rounded-lg border text-left', form.payMode === m.id ? 'border-brand-primary bg-brand-button/5' : 'border-border')}>
                <span className="block text-xs font-semibold text-brand-dark">{m.label}</span>
                <span className="block text-[10px] text-muted-foreground leading-tight">{m.hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div><label className={LABEL}>Valor por {unitLabel(form.payMode)}</label><input type="number" min={0} value={form.baseAmount} onChange={e => set({ baseAmount: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>
        <div>
          <label className={cn(LABEL, 'flex items-center gap-1')}><Link2 size={12} /> Usuario del sistema (opcional)</label>
          <NiceSelect value={form.userId} onChange={e => set({ userId: Number(e.target.value) })} className={INPUT}>
            <option value={0}>— Sin vincular —</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.name} (@{u.username})</option>)}
          </NiceSelect>
          <p className="text-[10px] text-muted-foreground mt-1">Si se vincula, la asistencia se registra sola al abrir y cerrar caja.</p>
        </div>
        <div><label className={LABEL}>Jornada ordinaria (horas por día)</label><input type="number" min={1} max={16} step={0.5} value={form.hoursPerDay} onChange={e => set({ hoursPerDay: e.target.value })} className={cn(INPUT, 'font-mono')} /><p className="text-[10px] text-muted-foreground mt-1">Lo que pase de estas horas en un día se paga como hora extra.</p></div>
        <div className="sm:col-span-2 grid sm:grid-cols-3 gap-2 text-xs">
          <label className={cn('flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer', form.overtime ? 'border-brand-primary/40 bg-brand-button/5' : 'border-border')}><input type="checkbox" checked={!!form.overtime} onChange={e => set({ overtime: e.target.checked })} className="mt-0.5" /><span><span className="block font-semibold text-brand-dark">Extras y recargos</span><span className="text-muted-foreground">Calcula horas extra, recargo nocturno y dominical/festivo según la asistencia.</span></span></label>
          <label className={cn('flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer', form.legalDeductions ? 'border-brand-primary/40 bg-brand-button/5' : 'border-border')}><input type="checkbox" checked={!!form.legalDeductions} onChange={e => set({ legalDeductions: e.target.checked })} className="mt-0.5" /><span><span className="block font-semibold text-brand-dark">Salud y pensión</span><span className="text-muted-foreground">Descuenta el aporte del trabajador (4% + 4%) sobre sueldo y extras.</span></span></label>
          <label className={cn('flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer', form.transportAllowance ? 'border-brand-primary/40 bg-brand-button/5' : 'border-border')}><input type="checkbox" checked={!!form.transportAllowance} onChange={e => set({ transportAllowance: e.target.checked })} className="mt-0.5" /><span><span className="block font-semibold text-brand-dark">Auxilio de transporte</span><span className="text-muted-foreground">Se suma si gana hasta 2 salarios mínimos.</span></span></label>
        </div>
        <div><label className={LABEL}>Número de cuenta (pago de nómina)</label><input value={form.bankAccount} onChange={e => set({ bankAccount: e.target.value })} className={cn(INPUT, 'font-mono')} data-bank-account /></div>
        <div><label className={LABEL}>Puntos para la propina común</label><input type="number" min={0} max={100} step={0.5} value={form.tipPoints} onChange={e => set({ tipPoints: e.target.value })} className={cn(INPUT, 'font-mono')} data-tip-points /><p className="text-[10px] text-muted-foreground mt-1">Solo si la propina se reparte por puntos (Personal → Propinas). 0 = no participa.</p></div>
        {branches.length > 1 && (
          <div className="sm:col-span-2" data-employee-branch><label className={LABEL}>Sede donde trabaja</label>
            <NiceSelect value={form.branchId} onChange={e => set({ branchId: e.target.value })} className={INPUT}>
              <option value="">Todas las sedes (o la de su usuario)</option>
              {branches.filter(b => b.active).map(b => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
            </NiceSelect>
            <p className="text-[10px] text-muted-foreground mt-1">Cada sede ve solo a sus meseros y domiciliarios al abrir mesas y pedidos.</p></div>
        )}
        <div className="sm:col-span-2"><label className={LABEL}>Notas</label><input value={form.notes} onChange={e => set({ notes: e.target.value })} className={INPUT} /></div>
        {employee && (
          <label className="sm:col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} /> Colaborador activo</label>
        )}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={save} disabled={saving || form.name.trim().length < 2} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">{saving ? 'Guardando...' : 'Guardar'}</button>
    </Modal>
  );
};

const EmployeesTab = ({ employees, reload }: { employees: Employee[]; reload: () => void }) => {
  const [users, setUsers] = useState<any[]>([]);
  const [modal, setModal] = useState<{ open: boolean; employee: Employee | null }>({ open: false, employee: null });
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [importing, setImporting] = useState(false);
  const [account, setAccount] = useState<Employee | null>(null);
  useEffect(() => { api.getUsers().then(setUsers).catch(() => {}); }, []);
  const remove = async (e: Employee) => {
    if (confirmDelete !== e.id) { setConfirmDelete(e.id); setTimeout(() => setConfirmDelete(null), 3000); return; }
    try { await api.deleteEmployee(e.id); setConfirmDelete(null); reload(); } catch (err: any) { setError(err.message); }
  };
  const list = employees.filter(e => showInactive || e.active);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-xs text-muted-foreground flex items-center gap-1"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} /> Mostrar inactivos</label>
        <div className="flex gap-2">
          <button onClick={() => setImporting(true)} data-import-employees className="px-3 py-2 rounded-lg border border-border bg-white text-xs font-semibold flex items-center gap-1.5"><Upload size={14} /> Importar desde Excel</button>
          <button onClick={() => setModal({ open: true, employee: null })} className="px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab"><Plus size={14} /> Nuevo colaborador</button>
        </div>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {list.map(e => (
          <div key={e.id} className={cn('bg-card rounded-xl border border-border p-4 shadow-card', !e.active && 'opacity-50')}>
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-full bg-brand-accent/30 text-brand-dark flex items-center justify-center text-base font-bold shrink-0">{e.name.split(' ').map(p => p[0]).slice(0, 2).join('')}</div>
              <div className="flex-1 min-w-0">
                <button onClick={() => setAccount(e)} className="text-sm font-bold text-brand-dark truncate hover:underline text-left max-w-full block" title="Ver detalle" data-employee-name={e.id}>{e.name}</button>
                <p className="text-[11px] text-muted-foreground">{e.position}{e.userId ? ' · vinculado al sistema' : ''}{e.tipPoints !== 1 ? ` · ${e.tipPoints} pts propina` : ''}</p>
                <p className="text-[11px] text-brand-primary font-semibold">{e.payModeLabel}: {formatPrice(e.baseAmount)}</p>
              </div>
              <div className="flex">
                <button onClick={() => setModal({ open: true, employee: e })} className="p-1.5 text-muted-foreground hover:text-brand-primary"><Edit2 size={14} /></button>
                <button onClick={() => remove(e)} className={cn('p-1.5 rounded-lg', confirmDelete === e.id ? 'bg-red-600 text-white' : 'text-muted-foreground hover:text-red-600')}><Trash2 size={14} /></button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3 text-[11px]">
              <div className="bg-brand-card rounded-lg p-2"><p className="text-muted-foreground">Asistencias este mes</p><p className="font-bold text-brand-dark">{e.monthAttendance} {e.payMode === 'hourly' ? `· ${e.monthHours} h` : ''}</p></div>
              <div className={cn('rounded-lg p-2', e.unsettledAdvances > 0 ? 'bg-amber-50' : 'bg-brand-card')}><p className="text-muted-foreground">Anticipos por descontar</p><p className={cn('font-bold', e.unsettledAdvances > 0 ? 'text-amber-800' : 'text-brand-dark')}>{formatPrice(e.unsettledAdvances)}</p></div>
              <div className={cn('rounded-lg p-2', (e.loansBalance || 0) > 0 ? 'bg-amber-50' : 'bg-brand-card')}><p className="text-muted-foreground">Préstamos (saldo)</p><p className={cn('font-bold', (e.loansBalance || 0) > 0 ? 'text-amber-800' : 'text-brand-dark')}>{formatPrice(e.loansBalance || 0)}</p></div>
              <div className={cn('rounded-lg p-2', (e.consumosBalance || 0) > 0 ? 'bg-amber-50' : 'bg-brand-card')}><p className="text-muted-foreground">Consumos por nómina</p><p className={cn('font-bold', (e.consumosBalance || 0) > 0 ? 'text-amber-800' : 'text-brand-dark')}>{formatPrice(e.consumosBalance || 0)}</p></div>
            </div>
            <button onClick={() => setAccount(e)} className="mt-2 w-full py-1.5 rounded-lg border border-border text-xs font-semibold text-brand-dark hover:bg-brand-card flex items-center justify-center gap-1.5" data-employee-account={e.id}><HandCoins size={13} /> Ver detalle · préstamos y consumos</button>
          </div>
        ))}
        {list.length === 0 && <p className="text-xs text-muted-foreground">Aún no hay colaboradores registrados.</p>}
      </div>
      {modal.open && <EmployeeModal employee={modal.employee} users={users} onClose={() => setModal({ open: false, employee: null })} onSaved={() => { setModal({ open: false, employee: null }); reload(); }} />}
      {importing && <ImportEmployeesModal onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
      {account && <EmployeeDetail employee={account} onClose={() => { setAccount(null); reload(); }} onEdit={() => { const e = account; setAccount(null); setModal({ open: true, employee: e }); }} />}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Asistencia                                                           */
/* ------------------------------------------------------------------ */
const AttendanceTab = ({ employees }: { employees: Employee[] }) => {
  const today = getColombiaTodayStr();
  const presets = periodPresets(today);
  const [from, setFrom] = useState(presets[2].from);
  const [to, setTo] = useState(today);
  const [employeeId, setEmployeeId] = useState(0);
  const [rows, setRows] = useState<any[]>([]);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ employeeId: employees[0]?.id || 0, date: today, checkIn: '', checkOut: '', hours: '', notes: '' });
  const [error, setError] = useState('');
  const load = () => api.getAttendance({ from, to, employeeId: employeeId || undefined }).then(setRows).catch(() => {});
  useEffect(() => { load(); }, [from, to, employeeId]);
  useEffect(() => { if (!form.employeeId && employees[0]) setForm(f => ({ ...f, employeeId: employees[0].id })); }, [employees]);
  const save = async () => {
    setError('');
    try { await api.addAttendance(form); setShow(false); load(); } catch (e: any) { setError(e.message); }
  };
  const remove = async (id: number) => { if (!window.confirm('¿Eliminar este registro de asistencia?')) return; await api.deleteAttendance(id); load(); };
  const byDate = useMemo(() => rows.reduce((acc: Record<string, any[]>, r) => { (acc[r.date] = acc[r.date] || []).push(r); return acc; }, {} as Record<string, any[]>), [rows]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        {presets.map(p => <Chip key={p.label} active={from === p.from && to === p.to} onClick={() => { setFrom(p.from); setTo(p.to); }}>{p.label}</Chip>)}
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={cn(INPUT, 'w-auto py-1.5 text-xs')} />
        <input type="date" value={to} onChange={e => setTo(e.target.value)} className={cn(INPUT, 'w-auto py-1.5 text-xs')} />
        <NiceSelect value={employeeId} onChange={e => setEmployeeId(Number(e.target.value))} className={cn(INPUT, 'w-auto py-1.5 text-xs')}>
          <option value={0}>Todos</option>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </NiceSelect>
        <button onClick={() => setShow(true)} className="ml-auto px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab"><Plus size={14} /> Registrar asistencia</button>
      </div>
      <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Info size={11} /> Al abrir caja con un usuario vinculado a un colaborador, la asistencia del día se registra automáticamente; al cerrar se calculan las horas.</p>
      <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
        {rows.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">Sin registros en el rango.</p> : (
          <ul className="divide-y divide-border">
            {(Object.entries(byDate) as Array<[string, any[]]>).map(([date, list]) => (
              <li key={date} className="px-4 py-2.5">
                <p className="text-[11px] font-bold text-brand-primary mb-1.5">{fmtDate(date)}</p>
                <div className="flex flex-wrap gap-2">
                  {list.map(r => (
                    <div key={r.id} className="flex items-center gap-2 pl-3 pr-1 py-1 rounded-full bg-brand-card border border-border text-xs">
                      <CalendarCheck size={13} className="text-emerald-600" />
                      <span className="font-semibold text-brand-dark">{r.employeeName}</span>
                      <span className="text-muted-foreground">{fmtTime(r.checkIn)}–{fmtTime(r.checkOut)}{r.hours ? ` · ${r.hours} h` : ''}{r.source === 'auto' ? ' · auto' : ''}</span>
                      <button onClick={() => remove(r.id)} className="w-6 h-6 rounded-full hover:bg-red-50 text-muted-foreground hover:text-red-600 flex items-center justify-center"><Trash2 size={11} /></button>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {show && (
        <Modal title="Registrar asistencia" onClose={() => setShow(false)}>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><label className={LABEL}>Colaborador</label>
              <NiceSelect value={form.employeeId} onChange={e => setForm({ ...form, employeeId: Number(e.target.value) })} className={INPUT}>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</NiceSelect></div>
            <div className="col-span-2"><label className={LABEL}>Fecha</label><input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Entrada</label><input type="time" value={form.checkIn} onChange={e => setForm({ ...form, checkIn: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Salida</label><input type="time" value={form.checkOut} onChange={e => setForm({ ...form, checkOut: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Horas (si no hay entrada/salida)</label><input type="number" step="0.5" value={form.hours} onChange={e => setForm({ ...form, hours: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Notas</label><input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={INPUT} /></div>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button onClick={save} disabled={!form.employeeId} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">Guardar</button>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Propinas                                                             */
/* ------------------------------------------------------------------ */
const TipsTab = ({ employees, isAdmin }: { employees: Employee[]; isAdmin: boolean }) => {
  const today = getColombiaTodayStr();
  const presets = periodPresets(today);
  const [from, setFrom] = useState(presets[2].from);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<any>({ tips: [], total: 0, common: 0, direct: 0 });
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ date: today, amount: '', employeeId: 0, method: 'cash', notes: '' });
  const [error, setError] = useState('');
  const load = () => api.getTips({ from, to }).then(setData).catch(() => {});
  useEffect(() => { load(); }, [from, to]);
  const save = async () => {
    setError('');
    try { await api.addTip({ ...form, amount: Number(form.amount), employeeId: form.employeeId || null }); setShow(false); setForm({ ...form, amount: '', notes: '' }); load(); } catch (e: any) { setError(e.message); }
  };
  const remove = async (id: number) => { if (!window.confirm('¿Eliminar esta propina?')) return; await api.deleteTip(id); load(); };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        {presets.map(p => <Chip key={p.label} active={from === p.from && to === p.to} onClick={() => { setFrom(p.from); setTo(p.to); }}>{p.label}</Chip>)}
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={cn(INPUT, 'w-auto py-1.5 text-xs')} />
        <input type="date" value={to} onChange={e => setTo(e.target.value)} className={cn(INPUT, 'w-auto py-1.5 text-xs')} />
        <button onClick={() => setShow(true)} className="ml-auto px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab"><Plus size={14} /> Registrar propina</button>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <KpiCard label="Total propinas" value={formatPrice(data.total)} />
        <KpiCard label="Comunes (se reparten)" value={formatPrice(data.common)} sub="Entre quienes asistieron ese día" />
        <KpiCard label="Directas" value={formatPrice(data.direct)} sub="Asignadas a una persona" />
      </div>
      <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
        {data.tips.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">Sin propinas en el rango.</p> : (
          <ul className="divide-y divide-border">
            {data.tips.map((t: any) => {
              const Icon = METHOD_META[t.method]?.icon || Banknote;
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="w-9 h-9 rounded-lg bg-brand-accent/25 text-brand-dark flex items-center justify-center shrink-0"><HandCoins size={16} /></div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-brand-dark">{t.employeeName || 'Propina común (bote)'}</p>
                    <p className="text-[11px] text-muted-foreground">{fmtDate(t.date)} · <Icon size={11} className="inline" /> {METHOD_META[t.method]?.label}{t.notes ? ` · ${t.notes}` : ''}</p>
                  </div>
                  <p className="text-sm font-bold text-brand-primary">{formatPrice(t.amount)}</p>
                  {isAdmin && <button onClick={() => remove(t.id)} className="p-1.5 text-muted-foreground hover:text-red-600"><Trash2 size={14} /></button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {show && (
        <Modal title="Registrar propina" onClose={() => setShow(false)}>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={LABEL}>Fecha</label><input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Monto</label><input type="number" min={0} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>
            <div className="col-span-2"><label className={LABEL}>Para</label>
              <NiceSelect value={form.employeeId} onChange={e => setForm({ ...form, employeeId: Number(e.target.value) })} className={INPUT}>
                <option value={0}>Propina común (se reparte entre quienes trabajaron ese día)</option>
                {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </NiceSelect></div>
            <div className="col-span-2"><label className={LABEL}>Recibida por</label>
              <div className="flex gap-2">{Object.entries(METHOD_META).map(([k, m]) => <Chip key={k} active={form.method === k} onClick={() => setForm({ ...form, method: k })}>{m.label}</Chip>)}</div></div>
            <div className="col-span-2"><label className={LABEL}>Notas</label><input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={INPUT} /></div>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button onClick={save} disabled={!(Number(form.amount) > 0)} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">Guardar</button>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Anticipos                                                            */
/* ------------------------------------------------------------------ */
const AdvancesTab = ({ employees, isAdmin }: { employees: Employee[]; isAdmin: boolean }) => {
  const currentShift = useStore(s => s.currentShift);
  const refreshCurrentShift = useStore(s => s.refreshCurrentShift);
  const [employeeId, setEmployeeId] = useState(0);
  const [onlyUnsettled, setOnlyUnsettled] = useState(true);
  const [data, setData] = useState<any>({ advances: [], total: 0, unsettledTotal: 0 });
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ employeeId: employees[0]?.id || 0, date: getColombiaTodayStr(), amount: '', fromCashRegister: true, notes: '' });
  const [error, setError] = useState('');
  const load = () => api.getAdvances({ employeeId: employeeId || undefined, unsettled: onlyUnsettled }).then(setData).catch(() => {});
  useEffect(() => { load(); }, [employeeId, onlyUnsettled]);
  useEffect(() => { if (!form.employeeId && employees[0]) setForm(f => ({ ...f, employeeId: employees[0].id })); }, [employees]);
  const save = async () => {
    setError('');
    try {
      await api.addAdvance({ ...form, amount: Number(form.amount), fromCashRegister: form.fromCashRegister && !!currentShift });
      if (form.fromCashRegister && currentShift) refreshCurrentShift();
      setShow(false); setForm({ ...form, amount: '', notes: '' }); load();
    } catch (e: any) { setError(e.message); }
  };
  const remove = async (a: any) => { if (!window.confirm('¿Eliminar este anticipo? Si salió de una caja abierta, se revierte el retiro.')) return; try { await api.deleteAdvance(a.id); refreshCurrentShift(); load(); } catch (e: any) { setError(e.message); } };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <NiceSelect value={employeeId} onChange={e => setEmployeeId(Number(e.target.value))} className={cn(INPUT, 'w-auto py-1.5 text-xs')}>
          <option value={0}>Todos los colaboradores</option>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </NiceSelect>
        <label className="text-xs text-muted-foreground flex items-center gap-1"><input type="checkbox" checked={onlyUnsettled} onChange={e => setOnlyUnsettled(e.target.checked)} /> Solo pendientes por descontar</label>
        <button onClick={() => setShow(true)} className="ml-auto px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-semibold flex items-center gap-1.5 shadow-fab"><Plus size={14} /> Nuevo anticipo</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <KpiCard label="Pendiente por descontar" value={formatPrice(data.unsettledTotal)} sub="Se resta automáticamente en la próxima liquidación" className="bg-amber-50 border-amber-200" />
        <KpiCard label="Total listado" value={formatPrice(data.total)} />
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
        {data.advances.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">Sin anticipos.</p> : (
          <ul className="divide-y divide-border">
            {data.advances.map((a: any) => (
              <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="w-9 h-9 rounded-lg bg-brand-button/10 text-brand-primary flex items-center justify-center shrink-0"><PiggyBank size={16} /></div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-brand-dark">{a.employeeName}</p>
                  <p className="text-[11px] text-muted-foreground">{fmtDate(a.date)}{a.fromCashRegister ? ' · salió de caja' : ''}{a.notes ? ` · ${a.notes}` : ''}</p>
                </div>
                {a.settled ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">Descontado</span> : <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">Pendiente</span>}
                <p className="text-sm font-bold text-brand-primary w-24 text-right">{formatPrice(a.amount)}</p>
                {isAdmin && !a.settled && <button onClick={() => remove(a)} className="p-1.5 text-muted-foreground hover:text-red-600"><Trash2 size={14} /></button>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {show && (
        <Modal title="Nuevo anticipo de sueldo" onClose={() => setShow(false)}>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><label className={LABEL}>Colaborador</label>
              <NiceSelect value={form.employeeId} onChange={e => setForm({ ...form, employeeId: Number(e.target.value) })} className={INPUT}>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</NiceSelect></div>
            <div><label className={LABEL}>Fecha</label><input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={INPUT} /></div>
            <div><label className={LABEL}>Monto</label><input type="number" min={0} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>
            <div className="col-span-2"><label className={LABEL}>Notas</label><input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={INPUT} /></div>
            <label className={cn('col-span-2 flex items-start gap-2 p-3 rounded-lg border text-xs', currentShift ? 'border-brand-accent/40 bg-brand-card cursor-pointer' : 'border-border bg-muted/30 opacity-70')}>
              <input type="checkbox" disabled={!currentShift} checked={form.fromCashRegister && !!currentShift} onChange={e => setForm({ ...form, fromCashRegister: e.target.checked })} className="mt-0.5" />
              <span><span className="font-semibold text-brand-dark block">Sale de la caja abierta</span><span className="text-muted-foreground">{currentShift ? `Queda como retiro justificado en el turno de ${currentShift.cashierName} y se descuenta en la liquidación.` : 'No hay turno abierto: se registra el anticipo sin afectar la caja.'}</span></span>
            </label>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button onClick={save} disabled={!form.employeeId || !(Number(form.amount) > 0)} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">Registrar anticipo</button>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Liquidaciones                                                        */
/* ------------------------------------------------------------------ */
const CONFIG_FIELDS: Array<{ key: string; label: string; suffix: string; hint?: string }> = [
  { key: 'weeklyHours', label: 'Jornada semanal', suffix: 'h', hint: '42 h desde julio de 2026 (Ley 2101 de 2021)' },
  { key: 'hoursPerDay', label: 'Jornada diaria por defecto', suffix: 'h' },
  { key: 'nightStart', label: 'Inicio del horario nocturno', suffix: 'h', hint: '19 = 7 p. m. (Ley 2466 de 2025)' },
  { key: 'nightEnd', label: 'Fin del horario nocturno', suffix: 'h' },
  { key: 'extraDayPct', label: 'Hora extra diurna', suffix: '%' },
  { key: 'extraNightPct', label: 'Hora extra nocturna', suffix: '%' },
  { key: 'nightPct', label: 'Recargo nocturno', suffix: '%' },
  { key: 'sundayPct', label: 'Recargo dominical y festivo', suffix: '%', hint: 'Vacío = automático: 90 % desde julio 2026 y 100 % desde julio 2027' },
  { key: 'healthPct', label: 'Salud (aporte del trabajador)', suffix: '%' },
  { key: 'pensionPct', label: 'Pensión (aporte del trabajador)', suffix: '%' },
  { key: 'smmlv', label: 'Salario mínimo mensual', suffix: 'pesos' },
  { key: 'transportAllowance', label: 'Auxilio de transporte mensual', suffix: 'pesos' },
];

/** Parámetros legales de la nómina, editables por el administrador (se guardan en Ajustes). */
const PayrollConfigPanel = () => {
  const [open, setOpen] = useState(false);
  const [cfg, setCfg] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { api.getPayrollConfig().then(setCfg).catch(() => {}); }, []);
  const save = async () => {
    setSaving(true); setMsg('');
    try { setCfg(await api.updatePayrollConfig(cfg)); setMsg('Parámetros guardados. Aplican a las liquidaciones que calcules de ahora en adelante.'); }
    catch (e: any) { setMsg(e.message); }
    setSaving(false);
  };
  if (!cfg) return null;
  return (
    <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between px-4 py-2.5 text-left" title="Parámetros de nómina">
        <span className="text-xs font-bold text-brand-dark flex items-center gap-1.5"><Settings2 size={14} /> Parámetros de nómina (Colombia)</span>
        <span className="text-[11px] text-muted-foreground">{open ? 'Ocultar' : 'Ver y editar'}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 border-t border-border">
          <p className="text-[11px] text-muted-foreground pt-3">Valores por defecto según la normativa vigente en 2026. Cámbialos cuando cambie la ley o si tu contador lo indica.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {CONFIG_FIELDS.map(fld => (
              <div key={fld.key}><label className={LABEL}>{fld.label} ({fld.suffix})</label>
                <input type="number" value={cfg[fld.key] ?? ''} placeholder={fld.key === 'sundayPct' ? 'auto' : ''} onChange={e => setCfg({ ...cfg, [fld.key]: e.target.value === '' ? null : Number(e.target.value) })} className={cn(INPUT, 'font-mono py-1.5')} />
                {fld.hint && <p className="text-[10px] text-muted-foreground mt-0.5">{fld.hint}</p>}
              </div>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground">Valor hora = sueldo mensual ÷ (jornada semanal ÷ 6 × 30); con 42 h se divide entre 210. Las horas extra se pagan al 100 % más el recargo; en pago por hora la base ya cubre el 100 % y solo se suma el recargo. Los festivos se calculan solos (Ley Emiliani).</p>
          <div className="flex items-center gap-2 flex-wrap"><button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-brand-button text-brand-on-button text-xs font-semibold disabled:opacity-40">{saving ? 'Guardando...' : 'Guardar parámetros'}</button>{msg && <span className="text-[11px] text-muted-foreground">{msg}</span>}</div>
        </div>
      )}
    </div>
  );
};

const SettlementsTab = ({ employees, onChanged }: { employees: Employee[]; onChanged: () => void }) => {
  const currentShift = useStore(s => s.currentShift);
  const refreshCurrentShift = useStore(s => s.refreshCurrentShift);
  const today = getColombiaTodayStr();
  const presets = periodPresets(today);
  const [employeeId, setEmployeeId] = useState(employees[0]?.id || 0);
  const [from, setFrom] = useState(presets[0].from);
  const [to, setTo] = useState(presets[0].to);
  const [preview, setPreview] = useState<any>(null);
  const [skipLoans, setSkipLoans] = useState<number[]>([]);
  const [payoffLoans, setPayoffLoans] = useState<number[]>([]);
  // Días trabajados escritos a mano ('' = los del período o las asistencias)
  const [days, setDays] = useState('');
  const [skipPrima, setSkipPrima] = useState(false);
  const daysTimer = useRef<any>(null);
  const [bonuses, setBonuses] = useState('');
  const [deductions, setDeductions] = useState('');
  const [notes, setNotes] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState<any[]>([]);
  // La lista muestra las del período que se está liquidando (y las que falten por pagar); las anteriores, con un botón
  const [showAll, setShowAll] = useState(false);
  const shownList = showAll ? list : list.filter(s => (s.periodStart <= to && s.periodEnd >= from) || s.status === 'pending');
  const hiddenCount = list.length - shownList.length;
  const [addingHoliday, setAddingHoliday] = useState('');
  const [paying, setPaying] = useState<any>(null);
  const [payMethod, setPayMethod] = useState('cash');
  const [payFromCash, setPayFromCash] = useState(true);

  const loadList = () => api.getSettlements({}).then(setList).catch(() => {});
  useEffect(() => { loadList(); }, []);
  useEffect(() => { if (!employeeId && employees[0]) setEmployeeId(employees[0].id); }, [employees]);

  const calculate = async () => {
    if (!employeeId) return;
    setCalculating(true); setError(''); setPreview(null); setSkipLoans([]); setPayoffLoans([]); setDays(''); setSkipPrima(false);
    try { setPreview(await api.previewSettlement(employeeId, from, to)); } catch (e: any) { setError(e.message); }
    setCalculating(false);
  };
  const setLoanOpts = async (skip: number[], payoff: number[]) => {
    setSkipLoans(skip); setPayoffLoans(payoff);
    try { setPreview(await api.previewSettlement(employeeId, from, to, { skipLoans: skip, payoffLoans: payoff }, days, skipPrima)); } catch (e: any) { setError(e.message); }
  };
  // Al cambiar los días trabajados se recalcula (con una pequeña espera para no pedirlo en cada tecla)
  const applyDays = (v: string) => {
    setDays(v);
    clearTimeout(daysTimer.current);
    daysTimer.current = setTimeout(async () => {
      try { setPreview(await api.previewSettlement(employeeId, from, to, { skipLoans, payoffLoans }, v, skipPrima)); } catch (e: any) { setError(e.message); }
    }, 350);
  };
  const addHoliday = async (h: any) => {
    setAddingHoliday(h.date); setError('');
    try {
      await api.addNovelty({ employeeId, date: h.date, type: 'holiday_worked', quantity: 1, notes: h.name ? `Festivo: ${h.name}` : 'Festivo trabajado' });
      setPreview(await api.previewSettlement(employeeId, from, to, { skipLoans, payoffLoans }, days, skipPrima));
    } catch (e: any) { setError(e.message); }
    setAddingHoliday('');
  };
  const togglePrima = async (skip: boolean) => {
    setSkipPrima(skip);
    try { setPreview(await api.previewSettlement(employeeId, from, to, { skipLoans, payoffLoans }, days, skip)); } catch (e: any) { setError(e.message); }
  };
  const total = preview ? preview.subtotal + (Number(bonuses) || 0) - (Number(deductions) || 0) : 0;
  const save = async () => {
    setError('');
    // Liquidar antes de que termine el período: lo que se consuma o se registre después queda para la siguiente quincena
    if (to > today && !window.confirm(`El período termina el ${fmtDate(to)} y hoy es ${fmtDate(today)}. Si guardas ahora, los consumos, novedades y días que lleguen después de hoy NO entran en esta liquidación (quedan para la siguiente). ¿Guardar de todas formas?`)) return;
    try {
      await api.createSettlement({ employeeId, from, to, bonuses: Number(bonuses) || 0, deductions: Number(deductions) || 0, notes, skipLoans, payoffLoans, days: days === '' ? undefined : Number(days), skipPrima });
      setPreview(null); setBonuses(''); setDeductions(''); setNotes(''); setDays(''); loadList(); onChanged();
    } catch (e: any) { setError(e.message); }
  };
  const pay = async () => {
    try {
      await api.paySettlement(paying.id, { paymentMethod: payMethod, fromCashRegister: payMethod === 'cash' && payFromCash && !!currentShift });
      if (payMethod === 'cash' && payFromCash) refreshCurrentShift();
      setPaying(null); loadList(); onChanged();
    } catch (e: any) { setError(e.message); }
  };
  const remove = async (s: any) => {
    if (!window.confirm(`¿Anular la liquidación de ${s.employeeName}? ${s.status === 'paid' ? 'Se eliminará también el gasto de nómina asociado.' : ''} Los anticipos vuelven a quedar pendientes.`)) return;
    try { await api.deleteSettlement(s.id); refreshCurrentShift(); loadList(); onChanged(); } catch (e: any) { setError(e.message); }
  };

  return (
    <div className="grid lg:grid-cols-5 gap-4">
      <div className="lg:col-span-3 space-y-3">
        <div className="bg-card rounded-xl border border-border p-4 shadow-card space-y-3">
          <h3 className="font-bold text-sm text-brand-dark flex items-center gap-1.5"><Calculator size={15} /> Calcular liquidación</h3>
          <div className="grid sm:grid-cols-3 gap-2">
            <div className="sm:col-span-3"><label className={LABEL}>Colaborador</label>
              <NiceSelect value={employeeId} onChange={e => { setEmployeeId(Number(e.target.value)); setPreview(null); }} className={INPUT}>{employees.map(e => <option key={e.id} value={e.id}>{e.name} · {e.payModeLabel}</option>)}</NiceSelect></div>
            <div className="sm:col-span-3 flex flex-wrap gap-1.5">{presets.map(p => <Chip key={p.label} active={from === p.from && to === p.to} onClick={() => { setFrom(p.from); setTo(p.to); setPreview(null); }}>{p.label}</Chip>)}</div>
            <div><label className={LABEL}>Desde</label><input type="date" value={from} onChange={e => { setFrom(e.target.value); setPreview(null); }} className={INPUT} /></div>
            <div><label className={LABEL}>Hasta</label><input type="date" value={to} onChange={e => { setTo(e.target.value); setPreview(null); }} className={INPUT} /></div>
            <div className="flex items-end"><button onClick={calculate} disabled={!employeeId || calculating} className="w-full py-2 rounded-lg bg-brand-button text-brand-on-button text-xs font-semibold disabled:opacity-40">{calculating ? 'Calculando...' : 'Calcular'}</button></div>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}

          {preview && (
            <div className="rounded-xl border border-brand-accent/40 bg-brand-card p-4 space-y-2 text-sm">
              <p className="font-bold text-brand-dark">{preview.employee.name} · {preview.payModeLabel}</p>
              <p className="text-[11px] text-muted-foreground">Período {fmtDate(preview.periodStart)} a {fmtDate(preview.periodEnd)}</p>
              <div className="divide-y divide-border">
                <div className="flex justify-between py-1.5" data-base-line>
                  <span>{`${preview.units} ${preview.unitLabel} × ${formatPrice(preview.unitAmount)}`}{(preview.payMode === 'monthly' || preview.payMode === 'biweekly') && <span className="text-[11px] text-muted-foreground"> · {preview.payModeLabel.toLowerCase()} {formatPrice(preview.employee.baseAmount)}</span>}</span>
                  <span className="font-semibold">{formatPrice(preview.baseTotal)}</span>
                </div>
                {preview.daysWorked !== null && preview.daysWorked !== undefined && (
                  <div className="py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]" data-days-row>
                    <label className="font-semibold text-brand-dark">Días trabajados en el período</label>
                    <input type="number" min={0} max={preview.daysSinceStart ?? 31} step={0.5} value={days === '' ? preview.daysWorked : days} onChange={e => applyDays(e.target.value)} className={cn(INPUT, 'w-20 py-1 font-mono text-xs')} data-days-input />
                    <span className="text-muted-foreground">
                      {preview.startsInside
                        ? `Ingresó el ${fmtDate(preview.startDate)}: se pagan los días desde su ingreso (máximo ${preview.daysSinceStart}).`
                        : preview.payMode === 'monthly' || preview.payMode === 'biweekly'
                        ? `El período tiene ${preview.periodDays} días de salario (${preview.payMode === 'monthly' ? 'mes de 30, quincena de 15' : 'quincena de 15'}). Si faltó, escribe los días que sí trabajó; el 31 no se paga.`
                        : `Asistencias registradas: ${preview.attendance.length}. Si no marcaron asistencia, escribe los días.`}
                    </span>
                  </div>
                )}
                {(preview.holidays || []).map((h: any) => (
                  <div key={h.date} className="py-1.5" data-holiday={h.date}>
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 space-y-1">
                      <p className="font-bold">Festivo en el período: {new Date(h.date + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long' })} {fmtDate(h.date)}{h.name ? ` · ${h.name}` : ''}</p>
                      {h.novelty ? <p className="font-semibold text-emerald-800" data-holiday-ok>✓ Recargo de festivo sumado ({formatPrice(h.novelty.amount)}): está en las novedades de abajo.</p>
                        : h.autoPaid ? <p className="font-semibold text-emerald-800" data-holiday-auto>✓ Marcó asistencia ese día: el recargo festivo sale en las horas de abajo.</p>
                        : <>
                          <p>{h.attendance ? 'Marcó asistencia ese día. ' : ''}Si trabajó, se le suma el recargo de ley: {h.pct}% del valor del día{preview.payMode === 'per_day' || preview.payMode === 'per_shift' ? ' (el día en sí se paga con los días trabajados)' : ' (el día en sí ya está en el sueldo)'}.</p>
                          {h.suggested > 0
                            ? <button onClick={() => addHoliday(h)} disabled={addingHoliday === h.date} className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold disabled:opacity-50" data-holiday-add={h.date}>{addingHoliday === h.date ? 'Sumando...' : `Sí trabajó: sumar ${formatPrice(h.suggested)}`}</button>
                            : <p>No tiene valor base en su ficha: registra el festivo en Novedades con el valor.</p>}
                        </>}
                    </div>
                  </div>
                ))}
                {(preview.extras?.lines || []).map((l: any) => <div key={l.key} className="flex justify-between py-1.5"><span>{l.label} <span className="text-[11px] text-muted-foreground">· {l.hours} h × {formatPrice(preview.extras.hourlyValue)}</span></span><span className="font-semibold text-emerald-700">+ {formatPrice(l.amount)}</span></div>)}
                {preview.extras && !preview.extras.disabled && preview.extras.lines.length === 0 && preview.extras.hoursSummary.total > 0 && <p className="text-[11px] text-muted-foreground py-1">Sin horas extra ni recargos: las {preview.extras.hoursSummary.total} h del período fueron ordinarias diurnas.</p>}
                {preview.extras?.disabled && preview.attendance.length > 0 && <p className="text-[11px] text-muted-foreground py-1">Este colaborador no tiene activadas las extras y recargos (edítalo para activarlas).</p>}
                {preview.allowanceTotal > 0 && <div className="flex justify-between py-1.5"><span>Auxilio de transporte <span className="text-[11px] text-muted-foreground">· {preview.allowance.reason}</span></span><span className="font-semibold">+ {formatPrice(preview.allowanceTotal)}</span></div>}
                {(preview.novelties || []).map((n: any) => <div key={n.id} className={cn('flex justify-between py-1.5', n.sign < 0 && 'text-red-700')}><span>{n.label}{n.unit !== 'valor' && n.quantity ? <span className="text-[11px] text-muted-foreground"> · {n.quantity} {n.unit}</span> : null}<span className="text-[11px] text-muted-foreground"> · {fmtDate(n.date)}{n.notes ? ` · ${n.notes}` : ''}</span></span><span className={cn('font-semibold', n.sign > 0 && 'text-emerald-700')}>{n.sign > 0 ? '+' : '−'} {formatPrice(n.amount)}</span></div>)}
                {preview.tipsSeparate ? (
                  <div className="flex justify-between py-1.5 text-muted-foreground"><span>Propinas del período <span className="text-[11px]">(se pagan aparte en Personal → Propinas)</span></span><span>{formatPrice(preview.tipsAccrued)}</span></div>
                ) : (
                  <>
                    <div className="flex justify-between py-1.5"><span>Propinas directas</span><span>{formatPrice(preview.tipsDirect)}</span></div>
                    <div className="flex justify-between py-1.5"><span>Propinas comunes (su parte)</span><span>{formatPrice(preview.tipsShared)}</span></div>
                  </>
                )}
                {(preview.loans || []).map((l: any) => (
                  <div key={l.id} className="py-1.5" data-loan-line>
                    <div className={cn('flex justify-between', l.skipped ? 'text-muted-foreground line-through' : 'text-red-700')}><span>{l.kind === 'consumo' ? 'Consumo' : 'Préstamo'}: {l.payoff ? 'saldo completo' : l.kind === 'consumo' ? 'se descuenta completo' : `cuota ${l.number} de ${l.installments} (${l.frequency === 'monthly' ? 'mensual' : 'quincenal'})`}{l.notes ? ` · ${l.notes}` : ''}</span><span>− {formatPrice(l.amount)}</span></div>
                    <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground mt-0.5">
                      <span>Saldo antes: {formatPrice(l.balance)}</span>
                      {l.notDue ? <span className="text-amber-700">{l.notDue}</span> : (
                        <>
                          <label className="flex items-center gap-1"><input type="checkbox" checked={l.skipped} onChange={e => setLoanOpts(e.target.checked ? [...skipLoans, l.id] : skipLoans.filter(x => x !== l.id), payoffLoans.filter(x => x !== l.id))} /> No descontar esta vez</label>
                          <label className="flex items-center gap-1"><input type="checkbox" checked={l.payoff} onChange={e => setLoanOpts(skipLoans.filter(x => x !== l.id), e.target.checked ? [...payoffLoans, l.id] : payoffLoans.filter(x => x !== l.id))} /> Cobrar el saldo completo</label>
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {preview.advances.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex justify-between text-red-700"><span>Anticipos por descontar ({preview.advances.length})</span><span>− {formatPrice(preview.advancesTotal)}</span></div>
                    <ul className="text-[11px] text-muted-foreground mt-1">{preview.advances.map((a: any) => <li key={a.id}>· {fmtDate(a.date)} {formatPrice(a.amount)}{a.notes ? ` (${a.notes})` : ''}</li>)}</ul>
                  </div>
                )}
                {preview.primasAvailable > 0 && (
                  <div className="py-1.5" data-prima-line>
                    {(preview.primas || []).map((p: any) => <div key={p.id} className="flex justify-between text-emerald-800"><span>{p.label} · {p.days} días</span><span>+ {formatPrice(p.amount)}</span></div>)}
                    <label className="flex items-center gap-1 text-[11px] text-muted-foreground mt-0.5"><input type="checkbox" checked={!skipPrima} onChange={e => togglePrima(!e.target.checked)} data-prima-include /> Pagar la prima con esta liquidación (no lleva descuento de salud ni pensión)</label>
                  </div>
                )}
                {(preview.legalDeductions?.lines || []).map((l: any) => <div key={l.key} className="flex justify-between py-1.5 text-red-700"><span>{l.label} <span className="text-[11px] text-muted-foreground">· sobre {formatPrice(preview.salaryBase)}</span></span><span>− {formatPrice(l.amount)}</span></div>)}
                {!(preview.novelties || []).length && <p className="text-[11px] text-muted-foreground py-1 flex items-center gap-1"><ClipboardList size={11} /> Sin novedades en el período (festivos, faltas, bonos, préstamos se registran en la pestaña Novedades).</p>}
                <div className="grid grid-cols-2 gap-2 py-2">
                  <div><label className={LABEL}>Bonificaciones (+)</label><input type="number" min={0} value={bonuses} onChange={e => setBonuses(e.target.value)} className={cn(INPUT, 'font-mono')} /></div>
                  <div><label className={LABEL}>Descuentos (−)</label><input type="number" min={0} value={deductions} onChange={e => setDeductions(e.target.value)} className={cn(INPUT, 'font-mono')} /></div>
                </div>
                <div><label className={LABEL}>Notas</label><input value={notes} onChange={e => setNotes(e.target.value)} className={INPUT} /></div>
                <div className="flex justify-between py-2 text-base"><span className="font-bold text-brand-dark">Total a pagar</span><span className={cn('font-bold', total >= 0 ? 'text-emerald-700' : 'text-red-600')}>{formatPrice(total)}</span></div>
              </div>
              {preview.attendance.length > 0 && <p className="text-[11px] text-muted-foreground">Asistencias: {preview.attendance.map((a: any) => fmtDate(a.date).slice(0, 5)).join(', ')}</p>}
              {preview.extras && !preview.extras.disabled && preview.extras.hoursSummary.total > 0 && (
                <p className="text-[11px] text-muted-foreground">Horas: {preview.extras.hoursSummary.total} en total · {preview.extras.hoursSummary.ordinary} ordinarias · {preview.extras.hoursSummary.extra} extra · {preview.extras.hoursSummary.night} nocturnas · {preview.extras.hoursSummary.sunday} en domingo/festivo. Valor hora {formatPrice(preview.extras.hourlyValue)} (jornada de {preview.extras.hoursPerDay} h).</p>
              )}
              {preview.units === 0 && (preview.payMode === 'per_shift' || preview.payMode === 'per_day' || preview.payMode === 'hourly') && (
                <p className="text-[11px] text-amber-700 flex items-center gap-1"><AlertTriangle size={12} /> No hay asistencias registradas en el período; el pago base es cero.</p>
              )}
              <button onClick={save} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold">Guardar liquidación (queda pendiente de pago)</button>
            </div>
          )}
        </div>
        <PayrollConfigPanel />
      </div>

      <div className="lg:col-span-2 space-y-3">
        <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-4 py-2.5 border-b border-border bg-brand-card flex items-center justify-between gap-2"><div className="min-w-0"><p className="text-xs font-bold text-brand-dark">Liquidaciones</p><p className="text-[10px] text-muted-foreground" data-settlements-period>{showAll ? 'Todas' : `Del ${fmtDate(from)} al ${fmtDate(to)}${list.some(s => s.status === 'pending' && !(s.periodStart <= to && s.periodEnd >= from)) ? ' y las pendientes' : ''}`}</p></div>
            <button onClick={() => { const acc = Object.fromEntries(employees.map(e => [e.id, e])); const pend = list.filter(s => s.status === 'pending'); downloadXlsx('pagos_nomina', [{ name: 'Pagos pendientes', headers: ['Colaborador', 'Cédula', 'Número de cuenta', 'Período', 'Neto a pagar'], rows: pend.map(s => [s.employeeName, acc[s.employeeId]?.document || '', acc[s.employeeId]?.bankAccount || '', `${s.periodStart} a ${s.periodEnd}`, s.total]), widths: [30, 14, 18, 24, 14] }]); }} className="px-2 py-1 rounded-lg border border-border bg-white text-[11px] font-semibold" title="Excel con cuentas bancarias para hacer las transferencias">Excel de pagos</button></div>
          {(hiddenCount > 0 || showAll) && (
            <button onClick={() => setShowAll(v => !v)} className="w-full px-4 py-1.5 text-[11px] font-semibold text-brand-primary bg-muted/30 border-b border-border text-left" data-settlements-toggle>
              {showAll ? 'Ver solo las de este período' : `Ver anteriores (${hiddenCount}) · no se borran, solo se ocultan`}
            </button>
          )}
          {shownList.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">{list.length ? 'Aún no hay liquidaciones de este período.' : 'Aún no hay liquidaciones.'}</p> : (
            <ul className="divide-y divide-border max-h-[560px] overflow-y-auto">
              {shownList.map(s => (
                <li key={s.id} className="px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-brand-dark truncate">{s.employeeName}</p>
                    {s.status === 'paid' ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold flex items-center gap-1"><CheckCircle2 size={10} /> Pagada</span> : <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold flex items-center gap-1"><Clock size={10} /> Pendiente</span>}
                  </div>
                  <button onClick={() => { const e = employees.find(x => x.id === s.employeeId); openPayslip(s, e ? { name: e.name, document: (e as any).document, position: e.position } : undefined); }} className="float-right ml-2 px-2 py-1 rounded-lg border border-border bg-white text-[11px] font-semibold" data-admin-payslip={s.id}>Comprobante</button>
                  <p className="text-[11px] text-muted-foreground">{fmtDate(s.periodStart)} – {fmtDate(s.periodEnd)} · base {formatPrice(s.baseTotal)}{s.extrasTotal ? ` + extras ${formatPrice(s.extrasTotal)}` : ''}{s.allowanceTotal ? ` + auxilio ${formatPrice(s.allowanceTotal)}` : ''} + propinas {formatPrice(s.tipsTotal)}{s.advancesTotal ? ` − anticipos ${formatPrice(s.advancesTotal)}` : ''}{s.legalDeductionsTotal ? ` − salud/pensión ${formatPrice(s.legalDeductionsTotal)}` : ''}{s.deductions ? ` − descuentos ${formatPrice(s.deductions)}` : ''}{s.bonuses ? ` + bonos ${formatPrice(s.bonuses)}` : ''}{(s.noveltiesExtras || 0) + (s.noveltiesBonus || 0) ? ` + novedades ${formatPrice((s.noveltiesExtras || 0) + (s.noveltiesBonus || 0))}` : ''}{(s.noveltiesAbsence || 0) + (s.noveltiesDeductions || 0) ? ` − novedades ${formatPrice((s.noveltiesAbsence || 0) + (s.noveltiesDeductions || 0))}` : ''}{s.loansTotal ? ` − préstamos ${formatPrice(s.loansTotal)}` : ''}{s.primaTotal ? ` + prima ${formatPrice(s.primaTotal)}` : ''}</p>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-brand-primary">{formatPrice(s.total)}</p>
                    <div className="flex gap-1">
                      {s.status === 'pending' && <button onClick={() => { setPaying(s); setPayMethod('cash'); setPayFromCash(true); }} className="px-3 py-1 rounded-lg bg-brand-button text-brand-on-button text-[11px] font-semibold">Pagar</button>}
                      <button onClick={() => remove(s)} className="p-1.5 text-muted-foreground hover:text-red-600"><Trash2 size={13} /></button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {paying && (
        <Modal title={`Pagar a ${paying.employeeName}`} onClose={() => setPaying(null)}>
          <p className="text-2xl font-bold text-brand-primary">{formatPrice(paying.total)}</p>
          <p className="text-[11px] text-muted-foreground">El pago se registra como gasto de nómina en Finanzas y entra al estado de resultados.</p>
          <div><label className={LABEL}>Método</label><div className="flex gap-2">{Object.entries(METHOD_META).map(([k, m]) => <Chip key={k} active={payMethod === k} onClick={() => setPayMethod(k)}>{m.label}</Chip>)}</div></div>
          {payMethod === 'cash' && (
            <label className={cn('flex items-start gap-2 p-3 rounded-lg border text-xs', currentShift ? 'border-brand-accent/40 bg-brand-card cursor-pointer' : 'border-border bg-muted/30 opacity-70')}>
              <input type="checkbox" disabled={!currentShift} checked={payFromCash && !!currentShift} onChange={e => setPayFromCash(e.target.checked)} className="mt-0.5" />
              <span><span className="font-semibold text-brand-dark block">Sale de la caja abierta</span><span className="text-muted-foreground">{currentShift ? 'Se registra como retiro en el turno actual.' : 'No hay turno abierto.'}</span></span>
            </label>
          )}
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button onClick={pay} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold">Confirmar pago</button>
        </Modal>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Página                                                               */
/* ------------------------------------------------------------------ */
const StaffPage = () => {
  const user = useStore(s => s.user);
  const isAdmin = user?.role === 'admin';
  const [tab, setTab] = useState<Tab>('colaboradores');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [search, setSearch] = useState('');

  const loadRestaurantConfig = useStore(s => s.loadRestaurantConfig);
  const loadEmployees = () => api.getEmployees(true).then(setEmployees).catch(() => {});
  const loadSummary = () => { if (isAdmin) api.getStaffSummary().then(setSummary).catch(() => {}); };
  useEffect(() => { loadEmployees(); loadSummary(); }, []);
  // También refresca las listas de meseros/domiciliarios/empleados que usan los pedidos y el cobro por nómina en este equipo
  const reloadAll = () => { loadEmployees(); loadSummary(); loadRestaurantConfig(); };

  const active = employees.filter(e => e.active);
  const filtered = search ? employees.filter(e => e.name.toLowerCase().includes(search.toLowerCase())) : employees;

  const tabs: Array<{ id: Tab; label: string; icon: any; admin?: boolean }> = [
    { id: 'colaboradores', label: 'Colaboradores', icon: UsersRound },
    { id: 'asistencia', label: 'Asistencia', icon: CalendarCheck },
    { id: 'propinas', label: 'Propinas', icon: HandCoins },
    { id: 'anticipos', label: 'Anticipos y préstamos', icon: PiggyBank },
    { id: 'novedades', label: 'Novedades', icon: ClipboardList, admin: true },
    { id: 'festivos', label: 'Festivos', icon: CalendarDays, admin: true },
    { id: 'liquidaciones', label: 'Liquidaciones', icon: FileSpreadsheet, admin: true },
    { id: 'prima', label: 'Prima', icon: Gift, admin: true },
  ];

  return (
    <div className="space-y-4 font-sans">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="font-display font-bold text-lg text-brand-dark">Personal y Nómina</h2>
          <p className="text-xs text-muted-foreground">Colaboradores, turnos trabajados, propinas, anticipos y liquidación por período.</p>
        </div>
        <div className="flex gap-1 overflow-x-auto">
          {tabs.filter(t => !t.admin || isAdmin).map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={cn('px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap border transition-all',
                tab === t.id ? 'bg-brand-button text-brand-on-button border-brand-primary shadow-card' : 'bg-card text-brand-dark border-border hover:bg-muted/40')}>
              <t.icon size={14} /> {t.label}
            </button>
          ))}
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <KpiCard label="Colaboradores activos" value={String(summary.activeEmployees)} sub={`${summary.presentToday} con asistencia hoy`} />
          <KpiCard label="Propinas del mes" value={formatPrice(summary.monthTips)} />
          <KpiCard label="Anticipos por descontar" value={formatPrice(summary.unsettledAdvances)} className={summary.unsettledAdvances > 0 ? 'bg-amber-50 border-amber-200' : ''} />
          <KpiCard label="Liquidaciones pendientes" value={formatPrice(summary.pendingSettlements.t)} sub={`${summary.pendingSettlements.c} por pagar`} />
          <KpiCard label="Nómina pagada este mes" value={formatPrice(summary.monthPayrollPaid)} />
        </div>
      )}

      {tab === 'colaboradores' && (
        <>
          <div className="relative max-w-sm"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar colaborador" className={cn(INPUT, 'pl-8')} /></div>
          {isAdmin ? <EmployeesTab employees={filtered} reload={reloadAll} /> : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{filtered.filter(e => e.active).map(e => <div key={e.id} className="bg-card rounded-xl border border-border p-4 shadow-card"><p className="text-sm font-bold text-brand-dark">{e.name}</p><p className="text-[11px] text-muted-foreground">{e.position}</p></div>)}</div>
          )}
        </>
      )}
      {tab === 'asistencia' && <AttendanceTab employees={active} />}
      {tab === 'propinas' && (
        <div className="space-y-5">
          <TipsAccountPanel isAdmin={isAdmin} />
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-brand-dark flex items-center gap-1.5"><HandCoins size={15} /> Registro de propinas recibidas</h3>
            <p className="text-[11px] text-muted-foreground">Las propinas de las cuentas cobradas entran solas. Aquí se anotan además las del bote o las que llegan por fuera.</p>
            <TipsTab employees={active} isAdmin={isAdmin} />
          </div>
        </div>
      )}
      {tab === 'anticipos' && (
        <div className="space-y-6">
          <AdvancesTab employees={active} isAdmin={isAdmin} />
          {isAdmin && <LoansPanel employees={active} />}
        </div>
      )}
      {tab === 'novedades' && isAdmin && <NoveltiesTab employees={active} />}
      {tab === 'festivos' && isAdmin && <HolidaysTab />}
      {tab === 'liquidaciones' && isAdmin && <SettlementsTab employees={active} onChanged={reloadAll} />}
      {tab === 'prima' && isAdmin && <PrimaTab />}
    </div>
  );
};

export default StaffPage;
