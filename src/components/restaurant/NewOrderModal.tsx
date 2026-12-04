import { useEffect, useMemo, useRef, useState } from 'react';
import { Users, Phone, MapPin, Bike, Clock, MessageSquare, UserRound, Banknote } from 'lucide-react';
import { useStore, type Order, type OrderType } from '@/store/useStore';
import { api } from '@/lib/api';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Modal, Chip, INPUT, LABEL } from '@/components/common/Primitives';
import { CHANNEL_LABEL, type Channel } from '@/lib/restaurant';
import { NiceSelect } from '@/components/ui/nice-select';

interface Props {
  type: OrderType;
  /** Otra cuenta en una mesa que ya tiene cuenta abierta */
  additional?: boolean;
  tableId?: number;
  tableLabel?: string;
  onClose: () => void;
  onCreated: (order: Order) => void;
}

/** Abrir una mesa, un pedido para llevar o un domicilio. Los productos se agregan después en la cuenta. */
/** Selector de persona (mesero o repartidor) con botones e iniciales, en lugar de una lista desplegable. */
const PersonPicker = ({ people, value, onChange, empty }: { people: Array<{ id: number; name: string }>; value: number; onChange: (id: number) => void; empty: string }) => {
  const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return (
    <div className="flex flex-wrap gap-1.5" data-person-picker>
      <button type="button" onClick={() => onChange(0)} className={cn('px-3 py-2 rounded-xl border text-xs font-semibold transition-all', !value ? 'bg-brand-button text-brand-on-button border-brand-primary shadow' : 'bg-white text-muted-foreground border-border hover:bg-brand-card')}>Sin asignar</button>
      {people.map(w => (
        <button key={w.id} type="button" onClick={() => onChange(w.id)} className={cn('pl-1.5 pr-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all', value === w.id ? 'bg-brand-button text-brand-on-button border-brand-primary shadow' : 'bg-white text-brand-dark border-border hover:bg-brand-card')}>
          <span className={cn('w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold', value === w.id ? 'bg-white/25' : 'bg-brand-card text-brand-primary')}>{initials(w.name)}</span>{w.name}
        </button>
      ))}
      {people.length === 0 && <p className="text-[10px] text-muted-foreground w-full">{empty}</p>}
    </div>
  );
};

