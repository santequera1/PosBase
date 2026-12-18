import { useSearchParams } from 'react-router-dom';
import { UtensilsCrossed, Carrot, ChefHat, Boxes, TrendingUp, ListChecks } from 'lucide-react';
import ProductsPage from '@/pages/ProductsPage';
import { IngredientsTab, RecipesTab, StockTab, ProfitTab } from '@/components/inventory/InventoryModule';
import { ModifiersTab } from '@/components/inventory/ModifiersTab';
import { useStore } from '@/store/useStore';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { useSedeMenu } from '@/lib/sedeMenu';

/** Menú al estilo de Fudo: productos, ingredientes, recetas y costos, inventario y rentabilidad. */
const MenuModulePage = () => {
  const user = useStore(s => s.user);
  const [params, setParams] = useSearchParams();
  const tabs = [
    { id: 'productos', label: 'Productos', icon: UtensilsCrossed },
    { id: 'ingredientes', label: 'Ingredientes', icon: Carrot },
    { id: 'recetas', label: 'Recetas y costos', icon: ChefHat },
    { id: 'opciones', label: 'Opciones (toppings…)', icon: ListChecks },
    { id: 'inventario', label: 'Inventario', icon: Boxes },
    // La ganancia es información sensible: solo quien ve informes
    ...(can(user, 'reports') ? [{ id: 'rentabilidad', label: 'Rentabilidad', icon: TrendingUp }] : []),
  ];
  const tab = tabs.some(t => t.id === params.get('tab')) ? (params.get('tab') as string) : 'productos';
  // En otra sede (la heladería) se ven solo sus productos; "Ver todo el menú" muestra también los de las demás
  const showAll = params.get('todo') === '1';
  const sede = useSedeMenu(showAll);
  const setShowAll = (v: boolean) => setParams(p => { if (v) p.set('todo', '1'); else p.delete('todo'); return p; }, { replace: true });
  return (
    <div className="space-y-3">
      <div className="bg-brand-surface text-brand-on-dark rounded-xl flex overflow-x-auto no-scrollbar" data-menu-tabs>
        {tabs.map(t => (
          <button key={t.id} onClick={() => setParams(p => { p.set('tab', t.id); return p; }, { replace: true })}
            className={cn('px-4 py-2.5 text-sm font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors', tab === t.id ? 'bg-white/15 text-white' : 'text-brand-on-dark/70 hover:text-white')} data-menu-tab={t.id}>
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>
      {sede.canFilter && tab !== 'rentabilidad' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs" data-sede-menu>
          <span className="text-muted-foreground">{showAll ? <>Estás viendo <b className="text-brand-dark">todo</b> (todas las sedes).</> : <>Estás viendo solo lo de <b className="text-brand-dark">{sede.sedeName}</b>. Las categorías e ingredientes que crees aquí quedan en esta sede.</>}</span>
          <button type="button" onClick={() => setShowAll(!showAll)} className="px-3 py-1 rounded-lg border border-border font-semibold text-brand-dark hover:bg-muted/30" data-sede-menu-toggle>{showAll ? `Ver solo ${sede.sedeName}` : 'Ver todo'}</button>
        </div>
      )}
      {tab === 'productos' && <ProductsPage showAll={showAll} />}
      {tab === 'ingredientes' && <IngredientsTab showAll={showAll} />}
      {tab === 'recetas' && <RecipesTab showAll={showAll} />}
      {tab === 'opciones' && <ModifiersTab showAll={showAll} />}
      {tab === 'inventario' && <StockTab showAll={showAll} />}
      {tab === 'rentabilidad' && <ProfitTab />}
    </div>
  );
};

export default MenuModulePage;
