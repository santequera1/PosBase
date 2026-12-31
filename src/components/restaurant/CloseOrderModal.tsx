import { useEffect, useMemo, useState } from 'react';
import { Banknote, CreditCard, QrCode, Smartphone, Handshake, Split, Printer, CheckCircle2, UserMinus, FileCheck2 } from 'lucide-react';
import { ElectronicInvoiceModal } from '@/components/ElectronicInvoiceModal';
import { DiscountPicker, type DiscountSel } from '@/components/DiscountPicker';
import type { Order } from '@/store/useStore';
import { useStore } from '@/store/useStore';
import { api } from '@/lib/api';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Modal, Chip, INPUT, LABEL } from '@/components/common/Primitives';
import { PAYMENT_LABEL } from '@/lib/restaurant';
import { canDo } from '@/lib/permissions';
import { printReceipt, printPreBill, suggestedTipPct } from '@/lib/netPrint';
import { NiceSelect } from '@/components/ui/nice-select';
import { MixedPayment, mixedState, type MixedLine } from '@/components/MixedPayment';

const METHODS = [
  { id: 'cash', label: 'Efectivo', icon: Banknote },
  { id: 'card', label: 'Datáfono', icon: CreditCard },
  { id: 'transfer', label: 'QR / Nequi', icon: QrCode },
  { id: 'platform', label: 'Plataforma', icon: Smartphone },
  { id: 'credit', label: 'A crédito', icon: Handshake },
  { id: 'mixed', label: 'Varios medios', icon: Split },
  { id: 'payroll', label: 'Nómina', icon: UserMinus },
];

