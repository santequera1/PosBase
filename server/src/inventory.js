/**
 * Ingredientes, recetas e inventario de insumos (al estilo de Fudo).
 *
 *  - Ingrediente: nombre, categoría, unidad (unid, kg, g, l, ml, lb), costo por unidad, merma % y stock.
 *  - Receta: cada producto puede llevar ingredientes con su cantidad (en la unidad del ingrediente).
 *    Costo del producto = Σ cantidad × costo × (1 + merma). Ese costo se guarda en products.cost, que ya usan
 *    la contabilidad (costo de ventas con inventario permanente) y los informes.
 *  - Al vender (cuando el producto sale a cocina o se cobra en el POS) se descuentan los ingredientes del stock;
 *    al anular la venta se devuelven. Compras, mermas, ajustes y conteos quedan en ingredient_movements.
 *  - Preparación (receta por tanda, ej. masa de churros): un ingrediente con su receta y lo que rinde una tanda
 *    (batch_yield, en la unidad del ingrediente). Su costo sale solo de la receta y, si no lleva stock propio, al vender
 *    un producto que la usa se descuentan sus ingredientes en proporción (también si una preparación lleva otra).
 *    Las sub-recetas viejas (sin rendimiento) solo informan el costo, como antes.
 */
const UNITS = ['unid', 'kg', 'g', 'l', 'ml', 'lb', 'oz'];
const KINDS = { compra: 'Compra', venta: 'Venta', devolucion: 'Devolución por anulación', ajuste: 'Ajuste', merma: 'Merma / pérdida', conteo: 'Conteo de inventario', inicial: 'Stock inicial' };

