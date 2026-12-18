import { useCallback, useEffect, useState } from 'react';
import { Bike, Phone, MapPin, MessageCircle, Banknote, CheckCircle2, Navigation, RefreshCw, Clock, StickyNote, Smartphone, ArrowLeftRight, CreditCard, PackageCheck, Info } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useStore, type Order } from '@/store/useStore';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { elapsedLabel, PAYMENT_LABEL } from '@/lib/restaurant';
import { splitParts, PAY_NAMES } from '@/lib/paymentSplit';

// Sin cobrar: lo que falta después del abono (p. ej. la transferencia que confirmó el bot)
const toDue = (o: Order) => (o.paymentStatus === 'paid' || o.paymentMethod === 'platform' ? 0 : Math.max(0, (o.amountDue ?? o.total) - (o.deposit?.amount || 0)));
// Domicilio en efectivo que la caja ya registró como cobrado: el cliente igual paga al recibir
// Pago mixto registrado en caja (efectivo + transferencia...): el domiciliario cobra solo la parte en efectivo
const cashPart = (o: Order) => splitParts(o.paymentSplit).filter(p => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
const cashAtDoor = (o: Order) => (o.paymentStatus !== 'paid' ? 0 : o.paymentMethod === 'cash' ? o.total + (o.tip || 0) : o.paymentMethod === 'mixed' ? cashPart(o) : 0);
const waPhone = (p?: string) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '57' + d : d; };

