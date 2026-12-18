import { useMemo, useState } from 'react';
import { Minus } from 'lucide-react';
import { Modal } from '@/components/common/Primitives';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { computePicks, type ModGroup, type ModLink, type ModPick } from '@/lib/modifiers';

/**
 * Escoger toppings, salsas, frutas… al agregar un producto. Lo incluido se reparte como quiera el cliente entre los grupos
 * intercambiables (cupo total); lo que pase del cupo se cobra al precio de la opción.
 */
export const ModifierModal = ({ title, basePrice, groups, onClose, onConfirm }: {
  title: string;
  basePrice: number;
  groups: Array<{ link: ModLink; group: ModGroup }>;
  onClose: () => void;
  onConfirm: (picks: ModPick[], extraTotal: number) => void;
}) => {
  // Cada toque agrega una opción; el orden decide qué entra en el cupo y qué es adicional
  const [taps, setTaps] = useState<number[]>([]);
  const r = useMemo(() => computePicks(groups, taps), [groups, taps]);
  const countOf = (optionId: number) => taps.filter(t => t === optionId).length;
  const inGroup = (groupId: number) => r.picks.filter(p => p.groupId === groupId).reduce((a, p) => a + p.qty, 0);
  const pooled = groups.filter(g => g.link.pooled && g.link.included > 0);
  // ¿El próximo toque en este grupo ya se cobra?
  const nextIsExtra = (g: { link: ModLink; group: ModGroup }) => (g.link.pooled ? r.poolUsed >= r.pool : inGroup(g.group.id) >= g.link.included);
  const tap = (optionId: number) => setTaps(t => [...t, optionId]);
  const untap = (optionId: number) => setTaps(t => { const k = t.lastIndexOf(optionId); return k < 0 ? t : [...t.slice(0, k), ...t.slice(k + 1)]; });
  const total = basePrice + r.extraTotal;

  return (
    <Modal title={title} onClose={onClose} wide>
      <div data-mod-modal className="space-y-3">
        {r.pool > 0 && (
          <div className={cn('rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2', r.poolUsed >= r.pool ? 'bg-emerald-50 text-emerald-900' : 'bg-brand-card text-brand-dark')} data-mod-pool={`${r.poolUsed}/${r.pool}`}>
            <span>
              Incluye <b>{r.pool}</b> para escoger{pooled.length > 1 ? <> ({pooled.map(g => `${g.link.included} ${g.group.name.toLowerCase()}`).join(', ')})</> : null}.
              {pooled.length > 1 && <span className="block text-[11px] opacity-80">El cliente los puede repartir como quiera entre {groups.filter(g => g.link.pooled).map(g => g.group.name.toLowerCase()).join(', ')}. Lo que pase de {r.pool} se cobra.</span>}
            </span>
            <span className="shrink-0 font-bold text-sm">{r.poolUsed} de {r.pool}</span>
          </div>
        )}
        {groups.map(g => {
          const n = inGroup(g.group.id);
          const full = g.link.max !== null && n >= g.link.max;
          const extra = nextIsExtra(g);
          return (
            <div key={g.group.id} data-mod-group={g.group.id}>
              <div className="flex items-baseline justify-between mb-1.5">
                <p className="font-bold text-sm text-brand-dark">{g.group.name}</p>
                <p className="text-[11px] text-brand-muted">
                  {g.link.pooled ? (g.link.included ? `trae ${g.link.included}` : 'puede entrar en el cupo') : g.link.included ? `trae ${g.link.included} (aparte)` : 'se cobra aparte'}
                  {g.link.max !== null ? ` · máximo ${g.link.max}` : ''}{n ? ` · escogidos ${n}` : ''}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {g.group.options.map(o => {
                  const c = countOf(o.id);
                  return (
                    <div key={o.id} className="relative">
                      <button type="button" disabled={!o.available || full} onClick={() => tap(o.id)} data-mod-option={o.id}
                        className={cn('w-full min-h-[48px] text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors active:scale-[0.98] disabled:cursor-not-allowed',
                          c > 0 ? 'border-brand-primary bg-brand-button/10 text-brand-dark' : 'border-brand-primary/15 bg-white text-brand-dark hover:bg-brand-card',
                          (!o.available || (full && !c)) && 'opacity-40')}>
                        <span className="block leading-tight pr-6">{o.name}</span>
                        <span className="block text-[10px] font-normal text-brand-muted mt-0.5">
                          {(() => {
                            if (!o.available) return 'Agotado';
                            const charged = r.picks.find(p => p.optionId === o.id)?.extra || 0;
                            if (c > 0) return charged ? `${charged} se cobra${charged > 1 ? 'n' : ''} (+${formatPrice(charged * o.price)})` : 'incluido';
                            return extra && !full ? (o.price > 0 ? `+${formatPrice(o.price)}` : 'adicional sin costo') : ' ';
                          })()}
                        </span>
                      </button>
                      {c > 0 && (
                        <>
                          <span className="absolute top-1.5 right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-brand-button text-brand-on-button text-[11px] font-bold flex items-center justify-center pointer-events-none" data-mod-count={o.id}>{c}</span>
                          <button type="button" onClick={() => untap(o.id)} className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-white border border-border text-brand-muted hover:text-red-600 flex items-center justify-center" title="Quitar uno" data-mod-minus={o.id}><Minus size={12} /></button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        <div className="border-t border-border pt-3 space-y-2">
          {r.extraTotal > 0 && <p className="text-xs text-brand-dark flex justify-between" data-mod-extra={r.extraTotal}><span>Adicionales ({r.picks.filter(p => p.extra > 0).map(p => `${p.name}${p.extra > 1 ? ` x${p.extra}` : ''}`).join(', ')})</span><b>+{formatPrice(r.extraTotal)}</b></p>}
          {r.pool > 0 && r.poolUsed < r.pool && taps.length > 0 && <p className="text-[11px] text-amber-700">Faltan {r.pool - r.poolUsed} por escoger. Si el cliente no los quiere, agrega así.</p>}
          <button type="button" onClick={() => onConfirm(r.picks, r.extraTotal)} className="w-full py-3 rounded-xl bg-brand-button text-brand-on-button font-bold text-sm flex items-center justify-between px-4" data-mod-confirm>
            <span>{taps.length ? 'Agregar' : 'Agregar sin escoger'}</span><span>{formatPrice(total)}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default ModifierModal;
