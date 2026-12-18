const { Router } = require('express');
const { getDb } = require('../db');
const { registerAttendanceForShift, closeAttendanceForShift, getOpenShift } = require('../cashHelpers');
const { currentBranch } = require('../branches');
const { requirePerm } = require('../auth');
const L = require('../ledger');

const router = Router();
router.use(L.syncOnWrite(getDb));

// Calculate live stats for a shift (STRICTLY isolated by shift_id)
function getShiftLiveStats(db, shift) {
  if (!shift || !shift.id) return null;

  // Sales totals strictly for this shift
  const orders = db.prepare(`
    SELECT id, payment_method, total, COALESCE(tip, 0) AS tip, payment_split, payment_status, status, COALESCE(change_due, 0) AS change_due, change_method
    FROM orders
    WHERE status NOT IN ('cancelled', 'open') AND shift_id = ?
  `).all(shift.id);

  let cashSales = 0;
  let debitSales = 0;
  let creditSales = 0;
  let transferSales = 0;
  let platformSales = 0;
  let pendingSales = 0;
  let totalOrders = orders.length;
  let totalSales = 0;
  // Propinas (se cobran junto con la venta y entran al mismo medio de pago, pero se muestran aparte)
  const tips = { cash: 0, transfer: 0, card: 0, platform: 0 };
  const tipKey = m => (m === 'cash' ? 'cash' : m === 'transfer' ? 'transfer' : m === 'platform' ? 'platform' : 'card');
  // Vueltos de transferencias de más entregados en efectivo: la transferencia completa está en el banco y el vuelto salió de la caja
  let changeReturned = 0;
  const changeOrders = [];

  for (const o of orders) {
    totalSales += o.total;
    // Sin pagar (a crédito, domicilio por cobrar, cuenta en curso): no entra a ningún medio de pago todavía
    if (o.payment_status !== 'paid') { pendingSales += o.total; continue; }
    if (o.change_due > 0 && o.change_method !== 'transfer') { changeReturned += o.change_due; changeOrders.push({ id: o.id, amount: o.change_due }); }
    if (o.tip > 0) { let m = o.payment_method; const sp0 = require('../paymentSplit').splitParts(o.payment_split); if (sp0.length) m = sp0[0].method; tips[tipKey(m)] += o.tip; }
    if (o.payment_split) {
      try {
        const split = typeof o.payment_split === 'string' ? JSON.parse(o.payment_split) : o.payment_split;
        const addSplit = (m, amt) => {
          if (m === 'cash') cashSales += amt;
          else if (m === 'card_debit') debitSales += amt;
          else if (m === 'card_credit' || m === 'card') creditSales += amt;
          else if (m === 'transfer') transferSales += amt;
          else if (m === 'platform') platformSales += amt;
        };
        const sps = require('../paymentSplit').splitParts(split);
        if (sps.length) { for (const p of sps) addSplit(p.method, p.amount); continue; }
      } catch (e) {
        // fallback
      }
    }

    if (o.payment_method === 'cash') cashSales += o.total;
    else if (o.payment_method === 'card_debit') debitSales += o.total;
    else if (o.payment_method === 'card_credit' || o.payment_method === 'card') creditSales += o.total;
    else if (o.payment_method === 'transfer') transferSales += o.total;
    else if (o.payment_method === 'platform') platformSales += o.total;
  }

  // Cash Movements (Withdrawals / Deposits) strictly for this shift
  const movements = db.prepare(`SELECT * FROM cash_movements WHERE shift_id = ? ORDER BY created_at DESC`).all(shift.id);
  let totalWithdrawals = 0;
  let totalDeposits = 0;

  for (const m of movements) {
    if (m.type === 'withdrawal') totalWithdrawals += m.amount;
    else if (m.type === 'deposit') totalDeposits += m.amount;
  }

  // Flavors / products breakdown strictly for this shift
  const flavorStats = db.prepare(`
    SELECT
      oi.name,
      oi.size,
      CASE WHEN oi.modifiers IS NULL THEN oi.flavors END AS flavors,
      SUM(oi.quantity) as qty,
      SUM(oi.quantity * oi.price) as revenue
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE o.status != 'cancelled' AND o.shift_id = ?
    GROUP BY oi.name, oi.size, CASE WHEN oi.modifiers IS NULL THEN oi.flavors END
    ORDER BY qty DESC
  `).all(shift.id);

  const initialCash = shift.initial_cash !== undefined ? shift.initial_cash : (shift.initialCash || 0);
  const totalTips = tips.cash + tips.transfer + tips.card + tips.platform;
  // Efectivo esperado: base + ventas en efectivo + propinas en efectivo + ingresos − retiros
  const expectedCash = initialCash + cashSales + tips.cash + totalDeposits - totalWithdrawals - changeReturned;
  // Arqueo por medio de pago (lo que el sistema dice que debe haber en cada medio)
  const expectedByMethod = { cash: expectedCash, transfer: transferSales + tips.transfer + changeReturned, card: debitSales + creditSales + tips.card };

  return {
    ...shift,
    cashierName: shift.cashier_name || shift.cashierName || 'Cajero',
    initialCash,
    cashSales,
    debitSales,
    creditSales,
    transferSales,
    platformSales,
    pendingSales,
    totalSales,
    totalOrders,
    totalWithdrawals,
    totalDeposits,
    expectedCash,
    changeReturned,
    changeOrders,
    tips,
    totalTips,
    expectedByMethod,
    movements,
    flavorStats,
  };
}

