import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChefHat, Receipt, Wallet, MoreHorizontal, Minus, Plus, Trash2, StickyNote, ArrowLeftRight, Merge, Ban, Printer, Pencil, ShoppingBag, Utensils, Split, BadgePercent, PiggyBank, Bike, Tag } from 'lucide-react';
import { DiscountPicker, type DiscountSel } from '@/components/DiscountPicker';
import { toast } from 'sonner';
import { useStore, type Order, type OrderItem } from '@/store/useStore';
import { api } from '@/lib/api';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Modal, Chip, INPUT, LABEL } from '@/components/common/Primitives';
import { ProductPicker } from '@/components/restaurant/ProductPicker';
import { CloseOrderModal } from '@/components/restaurant/CloseOrderModal';
import { orderTitle, statusLabel, STATUS_CLASS, elapsedLabel, CHANNEL_LABEL, TYPE_LABEL, type Channel, isActive } from '@/lib/restaurant';
import { printKitchenTickets } from '@/lib/restaurantPrint';
import { printPreBill, printKitchen, netPrintOn, suggestedTipPct } from '@/lib/netPrint';
import { canDo } from '@/lib/permissions';
import { NiceSelect } from '@/components/ui/nice-select';
import { samePicks } from '@/lib/modifiers';

const backPath = (o: Order) => (o.type === 'dine-in' ? '/tables' : o.type === 'pickup' ? '/counter' : '/delivery');
const sameLine = (a: OrderItem, b: OrderItem) => a.productId === b.productId && (a.size || '') === (b.size || '') && (a.notes || '') === (b.notes || '') && (a.seat || 0) === (b.seat || 0) && a.price === b.price && (a.originalPrice ?? null) === (b.originalPrice ?? null)
  && (a.flavors || '') === (b.flavors || '') && samePicks(a.modifiers, b.modifiers);
/** Precio de la línea: si se cambió en esta venta, el del menú tachado y la insignia (cortesía o precio especial) */
const LinePrice = ({ i }: { i: OrderItem }) => {
  if (i.originalPrice === undefined || i.originalPrice === null || i.originalPrice === i.price) return <span className="font-semibold">{formatPrice(i.price * i.quantity)}</span>;
  return (
    <span className="text-right leading-tight" title={[i.priceNote, i.priceBy ? `por ${i.priceBy}` : ''].filter(Boolean).join(' · ') || undefined} data-line-override={i.price === 0 ? 'cortesia' : 'especial'}>
      <span className="block text-[10px] text-brand-muted line-through">{formatPrice(i.originalPrice * i.quantity)}</span>
      <span className="font-semibold">{i.price === 0 ? 'Cortesía' : formatPrice(i.price * i.quantity)}</span>
    </span>
  );
};
/** Cambiar el precio de un producto solo en esta venta (el del menú no cambia; el inventario se descuenta igual) */
const PriceEditor = ({ item, onApply, onClose }: { item: OrderItem; onApply: (price: number, units: number, reason: string) => Promise<void> | void; onClose: () => void }) => {
  const orig = item.originalPrice ?? item.price;
  const [val, setVal] = useState(String(item.price));
  const [units, setUnits] = useState(item.quantity);
  const [reason, setReason] = useState(item.priceNote || '');
  const [busy, setBusy] = useState(false);
  const n = Math.round(Number(val));
  const valid = val !== '' && Number.isFinite(n) && n >= 0;
  const apply = async () => { if (!valid) return; setBusy(true); try { await onApply(n, units, reason.trim()); } finally { setBusy(false); } };
  return (
    <div className="mt-1.5 rounded-lg border border-brand-primary/30 bg-white p-2 space-y-1.5 text-[11px]" data-price-editor>
      <p className="font-semibold text-brand-dark">Precio solo en esta venta <span className="font-normal text-brand-muted">(el del menú sigue en {formatPrice(orig)}; el inventario se descuenta igual)</span></p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setVal('0')} className={cn('px-2 py-1 rounded-lg border font-semibold', n === 0 && val !== '' ? 'bg-brand-button text-brand-on-button border-brand-primary' : 'border-border')} data-price-courtesy>Cortesía ($0)</button>
        {orig !== item.price && <button type="button" onClick={() => setVal(String(orig))} className="px-2 py-1 rounded-lg border border-border font-semibold" data-price-normal>Precio normal {formatPrice(orig)}</button>}
        <span className="text-brand-muted">o</span>
        <input type="number" min={0} step={100} value={val} onChange={e => setVal(e.target.value)} className="w-24 px-2 py-1 rounded-lg border border-border font-mono" data-price-input />
        <span className="text-brand-muted">c/u</span>
      </div>
      {item.quantity > 1 && (
        <div className="flex items-center gap-1.5"><span className="text-brand-muted">Aplicar a:</span>
          <button type="button" onClick={() => setUnits(item.quantity)} className={cn('px-2 py-1 rounded-lg border font-semibold', units === item.quantity ? 'bg-brand-card border-brand-primary/40' : 'border-border')}>las {item.quantity}</button>
          <button type="button" onClick={() => setUnits(1)} className={cn('px-2 py-1 rounded-lg border font-semibold', units === 1 ? 'bg-brand-card border-brand-primary/40' : 'border-border')} data-price-one>solo 1</button>
        </div>
      )}
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Motivo (opcional): ej. gaseosa de cortesía por el combo" className="w-full px-2 py-1 rounded-lg border border-border" data-price-reason />
      <div className="flex gap-2">
        <button type="button" onClick={apply} disabled={!valid || busy} className="flex-1 py-1.5 rounded-lg bg-brand-button text-brand-on-button font-bold disabled:opacity-40" data-price-apply>{busy ? 'Guardando...' : n === 0 && valid ? 'Dejar en cortesía' : 'Aplicar precio'}</button>
        <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-border font-semibold">Cancelar</button>
      </div>
    </div>
  );
};
/** Insignia de la persona en cuentas separadas */
const SeatBadge = ({ seat, onClick, title }: { seat?: number | null; onClick?: () => void; title?: string }) => (
  <button type="button" onClick={onClick} disabled={!onClick} title={title} className={cn('shrink-0 min-w-[26px] h-6 px-1.5 rounded-md text-[10px] font-bold border', seat ? 'bg-sky-100 text-sky-800 border-sky-200' : 'bg-white text-brand-muted border-dashed border-border', !onClick && 'cursor-default')} data-seat-badge={seat || 0}>{seat ? `P${seat}` : '—'}</button>
);