export const NewOrderModal = ({ type, tableId, tableLabel, onClose, onCreated, additional }: Props) => {
  const { restaurant, customers, user } = useStore();
  const waiters = restaurant?.staff.waiters || [];
  const couriers = restaurant?.staff.couriers || [];
  const [people, setPeople] = useState('2');
  // Si quien abre la mesa es un mesero con cuenta propia, queda asignado de una vez. Si su usuario no está unido a su
  // ficha de Personal, se toma la ficha libre con su mismo nombre (así una mesera nueva no queda "sin asignar")
  const myWaiterId = () => {
    const ws = waiters as Array<{ id: number; name: string; userId?: number | null }>;
    const norm = (s?: string) => String(s || '').trim().toLowerCase();
    const mine = ws.find(w => user?.id && w.userId === user.id) || (user?.name ? ws.find(w => !w.userId && norm(w.name) === norm(user.name)) : undefined);
    return mine?.id || 0;
  };
  const [waiterId, setWaiterId] = useState<number>(myWaiterId);
  // En el celular la página se recarga al volver a abrirla: si la lista de meseros llega con la ventana ya abierta, se
  // escoge en ese momento (antes la mesa quedaba sin mesero). Si la persona ya eligió a mano, no se cambia
  const waiterTouched = useRef(false);
  useEffect(() => {
    if (waiterTouched.current || waiterId) return;
    const id = myWaiterId();
    if (id) setWaiterId(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiters, user?.id]);
  const [label, setLabel] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [address2, setAddress2] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [channel, setChannel] = useState<Channel>(type === 'delivery' ? 'phone' : 'local');
  const [driverId, setDriverId] = useState<number>(0);
  const [minutes, setMinutes] = useState<number>(restaurant?.deliveryTimes?.[1] || restaurant?.deliveryTimes?.[0] || 30);
  const [fee, setFee] = useState(String(restaurant?.deliveryFee ?? 5000));
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [payWith, setPayWith] = useState('');
  const [notes, setNotes] = useState('');
  const [saveCustomer, setSaveCustomer] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Clientes guardados que coinciden con el teléfono o el nombre escritos
  // Se compara solo por los dígitos: "+57 314 647 0733", "3146470733" y "314-647-0733" son el mismo cliente
  const digits = (s?: string) => String(s || '').replace(/\D/g, '');
  const matches = useMemo(() => {
    const qd = digits(phone).replace(/^57(?=\d{10}$)/, '');
    const qn = name.trim().toLowerCase();
    // Con teléfono escrito (7+ dígitos) solo cuenta el teléfono: un homónimo con otro número no es el mismo cliente
    if (qd.length >= 7) return customers.filter(c => digits(c.phone).replace(/^57(?=\d{10}$)/, '').includes(qd)).slice(0, 5);
    if (qd.length < 3 && qn.length < 3) return [];
    return customers.filter(c => (qd.length >= 3 && digits(c.phone).includes(qd)) || (!qd && qn.length >= 3 && c.name.toLowerCase().includes(qn))).slice(0, 5);
  }, [customers, phone, name]);
  // El directorio se refresca al abrir (los clientes creados en otros equipos o en pedidos anteriores aparecen de una)
  useEffect(() => { if (type !== 'dine-in') api.getCustomers().then(cs => useStore.setState({ customers: cs })).catch(() => {}); }, [type]);
  const useCustomer = (c: any) => { setName(c.name); setPhone(c.phone || ''); setAddress(c.address || ''); setAddress2(c.address2 || ''); setNeighborhood(c.neighborhood || ''); };

  const submit = async () => {
    setSaving(true); setError('');
    try {
      const payload: any = { type, channel, notes, label: label.trim() || undefined, additional: additional || undefined };
      if (type === 'dine-in') { payload.tableId = tableId; payload.people = Number(people) || 1; payload.waiterId = waiterId || undefined; payload.customer = { name: name.trim() }; }
      if (type === 'pickup') { payload.customer = { name: name.trim() || label.trim(), phone: phone.trim(), saveCustomer: saveCustomer && phone.trim().length >= 7 }; }
      if (type === 'delivery') {
        payload.customer = { name: name.trim(), phone: phone.trim(), address: address.trim(), address2: address2.trim(), neighborhood: neighborhood.trim(), saveCustomer };
        payload.driverId = driverId || undefined; payload.estimatedMinutes = minutes; payload.deliveryFee = Number(fee) || 0; payload.paymentMethod = paymentMethod;
        if (paymentMethod === 'cash' && Number(payWith) > 0) payload.payWith = Number(payWith);
      }
      const order = await api.openRestaurantOrder(payload);
      onCreated(order);
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };
  const canSubmit = type === 'dine-in' ? Number(people) >= 1 : type === 'pickup' ? (label.trim() || name.trim()).length > 0 : name.trim().length > 0 && address.trim().length > 3;
  const title = type === 'dine-in' ? (additional ? `Otra cuenta en la mesa ${tableLabel || ''}` : `Abrir mesa ${tableLabel || ''}`) : type === 'pickup' ? 'Nuevo pedido para llevar' : 'Nuevo domicilio';

  return (
    <Modal title={title} onClose={onClose} wide={type === 'delivery'}>
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        {type === 'dine-in' && (
          <>
            <div className="sm:col-span-2"><label className={cn(LABEL, 'flex items-center gap-1')}><Users size={12} /> Personas</label>
              <div className="flex flex-wrap items-center gap-1.5" data-people>
                {[1, 2, 3, 4, 5, 6, 7, 8, 10, 12].map(n => <button key={n} type="button" onClick={() => setPeople(String(n))} className={cn('w-10 h-10 rounded-full border text-sm font-bold transition-all', people === String(n) ? 'bg-brand-button text-brand-on-button border-brand-primary shadow' : 'bg-white text-brand-dark border-border hover:bg-brand-card')}>{n}</button>)}
                <div className="flex items-center gap-1 ml-1"><span className="text-xs text-muted-foreground">Otro:</span><input type="number" min={1} value={people} onChange={e => setPeople(e.target.value)} className={cn(INPUT, 'w-20 font-mono text-center')} /></div>
              </div></div>
            <div className="sm:col-span-2"><label className={cn(LABEL, 'flex items-center gap-1')}><UserRound size={12} /> Mesero</label>
              {waiters.length ? (
                <NiceSelect value={String(waiterId)} onChange={e => { waiterTouched.current = true; setWaiterId(Number(e.target.value)); }} className={INPUT} data-waiter-select>
                  <option value="0">Sin asignar</option>
                  {waiters.map(w => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
                </NiceSelect>
              ) : <p className="text-[10px] text-muted-foreground" data-waiters-empty>{restaurant ? 'Crea los meseros en Personal para poder asignarlos.' : 'Cargando meseros…'}</p>}
            </div>
            <div><label className={LABEL}>Cliente (opcional)</label><input value={name} onChange={e => setName(e.target.value)} placeholder="Nombre para la cuenta" className={INPUT} /></div>
            <div><label className={LABEL}>Etiqueta (opcional)</label><input value={label} onChange={e => setLabel(e.target.value)} placeholder="Ej. Cumpleaños, reserva Ana..." className={INPUT} /></div>
          </>
        )}
        {type === 'pickup' && (
          <>
            <div><label className={LABEL}>Nombre o etiqueta del pedido</label><input autoFocus value={label} onChange={e => setLabel(e.target.value)} placeholder="Ej. Brayan, rappi#2506..." className={INPUT} /></div>
            <div><label className={cn(LABEL, 'flex items-center gap-1')}><Phone size={12} /> Teléfono (opcional)</label><input value={phone} onChange={e => setPhone(e.target.value)} placeholder="300 000 0000" className={INPUT} /></div>
            <div className="sm:col-span-2"><label className={LABEL}>Canal</label>
              <div className="flex flex-wrap gap-1.5">{(Object.keys(CHANNEL_LABEL) as Channel[]).map(c => <Chip key={c} active={channel === c} onClick={() => setChannel(c)}>{CHANNEL_LABEL[c]}</Chip>)}</div></div>
          </>
        )}
        {type === 'delivery' && (
          <>
            <div><label className={cn(LABEL, 'flex items-center gap-1')}><Phone size={12} /> Teléfono</label><input autoFocus value={phone} onChange={e => setPhone(e.target.value)} placeholder="300 000 0000" className={cn(INPUT, 'font-mono')} /></div>
            <div><label className={LABEL}>Nombre</label><input value={name} onChange={e => setName(e.target.value)} placeholder="Nombre del cliente" className={INPUT} /></div>
            {matches.length > 0 && (
              <div className="sm:col-span-2 rounded-xl border border-brand-accent/40 bg-brand-card p-2 space-y-1">
                <p className="text-[10px] font-bold text-brand-muted uppercase">Clientes guardados</p>
                {matches.map(c => (
                  <button key={c.id} onClick={() => useCustomer(c)} className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-white text-xs flex items-center justify-between">
                    <span><b>{c.name}</b> · {c.phone}</span><span className="text-brand-muted truncate max-w-[50%]">{c.address}{c.neighborhood ? ` · ${c.neighborhood}` : ''}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="sm:col-span-2"><label className={cn(LABEL, 'flex items-center gap-1')}><MapPin size={12} /> Dirección</label><input value={address} onChange={e => setAddress(e.target.value)} placeholder="Calle 45 # 12-30" className={INPUT} /></div>
            <div><label className={LABEL}>Piso / apto / referencia</label><input value={address2} onChange={e => setAddress2(e.target.value)} placeholder="Apto 302, portería azul..." className={INPUT} /></div>
            <div><label className={LABEL}>Barrio</label><input value={neighborhood} onChange={e => setNeighborhood(e.target.value)} placeholder="Manga" className={INPUT} /></div>
            <div className="sm:col-span-2"><label className={LABEL}>Canal</label>
              <div className="flex flex-wrap gap-1.5">{(Object.keys(CHANNEL_LABEL) as Channel[]).map(c => <Chip key={c} active={channel === c} onClick={() => { setChannel(c); if (c === 'rappi' || c === 'didi') setPaymentMethod('platform'); }}>{CHANNEL_LABEL[c]}</Chip>)}</div></div>
            <div><label className={cn(LABEL, 'flex items-center gap-1')}><Bike size={12} /> Repartidor (se puede asignar después)</label>
              <PersonPicker people={couriers} value={driverId} onChange={setDriverId} empty='Crea los domiciliarios en Configuración → Usuarios con el perfil "Domiciliario".' /></div>
            <div><label className={cn(LABEL, 'flex items-center gap-1')}><Clock size={12} /> Tiempo estimado</label>
              <div className="flex flex-wrap gap-1.5">{(restaurant?.deliveryTimes || [15, 30, 45, 60]).map(m => <Chip key={m} active={minutes === m} onClick={() => setMinutes(m)}>{m >= 60 ? `${m / 60} h` : `${m} min`}</Chip>)}</div></div>
            <div><label className={LABEL}>Costo de envío</label><input type="number" min={0} value={fee} onChange={e => setFee(e.target.value)} className={cn(INPUT, 'font-mono')} /></div>
            <div><label className={LABEL}>Medio de pago previsto</label>
              <NiceSelect value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={INPUT}>
                <option value="cash">Efectivo contra entrega</option><option value="transfer">Transferencia / Nequi</option><option value="card">Datáfono contra entrega</option><option value="platform">Paga la plataforma (Rappi / DiDi)</option>
              </NiceSelect></div>
            {paymentMethod === 'cash' && (
              <div className="sm:col-span-2" data-pay-with><label className={cn(LABEL, 'flex items-center gap-1')}><Banknote size={12} /> ¿Con cuánto paga? (para llevar el vuelto)</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip active={!payWith} onClick={() => setPayWith('')}>Exacto / no sabe</Chip>
                  {[20000, 50000, 100000].map(v => <Chip key={v} active={payWith === String(v)} onClick={() => setPayWith(String(v))}>{formatPrice(v)}</Chip>)}
                  <input type="number" min={0} value={payWith} onChange={e => setPayWith(e.target.value)} placeholder="Otro valor" className={cn(INPUT, 'w-32 font-mono')} />
                </div></div>
            )}
            <label className="sm:col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={saveCustomer} onChange={e => setSaveCustomer(e.target.checked)} /> Guardar cliente y dirección para la próxima vez</label>
          </>
        )}
        {type !== 'dine-in' && <div className="sm:col-span-2"><label className={cn(LABEL, 'flex items-center gap-1')}><MessageSquare size={12} /> Comentario</label><input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej. sin cebolla, timbre dañado, pagar con 50 mil..." className={INPUT} /></div>}
      </div>
      {type === 'dine-in' && <p className="text-[11px] text-muted-foreground">El comentario de la mesa se agrega después desde la cuenta (⋯ → Editar datos).</p>}
      {type === 'delivery' && <p className="text-[11px] text-muted-foreground">Envío {formatPrice(Number(fee) || 0)} · llega en ~{minutes} min. Los productos se agregan en el siguiente paso.</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={submit} disabled={saving || !canSubmit} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">{saving ? 'Creando...' : type === 'dine-in' ? 'Abrir mesa y agregar productos' : 'Crear y agregar productos'}</button>
    </Modal>
  );
};

export default NewOrderModal;