function initInventory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Varios',
      unit TEXT NOT NULL DEFAULT 'unid',
      cost REAL NOT NULL DEFAULT 0,
      waste_pct REAL NOT NULL DEFAULT 0,
      stock REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 0,
      track_stock INTEGER NOT NULL DEFAULT 1,
      supplier_id INTEGER,
      notes TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
    );
    CREATE TABLE IF NOT EXISTS recipe_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      quantity REAL NOT NULL,
      UNIQUE(product_id, ingredient_id)
    );
    CREATE TABLE IF NOT EXISTS ingredient_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      date TEXT NOT NULL,
      kind TEXT NOT NULL,
      quantity REAL NOT NULL,
      stock_after REAL,
      unit_cost REAL,
      total_cost REAL,
      order_id INTEGER,
      supplier_id INTEGER,
      notes TEXT DEFAULT '',
      user_name TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
    );
    -- Sub-receta de un ingrediente elaborado (ej. cebolla caramelizada = azúcar + cebolla cruda + mantequilla)
    CREATE TABLE IF NOT EXISTS ingredient_components (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      component_id INTEGER NOT NULL REFERENCES ingredients(id),
      quantity REAL NOT NULL,
      UNIQUE(ingredient_id, component_id)
    );
    CREATE INDEX IF NOT EXISTS idx_recipe_product ON recipe_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_ingmov_ing ON ingredient_movements(ingredient_id, date);
    CREATE INDEX IF NOT EXISTS idx_ingmov_order ON ingredient_movements(order_id);
  `);
  // Costo unitario del producto al momento de la venta (para que la ganancia histórica no cambie con los precios nuevos)
  if (!db.prepare('PRAGMA table_info(order_items)').all().some(c => c.name === 'unit_cost')) db.exec('ALTER TABLE order_items ADD COLUMN unit_cost REAL');
  // Lo que rinde una tanda de la preparación (en la unidad del ingrediente); vacío = no es preparación
  if (!db.prepare('PRAGMA table_info(ingredients)').all().some(c => c.name === 'batch_yield')) db.exec('ALTER TABLE ingredients ADD COLUMN batch_yield REAL');
  // Sede del ingrediente (vacío = del negocio): en otra sede (la heladería) Ingredientes e Inventario muestran solo los suyos
  if (!db.prepare('PRAGMA table_info(ingredients)').all().some(c => c.name === 'branch_id')) db.exec('ALTER TABLE ingredients ADD COLUMN branch_id INTEGER');
}

const round2 = n => Math.round(n * 1000) / 1000;
const today = db => db.prepare("SELECT date('now', '-5 hours') AS d").get().d;

const ING_SELECT = `SELECT i.id, i.name, i.category, i.unit, i.cost, i.waste_pct AS wastePct, i.stock, i.min_stock AS minStock, i.track_stock AS trackStock,
  i.supplier_id AS supplierId, s.name AS supplierName, i.notes, i.active, i.created_at AS createdAt, i.batch_yield AS batchYield, i.branch_id AS branchId,
  (SELECT COUNT(*) FROM recipe_items r WHERE r.ingredient_id = i.id) AS usedIn,
  (SELECT COUNT(*) FROM ingredient_components c WHERE c.component_id = i.id) AS usedInPreps
  FROM ingredients i LEFT JOIN suppliers s ON s.id = i.supplier_id`;
const mapIng = r => r && ({ ...r, trackStock: Boolean(r.trackStock), active: Boolean(r.active), isPrep: r.batchYield > 0, low: Boolean(r.trackStock) && r.stock <= (r.minStock || 0) });

/** Costo efectivo por unidad del ingrediente incluyendo la merma. */
const effCost = i => (i.cost || 0) * (1 + (i.waste_pct ?? i.wastePct ?? 0) / 100);

function recipeOf(db, productId) {
  return db.prepare(`SELECT r.id, r.ingredient_id AS ingredientId, r.quantity, i.name, i.unit, i.cost, i.waste_pct AS wastePct, i.stock, i.track_stock AS trackStock
    FROM recipe_items r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.product_id = ? ORDER BY i.name`).all(productId)
    .map(r => ({ ...r, trackStock: Boolean(r.trackStock), lineCost: Math.round(r.quantity * effCost(r)) }));
}
const recipeCost = (db, productId) => recipeOf(db, productId).reduce((a, r) => a + r.quantity * effCost(r), 0);

/** Guarda en products.cost el costo de la receta (si el producto tiene receta). */
function syncProductCost(db, productId) {
  const has = db.prepare('SELECT COUNT(*) AS c FROM recipe_items WHERE product_id = ?').get(productId).c;
  if (has) db.prepare('UPDATE products SET cost = ? WHERE id = ?').run(Math.round(recipeCost(db, productId)), productId);
}
/** Rendimiento de una preparación (null si no es preparación). */
const prepYield = (db, ingredientId) => { const r = db.prepare('SELECT batch_yield AS y FROM ingredients WHERE id = ?').get(ingredientId); return r && r.y > 0 ? r.y : null; };
/** Costo por unidad de una preparación: costo de la tanda ÷ lo que rinde. */
function prepUnitCost(db, ingredientId) {
  const y = prepYield(db, ingredientId);
  if (!y) return null;
  const batch = db.prepare('SELECT c.quantity, i.cost, i.waste_pct FROM ingredient_components c JOIN ingredients i ON i.id = c.component_id WHERE c.ingredient_id = ?').all(ingredientId)
    .reduce((a, r) => a + r.quantity * effCost(r), 0);
  return Math.round((batch / y) * 10000) / 10000;
}
/**
 * Un ingrediente cambió de costo: se recalculan las preparaciones que lo llevan (y las que llevan esas, hasta 5 niveles)
 * y el costo de todos los productos afectados.
 */
function syncCostsForIngredient(db, ingredientId, depth = 0) {
  for (const r of db.prepare('SELECT DISTINCT product_id AS id FROM recipe_items WHERE ingredient_id = ?').all(ingredientId)) syncProductCost(db, r.id);
  if (depth > 5) return;
  for (const p of db.prepare('SELECT DISTINCT c.ingredient_id AS id FROM ingredient_components c JOIN ingredients i ON i.id = c.ingredient_id WHERE c.component_id = ? AND i.batch_yield > 0').all(ingredientId)) {
    const cost = prepUnitCost(db, p.id);
    if (cost === null) continue;
    db.prepare('UPDATE ingredients SET cost = ? WHERE id = ?').run(cost, p.id);
    syncCostsForIngredient(db, p.id, depth + 1);
  }
}
/** ¿La preparación `prepId` llega a usar (directa o indirectamente) el ingrediente `componentId`? Evita recetas en círculo. */
function usesIngredient(db, prepId, componentId, depth = 0) {
  if (prepId === componentId) return true;
  if (depth > 6) return true;
  return db.prepare('SELECT component_id AS id FROM ingredient_components WHERE ingredient_id = ?').all(prepId).some(r => usesIngredient(db, r.id, componentId, depth + 1));
}
/**
 * Guarda la receta de una preparación: lo que rinde una tanda y sus ingredientes (cantidades por tanda, en la unidad de cada
 * ingrediente). Sin ingredientes deja de ser preparación. La preparación no lleva stock propio: al vender se descuentan sus ingredientes.
 */
function savePreparation(db, ingredientId, batchYield, items) {
  const y = Number(batchYield);
  const list = (items || []).map(i => ({ componentId: Number(i.componentId), quantity: Number(i.quantity) })).filter(i => i.componentId && i.quantity > 0);
  if (list.length && !(y > 0)) throw new Error('Escribe cuánto rinde una tanda');
  for (const i of list) {
    if (!db.prepare('SELECT id FROM ingredients WHERE id = ?').get(i.componentId)) throw new Error('Un ingrediente de la receta no existe');
    if (usesIngredient(db, i.componentId, ingredientId)) throw new Error('Una preparación no puede llevarse a sí misma (ni a otra que la lleve)');
  }
  db.transaction(() => {
    db.prepare('DELETE FROM ingredient_components WHERE ingredient_id = ?').run(ingredientId);
    const ins = db.prepare('INSERT INTO ingredient_components (ingredient_id, component_id, quantity) VALUES (?, ?, ?) ON CONFLICT(ingredient_id, component_id) DO UPDATE SET quantity = quantity + excluded.quantity');
    for (const i of list) ins.run(ingredientId, i.componentId, i.quantity);
    if (list.length) {
      db.prepare('UPDATE ingredients SET batch_yield = ?, track_stock = 0 WHERE id = ?').run(y, ingredientId);
      db.prepare('UPDATE ingredients SET cost = ? WHERE id = ?').run(prepUnitCost(db, ingredientId), ingredientId);
    } else db.prepare('UPDATE ingredients SET batch_yield = NULL WHERE id = ?').run(ingredientId);
    syncCostsForIngredient(db, ingredientId);
  })();
}

/** Movimiento de inventario: cambia el stock (si se controla) y deja el registro. */
function move(db, ingredientId, quantity, kind, { orderId = null, unitCost = null, totalCost = null, supplierId = null, notes = '', user = '', date = null, docId = null } = {}) {
  const ing = db.prepare('SELECT id, stock, track_stock FROM ingredients WHERE id = ?').get(ingredientId);
  if (!ing) return null;
  const after = ing.track_stock ? round2(ing.stock + quantity) : ing.stock;
  if (ing.track_stock) db.prepare('UPDATE ingredients SET stock = ? WHERE id = ?').run(after, ingredientId);
  db.prepare(`INSERT INTO ingredient_movements (ingredient_id, date, kind, quantity, stock_after, unit_cost, total_cost, order_id, supplier_id, notes, user_name, doc_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ingredientId, date || today(db), kind, round2(quantity), after, unitCost, totalCost, orderId, supplierId, notes || '', user || '', docId || null);
  return after;
}

