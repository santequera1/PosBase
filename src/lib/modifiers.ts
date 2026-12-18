import { api } from '@/lib/api';
import { formatPrice } from '@/lib/format';

/** Grupos de opciones (toppings, salsas, frutas…): lo que el cliente escoge al pedir. Ver server/src/modifiers.js */
export interface ModOption { id: number; groupId: number; name: string; price: number; ingredientId: number | null; quantity: number; available: boolean; ingredientName?: string | null; ingredientUnit?: string | null }
export interface ModGroup { id: number; name: string; branchId: number | null; options: ModOption[]; products: number }
/** Un grupo en un producto: cuántas incluye, máximo (null = sin límite) y si entra en el cupo total con los demás */
export interface ModLink { productId: number; groupId: number; included: number; max: number | null; pooled: boolean }
export interface ModConfig { groups: ModGroup[]; links: ModLink[] }
/** Lo escogido en una línea de la cuenta: qty veces, de las cuales `extra` se cobran a `price` cada una */
export interface ModPick { optionId: number; groupId: number; name: string; group: string; qty: number; extra: number; price: number }

let cache: ModConfig | null = null;
let loading: Promise<ModConfig> | null = null;
const listeners = new Set<(c: ModConfig) => void>();

/** Carga (una vez) la configuración; `fresh` la vuelve a pedir. */
export function loadModifiers(fresh = false): Promise<ModConfig> {
  if (cache && !fresh) return Promise.resolve(cache);
  if (loading) return loading;
  loading = api.getModifiers().then(c => { cache = c; listeners.forEach(f => f(c)); return c; }).finally(() => { loading = null; });
  return loading;
}
/** Otro equipo cambió los grupos: se vuelven a pedir */
export function refreshModifiers() { if (cache || listeners.size) loadModifiers(true).catch(() => {}); }
export function setModifiersCache(c: ModConfig) { cache = c; listeners.forEach(f => f(c)); }
export function onModifiers(f: (c: ModConfig) => void) { listeners.add(f); return () => { listeners.delete(f); }; }

/** Grupos que lleva un producto, en orden, con sus opciones */
export function groupsOf(cfg: ModConfig | null, productId: number) {
  if (!cfg) return [];
  return cfg.links.filter(l => l.productId === productId).map(l => ({ link: l, group: cfg.groups.find(g => g.id === l.groupId) })).filter((x): x is { link: ModLink; group: ModGroup } => !!x.group && x.group.options.length > 0);
}

/**
 * Reparte lo escogido (en el orden en que se tocó) entre lo incluido y lo adicional. Los grupos intercambiables comparten
 * un cupo total (la suma de lo que incluye cada uno); los demás tienen el suyo. Lo que se escoge después de llenar el cupo
 * es adicional y se cobra al precio de la opción.
 */
export function computePicks(groups: Array<{ link: ModLink; group: ModGroup }>, taps: number[]) {
  const pool = groups.filter(g => g.link.pooled).reduce((a, g) => a + g.link.included, 0);
  let poolUsed = 0;
  const own: Record<number, number> = {};
  const byOption = new Map<number, ModPick>();
  for (const optionId of taps) {
    const g = groups.find(x => x.group.options.some(o => o.id === optionId));
    if (!g) continue;
    const o = g.group.options.find(x => x.id === optionId)!;
    let extra = 0;
    if (g.link.pooled) { if (poolUsed < pool) poolUsed++; else extra = 1; }
    else { const u = own[g.group.id] || 0; if (u < g.link.included) own[g.group.id] = u + 1; else extra = 1; }
    const cur = byOption.get(optionId) || { optionId, groupId: g.group.id, name: o.name, group: g.group.name, qty: 0, extra: 0, price: o.price };
    cur.qty += 1; cur.extra += extra;
    byOption.set(optionId, cur);
  }
  // En el orden de los grupos y de las opciones (no en el que se tocaron)
  const picks: ModPick[] = [];
  for (const g of groups) for (const o of g.group.options) { const p = byOption.get(o.id); if (p) picks.push(p); }
  const extraTotal = picks.reduce((a, p) => a + p.extra * p.price, 0);
  return { picks, pool, poolUsed, extraTotal };
}

/** Texto para la comanda, cocina y recibo: "Toppings: Oreo x2, Maní · Salsas: Arequipe · Adicional +$1.500" */
export function picksSummary(picks: ModPick[]) {
  const parts: string[] = [];
  const groups: string[] = [];
  for (const p of picks) if (!groups.includes(p.group)) groups.push(p.group);
  for (const g of groups) parts.push(`${g}: ${picks.filter(p => p.group === g).map(p => (p.qty > 1 ? `${p.name} x${p.qty}` : p.name)).join(', ')}`);
  const extra = picks.reduce((a, p) => a + p.extra * p.price, 0);
  if (extra > 0) parts.push(`Adicional +${formatPrice(extra)}`);
  return parts.join(' · ');
}

/** Mismo contenido escogido (para juntar líneas iguales en la cuenta) */
export const samePicks = (a?: ModPick[] | null, b?: ModPick[] | null) =>
  JSON.stringify((a || []).map(p => [p.optionId, p.qty, p.extra])) === JSON.stringify((b || []).map(p => [p.optionId, p.qty, p.extra]));
