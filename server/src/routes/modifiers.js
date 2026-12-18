/** /api/modifiers — grupos de opciones (toppings, salsas, frutas…) y qué grupos lleva cada producto. Ver ../modifiers.js */
const { Router } = require('express');
const { getDb } = require('../db');
const { requirePerm } = require('../auth');
const M = require('../modifiers');

const router = Router();
const EDIT = requirePerm('edit_menu');
const num = (v, d = 0) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : d; };

// Creado estando en otra sede (la heladería) o pedido para ella: queda en esa sede (vacío = la principal)
function sedeFor(db, req) {
  const b = Number(req.body && req.body.branchId);
  try {
    if (db.prepare('SELECT COUNT(*) AS c FROM branches').get().c < 2) return null;
    if (b === 1) return null;
    if (b > 1 && db.prepare('SELECT id FROM branches WHERE id = ?').get(b)) return b;
    const cur = Number(req.branchId || 0);
    return cur && cur !== 1 ? cur : null;
  } catch { return null; }
}
const changed = req => { try { req.app.io && req.app.io.emit('modifiers:updated', {}); } catch { /* sin socket */ } };

// Lo lee también la caja al vender (no requiere permiso de menú: son nombres y precios)
router.get('/', (req, res) => res.json(M.listModifiers(getDb())));

/** Guarda las opciones del grupo: actualiza las que ya existen (por id), crea las nuevas y retira las que se quitaron. */
function saveOptions(db, groupId, options) {
  const list = (Array.isArray(options) ? options : []).map((o, k) => ({
    id: Number(o && o.id) || 0,
    name: String((o && o.name) || '').trim().slice(0, 60),
    price: Math.max(0, Math.round(num(o && o.price))),
    ingredientId: Number(o && o.ingredientId) || null,
    quantity: Math.max(0, num(o && o.quantity)),
    available: !(o && o.available === false),
    sort: k,
  })).filter(o => o.name);
  for (const o of list) if (o.ingredientId && !db.prepare('SELECT id FROM ingredients WHERE id = ?').get(o.ingredientId)) throw new Error(`El ingrediente de "${o.name}" no existe`);
  const keep = [];
  const upd = db.prepare('UPDATE modifier_options SET name = ?, price = ?, ingredient_id = ?, quantity = ?, available = ?, sort = ?, active = 1 WHERE id = ? AND group_id = ?');
  const ins = db.prepare('INSERT INTO modifier_options (group_id, name, price, ingredient_id, quantity, available, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const o of list) {
    const q = o.ingredientId ? o.quantity : 0;
    if (o.id && upd.run(o.name, o.price, o.ingredientId, q, o.available ? 1 : 0, o.sort, o.id, groupId).changes) keep.push(o.id);
    else keep.push(Number(ins.run(groupId, o.name, o.price, o.ingredientId, q, o.available ? 1 : 0, o.sort).lastInsertRowid));
  }
  // Las quitadas no se borran: una cuenta abierta puede tenerlas escogidas y al enviarla a cocina se descuenta su ingrediente
  db.prepare(`UPDATE modifier_options SET active = 0 WHERE group_id = ? ${keep.length ? `AND id NOT IN (${keep.map(() => '?').join(',')})` : ''}`).run(groupId, ...keep);
}

router.post('/groups', EDIT, (req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Escribe el nombre del grupo (ej. Toppings)' });
  try {
    let id;
    db.transaction(() => {
      id = Number(db.prepare('INSERT INTO modifier_groups (name, branch_id, sort) VALUES (?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM modifier_groups))').run(name, sedeFor(db, req)).lastInsertRowid);
      saveOptions(db, id, req.body?.options);
    })();
    changed(req);
    res.status(201).json({ id, ...M.listModifiers(db) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.put('/groups/:id', EDIT, (req, res) => {
  const db = getDb();
  const g = db.prepare('SELECT id FROM modifier_groups WHERE id = ? AND active = 1').get(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Escribe el nombre del grupo' });
  try {
    db.transaction(() => {
      db.prepare('UPDATE modifier_groups SET name = ? WHERE id = ?').run(name, g.id);
      if (req.body?.options !== undefined) saveOptions(db, g.id, req.body.options);
    })();
    changed(req);
    res.json({ id: g.id, ...M.listModifiers(db) });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Retirar un grupo: deja de salir en los productos (lo ya vendido conserva lo que se escogió)
router.delete('/groups/:id', EDIT, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  db.transaction(() => {
    db.prepare('UPDATE modifier_groups SET active = 0 WHERE id = ?').run(id);
    db.prepare('DELETE FROM product_modifier_groups WHERE group_id = ?').run(id);
  })();
  changed(req);
  res.json(M.listModifiers(db));
});

// Agotar o volver a ofrecer una opción (ej. hoy no hay kiwi)
router.patch('/options/:id', EDIT, (req, res) => {
  const db = getDb();
  const r = db.prepare('UPDATE modifier_options SET available = ? WHERE id = ?').run(req.body?.available === false ? 0 : 1, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Opción no encontrada' });
  changed(req);
  res.json(M.listModifiers(db));
});

// Grupos que lleva un producto: [{ groupId, included, max, pooled }]
router.put('/products/:productId', EDIT, (req, res) => {
  const db = getDb();
  const p = db.prepare('SELECT id FROM products WHERE id = ?').get(Number(req.params.productId));
  if (!p) return res.status(404).json({ error: 'Producto no encontrado' });
  const seen = new Set();
  const list = (Array.isArray(req.body?.groups) ? req.body.groups : []).map(l => ({
    groupId: Number(l && l.groupId) || 0,
    included: Math.max(0, Math.min(50, Math.round(num(l && l.included)))),
    max: l && l.max !== null && l.max !== undefined && l.max !== '' && num(l.max) > 0 ? Math.min(99, Math.round(num(l.max))) : null,
    pooled: !(l && l.pooled === false),
  })).filter(l => l.groupId && !seen.has(l.groupId) && seen.add(l.groupId));
  for (const l of list) if (!db.prepare('SELECT id FROM modifier_groups WHERE id = ? AND active = 1').get(l.groupId)) return res.status(400).json({ error: 'Uno de los grupos ya no existe' });
  db.transaction(() => {
    db.prepare('DELETE FROM product_modifier_groups WHERE product_id = ?').run(p.id);
    const ins = db.prepare('INSERT INTO product_modifier_groups (product_id, group_id, included, max_qty, pooled, sort) VALUES (?, ?, ?, ?, ?, ?)');
    list.forEach((l, k) => ins.run(p.id, l.groupId, l.included, l.max !== null && l.max < l.included ? l.included : l.max, l.pooled ? 1 : 0, k));
  })();
  changed(req);
  res.json(M.listModifiers(db));
});

module.exports = router;