/** Cuenta abierta: se agregan productos, se mandan comandas a cocina, precuenta y cobro. Sirve para mesas, para llevar y domicilios. */
const OpenOrderPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const orderId = Number(id);
  const { restaurant, orders, user } = useStore();
  const [order, setOrder] = useState<Order | null>(null);
  const [draft, setDraft] = useState<OrderItem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mobileView, setMobileView] = useState<'catalog' | 'account'>('catalog');
  const [showClose, setShowClose] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  // Al abrir "Datos del pedido" para pasar de para llevar a domicilio (o al revés)
  const [editType, setEditType] = useState<'pickup' | 'delivery' | undefined>(undefined);
  const [params, setParams] = useSearchParams();
  const [showDiscount, setShowDiscount] = useState(false);
  const [showDeposit, setShowDeposit] = useState(false);
  const [showMove, setShowMove] = useState<'move' | 'merge' | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [noteEdit, setNoteEdit] = useState<number | null>(null);
  // Editor de precio abierto: 'd3' = línea 3 por enviar, 's15' = producto 15 ya enviado
  const [priceEdit, setPriceEdit] = useState<string | null>(null);
  // Escribiendo una nota en el celular: se ocultan totales y botones para que el teclado no tape el campo
  const [typing, setTyping] = useState(false);
  // Cuentas separadas: elegir productos → cobrar esa parte aparte
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitChild, setSplitChild] = useState<Order | null>(null);
  const splitPaid = useRef(false);
  const splitKeep = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef<OrderItem[]>([]);
  const lastBatch = useRef<{ batch: number; items: OrderItem[] } | null>(null);
  // Última comanda que conoce esta pantalla: si otro equipo confirma el pedido, lo "sin enviar" de aquí ya salió en esa comanda
  const knownBatch = useRef(0);
  // Mientras esta pantalla envía su propia comanda, el aviso del socket no es "de otro equipo"
  const sendingHere = useRef(false);
  const maxBatch = (items: OrderItem[]) => items.reduce((m, i) => Math.max(m, Number(i.batch) || 0), 0);

  const load = useCallback(async () => {
    try {
      const o = await api.getOrder(orderId);
      setOrder(o);
      knownBatch.current = maxBatch(o.items);
      const unsent = o.items.filter((i: OrderItem) => !i.batch);
      setDraft(unsent); draftRef.current = unsent;
    } catch (e: any) { setError(e.message); }
  }, [orderId]);
  useEffect(() => { load(); }, [load]);
  // Desde la tarjeta "Pasar a domicilio": llega con ?tipo=delivery y se abren los datos del pedido con el tipo ya cambiado
  useEffect(() => {
    const t = params.get('tipo');
    if (!t || !order) return;
    if ((t === 'delivery' || t === 'pickup') && order.type !== t && (order.type === 'pickup' || order.type === 'delivery') && order.paymentStatus !== 'paid') { setEditType(t); setShowEdit(true); }
    setParams({}, { replace: true });
  }, [order, params, setParams]);

  // Cambios que llegan por socket (cocina marcó listo, otro cajero cobró...)
  const live = orders.find(o => o.id === orderId);
  useEffect(() => {
    if (!live || !order) return;
    // Otro equipo envió una comanda de esta cuenta: lo pendiente de aquí ya no vale (salió en esa comanda); se toma lo del servidor
    if (!sendingHere.current && maxBatch(live.items) > knownBatch.current) {
      knownBatch.current = maxBatch(live.items);
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
      const unsent = live.items.filter(i => !i.batch);
      const hadDraft = draftRef.current.length > 0;
      setDraft(unsent); draftRef.current = unsent;
      setOrder(live);
      if (hadDraft) toast.info('Este pedido se confirmó a cocina desde otro equipo: la cuenta se actualizó.', { duration: 6000 });
      return;
    }
    if (live.status !== order.status || live.items.filter(i => i.batch).length !== order.items.filter(i => i.batch).length || live.paymentStatus !== order.paymentStatus) {
      setOrder(prev => (prev ? { ...live, items: [...live.items.filter(i => i.batch), ...draftRef.current] } : live));
    }
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const persist = (items: OrderItem[]) => {
    setDraft(items); draftRef.current = items;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try { const o = await api.setOrderItems(orderId, items, knownBatch.current); setOrder(prev => (prev ? { ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] } : o)); }
      catch (e: any) { toast.error(e.message); if (/otro equipo/.test(e.message)) load(); }
    }, 350);
  };
  // Cuentas separadas desde el principio: a quién va lo que se agrega (0 = para la mesa / sin separar)
  const [seat, setSeat] = useState(0);
  const [seatCount, setSeatCount] = useState(2);
  const canCancel = user?.role === 'admin' || canDo(user, 'cancel_orders');
  const addItem = (item: OrderItem) => {
    item = { ...item, seat: seat || null };
    const cur = draftRef.current;
    const idx = cur.findIndex(i => sameLine(i, item));
    const next = idx >= 0 ? cur.map((i, k) => (k === idx ? { ...i, quantity: i.quantity + 1 } : i)) : [...cur, item];
    persist(next);
  };
  const changeQty = (idx: number, delta: number) => {
    const next = draftRef.current.map((i, k) => (k === idx ? { ...i, quantity: i.quantity + delta } : i)).filter(i => i.quantity > 0);
    persist(next);
  };
  const setNote = (idx: number, notes: string) => persist(draftRef.current.map((i, k) => (k === idx ? { ...i, notes } : i)));
  // Corregir un producto ya enviado: quitar una unidad o toda la línea (queda como adición cancelada)
  const removeSent = async (item: OrderItem, quantity?: number) => {
    if (!item.id) return;
    const what = quantity && quantity < item.quantity ? `1 de ${item.quantity} × "${item.name}"` : `"${item.name}"`;
    const reason = window.prompt(`Quitar ${what} de la cuenta (ya se envió a cocina).\nMotivo (opcional): ej. el cliente cambió de opinión`, '');
    if (reason === null) return;
    try { const o = await api.removeSentItem(orderId, item.id, quantity, reason || undefined); setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] }); toast.success('Producto corregido'); } catch (e: any) { toast.error(e.message); }
  };
  // Precio solo en esta venta: en lo que falta por enviar se cambia aquí; en lo ya enviado, en el servidor
  const canPrice = canDo(user, 'discounts');
  const setDraftPrice = (idx: number, price: number, units: number, reason: string) => {
    const cur = draftRef.current; const it = cur[idx]; if (!it) return;
    const orig = it.originalPrice ?? it.price;
    const changed = price === orig ? { price, originalPrice: undefined, priceNote: undefined } : { price, originalPrice: orig, priceNote: reason || undefined };
    const next = units >= it.quantity ? cur.map((x, k) => (k === idx ? { ...x, ...changed } : x))
      : [...cur.slice(0, idx), { ...it, quantity: it.quantity - units }, { ...it, ...changed, quantity: units }, ...cur.slice(idx + 1)];
    persist(next); setPriceEdit(null);
    toast.success(price === 0 ? 'Producto en cortesía: no se cobra y sale del inventario igual' : price === orig ? 'Volvió al precio normal' : `Precio de esta venta: ${formatPrice(price)}`);
  };
  const setSentPrice = async (item: OrderItem, price: number, units: number, reason: string) => {
    if (!item.id) return;
    try { const o = await api.setItemPrice(orderId, item.id, { price, units, reason }); setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] }); setPriceEdit(null); toast.success(price === 0 ? 'Producto en cortesía' : 'Precio cambiado en esta venta'); }
    catch (e: any) { toast.error(e.message); }
  };
  const cycleSeat = (idx: number) => persist(draftRef.current.map((i, k) => (k === idx ? { ...i, seat: ((i.seat || 0) + 1) > seatCount ? null : (i.seat || 0) + 1 } : i)));

  const flush = async () => {
    if (!saveTimer.current) return;
    clearTimeout(saveTimer.current); saveTimer.current = null;
    try { await api.setOrderItems(orderId, draftRef.current, knownBatch.current); }
    catch (e: any) { if (/otro equipo/.test(e.message)) { await load(); throw e; } throw e; }
  };
  const send = async () => {
    if (!order) return;
    setBusy(true);
    try {
      await flush();
      sendingHere.current = true;
      const r = await api.sendToKitchen(orderId).finally(() => { sendingHere.current = false; });
      knownBatch.current = maxBatch(r.order.items);
      setOrder(r.order); setDraft([]); draftRef.current = [];
      if (r.batch) {
        lastBatch.current = { batch: r.batch, items: r.items };
        toast.success(`Comanda #${r.batch} enviada a cocina (${r.items.length} producto${r.items.length === 1 ? '' : 's'})`);
        // Impresión del navegador: no se espera a que cierren el diálogo para volver a la lista
        if (restaurant?.autoPrintKitchen && !netPrintOn()) Promise.resolve(printKitchenTickets(r.order, r.items, r.batch, restaurant)).catch(() => {});
      } else toast.info('No hay productos nuevos para enviar');
      if (r.batch && netPrintOn() && !r.printed) toast.warning('La comanda no se imprimió: no hay impresora de cocina configurada (Configuración → Impresoras).', { duration: 7000 });
      // Enviada la comanda, se vuelve a la lista (mesas, para llevar o domicilios)
      navigate(backPath(order));
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  // Salir de la cuenta sin cobrar: lo que no se ha enviado queda guardado en la cuenta
  const leave = async () => {
    if (order && order.type !== 'dine-in' && draftRef.current.length && window.confirm(`Tienes ${draftRef.current.length} producto(s) sin enviar a cocina.\n\n¿Confirmar el pedido a cocina ahora?`)) { await send(); return; }
    try { await flush(); } catch { /* se reintenta al volver */ }
    if (order && draftRef.current.length) toast.info(`${draftRef.current.length} producto(s) quedaron guardados sin enviar a cocina`);
    if (order) navigate(backPath(order));
  };
  const printLastBatch = () => { if (order && lastBatch.current) printKitchen(order, lastBatch.current.items, lastBatch.current.batch, restaurant); };
  const prebill = async () => {
    if (!order) return;
    setBusy(true);
    try {
      await flush();
      if (draftRef.current.length) { sendingHere.current = true; const r = await api.sendToKitchen(orderId).finally(() => { sendingHere.current = false; }); knownBatch.current = maxBatch(r.order.items); setDraft([]); draftRef.current = []; setOrder(r.order); }
      const o = order.type === 'dine-in' ? await api.setRestaurantStatus(orderId, 'billing') : await api.getOrder(orderId);
      setOrder(o);
      await printPreBill(o, suggestedTipPct(o));
      // Impresa la precuenta, la mesa queda "pidiendo la cuenta" y se vuelve al plano
      if (o.type === 'dine-in') navigate(backPath(o));
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const cancel = async () => {
    if (!order || !window.confirm('¿Anular esta cuenta? Si tenía productos enviados, el inventario se devuelve.')) return;
    try { await api.setRestaurantStatus(orderId, 'cancelled'); toast.success('Cuenta anulada'); navigate(backPath(order)); } catch (e: any) { toast.error(e.message); }
  };
  const openClose = async () => { await flush(); setShowClose(true); };
  const openSplit = async () => {
    try { await flush(); const o = await api.getOrder(orderId); const unsent = o.items.filter((i: OrderItem) => !i.batch); setOrder(o); setDraft(unsent); draftRef.current = unsent; setSplitOpen(true); }
    catch (e: any) { toast.error(e.message); }
  };
  const afterSplit = async () => {
    const child = splitChild;
    setSplitChild(null);
    if (child && !splitPaid.current && splitKeep.current) {
      try { const k = await api.keepSeparate(child.id); toast.success(`Precuenta impresa: la cuenta separada quedó abierta en la mesa como "${k.label || 'otra cuenta'}" para cobrarla después`); } catch (e: any) { toast.error(e.message); }
    } else if (child && !splitPaid.current) { try { await api.unsplitOrder(child.id); toast.info('Cuenta separada sin cobrar: los productos volvieron a la mesa'); } catch (e: any) { toast.error(e.message); } }
    splitPaid.current = false; splitKeep.current = false;
    load();
  };

  const sentGroups = useMemo(() => {
    if (!order) return [] as Array<{ batch: number; items: OrderItem[] }>;
    const map = new Map<number, OrderItem[]>();
    for (const i of order.items.filter(x => x.batch)) { const b = i.batch as number; map.set(b, [...(map.get(b) || []), i]); }
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([batch, items]) => ({ batch, items }));
  }, [order]);
  const subtotal = (order ? order.items.filter(i => i.batch).reduce((a, i) => a + i.price * i.quantity, 0) : 0) + draft.reduce((a, i) => a + i.price * i.quantity, 0);
  // Cuentas separadas: subtotal de cada persona
  const allLines = [...(order ? order.items.filter(i => i.batch) : []), ...draft];
  const anySeat = allLines.some(i => i.seat);
  const seatTotals = Object.entries(allLines.reduce((acc: Record<number, number>, i) => { const k = i.seat || 0; acc[k] = (acc[k] || 0) + i.price * i.quantity; return acc; }, {})).map(([k, v]) => [Number(k), v] as [number, number]).sort((a, b) => (a[0] || 99) - (b[0] || 99));
  useEffect(() => { const max = allLines.reduce((m, i) => Math.max(m, i.seat || 0), 0); if (max > seatCount) setSeatCount(max); }, [allLines.length]);
  const total = Math.max(0, subtotal + (order?.deliveryFee || 0) - (order?.discount || 0));

  if (error) return <div className="p-6 text-sm text-red-600">{error} <button onClick={() => navigate(-1)} className="underline ml-2">Volver</button></div>;
  if (!order) return <div className="p-6 text-sm text-muted-foreground">Cargando cuenta...</div>;
  const closed = !isActive(order);

  return (
    <div className="flex flex-col lg:flex-row h-full w-full bg-brand-bg text-brand-primary overflow-hidden" data-account-page>
      {/* Catálogo */}
      <div className={cn('flex-1 min-h-0 flex-col lg:h-full overflow-hidden border-r border-brand-primary/10', mobileView === 'catalog' ? 'flex' : 'hidden lg:flex')}>
        <div className="flex items-center gap-2 px-3 py-2 bg-brand-surface text-brand-on-dark shrink-0">
          <button onClick={leave} className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center" title="Volver sin cobrar"><ArrowLeft size={18} /></button>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-sm truncate">{orderTitle(order)} <span className="font-normal opacity-70">· {TYPE_LABEL[order.type]}{order.channel && order.channel !== 'local' ? ` · ${CHANNEL_LABEL[order.channel as Channel]}` : ''}</span></p>
            <p className="text-[11px] opacity-70 truncate">{order.type === 'dine-in' ? `${order.people || 0} personas${order.waiterName ? ` · ${order.waiterName}` : ''}` : order.type === 'delivery' ? `${order.customer.neighborhood ? `${order.customer.neighborhood} · ` : ''}${order.customer.address || ''}` : order.customer.phone || ''} · {elapsedLabel(order.createdAt)}</p>
          </div>
          <span className={cn('text-[10px] px-2 py-0.5 rounded-full font-bold', STATUS_CLASS[order.status])}>{statusLabel(order)}</span>
        </div>
        {!closed && (
          <div className="px-3 py-2 bg-white/70 border-b border-brand-primary/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0" data-seat-bar>
            <span className="text-[11px] font-semibold text-brand-muted whitespace-nowrap">Cuentas separadas · para:</span>
            <button onClick={() => setSeat(0)} className={cn('px-2.5 py-1 rounded-lg text-xs font-bold border whitespace-nowrap', !seat ? 'bg-brand-button text-brand-on-button border-brand-primary' : 'bg-white text-brand-dark border-border')}>Toda la mesa</button>
            {Array.from({ length: seatCount }, (_, k) => k + 1).map(n => (
              <button key={n} onClick={() => setSeat(n)} className={cn('px-2.5 py-1 rounded-lg text-xs font-bold border whitespace-nowrap', seat === n ? 'bg-sky-600 text-white border-sky-700' : 'bg-white text-sky-800 border-sky-200')} data-seat={n}>Persona {n}</button>
            ))}
            <button onClick={() => { setSeatCount(c => Math.min(20, c + 1)); setSeat(seatCount + 1); }} className="px-2 py-1 rounded-lg text-xs font-bold border border-dashed border-border text-brand-muted whitespace-nowrap" title="Otra persona" data-seat-add>+ Persona</button>
          </div>
        )}
        {closed ? <div className="p-6 text-sm text-muted-foreground">Esta cuenta ya está cerrada.</div> : <ProductPicker onAdd={addItem} />}
      </div>

      {/* Cuenta */}
      <div className={cn('w-full flex-1 min-h-0 lg:flex-none lg:w-[400px] xl:w-[440px] flex-col lg:h-full bg-white border-l border-brand-primary/10', mobileView === 'account' ? 'flex' : 'hidden lg:flex')}>
        <div className="px-3 py-2 border-b border-brand-primary/10 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <button onClick={leave} className="lg:hidden h-8 pl-1.5 pr-2.5 rounded-lg bg-brand-card text-brand-dark text-xs font-bold flex items-center gap-1" title="Volver sin cobrar" data-leave-account><ArrowLeft size={14} /> {order.type === 'dine-in' ? 'Mesas' : 'Volver'}</button>
            <span className="text-xs font-bold uppercase tracking-wide text-brand-muted">Cuenta #{order.id}</span>
            {order.unsentCount || draft.length ? <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">{draft.length} sin enviar</span> : null}
          </div>
          <div className="relative">
            <button onClick={() => setShowMenu(m => !m)} className="w-8 h-8 rounded-lg hover:bg-brand-card flex items-center justify-center" title="Más opciones"><MoreHorizontal size={18} /></button>
            {showMenu && (
              <div className="absolute right-0 top-full mt-1 w-56 bg-white border border-border rounded-xl shadow-elevated z-30 overflow-hidden text-sm" onMouseLeave={() => setShowMenu(false)}>
                <button onClick={() => { setShowMenu(false); setShowEdit(true); }} className="w-full text-left px-3 py-2 hover:bg-brand-card flex items-center gap-2"><Pencil size={14} /> Editar datos del pedido</button>
                {(order.type === 'pickup' || order.type === 'delivery') && order.paymentStatus !== 'paid' && <button onClick={() => { setShowMenu(false); setEditType(order.type === 'pickup' ? 'delivery' : 'pickup'); setShowEdit(true); }} className="w-full text-left px-3 py-2 hover:bg-brand-card flex items-center gap-2" data-switch-type>{order.type === 'pickup' ? <><Bike size={14} /> Pasar a domicilio</> : <><ShoppingBag size={14} /> Pasar a para llevar</>}</button>}
                {(order.type === 'dine-in' || order.type === 'pickup') && <button onClick={() => { setShowMenu(false); setShowMove('move'); }} className="w-full text-left px-3 py-2 hover:bg-brand-card flex items-center gap-2" data-move-table><ArrowLeftRight size={14} /> {order.type === 'pickup' ? 'Pasar a una mesa' : 'Cambiar de mesa'}</button>}
                {(order.type === 'dine-in' || order.type === 'pickup') && <button onClick={() => { setShowMenu(false); setShowMove('merge'); }} className="w-full text-left px-3 py-2 hover:bg-brand-card flex items-center gap-2"><Merge size={14} /> {order.type === 'pickup' ? 'Unir a una mesa ocupada' : 'Unir con otra mesa'}</button>}
                {<button onClick={() => { setShowMenu(false); openSplit(); }} className="w-full text-left px-3 py-2 hover:bg-brand-card flex items-center gap-2" data-split-menu><Split size={14} /> Cuentas separadas</button>}
                {lastBatch.current && <button onClick={() => { setShowMenu(false); printLastBatch(); }} className="w-full text-left px-3 py-2 hover:bg-brand-card flex items-center gap-2"><Printer size={14} /> Reimprimir última comanda</button>}
                {canDo(user, 'cancel_orders') && <button onClick={() => { setShowMenu(false); cancel(); }} className="w-full text-left px-3 py-2 hover:bg-red-50 text-red-600 flex items-center gap-2"><Ban size={14} /> Anular cuenta</button>}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3"
          onFocus={e => { if ((e.target as HTMLElement).tagName === 'INPUT') { setTyping(true); const t = e.target as HTMLElement; setTimeout(() => t.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); } }}
          onBlur={e => { const box = e.currentTarget; if ((e.target as HTMLElement).tagName === 'INPUT') setTimeout(() => { const a = document.activeElement as HTMLElement | null; if (!(a && a.tagName === 'INPUT' && box.contains(a))) setTyping(false); }, 150); }}>
          {sentGroups.map(g => (
            <div key={g.batch} className="rounded-xl border border-border bg-brand-card/60">
              <div className="px-3 py-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-brand-muted"><span className="flex items-center gap-1"><ChefHat size={11} /> Comanda #{g.batch}</span><span>{g.items.every(i => i.kitchenStatus === 'ready') ? '✓ lista' : g.items.some(i => i.kitchenStatus === 'preparing') ? 'en preparación' : 'en cocina'}</span></div>
              {g.items.map(i => (
                <div key={i.id} className="px-3 py-1.5 flex items-start gap-2 text-xs border-t border-border/60">
                  <span className="font-bold w-6">{i.quantity}x</span>
                  {anySeat && <SeatBadge seat={i.seat} />}
                  <span className="flex-1 min-w-0"><span className="font-semibold text-brand-dark">{i.name}</span>{i.flavors && <span className="block text-[11px] text-brand-primary" data-sent-flavors>{i.flavors}</span>}{i.notes && <span className="block text-[11px] text-brand-muted">➜ {i.notes}</span>}{i.priceNote && <span className="block text-[10px] text-emerald-700">{i.priceNote}</span>}
                    {priceEdit === `s${i.id}` && <PriceEditor item={i} onApply={(p, u, r) => setSentPrice(i, p, u, r)} onClose={() => setPriceEdit(null)} />}</span>
                  <LinePrice i={i} />
                  {canPrice && !closed && order.paymentStatus !== 'paid' && <button onClick={() => setPriceEdit(priceEdit === `s${i.id}` ? null : `s${i.id}`)} className={cn('w-6 h-6 rounded-md flex items-center justify-center', i.originalPrice !== undefined ? 'text-emerald-700 bg-emerald-50' : 'text-brand-muted hover:text-brand-primary')} title="Cambiar el precio solo en esta venta (cortesía)" data-sent-price={i.id}><Tag size={12} /></button>}
                  {canCancel && !closed && i.quantity > 1 && <button onClick={() => removeSent(i, 1)} className="w-6 h-6 rounded-md border border-border text-brand-muted hover:text-red-600 flex items-center justify-center" title="Quitar una unidad" data-sent-minus><Minus size={12} /></button>}
                  {canCancel && !closed && <button onClick={() => removeSent(i)} className="w-6 h-6 rounded-md text-brand-muted hover:text-red-600 flex items-center justify-center" title="Quitar de la cuenta" data-sent-remove><Trash2 size={13} /></button>}
                </div>
              ))}
            </div>
          ))}
          {(order as any).cancellations?.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/50" data-cancelled-items>
              <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-red-700">Cancelados</div>
              {(order as any).cancellations.map((c: any) => (
                <div key={c.id} className="px-3 py-1.5 border-t border-red-100 text-xs flex items-start gap-2 text-red-900/80">
                  <span className="font-bold w-6 line-through">{c.quantity}x</span>
                  <span className="flex-1 min-w-0"><span className="line-through">{c.name}</span><span className="block text-[10px] text-red-700/80">{c.wasSent ? 'Ya estaba en cocina' : 'Sin enviar'}{c.reason ? ` · ${c.reason}` : ''}{c.cancelledBy ? ` · ${c.cancelledBy}` : ''} · {String(c.cancelledAt || '').slice(11, 16)}</span></span>
                  <span className="line-through">{formatPrice(c.price * c.quantity)}</span>
                </div>
              ))}
            </div>
          )}
          {draft.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/60">
              <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">Por enviar a cocina</div>
              {draft.map((i, idx) => (
                <div key={idx} className="px-3 py-1.5 border-t border-amber-200/70 text-xs">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center rounded-lg border border-border bg-white">
                      <button onClick={() => changeQty(idx, -1)} className="w-7 h-7 flex items-center justify-center" title="Quitar uno"><Minus size={12} /></button>
                      <span className="w-6 text-center font-bold">{i.quantity}</span>
                      <button onClick={() => changeQty(idx, 1)} className="w-7 h-7 flex items-center justify-center" title="Agregar uno"><Plus size={12} /></button>
                    </div>
                    {(anySeat || seat > 0) && <SeatBadge seat={i.seat} onClick={() => cycleSeat(idx)} title="Tocar para cambiar de persona" />}
                    <span className="flex-1 min-w-0 font-semibold text-brand-dark truncate">{i.name}</span>
                    <LinePrice i={i} />
                    {canPrice && <button onClick={() => setPriceEdit(priceEdit === `d${idx}` ? null : `d${idx}`)} className={cn('w-7 h-7 rounded-lg flex items-center justify-center', i.originalPrice !== undefined ? 'text-emerald-700 bg-emerald-50' : 'text-brand-muted hover:bg-brand-card')} title="Cambiar el precio solo en esta venta (cortesía)" data-draft-price={idx}><Tag size={13} /></button>}
                    <button onClick={() => setNoteEdit(noteEdit === idx ? null : idx)} className={cn('w-7 h-7 rounded-lg flex items-center justify-center', i.notes ? 'text-brand-primary bg-brand-card' : 'text-brand-muted hover:bg-brand-card')} title="Nota para cocina"><StickyNote size={13} /></button>
                    <button onClick={() => changeQty(idx, -i.quantity)} className="w-7 h-7 rounded-lg flex items-center justify-center text-brand-muted hover:text-red-600" title="Eliminar"><Trash2 size={13} /></button>
                  </div>
                  {i.flavors && <p className="mt-0.5 pl-1 text-[11px] text-brand-primary" data-draft-flavors={idx}>{i.flavors}</p>}
                  {(noteEdit === idx || i.notes) && <input value={i.notes} onChange={e => setNote(idx, e.target.value)} placeholder="Ej. sin cebolla, término medio..." className="mt-1.5 w-full px-2 py-1 rounded-lg border border-amber-200 bg-white text-[11px] outline-none" autoFocus={noteEdit === idx} />}
                  {i.priceNote && priceEdit !== `d${idx}` && <p className="mt-0.5 text-[10px] text-emerald-700">{i.priceNote}</p>}
                  {priceEdit === `d${idx}` && <PriceEditor item={i} onApply={(p, u, r) => setDraftPrice(idx, p, u, r)} onClose={() => setPriceEdit(null)} />}
                </div>
              ))}
            </div>
          )}
          {sentGroups.length === 0 && draft.length === 0 && (
            <div className="text-center py-10 text-brand-muted"><Utensils size={28} className="mx-auto mb-2 opacity-40" /><p className="text-xs">Toca los productos del catálogo para agregarlos a la cuenta.</p></div>
          )}
        </div>

        <div className={cn('border-t border-brand-primary/10 p-3 space-y-2 bg-white', typing && 'hidden lg:block')}>
          <div className="text-xs space-y-0.5">
            <div className="flex justify-between text-brand-muted"><span>Subtotal</span><span>{formatPrice(subtotal)}</span></div>
            {order.deliveryFee ? <div className="flex justify-between text-brand-muted"><span>Envío</span><span>{formatPrice(order.deliveryFee)}</span></div> : null}
            {order.discount ? <div className="flex justify-between text-red-700"><span>Descuento</span><span>− {formatPrice(order.discount)}</span></div> : null}
            <div className="flex justify-between text-base font-bold text-brand-dark"><span>Total</span><span>{formatPrice(total)}</span></div>
            {order.deposit?.amount ? <>
              <div className="flex justify-between text-emerald-700" data-deposit-line><span>Abono{order.deposit.note ? ` (${order.deposit.note})` : ''} · {PAY_SHORT[order.deposit.method] || order.deposit.method}</span><span>− {formatPrice(order.deposit.amount)}</span></div>
              <div className="flex justify-between font-bold text-brand-dark"><span>Saldo a pagar</span><span>{formatPrice(Math.max(0, total - order.deposit.amount))}</span></div>
              {order.deposit.amount > total && order.deposit.method === 'transfer' && <div className="flex justify-between font-bold text-white bg-emerald-600 rounded-md px-1.5 py-0.5" data-change-line><span>Vuelto a devolver</span><span>{formatPrice(order.deposit.amount - total)}</span></div>}
            </> : null}
            {!order.deposit?.amount && (order.changeDue || 0) > 0 && <div className="flex justify-between font-bold text-white bg-emerald-600 rounded-md px-1.5 py-0.5" data-change-line><span>{order.changeMethod === 'transfer' ? 'Devolver por transferencia' : 'Vuelto a devolver'}</span><span>{formatPrice(order.changeDue!)}</span></div>}
            {order.type === 'delivery' && order.paymentMethod === 'cash' && order.paymentStatus !== 'paid' && !closed && total > 0 && (
              <PayWithBox order={order} total={total} onSaved={o => setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] })} />
            )}
            {anySeat && <div className="flex flex-wrap gap-1.5 pt-1" data-seat-totals>{seatTotals.map(([s, v]) => <span key={s} className={cn('px-2 py-0.5 rounded-md text-[11px] font-semibold border', s ? 'bg-sky-50 text-sky-800 border-sky-200' : 'bg-gray-50 text-gray-600 border-gray-200')}>{s ? `Persona ${s}` : 'Mesa'}: {formatPrice(v)}</span>)}</div>}
          </div>
          {!closed && (
            <>
            <div className="grid grid-cols-3 gap-2">
              <button onClick={send} disabled={busy || draft.length === 0} className="py-2.5 rounded-xl bg-brand-surface text-brand-on-dark text-xs font-bold flex flex-col items-center gap-1 disabled:opacity-40" title="Enviar a cocina solo lo nuevo"><ChefHat size={16} />{order.type === 'dine-in' ? 'A cocina' : 'Confirmar'}</button>
              <button onClick={prebill} disabled={busy || (sentGroups.length === 0 && draft.length === 0)} className="py-2.5 rounded-xl bg-white border border-brand-primary/20 text-brand-primary text-xs font-bold flex flex-col items-center gap-1 disabled:opacity-40" title="Imprimir precuenta"><Receipt size={16} />Precuenta</button>
              <button onClick={openClose} disabled={busy || (sentGroups.length === 0 && draft.length === 0)} className="py-2.5 rounded-xl gradient-primary text-primary-foreground text-xs font-bold flex flex-col items-center gap-1 disabled:opacity-40" title="Cobrar y cerrar"><Wallet size={16} />Cobrar</button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setShowDiscount(true)} disabled={busy || total <= 0} className={cn('py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-brand-card disabled:opacity-40', order.discount ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-border text-brand-dark')} data-open-discount><BadgePercent size={13} /> {order.discount ? `Descuento −${formatPrice(order.discount)}` : 'Descuento'}</button>
              <button onClick={() => setShowDeposit(true)} disabled={busy} className={cn('py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-brand-card disabled:opacity-40', order.deposit?.amount ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-border text-brand-dark')} data-open-deposit><PiggyBank size={13} /> {order.deposit?.amount ? `Abono ${formatPrice(order.deposit.amount)}` : 'Abono (reserva)'}</button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {true ? <button onClick={openSplit} disabled={busy || allLines.reduce((n, i) => n + i.quantity, 0) < 2} className="py-2 rounded-xl border border-border text-xs font-semibold text-brand-dark flex items-center justify-center gap-1.5 hover:bg-brand-card disabled:opacity-40" data-split><Split size={13} /> Cuentas separadas</button> : <span />}
              <button onClick={leave} className="py-2 rounded-xl border border-border text-xs font-semibold text-brand-dark flex items-center justify-center gap-1.5 hover:bg-brand-card" data-leave-bottom><ArrowLeft size={13} /> Salir sin cobrar</button>
            </div>
            </>
          )}
        </div>
      </div>

      {/* Alternar catálogo / cuenta en móvil */}
      <div className={cn('lg:hidden shrink-0 grid grid-cols-2 bg-brand-surface text-brand-on-dark pb-[env(safe-area-inset-bottom)]', typing && 'hidden')}>
        <button onClick={() => setMobileView('catalog')} className={cn('py-3 text-xs font-bold flex items-center justify-center gap-1.5', mobileView === 'catalog' && 'bg-white/15')}><Utensils size={15} /> Productos</button>
        <button onClick={() => setMobileView('account')} className={cn('py-3 text-xs font-bold flex items-center justify-center gap-1.5', mobileView === 'account' && 'bg-white/15')}><ShoppingBag size={15} /> Cuenta · {formatPrice(total)}</button>
      </div>

      {showClose && <CloseOrderModal order={{ ...order, subtotal, total }} onClose={() => { setShowClose(false); if (!isActive(order)) navigate(backPath(order)); }} onClosed={o => { setOrder(o); setDraft([]); draftRef.current = []; }} />}
      {splitOpen && <SplitModal order={order} onClose={() => setSplitOpen(false)} onSplit={child => { setSplitOpen(false); splitPaid.current = false; splitKeep.current = false; setSplitChild(child); }} />}
      {splitChild && <CloseOrderModal order={splitChild} onClose={afterSplit} onClosed={() => { splitPaid.current = true; }} onPrebill={() => { splitKeep.current = true; }} />}
      {showDiscount && <OrderDiscountModal order={order} onClose={() => setShowDiscount(false)} onSaved={o => { setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] }); setShowDiscount(false); }} flush={flush} />}
      {showDeposit && <DepositModal order={order} total={total} onClose={() => setShowDeposit(false)} onSaved={o => { setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] }); setShowDeposit(false); }} />}
      {showEdit && <EditHeaderModal order={order} initialType={editType} onClose={() => { setShowEdit(false); setEditType(undefined); }} onSaved={o => { setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] }); setShowEdit(false); setEditType(undefined); }} />}
      {showMove && <MoveTableModal mode={showMove} order={order} onClose={() => setShowMove(null)} onDone={(o, merged) => { setShowMove(null); if (merged) navigate(`/cuenta/${o.id}`); else setOrder({ ...o, items: [...o.items.filter((i: OrderItem) => i.batch), ...draftRef.current] }); }} />}
    </div>
  );
};