/**
 * Descuenta `qty` de un ingrediente por una venta (con su merma). Si es una preparación sin stock propio, descuenta sus
 * ingredientes en proporción a lo que rinde la tanda (y así con las preparaciones que lleve adentro).
 */
function consumeIngredient(db, ingredientId, qty, { orderId, user, via = '', note = '' }, depth = 0) {
  const ing = db.prepare('SELECT id, name, waste_pct AS w, track_stock AS t, batch_yield AS y FROM ingredients WHERE id = ?').get(ingredientId);
  if (!ing) return;
  const gross = qty * (1 + (ing.w || 0) / 100);
  if (ing.y > 0 && !ing.t && depth < 6) {
    const comps = db.prepare('SELECT component_id AS id, quantity FROM ingredient_components WHERE ingredient_id = ?').all(ing.id);
    if (comps.length) {
      for (const c of comps) consumeIngredient(db, c.id, gross * (c.quantity / ing.y), { orderId, user, via: ing.name }, depth + 1);
      return;
    }
  }
  move(db, ing.id, -gross, 'venta', { orderId, user, notes: via ? `Preparación: ${via}` : note });
}
/**
 * Venta: descuenta los ingredientes de la receta de cada producto vendido y los de lo que el cliente escogió (toppings,
 * salsas… ver modifiers.js). items = [{ productId, quantity, modifiers? }].
 */