// Get current open shift
router.get('/current', (req, res) => {
  const db = getDb();
  const shift = getOpenShift(db);

  if (!shift) {
    return res.json(null);
  }

  const live = getShiftLiveStats(db, shift);
  res.json(live);
});

// Register cash movement (withdrawal / deposit)
router.post('/movement', requirePerm('cash_withdrawals'), (req, res) => {
  const { shiftId, type = 'withdrawal', amount, reason, cashierName } = req.body;
  if (!amount || amount <= 0 || !reason?.trim()) {
    return res.status(400).json({ error: 'Monto y motivo del retiro son requeridos' });
  }

  const db = getDb();
  let shift = shiftId
    ? db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(shiftId)
    : getOpenShift(db);

  if (!shift) {
    return res.status(404).json({ error: 'No hay turno abierto' });
  }

  const name = cashierName || req.user?.name || shift.cashier_name || 'Cajero';
  const result = db.prepare(`
    INSERT INTO cash_movements (shift_id, type, amount, reason, cashier_name, created_at)
    VALUES (?, ?, ?, ?, ?, datetime('now', '-5 hours'))
  `).run(shift.id, type, Number(amount), reason.trim(), name);

  const movement = db.prepare('SELECT * FROM cash_movements WHERE id = ?').get(result.lastInsertRowid);
  const live = getShiftLiveStats(db, shift);

  res.status(201).json({ movement, shift: live });
});

// Get movements for a shift
router.get('/movements', (req, res) => {
  const { shiftId } = req.query;
  const db = getDb();
  let shift = shiftId
    ? db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(shiftId)
    : getOpenShift(db);

  if (!shift) return res.json([]);
  const movements = db.prepare('SELECT * FROM cash_movements WHERE shift_id = ? ORDER BY created_at DESC').all(shift.id);
  res.json(movements);
});

// Open a new shift
router.post('/open', requirePerm('shift'), (req, res) => {
  const { initialCash = 0, cashierName, notes = '' } = req.body;
  const db = getDb();

  // Si ya hay una caja abierta no se abre otra (antes la anterior se cerraba sola, sin contar el dinero)
  const already = db.prepare("SELECT id, cashier_name FROM cash_shifts WHERE status = 'open' AND COALESCE(branch_id, 1) = ?").get(currentBranch());
  if (already) return res.status(409).json({ error: `Ya hay una caja abierta (arqueo #${already.id}, ${already.cashier_name}). Ciérrala o anúlala antes de abrir otra.` });

  const name = cashierName || req.user?.name || 'Caja';
  const result = db.prepare(`
    INSERT INTO cash_shifts (user_id, cashier_name, opened_at, initial_cash, status, notes, branch_id)
    VALUES (?, ?, datetime('now', '-5 hours'), ?, 'open', ?, ?)
  `).run(req.user?.id || 1, name, Number(initialCash) || 0, notes, currentBranch());

  const shift = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(result.lastInsertRowid);
  registerAttendanceForShift(db, shift, req.user);
  res.json(getShiftLiveStats(db, shift));
});

// Corregir la apertura de la caja abierta: hora de apertura y monto inicial
router.patch('/:id', requirePerm('shift'), (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(Number(req.params.id));
  if (!s) return res.status(404).json({ error: 'Arqueo no encontrado' });
  if (s.status !== 'open') return res.status(400).json({ error: 'Solo se corrige la apertura de la caja abierta' });
  const b = req.body || {};
  const sets = [], vals = [];
  if (b.openedAt !== undefined) {
    const v = String(b.openedAt).trim().replace('T', ' ').slice(0, 16);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v)) return res.status(400).json({ error: 'Hora de apertura inválida' });
    const now = db.prepare("SELECT datetime('now', '-5 hours') AS n").get().n;
    if (v + ':00' > now) return res.status(400).json({ error: 'La hora de apertura no puede ser en el futuro' });
    sets.push('opened_at = ?'); vals.push(v + ':00');
  }
  if (b.initialCash !== undefined) { sets.push('initial_cash = ?'); vals.push(Math.max(0, Math.round(Number(b.initialCash) || 0))); }
  if (b.cashierName !== undefined && String(b.cashierName).trim()) { sets.push('cashier_name = ?'); vals.push(String(b.cashierName).trim().slice(0, 80)); }
  if (!sets.length) return res.status(400).json({ error: 'No hay cambios' });
  db.prepare(`UPDATE cash_shifts SET ${sets.join(', ')} WHERE id = ?`).run(...vals, s.id);
  res.json(getShiftLiveStats(db, db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(s.id)));
});

