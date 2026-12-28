import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface PickerAccount { code: string; name: string; level: number; active?: boolean }

/** Cuentas de movimiento (subcuentas y auxiliares). Se piden una vez por minuto: el plan de cuentas casi no cambia. */
let cache: { at: number; list: Promise<PickerAccount[]> } | null = null;
export function loadMovementAccounts(): Promise<PickerAccount[]> {
  if (!cache || Date.now() - cache.at > 60_000) {
    const list = api.getAccounts().then(a => (a as PickerAccount[]).filter(x => x.level >= 6)).catch(e => { cache = null; throw e; });
    cache = { at: Date.now(), list };
  }
  return cache.list;
}
/** El plan de cuentas solo lo ve el administrador: para los demás no se pide. */
export function useMovementAccounts(enabled = true) {
  const [accounts, setAccounts] = useState<PickerAccount[]>([]);
  useEffect(() => { if (enabled) loadMovementAccounts().then(setAccounts).catch(() => {}); }, [enabled]);
  return accounts;
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Buscador de cuentas del PUC: se escribe el código (152405, o solo 15 para ver los activos fijos) o parte del nombre. */
export const AccountPicker = ({ value, onChange, accounts, placeholder = 'Cuenta (código o nombre)', className, autoFocus }: {
  value: string; onChange: (code: string) => void; accounts: PickerAccount[]; placeholder?: string; className?: string; autoFocus?: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [box, setBox] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selected = accounts.find(a => a.code === value);

  const results = useMemo(() => {
    const t = fold(q.trim());
    if (!t) return accounts.slice(0, 60);
    const words = t.split(/\s+/);
    const byCode = accounts.filter(a => a.code.startsWith(t));
    const byName = accounts.filter(a => !a.code.startsWith(t) && words.every(w => fold(`${a.code} ${a.name}`).includes(w)));
    return [...byCode, ...byName].slice(0, 60);
  }, [q, accounts]);

  const place = () => {
    const r = inputRef.current?.getBoundingClientRect();
    if (!r) return;
    const up = window.innerHeight - r.bottom < 260 && r.top > 260;
    setBox({ left: r.left, top: up ? r.top : r.bottom, width: Math.max(r.width, 320), up });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onMove = () => place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (inputRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false); setQ('');
    };
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    document.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('resize', onMove); window.removeEventListener('scroll', onMove, true); document.removeEventListener('mousedown', onDown); };
  }, [open]);
  useEffect(() => { setHi(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }); }, [hi]);

  const pick = (code: string) => { onChange(code); setOpen(false); setQ(''); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi(h => Math.min(h + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
    else if (e.key === 'Enter') { if (open && results[hi]) { e.preventDefault(); pick(results[hi].code); } }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); setQ(''); }
    else if (e.key === 'Tab' && open && q.trim() && results[hi]) pick(results[hi].code);
  };

  return (
    <div className={cn('relative', className)} data-account-picker>
      <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
      <input ref={inputRef} autoFocus={autoFocus} value={open ? q : selected ? `${selected.code} · ${selected.name}` : value}
        onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
        placeholder={placeholder} title={selected ? `${selected.code} · ${selected.name}` : undefined}
        className={cn('w-full pl-6 pr-6 py-1.5 rounded-lg border bg-card text-xs outline-none focus:ring-2 focus:ring-primary/20 truncate', value && !selected ? 'border-red-400' : 'border-input', selected && !open && 'font-medium')} />
      <ChevronDown size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
      {open && box && createPortal(
        <div ref={listRef} data-account-options
          style={{ position: 'fixed', left: box.left, width: box.width, ...(box.up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.top + 4 }) }}
          className="z-[70] max-h-64 overflow-y-auto rounded-lg border border-border bg-white shadow-elevated text-xs">
          {results.length === 0 ? <p className="px-3 py-2 text-muted-foreground">No hay cuentas con «{q}». Créala en Finanzas → Plan de cuentas.</p> : results.map((a, i) => (
            <button key={a.code} type="button" data-i={i} data-account-option={a.code} onMouseDown={e => e.preventDefault()} onClick={() => pick(a.code)} onMouseEnter={() => setHi(i)}
              className={cn('w-full text-left px-3 py-1.5 flex gap-2', i === hi ? 'bg-brand-button/10' : 'hover:bg-muted/40', a.code === value && 'font-semibold')}>
              <span className="font-mono text-muted-foreground shrink-0 w-16">{a.code}</span><span className="truncate">{a.name}</span>
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
};

export default AccountPicker;
