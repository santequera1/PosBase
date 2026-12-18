/**
 * Grupos de opciones (los "grupos modificadores" de Fudo): lo que el cliente escoge al pedir un producto, como toppings,
 * salsas, frutas o sabores.
 *
 *  - Un grupo (ej. "Toppings") tiene opciones (Oreo, Maní…). Cada opción puede descontar un ingrediente (cantidad en la
 *    unidad del ingrediente) y tiene el precio que se cobra cuando va de más.
 *  - Cada producto dice qué grupos lleva y cuántas opciones de cada uno incluye. Los grupos "intercambiables" forman un
 *    cupo total: el helado que trae 2 toppings, 1 salsa y 2 frutas trae 5 para repartir como quiera el cliente
 *    (3 toppings, 1 salsa y 1 fruta). Lo que pase del cupo se cobra al precio de la opción.
 *  - Lo escogido queda en order_items.modifiers (JSON) y, legible, en order_items.flavors (sale en la comanda, en cocina y
 *    en el recibo). Al enviar a cocina se descuentan del inventario los ingredientes de cada opción.
 */
function initModifiers(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS modifier_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      branch_id INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
    );
    CREATE TABLE IF NOT EXISTS modifier_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES modifier_groups(id),
      name TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      ingredient_id INTEGER,
      quantity REAL NOT NULL DEFAULT 0,
      available INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS product_modifier_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL REFERENCES modifier_groups(id),
      included INTEGER NOT NULL DEFAULT 1,
      max_qty INTEGER,
      pooled INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      UNIQUE(product_id, group_id)
    );
    CREATE INDEX IF NOT EXISTS idx_modopt_group ON modifier_options(group_id);
    CREATE INDEX IF NOT EXISTS idx_prodmod_product ON product_modifier_groups(product_id);
  `);
  if (!db.prepare('PRAGMA table_info(order_items)').all().some(c => c.name === 'modifiers')) db.exec('ALTER TABLE order_items ADD COLUMN modifiers TEXT');
}

/** Lo escogido en una línea (JSON guardado o arreglo) como arreglo; vacío si no hay o no se entiende. */
function parseMods(v) {
  if (!v) return [];
  try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch { return []; }
}

/** Limpia lo que manda la pantalla antes de guardarlo (JSON) o null si no escogió nada. */
function cleanMods(v) {
  const out = parseMods(v).slice(0, 80).map(m => {
    const qty = Math.max(1, Math.min(99, Math.round(Number(m && m.qty) || 1)));
    return {
      optionId: Number(m && m.optionId) || 0,
      groupId: Number(m && m.groupId) || 0,
      name: String((m && m.name) || '').trim().slice(0, 60),
      group: String((m && m.group) || '').trim().slice(0, 60),
      qty,
      extra: Math.min(qty, Math.max(0, Math.round(Number(m && m.extra) || 0))),
      price: Math.max(0, Math.round(Number(m && m.price) || 0)),
    };
  }).filter(m => m.name);
  return out.length ? JSON.stringify(out) : null;
}

/** Ingredientes que descuenta lo escogido en UNA unidad del producto: [{ ingredientId, quantity, name }]. */
function modifierIngredients(db, mods) {
  const list = parseMods(mods);
  if (!list.length) return [];
  const st = db.prepare('SELECT ingredient_id AS ingredientId, quantity FROM modifier_options WHERE id = ?');
  const out = [];
  for (const m of list) {
    const o = Number(m.optionId) ? st.get(Number(m.optionId)) : null;
    const qty = Math.max(1, Math.round(Number(m.qty) || 1));
    if (o && o.ingredientId && o.quantity > 0) out.push({ ingredientId: o.ingredientId, quantity: o.quantity * qty, name: String(m.name || '') });
  }
  return out;
}

/** Costo de lo escogido en una unidad del producto (con la merma de cada ingrediente). */
function modifiersCost(db, mods) {
  const st = db.prepare('SELECT cost, waste_pct FROM ingredients WHERE id = ?');
  return modifierIngredients(db, mods).reduce((a, m) => { const i = st.get(m.ingredientId); return a + (i ? m.quantity * (i.cost || 0) * (1 + (i.waste_pct || 0) / 100) : 0); }, 0);
}

/** Configuración completa: grupos activos con sus opciones y qué grupos lleva cada producto. */
function listModifiers(db) {
  const groups = db.prepare('SELECT id, name, branch_id AS branchId, sort FROM modifier_groups WHERE active = 1 ORDER BY sort, name COLLATE NOCASE').all();
  const opts = db.prepare(`SELECT o.id, o.group_id AS groupId, o.name, o.price, o.ingredient_id AS ingredientId, o.quantity, o.available, o.sort,
      i.name AS ingredientName, i.unit AS ingredientUnit
    FROM modifier_options o LEFT JOIN ingredients i ON i.id = o.ingredient_id WHERE o.active = 1 ORDER BY o.sort, o.id`).all();
  const links = db.prepare(`SELECT l.product_id AS productId, l.group_id AS groupId, l.included, l.max_qty AS max, l.pooled, l.sort
    FROM product_modifier_groups l JOIN modifier_groups g ON g.id = l.group_id AND g.active = 1 ORDER BY l.product_id, l.sort, l.id`).all()
    .map(l => ({ ...l, pooled: Boolean(l.pooled), max: l.max === null || l.max === undefined ? null : l.max }));
  return {
    groups: groups.map(g => ({ ...g, options: opts.filter(o => o.groupId === g.id).map(o => ({ ...o, available: Boolean(o.available) })), products: links.filter(l => l.groupId === g.id).length })),
    links,
  };
}

module.exports = { initModifiers, parseMods, cleanMods, modifierIngredients, modifiersCost, listModifiers };
