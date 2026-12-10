/**
 * Sedes (sucursales): un mismo sistema administra varios locales, por ejemplo el restaurante y la heladería de al lado.
 *
 *  - Cada petición trabaja sobre una sede activa (encabezado X-Branch-Id que manda la app; si no llega, la primera sede activa).
 *    Se guarda en un contexto por petición (AsyncLocalStorage), así "la caja abierta", las mesas, la cocina y las ventas
 *    se resuelven solas para la sede correcta sin pasarla a cada función.
 *  - Cada sede tiene su propia caja (turnos), salones y mesas, pedidos e impresoras.
 *  - El menú es compartido: desde una sede se pueden vender productos de la otra en la misma cuenta. Cada categoría puede
 *    marcarse con su sede de origen (para informes y para ordenar el catálogo).
 *  - Con una sola sede todo funciona igual que antes.
 */
const { AsyncLocalStorage } = require('async_hooks');

const ctx = new AsyncLocalStorage();

function hasCol(db, table, col) { return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col); }
function addCol(db, table, col, def) { if (!hasCol(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); }

function initBranches(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      address TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      invoice_prefix TEXT DEFAULT '',
      color TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
    );
  `);
  if (!db.prepare('SELECT id FROM branches LIMIT 1').get()) {
    const r = db.prepare("SELECT value FROM settings WHERE key = 'businessName'").get();
    db.prepare('INSERT INTO branches (id, name, sort_order) VALUES (1, ?, 1)').run((r && r.value) || 'Sede principal');
  }
  // Lo existente queda en la sede 1
  for (const t of ['orders', 'cash_shifts', 'rooms', 'expenses', 'printers']) {
    try { addCol(db, t, 'branch_id', 'INTEGER DEFAULT 1'); } catch { /* la tabla aún no existe */ }
  }
  try { addCol(db, 'categories', 'branch_id', 'INTEGER'); } catch { /* sin categorías */ }
  // Sede fija de un usuario o de una ficha de Personal (vacío = todas), logo del recibo de cada sede y sede de cada agente de impresión
  try { addCol(db, 'users', 'branch_id', 'INTEGER'); } catch { /* sin usuarios */ }
  try { addCol(db, 'employees', 'branch_id', 'INTEGER'); } catch { /* sin personal */ }
  try { addCol(db, 'branches', 'receipt_logo', 'TEXT'); } catch { /* */ }
  // Marca propia de una sede (logos, colores y letras): JSON con lo que cambia frente a la marca general
  try { addCol(db, 'branches', 'brand', 'TEXT'); } catch { /* */ }
  try { addCol(db, 'print_agents', 'branch_id', 'INTEGER'); } catch { /* la tabla aún no existe */ }
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_orders_branch ON orders(branch_id, created_at)'); } catch { /* */ }
}

const parseLogo = v => { try { const l = JSON.parse(v || 'null'); return l && l.on && l.w && l.h && l.data ? l : null; } catch { return null; } };
const mapBranch = r => ({ id: r.id, name: r.name, address: r.address || '', phone: r.phone || '', invoicePrefix: r.invoice_prefix || '', color: r.color || '', active: Boolean(r.active), sortOrder: r.sort_order, receiptLogo: parseLogo(r.receipt_logo), hasBrand: Boolean(r.brand) });

/** Ids de las sedes activas. */
const activeBranchIds = db => { try { return db.prepare('SELECT id FROM branches WHERE active = 1 ORDER BY sort_order, id').all().map(r => Number(r.id)); } catch { return [1]; } };
/**
 * SQL de la sede que prepara un producto del pedido: la sede de origen de su categoría (si está activa); si no tiene,
 * la sede del pedido. Así el helado que se pide en una mesa del restaurante sale en la cocina e impresora de la heladería.
 * catAlias = alias de categories, orderAlias = alias de orders (los dos con LEFT JOIN).
 */
function originSql(db, catAlias = 'c', orderAlias = 'o') {
  const ids = activeBranchIds(db).filter(Number.isInteger);
  const own = `COALESCE(${orderAlias}.branch_id, 1)`;
  return ids.length > 1 ? `(CASE WHEN ${catAlias}.branch_id IN (${ids.join(',')}) THEN ${catAlias}.branch_id ELSE ${own} END)` : own;
}
/** Sede fija del usuario (aunque esté en preparación); null = puede trabajar en todas. */
function userBranchId(db, userId) {
  try {
    const r = db.prepare('SELECT u.branch_id AS b FROM users u JOIN branches br ON br.id = u.branch_id WHERE u.id = ?').get(Number(userId));
    return r && r.b ? Number(r.b) : null;
  } catch { return null; }
}
/**
 * El administrador puede entrar a una sede inactiva ("en preparación") para montarla: mesas, caja, impresoras, menú.
 * El resto del personal no la ve hasta que se active. Se llama desde auth, ya con el usuario identificado.
 */
function adminPreviewBranch(db, req) {
  const asked = Number(req.get('X-Branch-Id') || req.query.branchId || 0);
  if (!asked || asked === req.branchId) return;
  try {
    if (!db.prepare('SELECT id FROM branches WHERE id = ? AND active = 0').get(asked)) return;
  } catch { return; }
  const s = ctx.getStore();
  if (s) s.branchId = asked;
  req.branchId = asked;
}
/** Fija la sede de la petición en curso (la de un usuario atado a una sede, aunque la app pida otra). */
function forceBranch(req, branchId) {
  const s = ctx.getStore();
  if (s) { s.branchId = branchId; s.locked = true; }
  req.branchId = branchId;
}
const listBranches = (db, all = false) => db.prepare(`SELECT * FROM branches ${all ? '' : 'WHERE active = 1'} ORDER BY sort_order, id`).all().map(mapBranch);

/** Middleware: fija la sede activa de la petición. */
let cache = { at: 0, ids: [1] };
function branchMiddleware(getDb) {
  return (req, res, next) => {
    const now = Date.now();
    if (now - cache.at > 5000) { try { cache = { at: now, ids: getDb().prepare('SELECT id FROM branches WHERE active = 1 ORDER BY sort_order, id').all().map(r => r.id) }; } catch { cache = { at: now, ids: [1] }; } }
    const asked = Number(req.get('X-Branch-Id') || req.query.branchId || 0);
    const branchId = cache.ids.includes(asked) ? asked : (cache.ids[0] || 1);
    req.branchId = branchId;
    ctx.run({ branchId }, () => next());
  };
}
/** Se llama al crear o editar sedes para que el cambio aplique de inmediato. */
const invalidateCache = () => { cache = { at: 0, ids: cache.ids }; };

/** Sede activa de la petición en curso (1 si no hay contexto, por ejemplo en tareas internas). */
function currentBranch() { const s = ctx.getStore(); return (s && s.branchId) || 1; }

/**
 * Condición SQL por sede. q.branch === 'all' → todas; un número → esa sede; si no, la sede activa.
 * Devuelve { sql: 'AND o.branch_id = ?', params: [id] } o { sql: '', params: [] }.
 */
function branchWhere(alias, q = {}) {
  const col = alias ? `COALESCE(${alias}.branch_id, 1)` : 'COALESCE(branch_id, 1)';
  // Usuario atado a una sede: solo ve la suya, aunque pida "todas" u otra
  const s = ctx.getStore();
  if (s && s.locked) return { sql: ` AND ${col} = ?`, params: [s.branchId] };
  if (q && q.branch === 'all') return { sql: '', params: [] };
  const id = q && q.branch && Number(q.branch) > 0 ? Number(q.branch) : currentBranch();
  return { sql: ` AND ${col} = ?`, params: [id] };
}

/**
 * Marca por sede: la sede principal (la 1) usa la marca general (Configuración → Marca); cada otra sede puede tener
 * su propio logo, colores y letras. Lo que la sede no cambia se toma de la marca general.
 */
const BRAND_KEYS = ['logoUrl', 'logoDarkUrl', 'logoSmallUrl', 'logoLoginUrl', 'faviconUrl', 'appleIconUrl', 'loginImageUrl', 'ogImageUrl', 'theme'];
function readBrand(db, branchId) {
  if (!branchId || Number(branchId) === 1) return null;
  try { const r = db.prepare('SELECT brand FROM branches WHERE id = ?').get(Number(branchId)); const b = r && r.brand ? JSON.parse(r.brand) : null; return b && typeof b === 'object' ? b : null; } catch { return null; }
}
/** Sede cuya marca se edita en esta petición (null = la marca general): una sede distinta de la principal cuando hay varias. */
function brandTarget(db, req) {
  const id = Number(req.branchId || 0);
  if (!id || id === 1) return null;
  try { return db.prepare('SELECT COUNT(*) AS c FROM branches').get().c > 1 && db.prepare('SELECT id FROM branches WHERE id = ?').get(id) ? id : null; } catch { return null; }
}
function writeBrand(db, branchId, patch) {
  const cur = readBrand(db, branchId) || {};
  for (const [k, v] of Object.entries(patch)) { if (!BRAND_KEYS.includes(k)) continue; if (v === null || v === '') delete cur[k]; else cur[k] = v; }
  db.prepare('UPDATE branches SET brand = ? WHERE id = ?').run(Object.keys(cur).length ? JSON.stringify(cur) : null, Number(branchId));
  return cur;
}
/** Mezcla la marca de la sede sobre un objeto de ajustes (theme va como texto JSON, igual que en settings). */
function withBranchBrand(db, branchId, settings, themeAsObject = false) {
  const b = readBrand(db, branchId);
  if (!b) return settings;
  const out = { ...settings };
  for (const k of BRAND_KEYS) if (b[k] !== undefined && b[k] !== '') out[k] = k === 'theme' ? (themeAsObject ? b.theme : JSON.stringify(b.theme)) : b[k];
  out.brandBranchId = Number(branchId);
  return out;
}

module.exports = { BRAND_KEYS, readBrand, brandTarget, writeBrand, withBranchBrand, ctx, initBranches, listBranches, mapBranch, branchMiddleware, currentBranch, branchWhere, invalidateCache, activeBranchIds, originSql, userBranchId, forceBranch, adminPreviewBranch, parseLogo };
