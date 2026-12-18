import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, X, ListChecks, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useStore } from '@/store/useStore';
import { canDo } from '@/lib/permissions';
import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useSedeIngredients, useIngredientChoices, useProductSede } from '@/lib/sedeMenu';
import { loadModifiers, onModifiers, setModifiersCache, type ModConfig, type ModGroup } from '@/lib/modifiers';
import { Modal, INPUT, LABEL } from '@/components/common/Primitives';
import { NiceSelect } from '@/components/ui/nice-select';
import { recipeUnits, defaultRecipeUnit, unitFactor, unitLabel, cleanNum, toBaseQty, AllSedesToggle } from '@/components/inventory/InventoryModule';

/** Configuración de grupos de opciones compartida por la pestaña y el panel del producto */
function useModConfig() {
  const [cfg, setCfg] = useState<ModConfig | null>(null);
  useEffect(() => { loadModifiers(true).then(setCfg).catch(e => toast.error(e.message)); return onModifiers(setCfg); }, []);
  return cfg;
}

/* ======================================================================
 * Pestaña Menú → Opciones: grupos (Toppings, Salsas, Frutas…) y sus opciones
 * ====================================================================== */
export const ModifiersTab = ({ showAll = false }: { showAll?: boolean }) => {
  const cfg = useModConfig();
  const user = useStore(s => s.user);
  const products = useStore(s => s.products);
  const canEdit = canDo(user, 'edit_menu');
  const groups = useSedeIngredients(cfg?.groups || [], showAll).list;
  const [editing, setEditing] = useState<ModGroup | 'new' | null>(null);
  const usedBy = (g: ModGroup) => (cfg?.links || []).filter(l => l.groupId === g.id).map(l => products.find(p => p.id === l.productId)?.name).filter(Boolean) as string[];
  return (
    <div className="space-y-3" data-modifiers-tab>
      <div className="rounded-xl border border-border bg-card p-3 flex flex-wrap items-start justify-between gap-3">
        <div className="text-xs text-muted-foreground max-w-2xl space-y-1">
          <p className="font-bold text-sm text-brand-dark flex items-center gap-1.5"><ListChecks size={16} /> Opciones para escoger</p>
          <p>Lo que el cliente escoge al pedir: toppings, salsas, frutas, sabores, términos. Crea cada grupo con sus opciones (y, si quieres, el ingrediente que descuenta del inventario). Luego, en <b>Productos → editar</b>, dices qué grupos lleva el producto y cuántos trae.</p>
          <p>Ejemplo: el helado trae 2 toppings, 1 salsa y 2 frutas. En la caja se escogen al agregarlo; si el cliente quiere otra combinación (3 toppings y ninguna fruta) se puede, y lo que pase de 5 se cobra al precio de la opción.</p>
        </div>
        {canEdit && <button onClick={() => setEditing('new')} className="px-3 py-2 rounded-xl bg-brand-button text-brand-on-button text-xs font-bold flex items-center gap-1" data-mod-new-group><Plus size={14} /> Nuevo grupo</button>}
      </div>
      {cfg && groups.length === 0 && <p className="text-xs text-muted-foreground text-center py-8">Aún no hay grupos. Crea, por ejemplo, <b>Toppings</b>, <b>Salsas</b> y <b>Frutas</b>.</p>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
        {groups.map(g => {
          const used = usedBy(g);
          return (
            <div key={g.id} className="rounded-xl border border-border bg-card p-3 space-y-1.5" data-mod-group-card={g.id}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-sm text-brand-dark">{g.name}</p>
                {canEdit && <button onClick={() => setEditing(g)} className="text-xs font-semibold text-brand-primary flex items-center gap-1" data-mod-edit-group={g.id}><Pencil size={12} /> Editar</button>}
              </div>
              <p className="text-xs text-brand-dark/80">{g.options.length ? g.options.map(o => <span key={o.id} className={cn(!o.available && 'line-through text-muted-foreground')}>{o.name}{o.price > 0 ? ` (${formatPrice(o.price)})` : ''}</span>).reduce((a: any[], x, k) => (k ? [...a, ', ', x] : [x]), []) : <span className="text-muted-foreground">Sin opciones</span>}</p>
              {g.options.some(o => !o.ingredientId) && <p className="text-[10px] text-amber-700">{g.options.filter(o => !o.ingredientId).length} sin ingrediente: no descuentan inventario</p>}
              <p className="text-[10px] text-muted-foreground">{used.length ? `En ${used.length} producto${used.length === 1 ? '' : 's'}: ${used.slice(0, 4).join(', ')}${used.length > 4 ? '…' : ''}` : 'Aún no está en ningún producto'}</p>
            </div>
          );
        })}
      </div>
      {editing && <GroupEditor group={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
};

type OptRow = { id?: number; name: string; price: string; ingredientId: number; quantity: string; unit: string; available: boolean };

const GroupEditor = ({ group, onClose }: { group: ModGroup | null; onClose: () => void }) => {
  const branchId = useStore(s => s.branchId);
  const sede = group ? group.branchId || 1 : branchId || 1;
  const [name, setName] = useState(group?.name || '');
  const [ings, setIngs] = useState<any[]>([]);
  useEffect(() => { api.getIngredients().then(setIngs).catch(() => {}); }, []);
  const [rows, setRows] = useState<OptRow[]>(() => (group?.options || []).map(o => {
    const base = o.ingredientUnit || 'unid';
    const unit = defaultRecipeUnit(base);
    return { id: o.id, name: o.name, price: o.price ? String(o.price) : '', ingredientId: o.ingredientId || 0, quantity: o.ingredientId && o.quantity ? cleanNum(o.quantity / unitFactor(unit, base)) : '', unit, available: o.available };
  }));
  const [allSedes, setAllSedes] = useState(false);
  const choices = useIngredientChoices(ings, sede, rows.map(r => r.ingredientId), allSedes);
  const ingGroups = useMemo(() => {
    const byCat = new Map<string, any[]>();
    [...choices.list].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })).forEach(i => { const c = i.category || 'Sin categoría'; byCat.set(c, [...(byCat.get(c) || []), i]); });
    return [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es', { sensitivity: 'base' }));
  }, [choices.list]);
  const [busy, setBusy] = useState(false);
  const set = (k: number, p: Partial<OptRow>) => setRows(rs => rs.map((r, i) => (i === k ? { ...r, ...p } : r)));
  const pickIng = (k: number, id: number) => {
    const i = ings.find(x => x.id === id);
    const unit = defaultRecipeUnit(i?.unit || 'unid');
    setRows(rs => rs.map((r, n) => (n === k ? { ...r, ingredientId: id, unit, quantity: id && unit === 'unid' && !r.quantity ? '1' : r.quantity, name: r.name || (i?.name ?? '') } : r)));
  };
  // Agregar de una vez todos los ingredientes de una categoría (ej. la categoría "Toppings" del inventario)
  const addCategory = (cat: string) => {
    if (!cat) return;
    const have = new Set(rows.map(r => r.ingredientId));
    const add = choices.list.filter(i => (i.category || 'Sin categoría') === cat && !have.has(i.id)).sort((a, b) => a.name.localeCompare(b.name, 'es'))
      .map(i => { const unit = defaultRecipeUnit(i.unit || 'unid'); return { name: i.name, price: '', ingredientId: i.id, quantity: unit === 'unid' ? '1' : '', unit, available: true }; });
    if (!add.length) { toast.info('Ya están todos los de esa categoría'); return; }
    setRows(rs => [...rs, ...add]);
    toast.success(`${add.length} opciones agregadas: escribe cuánto lleva cada una y su precio si va de más`);
  };
  const save = async () => {
    if (!name.trim()) { toast.error('Escribe el nombre del grupo'); return; }
    const named = rows.filter(r => r.name.trim());
    const noQty = named.find(r => r.ingredientId && !(Number(r.quantity) > 0));
    if (noQty) { toast.error(`Escribe cuánto lleva "${noQty.name}" (o quítale el ingrediente)`); return; }
    const options = named.map(r => {
      const ing = ings.find(x => x.id === r.ingredientId);
      return { id: r.id, name: r.name.trim(), price: Number(r.price) || 0, ingredientId: r.ingredientId || null, quantity: ing ? Math.round(toBaseQty(Number(r.quantity) || 0, r.unit || ing.unit, ing.unit) * 1e6) / 1e6 : 0, available: r.available };
    });
    setBusy(true);
    try {
      const out = group ? await api.updateModifierGroup(group.id, { name: name.trim(), options }) : await api.createModifierGroup({ name: name.trim(), options, branchId: sede });
      setModifiersCache({ groups: out.groups, links: out.links });
      toast.success('Grupo guardado');
      onClose();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const remove = async () => {
    if (!group) return;
    if (!window.confirm(`¿Quitar el grupo "${group.name}"? Deja de salir en los productos que lo tienen (lo ya vendido no cambia).`)) return;
    try { const out = await api.deleteModifierGroup(group.id); setModifiersCache(out); toast.success('Grupo quitado'); onClose(); } catch (e: any) { toast.error(e.message); }
  };
  const cats = [...new Set(choices.list.map(i => i.category || 'Sin categoría'))].sort((a, b) => a.localeCompare(b, 'es'));
  return (
    <Modal title={group ? `Grupo · ${group.name}` : 'Nuevo grupo de opciones'} onClose={onClose} wide>
      <div className="space-y-3" data-mod-group-editor>
        <div><label className={LABEL}>Nombre del grupo *</label><input value={name} onChange={e => setName(e.target.value)} placeholder="Ej. Toppings, Salsas, Frutas" className={INPUT} data-mod-group-name autoFocus={!group} /></div>
        <div className="border border-border rounded-xl overflow-hidden">
          <div className="hidden sm:grid grid-cols-[1fr_90px_1.2fr_120px_28px] gap-2 px-3 py-2 bg-brand-card text-[10px] font-bold text-muted-foreground uppercase"><span>Opción</span><span>Si va de más</span><span>Descuenta del inventario</span><span>Cantidad</span><span /></div>
          {rows.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">Agrega las opciones: por ejemplo Oreo, Maní, Chips de chocolate. Si cada una descuenta un ingrediente, escoge cuál y cuánto lleva (ej. 15 g).</p>}
          {rows.map((r, k) => {
            const ing = ings.find(x => x.id === r.ingredientId);
            const units = ing ? recipeUnits(ing.unit) : [];
            return (
              <div key={k} className="grid grid-cols-2 sm:grid-cols-[1fr_90px_1.2fr_120px_28px] gap-2 px-3 py-2 items-center border-t border-border" data-mod-opt-row={k}>
                <div className="flex items-center gap-1.5 col-span-2 sm:col-span-1">
                  <input value={r.name} onChange={e => set(k, { name: e.target.value })} placeholder="Nombre" className="w-full min-w-0 px-2 py-1.5 rounded border border-border text-xs" data-mod-opt-name={k} />
                  <label className="flex items-center gap-1 text-[10px] text-muted-foreground whitespace-nowrap" title="Desmárcala cuando se acabe (ej. hoy no hay kiwi)"><input type="checkbox" checked={r.available} onChange={e => set(k, { available: e.target.checked })} /> Hay</label>
                </div>
                <input type="number" min={0} value={r.price} onChange={e => set(k, { price: e.target.value })} placeholder="$ 0" className="w-full min-w-0 px-2 py-1.5 rounded border border-border text-xs font-mono" title="Lo que se cobra cuando el cliente pide más de lo que trae el producto" data-mod-opt-price={k} />
                <NiceSelect value={String(r.ingredientId || 0)} onChange={e => pickIng(k, Number(e.target.value))} className="text-xs py-1.5 w-full" data-mod-opt-ing={k}>
                  <option value="0">No descuenta</option>
                  {ingGroups.map(([c, list]) => <optgroup key={c} label={c}>{list.map(i => <option key={i.id} value={String(i.id)}>{i.name}</option>)}</optgroup>)}
                </NiceSelect>
                <div className="flex items-center gap-1">
                  {ing ? <>
                    <input type="number" min={0} step="any" value={r.quantity} onChange={e => set(k, { quantity: e.target.value })} placeholder={r.unit === 'g' ? 'gramos' : r.unit === 'ml' ? 'ml' : 'cant.'} className="w-full min-w-0 px-2 py-1.5 rounded border border-border text-xs font-mono" data-mod-opt-qty={k} />
                    {units.length > 1
                      ? <select value={r.unit} onChange={e => { const u = e.target.value; const q = Number(r.quantity); set(k, { unit: u, quantity: r.quantity === '' ? r.quantity : cleanNum(q * unitFactor(r.unit, ing.unit) / unitFactor(u, ing.unit)) }); }} className="px-1 py-1.5 rounded border border-border text-[11px] bg-white">{units.map(u => <option key={u} value={u}>{unitLabel(u)}</option>)}</select>
                      : <span className="text-[10px] text-muted-foreground w-8">{unitLabel(ing.unit)}</span>}
                  </> : <span className="text-[10px] text-muted-foreground">—</span>}
                </div>
                <button onClick={() => setRows(rs => rs.filter((_, i) => i !== k))} className="text-muted-foreground hover:text-red-600 justify-self-end" title="Quitar" data-mod-opt-remove={k}><X size={14} /></button>
              </div>
            );
          })}
          <div className="px-3 py-2 border-t border-border flex flex-wrap items-center gap-3">
            <button onClick={() => setRows(rs => [...rs, { name: '', price: '', ingredientId: 0, quantity: '', unit: '', available: true }])} className="text-xs font-semibold text-brand-primary flex items-center gap-1" data-mod-opt-add><Plus size={12} /> Agregar opción</button>
            {cats.length > 0 && <div className="flex items-center gap-1.5 text-xs"><span className="text-muted-foreground">Agregar todos los ingredientes de</span><NiceSelect value="" onChange={e => addCategory(e.target.value)} className="text-xs py-1" data-mod-add-cat><option value="">una categoría…</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}</NiceSelect></div>}
            {choices.others > 0 && <AllSedesToggle checked={allSedes} onChange={setAllSedes} count={choices.others} />}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">El precio es el de la opción cuando va de más (si el producto trae 2 toppings y el cliente pide 3, el tercero se cobra a ese precio). Sin precio, va de más sin costo.</p>
        <div className="flex gap-2">
          {group && <button onClick={remove} className="px-3 py-2.5 rounded-xl border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-1" data-mod-group-delete><Trash2 size={13} /> Quitar grupo</button>}
          <button onClick={save} disabled={busy} className="flex-1 py-2.5 rounded-xl bg-brand-button text-brand-on-button text-sm font-bold disabled:opacity-40" data-mod-group-save>Guardar grupo</button>
        </div>
      </div>
    </Modal>
  );
};

/* ======================================================================
 * En el producto: qué grupos lleva y cuántos trae de cada uno
 * ====================================================================== */
type LinkRow = { groupId: number; included: string; max: string; pooled: boolean };

export const ProductModifiersPanel = ({ productId, categoryId }: { productId: number; categoryId?: number }) => {
  const cfg = useModConfig();
  const user = useStore(s => s.user);
  const canEdit = canDo(user, 'edit_menu');
  const [, setParams] = useSearchParams();
  const sede = useProductSede(categoryId);
  const [rows, setRows] = useState<LinkRow[] | null>(null);
  useEffect(() => {
    if (!cfg || rows) return;
    setRows(cfg.links.filter(l => l.productId === productId).map(l => ({ groupId: l.groupId, included: String(l.included), max: l.max ? String(l.max) : '', pooled: l.pooled })));
  }, [cfg, productId, rows]);
  const choices = useIngredientChoices(cfg?.groups || [], sede, (rows || []).map(r => r.groupId));
  const [busy, setBusy] = useState(false);
  const set = (k: number, p: Partial<LinkRow>) => setRows(rs => (rs || []).map((r, i) => (i === k ? { ...r, ...p } : r)));
  const list = rows || [];
  const pooled = list.filter(r => r.pooled && r.groupId);
  const pool = pooled.reduce((a, r) => a + (Number(r.included) || 0), 0);
  const gname = (id: number) => cfg?.groups.find(g => g.id === id)?.name || '';
  const save = async () => {
    setBusy(true);
    try {
      const out = await api.setProductModifiers(productId, list.filter(r => r.groupId).map(r => ({ groupId: r.groupId, included: Number(r.included) || 0, max: Number(r.max) > 0 ? Number(r.max) : null, pooled: r.pooled })));
      setModifiersCache(out);
      setRows(null);
      toast.success('Opciones del producto guardadas');
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  if (!cfg) return null;
  return (
    <div className="space-y-2" data-product-modifiers>
      <h3 className="font-bold text-sm text-brand-primary">Opciones para escoger</h3>
      <p className="text-[11px] text-brand-muted">Si al pedir este producto el cliente escoge toppings, salsas, frutas o sabores: agrega los grupos y cuántos trae de cada uno. En la caja salen para escoger y se descuentan del inventario.</p>
      {cfg.groups.length === 0 ? (
        <p className="text-xs text-muted-foreground">Primero crea los grupos (ej. Toppings, Salsas) en la pestaña <button type="button" onClick={() => setParams(p => { p.set('tab', 'opciones'); return p; }, { replace: true })} className="font-semibold text-brand-primary underline">Opciones</button>.</p>
      ) : (
        <>
          {list.map((r, k) => (
            <div key={k} className="rounded-xl border border-border p-2 space-y-1.5" data-product-mod-row={k}>
              <div className="flex items-center gap-2">
                <NiceSelect value={String(r.groupId || 0)} onChange={e => set(k, { groupId: Number(e.target.value) })} className="text-xs py-1.5 flex-1" disabled={!canEdit} data-product-mod-group={k}>
                  <option value="0">Escoge el grupo…</option>
                  {choices.list.filter(g => g.id === r.groupId || !list.some(x => x.groupId === g.id)).map(g => <option key={g.id} value={String(g.id)}>{g.name}</option>)}
                </NiceSelect>
                {canEdit && <button type="button" onClick={() => setRows(rs => (rs || []).filter((_, i) => i !== k))} className="text-muted-foreground hover:text-red-600" title="Quitar"><X size={14} /></button>}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <label className="flex items-center gap-1">Trae <input type="number" min={0} value={r.included} onChange={e => set(k, { included: e.target.value })} className="w-14 px-2 py-1 rounded border border-border font-mono text-center" disabled={!canEdit} data-product-mod-included={k} /></label>
                <label className="flex items-center gap-1 text-muted-foreground">Máximo <input type="number" min={0} value={r.max} onChange={e => set(k, { max: e.target.value })} placeholder="sin" className="w-14 px-2 py-1 rounded border border-border font-mono text-center" disabled={!canEdit} data-product-mod-max={k} /></label>
                <label className="flex items-center gap-1" title="Se puede cambiar por opciones de los otros grupos intercambiables (cupo total)"><input type="checkbox" checked={r.pooled} onChange={e => set(k, { pooled: e.target.checked })} disabled={!canEdit} data-product-mod-pooled={k} /> Intercambiable</label>
              </div>
            </div>
          ))}
          {pooled.length > 1 && pool > 0 && <p className="text-[11px] text-emerald-800 bg-emerald-50 rounded-lg px-2 py-1.5" data-product-mod-pool={pool}>Cupo total: <b>{pool}</b> ({pooled.map(r => `${Number(r.included) || 0} ${gname(r.groupId).toLowerCase()}`).join(' + ')}). El cliente los reparte como quiera; lo que pase de {pool} se cobra.</p>}
          {canEdit && (
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setRows(rs => [...(rs || []), { groupId: 0, included: '1', max: '', pooled: true }])} className="text-xs font-semibold text-brand-primary flex items-center gap-1" data-product-mod-add><Plus size={12} /> Agregar grupo</button>
              <button type="button" onClick={save} disabled={busy} className="ml-auto px-4 py-2 rounded-xl bg-brand-button text-brand-on-button text-xs font-bold disabled:opacity-40" data-product-mod-save>Guardar opciones</button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default ModifiersTab;
