/**
 * Personal → Prima: prima de servicios del semestre para los de sueldo fijo.
 * prima = (sueldo mensual + auxilio de transporte si aplica) × días trabajados ÷ 360.
 * Se calcula, se corrige (días no trabajados, sueldo, auxilio), se guarda y se paga a cada uno aparte de la nómina.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Gift, Info, Printer, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useStore } from '@/store/useStore';
import { formatPrice, getColombiaTodayStr } from '@/lib/format';
import { cn } from '@/lib/utils';
import { downloadXlsx } from '@/lib/xlsx';
import { Modal, Chip, LABEL, fmtDate } from '@/components/common/Primitives';

type Edit = { include: boolean; salary: number; allowanceOn: boolean; unpaid: number; notes: string };
const METHODS: Record<string, string> = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta / datáfono' };
const esc = (s: any) => String(s ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
const num = (v: string) => Math.max(0, Math.round(Number(String(v).replace(/[^\d]/g, '')) || 0));

export const PrimaTab = () => {
  const today = getColombiaTodayStr();
  const currentShift = useStore(s => s.currentShift);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [semester, setSemester] = useState(Number(today.slice(5, 7)) <= 6 ? 1 : 2);
  const [data, setData] = useState<any>(null);
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [saving, setSaving] = useState(false);
  const [paying, setPaying] = useState<any>(null);
  const [payMethod, setPayMethod] = useState('transfer');
  const [payFromCash, setPayFromCash] = useState(false);
  const [showOthers, setShowOthers] = useState(false);

  const initEdits = (d: any) => {
    const e: Record<number, Edit> = {};
    for (const r of d.rows) {
      const s = r.saved;
      e[r.employeeId] = s
        ? { include: true, salary: s.salary, allowanceOn: s.allowance > 0, unpaid: s.unpaidDays, notes: s.notes || '' }
        : { include: r.eligible, salary: r.salary, allowanceOn: r.allowanceApplies, unpaid: r.unpaid.total, notes: '' };
    }
    setEdits(e);
  };
  const load = () => api.getPrima(year, semester).then(d => { setData(d); initEdits(d); }).catch(e => setMsg({ err: e.message }));
  useEffect(() => { setData(null); setMsg({}); load(); }, [year, semester]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: any[] = data?.rows || [];
  const calc = (r: any) => {
    const e = edits[r.employeeId];
    if (!e) return { days: 0, allowance: 0, amount: 0 };
    const days = Math.max(0, r.periodDays - e.unpaid);
    const allowance = e.allowanceOn && e.salary <= (data?.smmlv || 0) * 2 ? data.transportAllowance : 0;
    return { days, allowance, amount: Math.round(((e.salary + allowance) * days) / 360) };
  };
  const shown = rows.filter(r => r.eligible || r.saved);
  const others = rows.filter(r => !r.eligible && !r.saved);
  const isDirty = (r: any) => {
    const e = edits[r.employeeId]; const s = r.saved;
    if (!e) return false;
    if (!s) return e.include;
    if (s.status === 'paid' || s.settlementId) return false;
    return !e.include || e.salary !== s.salary || (e.allowanceOn ? calc(r).allowance : 0) !== s.allowance || e.unpaid !== s.unpaidDays || (e.notes || '') !== (s.notes || '');
  };
  const dirty = shown.some(isDirty);
  const included = shown.filter(r => edits[r.employeeId]?.include);
  const total = included.reduce((a, r) => a + (r.saved?.status === 'paid' || r.saved?.settlementId ? r.saved.amount : calc(r).amount), 0);
  const paidTotal = shown.filter(r => r.saved?.status === 'paid').reduce((a, r) => a + r.saved.amount, 0);
  const setE = (id: number, patch: Partial<Edit>) => setEdits(p => ({ ...p, [id]: { ...p[id], ...patch } }));

  const save = async () => {
    setSaving(true); setMsg({});
    try {
      const payload = shown.filter(r => r.saved?.status !== 'paid' && !r.saved?.settlementId).map(r => {
        const e = edits[r.employeeId]; const c = calc(r);
        return { employeeId: r.employeeId, include: e.include, salary: e.salary, allowance: c.allowance, days: c.days, unpaidDays: e.unpaid, notes: e.notes };
      });
      const d = await api.savePrima({ year, semester, rows: payload });
      setData(d); initEdits(d);
      setMsg({ ok: `Cálculo guardado (${d.saved} colaborador${d.saved === 1 ? '' : 'es'}). Queda pendiente de pago.` });
    } catch (e: any) { setMsg({ err: e.message }); } finally { setSaving(false); }
  };
  const pay = async () => {
    if (!paying) return;
    try {
      await api.payPrima(paying.id, { paymentMethod: payMethod, fromCashRegister: payMethod === 'cash' && payFromCash && !!currentShift });
      setPaying(null); setMsg({ ok: `Prima de ${paying.employeeName} pagada. Quedó como gasto de nómina.` }); load();
    } catch (e: any) { setMsg({ err: e.message }); }
  };
  const remove = async (r: any) => {
    const s = r.saved; if (!s) return;
    if (!confirm(s.status === 'paid' ? `¿Borrar la prima PAGADA de ${r.name}? Se borra también el gasto (y el retiro de caja si el turno sigue abierto).` : `¿Borrar la prima guardada de ${r.name}?`)) return;
    try { await api.deletePrima(s.id); load(); } catch (e: any) { setMsg({ err: e.message }); }
  };

  const st = useStore.getState();
  const receipt = (r: any) => {
    const s = r.saved; if (!s) return;
    const w = window.open('', '_blank');
    if (!w) { alert('Permite las ventanas emergentes para ver el comprobante'); return; }
    const d = (x?: string) => (x ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : '');
    w.document.open();
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Prima de servicios · ${esc(r.name)}</title>
<style>*{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;padding:24px;font-size:13px}
.box{max-width:720px;margin:0 auto;border:1px solid #ccc;border-radius:10px;padding:22px} h1{font-size:18px;margin:0}
.head{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #111;padding-bottom:10px} .muted{color:#666}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin-top:10px} table{width:100%;border-collapse:collapse;margin-top:14px} td{padding:6px 0;border-bottom:1px solid #eee} td.n{text-align:right}
.neto{margin-top:16px;padding:12px 14px;background:#f3f3f3;border-radius:8px;display:flex;justify-content:space-between;font-size:17px;font-weight:bold}
.sign{display:flex;gap:40px;margin-top:46px} .sign div{flex:1;border-top:1px solid #111;padding-top:4px;font-size:12px;color:#444}
.bar{max-width:720px;margin:0 auto 12px;text-align:right} .bar button{padding:8px 14px;border-radius:8px;border:1px solid #111;background:#111;color:#fff;font-weight:bold;cursor:pointer}
@media print{.bar{display:none} body{padding:0} .box{border:none}}</style></head><body>
<div class="bar"><button onclick="window.print()">Imprimir / Guardar PDF</button></div>
<div class="box"><div class="head"><div><h1>${esc(st.businessName || '')}</h1><div class="muted">${st.businessNit ? 'NIT ' + esc(st.businessNit) : ''}</div></div>
<div style="text-align:right"><div style="font-weight:bold">COMPROBANTE DE PRIMA DE SERVICIOS</div><div class="muted">N.º ${s.id} · ${s.status === 'paid' ? 'Pagada el ' + d(String(s.paidAt || '')) + (s.paymentMethod ? ' · ' + esc(METHODS[s.paymentMethod] || s.paymentMethod) : '') : 'Pendiente de pago'}</div></div></div>
<div class="grid"><div><b>Colaborador:</b> ${esc(r.name)}</div><div><b>Documento:</b> ${esc(r.document || '')}</div>
<div><b>Cargo:</b> ${esc(r.position || '')}</div><div><b>Semestre:</b> ${esc(data.label)}</div>
<div><b>Período liquidado:</b> ${d(s.periodStart)} al ${d(s.periodEnd)}</div><div><b>Fecha de ingreso:</b> ${d(r.startDate || '') || '—'}</div></div>
<table><tr><td>Salario mensual</td><td class="n">${formatPrice(s.salary)}</td></tr>
${s.allowance ? `<tr><td>Auxilio de transporte</td><td class="n">${formatPrice(s.allowance)}</td></tr>` : ''}
<tr><td>Base de la prima</td><td class="n">${formatPrice(s.salary + s.allowance)}</td></tr>
${s.unpaidDays ? `<tr><td>Días no trabajados (faltas o licencias)</td><td class="n">${s.unpaidDays}</td></tr>` : ''}
<tr><td>Días liquidados</td><td class="n">${s.days}</td></tr>
<tr><td class="muted">Fórmula: base × días ÷ 360</td><td class="n muted">${formatPrice(s.salary + s.allowance)} × ${s.days} ÷ 360</td></tr></table>
<div class="neto"><span>PRIMA A PAGAR</span><span>${formatPrice(s.amount)}</span></div>
<p class="muted" style="font-size:12px">La prima de servicios no tiene descuentos de salud ni pensión.</p>
${s.notes ? `<p class="muted">Nota: ${esc(s.notes)}</p>` : ''}
<div class="sign"><div>Firma del empleador</div><div>Recibí conforme: ${esc(r.name)}</div></div></div></body></html>`);
    w.document.close();
  };
  const excel = () => downloadXlsx(`prima_${year}_${semester === 1 ? 'junio' : 'diciembre'}`, [{
    name: 'Prima de servicios',
    headers: ['Colaborador', 'Cédula', 'Cargo', 'Desde', 'Hasta', 'Sueldo mensual', 'Auxilio', 'Días no trabajados', 'Días liquidados', 'Prima', 'Estado'],
    rows: included.map(r => { const e = edits[r.employeeId]; const c = calc(r); const s = r.saved; const paid = s?.status === 'paid';
      return [r.name, r.document || '', r.position || '', r.from, r.to, paid ? s.salary : e.salary, paid ? s.allowance : c.allowance, paid ? s.unpaidDays : e.unpaid, paid ? s.days : c.days, paid ? s.amount : c.amount, paid ? 'Pagada' : s ? 'Pendiente' : 'Sin guardar']; }),
    widths: [30, 14, 18, 12, 12, 14, 12, 12, 12, 14, 12],
  }]);

  if (!data) return <p className="p-6 text-center text-xs text-muted-foreground">{msg.err || 'Calculando…'}</p>;
  const daysLeft = Math.ceil((new Date(data.due + 'T12:00:00').getTime() - new Date(today + 'T12:00:00').getTime()) / 86400000);

  return (
    <div className="space-y-4" data-prima-tab>
      <div className="bg-card rounded-xl border border-border shadow-card p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm font-bold text-brand-dark flex items-center gap-1.5"><Gift size={15} /> Prima de servicios · {data.label}</h3>
            <p className="text-[11px] text-muted-foreground">Se paga a más tardar el {fmtDate(data.due)}{daysLeft >= 0 ? ` (faltan ${daysLeft} día${daysLeft === 1 ? '' : 's'})` : ''}. No lleva descuentos de salud ni pensión.</p>
          </div>
          <div className="flex items-center gap-1.5">
            <select value={year} onChange={e => setYear(Number(e.target.value))} className="px-2 py-1.5 rounded-lg border border-input bg-card text-xs">
              {[0, 1, 2].map(k => Number(today.slice(0, 4)) - k).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <Chip active={semester === 1} onClick={() => setSemester(1)}>Ene – jun</Chip>
            <Chip active={semester === 2} onClick={() => setSemester(2)}>Jul – dic</Chip>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground flex items-start gap-1.5 bg-muted/30 rounded-lg p-2.5"><Info size={13} className="shrink-0 mt-0.5" />
          <span><b>Para pagarla junto con el sueldo (una sola transferencia):</b> guarda el cálculo y no le des "Pagar" aquí; sale sola en la próxima liquidación de cada uno, sin descuento de salud ni pensión. Prima = (sueldo mensual + auxilio de transporte si lo recibe) × días trabajados ÷ 360. Un semestre completo son 180 días (medio sueldo). Solo para sueldo fijo; a los de pago por día o por turno no se les calcula. Los días no trabajados salen de las faltas y licencias registradas en Novedades y de los días pagados de menos en las liquidaciones: revísalos y corrígelos si hace falta.</span></p>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[10px] uppercase tracking-wide text-muted-foreground border-b border-border">
              <th className="py-2 pr-2">Pagar</th><th className="py-2 pr-2">Colaborador</th><th className="py-2 pr-2">Sueldo mensual</th><th className="py-2 pr-2">Auxilio</th>
              <th className="py-2 pr-2">Desde</th><th className="py-2 pr-2 text-right">Días no trab.</th><th className="py-2 pr-2 text-right">Días</th><th className="py-2 pr-2 text-right">Prima</th><th className="py-2">Estado</th>
            </tr></thead>
            <tbody>
              {shown.map(r => {
                const e = edits[r.employeeId]; const s = r.saved; const paid = s?.status === 'paid'; const c = calc(r); const locked = paid || !!s?.settlementId;
                if (!e) return null;
                const over2 = e.salary > data.smmlv * 2;
                return (
                  <tr key={r.employeeId} className={cn('border-b border-border align-top', !e.include && 'opacity-50')} data-prima-row={r.employeeId}>
                    <td className="py-2 pr-2"><input type="checkbox" checked={e.include} disabled={paid || !!s?.settlementId} onChange={ev => setE(r.employeeId, { include: ev.target.checked })} /></td>
                    <td className="py-2 pr-2 min-w-[160px]">
                      <p className="font-semibold text-brand-dark">{r.name}</p>
                      <p className="text-[10px] text-muted-foreground">{r.position}{r.payMode === 'biweekly' ? ' · quincenal ×2' : ''}{!r.active ? ' · inactivo' : ''}</p>
                      {r.warnings.map((w: string) => <p key={w} className="text-[10px] text-amber-700 flex items-start gap-1"><AlertTriangle size={10} className="shrink-0 mt-0.5" />{w}</p>)}
                      {!locked && r.unpaid.settlementDetail.length > 0 && <p className="text-[10px] text-muted-foreground">En liquidaciones: {r.unpaid.settlementDetail.map((x: any) => `${x.days} día(s) menos del ${fmtDate(x.from).slice(0, 5)} al ${fmtDate(x.to).slice(0, 5)}`).join(' · ')}</p>}
                      {!locked && r.unpaid.novelties > 0 && <p className="text-[10px] text-muted-foreground">Faltas o licencias en Novedades: {r.unpaid.novelties} día(s)</p>}
                      {!locked && e.include && <input value={e.notes} onChange={ev => setE(r.employeeId, { notes: ev.target.value })} placeholder="Nota (opcional)" className="mt-1 w-full px-2 py-1 rounded border border-input bg-card text-[11px]" />}
                      {locked && s.notes && <p className="text-[10px] text-muted-foreground">Nota: {s.notes}</p>}
                    </td>
                    <td className="py-2 pr-2">{locked ? formatPrice(s.salary) : <input value={e.salary ? e.salary.toLocaleString('es-CO') : ''} onChange={ev => setE(r.employeeId, { salary: num(ev.target.value) })} className="w-28 px-2 py-1 rounded border border-input bg-card text-right" data-prima-salary={r.employeeId} />}</td>
                    <td className="py-2 pr-2">{locked ? (s.allowance ? formatPrice(s.allowance) : '—') : (
                      <label className={cn('flex items-center gap-1 whitespace-nowrap', over2 && 'opacity-50')} title={over2 ? 'Gana más de 2 salarios mínimos: no recibe auxilio' : ''}>
                        <input type="checkbox" checked={e.allowanceOn && !over2} disabled={over2} onChange={ev => setE(r.employeeId, { allowanceOn: ev.target.checked })} data-prima-allowance={r.employeeId} />
                        {e.allowanceOn && !over2 ? formatPrice(data.transportAllowance) : 'No'}
                      </label>)}
                    </td>
                    <td className="py-2 pr-2 whitespace-nowrap">{fmtDate(locked ? s.periodStart : r.from)}</td>
                    <td className="py-2 pr-2 text-right">{locked ? s.unpaidDays : <input type="number" min={0} max={r.periodDays} value={e.unpaid} onChange={ev => setE(r.employeeId, { unpaid: Math.min(r.periodDays, num(ev.target.value)) })} className="w-14 px-2 py-1 rounded border border-input bg-card text-right" data-prima-unpaid={r.employeeId} />}</td>
                    <td className="py-2 pr-2 text-right">{locked ? s.days : c.days}<span className="text-muted-foreground">/{r.periodDays}</span></td>
                    <td className="py-2 pr-2 text-right font-bold text-brand-primary whitespace-nowrap" data-prima-amount={r.employeeId}>{formatPrice(locked ? s.amount : e.include ? c.amount : 0)}</td>
                    <td className="py-2 whitespace-nowrap">
                      {paid ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1"><CheckCircle2 size={10} /> Pagada{s.settlementId ? ' en nómina' : ''}</span>
                        : s?.settlementId ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-semibold inline-flex items-center gap-1" data-prima-in-settlement><Clock size={10} /> En liquidación #{s.settlementId}</span>
                        : s && !isDirty(r) ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold inline-flex items-center gap-1"><Clock size={10} /> Pendiente</span>
                        : e.include ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground font-semibold">Sin guardar</span> : null}
                      <div className="flex gap-1 mt-1">
                        {s && !paid && !s.settlementId && !isDirty(r) && <button onClick={() => { setPaying({ ...s, employeeName: r.name }); setPayMethod('transfer'); setPayFromCash(false); }} className="px-2 py-0.5 rounded bg-brand-button text-brand-on-button text-[10px] font-semibold" data-prima-pay={r.employeeId}>Pagar</button>}
                        {s && !isDirty(r) && <button onClick={() => receipt(r)} className="px-2 py-0.5 rounded border border-border bg-white text-[10px] font-semibold" title="Comprobante"><Printer size={11} /></button>}
                        {s && !s.settlementId && <button onClick={() => remove(r)} className="p-0.5 text-muted-foreground hover:text-red-600" title="Borrar"><Trash2 size={12} /></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!shown.length && <p className="text-center text-xs text-muted-foreground py-4">No hay colaboradores con sueldo fijo.</p>}

        <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
          <div className="text-xs">
            <p><span className="text-muted-foreground">Total prima ({included.length}):</span> <b className="text-brand-primary text-base" data-prima-total>{formatPrice(total)}</b></p>
            {paidTotal > 0 && <p className="text-[11px] text-muted-foreground">Pagado: {formatPrice(paidTotal)} · falta: {formatPrice(total - paidTotal)}</p>}
          </div>
          <div className="flex gap-2">
            <button onClick={excel} className="px-3 py-2 rounded-xl border border-border bg-white text-xs font-semibold">Excel</button>
            <button onClick={save} disabled={saving || !dirty} className="px-4 py-2 rounded-xl gradient-primary text-primary-foreground text-xs font-bold disabled:opacity-50" data-prima-save>
              {saving ? 'Guardando…' : dirty ? 'Guardar cálculo' : 'Cálculo guardado'}
            </button>
          </div>
        </div>
        {dirty && <p className="text-[11px] text-amber-700">Hay cambios sin guardar. Guarda el cálculo para poder pagar.</p>}
        {msg.ok && <p className="text-xs text-emerald-700" data-prima-msg>{msg.ok}</p>}
        {msg.err && <p className="text-xs text-red-600">{msg.err}</p>}
      </div>

      {others.length > 0 && (
        <div className="bg-card rounded-xl border border-border shadow-card">
          <button onClick={() => setShowOthers(v => !v)} className="w-full px-4 py-2.5 text-left text-xs font-semibold text-brand-dark">
            {showOthers ? '▾' : '▸'} No se les calcula prima ({others.length})
          </button>
          {showOthers && <ul className="px-4 pb-3 space-y-1">{others.map(r => <li key={r.employeeId} className="text-[11px]"><b>{r.name}</b> <span className="text-muted-foreground">· {r.reason}</span></li>)}</ul>}
        </div>
      )}

      {paying && (
        <Modal title={`Pagar prima a ${paying.employeeName}`} onClose={() => setPaying(null)}>
          <p className="text-2xl font-bold text-brand-primary">{formatPrice(paying.amount)}</p>
          <p className="text-[11px] text-muted-foreground">Se registra como gasto de nómina (prima de servicios) en Finanzas y en Contabilidad.</p>
          <div><label className={LABEL}>Método</label><div className="flex gap-2">{Object.entries(METHODS).map(([k, l]) => <Chip key={k} active={payMethod === k} onClick={() => setPayMethod(k)}>{l}</Chip>)}</div></div>
          {payMethod === 'cash' && (
            <label className={cn('flex items-start gap-2 p-3 rounded-lg border text-xs', currentShift ? 'border-brand-accent/40 bg-brand-card cursor-pointer' : 'border-border bg-muted/30 opacity-70')}>
              <input type="checkbox" disabled={!currentShift} checked={payFromCash && !!currentShift} onChange={e => setPayFromCash(e.target.checked)} className="mt-0.5" />
              <span><span className="font-semibold text-brand-dark block">Sale de la caja abierta</span><span className="text-muted-foreground">{currentShift ? 'Se registra como retiro en el turno actual.' : 'No hay turno abierto.'}</span></span>
            </label>
          )}
          <button onClick={pay} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold" data-prima-confirm>Confirmar pago</button>
        </Modal>
      )}
    </div>
  );
};
