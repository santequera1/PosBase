import { useEffect, useRef, useState } from 'react';
import { Building2, Check, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';

/**
 * Selector de sede en el encabezado (aparece si hay más de una sede; el administrador ve también las que están
 * en preparación, inactivas, para entrar a montarlas sin que el resto del personal las vea).
 * Al cambiar, la caja, las mesas, la cocina y las ventas pasan a ser las de esa sede.
 */
export const BranchSwitcher = ({ compact, sidebar, collapsed }: { compact?: boolean; sidebar?: boolean; collapsed?: boolean }) => {
  const branches = useStore(s => s.branches);
  const branchId = useStore(s => s.branchId);
  const setBranch = useStore(s => s.setBranch);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const locked = useStore(s => s.branchLocked);
  if (branches.length < 2) return null;
  const cur = branches.find(b => b.id === branchId) || branches[0];
  const choose = async (id: number) => {
    setOpen(false);
    if (id === branchId) return;
    await setBranch(id);
    const b = branches.find(x => x.id === id);
    toast.success(`Ahora estás en ${b?.name}${b && !b.active ? ' (en preparación: solo la ve el administrador)' : ''}`);
  };
  // En el menú lateral (siempre visible, también en el Punto de Venta, que no tiene barra superior)
  if (sidebar) {
    const tag = cur && !cur.active ? 'en preparación' : 'Sede';
    if (locked) return (
      <div className={cn('flex items-center gap-2 px-2 py-1.5 text-white', collapsed && 'justify-center px-0')} title={`Sede: ${cur?.name}`} data-branch-side data-branch-side-locked>
        <Building2 size={18} className="text-brand-accent shrink-0" />
        {!collapsed && <div className="min-w-0"><p className="text-[10px] uppercase tracking-wide text-brand-accent font-bold">Sede</p><p className="text-xs font-bold truncate">{cur?.name}</p></div>}
      </div>
    );
    return (
      <div className="relative" ref={ref} data-branch-side>
        <button onClick={() => setOpen(o => !o)} className={cn('w-full flex items-center gap-2 px-2 py-1.5 rounded-xl text-left text-white hover:bg-white/10', collapsed && 'justify-center px-0')} title="Cambiar de sede" data-branch-side-button>
          <Building2 size={18} className="text-brand-accent shrink-0" />
          {!collapsed && <>
            <div className="flex-1 min-w-0">
              <p className={cn('text-[10px] uppercase tracking-wide font-bold', cur && !cur.active ? 'text-amber-300' : 'text-brand-accent')}>{tag}</p>
              <p className="text-xs font-bold truncate">{cur?.name}</p>
            </div>
            <ChevronDown size={14} className={cn('shrink-0 text-white/70 transition-transform', !open && 'rotate-180')} />
          </>}
        </button>
        {open && menu('left-0 bottom-full mb-2')}
      </div>
    );
  }
  // Usuario atado a una sede (p. ej. la cajera de la heladería): ve en qué sede está, sin poder cambiarse
  if (locked) return (
    <span className={cn('flex items-center gap-1.5 rounded-xl border border-brand-primary/20 bg-brand-card text-brand-dark font-semibold', compact ? 'px-2 py-1.5 text-xs' : 'px-3 py-1.5 text-sm')} title="Tu usuario trabaja en esta sede" data-branch-current={cur?.id} data-branch-locked>
      <Building2 size={compact ? 14 : 16} className="text-brand-primary shrink-0" />
      <span className="truncate max-w-[110px] sm:max-w-[160px]">{cur?.name}</span>
    </span>
  );
  return (
    <div className="relative" ref={ref} data-branch-switcher>
      <button onClick={() => setOpen(o => !o)} className={cn('flex items-center gap-1.5 rounded-xl border border-brand-primary/20 bg-brand-card text-brand-dark font-semibold hover:bg-brand-card-2', compact ? 'px-2 py-1.5 text-xs' : 'px-3 py-1.5 text-sm')} title="Cambiar de sede" data-branch-current={cur?.id}>
        <Building2 size={compact ? 14 : 16} className="text-brand-primary shrink-0" />
        <span className="truncate max-w-[110px] sm:max-w-[160px]">{cur?.name}</span>
        {cur && !cur.active && <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold" data-branch-preparing>en preparación</span>}
        <ChevronDown size={14} className={cn('shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && menu('right-0 top-full mt-1')}
    </div>
  );
  function menu(pos: string) {
    return (
        <div className={cn('absolute w-64 bg-white text-brand-dark border border-border rounded-2xl shadow-elevated z-50 p-1', pos)} data-branch-menu>
          <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Sede activa</p>
          {branches.map(b => (
            <button key={b.id} onClick={() => choose(b.id)} data-branch-option={b.id} className={cn('w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-left text-brand-dark hover:bg-brand-card', b.id === branchId && 'font-bold')}>
              <span className="w-4">{b.id === branchId && <Check size={14} className="text-brand-primary" />}</span>
              <span className="flex-1 truncate">{b.name}</span>
              {!b.active && <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">en preparación</span>}
            </button>
          ))}
          <p className="px-3 py-1.5 text-[10px] text-muted-foreground">Cada sede tiene su caja, mesas, cocina e impresoras. El menú es compartido.</p>
          {branches.some(b => !b.active) && <p className="px-3 pb-2 text-[10px] text-amber-800">Las sedes en preparación solo las ve el administrador. Cuando esté lista, actívala en Configuración → Sedes para que el personal la vea.</p>}
        </div>
    );
  }
};

export default BranchSwitcher;