/* ---------- Domicilio en efectivo: ¿con cuánto paga? (el domiciliario lleva el vuelto) ---------- */
const PayWithBox = ({ order, total, onSaved }: { order: Order; total: number; onSaved: (o: Order) => void }) => {
  const [val, setVal] = useState(order.cashReceived ? String(order.cashReceived) : '');
  const [saving, setSaving] = useState(false);
  useEffect(() => { setVal(order.cashReceived ? String(order.cashReceived) : ''); }, [order.cashReceived]);
  const save = async (v: number) => {
    setSaving(true);
    try { const o = await api.updateOrderHeader(order.id, { payWith: v }); onSaved(o); setVal(v ? String(v) : ''); } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const quick = [Math.ceil(total / 10000) * 10000, Math.ceil(total / 20000) * 20000, Math.ceil(total / 50000) * 50000, 100000].filter((v, i, a) => v > total && a.indexOf(v) === i).slice(0, 3);
  const n = Math.round(Number(val) || 0);
  return (
    <div className="mt-1.5 rounded-xl border border-amber-200 bg-amber-50 p-2 space-y-1.5" data-paywith-box>
      <p className="text-[11px] font-bold text-amber-900">¿Con cuánto paga? (el domiciliario lleva el vuelto)</p>
      <div className="flex flex-wrap items-center gap-1">
        <Chip active={!order.cashReceived} onClick={() => save(0)}>Exacto</Chip>
        {quick.map(v => <Chip key={v} active={order.cashReceived === v} onClick={() => save(v)}>{formatPrice(v)}</Chip>)}
        <input type="number" min={0} value={val} onChange={e => setVal(e.target.value)} onBlur={() => n !== (order.cashReceived || 0) && save(n)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="Otro" className={cn(INPUT, 'w-24 py-1 font-mono text-xs')} disabled={saving} data-paywith-input />
      </div>
      {order.cashReceived && order.cashReceived > total ? <p className="text-xs font-bold text-emerald-700" data-paywith-change>Vuelto: {formatPrice(order.cashReceived - total)}</p> : order.cashReceived && order.cashReceived < total ? <p className="text-xs font-semibold text-red-600">Es menos que el total</p> : null}
    </div>
  );
};

const PAY_SHORT: Record<string, string> = { cash: 'efectivo', transfer: 'transferencia', card: 'datáfono' };

/* ---------- Descuento antes de la precuenta ---------- */
const OrderDiscountModal = ({ order, onClose, onSaved, flush }: { order: Order; onClose: () => void; onSaved: (o: Order) => void; flush: () => Promise<void> }) => {
  const [cat, setCat] = useState<DiscountSel | null>(null);
  const [value, setValue] = useState(order.discount && !order.discountId ? String(order.discount) : '');
  const [reason, setReason] = useState(order.discountReason || '');
  const [saving, setSaving] = useState(false);
  const save = async (remove = false) => {
    setSaving(true);
    try {
      await flush();
      const body: any = remove ? { discount: 0 } : cat ? { discount: cat.amount, discountId: cat.discountId, discountValue: cat.value, discountEmployeeId: cat.employeeId } : { discount: Math.round(Number(value) || 0), discountReason: reason.trim() };
      const o = await api.setOrderDiscount(order.id, body);
      toast.success(remove ? 'Descuento quitado' : 'Descuento aplicado: la precuenta ya sale con el descuento');
      onSaved(o);
    } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const manualOk = Number(value) > 0 && reason.trim().length >= 3;
  return (
    <Modal title="Descuento de la cuenta" onClose={onClose}>
      {order.discount ? <p className="text-xs rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2">Descuento actual: <b>− {formatPrice(order.discount)}</b>{order.discountName ? ` · ${order.discountName}` : ''}{order.discountReason ? ` · ${order.discountReason}` : ''}</p> : null}
      <DiscountPicker items={order.items} value={cat} onChange={setCat} />
      {!cat && (
        <div className="space-y-2">
          <label className={LABEL}>Otro descuento (valor en pesos)</label>
          <input type="number" min={0} value={value} onChange={e => setValue(e.target.value)} placeholder="Ej. 10000" className={cn(INPUT, 'font-mono')} data-discount-value />
          <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Motivo (obligatorio): cortesía, cliente frecuente..." className={INPUT} data-discount-reason />
        </div>
      )}
      <div className="flex gap-2">
        {order.discount ? <button onClick={() => save(true)} disabled={saving} className="flex-1 py-2.5 rounded-xl border border-red-200 text-red-700 text-sm font-semibold">Quitar descuento</button> : null}
        <button onClick={() => save(false)} disabled={saving || (!cat && !manualOk)} className="flex-1 py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-save-discount>Aplicar descuento</button>
      </div>
      <p className="text-[11px] text-muted-foreground">Queda guardado en la cuenta: la precuenta sale con el descuento y al cobrar ya viene aplicado.</p>
    </Modal>
  );
};

/* ---------- Abono de reserva ---------- */
const DepositModal = ({ order, total, onClose, onSaved }: { order: Order; total: number; onClose: () => void; onSaved: (o: Order) => void }) => {
  const d = order.deposit;
  const [amount, setAmount] = useState(d?.amount ? String(d.amount) : '');
  const [method, setMethod] = useState(d?.method || 'transfer');
  const [note, setNote] = useState(d?.note || '');
  const [saving, setSaving] = useState(false);
  const save = async (remove = false) => {
    setSaving(true);
    try {
      const o = await api.setOrderDeposit(order.id, remove ? { amount: 0 } : { amount: Math.round(Number(amount) || 0), method, note: note.trim() });
      toast.success(remove ? 'Abono quitado' : 'Abono registrado: al cobrar solo se cobra el saldo');
      onSaved(o);
    } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const n = Math.round(Number(amount) || 0);
  return (
    <Modal title="Abono de reserva" onClose={onClose}>
      <p className="text-xs text-muted-foreground">Lo que el cliente ya pagó (por ejemplo al reservar). La precuenta muestra el abono y el <b>saldo a pagar</b>; al cobrar solo se cobra el saldo.</p>
      <div><label className={LABEL}>Valor del abono</label><input autoFocus type="number" min={0} value={amount} onChange={e => setAmount(e.target.value)} placeholder="Ej. 50000" className={cn(INPUT, 'font-mono text-lg')} data-deposit-amount /></div>
      <div><label className={LABEL}>¿Cómo lo pagó?</label>
        <div className="flex flex-wrap gap-1.5">{(['transfer', 'cash', 'card'] as const).map(m => <Chip key={m} active={method === m} onClick={() => setMethod(m)}>{m === 'transfer' ? 'Transferencia / Nequi' : m === 'cash' ? 'Efectivo' : 'Datáfono'}</Chip>)}</div>
        {method === 'cash' && <p className="text-[11px] text-amber-700 mt-1">El efectivo entra a la caja abierta ahora mismo (y al cobrar no se cuenta dos veces).</p>}
      </div>
      <div><label className={LABEL}>Nota (opcional)</label><input value={note} onChange={e => setNote(e.target.value)} placeholder="Ej. reserva cumpleaños Ana, comprobante 1234" className={INPUT} /></div>
      {n > 0 && <p className="text-sm font-semibold text-brand-dark">Saldo a pagar: {formatPrice(Math.max(0, total - n))}{n > total ? <span className="text-amber-700 text-xs font-normal"> · el abono es mayor que lo consumido hasta ahora</span> : null}</p>}
      <div className="flex gap-2">
        {d?.amount ? <button onClick={() => save(true)} disabled={saving} className="flex-1 py-2.5 rounded-xl border border-red-200 text-red-700 text-sm font-semibold">Quitar abono</button> : null}
        <button onClick={() => save(false)} disabled={saving || n <= 0} className="flex-1 py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-save-deposit>Guardar abono</button>
      </div>
    </Modal>
  );
};

/* ---------- Editar cabecera ---------- */
const EditHeaderModal = ({ order, initialType, onClose, onSaved }: { order: Order; initialType?: 'pickup' | 'delivery'; onClose: () => void; onSaved: (o: Order) => void }) => {
  const restaurant = useStore(s => s.restaurant);
  // Para llevar ↔ domicilio: solo si el pedido no está cobrado (cambia el valor del envío)
  const canSwitch = (order.type === 'pickup' || order.type === 'delivery') && order.paymentStatus !== 'paid';
  const startType = canSwitch && initialType ? initialType : order.type;
  const [f, setF] = useState<any>({
    type: startType,
    people: String(order.people || ''), waiterId: order.waiterId || 0, driverId: order.driverId || 0, label: order.label || '', channel: order.channel || 'local', notes: order.notes || '',
    name: order.customer.name === 'Consumidor Final' ? '' : order.customer.name, phone: order.customer.phone || '', address: order.customer.address || '', address2: order.customer.address2 || '', neighborhood: order.customer.neighborhood || '',
    estimatedMinutes: order.estimatedMinutes || 0, deliveryFee: String(order.type === 'delivery' ? order.deliveryFee || 0 : restaurant?.deliveryFee || 0), saveCustomer: false,
    payWith: order.paymentStatus !== 'paid' && order.cashReceived ? String(order.cashReceived) : '',
  });
  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isDelivery = f.type === 'delivery';
  const save = async () => {
    if (isDelivery && !String(f.address || '').trim()) { setError('Escribe la dirección del domicilio'); return; }
    setSaving(true); setError('');
    try {
      const body: any = { label: f.label, channel: f.channel, notes: f.notes, customer: { name: f.name || 'Consumidor Final', phone: f.phone, address: f.address, address2: f.address2, neighborhood: f.neighborhood, saveCustomer: f.saveCustomer } };
      if (order.type === 'dine-in') { body.people = Number(f.people) || 1; body.waiterId = f.waiterId || null; }
      if (f.type !== order.type) body.type = f.type;
      if (isDelivery) { body.driverId = f.driverId || null; body.estimatedMinutes = f.estimatedMinutes || null; body.deliveryFee = Number(f.deliveryFee) || 0; if (order.paymentStatus !== 'paid') body.payWith = Number(f.payWith) || 0; }
      const saved = await api.updateOrderHeader(order.id, body);
      if (body.type) toast.success(body.type === 'delivery' ? 'El pedido pasó a Domicilios' : 'El pedido pasó a Para llevar');
      onSaved(saved);
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  return (
    <Modal title="Datos del pedido" onClose={onClose} wide>
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        {canSwitch && <div className="sm:col-span-2" data-order-type>
          <label className={LABEL}>Tipo de pedido</label>
          <div className="flex flex-wrap gap-1.5"><Chip active={f.type === 'pickup'} onClick={() => set({ type: 'pickup' })}><ShoppingBag size={13} className="inline -mt-0.5 mr-1" />Para llevar (lo recoge)</Chip><Chip active={f.type === 'delivery'} onClick={() => set({ type: 'delivery' })}><Bike size={13} className="inline -mt-0.5 mr-1" />Domicilio</Chip></div>
          {f.type !== order.type && <p className="text-[11px] text-muted-foreground mt-1">{f.type === 'delivery' ? 'Escribe la dirección y revisa el costo del envío; el pedido pasa a Domicilios.' : `Se quita el envío${order.deliveryFee ? ` (${formatPrice(order.deliveryFee)})` : ''} y el repartidor; el pedido pasa a Para llevar.`}</p>}
        </div>}
        {order.type === 'dine-in' && <>
          <div><label className={LABEL}>Personas</label><input type="number" min={1} value={f.people} onChange={e => set({ people: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>
          <div><label className={LABEL}>Mesero</label><NiceSelect value={f.waiterId} onChange={e => set({ waiterId: Number(e.target.value) })} className={INPUT}><option value={0}>— Sin asignar —</option>{(restaurant?.staff.waiters || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</NiceSelect></div>
        </>}
        <div><label className={LABEL}>{f.type === 'pickup' ? 'Nombre o etiqueta' : 'Etiqueta'}</label><input value={f.label} onChange={e => set({ label: e.target.value })} className={INPUT} /></div>
        <div><label className={LABEL}>Cliente</label><input value={f.name} onChange={e => set({ name: e.target.value })} className={INPUT} /></div>
        <div><label className={LABEL}>Teléfono</label><input value={f.phone} onChange={e => set({ phone: e.target.value })} className={INPUT} /></div>
        <div><label className={LABEL}>Canal</label><NiceSelect value={f.channel} onChange={e => set({ channel: e.target.value })} className={INPUT}>{Object.entries(CHANNEL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NiceSelect></div>
        {isDelivery && <>
          <div className="sm:col-span-2"><label className={LABEL}>Dirección</label><input value={f.address} onChange={e => set({ address: e.target.value })} className={INPUT} /></div>
          <div><label className={LABEL}>Piso / apto</label><input value={f.address2} onChange={e => set({ address2: e.target.value })} className={INPUT} /></div>
          <div><label className={LABEL}>Barrio</label><input value={f.neighborhood} onChange={e => set({ neighborhood: e.target.value })} className={INPUT} /></div>
          <div><label className={LABEL}>Repartidor</label><NiceSelect value={f.driverId} onChange={e => set({ driverId: Number(e.target.value) })} className={INPUT}><option value={0}>— Sin asignar —</option>{(restaurant?.staff.couriers || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</NiceSelect></div>
          <div><label className={LABEL}>Tiempo estimado</label><div className="flex flex-wrap gap-1.5">{(restaurant?.deliveryTimes || [15, 30, 45, 60]).map(m => <Chip key={m} active={f.estimatedMinutes === m} onClick={() => set({ estimatedMinutes: m })}>{m} min</Chip>)}</div></div>
          <div><label className={LABEL}>Costo de envío</label><input type="number" min={0} value={f.deliveryFee} onChange={e => set({ deliveryFee: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>
          {order.paymentStatus !== 'paid' && order.paymentMethod === 'cash' && <div><label className={LABEL}>¿Con cuánto paga? (efectivo)</label><input type="number" min={0} value={f.payWith} onChange={e => set({ payWith: e.target.value })} placeholder="Exacto" className={cn(INPUT, 'font-mono')} data-edit-pay-with /></div>}
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.saveCustomer} onChange={e => set({ saveCustomer: e.target.checked })} /> Actualizar la dirección del cliente guardado</label>
        </>}
        <div className="sm:col-span-2"><label className={LABEL}>Comentario</label><input value={f.notes} onChange={e => set({ notes: e.target.value })} className={INPUT} /></div>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={save} disabled={saving} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">{saving ? 'Guardando...' : 'Guardar'}</button>
    </Modal>
  );
};

/* ---------- Cambiar de mesa / unir ---------- */
const MoveTableModal = ({ mode, order, onClose, onDone }: { mode: 'move' | 'merge'; order: Order; onClose: () => void; onDone: (o: Order, merged: boolean) => void }) => {
  const [rooms, setRooms] = useState<any[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { api.getTablesState().then(setRooms).catch(() => {}); }, []);
  const pick = async (t: any) => {
    setError('');
    try {
      if (mode === 'move') onDone(await api.moveTable(order.id, t.id), false);
      else if (t.order && window.confirm(`¿Unir esta cuenta con la mesa ${t.label}? Los productos pasan a la cuenta de la mesa ${t.label}.`)) onDone(await api.mergeOrders(order.id, t.order.id), true);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title={mode === 'move' ? (order.type === 'pickup' ? 'Pasar a una mesa' : 'Cambiar de mesa') : 'Unir con otra mesa'} onClose={onClose}>
      <p className="text-xs text-muted-foreground">{mode === 'move' ? (order.type === 'pickup' ? 'Elige una mesa libre: el pedido pasa a ser la cuenta de esa mesa (lo enviado a cocina sigue igual).' : 'Elige una mesa libre.') : 'Elige la mesa ocupada a la que se une esta cuenta.'}</p>
      {rooms.map(r => (
        <div key={r.id}>
          <p className="text-[10px] font-bold uppercase text-brand-muted mb-1">{r.name}</p>
          <div className="flex flex-wrap gap-1.5">
            {r.tables.filter((t: any) => (mode === 'move' ? t.state === 'free' : t.state !== 'free' && t.order?.id !== order.id)).map((t: any) => (
              <button key={t.id} onClick={() => pick(t)} className="px-3 py-2 rounded-xl border border-brand-primary/15 bg-brand-card text-sm font-bold hover:bg-brand-button hover:text-brand-on-button">{t.label}{t.order ? <span className="block text-[10px] font-normal">{formatPrice(t.order.total)}</span> : null}</button>
            ))}
            {r.tables.filter((t: any) => (mode === 'move' ? t.state === 'free' : t.state !== 'free' && t.order?.id !== order.id)).length === 0 && <span className="text-xs text-muted-foreground">Ninguna disponible</span>}
          </div>
        </div>
      ))}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </Modal>
  );
};

export default OpenOrderPage;

/** Cuentas separadas: se elige qué productos (y cuántos) paga esta persona; esa parte se cobra aparte con su recibo. */
const SplitModal = ({ order, onClose, onSplit }: { order: Order; onClose: () => void; onSplit: (child: Order) => void }) => {
  const lines = order.items.filter(i => i.id);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [people, setPeople] = useState(1);
  const [busy, setBusy] = useState(false);
  const picked = lines.reduce((s, i) => s + (qty[i.id as number] || 0) * i.price, 0);
  const totalQty = lines.reduce((s, i) => s + i.quantity, 0);
  const pickedQty = Object.values(qty).reduce((a, b) => a + b, 0);
  const set = (id: number, max: number, d: number) => setQty(q => ({ ...q, [id]: Math.max(0, Math.min(max, (q[id] || 0) + d)) }));
  const seats = [...new Set(lines.map(i => i.seat || 0).filter(Boolean))].sort((a, b) => a - b);
  const pickSeat = (s: number) => { setQty(Object.fromEntries(lines.filter(i => (i.seat || 0) === s).map(i => [i.id as number, i.quantity]))); setPeople(1); };
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.splitOrder(order.id, Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => ({ itemId: Number(id), quantity: n })), people);
      onSplit(r.split);
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Modal title={`Cuentas separadas · ${orderTitle(order)}`} onClose={onClose}>
      <p className="text-xs text-muted-foreground">Marca lo que paga <b>esta persona</b>. Esa parte se cobra aparte con su propio recibo o factura y la mesa sigue abierta con el resto. Repite para cada persona; la última paga con <b>Cobrar</b>.</p>
      {seats.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-split-seats>
          <span className="text-xs text-muted-foreground">Cobrar a:</span>
          {seats.map(s => <button key={s} onClick={() => pickSeat(s)} className="px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold" data-split-seat={s}>Persona {s} · {formatPrice(lines.filter(i => i.seat === s).reduce((a, i) => a + i.price * i.quantity, 0))}</button>)}
        </div>
      )}
      <ul className="divide-y divide-border border border-border rounded-xl max-h-[45dvh] overflow-y-auto" data-split-list>
        {lines.map(i => {
          const n = qty[i.id as number] || 0;
          return (
            <li key={i.id} className={cn('flex items-center gap-2 px-3 py-2 text-xs', n > 0 && 'bg-brand-card/60')}>
              {i.seat ? <SeatBadge seat={i.seat} /> : null}
              <span className="flex-1 min-w-0"><span className="font-semibold text-brand-dark block truncate">{i.name}</span><span className="text-muted-foreground">{i.quantity} × {formatPrice(i.price)}</span></span>
              <div className="flex items-center rounded-lg border border-border bg-white">
                <button onClick={() => set(i.id as number, i.quantity, -1)} className="w-8 h-8 flex items-center justify-center" aria-label="Menos"><Minus size={13} /></button>
                <span className="w-7 text-center font-bold" data-split-qty>{n}</span>
                <button onClick={() => set(i.id as number, i.quantity, 1)} className="w-8 h-8 flex items-center justify-center" aria-label="Más" data-split-plus><Plus size={13} /></button>
              </div>
              <button onClick={() => setQty(q => ({ ...q, [i.id as number]: n === i.quantity ? 0 : i.quantity }))} className="text-[10px] font-semibold text-brand-primary w-10">{n === i.quantity ? 'Quitar' : 'Todo'}</button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between text-xs">
        <label className="flex items-center gap-2">Personas en esta cuenta
          <input type="number" min={1} value={people} onChange={e => setPeople(Math.max(1, Number(e.target.value) || 1))} className={cn(INPUT, 'w-16 font-mono text-center py-1')} /></label>
        <span className="text-sm">Esta cuenta: <b className="text-brand-dark">{formatPrice(picked)}</b></span>
      </div>
      {pickedQty >= totalQty && <p className="text-xs text-amber-700">Elegiste todo: para cobrar la mesa completa usa Cobrar.</p>}
      <button onClick={go} disabled={busy || pickedQty === 0 || pickedQty >= totalQty} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-split-go>{busy ? 'Separando...' : `Cobrar esta cuenta · ${formatPrice(picked)}`}</button>
    </Modal>
  );
};