function consumeForSale(db, orderId, items, user) {
  const M = require('./modifiers');
  // El costo de la línea suma el de lo escogido
  for (const r of db.prepare('SELECT oi.id, oi.modifiers, COALESCE(p.cost, 0) AS cost FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ? AND oi.unit_cost IS NULL AND oi.modifiers IS NOT NULL').all(orderId)) {
    db.prepare('UPDATE order_items SET unit_cost = ? WHERE id = ?').run(Math.round(r.cost + M.modifiersCost(db, r.modifiers)), r.id);
  }
  db.prepare('UPDATE order_items SET unit_cost = (SELECT COALESCE(p.cost, 0) FROM products p WHERE p.id = order_items.product_id) WHERE order_id = ? AND unit_cost IS NULL').run(orderId);
  for (const it of items || []) {
    const pid = Number(it.productId); if (!pid) continue;
    const qty = Math.max(0, Number(it.quantity) || 0); if (!qty) continue;
    for (const r of db.prepare('SELECT ingredient_id AS id, quantity FROM recipe_items WHERE product_id = ?').all(pid)) {
      consumeIngredient(db, r.id, r.quantity * qty, { orderId, user });
    }
    for (const m of M.modifierIngredients(db, it.modifiers)) consumeIngredient(db, m.ingredientId, m.quantity * qty, { orderId, user, note: `Escogido: ${m.name}` });
  }
}
/** Anulación: devuelve lo descontado por esa venta (una sola vez). */
function restoreForOrder(db, orderId, user) {
  if (db.prepare("SELECT COUNT(*) AS c FROM ingredient_movements WHERE order_id = ? AND kind = 'devolucion'").get(orderId).c) return;
  for (const r of db.prepare("SELECT ingredient_id AS id, SUM(quantity) AS q FROM ingredient_movements WHERE order_id = ? AND kind = 'venta' GROUP BY ingredient_id").all(orderId)) {
    if (r.q < 0) move(db, r.id, -r.q, 'devolucion', { orderId, user });
  }
}

/**
 * Rentabilidad por producto en un período: unidades, venta, costo (costo actual del producto) y ganancia.
 * La venta es el precio de cada línea (antes de descuentos de la cuenta); el total de descuentos se informa aparte.
 */
