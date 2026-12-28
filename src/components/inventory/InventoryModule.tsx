import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Search, Upload, Trash2, PackagePlus, ClipboardCheck, AlertTriangle, ChefHat, TrendingUp, Download, X, Minus, Paperclip } from 'lucide-react';
import { toast } from 'sonner';
import { api, type PurchaseDoc, type SupplierInvoice } from '@/lib/api';
import { InvoiceUpload } from '@/components/common/InvoiceUpload';
import { useStore } from '@/store/useStore';
import { useSedeMenu, useSedeIngredients, useIngredientChoices, useProductSede } from '@/lib/sedeMenu';
import { formatPrice, getColombiaTodayStr } from '@/lib/format';
import { cn } from '@/lib/utils';
import { canDo } from '@/lib/permissions';
import { Modal, Chip, KpiCard, INPUT, LABEL, fmtDate } from '@/components/common/Primitives';
import { NiceSelect } from '@/components/ui/nice-select';
import { readSpreadsheet, readAllSheets, normHeader } from '@/lib/xlsxRead';
import { downloadXlsx } from '@/lib/xlsx';

export const UNITS: Array<[string, string]> = [['unid', 'unid.'], ['kg', 'kg'], ['g', 'g'], ['l', 'litro'], ['ml', 'ml'], ['lb', 'lb'], ['oz', 'oz']];
export const unitLabel = (u: string) => (UNITS.find(x => x[0] === u) || [u, u])[1];
/** Cantidad legible: hasta 3 decimales, con coma. */
export const fmtQty = (q: number) => (Math.round((q || 0) * 1000) / 1000).toLocaleString('es-CO', { maximumFractionDigits: 3 });
const NEW_CAT = '__nueva__';
const pct = (n: number) => `${(Math.round((n || 0) * 10) / 10).toLocaleString('es-CO')} %`;
/* Unidades de receta: la cantidad se escribe en la unidad cómoda (20 g, 30 ml) y se guarda en la unidad del ingrediente (kg, litro). */
const UNIT_FAMILY: Record<string, { fam: string; f: number }> = { g: { fam: 'masa', f: 1 }, kg: { fam: 'masa', f: 1000 }, lb: { fam: 'masa', f: 453.592 }, oz: { fam: 'masa', f: 28.3495 }, ml: { fam: 'vol', f: 1 }, l: { fam: 'vol', f: 1000 }, unid: { fam: 'unid', f: 1 } };
/** Unidades en que se puede escribir la receta de un ingrediente comprado en `base` */
export const recipeUnits = (base: string) => { const b = UNIT_FAMILY[base]; return b ? Object.keys(UNIT_FAMILY).filter(u => UNIT_FAMILY[u].fam === b.fam && (['g', 'kg', 'ml', 'l', 'unid'].includes(u) || u === base)) : [base]; };
/** Unidad por defecto en la receta: gramos si se compra por kilo, mililitros si se compra por litro */
export const defaultRecipeUnit = (base: string) => (base === 'kg' ? 'g' : base === 'l' ? 'ml' : base);
export const unitFactor = (unit: string, base: string) => (UNIT_FAMILY[unit] && UNIT_FAMILY[base] && UNIT_FAMILY[unit].fam === UNIT_FAMILY[base].fam ? UNIT_FAMILY[unit].f / UNIT_FAMILY[base].f : 1);
export const toBaseQty = (qty: number, unit: string, base: string) => qty * unitFactor(unit, base);
export const cleanNum = (n: number) => String(Math.round(n * 10000) / 10000);
/** "90 g" en vez de "0,09 kg" (cantidades de receta) */
export const prettyQty = (q: number, base: string) => { const u = Math.abs(q) < 1 ? defaultRecipeUnit(base) : base; return `${fmtQty(q / unitFactor(u, base))} ${unitLabel(u)}`; };
const fmtUnitCost = (v: number) => `$ ${(Math.round(v * 100) / 100).toLocaleString('es-CO', { maximumFractionDigits: v < 10 ? 2 : 0 })}`;
const marginClass = (m: number, hasCost = true) => !hasCost ? 'text-muted-foreground' : m < 30 ? 'text-red-700' : m < 55 ? 'text-amber-700' : 'text-emerald-700';
const KIND_LABEL: Record<string, string> = { compra: 'Compra', venta: 'Venta', devolucion: 'Devolución', ajuste: 'Ajuste', merma: 'Merma', conteo: 'Conteo', inicial: 'Stock inicial' };

/* ======================================================================
 * Ingredientes (como Fudo: categorías a la izquierda, lista, detalle con receta asociada)
 * ====================================================================== */