// Anular un arqueo abierto por error: solo si sigue abierto y no tiene ventas, movimientos de caja ni propinas
router.delete('/:id', requirePerm('shift'), (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(Number(req.params.id));
  if (!s) return res.status(404).json({ error: 'Arqueo no encontrado' });
  if (s.status !== 'open') return res.status(400).json({ error: 'Solo se puede anular un arqueo abierto' });
  const used = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE shift_id = ?').get(s.id).n
    + db.prepare('SELECT COUNT(*) AS n FROM cash_movements WHERE shift_id = ?').get(s.id).n
    + db.prepare('SELECT COUNT(*) AS n FROM tips WHERE shift_id = ?').get(s.id).n;
  if (used) return res.status(400).json({ error: 'Este arqueo ya tiene ventas o movimientos: ciérralo normalmente con lo contado' });
  db.transaction(() => {
    db.prepare('UPDATE attendance SET shift_id = NULL WHERE shift_id = ?').run(s.id);
    db.prepare('DELETE FROM cash_shifts WHERE id = ?').run(s.id);
  })();
  res.json({ success: true });
});

// Close shift (Arqueo / Cierre Z)
router.post('/close', requirePerm('shift'), (req, res) => {
  const { shiftId, notes = '' } = req.body;
  const counted = req.body.counted && typeof req.body.counted === 'object' ? req.body.counted : null;
  const actualCash = counted && counted.cash !== undefined && counted.cash !== null && counted.cash !== '' ? counted.cash : (req.body.actualCash ?? 0);
  const db = getDb();

  let shift = shiftId
    ? db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(shiftId)
    : getOpenShift(db);

  if (!shift) {
    return res.status(404).json({ error: 'No hay turno abierto para cerrar' });
  }

  const stats = getShiftLiveStats(db, shift);
  const countedCash = Number(actualCash) || 0;
  const diff = countedCash - stats.expectedCash;

  db.prepare(`
    UPDATE cash_shifts SET
      status = 'closed',
      closed_at = datetime('now', '-5 hours'),
      expected_cash = ?,
      actual_cash = ?,
      difference = ?,
      total_cash_sales = ?,
      total_card_debit = ?,
      total_card_credit = ?,
      total_transfer = ?,
      total_sales = ?,
      total_orders = ?,
      notes = ?
    WHERE id = ?
  `).run(
    stats.expectedCash,
    countedCash,
    diff,
    stats.cashSales,
    stats.debitSales,
    stats.creditSales,
    stats.transferSales,
    stats.totalSales,
    stats.totalOrders,
    notes || shift.notes || '',
    shift.id
  );

  const countedDetail = { cash: countedCash };
  if (counted) for (const k of ['transfer', 'card']) if (counted[k] !== undefined && counted[k] !== null && counted[k] !== '') countedDetail[k] = Math.round(Number(counted[k]) || 0);
  db.prepare('UPDATE cash_shifts SET counted_detail = ?, expected_detail = ?, total_tips = ? WHERE id = ?').run(JSON.stringify(countedDetail), JSON.stringify(stats.expectedByMethod), stats.totalTips, shift.id);
  closeAttendanceForShift(db, shift.id);
  const closed = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(shift.id);
  res.json({
    ...getShiftLiveStats(db, closed),
    difference: diff,
    actualCash: countedCash,
  });
});

// Shift history
router.get('/history', (req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM cash_shifts WHERE COALESCE(branch_id, 1) = ? ORDER BY opened_at DESC, id DESC LIMIT 30').all(currentBranch());
  res.json(rows);
});

// Reporte completo de un turno (ver o reimprimir el cierre desde el historial). En turnos cerrados se respetan los totales firmados.
router.get('/:id/report', (req, res) => {
  const db = getDb();
  const shift = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(Number(req.params.id));
  if (!shift) return res.status(404).json({ error: 'Turno no encontrado' });
  const live = getShiftLiveStats(db, shift);
  const closed = shift.status === 'closed';
  res.json({
    ...live,
    cashSales: closed ? (shift.total_cash_sales || 0) : live.cashSales,
    debitSales: closed ? (shift.total_card_debit || 0) : live.debitSales,
    creditSales: closed ? (shift.total_card_credit || 0) : live.creditSales,
    transferSales: closed ? (shift.total_transfer || 0) : live.transferSales,
    totalSales: closed ? (shift.total_sales || 0) : live.totalSales,
    totalOrders: closed ? (shift.total_orders || 0) : live.totalOrders,
    expectedCash: closed ? (shift.expected_cash || 0) : live.expectedCash,
    actualCash: shift.actual_cash || 0,
    difference: closed ? (shift.difference || 0) : 0,
    countedDetail: (() => { try { return shift.counted_detail ? JSON.parse(shift.counted_detail) : null; } catch { return null; } })(),
    expectedByMethod: closed && shift.expected_detail ? (() => { try { return JSON.parse(shift.expected_detail); } catch { return live.expectedByMethod; } })() : live.expectedByMethod,
    notes: shift.notes || '',
    openedAt: shift.opened_at,
    closedAt: shift.closed_at,
    status: shift.status,
  });
});

module.exports = router;
// La demo cierra sus cajas con el mismo cálculo (demoData.js)
module.exports.getShiftLiveStats = getShiftLiveStats;
module.exports.getShiftLiveStats = getShiftLiveStats;
