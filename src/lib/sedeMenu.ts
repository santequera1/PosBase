import { useMemo } from 'react';
import { useStore } from '@/store/useStore';

/**
 * Menú de la sede activa. El menú es compartido, pero en una sede distinta de la principal (p. ej. la heladería)
 * se muestran solo las categorías asignadas a esa sede (Configuración → Sedes). En la principal se ve todo: desde
 * el restaurante se venden también los helados. Si la sede aún no tiene categorías propias, se ve todo (no queda vacío).
 * showAll: ver el menú completo aunque se esté en otra sede (en la pantalla Menú, para administrar).
 */
export function useSedeMenu(showAll = false) {
  const categories = useStore(s => s.categories);
  const products = useStore(s => s.products);
  const branches = useStore(s => s.branches);
  const branchId = useStore(s => s.branchId);
  const categoryBranch = useStore(s => s.categoryBranch);
  return useMemo(() => {
    const sede = branches.length > 1 && branchId !== 1 ? branches.find(b => b.id === branchId) : undefined;
    const own = sede ? categories.filter(c => categoryBranch[c.id] === branchId) : [];
    if (!sede || own.length === 0 || showAll) return { categories, products, sedeName: sede?.name || '', canFilter: own.length > 0, filtered: false };
    const ids = new Set(own.map(c => c.id));
    return { categories: own, products: products.filter(p => ids.has(p.categoryId)), sedeName: sede.name, canFilter: true, filtered: true };
  }, [categories, products, branches, branchId, categoryBranch, showAll]);
}

/**
 * Ingredientes de la sede activa: en otra sede (la heladería) solo los asignados a ella; en la principal, todos.
 * Si la sede aún no tiene ingredientes propios se ven todos. El stock es uno solo por ingrediente.
 */
export function useSedeIngredients<T extends { id: number; branchId?: number | null }>(list: T[], showAll = false) {
  const branches = useStore(s => s.branches);
  const branchId = useStore(s => s.branchId);
  return useMemo(() => {
    const other = branches.length > 1 && branchId !== 1;
    if (!other || showAll) return { list, filtered: false, ids: null as Set<number> | null };
    const own = list.filter(i => i.branchId === branchId);
    if (own.length === 0) return { list, filtered: false, ids: null as Set<number> | null };
    return { list: own, filtered: true, ids: new Set(own.map(i => i.id)) };
  }, [list, branches, branchId, showAll]);
}

/** Sede de un producto según su categoría (las categorías sin sede son de la principal). */
export function useProductSede(categoryId?: number | null) {
  const categoryBranch = useStore(s => s.categoryBranch);
  const branchId = useStore(s => s.branchId);
  if (categoryId === undefined || categoryId === null) return branchId || 1;
  return Number(categoryBranch[categoryId] ?? 1) || 1;
}

/**
 * Ingredientes para escoger en una receta, preparación o compra: solo los de la sede `sede` (la principal tiene los
 * que no son de ninguna otra), para que en la heladería no salgan la carne o el chimichurri del restaurante y al revés.
 * Con una sola sede, o si esa sede aún no tiene ingredientes propios, salen todos. Los ya escogidos (`keep`) siempre
 * salen. `showAll`: todos. `others` = cuántos son de otras sedes (para ofrecer "ver también los de otras sedes").
 */
export function useIngredientChoices<T extends { id: number; branchId?: number | null }>(list: T[], sede: number, keep: number[] = [], showAll = false) {
  const branches = useStore(s => s.branches);
  const keepKey = keep.join(',');
  return useMemo(() => {
    if (branches.length < 2) return { list, others: 0 };
    const mine = (i: T) => (sede === 1 ? !i.branchId || i.branchId === 1 : i.branchId === sede);
    const own = list.filter(mine);
    if (own.length === 0) return { list, others: 0 };
    const others = list.length - own.length;
    if (showAll) return { list, others };
    const k = new Set(keepKey ? keepKey.split(',').map(Number) : []);
    return { list: list.filter(i => mine(i) || k.has(i.id)), others };
  }, [list, branches, sede, keepKey, showAll]);
}
