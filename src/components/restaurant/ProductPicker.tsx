import { useEffect, useMemo, useState } from 'react';
import { CategoryIcon } from '@/components/common/CategoryIcon';
import { Search, Plus, X } from 'lucide-react';
import { useSedeMenu } from '@/lib/sedeMenu';
import { useStore, type OrderItem, type Product } from '@/store/useStore';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { loadModifiers, onModifiers, groupsOf, picksSummary, type ModConfig, type ModPick } from '@/lib/modifiers';
import { ModifierModal } from '@/components/restaurant/ModifierModal';

/** Catálogo compacto para armar una cuenta (mesa, para llevar, domicilio): categorías, búsqueda, tamaños. */
export const ProductPicker = ({ onAdd }: { onAdd: (item: OrderItem) => void }) => {
  // En otra sede (la heladería) solo sus productos; en el restaurante, todo (también los helados)
  const { categories, products } = useSedeMenu();
  const [search, setSearch] = useState('');
  const readCat = () => { try { const v = Number(localStorage.getItem('picker-category')); return v || null; } catch { return null; } };
  const [category, setCategoryState] = useState<number | null>(readCat);
  const setCategory = (c: number | null) => { setCategoryState(c); try { localStorage.setItem('picker-category', c ? String(c) : '0'); } catch { /* sin almacenamiento */ } };
  // Si no hay una categoría recordada válida, se abre en la primera (p. ej. Hamburguesas)
  useEffect(() => {
    if (!categories.length) return;
    const saved = (() => { try { return localStorage.getItem('picker-category'); } catch { return null; } })();
    if (saved === '0') return; // la persona eligió "Todo"
    if (!category || !categories.some(c => c.id === category)) setCategoryState(categories[0].id);
  }, [categories, category]);
  const [sizing, setSizing] = useState<Product | null>(null);

  // Al escribir se busca en TODO el menú (la categoría elegida no limita), sin importar tildes ni mayúsculas
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const searching = search.trim().length > 0;
  const catName = useMemo(() => Object.fromEntries(categories.map(c => [c.id, c.name])), [categories]);
  const list = useMemo(() => {
    const words = norm(search.trim()).split(/\s+/).filter(Boolean);
    if (!words.length) return products.filter(p => !category || p.categoryId === category);
    return products.filter(p => { const hay = norm(`${p.name} ${p.description || ''} ${catName[p.categoryId] || ''}`); return words.every(w => hay.includes(w)); });
  }, [products, category, search, catName]);

  // Grupos de opciones (toppings, salsas, frutas…): el producto que los lleva abre la ventana para escoger
  const [mods, setMods] = useState<ModConfig | null>(null);
  useEffect(() => { loadModifiers().then(setMods).catch(() => {}); return onModifiers(setMods); }, []);
  const [choosing, setChoosing] = useState<{ p: Product; size?: { name: string; price: number } } | null>(null);
  const finish = (p: Product, size?: { name: string; price: number }, picks: ModPick[] = [], extra = 0) => {
    onAdd({ productId: p.id, name: size ? `${p.name} - ${size.name}` : p.name, size: size?.name, quantity: 1, price: (size ? size.price : p.price) + extra, notes: '',
      ...(picks.length ? { flavors: picksSummary(picks), modifiers: picks } : {}) });
    setSizing(null); setChoosing(null);
  };
  const add = async (p: Product, size?: { name: string; price: number }) => {
    // Si aún no se había cargado (primer toque con internet lento), se espera para no agregar el helado sin sus opciones
    const cfg = mods || await loadModifiers().catch(() => null);
    if (groupsOf(cfg, p.id).length) { setSizing(null); setChoosing({ p, size }); return; }
    finish(p, size);
  };
  const pick = (p: Product) => {
    if (!p.available) return;
    if (p.sizes && p.sizes.length > 0) setSizing(p); else add(p);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-3 space-y-2 border-b border-brand-primary/10 bg-white/60">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-muted" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar en todo el menú..." className="w-full pl-9 pr-9 py-2 rounded-xl border border-brand-primary/15 bg-white text-sm outline-none focus:ring-2 focus:ring-brand-primary/20" data-product-search />
          {searching && <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-gray-100 flex items-center justify-center text-brand-muted" title="Borrar búsqueda" data-clear-search><X size={13} /></button>}
        </div>
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button onClick={() => { setSearch(''); setCategory(null); }} className={cn('px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border', !category || searching ? 'bg-brand-button text-brand-on-button border-brand-primary' : 'bg-white text-brand-primary border-brand-primary/10')}>Todo</button>
          {categories.map(c => (
            <button key={c.id} onClick={() => { if (searching) { setSearch(''); setCategory(c.id); } else setCategory(category === c.id ? null : c.id); }} className={cn('px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border flex items-center gap-1 font-display', category === c.id && !searching ? 'bg-brand-button text-brand-on-button border-brand-primary' : 'bg-white text-brand-primary border-brand-primary/10')}>
              <CategoryIcon cat={c} size={16} />{c.name}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {searching && list.length > 0 && <p className="text-[11px] text-brand-muted mb-2">Buscando en todo el menú · {list.length} resultado{list.length === 1 ? '' : 's'}</p>}
        {list.length === 0 && <p className="text-xs text-brand-muted text-center py-10">Ningún producto coincide.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
          {list.map(p => (
            <button key={p.id} onClick={() => pick(p)} disabled={!p.available} title={p.available ? `Agregar ${p.name}` : 'No disponible'}
              className={cn('text-left rounded-2xl border bg-white shadow-sm overflow-hidden transition-all hover:shadow-md active:scale-[0.98]', p.available ? 'border-brand-primary/10' : 'border-gray-200 opacity-50 cursor-not-allowed')}>
              {p.image ? (
                <div className="aspect-[4/3] bg-brand-card flex items-center justify-center overflow-hidden">
                  <img src={p.image} alt={p.name} className="w-full h-full object-cover" loading="lazy" />
                </div>
              ) : null}
              <div className="p-2.5 h-full flex flex-col justify-between min-h-[64px]">
                <p className="font-display text-xs font-bold text-brand-dark leading-tight line-clamp-2">{p.name}</p>
                {searching && catName[p.categoryId] && <p className="text-[10px] text-brand-muted truncate">{catName[p.categoryId]}</p>}
                <div className="flex items-center justify-between mt-1">
                  <span className="text-[11px] font-semibold text-brand-primary">{p.sizes && p.sizes.length ? `Desde ${formatPrice(Math.min(...p.sizes.map(s => s.price)))}` : formatPrice(p.price)}</span>
                  <span className="w-6 h-6 rounded-full bg-brand-button text-brand-on-button flex items-center justify-center"><Plus size={13} /></span>
                </div>
                {!p.available && <span className="text-[10px] text-red-600 font-semibold">Agotado</span>}
              </div>
            </button>
          ))}
        </div>
      </div>

      {choosing && (
        <ModifierModal title={choosing.size ? `${choosing.p.name} - ${choosing.size.name}` : choosing.p.name} basePrice={choosing.size ? choosing.size.price : choosing.p.price}
          groups={groupsOf(mods, choosing.p.id)} onClose={() => setChoosing(null)} onConfirm={(picks, extra) => finish(choosing.p, choosing.size, picks, extra)} />
      )}
      {sizing && (
        <div className="fixed inset-0 !m-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setSizing(null)}>
          <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-sm p-5 shadow-2xl space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-brand-dark">{sizing.name} · tamaño</h4>
              <button onClick={() => setSizing(null)} className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center"><X size={16} /></button>
            </div>
            <div className="grid gap-2">
              {(sizing.sizes || []).map(s => (
                <button key={s.name} onClick={() => add(sizing, s)} className="flex items-center justify-between px-4 py-3 rounded-xl border border-brand-primary/15 bg-brand-card hover:bg-brand-button hover:text-brand-on-button transition-colors text-sm font-semibold">
                  <span>{s.name}</span><span>{formatPrice(s.price)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductPicker;