function profitability(db, { from, to, branchSql = '', branchParams = [] }) {
  const rows = db.prepare(`SELECT oi.product_id AS productId, MAX(oi.name) AS name, p.category_id AS categoryId, c.name AS category,
      SUM(oi.quantity) AS units, SUM(oi.quantity * oi.price) AS revenue, COALESCE(p.cost, 0) AS unitCost,
      SUM(oi.quantity * COALESCE(oi.unit_cost, p.cost, 0)) AS soldCost,
      (SELECT COUNT(*) FROM recipe_items r WHERE r.product_id = oi.product_id) AS recipeItems
    FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN products p ON p.id = oi.product_id LEFT JOIN categories c ON c.id = p.category_id
    WHERE o.status = 'delivered' AND date(o.created_at) BETWEEN ? AND ? ${branchSql}
    GROUP BY oi.product_id ORDER BY revenue DESC`).all(from, to, ...branchParams);
  const products = rows.map(r => {
    const cost = Math.round(r.soldCost || 0);
    const profit = r.revenue - cost;
    return { ...r, hasRecipe: r.recipeItems > 0, hasCost: r.unitCost > 0, cost, profit, margin: r.revenue ? Math.round((profit / r.revenue) * 1000) / 10 : 0, foodCost: r.revenue ? Math.round((cost / r.revenue) * 1000) / 10 : 0 };
  });
  const disc = db.prepare(`SELECT COALESCE(SUM(o.discount), 0) AS d FROM orders o WHERE o.status = 'delivered' AND date(o.created_at) BETWEEN ? AND ? ${branchSql}`).get(from, to, ...branchParams).d;
  const revenue = products.reduce((a, p) => a + p.revenue, 0);
  const cost = products.reduce((a, p) => a + p.cost, 0);
  const withoutCost = products.filter(p => !p.hasCost);
  const byCategory = {};
  for (const p of products) {
    const k = p.category || 'Sin categoría';
    byCategory[k] = byCategory[k] || { category: k, units: 0, revenue: 0, cost: 0, profit: 0 };
    byCategory[k].units += p.units; byCategory[k].revenue += p.revenue; byCategory[k].cost += p.cost; byCategory[k].profit += p.profit;
  }
  return {
    from, to, products,
    categories: Object.values(byCategory).map(c => ({ ...c, margin: c.revenue ? Math.round((c.profit / c.revenue) * 1000) / 10 : 0 })).sort((a, b) => b.profit - a.profit),
    totals: { revenue, cost, profit: revenue - cost, discounts: disc, profitAfterDiscounts: revenue - cost - disc, margin: revenue ? Math.round(((revenue - cost) / revenue) * 1000) / 10 : 0, foodCost: revenue ? Math.round((cost / revenue) * 1000) / 10 : 0 },
    withoutCost: { count: withoutCost.length, revenue: withoutCost.reduce((a, p) => a + p.revenue, 0) },
  };
}

/**
 * Sub-receta de un ingrediente con el costo de cada componente (incluye su merma).
 * En una preparación las cantidades son por tanda: batchCost = costo de la tanda y cost = costo por unidad (tanda ÷ rinde).
 */
function componentsOf(db, ingredientId) {
  const rows = db.prepare(`SELECT c.id, c.component_id AS componentId, c.quantity, i.name, i.unit, i.cost, i.waste_pct AS wastePct, i.batch_yield AS batchYield
    FROM ingredient_components c JOIN ingredients i ON i.id = c.component_id WHERE c.ingredient_id = ? ORDER BY i.name`).all(ingredientId)
    .map(r => ({ ...r, isPrep: r.batchYield > 0, lineCost: Math.round(r.quantity * effCost(r)) }));
  const batch = rows.reduce((a, r) => a + r.quantity * effCost(r), 0);
  const y = prepYield(db, ingredientId);
  return { items: rows, batchYield: y, batchCost: Math.round(batch), cost: Math.round(y ? batch / y : batch) };
}

module.exports = {
  componentsOf, UNITS, KINDS, initInventory, ING_SELECT, mapIng, effCost, recipeOf, recipeCost, syncProductCost, syncCostsForIngredient, move, consumeForSale, restoreForOrder, profitability,
  savePreparation, prepUnitCost };