/** Pantalla del repartidor (celular): sus pedidos asignados con datos del cliente y lo que debe cobrar. */
const CourierPage = () => {
  const user = useStore(s => s.user);
  const orders = useStore(s => s.orders);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [delivering, setDelivering] = useState<Order | null>(null);

  const load = useCallback(async () => {
    try { setData(await api.getMyDeliveries()); } catch (e: any) { toast.error(e.message); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  // Se actualiza cuando llega un cambio de pedido por el socket y cada 20 segundos
  const sig = orders.filter(o => o.type === 'delivery').map(o => `${o.id}:${o.status}:${o.driverId || ''}:${o.paymentStatus}`).join('|');
  useEffect(() => { load(); }, [sig, load]);
  useEffect(() => { const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);

  const act = async (o: Order, action: 'shipped' | 'delivered', body?: any) => {
    try { await api.courierAction(o.id, action, body); toast.success(action === 'shipped' ? 'Pedido en camino' : 'Pedido entregado'); setDelivering(null); load(); } catch (e: any) { toast.error(e.message); }
  };

  if (loading && !data) return <p className="p-6 text-sm text-muted-foreground">Cargando tus domicilios...</p>;
  if (data && !data.linked) return (
    <div className="max-w-md mx-auto p-6 text-center space-y-2 font-sans">
      <Bike size={32} className="mx-auto text-brand-primary" />
      <h2 className="font-display font-bold text-lg text-brand-dark">Tu usuario no está vinculado como repartidor</h2>
      <p className="text-sm text-muted-foreground">Pídele al administrador que en Configuración → Usuarios te asigne el perfil <b>Domiciliario</b>.</p>
    </div>
  );

  const active: Order[] = data?.active || [];
  const delivered: Order[] = data?.delivered || [];
  return (
    <div className="max-w-xl mx-auto space-y-3 font-sans pb-6" data-testid="courier-page">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display font-bold text-lg text-brand-dark flex items-center gap-2"><Bike size={20} /> Mis domicilios</h2>
          <p className="text-xs text-muted-foreground">{user?.name} · se actualiza solo</p>
        </div>
        <button onClick={() => { setLoading(true); load(); }} className="w-10 h-10 rounded-xl border border-border bg-white flex items-center justify-center" title="Actualizar"><RefreshCw size={16} className={cn(loading && 'animate-spin')} /></button>
      </div>

      <div className="rounded-xl border-2 border-violet-200 bg-violet-50 px-3 py-2.5 flex items-center justify-between gap-2" data-courier-fees>
        <div><p className="text-[10px] font-semibold uppercase text-violet-800">Mis envíos hoy</p><p className="font-display font-bold text-2xl text-violet-900">{formatPrice(data?.feesToday || 0)}</p></div>
        <div className="text-right text-xs text-violet-900"><p><b>{delivered.length}</b> entregado(s)</p>{(data?.feesPending || 0) > 0 && <p>+ {formatPrice(data.feesPending)} en curso</p>}</div>
      </div>
      {data?.float?.amount > 0 && (
        <div className={cn('rounded-xl border-2 px-3 py-2.5 text-xs', data.float.returned ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-sky-200 bg-sky-50 text-sky-900')} data-courier-float>
          <div className="flex items-center justify-between gap-2"><span className="font-semibold uppercase text-[10px]">Base para vueltos</span><b className="font-display text-lg">{formatPrice(data.float.amount)}</b></div>
          <p>{data.float.returned ? '✓ Ya la devolviste a la caja.' : <>Al final entregas a la caja: efectivo cobrado {formatPrice(data.cashCollected || 0)} + base {formatPrice(data.float.amount)} = <b data-courier-deliver>{formatPrice((data.cashCollected || 0) + data.float.amount)}</b></>}</p>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-card rounded-xl border border-border p-2.5 text-center"><p className="text-[10px] font-semibold uppercase text-muted-foreground">Por entregar</p><p className="font-display font-bold text-xl text-brand-dark">{active.length}</p></div>
        <div className="bg-amber-50 rounded-xl border border-amber-200 p-2.5 text-center"><p className="text-[10px] font-semibold uppercase text-amber-800">Por cobrar</p><p className="font-display font-bold text-lg text-amber-800">{formatPrice(data?.cashToCollect || 0)}</p></div>
        <div className="bg-emerald-50 rounded-xl border border-emerald-200 p-2.5 text-center"><p className="text-[10px] font-semibold uppercase text-emerald-800">Efectivo hoy</p><p className="font-display font-bold text-lg text-emerald-800">{formatPrice(data?.cashCollected || 0)}</p></div>
      </div>

      {active.length === 0 && <div className="bg-card rounded-2xl border border-border p-8 text-center text-muted-foreground"><PackageCheck size={30} className="mx-auto mb-2 text-emerald-500" /><p className="text-sm">No tienes pedidos asignados en este momento.</p></div>}

      {active.map(o => {
        const pending = toDue(o);
        const due = pending || cashAtDoor(o);
        const addr = [o.customer.address, o.customer.address2, o.customer.neighborhood].filter(Boolean).join(', ');
        const changeFor = o.cashReceived && o.cashReceived > due ? o.cashReceived : 0;
        return (
          <div key={o.id} className="bg-card rounded-2xl border-2 border-brand-primary/15 shadow-card overflow-hidden" data-courier-order={o.id}>
            <div className="px-4 py-2.5 bg-brand-card flex items-center justify-between gap-2">
              <p className="font-bold text-brand-dark">Pedido #{o.id}</p>
              <span className="text-[11px] font-semibold flex items-center gap-1 text-brand-muted"><Clock size={12} /> {elapsedLabel(o.createdAt)}{o.estimatedMinutes ? ` / ${o.estimatedMinutes} min` : ''} · {o.status === 'shipped' ? 'En camino' : o.status === 'ready' ? 'Listo para salir' : 'En preparación'}</span>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <p className="text-lg font-bold text-brand-dark leading-tight">{o.customer.name || 'Cliente'}</p>
                {addr && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer" className="mt-1 flex items-start gap-1.5 text-sm text-brand-dark underline decoration-dotted"><MapPin size={15} className="mt-0.5 shrink-0 text-brand-primary" /> {addr}</a>}
                {o.customer.phone && (
                  <div className="mt-2 flex gap-2">
                    <a href={`tel:${o.customer.phone}`} className="flex-1 py-2 rounded-xl border border-border bg-white text-sm font-semibold flex items-center justify-center gap-1.5"><Phone size={15} /> {o.customer.phone}</a>
                    <a href={`https://wa.me/${waPhone(o.customer.phone)}`} target="_blank" rel="noreferrer" className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1.5"><MessageCircle size={15} /> WhatsApp</a>
                  </div>
                )}
              </div>

              {due > 0 ? (
                <div className="rounded-xl bg-amber-100 border-2 border-amber-300 px-3 py-2.5">
                  <p className="text-[11px] font-bold uppercase text-amber-900 flex items-center gap-1"><Banknote size={13} /> Cobrar al entregar</p>
                  <p className="font-display font-bold text-2xl text-amber-900">{formatPrice(due)}</p>
                  <p className="text-xs text-amber-900">{PAYMENT_LABEL[o.paymentMethod] || 'Efectivo'}{o.paymentMethod === 'cash' && !changeFor ? ' · paga exacto (o pregúntale con cuánto paga)' : ''}{!pending ? ' · ya registrado en caja: recoge el efectivo' : ''}</p>
                  {!pending && o.paymentMethod === 'mixed' && <p className="text-xs text-amber-900 mt-0.5" data-courier-mixed={o.id}>Pago mixto: {splitParts(o.paymentSplit).map(p => `${PAY_NAMES[p.method] || p.method} ${formatPrice(p.amount)}`).join(' + ')}. <b>Solo cobra el efectivo.</b></p>}
                  {changeFor > 0 && (
                    <div className="mt-2 grid grid-cols-2 gap-2" data-courier-change={o.id}>
                      <div className="rounded-lg bg-white/70 px-2 py-1.5"><p className="text-[10px] font-bold uppercase text-amber-900">Paga con</p><p className="font-bold text-lg text-amber-950">{formatPrice(changeFor)}</p></div>
                      <div className="rounded-lg bg-emerald-600 text-white px-2 py-1.5"><p className="text-[10px] font-bold uppercase">Lleva de vuelto</p><p className="font-bold text-lg">{formatPrice(changeFor - due)}</p></div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5">
                  <p className="text-sm font-bold text-emerald-800 flex items-center gap-1.5"><CheckCircle2 size={15} /> {o.paymentMethod === 'platform' ? 'Lo paga la plataforma: no cobrar' : `Ya pagado (${PAYMENT_LABEL[o.paymentMethod] || o.paymentMethod}): no cobrar`}</p>
                  <p className="text-xs text-emerald-800">Total del pedido {formatPrice(o.total)}</p>
                </div>
              )}
              {(o.changeDue || 0) > 0 && o.changeMethod !== 'transfer' && (
                <div className="rounded-xl bg-emerald-600 text-white px-3 py-2.5 flex items-center justify-between gap-2" data-courier-transfer-change={o.id}>
                  <div><p className="text-[11px] font-bold uppercase">Lleva de vuelto</p><p className="text-[11px] opacity-90">Transfirió de más: entrégale este efectivo</p></div>
                  <p className="font-display font-bold text-2xl">{formatPrice(o.changeDue!)}</p>
                </div>
              )}

              <div className="text-xs text-brand-dark space-y-0.5">
                {o.items.map((i, k) => <p key={k}><b>{i.quantity}x</b> {i.name}{i.notes ? <span className="text-muted-foreground"> · {i.notes}</span> : ''}</p>)}
                {o.notes && <p className="mt-1 text-amber-800 bg-amber-50 rounded-lg px-2 py-1 flex items-start gap-1"><StickyNote size={12} className="mt-0.5 shrink-0" /> {o.notes}</p>}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => act(o, 'shipped')} disabled={o.status === 'shipped'} className="py-3 rounded-xl border border-brand-primary/30 bg-white text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"><Navigation size={16} /> {o.status === 'shipped' ? 'En camino' : 'Voy en camino'}</button>
                <button onClick={() => (pending > 0 ? setDelivering(o) : act(o, 'delivered'))} className="py-3 rounded-xl gradient-primary text-primary-foreground text-sm font-bold flex items-center justify-center gap-1.5"><PackageCheck size={16} /> Entregado</button>
              </div>
            </div>
          </div>
        );
      })}

      {delivered.length > 0 && (
        <div className="bg-card rounded-xl border border-border overflow-hidden">
          <p className="px-4 py-2 text-xs font-bold text-brand-dark bg-brand-card">Entregados hoy ({delivered.length})</p>
          {delivered.map(o => (
            <div key={o.id} className="px-4 py-2 border-t border-border flex items-center justify-between text-xs">
              <span><b>#{o.id}</b> · {o.customer.name}</span>
              <span className="font-semibold text-right">{formatPrice(o.total)} · {PAYMENT_LABEL[o.paymentMethod] || o.paymentMethod}{o.deliveryFee ? <span className="block text-[10px] text-violet-700">envío {formatPrice(o.deliveryFee)}</span> : null}</span>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground flex items-start gap-1"><Info size={12} className="mt-0.5 shrink-0" /> Al marcar "Entregado" en un pedido contra entrega, queda cobrado con la forma de pago que registró la caja; si es efectivo, suma a tu cuadre.</p>

      {delivering && <DeliverModal order={delivering} onClose={() => setDelivering(null)} onConfirm={body => act(delivering, 'delivered', body)} />}
    </div>
  );
};

const DeliverModal = ({ order, onClose, onConfirm }: { order: Order; onClose: () => void; onConfirm: (b: any) => void }) => {
  const due = toDue(order);
  // La forma de pago la define la caja al tomar el pedido: el domiciliario solo la ve
  const method: 'cash' | 'transfer' | 'card' = order.paymentMethod === 'transfer' || order.paymentMethod === 'card' ? order.paymentMethod : 'cash';
  const [received, setReceived] = useState(order.cashReceived && order.cashReceived > due ? String(order.cashReceived) : '');
  const r = Math.round(Number(received) || 0);
  const PAY: Record<'cash' | 'transfer' | 'card', [string, any]> = { cash: ['Efectivo', Banknote], transfer: ['Transferencia / Nequi', ArrowLeftRight], card: ['Datáfono', CreditCard] };
  const [label, Icon] = PAY[method];
  return (
    <div className="fixed inset-0 !m-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-sm p-5 space-y-3 shadow-2xl" onClick={e => e.stopPropagation()}>
        <h4 className="font-bold text-brand-dark">Entregar pedido #{order.id}</h4>
        <p className="text-2xl font-display font-bold text-brand-dark">{formatPrice(due)}</p>
        <div data-courier-pay-method={method}>
          <p className="text-[11px] font-semibold uppercase text-muted-foreground">Forma de pago</p>
          <p className="mt-1 py-2.5 px-3 rounded-xl border border-brand-primary bg-brand-card text-sm font-semibold flex items-center gap-2"><Icon size={16} /> {label}</p>
          <p className="text-[11px] text-muted-foreground mt-1">La define la caja. Si el cliente quiere pagar de otra forma, avísale a la caja para que la cambie antes de confirmar.</p>
        </div>
        {method === 'cash' && (
          <div>
            <label className="text-xs font-medium text-muted-foreground">¿Con cuánto pagó? (opcional)</label>
            <input type="number" inputMode="numeric" value={received} onChange={e => setReceived(e.target.value)} placeholder={String(due)} className="w-full mt-1 px-3 py-2.5 rounded-xl border border-input text-lg font-mono" />
            {r > due && <p className="text-sm font-bold text-emerald-700 mt-1 flex items-center gap-1"><Smartphone size={14} /> Cambio: {formatPrice(r - due)}</p>}
          </div>
        )}
        <button onClick={() => onConfirm({ method, cashReceived: method === 'cash' ? r : 0 })} disabled={method === 'cash' && r > 0 && r < due} className="w-full py-3 rounded-xl gradient-primary text-primary-foreground font-bold disabled:opacity-40">Confirmar entrega y cobro</button>
      </div>
    </div>
  );
};

export default CourierPage;