/** Cobro de una cuenta: descuento con motivo, propina, uno o dos medios de pago, vueltas. */
export const CloseOrderModal = ({ order, onClose, onClosed, onPrebill }: { order: Order; onClose: () => void; onClosed: (o: Order) => void; onPrebill?: () => void }) => {
  const restaurant = useStore(s => s.restaurant);
  const user = useStore(s => s.user);
  const tipEnabled = restaurant ? (order.type === 'dine-in' ? restaurant.tipDineIn : order.type === 'pickup' ? restaurant.tipCounter : restaurant.tipDelivery) : false;
  const tipPct = restaurant?.tipPercent ?? 10;
  const [discount, setDiscount] = useState(String(order.discount || ''));
  const [discountReason, setDiscountReason] = useState(order.discountReason || '');
  // Descuento del catálogo (Empleados, Clientes...) que ya traía la cuenta
  const [cat, setCat] = useState<DiscountSel | null>(order.discountId && order.discount ? { discountId: order.discountId, name: order.discountName || 'Descuento', amount: order.discount, employeeId: order.discountEmployeeId, employeeName: order.discountEmployeeName } : null);
  const [tipMode, setTipMode] = useState<'none' | 'suggested' | 'custom'>(order.tip ? 'custom' : tipEnabled ? 'suggested' : 'none');
  const [tipCustom, setTipCustom] = useState(String(order.tip || ''));
  // Si el restaurante reparte todo en común (Personal → Propinas), no se ofrece "para el mesero"
  const [tipsAllCommon, setTipsAllCommon] = useState(false);
  useEffect(() => { api.getTipsConfig().then((c: any) => { if (c?.allCommon) { setTipsAllCommon(true); setTipTo('common'); } }).catch(() => {}); }, []);
  const [tipTo, setTipTo] = useState<'common' | 'waiter'>(order.waiterId ? 'waiter' : 'common');
  const [method, setMethod] = useState<string>(order.paymentMethod && order.paymentMethod !== 'mixed' ? order.paymentMethod : 'cash');
  const [cashReceived, setCashReceived] = useState(order.type === 'delivery' && order.paymentStatus !== 'paid' && order.cashReceived ? String(order.cashReceived) : '');
  // Pago con varios medios (efectivo + Nequi + datáfono...)
  // Transferencia: cuánto llegó de verdad. Si el cliente transfirió de más, la diferencia se le devuelve (vuelto) o queda de propina
  const [transferReceived, setTransferReceived] = useState('');
  const [overpayAs, setOverpayAs] = useState<'change' | 'tip'>(order.type === 'dine-in' ? 'tip' : 'change');
  const [changeMethod, setChangeMethod] = useState<'cash' | 'transfer'>('cash');
  const [mixLines, setMixLines] = useState<MixedLine[]>([{ method: 'cash', amount: '' }, { method: 'transfer', amount: '' }]);
  const [mixReceived, setMixReceived] = useState(order.type === 'delivery' && order.paymentStatus !== 'paid' && order.cashReceived ? String(order.cashReceived) : '');
  const [markDelivered, setMarkDelivered] = useState(order.type !== 'delivery' || order.status === 'shipped');
  // Descuento de nómina: empleado (por defecto el del descuento de trabajador, si lo hay); el consumo se descuenta completo en su próxima quincena
  const staffAll = restaurant?.staff.all || [];
  const [payEmp, setPayEmp] = useState<number>(order.discountEmployeeId || 0);
  // El trabajador al que se le hizo el descuento es a quien se le carga a la nómina: si se cambia el descuento a otro
  // trabajador, la nómina lo sigue (antes se quedaba con el primero y el consumo terminaba a nombre de quien no era)
  useEffect(() => { if (cat?.employeeId) setPayEmp(cat.employeeId); }, [cat?.employeeId]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Order | null>(null);
  const [showFe, setShowFe] = useState(false);

  const base = order.subtotal + (order.deliveryFee || 0);
  const disc = cat ? Math.min(base, cat.amount) : Math.min(base, Math.max(0, Math.round(Number(discount) || 0)));
  const total = base - disc;
  const tip = tipMode === 'none' || method === 'payroll' ? 0 : tipMode === 'suggested' ? Math.round((total * tipPct) / 100) : Math.max(0, Math.round(Number(tipCustom) || 0));
  const deposit = order.deposit?.amount || 0;
  // Con abono de reserva: solo se cobra el saldo
  const due = Math.max(0, total + tip - deposit);
  // El abono ya cubre la cuenta: no hay nada más que cobrar (si pasa del total por transferencia, la diferencia es vuelto)
  const covered = deposit > 0 && due === 0;
  const depChange = covered && (order.deposit?.method || 'transfer') === 'transfer' ? deposit - (total + tip) : 0;
  const received = Math.round(Number(cashReceived) || 0);
  const change = method === 'cash' && received > due ? received - due : 0;
  const transferred = Math.round(Number(transferReceived) || 0);
  const overpay = method === 'transfer' && !covered && transferred > due ? transferred - due : 0;
  const overpayTip = overpayAs === 'tip' ? overpay : 0;
  const changeDue = depChange + (overpayAs === 'change' ? overpay : 0);
  const charged = due + overpayTip;
  const mix = mixedState(mixLines, due);
  const splitOk = covered || method !== 'mixed' || mix.ok;
  const quick = useMemo(() => [due, Math.ceil(due / 5000) * 5000, Math.ceil(due / 10000) * 10000, Math.ceil(due / 50000) * 50000].filter((v, i, arr) => v >= due && arr.indexOf(v) === i).slice(0, 4), [due]);

  const submit = async () => {
    setSaving(true); setError('');
    try {
      const closed = await api.closeRestaurantOrder(order.id, {
        paymentMethod: method, discount: disc, discountReason, tip: tip + overpayTip, tipTo, markDelivered,
        ...(overpay > 0 && overpayAs === 'change' ? { transferReceived: transferred } : {}),
        ...(changeDue > 0 ? { changeMethod } : {}),
        ...(cat ? { discountId: cat.discountId, discountValue: cat.value, discountEmployeeId: cat.employeeId } : {}),
        cashReceived: method === 'cash' ? (received || due) : undefined,
        ...(method === 'payroll' ? { payrollEmployeeId: payEmp, payrollInstallments: 1 } : {}),
        paymentSplit: method === 'mixed' ? { parts: mix.parts } : undefined,
        ...(method === 'mixed' && mix.change > 0 ? { cashReceived: mix.cashReceived } : method === 'mixed' && Number(mixReceived) > 0 ? { cashReceived: Math.round(Number(mixReceived)) } : {}),
      });
      setDone(closed);
      onClosed(closed);
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  const print = () => { if (done) printReceipt(done); };

  if (done) {
    return (
      <Modal title="Cobro registrado" onClose={onClose}>
        <div className="text-center space-y-2 py-2">
          <CheckCircle2 size={44} className="mx-auto text-emerald-600" />
          <p className="text-2xl font-bold text-brand-dark">{formatPrice(done.amountDue || done.total)}</p>
          <p className="text-xs text-muted-foreground">{PAYMENT_LABEL[done.paymentMethod] || done.paymentMethod}{done.paymentStatus === 'pending' ? ' · queda por cobrar' : ''}{done.cashChange ? ` · vueltas ${formatPrice(done.cashChange)}` : ''}</p>
          {done.tip ? <p className="text-xs text-muted-foreground">Propina {formatPrice(done.tip)} registrada en Personal.</p> : null}
          {done.changeDue ? <p className="text-sm font-bold text-emerald-700" data-close-done-change>Vuelto a devolver {formatPrice(done.changeDue)} {done.changeMethod === 'transfer' ? 'por transferencia' : done.type === 'delivery' ? 'en efectivo (lo lleva el domiciliario)' : 'en efectivo'}</p> : null}
          {done.paymentMethod === 'payroll' && <p className="text-xs font-semibold text-emerald-700" data-payroll-done>Cargado a la nómina de {staffAll.find(e => e.id === payEmp)?.name || 'el empleado'}: queda en su perfil (Personal → Préstamos y consumos).</p>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={print} className="py-2.5 rounded-xl border border-border bg-white text-sm font-semibold text-brand-dark flex items-center justify-center gap-1.5"><Printer size={15} /> Imprimir recibo</button>
          <button onClick={() => setShowFe(true)} className="py-2.5 rounded-xl border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-900 flex items-center justify-center gap-1.5" data-close-fe><FileCheck2 size={15} /> Factura electrónica</button>
          <button onClick={onClose} className="col-span-2 py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold">Listo</button>
        </div>
        {showFe && <ElectronicInvoiceModal order={done} onClose={() => setShowFe(false)} />}
      </Modal>
    );
  }

  return (
    <Modal title={`Cobrar · ${order.type === 'dine-in' ? `Mesa ${order.tableLabel}` : order.label || order.customer.name}`} onClose={onClose} wide>
      <div className="grid sm:grid-cols-5 gap-4 text-sm">
        <div className="sm:col-span-2 space-y-3">
          <div className="rounded-xl bg-brand-card border border-brand-accent/40 p-3 space-y-1 text-xs">
            <div className="flex justify-between"><span>Productos</span><span>{formatPrice(order.subtotal)}</span></div>
            {order.deliveryFee ? <div className="flex justify-between"><span>Envío</span><span>{formatPrice(order.deliveryFee)}</span></div> : null}
            {disc > 0 && <div className="flex justify-between text-red-700"><span>{cat ? cat.name : 'Descuento'}</span><span>− {formatPrice(disc)}</span></div>}
            <div className="flex justify-between font-semibold border-t border-border pt-1"><span>Total</span><span>{formatPrice(total)}</span></div>
            {tip > 0 && <div className="flex justify-between"><span>Propina</span><span>+ {formatPrice(tip)}</span></div>}
            {overpayTip > 0 && <div className="flex justify-between text-emerald-700" data-close-overpay><span>Transfirió de más (propina)</span><span>+ {formatPrice(overpayTip)}</span></div>}
            {deposit > 0 && <div className="flex justify-between text-emerald-700" data-close-deposit><span>Abono ya pagado{order.deposit?.note ? ` (${order.deposit.note})` : ''}</span><span>− {formatPrice(deposit)}</span></div>}
            <div className="flex justify-between text-base font-bold text-brand-dark border-t border-border pt-1"><span>A pagar</span><span>{formatPrice(due)}</span></div>
            {changeDue > 0 && <div className="flex justify-between text-sm font-bold text-white bg-emerald-600 rounded-md px-1.5 py-0.5" data-close-change><span>Vuelto a devolver</span><span>{formatPrice(changeDue)}</span></div>}
          </div>
          {canDo(user, 'discounts') && (
            <div className="space-y-1.5">
              <label className={LABEL}>Descuento</label>
              <DiscountPicker items={order.items} value={cat} onChange={v => { setCat(v); if (v) { setDiscount(''); setDiscountReason(''); } }} />
              {!cat && (
                <div className="flex gap-2">
                  <input type="number" min={0} value={discount} onChange={e => setDiscount(e.target.value)} placeholder="Otro valor" className={cn(INPUT, 'font-mono w-28')} />
                  <input value={discountReason} onChange={e => setDiscountReason(e.target.value)} placeholder="Motivo (obligatorio si hay descuento)" className={INPUT} />
                </div>
              )}
            </div>
          )}
          {tipEnabled && (
            <div>
              <label className={LABEL}>Propina</label>
              <div className="flex flex-wrap gap-1.5">
                <Chip active={tipMode === 'none'} onClick={() => setTipMode('none')}>Sin propina</Chip>
                <Chip active={tipMode === 'suggested'} onClick={() => setTipMode('suggested')}>{tipPct}% sugerida · {formatPrice(Math.round((total * tipPct) / 100))}</Chip>
                <Chip active={tipMode === 'custom'} onClick={() => setTipMode('custom')}>Otro valor</Chip>
              </div>
              {tipMode === 'custom' && <input type="number" min={0} value={tipCustom} onChange={e => setTipCustom(e.target.value)} className={cn(INPUT, 'font-mono mt-1.5 w-32')} placeholder="Valor" />}
              {tip > 0 && order.waiterId && !tipsAllCommon && (
                <div className="flex gap-1.5 mt-1.5"><Chip active={tipTo === 'waiter'} onClick={() => setTipTo('waiter')}>Para {order.waiterName}</Chip><Chip active={tipTo === 'common'} onClick={() => setTipTo('common')}>Propina común</Chip></div>
              )}
            </div>
          )}
        </div>
        <div className="sm:col-span-3 space-y-3">
          <div>
            <label className={LABEL}>Medio de pago</label>
            <div className="grid grid-cols-4 gap-1.5">
              {METHODS.filter(m => (m.id !== 'payroll' || staffAll.length > 0) && !(deposit > 0 && (m.id === 'payroll' || m.id === 'credit'))).map(m => (
                <button key={m.id} onClick={() => setMethod(m.id)} className={cn('py-2.5 px-1 rounded-xl text-[11px] font-bold flex flex-col items-center gap-1 border transition-all', method === m.id ? 'bg-brand-button text-brand-on-button border-brand-primary shadow-md' : 'bg-white text-brand-primary border-brand-primary/15 hover:bg-brand-card')}>
                  <m.icon size={17} />{m.label}
                </button>
              ))}
            </div>
          </div>
          {covered && <p className="text-xs font-semibold text-emerald-700" data-close-covered>El abono ya cubre la cuenta: no hay nada más que cobrar.</p>}
          {method === 'cash' && !covered && (
            <div>
              <label className={LABEL}>Recibido</label>
              <div className="flex flex-wrap gap-1.5 mb-1.5">{quick.map(v => <Chip key={v} active={received === v} onClick={() => setCashReceived(String(v))}>{formatPrice(v)}</Chip>)}</div>
              <input type="number" min={0} value={cashReceived} onChange={e => setCashReceived(e.target.value)} placeholder={String(due)} className={cn(INPUT, 'font-mono')} />
              {received > 0 && received < due && <p className="text-[11px] text-red-600 mt-1">Faltan {formatPrice(due - received)}</p>}
              {change > 0 && <p className="text-sm font-bold text-emerald-700 mt-1">Vueltas: {formatPrice(change)}</p>}
            </div>
          )}
          {method === 'transfer' && !covered && (
            <div data-transfer-box>
              <label className={LABEL}>Valor transferido</label>
              <input type="number" min={0} value={transferReceived} onChange={e => setTransferReceived(e.target.value)} placeholder={String(due)} className={cn(INPUT, 'font-mono')} data-transfer-received />
              {transferred > 0 && transferred < due ? <p className="text-[11px] text-red-600 mt-1">Faltan {formatPrice(due - transferred)}</p>
                : overpay > 0 ? (
                  <div className="mt-1.5 space-y-1" data-overpay-choice>
                    <p className="text-sm font-bold text-emerald-700">Transfirió {formatPrice(overpay)} de más</p>
                    <div className="flex flex-wrap gap-1.5">
                      <Chip active={overpayAs === 'change'} onClick={() => setOverpayAs('change')}>Se le devuelve (vuelto)</Chip>
                      <Chip active={overpayAs === 'tip'} onClick={() => setOverpayAs('tip')}>Lo deja de propina</Chip>
                    </div>
                  </div>
                )
                : <p className="text-[11px] text-muted-foreground mt-1">Si el cliente transfirió más de la cuenta, escribe lo que llegó: la diferencia se le devuelve de vuelto (o queda de propina si así lo dice) y el arqueo cuadra con el banco.</p>}
            </div>
          )}
          {changeDue > 0 && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-2.5 space-y-1.5" data-change-box>
              <p className="text-sm font-bold text-emerald-800">¿Cómo se le devuelven los {formatPrice(changeDue)}?</p>
              <div className="flex flex-wrap gap-1.5">
                <Chip active={changeMethod === 'cash'} onClick={() => setChangeMethod('cash')}>{order.type === 'delivery' ? 'En efectivo (lo lleva el domiciliario)' : 'En efectivo'}</Chip>
                <Chip active={changeMethod === 'transfer'} onClick={() => setChangeMethod('transfer')}>Por transferencia</Chip>
              </div>
              <p className="text-[11px] text-emerald-800">{changeMethod === 'cash' ? 'Sale de la caja: el arqueo lo descuenta del efectivo y suma la transferencia completa.' : 'Devuélveselo por Nequi o banco: no toca el efectivo de la caja.'}</p>
            </div>
          )}
          {method === 'mixed' && !covered && <MixedPayment due={due} lines={mixLines} setLines={setMixLines} cashReceived={mixReceived} setCashReceived={setMixReceived} />}
          {method === 'cash' && order.type === 'delivery' && !['shipped', 'delivered'].includes(order.status) && <p className="text-[11px] text-amber-700" data-delivery-cash-note>Si el cliente paga en efectivo al recibir, no hace falta cobrar aquí: el domiciliario lo cobra al entregar (con el vuelto). Si lo cobras ahora, igual le aparecerá para recoger el efectivo.</p>}
          {method === 'platform' && <p className="text-[11px] text-muted-foreground">La app (Rappi, DiDi) paga después; queda registrado como venta por plataforma, no entra a la caja en efectivo.</p>}
          {method === 'payroll' && (
            <div className="rounded-xl border border-brand-accent/40 bg-brand-card p-3 space-y-2" data-payroll-box>
              <div><label className={LABEL}>Empleado</label>
                <NiceSelect value={String(payEmp)} onChange={e => setPayEmp(Number(e.target.value))} className={INPUT} data-payroll-employee>
                  <option value="0">Elige el empleado...</option>
                  {staffAll.map(e => <option key={e.id} value={String(e.id)}>{e.name}</option>)}
                </NiceSelect></div>
              <p className="text-[11px] text-muted-foreground">No entra a la caja hoy. Queda como consumo del empleado y se descuenta completo en su próxima quincena. Sin propina.</p>
            </div>
          )}
          {method === 'credit' && <p className="text-[11px] text-amber-700">Queda pendiente de pago. Aparecerá en Historial → Por cobrar hasta que se registre el pago.</p>}
          {order.type === 'delivery' && (
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={markDelivered} onChange={e => setMarkDelivered(e.target.checked)} /> Marcar también como entregado</label>
          )}
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button type="button" onClick={async () => { try { await printPreBill(order, suggestedTipPct(order)); onPrebill?.(); } catch (e: any) { setError(e.message); } }} className="w-full py-2 rounded-xl border border-border bg-white text-xs font-semibold text-brand-dark flex items-center justify-center gap-1.5" data-close-prebill><Printer size={14} /> Imprimir precuenta de esta cuenta</button>
          <button onClick={submit} disabled={saving || !splitOk || (disc > 0 && !cat && !discountReason.trim()) || (method === 'cash' && received > 0 && received < due) || (method === 'transfer' && !covered && transferred > 0 && transferred < due) || (method === 'payroll' && !payEmp)} className="w-full py-3 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">
            {saving ? 'Registrando...' : covered ? 'Cerrar cuenta (pagada con el abono)' : method === 'payroll' && payEmp ? `Cargar ${formatPrice(charged)} a ${staffAll.find(e => e.id === payEmp)?.name || 'la nómina'}` : `Cobrar ${formatPrice(charged)}`}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default CloseOrderModal;