export const IngredientsTab = ({ showAll = false }: { showAll?: boolean }) => {
  const user = useStore(s => s.user);
  const canEdit = canDo(user, 'edit_menu');
  const [allList, setList] = useState<any[]>([]);
  // En otra sede (la heladería) solo sus ingredientes
  const { list } = useSedeIngredients(allList, showAll);
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  // Recién creada una preparación se abre su receta por tanda
  const [detailPrep, setDetailPrep] = useState(false);
  const [importing, setImporting] = useState(false);
  const load = () => api.getIngredients().then(setList).catch(e => toast.error(e.message));
  useEffect(() => { load(); }, []);
  const cats = useMemo(() => [...new Set(list.map(i => i.category))].sort(), [list]);
  const shown = list.filter(i => (!cat || i.category === cat) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  const exportXlsx = () => downloadXlsx(`ingredientes-${getColombiaTodayStr()}.xlsx`, [{ name: 'Ingredientes', headers: ['Nombre', 'Categoría', 'Unidad', 'Costo', 'Merma %', 'Stock', 'Mínimo'], rows: list.map(i => [i.name, i.category, i.unit, i.cost, i.wastePct, i.stock, i.minStock]) }]);
  return (
    <div className="grid md:grid-cols-[200px_1fr] gap-3" data-ingredients-tab>
      <aside className="bg-brand-surface text-brand-on-dark rounded-xl overflow-hidden h-max">
        <button onClick={() => setCat(null)} className={cn('w-full text-left px-4 py-2.5 text-sm font-semibold', !cat ? 'bg-orange-500 text-white' : 'hover:bg-white/10')}>Todas ({list.length})</button>
        {cats.map(c => <button key={c} onClick={() => setCat(c)} className={cn('w-full text-left px-4 py-2.5 text-sm uppercase', cat === c ? 'bg-orange-500 text-white' : 'hover:bg-white/10')}>{c} <span className="opacity-60">({list.filter(i => i.category === c).length})</span></button>)}
      </aside>
      <div className="space-y-3 min-w-0">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[200px]"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Filtrar por ingrediente" className={cn(INPUT, 'pl-8')} /></div>
          <button onClick={exportXlsx} className="px-3 py-2 rounded-lg border border-border bg-white text-xs font-semibold flex items-center gap-1.5"><Download size={13} /> Excel</button>
          {canEdit && <button onClick={() => setImporting(true)} className="px-3 py-2 rounded-lg border border-border bg-white text-xs font-semibold flex items-center gap-1.5" data-ing-import><Upload size={13} /> Importar</button>}
          {canEdit && <button onClick={() => setEdit({ prep: true })} className="px-3 py-2 rounded-lg border border-border bg-white text-xs font-semibold flex items-center gap-1.5" title="Algo que se prepara en la cocina con una receta por tanda: masas, bases, cremas, salsas" data-prep-new><ChefHat size={13} /> Nueva preparación</button>}
          {canEdit && <button onClick={() => setEdit({})} className="px-4 py-2 rounded-lg bg-brand-button text-brand-on-button text-xs font-bold flex items-center gap-1.5" data-ing-new><Plus size={14} /> Nuevo ingrediente</button>}
        </div>
        <div className="bg-card rounded-xl border border-border overflow-hidden">
          {shown.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">{list.length ? 'Ningún ingrediente coincide.' : 'Aún no hay ingredientes. Créalos uno por uno o impórtalos desde Excel (por ejemplo, la exportación de Fudo).'}</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="bg-brand-card text-xs text-muted-foreground"><tr><th className="text-left px-4 py-2.5">Nombre</th><th className="text-left px-3 py-2.5">Unidad</th><th className="text-right px-3 py-2.5">Merma</th><th className="text-right px-3 py-2.5">Costo</th><th className="text-right px-3 py-2.5">Stock</th><th className="text-right px-4 py-2.5">Usado en</th></tr></thead>
              <tbody>{shown.map(i => (
                <tr key={i.id} onClick={() => setDetail(i.id)} className="border-t border-border hover:bg-brand-card/50 cursor-pointer" data-ing-row={i.name}>
                  <td className="px-4 py-2.5 font-semibold uppercase text-brand-dark">{i.name}{i.isPrep && <span className="ml-1.5 align-middle text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold normal-case" data-ing-prep>Preparación</span>}</td>
                  <td className="px-3 py-2.5">{unitLabel(i.unit)}</td>
                  <td className="px-3 py-2.5 text-right">{i.wastePct ? `${i.wastePct} %` : '-'}</td>
                  <td className="px-3 py-2.5 text-right">{formatPrice(i.cost)}</td>
                  <td className={cn('px-3 py-2.5 text-right font-semibold', i.trackStock && i.low ? 'text-red-700' : '')}>{i.trackStock ? `${fmtQty(i.stock)} ${unitLabel(i.unit)}` : i.isPrep ? <span className="text-[11px] font-normal text-muted-foreground">de sus ingredientes</span> : '—'}{i.trackStock && i.low && <AlertTriangle size={12} className="inline ml-1" />}</td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground">{i.usedIn} prod.{i.usedInPreps ? ` · ${i.usedInPreps} prep.` : ''}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      </div>
      {edit && <IngredientForm ingredient={edit.id ? edit : null} prep={Boolean(edit.prep)} categories={cats} onClose={() => setEdit(null)} onSaved={r => { const newPrep = edit.prep && r && r.id; setEdit(null); load(); if (newPrep) { setDetailPrep(true); setDetail(r.id); } }} />}
      {detail && <IngredientDetail id={detail} startPrep={detailPrep} categories={cats} onClose={() => { setDetail(null); setDetailPrep(false); load(); }} />}
      {importing && <ImportIngredients onClose={() => setImporting(false)} onDone={() => { setImporting(false); load(); }} />}
    </div>
  );
};

/** "Ver también los de otras sedes" en las listas de ingredientes de recetas, preparaciones y compras. */
export const AllSedesToggle = ({ checked, onChange, count }: { checked: boolean; onChange: (v: boolean) => void; count: number }) => (
  <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer" data-ing-all-sedes>
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /> Ver también los de otras sedes ({count})
  </label>
);

const IngredientForm = ({ ingredient, categories, prep = false, branchId, onClose, onSaved }: { ingredient: any | null; categories: string[]; prep?: boolean; branchId?: number; onClose: () => void; onSaved: (i: any) => void }) => {
  const [suppliers, setSuppliers] = useState<any[]>([]);
  // Preparación: su costo sale de la receta y no lleva stock propio (se descuentan sus ingredientes)
  const isPrep = prep || Boolean(ingredient?.isPrep);
  const [f, setF] = useState<any>(ingredient ? { ...ingredient, cost: String(ingredient.cost), wastePct: String(ingredient.wastePct || ''), minStock: String(ingredient.minStock || '') } : { name: '', category: '', unit: prep ? 'kg' : 'unid', cost: '', wastePct: '', stock: '', minStock: '', trackStock: !prep, supplierId: 0 });
  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));
  // Categoría: lista desplegable con las que ya existen (antes era un campo de texto que venía lleno con la primera
  // y solo sugería esa) y la opción de crear una nueva
  const cats = useMemo(() => [...new Set(categories.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [categories]);
  const [newCat, setNewCat] = useState(() => cats.length === 0 || Boolean(ingredient?.category && !cats.includes(ingredient.category)));
  useEffect(() => { api.getSuppliers().then(setSuppliers).catch(() => {}); }, []);
  const save = async () => {
    try {
      const body = { ...f, cost: Number(f.cost) || 0, wastePct: Number(f.wastePct) || 0, minStock: Number(f.minStock) || 0, stock: Number(f.stock) || 0, supplierId: Number(f.supplierId) || null };
      // branchId: creado desde la receta de un producto, queda en la sede de ese producto
      const r = ingredient ? await api.updateIngredient(ingredient.id, body) : await api.addIngredient(branchId ? { ...body, branchId } : body);
      toast.success(ingredient ? 'Ingrediente actualizado' : 'Ingrediente creado'); onSaved(r);
    } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Modal title={ingredient ? `Editar ${ingredient.name}` : prep ? 'Nueva preparación' : 'Nuevo ingrediente'} onClose={onClose}>
      {prep && !ingredient && <p className="text-xs text-muted-foreground -mt-1">Algo que se hace en la cocina con una receta por tanda (masas, bases, cremas, salsas). Después de guardarla escribes su receta y cuánto rinde; su costo sale solo y, al vender, se descuentan sus ingredientes.</p>}
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><label className={LABEL}>Nombre *</label><input value={f.name} onChange={e => set({ name: e.target.value })} placeholder={isPrep ? 'Ej. Masa de churros' : 'Ej. Pan brioche grande'} className={INPUT} data-ing-name /></div>
        <div>
          <label className={LABEL}>Categoría *</label>
          {newCat
            ? <div className="flex gap-1"><input autoFocus value={f.category} onChange={e => set({ category: e.target.value })} placeholder="Nueva categoría (ej. Frutas)" className={INPUT} data-ing-category />{cats.length > 0 && <button type="button" onClick={() => { setNewCat(false); set({ category: '' }); }} className="px-2 text-xs text-muted-foreground hover:text-brand-dark" title="Escoger una categoría que ya existe" data-ing-category-list><X size={14} /></button>}</div>
            : <NiceSelect value={f.category} onChange={e => { if (e.target.value === NEW_CAT) { setNewCat(true); set({ category: '' }); } else set({ category: e.target.value }); }} className={INPUT} data-ing-category-select>
                <option value="">Escoge una categoría</option>
                {cats.map(c => <option key={c} value={c}>{c}</option>)}
                <option value={NEW_CAT}>+ Crear categoría nueva</option>
              </NiceSelect>}
        </div>
        <div><label className={LABEL}>Unidad *</label><NiceSelect value={f.unit} onChange={e => set({ unit: e.target.value })} className={INPUT}>{UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NiceSelect></div>
        {isPrep
          ? <div><label className={LABEL}>Costo por {unitLabel(f.unit)}</label><p className="text-xs text-muted-foreground pt-2">Sale de su receta</p></div>
          : <div><label className={LABEL}>Costo por {unitLabel(f.unit)}</label><input type="number" min={0} value={f.cost} onChange={e => set({ cost: e.target.value })} placeholder="2000" className={cn(INPUT, 'font-mono')} data-ing-cost /></div>}
        <div><label className={LABEL}>Merma %</label><input type="number" min={0} max={90} value={f.wastePct} onChange={e => set({ wastePct: e.target.value })} placeholder="0" className={cn(INPUT, 'font-mono')} /></div>
        {isPrep && !f.trackStock ? <p className="col-span-2 text-[11px] text-muted-foreground border-t border-border pt-2">No lleva stock propio: al vender un producto que la usa se descuentan sus ingredientes.</p> : <>
        <div className="col-span-2 border-t border-border pt-2"><p className="text-xs font-bold text-brand-dark">Control de stock</p></div>
        <label className="col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={f.trackStock} onChange={e => set({ trackStock: e.target.checked })} /> Controlar stock (se descuenta con cada venta)</label>
        {!ingredient && f.trackStock && <div><label className={LABEL}>Stock inicial ({unitLabel(f.unit)})</label><input type="number" min={0} value={f.stock} onChange={e => set({ stock: e.target.value })} className={cn(INPUT, 'font-mono')} data-ing-stock /></div>}
        {f.trackStock && <div><label className={LABEL}>Avisar cuando quede menos de</label><input type="number" min={0} value={f.minStock} onChange={e => set({ minStock: e.target.value })} className={cn(INPUT, 'font-mono')} /></div>}
        </>}
        {!isPrep && <div className="col-span-2"><label className={LABEL}>Proveedor</label><NiceSelect value={String(f.supplierId || 0)} onChange={e => set({ supplierId: Number(e.target.value) })} className={INPUT}><option value="0">Sin proveedor</option>{suppliers.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}</NiceSelect></div>}
      </div>
      {!isPrep && Number(f.wastePct) > 0 && Number(f.cost) > 0 && <p className="text-[11px] text-muted-foreground">Con {f.wastePct} % de merma, el costo real por {unitLabel(f.unit)} es {formatPrice(Math.round(Number(f.cost) * (1 + Number(f.wastePct) / 100)))}.</p>}
      <button onClick={save} disabled={!f.name.trim() || !String(f.category).trim()} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-ing-save>Guardar</button>
      {(!f.name.trim() || !String(f.category).trim()) && <p className="text-[11px] text-center text-muted-foreground -mt-1" data-ing-missing>Para guardar falta {!f.name.trim() ? 'el nombre' : 'escoger la categoría (o crear una nueva al final de la lista)'}.</p>}
    </Modal>
  );
};

const IngredientDetail = ({ id, categories, startPrep = false, onClose }: { id: number; categories: string[]; startPrep?: boolean; onClose: () => void }) => {
  const user = useStore(s => s.user);
  const canEdit = canDo(user, 'edit_menu');
  const [d, setD] = useState<any>(null);
  const [edit, setEdit] = useState(false);
  const [prep, setPrep] = useState(startPrep && canEdit);
  const [mv, setMv] = useState<null | 'compra' | 'merma' | 'ajuste'>(null);
  const load = () => api.getIngredient(id).then(setD).catch(e => toast.error(e.message));
  useEffect(() => { load(); }, [id]);
  if (!d) return <Modal title="Ingrediente" onClose={onClose}><p className="text-xs text-muted-foreground">Cargando…</p></Modal>;
  const i = d.ingredient;
  const remove = async () => { if (!window.confirm(`¿Eliminar ${i.name}?`)) return; try { await api.deleteIngredient(i.id); toast.success('Ingrediente eliminado'); onClose(); } catch (e: any) { toast.error(e.message); } };
  return (
    <Modal title={`Ingrediente: ${i.name}`} onClose={onClose} wide>
      <div className="grid sm:grid-cols-4 gap-2" data-ing-detail>
        <KpiCard label="Costo" value={`${formatPrice(i.cost)} / ${unitLabel(i.unit)}`} sub={i.isPrep ? `según su receta${i.wastePct ? ` · merma ${i.wastePct} %` : ''}` : i.wastePct ? `Merma ${i.wastePct} %` : undefined} />
        <KpiCard label="Stock" value={i.trackStock ? `${fmtQty(i.stock)} ${unitLabel(i.unit)}` : i.isPrep ? 'De sus ingredientes' : 'Sin control'} className={i.low ? 'bg-red-50 border-red-200' : ''} sub={i.trackStock && i.minStock ? `Mínimo ${fmtQty(i.minStock)}` : i.isPrep && !i.trackStock ? 'se descuentan al vender' : undefined} />
        <KpiCard label="Valor en inventario" value={i.trackStock ? formatPrice(Math.round(Math.max(0, i.stock) * i.cost)) : '—'} />
        <KpiCard label="Categoría" value={i.category} sub={i.supplierName || undefined} />
      </div>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          {i.isPrep && !i.trackStock ? <button onClick={() => setPrep(true)} className="px-3 py-2 rounded-lg bg-brand-button text-brand-on-button text-xs font-bold flex items-center gap-1.5" data-prep-edit><ChefHat size={13} /> Editar receta por tanda</button> : <>
          <button onClick={() => setMv('compra')} className="px-3 py-2 rounded-lg bg-brand-button text-brand-on-button text-xs font-bold flex items-center gap-1.5" data-ing-purchase><PackagePlus size={13} /> Ingresar compra</button>
          <button onClick={() => setMv('merma')} className="px-3 py-2 rounded-lg border border-border text-xs font-semibold flex items-center gap-1.5"><Minus size={13} /> Registrar merma</button>
          <button onClick={() => setMv('ajuste')} className="px-3 py-2 rounded-lg border border-border text-xs font-semibold">Ajustar</button></>}
          <button onClick={() => setEdit(true)} className="px-3 py-2 rounded-lg border border-border text-xs font-semibold">Editar datos</button>
          <button onClick={remove} className="ml-auto px-3 py-2 rounded-lg border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-1"><Trash2 size={12} /> Eliminar</button>
        </div>
      )}
      {d.components?.items?.length > 0 ? (
        <div className="border border-border rounded-xl overflow-hidden" data-ing-components>
          <div className="px-3 py-2 bg-brand-card flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase">{i.isPrep ? `Receta por tanda · rinde ${prettyQty(i.batchYield, i.unit)}` : 'Receta del ingrediente (elaboración)'}</p>
            {canEdit && !(i.isPrep && !i.trackStock) && <button onClick={() => setPrep(true)} className="text-xs font-semibold text-brand-primary" data-prep-edit>Editar receta</button>}
          </div>
          {d.components.items.map((c: any) => (
            <div key={c.id} className="flex justify-between px-3 py-1.5 text-xs border-t border-border"><span className="uppercase">{c.name}{c.isPrep ? <span className="ml-1 normal-case text-[10px] text-amber-800">(preparación)</span> : null}</span><span>{prettyQty(c.quantity, c.unit)} · <b>{c.cost > 0 ? formatPrice(c.lineCost) : <span className="text-amber-700 font-semibold">sin precio</span>}</b></span></div>
          ))}
          {i.isPrep
            ? <p className="px-3 py-2 text-xs border-t border-border" data-prep-cost>Costo de la tanda <b>{formatPrice(d.components.batchCost)}</b> · por {unitLabel(i.unit)} <b>{formatPrice(d.components.cost)}</b>{defaultRecipeUnit(i.unit) !== i.unit ? <> · por {unitLabel(defaultRecipeUnit(i.unit))} <b>{fmtUnitCost(i.cost / unitFactor(i.unit, defaultRecipeUnit(i.unit)))}</b></> : null}{d.components.items.some((c: any) => !(c.cost > 0)) ? <span className="block text-amber-700 mt-0.5">Hay ingredientes sin precio: el costo se completa cuando ingreses sus compras.</span> : null}</p>
            : <p className="px-3 py-2 text-xs border-t border-border">Costo según la receta: <b>{formatPrice(d.components.cost)}</b> por {unitLabel(i.unit)} · costo registrado <b>{formatPrice(i.cost)}</b>{Math.abs(d.components.cost - i.cost) > 1 && canEdit ? <button onClick={async () => { try { await api.updateIngredient(i.id, { cost: d.components.cost }); toast.success('Costo actualizado'); load(); } catch (e: any) { toast.error(e.message); } }} className="ml-2 text-brand-primary font-semibold underline">usar el de la receta</button> : null}</p>}
        </div>
      ) : canEdit && <button onClick={() => setPrep(true)} className="text-xs font-semibold text-brand-primary text-left" data-prep-start>¿Se prepara en la cocina (masa, base, crema, salsa)? Escribe su receta por tanda</button>}
      {d.usedInIngredients?.length > 0 && <p className="text-[11px] text-muted-foreground">También se usa para elaborar: {d.usedInIngredients.map((u: any) => `${u.name} (${prettyQty(u.quantity, i.unit)})`).join(' · ')}</p>}
      <div className="grid md:grid-cols-2 gap-3">
        <div className="border border-border rounded-xl overflow-hidden">
          <p className="px-3 py-2 bg-brand-card text-xs font-bold uppercase">Productos asociados ({d.products.length})</p>
          {d.products.length === 0 ? <p className="p-3 text-xs text-muted-foreground">Ningún producto lo usa todavía. Agrégalo en la receta de un producto (pestaña Recetas y costos).</p> : d.products.map((p: any) => (
            <div key={p.id} className="flex justify-between px-3 py-1.5 text-xs border-t border-border"><span className="uppercase">{p.name}</span><span className="font-semibold">{prettyQty(p.quantity, i.unit)}</span></div>
          ))}
        </div>
        <div className="border border-border rounded-xl overflow-hidden">
          <p className="px-3 py-2 bg-brand-card text-xs font-bold uppercase">Movimientos</p>
          <div className="max-h-72 overflow-y-auto">
            {d.movements.length === 0 ? <p className="p-3 text-xs text-muted-foreground">Sin movimientos.</p> : d.movements.map((m: any) => (
              <div key={m.id} className="flex justify-between gap-2 px-3 py-1.5 text-xs border-t border-border">
                <span><b>{KIND_LABEL[m.kind] || m.kind}</b> · {fmtDate(m.date)}{m.orderId ? ` · venta #${m.orderId}` : ''}{m.supplierName ? ` · ${m.supplierName}` : ''}{m.notes ? ` · ${m.notes}` : ''}{m.docId ? <button type="button" onClick={e => { e.stopPropagation(); api.openPurchaseDoc(m.docId).catch(err => toast.error(err.message)); }} className="ml-1.5 inline-flex items-center gap-0.5 text-brand-primary font-semibold" data-mov-doc><Paperclip size={11} /> factura</button> : null}</span>
                <span className={cn('font-semibold whitespace-nowrap', m.quantity < 0 ? 'text-red-700' : 'text-emerald-700')}>{m.quantity > 0 ? '+' : ''}{fmtQty(m.quantity)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {edit && <IngredientForm ingredient={i} categories={categories} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); }} />}
      {prep && <PrepEditor ingredient={i} components={d.components} onClose={() => setPrep(false)} onSaved={() => { setPrep(false); load(); }} />}
      {mv === 'compra' && <PurchaseModal preset={i} onClose={() => setMv(null)} onSaved={() => { setMv(null); load(); }} />}
      {(mv === 'merma' || mv === 'ajuste') && <AdjustModal ingredient={i} kind={mv} onClose={() => setMv(null)} onSaved={() => { setMv(null); load(); }} />}
    </Modal>
  );
};

/**
 * Receta por tanda de una preparación (ej. masa de churros): lo que lleva UNA tanda, tal como la hacen, y cuánto sale.
 * El costo por gramo sale solo y, al vender un producto que la usa, se descuentan estos ingredientes en proporción.
 */
const PrepEditor = ({ ingredient, components, onClose, onSaved }: { ingredient: any; components: any; onClose: () => void; onSaved: () => void }) => {
  const [ings, setIngs] = useState<any[]>([]);
  useEffect(() => { api.getIngredients().then(setIngs).catch(() => {}); }, []);
  const base = ingredient.unit || 'kg';
  const yUnits = recipeUnits(base);
  const [yUnit, setYUnit] = useState(defaultRecipeUnit(base));
  const [yQty, setYQty] = useState(() => (components?.batchYield ? cleanNum(components.batchYield / unitFactor(defaultRecipeUnit(base), base)) : ''));
  const toLine = (c: any) => { const u = defaultRecipeUnit(c.unit || 'unid'); return { ingredientId: c.componentId, quantity: cleanNum(Number(c.quantity) / unitFactor(u, c.unit || u)), unit: u }; };
  const [items, setItems] = useState<Array<{ ingredientId: number; quantity: string; unit: string }>>(() => (components?.items || []).map(toLine));
  const [busy, setBusy] = useState(false);
  // Solo los ingredientes de la sede de la preparación (la de la heladería no ofrece los del restaurante)
  const [allSedes, setAllSedes] = useState(false);
  const choices = useIngredientChoices(ings, Number(ingredient.branchId) || 1, items.map(l => l.ingredientId), allSedes);
  const setItem = (k: number, p: any) => setItems(xs => xs.map((x, i) => (i === k ? { ...x, ...p } : x)));
  const baseQty = (l: { ingredientId: number; quantity: string; unit: string }) => { const i = ings.find(x => x.id === l.ingredientId); return i ? toBaseQty(Number(l.quantity || 0), l.unit || i.unit, i.unit) : 0; };
  const lineCost = (l: { ingredientId: number; quantity: string; unit: string }) => { const i = ings.find(x => x.id === l.ingredientId); return i ? baseQty(l) * i.cost * (1 + (i.wastePct || 0) / 100) : 0; };
  const ingGroups = useMemo(() => {
    const byCat = new Map<string, any[]>();
    [...choices.list].filter(i => i.id !== ingredient.id).sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })).forEach(i => { const c = i.category || 'Sin categoría'; byCat.set(c, [...(byCat.get(c) || []), i]); });
    return [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es', { sensitivity: 'base' }));
  }, [choices.list, ingredient.id]);
  const pick = (k: number, id: number) => { const i = ings.find(x => x.id === id); setItem(k, { ingredientId: id, unit: defaultRecipeUnit(i?.unit || 'unid'), quantity: '' }); };
  const batchCost = items.reduce((a, l) => a + lineCost(l), 0);
  const yieldBase = toBaseQty(Number(yQty) || 0, yUnit, base);
  const small = defaultRecipeUnit(base);
  const missing = items.filter(l => l.ingredientId && !(ings.find(x => x.id === l.ingredientId)?.cost > 0)).length;
  const save = async () => {
    setBusy(true);
    try {
      await api.savePreparation(ingredient.id, Math.round(yieldBase * 1e6) / 1e6, items.filter(i => i.ingredientId && Number(i.quantity) > 0).map(i => ({ componentId: i.ingredientId, quantity: Math.round(baseQty(i) * 1e6) / 1e6 })));
      toast.success('Receta guardada'); onSaved();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Modal title={`Receta por tanda · ${ingredient.name}`} onClose={onClose} wide>
      <p className="text-xs text-muted-foreground -mt-1">Escribe lo que lleva <b>una tanda</b>, tal como la preparan, y cuánto sale. El costo sale solo del precio de cada ingrediente y, al vender un producto que la usa, se descuentan estos ingredientes en proporción.</p>
      <div className="border border-border rounded-xl overflow-hidden" data-prep-editor>
        <div className="grid grid-cols-[1fr_150px_80px_28px] gap-2 px-3 py-2 bg-brand-card text-[11px] font-bold text-muted-foreground uppercase"><span>Ingrediente</span><span>Cantidad por tanda</span><span className="text-right">Costo</span><span /></div>
        {items.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">Agrega los ingredientes de la tanda: por ejemplo 250 g de harina, 4 huevos, 500 ml de leche.</p>}
        {items.map((l, k) => {
          const ing = ings.find(x => x.id === l.ingredientId);
          const units = ing ? recipeUnits(ing.unit) : [];
          const sm = ing ? defaultRecipeUnit(ing.unit) : '';
          return (
            <div key={k} className="grid grid-cols-[1fr_150px_80px_28px] gap-2 px-3 py-1.5 items-center border-t border-border" data-prep-line={k}>
              <div className="min-w-0">
                <NiceSelect value={String(l.ingredientId || 0)} onChange={e => pick(k, Number(e.target.value))} className="text-xs py-1.5 w-full" data-prep-ing={k}>
                  <option value="0">Elige ingrediente…</option>
                  {ingGroups.map(([c, list]) => <optgroup key={c} label={c}>{list.map(i => <option key={i.id} value={String(i.id)}>{i.name}</option>)}</optgroup>)}
                </NiceSelect>
                {ing && <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{ing.cost > 0 ? <>{formatPrice(ing.cost)} por {unitLabel(ing.unit)}{sm !== ing.unit ? ` · ${fmtUnitCost(ing.cost / unitFactor(ing.unit, sm))} por ${unitLabel(sm)}` : ''}</> : <span className="text-amber-700 font-semibold">Sin precio todavía: sale al ingresar su compra</span>}</p>}
              </div>
              <div className="flex items-center gap-1">
                <input type="number" min={0} step="any" value={l.quantity} placeholder={sm === 'g' ? 'gramos' : sm === 'ml' ? 'ml' : 'cantidad'} onChange={e => setItem(k, { quantity: e.target.value })} className="w-full min-w-0 px-2 py-1.5 rounded border border-border text-xs font-mono" data-prep-qty={k} />
                {units.length > 1
                  ? <select value={l.unit} onChange={e => { const u = e.target.value; const q = Number(l.quantity); setItem(k, { unit: u, quantity: l.quantity === '' || !ing ? l.quantity : cleanNum(q * unitFactor(l.unit, ing.unit) / unitFactor(u, ing.unit)) }); }} className="px-1 py-1.5 rounded border border-border text-[11px] bg-white">{units.map(u => <option key={u} value={u}>{unitLabel(u)}</option>)}</select>
                  : <span className="text-[10px] text-muted-foreground w-8">{ing ? unitLabel(ing.unit) : ''}</span>}
              </div>
              <span className="text-right text-xs font-semibold">{formatPrice(Math.round(lineCost(l)))}</span>
              <button onClick={() => setItems(xs => xs.filter((_, i) => i !== k))} className="text-muted-foreground hover:text-red-600" title="Quitar"><X size={14} /></button>
            </div>
          );
        })}
        <div className="px-3 py-2 border-t border-border flex flex-wrap items-center gap-3"><button onClick={() => setItems(xs => [...xs, { ingredientId: 0, quantity: '', unit: '' }])} className="text-xs font-semibold text-brand-primary flex items-center gap-1" data-prep-add><Plus size={12} /> Agregar ingrediente</button>
          {choices.others > 0 && <AllSedesToggle checked={allSedes} onChange={setAllSedes} count={choices.others} />}</div>
      </div>
      <div className="grid sm:grid-cols-3 gap-2 items-end">
        <div><label className={LABEL}>Una tanda rinde *</label>
          <div className="flex gap-1"><input type="number" min={0} step="any" value={yQty} onChange={e => setYQty(e.target.value)} placeholder={small === 'g' ? 'Ej. 865' : 'cantidad'} className={cn(INPUT, 'font-mono')} data-prep-yield />
            {yUnits.length > 1 && <select value={yUnit} onChange={e => { const u = e.target.value; setYQty(q => (q === '' ? q : cleanNum(Number(q) * unitFactor(yUnit, base) / unitFactor(u, base)))); setYUnit(u); }} className="px-1 rounded-lg border border-border text-xs bg-white">{yUnits.map(u => <option key={u} value={u}>{unitLabel(u)}</option>)}</select>}</div>
        </div>
        <KpiCard label="Costo de la tanda" value={formatPrice(Math.round(batchCost))} sub={missing ? `${missing} sin precio` : undefined} />
        {/* Costo por g = costo por kg × (1 g en kg) */}
        <div data-prep-unit-cost><KpiCard label={`Costo por ${unitLabel(small)}`} value={yieldBase > 0 ? fmtUnitCost((batchCost / yieldBase) * unitFactor(small, base)) : '—'} sub={yieldBase > 0 && small !== base ? `${formatPrice(Math.round(batchCost / yieldBase))} por ${unitLabel(base)}` : undefined} /></div>
      </div>
      <p className="text-[11px] text-muted-foreground">Ejemplo: si una tanda de masa rinde 865 g y un producto lleva 50 g, cada venta descuenta 50/865 de cada ingrediente de la tanda. Una preparación puede llevar otra (por ejemplo, fresas con crema lleva la crema base).</p>
      <button onClick={save} disabled={busy || (items.some(i => i.ingredientId && Number(i.quantity) > 0) && !(yieldBase > 0))} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-prep-save><ChefHat size={14} className="inline mr-1" /> Guardar receta</button>
    </Modal>
  );
};

const ImportIngredients = ({ onClose, onDone }: { onClose: () => void; onDone: () => void }) => {
  const [rows, setRows] = useState<any[] | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [components, setComponents] = useState<any[]>([]);
  const COLS: Record<string, string[]> = { name: ['nombre', 'ingrediente', 'name'], category: ['categoria', 'category'], unit: ['unidad', 'unit'], cost: ['costo', 'cost', 'precio'], wastePct: ['merma', 'mermapct', 'merma%'], stock: ['stock', 'cantidad', 'existencia'], trackStock: ['controldestock', 'controlarstock', 'controlstock'] };
  const pick = async (file?: File | null) => {
    if (!file) return;
    try {
      const table = await readSpreadsheet(file);
      const head = (table[0] || []).map(h => normHeader(h));
      const idx: Record<string, number> = {};
      for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex(h => names.includes(h));
      if (idx.name < 0) { toast.error('No encontré la columna "Nombre"'); return; }
      const parsed = table.slice(1).filter(r => r.some(c => String(c || '').trim())).map(r => {
        const o: any = {}; for (const k of Object.keys(COLS)) if (idx[k] >= 0) o[k] = String(r[idx[k]] ?? '').trim();
        if (o.cost) o.cost = o.cost.replace(/[$\s.]/g, '').replace(',', '.');
        if (o.wastePct) o.wastePct = o.wastePct.replace(/[%\s-]/g, '').replace(',', '.');
        return o;
      });
      // Segunda hoja (exportación de Fudo): Ingrediente · Subingrediente · Cantidad
      let comps: any[] = [];
      try {
        const sheets = await readAllSheets(file);
        const sub = sheets.find(t => (t[0] || []).map(h => normHeader(h)).includes('subingrediente'));
        if (sub) { const h = sub[0].map(x => normHeader(x)); const a = h.indexOf('ingrediente'), b = h.indexOf('subingrediente'), q = h.indexOf('cantidad'); comps = sub.slice(1).filter(r => r[a] && r[b]).map(r => ({ ingredient: r[a], component: r[b], quantity: String(r[q] ?? '').replace(',', '.') })); }
      } catch { /* sin hoja de sub-recetas */ }
      setComponents(comps);
      setRows(parsed);
      setPreview(await api.importIngredients(parsed, true, comps));
    } catch (e: any) { toast.error(e.message || 'No se pudo leer el archivo'); }
  };
  const go = async () => {
    if (!rows) return; setBusy(true);
    try { const r = await api.importIngredients(rows, false, components); toast.success(`${r.created} creados · ${r.updated} actualizados${r.components ? ` · ${r.components} sub-recetas` : ''}`); onDone(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Modal title="Importar ingredientes desde Excel" onClose={onClose} wide>
      <p className="text-xs text-muted-foreground">Columnas: <b>Nombre</b>, Categoría, Unidad (unid, kg, g, l, ml), Costo, Merma y Stock. Sirve el archivo que exporta Fudo en Ingredientes. Si el ingrediente ya existe, se actualiza su costo.</p>
      <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={e => pick(e.target.files?.[0])} />
      <button onClick={() => fileRef.current?.click()} className="px-4 py-2 rounded-lg border border-border text-xs font-semibold flex items-center gap-1.5"><Upload size={13} /> Elegir archivo</button>
      {preview && (
        <>
          <div className="max-h-72 overflow-y-auto border border-border rounded-lg"><table className="w-full text-xs">
            <thead className="bg-brand-card"><tr><th className="text-left px-2 py-1.5">Nombre</th><th className="text-left px-2">Categoría</th><th className="text-left px-2">Unidad</th><th className="text-right px-2">Costo</th><th className="text-left px-2">Acción</th></tr></thead>
            <tbody>{preview.preview.map((r: any, k: number) => <tr key={k} className="border-t border-border"><td className="px-2 py-1">{r.name}</td><td className="px-2">{r.category}</td><td className="px-2">{r.unit}</td><td className="px-2 text-right">{formatPrice(r.cost)}</td><td className="px-2">{r.action}</td></tr>)}</tbody>
          </table></div>
          {preview.skipped.length > 0 && <p className="text-[11px] text-amber-700">Se omiten {preview.skipped.length} fila(s) sin nombre.</p>}
          {preview.ignoredStock?.length > 0 && <p className="text-[11px] text-amber-700">Stock no confiable, queda en 0 para hacer conteo: {preview.ignoredStock.map((s: any) => `${s.name} (${s.stock})`).join(', ')}</p>}
          {components.length > 0 && <p className="text-[11px] text-muted-foreground">También se cargan {preview.components} sub-receta(s) de ingredientes elaborados{preview.componentErrors?.length ? ` (${preview.componentErrors.length} sin coincidencia)` : ''}.</p>}
          <button onClick={go} disabled={busy} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">Importar {preview.preview.length} ingrediente(s)</button>
        </>
      )}
    </Modal>
  );
};

/* ======================================================================
 * Compras, mermas, ajustes y conteos
 * ====================================================================== */
/** Unidades de la factura electrónica (códigos UN/ECE que usa la DIAN). */
const UNIT_CODES: Record<string, string> = { '94': 'unid.', NIU: 'unid.', EA: 'unid.', H87: 'unid.', KGM: 'kg', GRM: 'g', LTR: 'l', MLT: 'ml', LBR: 'lb', BX: 'caja', PK: 'paquete', BG: 'bolsa', DZN: 'docena' };

export const PurchaseModal = ({ preset, onClose, onSaved }: { preset?: any; onClose: () => void; onSaved: () => void }) => {
  const currentShift = useStore(s => s.currentShift);
  const refreshCurrentShift = useStore(s => s.refreshCurrentShift);
  // La compra también es un egreso: se registra en Finanzas → Gastos (caja, cuentas por pagar y contabilidad)
  const [withExpense, setWithExpense] = useState(true);
  const [cats, setCats] = useState<any[]>([]);
  const [categoryId, setCategoryId] = useState(0);
  const [pay, setPay] = useState<'cash_register' | 'cash' | 'transfer' | 'card' | 'credit'>('transfer');
  const [ings, setIngs] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState(preset?.supplierId || 0);
  const [date, setDate] = useState(getColombiaTodayStr());
  const [notes, setNotes] = useState('');
  const [updateCost, setUpdateCost] = useState(true);
  const [lines, setLines] = useState<any[]>([{ ingredientId: preset?.id || 0, quantity: '', totalCost: '' }]);
  const [busy, setBusy] = useState(false);
  // En otra sede (la heladería) la lista ofrece solo sus ingredientes; en la principal, todos (como Inventario)
  const branchId = useStore(s => s.branchId) || 1;
  const [allSedes, setAllSedes] = useState(false);
  const choices = useIngredientChoices(ings, branchId, lines.map(l => Number(l.ingredientId) || 0), allSedes || branchId === 1);
  // Factura adjunta; si es la electrónica, sus datos leídos llenan proveedor, fecha, número y líneas
  const [doc, setDoc] = useState<PurchaseDoc | null>(null);
  const [invoice, setInvoice] = useState<SupplierInvoice | null>(null);
  const isAdmin = useStore(s => s.user?.role === 'admin');
  const onInvoice = (d: PurchaseDoc | null, inv: SupplierInvoice | null) => {
    setDoc(d); setInvoice(inv);
    if (!inv) return;
    setSupplierId(inv.supplier.id || 0);
    if (inv.issueDate) setDate(inv.issueDate);
    if (inv.number) setNotes(inv.number);
    if (inv.lines.length) setLines(inv.lines.map(l => ({
      ingredientId: l.suggestion?.ingredientId || 0,
      quantity: l.suggestion ? String(Math.round(l.quantity * l.suggestion.factor * 1000) / 1000) : '',
      totalCost: String(l.total), src: l, unsure: l.suggestion ? (!l.suggestion.remembered && !l.suggestion.unitSure) : true,
    })));
  };
  useEffect(() => {
    api.getIngredients().then(setIngs).catch(() => {}); api.getSuppliers().then(setSuppliers).catch(() => {});
    api.getExpenseCategories().then(cs => { const list = cs.filter((c: any) => c.kind !== 'payroll' && c.systemKey !== 'lines'); setCats(list); const mp = list.find((c: any) => c.plGroup === 'cost' || /materia|insumo/i.test(c.name)); setCategoryId((mp || list[0] || { id: 0 }).id); }).catch(() => {});
  }, []);
  const setLine = (k: number, p: any) => setLines(ls => ls.map((l, i) => (i === k ? { ...l, ...p } : l)));
  const valid = lines.filter(l => l.ingredientId && Number(l.quantity) > 0);
  const total = valid.reduce((a, l) => a + (Number(l.totalCost) || 0), 0);
  const outside = invoice ? lines.filter(l => l.src && !(l.ingredientId && Number(l.quantity) > 0)) : [];
  const newSupplier = invoice && !invoice.supplier.id && invoice.supplier.name ? invoice.supplier : null;
  const save = async () => {
    // Una compra fuera de lo normal (p. ej. escribir el stock negativo como cantidad) pide confirmación: cada compra crea un gasto
    const estimated = valid.reduce((a, l) => a + (Number(l.totalCost) || (Number(l.quantity) || 0) * (Number(ings.find(i => i.id === Number(l.ingredientId))?.cost) || 0)), 0);
    if (estimated > 10_000_000 && !confirm(`Esta compra suma ${formatPrice(Math.round(estimated))}. ¿Es correcto?

Revisa las cantidades: si solo quieres corregir el stock, usa "Ajustar" en el ingrediente (no crea un gasto).`)) return;
    setBusy(true);
    try {
      // Proveedor de la factura electrónica que aún no está creado
      let supId = supplierId;
      if (!supId && newSupplier && isAdmin) {
        try { const s = await api.addSupplier({ name: newSupplier.name, legalName: newSupplier.name, nit: newSupplier.nit, dv: newSupplier.dv, docType: 'NIT' }); supId = s.id; setSupplierId(s.id); }
        catch (e: any) { toast.error(`No se pudo crear el proveedor: ${e.message}`); }
      }
      const r = await api.addPurchase({
        supplierId: supId || null, date, notes, updateCost, docId: doc?.id, supplierNit: invoice?.supplier.nit || undefined,
        lines: valid.map(l => ({ ingredientId: Number(l.ingredientId), quantity: Number(l.quantity), totalCost: l.totalCost === '' ? undefined : Number(l.totalCost), sourceKey: l.src?.key, sourceQty: l.src?.quantity })),
      });
      let msg = `Compra registrada: ${r.lines.length} ingrediente(s) · ${formatPrice(r.total)}`;
      if (withExpense && r.total > 0) {
        try {
          const items = r.lines.map((l: any) => `${l.name} x${fmtQty(l.quantity)}`).join(', ');
          const desc = invoice ? `Factura ${invoice.number}${invoice.supplier.name ? ' de ' + invoice.supplier.name : ''}: ${items}` : 'Compra de inventario: ' + items;
          await api.addExpense({
            date, categoryId, supplierId: supId || null, description: desc.slice(0, 200), amount: invoice?.total || r.total,
            taxAmount: invoice?.iva || 0, invoiceDate: invoice?.issueDate || null, dueDate: pay === 'credit' && invoice?.dueDate ? invoice.dueDate : null, docId: doc?.id,
            paymentMethod: pay === 'cash_register' ? 'cash' : pay, status: pay === 'credit' ? 'pending' : 'paid',
            fromCashRegister: pay === 'cash_register', invoiceNumber: notes, notes: 'Registrado desde Inventario → Ingresar compra',
          });
          if (pay === 'cash_register') refreshCurrentShift();
          msg += pay === 'credit' ? ' · queda por pagar al proveedor' : ' · egreso registrado en Finanzas';
        } catch (e: any) { toast.error(`El inventario se actualizó, pero el gasto no se pudo registrar: ${e.message}. Regístralo en Finanzas → Gastos.`, { duration: 9000 }); }
      }
      toast.success(msg); onSaved();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Modal title="Ingresar compra (entrada de mercancía)" onClose={onClose} wide>
      <InvoiceUpload doc={doc} onChange={onInvoice} />
      {invoice && (
        <div className="rounded-xl bg-brand-card border border-border p-3 text-xs space-y-1" data-invoice-summary>
          <p><b>Factura {invoice.number}</b>{invoice.supplier.name ? ` · ${invoice.supplier.name}` : ''}{invoice.supplier.nit ? ` · NIT ${invoice.supplier.nit}${invoice.supplier.dv ? '-' + invoice.supplier.dv : ''}` : ''}</p>
          <p className="text-muted-foreground">Total {formatPrice(invoice.total)}{invoice.iva ? ` · IVA ${formatPrice(invoice.iva)}` : ''} · {invoice.lines.length} producto(s). Revisa a qué ingrediente va cada uno y cuánto es en su unidad; la próxima factura de este proveedor ya llega asociada.</p>
          {newSupplier && <p className="text-amber-700" data-invoice-new-supplier>{isAdmin ? `El proveedor ${newSupplier.name} no está creado: se crea al registrar la compra.` : `El proveedor ${newSupplier.name} no está creado; pídele al administrador que lo cree.`}</p>}
          {invoice.duplicate && <p className="text-red-700 font-semibold" data-invoice-duplicate>Ojo: esta factura ya está registrada en Finanzas (gasto N.º {invoice.duplicate.number}). Si la vuelves a registrar, quedará dos veces.</p>}
        </div>
      )}
      <div className="grid sm:grid-cols-3 gap-2">
        <div><label className={LABEL}>Proveedor</label><NiceSelect value={String(supplierId)} onChange={e => setSupplierId(Number(e.target.value))} className={INPUT}><option value="0">Sin proveedor</option>{suppliers.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}</NiceSelect></div>
        <div><label className={LABEL}>Fecha</label><input type="date" value={date} onChange={e => setDate(e.target.value)} className={INPUT} /></div>
        <div><label className={LABEL}>Factura / nota</label><input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej. factura 1234" className={INPUT} /></div>
      </div>
      <div className="space-y-2" data-purchase-lines>
        {lines.map((l, k) => {
          const ing = ings.find(i => i.id === Number(l.ingredientId));
          const unit = ing ? Number(l.totalCost) / (Number(l.quantity) || 1) : 0;
          return (
            <div key={k} className={cn(l.src && 'rounded-xl border border-border p-2')} data-purchase-line={k}>
            {l.src && <p className="text-[11px] mb-1.5 flex flex-wrap gap-x-2"><span className="font-semibold text-brand-dark">📄 {l.src.description}</span><span className="text-muted-foreground">factura: {fmtQty(l.src.quantity)} {UNIT_CODES[l.src.unitCode] || l.src.unitCode || 'unid.'} · {formatPrice(l.src.total)}</span>{l.src.suggestion?.remembered && <span className="text-emerald-700">· asociado antes</span>}</p>}
            <div className="grid grid-cols-[1fr_90px_110px_28px] gap-2 items-end">
              <div><label className={LABEL}>Ingrediente</label><NiceSelect value={String(l.ingredientId || 0)} onChange={e => setLine(k, { ingredientId: Number(e.target.value), ...(l.src && l.quantity === '' ? { quantity: String(l.src.quantity) } : {}) })} className={INPUT} data-purchase-ing={k}><option value="0">{l.src ? 'No va al inventario' : 'Elige…'}</option>{choices.list.map(i => <option key={i.id} value={String(i.id)}>{i.name} ({unitLabel(i.unit)})</option>)}</NiceSelect></div>
              <div><label className={LABEL}>Cantidad{ing ? ` (${unitLabel(ing.unit)})` : ''}</label><input type="number" min={0} value={l.quantity} onChange={e => setLine(k, { quantity: e.target.value })} className={cn(INPUT, 'font-mono')} data-purchase-qty={k} /></div>
              <div><label className={LABEL}>Valor total</label><input type="number" min={0} value={l.totalCost} onChange={e => setLine(k, { totalCost: e.target.value })} placeholder={ing && Number(l.quantity) ? String(Math.round(ing.cost * Number(l.quantity))) : ''} className={cn(INPUT, 'font-mono')} data-purchase-total={k} />{ing && Number(l.totalCost) > 0 && Number(l.quantity) > 0 && <span className="text-[10px] text-muted-foreground">{formatPrice(Math.round(unit))} / {unitLabel(ing.unit)}</span>}</div>
              <button onClick={() => setLines(ls => ls.filter((_, i) => i !== k))} disabled={lines.length === 1} className="h-9 text-muted-foreground disabled:opacity-30" title="Quitar"><X size={15} /></button>
            </div>
            {l.src && ing && l.unsure && Number(l.quantity) === l.src.quantity && <p className="text-[10px] text-amber-700 mt-1">La factura dice {fmtQty(l.src.quantity)} {UNIT_CODES[l.src.unitCode] || 'unid.'}: escribe cuántos {unitLabel(ing.unit)} son en total (por ejemplo, 2 bultos de 25 kg = 50).</p>}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-3"><button onClick={() => setLines(ls => [...ls, { ingredientId: 0, quantity: '', totalCost: '' }])} className="text-xs font-semibold text-brand-primary flex items-center gap-1"><Plus size={12} /> Otro ingrediente</button>
          {branchId !== 1 && choices.others > 0 && <AllSedesToggle checked={allSedes} onChange={setAllSedes} count={choices.others} />}</div>
        {outside.length > 0 && <p className="text-[11px] text-muted-foreground" data-invoice-outside>{outside.length} producto(s) de la factura no entran al inventario ({outside.map(l => l.src.description).slice(0, 3).join(', ')}{outside.length > 3 ? '…' : ''}). El gasto sí queda por el total de la factura.</p>}
      </div>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={updateCost} onChange={e => setUpdateCost(e.target.checked)} /> Actualizar el costo de cada ingrediente con el de esta compra (recalcula el costo de los productos)</label>
      <div className="rounded-xl border border-border p-3 space-y-2" data-purchase-expense>
        <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={withExpense} onChange={e => setWithExpense(e.target.checked)} data-purchase-with-expense /> Registrar también el egreso en Finanzas → Gastos</label>
        {withExpense && (
          <>
            <div className="grid sm:grid-cols-2 gap-2">
              <div><label className={LABEL}>Categoría del gasto</label><NiceSelect value={String(categoryId)} onChange={e => setCategoryId(Number(e.target.value))} className={INPUT}>{cats.map(c => <option key={c.id} value={String(c.id)}>{c.emoji ? c.emoji + ' ' : ''}{c.name}</option>)}</NiceSelect></div>
              <div><label className={LABEL}>¿Cómo se pagó?</label><NiceSelect value={pay} onChange={e => setPay(e.target.value as any)} className={INPUT} data-purchase-pay>
                <option value="transfer">Transferencia / Nequi</option>
                <option value="cash_register" disabled={!currentShift}>Efectivo de la caja abierta{currentShift ? '' : ' (no hay caja abierta)'}</option>
                <option value="cash">Efectivo (fuera de la caja)</option>
                <option value="card">Tarjeta</option>
                <option value="credit">A crédito: queda por pagar al proveedor</option>
              </NiceSelect></div>
            </div>
            <p className="text-[11px] text-muted-foreground">{pay === 'cash_register' ? 'Sale el dinero de la caja de hoy (aparece en el arqueo como retiro).' : pay === 'credit' ? 'Queda en Finanzas como cuenta por pagar al proveedor, con su vencimiento.' : 'No mueve la caja de hoy; queda como gasto pagado.'} Si ya registraste esta factura en Finanzas, desmarca esta opción para no contarla dos veces.</p>
          </>
        )}
        {!withExpense && <p className="text-[11px] text-amber-700">Solo suma al inventario; el pago al proveedor tendrás que registrarlo en Finanzas → Gastos.</p>}
      </div>
      <button onClick={save} disabled={busy || valid.length === 0 || (withExpense && !categoryId)} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-purchase-save>Registrar compra{total ? ` · ${formatPrice(total)}${invoice && withExpense && invoice.total !== total ? ` al inventario · gasto ${formatPrice(invoice.total)}` : ''}` : ''}</button>
    </Modal>
  );
};

const AdjustModal = ({ ingredient, kind, onClose, onSaved }: { ingredient: any; kind: 'merma' | 'ajuste'; onClose: () => void; onSaved: () => void }) => {
  const [qty, setQty] = useState('');
  const [sign, setSign] = useState<1 | -1>(kind === 'merma' ? -1 : 1);
  const [notes, setNotes] = useState('');
  const save = async () => { try { await api.adjustIngredient({ ingredientId: ingredient.id, kind, quantity: sign * Math.abs(Number(qty) || 0), notes }); toast.success('Inventario actualizado'); onSaved(); } catch (e: any) { toast.error(e.message); } };
  return (
    <Modal title={`${kind === 'merma' ? 'Merma' : 'Ajuste'} · ${ingredient.name}`} onClose={onClose}>
      {kind === 'ajuste' && <div className="flex gap-1.5"><Chip active={sign === 1} onClick={() => setSign(1)}>Sumar</Chip><Chip active={sign === -1} onClick={() => setSign(-1)}>Restar</Chip></div>}
      <div><label className={LABEL}>Cantidad ({unitLabel(ingredient.unit)})</label><input type="number" min={0} value={qty} onChange={e => setQty(e.target.value)} className={cn(INPUT, 'font-mono')} autoFocus /></div>
      <div><label className={LABEL}>Motivo</label><input value={notes} onChange={e => setNotes(e.target.value)} placeholder={kind === 'merma' ? 'Ej. se dañó, se venció, se cayó' : 'Ej. corrección'} className={INPUT} /></div>
      <button onClick={save} disabled={!(Number(qty) > 0)} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40">Guardar</button>
    </Modal>
  );
};

/** Inventario: stock actual, alertas, compras, conteo y movimientos. */
export const StockTab = ({ showAll = false }: { showAll?: boolean }) => {
  const user = useStore(s => s.user);
  const canEdit = canDo(user, 'edit_menu');
  const [allIngs, setIngs] = useState<any[]>([]);
  const [allMov, setMov] = useState<any[]>([]);
  // En otra sede (la heladería) solo sus ingredientes y sus movimientos
  const { list: ings, ids: sedeIds } = useSedeIngredients(allIngs, showAll);
  const mov = useMemo(() => (sedeIds ? allMov.filter(m => sedeIds.has(m.ingredientId)) : allMov), [allMov, sedeIds]);
  const [kind, setKind] = useState('');
  const [purchase, setPurchase] = useState(false);
  const [counting, setCounting] = useState(false);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const load = () => { api.getIngredients().then(setIngs).catch(e => toast.error(e.message)); api.getIngredientMovements(kind ? { kind } : {}).then(r => setMov(r.movements)).catch(() => {}); };
  useEffect(() => { load(); }, [kind]);
  const tracked = ings.filter(i => i.trackStock);
  const low = tracked.filter(i => i.low);
  const value = tracked.reduce((a, i) => a + Math.max(0, i.stock) * i.cost, 0);
  const saveCount = async () => {
    try { const r = await api.countInventory(Object.entries(counts).filter(([, v]) => v !== '').map(([id, v]) => ({ ingredientId: Number(id), counted: Number(v) }))); toast.success(`Conteo guardado: ${r.adjusted} ingrediente(s) ajustado(s)`); setCounting(false); setCounts({}); load(); }
    catch (e: any) { toast.error(e.message); }
  };
  return (
    <div className="space-y-3" data-stock-tab>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <KpiCard label="Ingredientes con stock" value={String(tracked.length)} />
        <KpiCard label="Valor del inventario" value={formatPrice(Math.round(value))} />
        <KpiCard label="Bajo el mínimo" value={String(low.length)} className={low.length ? 'bg-red-50 border-red-200' : ''} />
        <KpiCard label="Agotados" value={String(tracked.filter(i => i.stock <= 0).length)} />
      </div>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setPurchase(true)} className="px-4 py-2 rounded-lg bg-brand-button text-brand-on-button text-xs font-bold flex items-center gap-1.5" data-stock-purchase><PackagePlus size={14} /> Ingresar compra</button>
          <button onClick={() => setCounting(c => !c)} className={cn('px-4 py-2 rounded-lg border text-xs font-bold flex items-center gap-1.5', counting ? 'bg-brand-card border-brand-primary' : 'border-border bg-white')} data-stock-count><ClipboardCheck size={14} /> Conteo de inventario</button>
        </div>
      )}
      {low.length > 0 && <p className="text-xs bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 flex items-center gap-1.5"><AlertTriangle size={13} /> Por pedir: {low.map(i => `${i.name} (${fmtQty(i.stock)} ${unitLabel(i.unit)})`).join(' · ')}</p>}
      <div className="bg-card rounded-xl border border-border overflow-hidden">
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-brand-card text-xs text-muted-foreground"><tr><th className="text-left px-4 py-2">Ingrediente</th><th className="text-left px-3 py-2">Categoría</th><th className="text-right px-3 py-2">Stock</th><th className="text-right px-3 py-2">Mínimo</th><th className="text-right px-3 py-2">Valor</th>{counting && <th className="text-right px-4 py-2">Contado</th>}</tr></thead>
          <tbody>{tracked.map(i => (
            <tr key={i.id} className={cn('border-t border-border', i.low && 'bg-red-50/40')}>
              <td className="px-4 py-2 font-semibold uppercase">{i.name}</td><td className="px-3 py-2 text-xs text-muted-foreground uppercase">{i.category}</td>
              <td className={cn('px-3 py-2 text-right font-semibold', i.low && 'text-red-700')}>{fmtQty(i.stock)} {unitLabel(i.unit)}</td>
              <td className="px-3 py-2 text-right text-muted-foreground">{i.minStock ? fmtQty(i.minStock) : '-'}</td>
              <td className="px-3 py-2 text-right">{formatPrice(Math.round(Math.max(0, i.stock) * i.cost))}</td>
              {counting && <td className="px-4 py-1.5 text-right"><input type="number" min={0} value={counts[i.id] ?? ''} onChange={e => setCounts(c => ({ ...c, [i.id]: e.target.value }))} placeholder={fmtQty(i.stock)} className="w-24 px-2 py-1 rounded border border-border text-right font-mono text-sm" data-count-input={i.name} /></td>}
            </tr>
          ))}</tbody>
        </table></div>
        {tracked.length === 0 && <p className="p-6 text-center text-xs text-muted-foreground">No hay ingredientes con control de stock.</p>}
        {counting && <div className="p-3 border-t border-border flex flex-wrap items-center gap-2"><p className="text-xs text-muted-foreground flex-1">Escribe lo que hay físicamente; solo se ajustan los que llenes. La diferencia queda como movimiento "Conteo".</p><button onClick={saveCount} className="px-4 py-2 rounded-lg gradient-primary text-primary-foreground text-xs font-bold" data-count-save>Guardar conteo</button></div>}
      </div>
      <div className="bg-card rounded-xl border border-border overflow-hidden">
        <div className="px-3 py-2 bg-brand-card flex items-center justify-between gap-2 flex-wrap"><p className="text-xs font-bold uppercase">Movimientos</p>
          <div className="flex gap-1 flex-wrap">{[['', 'Todos'], ['compra', 'Compras'], ['venta', 'Ventas'], ['merma', 'Mermas'], ['conteo', 'Conteos'], ['ajuste', 'Ajustes']].map(([k, l]) => <Chip key={k} active={kind === k} onClick={() => setKind(k)}>{l}</Chip>)}</div></div>
        <div className="max-h-96 overflow-y-auto">
          {mov.length === 0 ? <p className="p-4 text-xs text-muted-foreground">Sin movimientos.</p> : mov.map(m => (
            <div key={m.id} className="flex justify-between gap-2 px-3 py-1.5 text-xs border-t border-border">
              <span><b className="uppercase">{m.ingredient}</b> · {KIND_LABEL[m.kind] || m.kind} · {fmtDate(m.date)}{m.orderId ? ` · venta #${m.orderId}` : ''}{m.supplierName ? ` · ${m.supplierName}` : ''}{m.notes ? ` · ${m.notes}` : ''}{m.docId ? <button type="button" onClick={e => { e.stopPropagation(); api.openPurchaseDoc(m.docId).catch(err => toast.error(err.message)); }} className="ml-1.5 inline-flex items-center gap-0.5 text-brand-primary font-semibold" data-mov-doc><Paperclip size={11} /> factura</button> : null}</span>
              <span className={cn('font-semibold whitespace-nowrap', m.quantity < 0 ? 'text-red-700' : 'text-emerald-700')}>{m.quantity > 0 ? '+' : ''}{fmtQty(m.quantity)} {unitLabel(m.unit)}{m.totalCost ? ` · ${formatPrice(Math.abs(m.totalCost))}` : ''}</span>
            </div>
          ))}
        </div>
      </div>
      {purchase && <PurchaseModal onClose={() => setPurchase(false)} onSaved={() => { setPurchase(false); load(); }} />}
    </div>
  );
};

/* ======================================================================
 * Recetas y costos: costo, ganancia y margen de cada producto; editor de receta
 * ====================================================================== */
export const RecipesTab = ({ showAll = false }: { showAll?: boolean }) => {
  const [allRows, setRows] = useState<any[]>([]);
  // En otra sede (la heladería) solo sus productos
  const sede = useSedeMenu(showAll);
  const rows = useMemo(() => { if (!sede.filtered) return allRows; const ids = new Set(sede.products.map(p => p.id)); return allRows.filter(r => ids.has(r.id)); }, [allRows, sede]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [only, setOnly] = useState<'all' | 'with' | 'without'>('all');
  const [open, setOpen] = useState<any | null>(null);
  const [params, setParams] = useSearchParams();
  const load = () => api.getRecipes().then(setRows).catch(e => toast.error(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const pid = Number(params.get('producto'));
    if (!pid || !rows.length) return;
    const p = rows.find(r => r.id === pid);
    if (p) setOpen(p);
    setParams(x => { x.delete('producto'); return x; }, { replace: true });
  }, [rows, params]);
  const cats = [...new Set(rows.map(r => r.category).filter(Boolean))];
  const shown = rows.filter(r => (!q || r.name.toLowerCase().includes(q.toLowerCase())) && (!cat || r.category === cat) && (only === 'all' || (only === 'with' ? r.hasRecipe : !r.hasRecipe)));
  const withCost = rows.filter(r => r.cost > 0);
  const avgMargin = withCost.length ? withCost.reduce((a, r) => a + r.margin, 0) / withCost.length : 0;
  return (
    <div className="space-y-3" data-recipes-tab>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <KpiCard label="Productos con receta" value={`${rows.filter(r => r.hasRecipe).length} de ${rows.length}`} />
        <KpiCard label="Margen promedio" value={pct(avgMargin)} sub="de los que tienen costo" />
        <KpiCard label="Margen bajo (< 30 %)" value={String(withCost.filter(r => r.margin < 30).length)} className={withCost.some(r => r.margin < 30) ? 'bg-red-50 border-red-200' : ''} />
        <KpiCard label="Sin costo" value={String(rows.filter(r => !r.cost).length)} sub="no se sabe cuánto ganan" />
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[200px]"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar producto" className={cn(INPUT, 'pl-8')} /></div>
        <NiceSelect value={cat} onChange={e => setCat(e.target.value)} className="py-2 text-xs"><option value="">Todas las categorías</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}</NiceSelect>
        <div className="flex gap-1"><Chip active={only === 'all'} onClick={() => setOnly('all')}>Todos</Chip><Chip active={only === 'with'} onClick={() => setOnly('with')}>Con receta</Chip><Chip active={only === 'without'} onClick={() => setOnly('without')}>Sin receta</Chip></div>
      </div>
      <div className="bg-card rounded-xl border border-border overflow-hidden"><div className="overflow-x-auto"><table className="w-full text-sm">
        <thead className="bg-brand-card text-xs text-muted-foreground"><tr><th className="text-left px-4 py-2">Producto</th><th className="text-right px-3 py-2">Precio</th><th className="text-right px-3 py-2">Costo</th><th className="text-right px-3 py-2">Ganancia</th><th className="text-right px-3 py-2">Margen</th><th className="text-right px-4 py-2">Receta</th></tr></thead>
        <tbody>{shown.map(r => (
          <tr key={r.id} onClick={() => setOpen(r)} className="border-t border-border hover:bg-brand-card/50 cursor-pointer" data-recipe-row={r.name}>
            <td className="px-4 py-2"><span className="font-semibold uppercase">{r.name}</span><span className="block text-[10px] text-muted-foreground">{r.category}</span></td>
            <td className="px-3 py-2 text-right">{formatPrice(r.price)}</td>
            <td className="px-3 py-2 text-right">{r.cost ? formatPrice(r.cost) : <span className="text-muted-foreground">—</span>}</td>
            <td className="px-3 py-2 text-right">{r.cost ? formatPrice(r.profit) : '—'}</td>
            <td className={cn('px-3 py-2 text-right font-bold', marginClass(r.margin, r.cost > 0))}>{r.cost ? pct(r.margin) : '—'}</td>
            <td className="px-4 py-2 text-right text-xs">{r.hasRecipe ? <span className="text-emerald-700 font-semibold">{r.recipeItems} ingr.</span> : <span className="text-brand-primary font-semibold">+ Crear</span>}</td>
          </tr>
        ))}</tbody>
      </table></div></div>
      {open && <RecipeEditor product={open} others={rows.filter(r => r.hasRecipe && r.id !== open.id)} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
    </div>
  );
};

/** Ingredientes de un producto con su costo, ganancia y margen. Se usa en Recetas y costos y dentro del formulario del producto. */
export const RecipePanel = ({ product, others: othersProp, onSaved }: { product: { id: number; name: string; price: number; categoryId?: number }; others?: any[]; onSaved?: () => void }) => {
  const [othersLoaded, setOthersLoaded] = useState<any[]>([]);
  useEffect(() => { if (!othersProp) api.getRecipes().then(rs => setOthersLoaded(rs.filter(r => r.hasRecipe && r.id !== product.id))).catch(() => {}); }, [product.id, othersProp]);
  const storeCategoryId = useStore(s => s.products.find(p => p.id === product.id)?.categoryId);
  // Sede del producto (por su categoría): la receta de una malteada ofrece los ingredientes de la heladería, la de una
  // hamburguesa los del restaurante. "Ver también los de otras sedes" muestra todos.
  const sede = useProductSede(product.categoryId ?? storeCategoryId);
  const categoryBranch = useStore(s => s.categoryBranch);
  const multiSede = useStore(s => s.branches.length > 1);
  const [allSedes, setAllSedes] = useState(false);
  const allOthers = othersProp || othersLoaded;
  const others = useMemo(() => (multiSede && !allSedes ? allOthers.filter(o => o.categoryId === undefined || (Number(categoryBranch[o.categoryId] ?? 1) || 1) === sede) : allOthers), [allOthers, multiSede, allSedes, categoryBranch, sede]);
  const user = useStore(s => s.user);
  const canEdit = canDo(user, 'edit_menu');
  const [ings, setIngs] = useState<any[]>([]);
  // Cada línea guarda la cantidad tal como la escribe la persona (20) y su unidad (g); al guardar se pasa a la unidad del ingrediente (0,02 kg)
  const [items, setItems] = useState<Array<{ ingredientId: number; quantity: string; unit: string }>>([]);
  const [target, setTarget] = useState('65');
  const [newIng, setNewIng] = useState(false);
  const [busy, setBusy] = useState(false);
  const choices = useIngredientChoices(ings, sede, items.map(l => l.ingredientId), allSedes);
  const loadIngs = () => api.getIngredients().then(setIngs).catch(() => {});
  // Cantidad guardada (en la unidad del ingrediente) a como se muestra: 0,09 kg se ve como 90 g
  const toLine = (i: any) => { const u = defaultRecipeUnit(i.unit || 'unid'); return { ingredientId: i.ingredientId, quantity: cleanNum(Number(i.quantity) / unitFactor(u, i.unit || u)), unit: u }; };
  useEffect(() => {
    loadIngs();
    api.getRecipe(product.id).then(r => setItems(r.items.map(toLine))).catch(() => {});
  }, [product.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const baseQty = (l: { ingredientId: number; quantity: string; unit: string }) => { const i = ings.find(x => x.id === l.ingredientId); return i ? toBaseQty(Number(l.quantity || 0), l.unit || i.unit, i.unit) : 0; };
  const lineCost = (l: { ingredientId: number; quantity: string; unit: string }) => { const i = ings.find(x => x.id === l.ingredientId); return i ? baseQty(l) * i.cost * (1 + (i.wastePct || 0) / 100) : 0; };
  // Selector ordenado: por categoría y por nombre
  const ingGroups = useMemo(() => {
    const byCat = new Map<string, any[]>();
    [...choices.list].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })).forEach(i => { const c = i.category || 'Sin categoría'; byCat.set(c, [...(byCat.get(c) || []), i]); });
    return [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es', { sensitivity: 'base' }));
  }, [choices.list]);
  const pickIngredient = (k: number, id: number) => { const i = ings.find(x => x.id === id); setItem(k, { ingredientId: id, unit: defaultRecipeUnit(i?.unit || 'unid'), quantity: i && defaultRecipeUnit(i.unit) === 'unid' ? '1' : '' }); };
  const cost = Math.round(items.reduce((a, l) => a + lineCost(l), 0));
  const profit = product.price - cost;
  const margin = product.price ? (profit / product.price) * 100 : 0;
  const suggested = Number(target) > 0 && Number(target) < 100 ? Math.ceil(cost / (1 - Number(target) / 100) / 100) * 100 : 0;
  const setItem = (k: number, p: any) => setItems(xs => xs.map((x, i) => (i === k ? { ...x, ...p } : x)));
  // Copiar la receta de otro producto (ej. la clásica para la de pollo) y luego cambiar lo que sea distinto
  const copyFrom = async (pid: number) => {
    if (!pid) return;
    if (items.length && !window.confirm('Esto reemplaza los ingredientes que tienes aquí por los del otro producto. ¿Continuar?')) return;
    try { const r = await api.getRecipe(pid); setItems(r.items.map(toLine)); toast.success(`Copiada la receta de ${r.product.name}: cambia lo que sea distinto y guarda`); }
    catch (e: any) { toast.error(e.message); }
  };
  const save = async () => {
    setBusy(true);
    try { const r = await api.saveRecipe(product.id, items.filter(i => i.ingredientId && Number(i.quantity) > 0).map(i => ({ ingredientId: i.ingredientId, quantity: Math.round(baseQty(i) * 1e6) / 1e6 }))); toast.success(`Receta guardada · costo ${formatPrice(r.recipeCost)}`); onSaved?.(r); }
    catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-recipe-editor>
        <KpiCard label="Precio de venta" value={formatPrice(product.price)} />
        <KpiCard label="Costo (receta)" value={formatPrice(cost)} />
        <KpiCard label="Ganancia por unidad" value={formatPrice(profit)} className={profit < 0 ? 'bg-red-50 border-red-200' : ''} />
        <KpiCard label="Margen" value={pct(margin)} sub={`Costo de comida ${pct(product.price ? (cost / product.price) * 100 : 0)}`} className={cn(margin < 30 ? 'bg-red-50 border-red-200' : margin < 55 ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200')} />
      </div>
      <div className="border border-border rounded-xl overflow-hidden">
        <div className="grid grid-cols-[1fr_150px_80px_28px] gap-2 px-3 py-2 bg-brand-card text-[11px] font-bold text-muted-foreground uppercase"><span>Ingrediente</span><span>Cantidad por unidad</span><span className="text-right">Costo</span><span /></div>
        {items.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">Agrega lo que lleva una unidad de este producto: por ejemplo 1 pan brioche, 150 g de carne, 2 lonjas de queso. Escribe los gramos o mililitros y el costo sale solo del precio por kilo o por litro del ingrediente.</p>}
        {items.map((l, k) => {
          const ing = ings.find(x => x.id === l.ingredientId);
          const units = ing ? recipeUnits(ing.unit) : [];
          const small = ing ? defaultRecipeUnit(ing.unit) : '';
          return (
            <div key={k} className="grid grid-cols-[1fr_150px_80px_28px] gap-2 px-3 py-1.5 items-center border-t border-border" data-recipe-line={k}>
              <div className="min-w-0">
                <NiceSelect value={String(l.ingredientId || 0)} onChange={e => pickIngredient(k, Number(e.target.value))} className="text-xs py-1.5 w-full" data-recipe-ing={k} disabled={!canEdit}>
                  <option value="0">Elige ingrediente…</option>
                  {ingGroups.map(([c, list]) => <optgroup key={c} label={c}>{list.map(i => <option key={i.id} value={String(i.id)}>{i.name}</option>)}</optgroup>)}
                </NiceSelect>
                {ing && <p className="text-[10px] text-muted-foreground mt-0.5 truncate" data-recipe-price={k}>{ing.cost > 0 ? <>{formatPrice(ing.cost)} por {unitLabel(ing.unit)}{small !== ing.unit ? ` · ${fmtUnitCost(ing.cost / unitFactor(ing.unit, small))} por ${unitLabel(small)}` : ''}{ing.wastePct ? ` · merma ${ing.wastePct}%` : ''}</> : <span className="text-amber-700 font-semibold">Sin precio: ponle el costo en Ingredientes</span>}</p>}
              </div>
              <div className="flex items-center gap-1">
                <input type="number" min={0} step="any" value={l.quantity} placeholder={small === 'g' ? 'gramos' : small === 'ml' ? 'ml' : 'cantidad'} onChange={e => setItem(k, { quantity: e.target.value })} className="w-full min-w-0 px-2 py-1.5 rounded border border-border text-xs font-mono" data-recipe-qty={k} disabled={!canEdit} />
                {units.length > 1
                  ? <select value={l.unit} onChange={e => { const u = e.target.value; const q = Number(l.quantity); setItem(k, { unit: u, quantity: l.quantity === '' || !ing ? l.quantity : cleanNum(q * unitFactor(l.unit, ing.unit) / unitFactor(u, ing.unit)) }); }} className="px-1 py-1.5 rounded border border-border text-[11px] bg-white" disabled={!canEdit} data-recipe-unit={k}>{units.map(u => <option key={u} value={u}>{unitLabel(u)}</option>)}</select>
                  : <span className="text-[10px] text-muted-foreground w-8">{ing ? unitLabel(ing.unit) : ''}</span>}
              </div>
              <span className="text-right text-xs font-semibold" data-recipe-cost={k}>{formatPrice(Math.round(lineCost(l)))}</span>
              {canEdit ? <button onClick={() => setItems(xs => xs.filter((_, i) => i !== k))} className="text-muted-foreground hover:text-red-600" title="Quitar"><X size={14} /></button> : <span />}
            </div>
          );
        })}
        {canEdit && <div className="px-3 py-2 border-t border-border flex flex-wrap items-center gap-3"><button onClick={() => setItems(xs => [...xs, { ingredientId: 0, quantity: '', unit: '' }])} className="text-xs font-semibold text-brand-primary flex items-center gap-1" data-recipe-add><Plus size={12} /> Agregar ingrediente</button><button onClick={() => setNewIng(true)} className="text-xs font-semibold text-muted-foreground">Crear ingrediente nuevo</button>
          {choices.others > 0 && <AllSedesToggle checked={allSedes} onChange={setAllSedes} count={choices.others} />}
          {others.length > 0 && <div className="ml-auto flex items-center gap-1.5 text-xs"><span className="text-muted-foreground">Copiar receta de</span><NiceSelect value="0" onChange={e => copyFrom(Number(e.target.value))} className="text-xs py-1" data-recipe-copy><option value="0">otro producto…</option>{others.map(o => <option key={o.id} value={String(o.id)}>{o.name}</option>)}</NiceSelect></div>}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs bg-brand-card rounded-lg px-3 py-2">
        <TrendingUp size={14} className="text-brand-primary" /> Para ganar el <input type="number" min={1} max={95} value={target} onChange={e => setTarget(e.target.value)} className="w-14 px-1.5 py-0.5 rounded border border-border font-mono text-center" /> % el precio debería ser <b>{suggested ? formatPrice(suggested) : '—'}</b>{suggested > 0 && product.price < suggested ? <span className="text-amber-700">(hoy está por debajo)</span> : suggested > 0 ? <span className="text-emerald-700">(el precio actual lo cumple)</span> : null}
      </div>
      <p className="text-[11px] text-muted-foreground">La merma de cada ingrediente ya está incluida en el costo. Al vender, el inventario descuenta estas cantidades por cada unidad.</p>
      {canEdit && <button onClick={save} disabled={busy} className="w-full py-2.5 rounded-xl gradient-primary text-primary-foreground text-sm font-bold disabled:opacity-40" data-recipe-save><ChefHat size={14} className="inline mr-1" /> Guardar receta</button>}
      {newIng && <IngredientForm ingredient={null} categories={[...new Set(choices.list.map(i => i.category))]} branchId={multiSede ? sede : undefined} onClose={() => setNewIng(false)} onSaved={i => { setNewIng(false); loadIngs().then(() => setItems(xs => [...xs, { ingredientId: i.id, quantity: '', unit: defaultRecipeUnit(i.unit || 'unid') }])); }} />}
    </div>
  );
};

const RecipeEditor = ({ product, others = [], onClose, onSaved }: { product: any; others?: any[]; onClose: () => void; onSaved: () => void }) => (
  <Modal title={`Receta · ${product.name}`} onClose={onClose} wide>
    <RecipePanel product={product} others={others} onSaved={onSaved} />
  </Modal>
);

/* ======================================================================
 * Rentabilidad: cuánto se vende, cuánto cuesta y cuánto se gana
 * ====================================================================== */
function periodRange(k: string, custom: { from: string; to: string }) {
  const t = getColombiaTodayStr();
  const d = new Date(`${t}T12:00:00`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  if (k === 'today') return { from: t, to: t };
  if (k === 'week') { const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return { from: iso(s), to: t }; }
  if (k === 'month') return { from: `${t.slice(0, 7)}-01`, to: t };
  if (k === 'prev') { const s = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12); const e = new Date(d.getFullYear(), d.getMonth(), 0, 12); return { from: iso(s), to: iso(e) }; }
  return custom;
}

export const ProfitTab = () => {
  const allBranches = useStore(s => s.branches), branchLocked = useStore(s => s.branchLocked);
  const branches = branchLocked ? [] : allBranches;
  const [period, setPeriod] = useState('month');
  const [custom, setCustom] = useState({ from: `${getColombiaTodayStr().slice(0, 7)}-01`, to: getColombiaTodayStr() });
  const [branch, setBranch] = useState('');
  const [data, setData] = useState<any>(null);
  const [sort, setSort] = useState<'profit' | 'revenue' | 'margin' | 'units'>('profit');
  const range = periodRange(period, custom);
  useEffect(() => { setData(null); api.getProfitability({ ...range, branch: branch || undefined }).then(setData).catch(e => toast.error(e.message)); }, [range.from, range.to, branch]);
  const products = data ? [...data.products].sort((a: any, b: any) => (b[sort] || 0) - (a[sort] || 0)) : [];
  const exportXlsx = () => data && downloadXlsx(`rentabilidad-${range.from}-${range.to}.xlsx`, [
    { name: 'Productos', headers: ['Producto', 'Categoría', 'Unidades', 'Venta', 'Costo', 'Ganancia', 'Margen %', 'Tiene receta'], rows: products.map((p: any) => [p.name, p.category, p.units, p.revenue, p.cost, p.profit, p.margin, p.hasRecipe ? 'Sí' : 'No']) },
    { name: 'Categorías', headers: ['Categoría', 'Unidades', 'Venta', 'Costo', 'Ganancia', 'Margen %'], rows: data.categories.map((c: any) => [c.category, c.units, c.revenue, c.cost, c.profit, c.margin]) },
  ]);
  return (
    <div className="space-y-3" data-profit-tab>
      <div className="flex flex-wrap items-center gap-1.5">
        {[['today', 'Hoy'], ['week', 'Esta semana'], ['month', 'Este mes'], ['prev', 'Mes anterior'], ['custom', 'Personalizado']].map(([k, l]) => <Chip key={k} active={period === k} onClick={() => setPeriod(k)}>{l}</Chip>)}
        {period === 'custom' && <><input type="date" value={custom.from} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} className="px-2 py-1 rounded-lg border border-border text-xs" /><input type="date" value={custom.to} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} className="px-2 py-1 rounded-lg border border-border text-xs" /></>}
        {branches.length > 1 && <NiceSelect value={branch} onChange={e => setBranch(e.target.value)} className="py-1.5 text-xs"><option value="">Sede actual</option><option value="all">Todas las sedes</option>{branches.map(b => <option key={b.id} value={String(b.id)}>{b.name}</option>)}</NiceSelect>}
        <button onClick={exportXlsx} disabled={!data} className="ml-auto px-3 py-1.5 rounded-lg border border-border bg-white text-xs font-semibold flex items-center gap-1 disabled:opacity-40"><Download size={12} /> Excel</button>
      </div>
      {!data ? <p className="text-xs text-muted-foreground">Calculando…</p> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2" data-profit-kpis>
            <KpiCard label="Ventas" value={formatPrice(data.totals.revenue)} sub={`${fmtDate(data.from)} – ${fmtDate(data.to)}`} />
            <KpiCard label="Costo de lo vendido" value={formatPrice(data.totals.cost)} sub={`Costo de comida ${pct(data.totals.foodCost)}`} />
            <KpiCard label="Ganancia bruta" value={formatPrice(data.totals.profit)} className="bg-emerald-50 border-emerald-200" />
            <KpiCard label="Margen" value={pct(data.totals.margin)} />
            <KpiCard label="Descuentos dados" value={formatPrice(data.totals.discounts)} sub={`Ganancia tras descuentos ${formatPrice(data.totals.profitAfterDiscounts)}`} />
          </div>
          {data.withoutCost.count > 0 && <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 flex items-center gap-1.5"><AlertTriangle size={13} /> {data.withoutCost.count} producto(s) vendidos no tienen costo ({formatPrice(data.withoutCost.revenue)} en ventas): su ganancia aparece como el 100 %. Crea su receta en <b>Recetas y costos</b>.</p>}
          <div className="grid lg:grid-cols-[2fr_1fr] gap-3">
            <div className="bg-card rounded-xl border border-border overflow-hidden">
              <div className="px-3 py-2 bg-brand-card flex items-center justify-between gap-2 flex-wrap"><p className="text-xs font-bold uppercase">Por producto</p>
                <div className="flex gap-1">{[['profit', 'Ganancia'], ['revenue', 'Venta'], ['margin', 'Margen'], ['units', 'Unidades']].map(([k, l]) => <Chip key={k} active={sort === k} onClick={() => setSort(k as any)}>{l}</Chip>)}</div></div>
              <div className="overflow-x-auto"><table className="w-full text-xs">
                <thead className="text-muted-foreground"><tr><th className="text-left px-3 py-1.5">Producto</th><th className="text-right px-2">Unid.</th><th className="text-right px-2">Venta</th><th className="text-right px-2">Costo</th><th className="text-right px-2">Ganancia</th><th className="text-right px-3">Margen</th></tr></thead>
                <tbody>{products.map((p: any) => (
                  <tr key={p.productId} className="border-t border-border" data-profit-row={p.name}>
                    <td className="px-3 py-1.5 uppercase font-semibold">{p.name}{!p.hasCost && <span className="ml-1 text-[9px] px-1 rounded bg-amber-100 text-amber-800 normal-case">sin costo</span>}</td>
                    <td className="px-2 text-right">{fmtQty(p.units)}</td><td className="px-2 text-right">{formatPrice(p.revenue)}</td><td className="px-2 text-right">{formatPrice(p.cost)}</td>
                    <td className="px-2 text-right font-bold">{formatPrice(p.profit)}</td><td className={cn('px-3 text-right font-bold', marginClass(p.margin, p.hasCost))}>{pct(p.margin)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              {products.length === 0 && <p className="p-4 text-xs text-muted-foreground text-center">Sin ventas cerradas en el período.</p>}
            </div>
            <div className="bg-card rounded-xl border border-border overflow-hidden h-max">
              <p className="px-3 py-2 bg-brand-card text-xs font-bold uppercase">Por categoría</p>
              {data.categories.map((c: any) => (
                <div key={c.category} className="px-3 py-2 border-t border-border text-xs">
                  <div className="flex justify-between"><span className="font-semibold uppercase">{c.category}</span><span className="font-bold">{formatPrice(c.profit)}</span></div>
                  <div className="flex justify-between text-muted-foreground"><span>{fmtQty(c.units)} unid. · venta {formatPrice(c.revenue)}</span><span className={marginClass(c.margin)}>{pct(c.margin)}</span></div>
                  <div className="h-1.5 bg-gray-100 rounded mt-1"><div className="h-1.5 rounded bg-emerald-500" style={{ width: `${Math.max(0, Math.min(100, c.margin))}%` }} /></div>
                </div>
              ))}
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">La venta es el precio de cada producto antes de los descuentos de la cuenta; el costo es el de la receta en el momento de la venta. Para ver la utilidad final (con gastos, nómina e impuestos) usa Finanzas → Estado de resultados.</p>
        </>
      )}
    </div>
  );
};
