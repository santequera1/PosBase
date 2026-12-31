const { Router } = require('express');
const { getDb } = require('../db');
const { requireRole, requirePerm, hasView } = require('../auth');
const { registerCashWithdrawal, removeCashMovementIfOpen, today, now, isDate } = require('../cashHelpers');
const payroll = require('../payroll');
const PX = require('../payrollExtras');
const PRIMA = require('../prima');
const EI = require('../employeeImport');
const L = require('../ledger');

const router = Router();
// Personal completo exige la sección 'Personal'; quien maneja la caja puede registrar propinas, anticipos y asistencia y consultar la lista de colaboradores
const CASH_OPS = ['GET /employees', 'GET /tips', 'POST /tips', 'GET /advances', 'POST /advances', 'GET /attendance', 'POST /attendance', 'GET /tips/config', 'GET /tips/statement', 'GET /tips/payouts', 'POST /tips/payouts'];
router.use((req, res, next) => {
  // Mi cuenta: cualquier usuario con sesión ve solo sus propios datos (la ruta filtra por su usuario)
  if (req.method === 'GET' && req.path.replace(/[/]+$/, '') === '/me') return next();
  if (hasView(req.user, 'staff')) return next();
  if (hasView(req.user, 'shift') && CASH_OPS.includes(req.method + ' ' + req.path.replace(/[/]+$/, ''))) return next();
  return res.status(403).json({ error: 'No tienes permiso para esta sección o acción. Pídele acceso al administrador.', permission: 'staff' });
});
router.use(L.syncOnWrite(getDb));
const ADMIN = requireRole('admin');
const STAFF = requireRole('admin', 'cashier');
// Avisa a los demás equipos que el personal cambió (listas de meseros, domiciliarios y empleados del cobro por nómina)
const emitStaff = req => { if (req.app && req.app.io) req.app.io.emit('staff:updated', {}); };

const PAY_MODES = ['monthly', 'biweekly', 'per_shift', 'per_day', 'hourly'];
const PAY_MODE_LABEL = { monthly: 'Sueldo mensual', biweekly: 'Sueldo quincenal', per_shift: 'Pago por turno', per_day: 'Pago por día', hourly: 'Pago por hora' };
const UNIT_LABEL = { monthly: 'mes', biweekly: 'quincena', per_shift: 'turnos', per_day: 'días', hourly: 'horas' };

const EMP_SELECT = `SELECT id, user_id AS userId, name, document, phone, email, position, pay_mode AS payMode, base_amount AS baseAmount,
  start_date AS startDate, active, notes, created_at AS createdAt, hours_per_day AS hoursPerDay, overtime, legal_deductions AS legalDeductions,
  transport_allowance AS transportAllowance, COALESCE(tip_points, 1) AS tipPoints, COALESCE(bank_account, '') AS bankAccount, branch_id AS branchId FROM employees`;
const ATT_SELECT = `SELECT a.id, a.employee_id AS employeeId, e.name AS employeeName, a.date, a.check_in AS checkIn, a.check_out AS checkOut,
  a.hours, a.shift_id AS shiftId, a.source, a.notes FROM attendance a JOIN employees e ON e.id = a.employee_id`;
const TIP_SELECT = `SELECT t.id, t.date, t.employee_id AS employeeId, e.name AS employeeName, t.amount, t.method, t.shift_id AS shiftId, t.notes, t.created_at AS createdAt
  FROM tips t LEFT JOIN employees e ON e.id = t.employee_id`;
const ADV_SELECT = `SELECT a.id, a.employee_id AS employeeId, e.name AS employeeName, a.date, a.amount, a.from_cash_register AS fromCashRegister,
  a.cash_movement_id AS cashMovementId, a.settled, a.settlement_id AS settlementId, a.notes, a.created_at AS createdAt
  FROM advances a JOIN employees e ON e.id = a.employee_id`;
const SET_SELECT = `SELECT s.id, s.employee_id AS employeeId, e.name AS employeeName, e.position, s.period_start AS periodStart, s.period_end AS periodEnd,
  s.pay_mode AS payMode, s.units, s.unit_amount AS unitAmount, s.base_total AS baseTotal, s.tips_total AS tipsTotal, s.advances_total AS advancesTotal,
  s.bonuses, s.deductions, s.total, s.status, s.paid_at AS paidAt, s.payment_method AS paymentMethod, s.expense_id AS expenseId, s.notes, s.created_at AS createdAt,
  s.extras_total AS extrasTotal, s.allowance_total AS allowanceTotal, s.legal_deductions_total AS legalDeductionsTotal, s.details,
  s.novelties_extras AS noveltiesExtras, s.novelties_bonus AS noveltiesBonus, s.novelties_absence AS noveltiesAbsence, s.novelties_deductions AS noveltiesDeductions, COALESCE(s.loans_total, 0) AS loansTotal, COALESCE(s.prima_total, 0) AS primaTotal
  FROM payroll_settlements s JOIN employees e ON e.id = s.employee_id`;

const mapEmp = r => ({ ...r, active: Boolean(r.active), payModeLabel: PAY_MODE_LABEL[r.payMode] || r.payMode, hoursPerDay: Number(r.hoursPerDay) > 0 ? Number(r.hoursPerDay) : 8,
  overtime: Boolean(r.overtime), legalDeductions: Boolean(r.legalDeductions), transportAllowance: Boolean(r.transportAllowance), tipPoints: Number(r.tipPoints ?? 1) });
const dmy = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
/** No se registra trabajo antes de la fecha de ingreso del colaborador. */
const beforeStart = (emp, date) => (emp && emp.startDate && date < emp.startDate ? `${emp.name} ingresó el ${dmy(emp.startDate)}: no se puede registrar nada antes de esa fecha` : null);
const mapSet = r => { let details = null; try { details = r.details ? JSON.parse(r.details) : null; } catch { details = null; } return { ...r, details }; };
const mapAdv = r => ({ ...r, fromCashRegister: Boolean(r.fromCashRegister), settled: Boolean(r.settled) });

/* ------------------------------------------------------------------ */
/* Colaboradores                                                        */
/* ------------------------------------------------------------------ */
router.get('/employees', STAFF, (req, res) => {
  const db = getDb();
  const all = req.query.all === '1';
  const rows = db.prepare(`${EMP_SELECT} ${all ? '' : 'WHERE active = 1'} ORDER BY active DESC, name`).all();
  const monthStart = `${today(db).slice(0, 7)}-01`;
  const att = Object.fromEntries(db.prepare('SELECT employee_id AS id, COUNT(*) AS c, COALESCE(SUM(hours), 0) AS h FROM attendance WHERE date >= ? GROUP BY employee_id').all(monthStart).map(r => [r.id, r]));
  const adv = Object.fromEntries(db.prepare('SELECT employee_id AS id, COALESCE(SUM(amount), 0) AS t FROM advances WHERE settled = 0 GROUP BY employee_id').all().map(r => [r.id, r.t]));
  // Préstamos y consumos con saldo (se descuentan en las liquidaciones)
  const loans = Object.fromEntries(db.prepare("SELECT employee_id AS id, COALESCE(SUM(CASE WHEN COALESCE(kind, 'loan') = 'consumo' THEN 0 ELSE amount - paid_total END), 0) AS l, COALESCE(SUM(CASE WHEN kind = 'consumo' THEN amount - paid_total ELSE 0 END), 0) AS c FROM employee_loans WHERE status = 'active' GROUP BY employee_id").all().map(r => [r.id, r]));
  res.json(rows.map(r => ({ ...mapEmp(r), monthAttendance: att[r.id]?.c || 0, monthHours: Math.round((att[r.id]?.h || 0) * 10) / 10, unsettledAdvances: adv[r.id] || 0, loansBalance: loans[r.id]?.l || 0, consumosBalance: loans[r.id]?.c || 0 })));
});

function employeePayload(body, cur = {}) {
  const payMode = body.payMode !== undefined ? String(body.payMode) : (cur.payMode || 'per_shift');
  return {
    userId: body.userId !== undefined ? (body.userId ? Number(body.userId) : null) : (cur.userId ?? null),
    name: body.name !== undefined ? String(body.name).trim() : (cur.name || ''),
    document: body.document !== undefined ? String(body.document).trim() : (cur.document || ''),
    phone: body.phone !== undefined ? String(body.phone).trim() : (cur.phone || ''),
    email: body.email !== undefined ? String(body.email).trim() : (cur.email || ''),
    position: body.position !== undefined ? String(body.position).trim() : (cur.position || 'Cajero'),
    payMode,
    baseAmount: body.baseAmount !== undefined ? Math.round(Number(body.baseAmount) || 0) : (cur.baseAmount || 0),
    bankAccount: body.bankAccount !== undefined ? String(body.bankAccount).replace(/[^0-9A-Za-z-]/g, '').slice(0, 30) : (cur.bankAccount || ''),
    startDate: body.startDate !== undefined ? (isDate(body.startDate) ? body.startDate : null) : (cur.startDate || null),
    active: body.active !== undefined ? (body.active ? 1 : 0) : (cur.active === undefined ? 1 : (cur.active ? 1 : 0)),
    notes: body.notes !== undefined ? String(body.notes).trim() : (cur.notes || ''),
    hoursPerDay: body.hoursPerDay !== undefined ? Math.min(16, Math.max(1, Number(body.hoursPerDay) || 8)) : (Number(cur.hoursPerDay) > 0 ? Number(cur.hoursPerDay) : 8),
    overtime: body.overtime !== undefined ? (body.overtime ? 1 : 0) : (cur.overtime === undefined ? 1 : (cur.overtime ? 1 : 0)),
    legalDeductions: body.legalDeductions !== undefined ? (body.legalDeductions ? 1 : 0) : (cur.legalDeductions ? 1 : 0),
    transportAllowance: body.transportAllowance !== undefined ? (body.transportAllowance ? 1 : 0) : (cur.transportAllowance ? 1 : 0),
    tipPoints: body.tipPoints !== undefined && body.tipPoints !== '' && body.tipPoints !== null ? Math.min(100, Math.max(0, Number(body.tipPoints) || 0)) : (cur.tipPoints !== undefined ? Number(cur.tipPoints) : 1),
    // Sede donde trabaja (vacío = todas o la de su usuario): así cada sede ve solo a sus meseros y domiciliarios
    branchId: body.branchId !== undefined ? (Number(body.branchId) > 0 ? Math.round(Number(body.branchId)) : null) : (cur.branchId ?? null),
  };
}

function insertEmployee(db, p) {
  return db.prepare(`INSERT INTO employees (user_id, name, document, phone, email, position, pay_mode, base_amount, start_date, active, notes, hours_per_day, overtime, legal_deductions, transport_allowance, tip_points, bank_account, branch_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.userId, p.name, p.document, p.phone, p.email, p.position, p.payMode, p.baseAmount, p.startDate, p.active, p.notes, p.hoursPerDay, p.overtime, p.legalDeductions, p.transportAllowance, p.tipPoints, p.bankAccount, p.branchId ?? null);
}

/* ------------------------------------------------------------------ */
/* Importar colaboradores desde Excel                                   */
/* ------------------------------------------------------------------ */
router.post('/employees/import', ADMIN, (req, res) => {
  const db = getDb();
  const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 500) : [];
  const dryRun = Boolean(req.body.dryRun);
  const result = { created: 0, updated: 0, errors: [], preview: [] };
  const seen = new Set();
  const tx = db.transaction(() => {
    rows.forEach((raw, i) => {
      if (EI.isEmptyRow(raw)) return;
      const line = Number(raw && raw._line) || i + 2;
      const { body, error } = EI.normalizeRow(raw);
      if (error) { result.errors.push({ line, name: body.name || '', error }); return; }
      const key = (body.document || body.name).toLowerCase();
      if (seen.has(key)) { result.errors.push({ line, name: body.name, error: 'Repetido en el archivo' }); return; }
      seen.add(key);
      const cur = (body.document ? db.prepare(`${EMP_SELECT} WHERE document = ? AND document != ''`).get(body.document) : null)
        || db.prepare(`${EMP_SELECT} WHERE lower(trim(name)) = lower(?)`).get(body.name);
      const p = employeePayload(body, cur ? mapEmp(cur) : {});
      if (!PAY_MODES.includes(p.payMode)) { result.errors.push({ line, name: p.name, error: 'Forma de pago inválida' }); return; }
      result.preview.push({ line, action: cur ? 'update' : 'create', name: p.name, document: p.document, position: p.position, payModeLabel: PAY_MODE_LABEL[p.payMode], baseAmount: p.baseAmount });
      if (dryRun) { if (cur) result.updated++; else result.created++; return; }
      if (cur) {
        db.prepare(`UPDATE employees SET name = ?, document = ?, phone = ?, email = ?, position = ?, pay_mode = ?, base_amount = ?, start_date = ?, active = 1, notes = ?,
          hours_per_day = ?, overtime = ?, legal_deductions = ?, transport_allowance = ?, tip_points = ?, bank_account = ? WHERE id = ?`)
          .run(p.name, p.document, p.phone, p.email, p.position, p.payMode, p.baseAmount, p.startDate, p.notes, p.hoursPerDay, p.overtime, p.legalDeductions, p.transportAllowance, p.tipPoints, p.bankAccount, cur.id);
        result.updated++;
      } else { insertEmployee(db, p); result.created++; }
    });
  });
  tx();
  if (!dryRun && (result.created || result.updated)) emitStaff(req);
  res.json(result);
});

router.post('/employees', ADMIN, (req, res) => {
  const db = getDb();
  const p = employeePayload(req.body);
  if (p.name.length < 2) return res.status(400).json({ error: 'El nombre es requerido' });
  if (!PAY_MODES.includes(p.payMode)) return res.status(400).json({ error: 'Modalidad de pago inválida' });
  if (p.userId && !db.prepare('SELECT id FROM users WHERE id = ?').get(p.userId)) return res.status(400).json({ error: 'Usuario de acceso no encontrado' });
  const info = insertEmployee(db, p);
  emitStaff(req);
  res.status(201).json({ ...mapEmp(db.prepare(`${EMP_SELECT} WHERE id = ?`).get(info.lastInsertRowid)), monthAttendance: 0, monthHours: 0, unsettledAdvances: 0 });
});

router.put('/employees/:id', ADMIN, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const cur = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(id);
  if (!cur) return res.status(404).json({ error: 'Colaborador no encontrado' });
  const p = employeePayload(req.body, cur);
  if (p.name.length < 2) return res.status(400).json({ error: 'El nombre es requerido' });
  if (!PAY_MODES.includes(p.payMode)) return res.status(400).json({ error: 'Modalidad de pago inválida' });
  db.prepare(`UPDATE employees SET user_id = ?, name = ?, document = ?, phone = ?, email = ?, position = ?, pay_mode = ?, base_amount = ?, start_date = ?, active = ?, notes = ?,
    hours_per_day = ?, overtime = ?, legal_deductions = ?, transport_allowance = ?, tip_points = ?, bank_account = ?, branch_id = ? WHERE id = ?`)
    .run(p.userId, p.name, p.document, p.phone, p.email, p.position, p.payMode, p.baseAmount, p.startDate, p.active, p.notes, p.hoursPerDay, p.overtime, p.legalDeductions, p.transportAllowance, p.tipPoints, p.bankAccount, p.branchId ?? null, id);
  emitStaff(req);
  res.json(mapEmp(db.prepare(`${EMP_SELECT} WHERE id = ?`).get(id)));
});

router.delete('/employees/:id', ADMIN, (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  if (!db.prepare('SELECT id FROM employees WHERE id = ?').get(id)) return res.status(404).json({ error: 'Colaborador no encontrado' });
  // Historial en cualquier tabla que apunte al colaborador (asistencia, propinas, pagos de propinas, anticipos, préstamos y
  // consumos, novedades, liquidaciones…) o pedidos donde fue mesero, domiciliario o tuvo descuento: entonces solo se desactiva
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name)
    .filter(t => db.prepare(`PRAGMA foreign_key_list("${t}")`).all().some(f => f.table === 'employees' && f.from === 'employee_id'));
  let refs = tables.reduce((n, t) => n + db.prepare(`SELECT COUNT(*) AS c FROM "${t}" WHERE employee_id = ?`).get(id).c, 0);
  const orderCols = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name).filter(c => ['waiter_id', 'driver_id', 'discount_employee_id'].includes(c));
  if (orderCols.length) refs += db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE ${orderCols.map(c => `${c} = ?`).join(' OR ')}`).get(...orderCols.map(() => id)).c;
  if (refs > 0) {
    db.prepare('UPDATE employees SET active = 0 WHERE id = ?').run(id);
    emitStaff(req);
    return res.json({ success: true, deactivated: true, message: 'El colaborador tiene historial; se marcó como inactivo' });
  }
  db.prepare('DELETE FROM employees WHERE id = ?').run(id);
  emitStaff(req);
  res.json({ success: true, deleted: true });
});

/* ------------------------------------------------------------------ */
/* Asistencia                                                           */
/* ------------------------------------------------------------------ */
router.get('/attendance', STAFF, (req, res) => {
  const db = getDb();
  const from = isDate(req.query.from) ? req.query.from : `${today(db).slice(0, 7)}-01`;
  const to = isDate(req.query.to) ? req.query.to : today(db);
  let sql = `${ATT_SELECT} WHERE a.date BETWEEN ? AND ?`;
  const params = [from, to];
  if (req.query.employeeId) { sql += ' AND a.employee_id = ?'; params.push(Number(req.query.employeeId)); }
  sql += ' ORDER BY a.date DESC, e.name';
  res.json(db.prepare(sql).all(...params));
});

router.post('/attendance', STAFF, (req, res) => {
  const db = getDb();
  const employeeId = Number(req.body.employeeId);
  const date = isDate(req.body.date) ? req.body.date : today(db);
  const attEmp = db.prepare('SELECT id, name, start_date AS startDate FROM employees WHERE id = ?').get(employeeId);
  if (!attEmp) return res.status(400).json({ error: 'Colaborador no encontrado' });
  if (beforeStart(attEmp, date)) return res.status(400).json({ error: beforeStart(attEmp, date) });
  const checkIn = req.body.checkIn ? `${date} ${String(req.body.checkIn).slice(0, 5)}:00` : null;
  const checkOut = req.body.checkOut ? `${date} ${String(req.body.checkOut).slice(0, 5)}:00` : null;
  let hours = req.body.hours !== undefined && req.body.hours !== '' ? Number(req.body.hours) : 0;
  if (!hours && checkIn && checkOut) {
    const h = db.prepare('SELECT ROUND((julianday(?) - julianday(?)) * 24, 2) AS h').get(checkOut, checkIn).h;
    hours = h > 0 ? h : 0;
  }
  db.prepare(`INSERT INTO attendance (employee_id, date, check_in, check_out, hours, source, notes) VALUES (?, ?, ?, ?, ?, 'manual', ?)
    ON CONFLICT(employee_id, date) DO UPDATE SET check_in = COALESCE(excluded.check_in, attendance.check_in), check_out = COALESCE(excluded.check_out, attendance.check_out),
    hours = CASE WHEN excluded.hours > 0 THEN excluded.hours ELSE attendance.hours END, notes = excluded.notes`)
    .run(employeeId, date, checkIn, checkOut, hours, String(req.body.notes || '').trim());
  res.status(201).json(db.prepare(`${ATT_SELECT} WHERE a.employee_id = ? AND a.date = ?`).get(employeeId, date));
});

router.delete('/attendance/:id', ADMIN, (req, res) => {
  getDb().prepare('DELETE FROM attendance WHERE id = ?').run(Number(req.params.id));
  res.json({ success: true });
});

/* ------------------------------------------------------------------ */
/* Propinas                                                             */
/* ------------------------------------------------------------------ */
router.get('/tips', STAFF, (req, res) => {
  const db = getDb();
  const from = isDate(req.query.from) ? req.query.from : `${today(db).slice(0, 7)}-01`;
  const to = isDate(req.query.to) ? req.query.to : today(db);
  const rows = db.prepare(`${TIP_SELECT} WHERE t.date BETWEEN ? AND ? ORDER BY t.date DESC, t.id DESC`).all(from, to);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const common = rows.filter(r => !r.employeeId).reduce((a, r) => a + r.amount, 0);
  res.json({ tips: rows, total, common, direct: total - common });
});

router.post('/tips', STAFF, (req, res) => {
  const db = getDb();
  const amount = Math.round(Number(req.body.amount));
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'El monto debe ser mayor a cero' });
  const date = isDate(req.body.date) ? req.body.date : today(db);
  const employeeId = req.body.employeeId ? Number(req.body.employeeId) : null;
  if (employeeId && !db.prepare('SELECT id FROM employees WHERE id = ?').get(employeeId)) return res.status(400).json({ error: 'Colaborador no encontrado' });
  const method = ['cash', 'card', 'transfer'].includes(req.body.method) ? req.body.method : 'cash';
  const shift = require('../cashHelpers').getOpenShift(db);
  const info = db.prepare('INSERT INTO tips (date, employee_id, amount, method, shift_id, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(date, employeeId, amount, method, shift ? shift.id : null, String(req.body.notes || '').trim());
  res.status(201).json(db.prepare(`${TIP_SELECT} WHERE t.id = ?`).get(info.lastInsertRowid));
});

router.delete('/tips/:id', ADMIN, (req, res) => {
  getDb().prepare('DELETE FROM tips WHERE id = ?').run(Number(req.params.id));
  res.json({ success: true });
});

/* ------------------------------------------------------------------ */
/* Anticipos                                                            */
/* ------------------------------------------------------------------ */
router.get('/advances', STAFF, (req, res) => {
  const db = getDb();
  let sql = `${ADV_SELECT} WHERE 1=1`;
  const params = [];
  if (req.query.employeeId) { sql += ' AND a.employee_id = ?'; params.push(Number(req.query.employeeId)); }
  if (req.query.unsettled === '1') sql += ' AND a.settled = 0';
  if (isDate(req.query.from)) { sql += ' AND a.date >= ?'; params.push(req.query.from); }
  if (isDate(req.query.to)) { sql += ' AND a.date <= ?'; params.push(req.query.to); }
  sql += ' ORDER BY a.date DESC, a.id DESC LIMIT 300';
  const rows = db.prepare(sql).all(...params).map(mapAdv);
  res.json({ advances: rows, total: rows.reduce((a, r) => a + r.amount, 0), unsettledTotal: rows.filter(r => !r.settled).reduce((a, r) => a + r.amount, 0) });
});

router.post('/advances', STAFF, (req, res) => {
  const db = getDb();
  const employeeId = Number(req.body.employeeId);
  const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(employeeId);
  if (!emp) return res.status(400).json({ error: 'Colaborador no encontrado' });
  const amount = Math.round(Number(req.body.amount));
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'El monto debe ser mayor a cero' });
  const date = isDate(req.body.date) ? req.body.date : today(db);
  const fromCash = Boolean(req.body.fromCashRegister);
  let cashMovementId = null;
  if (fromCash) {
    const r = registerCashWithdrawal(db, amount, `Anticipo de sueldo: ${emp.name}`, req.user?.name);
    if (r.error) return res.status(400).json({ error: r.error });
    cashMovementId = r.id;
  }
  const info = db.prepare('INSERT INTO advances (employee_id, date, amount, from_cash_register, cash_movement_id, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(employeeId, date, amount, fromCash ? 1 : 0, cashMovementId, String(req.body.notes || '').trim());
  res.status(201).json(mapAdv(db.prepare(`${ADV_SELECT} WHERE a.id = ?`).get(info.lastInsertRowid)));
});

router.delete('/advances/:id', ADMIN, (req, res) => {
  const db = getDb();
  const cur = db.prepare(`${ADV_SELECT} WHERE a.id = ?`).get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Anticipo no encontrado' });
  if (cur.settled) return res.status(400).json({ error: 'Este anticipo ya fue descontado en una liquidación' });
  removeCashMovementIfOpen(db, cur.cashMovementId);
  db.prepare('DELETE FROM advances WHERE id = ?').run(cur.id);
  res.json({ success: true });
});

/* ------------------------------------------------------------------ */
/* Liquidaciones                                                        */
/* ------------------------------------------------------------------ */
/** Si el período empieza el 1 y el mes anterior tuvo 31, ese día 31 entra aquí (el corte anterior fue el 30). */
function attendanceFrom(from) {
  if (!from.endsWith('-01')) return from;
  const [y, m] = from.split('-').map(Number);
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  return new Date(Date.UTC(py, pm, 0)).getUTCDate() === 31 ? `${py}-${String(pm).padStart(2, '0')}-31` : from;
}

/**
 * Liquidación de un período. `opts.days`: días trabajados que escribe el administrador (sueldo mensual o quincenal con
 * faltas, o pago por día sin asistencia registrada); si no viene, el sueldo fijo se paga por los días del período
 * (quincena = 15, mes = 30) y el pago por día por las asistencias.
 */
function computeSettlement(db, emp, from, to, loanOpts = {}, opts = {}) {
  // Si ingresó dentro del período, solo cuenta desde su fecha de ingreso (ni días de sueldo ni asistencias antes)
  const startsInside = Boolean(emp.startDate && emp.startDate > from && emp.startDate <= to);
  const effFrom = startsInside ? emp.startDate : from;
  const attFrom = startsInside ? emp.startDate : attendanceFrom(from);
  const attendance = db.prepare('SELECT date, check_in AS checkIn, check_out AS checkOut, hours, source FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(emp.id, attFrom, to);
  const periodDays = payroll.days30(from, to);
  const daysSinceStart = startsInside ? payroll.days30(effFrom, to) : null;
  const maxDays = daysSinceStart !== null ? daysSinceStart : 31;
  const daysGiven = opts.days !== undefined && opts.days !== null && opts.days !== '' && Number.isFinite(Number(opts.days)) ? Math.max(0, Math.min(maxDays, Number(opts.days))) : null;
  const dayValue = payroll.dayValueOf(emp, Number(emp.hoursPerDay) > 0 ? Number(emp.hoursPerDay) : 8);
  let units, unitAmount = emp.baseAmount, baseTotal, unitLabel = UNIT_LABEL[emp.payMode], daysWorked = null;
  switch (emp.payMode) {
    case 'monthly':
    case 'biweekly': {
      // Sueldo fijo: se paga por días (mes = 30, quincena = 15); con faltas, el administrador escribe los días trabajados
      daysWorked = daysGiven !== null ? daysGiven : (daysSinceStart !== null ? daysSinceStart : periodDays);
      units = daysWorked; unitAmount = Math.round(dayValue); unitLabel = 'días';
      baseTotal = Math.round(emp.baseAmount * daysWorked / (emp.payMode === 'monthly' ? 30 : 15));
      break;
    }
    case 'hourly':
      units = Math.round(attendance.reduce((a, r) => a + (Number(r.hours) || 0), 0) * 100) / 100;
      baseTotal = Math.round(units * emp.baseAmount); break;
    case 'per_day':
    case 'per_shift':
    default:
      daysWorked = daysGiven !== null ? daysGiven : attendance.length;
      units = daysWorked; baseTotal = Math.round(units * emp.baseAmount);
  }

  // Propinas: si se pagan aparte (Personal → Propinas) no entran a la liquidación de nómina
  const tipsCfg = PX.readTipsConfig(db);
  const acc = PX.tipAccrual(db, emp.id, from, to, tipsCfg);
  const tipsDirect = acc.direct, tipsShared = acc.shared, sharedDetail = acc.sharedDetail;
  const tipsSeparate = tipsCfg.payout === 'separate';
  const tipsTotal = tipsSeparate ? 0 : acc.total;
  // Novedades del período (festivos, extras manuales, bonificaciones, faltas, préstamos...)
  const novelties = PX.noveltiesFor(db, emp.id, from, to);
  // Préstamos (libranza sin intereses): la cuota se descuenta sola en cada liquidación
  const loans = PX.loanPlan(db, emp.id, to, loanOpts);
  const advances = db.prepare(`${ADV_SELECT} WHERE a.employee_id = ? AND a.settled = 0 AND a.date <= ? ORDER BY a.date`).all(emp.id, to).map(mapAdv);
  const advancesTotal = advances.reduce((a, r) => a + r.amount, 0);

  // Horas extra, recargos nocturnos/dominicales, auxilio de transporte y deducciones de ley (salud y pensión)
  const cfg = payroll.readConfig(db);
  const extras = emp.overtime ? payroll.computeExtras(emp, attendance, cfg, to) : { ...payroll.computeExtras(emp, [], cfg, to), disabled: true };
  const extrasTotal = extras.extrasTotal;
  const allowance = payroll.computeAllowance(emp, cfg, from, to, attendance.length, daysWorked);
  const salaryBase = Math.max(0, baseTotal + extrasTotal + novelties.extras + novelties.bonus - novelties.absence);
  // Prima de servicios guardada y sin pagar: se paga con esta liquidación (no entra a la base de salud y pensión)
  const primas = opts.skipPrima ? [] : PRIMA.pendingPrimas(db, emp.id);
  const primaTotal = primas.reduce((a, p) => a + p.amount, 0);
  const primasAvailable = opts.skipPrima ? PRIMA.pendingPrimas(db, emp.id).length : primas.length;
  const legalDeductions = payroll.computeLegalDeductions(emp, cfg, salaryBase);
  // Festivos del período: si trabajó, el recargo de ley se suma con la novedad "Festivo trabajado"
  // (o lo calcula la asistencia, si tiene activadas las extras y recargos y marcó ese día)
  const years = [...new Set([from.slice(0, 4), to.slice(0, 4)])].map(Number);
  const holidays = years.flatMap(y => [...payroll.colombianHolidays(y)]).filter(d => d >= from && d <= to).sort().map(date => {
    const worked = attendance.some(a => a.date === date);
    const nov = novelties.rows.find(n => n.type === 'holiday_worked' && n.date === date);
    const sug = PX.noveltyAmount(mapEmp(emp), 'holiday_worked', 1, date, cfg);
    return { date, name: payroll.holidayName(date), attendance: worked, autoPaid: Boolean(emp.overtime && worked), novelty: nov ? { id: nov.id, amount: nov.amount } : null, suggested: sug.amount || 0, pct: sug.pct };
  });

  return {
    employee: mapEmp(emp), periodStart: from, periodEnd: to, payMode: emp.payMode, payModeLabel: PAY_MODE_LABEL[emp.payMode], unitLabel,
    units, unitAmount, baseTotal, periodDays, daysWorked, startDate: emp.startDate || null, startsInside, daysSinceStart, dayValue: Math.round(dayValue), daysGiven: daysGiven !== null,
    attendance, tipsDirect, tipsShared, sharedDetail, tipsTotal, tipsSeparate, tipsAccrued: acc.total, advances, advancesTotal,
    extras, extrasTotal, allowance, allowanceTotal: allowance.amount, salaryBase, legalDeductions, legalDeductionsTotal: legalDeductions.total, config: cfg,
    novelties: novelties.rows, noveltiesExtras: novelties.extras, noveltiesBonus: novelties.bonus, noveltiesAbsence: novelties.absence, noveltiesDeductions: novelties.deductions,
    loans: loans.lines, loansTotal: loans.total, loanPlan: loans, holidays, primas, primaTotal, primasAvailable,
    subtotal: primaTotal + baseTotal + extrasTotal + allowance.amount + tipsTotal + novelties.extras + novelties.bonus - novelties.absence - novelties.deductions - advancesTotal - loans.total - legalDeductions.total,
  };
}

const idList = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(Number).filter(n => n > 0);
const loanOptsFrom = q => ({ skip: idList(q.skipLoans), payoff: idList(q.payoffLoans) });
const calcOptsFrom = q => ({ days: q.days, skipPrima: q.skipPrima === true || q.skipPrima === '1' || q.skipPrima === 'true' });

router.get('/settlements/preview', ADMIN, (req, res) => {
  const db = getDb();
  const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(Number(req.query.employeeId));
  if (!emp) return res.status(404).json({ error: 'Colaborador no encontrado' });
  const { from, to } = req.query;
  if (!isDate(from) || !isDate(to) || from > to) return res.status(400).json({ error: 'Período inválido' });
  if (beforeStart(emp, to)) return res.status(400).json({ error: `${emp.name} ingresó el ${dmy(emp.startDate)}: este período es anterior a su ingreso` });
  res.json(computeSettlement(db, emp, from, to, loanOptsFrom(req.query), calcOptsFrom(req.query)));
});

router.get('/settlements', ADMIN, (req, res) => {
  const db = getDb();
  let sql = `${SET_SELECT} WHERE 1=1`;
  const params = [];
  if (req.query.employeeId) { sql += ' AND s.employee_id = ?'; params.push(Number(req.query.employeeId)); }
  if (req.query.status === 'pending' || req.query.status === 'paid') { sql += ' AND s.status = ?'; params.push(req.query.status); }
  sql += ' ORDER BY s.period_end DESC, s.id DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params).map(mapSet));
});

router.post('/settlements', ADMIN, (req, res) => {
  const db = getDb();
  const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(Number(req.body.employeeId));
  if (!emp) return res.status(404).json({ error: 'Colaborador no encontrado' });
  const { from, to } = req.body;
  if (!isDate(from) || !isDate(to) || from > to) return res.status(400).json({ error: 'Período inválido' });
  if (beforeStart(emp, to)) return res.status(400).json({ error: `${emp.name} ingresó el ${dmy(emp.startDate)}: este período es anterior a su ingreso` });
  const overlap = db.prepare("SELECT id FROM payroll_settlements WHERE employee_id = ? AND NOT (period_end < ? OR period_start > ?)").get(emp.id, from, to);
  if (overlap) return res.status(409).json({ error: 'Ya existe una liquidación que se cruza con ese período para este colaborador' });
  const c = computeSettlement(db, emp, from, to, loanOptsFrom(req.body), calcOptsFrom(req.body));
  const bonuses = Math.max(0, Math.round(Number(req.body.bonuses) || 0));
  const deductions = Math.max(0, Math.round(Number(req.body.deductions) || 0));
  const total = c.primaTotal + c.baseTotal + c.extrasTotal + c.allowanceTotal + c.tipsTotal + bonuses + c.noveltiesExtras + c.noveltiesBonus - c.noveltiesAbsence - c.noveltiesDeductions - c.advancesTotal - c.loansTotal - c.legalDeductionsTotal - deductions;
  const details = JSON.stringify({
    unitLabel: c.unitLabel, periodDays: c.periodDays, daysWorked: c.daysWorked, dayValue: c.dayValue,
    extras: c.extras.lines, hours: c.extras.hoursSummary, hourlyValue: c.extras.hourlyValue, hoursPerDay: c.extras.hoursPerDay, sundayPct: c.extras.sundayPct,
    allowance: c.allowance, legalDeductions: c.legalDeductions.lines, salaryBase: c.salaryBase, tipsDirect: c.tipsDirect, tipsShared: c.tipsShared, tipsSeparate: c.tipsSeparate,
    novelties: c.novelties.map(n => ({ id: n.id, date: n.date, type: n.type, label: n.label, group: n.group, quantity: n.quantity, amount: n.amount, notes: n.notes, holidayName: n.type === 'holiday_worked' ? payroll.holidayName(n.date) : undefined })),
    primas: c.primas.map(p => ({ id: p.id, label: p.label, days: p.days, salary: p.salary, allowance: p.allowance, amount: p.amount })),
    loans: c.loans.filter(l => !l.skipped).map(l => ({ id: l.id, number: l.number, installments: l.installments, frequency: l.frequency, amount: l.amount, balance: l.balance - l.amount, payoff: l.payoff, notes: l.notes })),
  });
  const info = db.prepare(`INSERT INTO payroll_settlements (employee_id, period_start, period_end, pay_mode, units, unit_amount, base_total, tips_total, advances_total, bonuses, deductions, total, status, notes,
    extras_total, allowance_total, legal_deductions_total, details, novelties_extras, novelties_bonus, novelties_absence, novelties_deductions, loans_total)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(emp.id, from, to, emp.payMode, c.units, c.unitAmount, c.baseTotal, c.tipsTotal, c.advancesTotal, bonuses, deductions, total, String(req.body.notes || '').trim(),
      c.extrasTotal, c.allowanceTotal, c.legalDeductionsTotal, details, c.noveltiesExtras, c.noveltiesBonus, c.noveltiesAbsence, c.noveltiesDeductions, c.loansTotal);
  const id = Number(info.lastInsertRowid);
  if (c.primas.length) {
    db.prepare('UPDATE payroll_settlements SET prima_total = ? WHERE id = ?').run(c.primaTotal, id);
    db.prepare(`UPDATE payroll_primas SET settlement_id = ? WHERE id IN (${c.primas.map(() => '?').join(',')})`).run(id, ...c.primas.map(p => p.id));
  }
  PX.applyLoanPlan(db, emp.id, to, id, c.loanPlan);
  if (c.novelties.length) db.prepare(`UPDATE payroll_novelties SET settlement_id = ? WHERE id IN (${c.novelties.map(() => '?').join(',')})`).run(id, ...c.novelties.map(n => n.id));
  if (c.advances.length) db.prepare(`UPDATE advances SET settled = 1, settlement_id = ? WHERE id IN (${c.advances.map(() => '?').join(',')})`).run(id, ...c.advances.map(a => a.id));
  res.status(201).json(mapSet(db.prepare(`${SET_SELECT} WHERE s.id = ?`).get(id)));
});

router.post('/settlements/:id/pay', ADMIN, (req, res) => {
  const db = getDb();
  const cur = db.prepare(`${SET_SELECT} WHERE s.id = ?`).get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Liquidación no encontrada' });
  if (cur.status === 'paid') return res.status(400).json({ error: 'Esta liquidación ya está pagada' });
  const paymentMethod = ['cash', 'transfer', 'card'].includes(req.body.paymentMethod) ? req.body.paymentMethod : 'cash';
  const fromCash = Boolean(req.body.fromCashRegister) && paymentMethod === 'cash';
  let cashMovementId = null;
  if (fromCash && cur.total > 0) {
    const r = registerCashWithdrawal(db, cur.total, `Pago de nómina: ${cur.employeeName}`, req.user?.name);
    if (r.error) return res.status(400).json({ error: r.error });
    cashMovementId = r.id;
  }
  const cat = db.prepare("SELECT id FROM expense_categories WHERE kind = 'payroll' ORDER BY id LIMIT 1").get() || db.prepare('SELECT id FROM expense_categories ORDER BY id LIMIT 1').get();
  const t = today(db);
  let expenseId = null;
  if (cur.total > 0 && cat) {
    const info = db.prepare(`INSERT INTO expenses (date, category_id, description, amount, payment_method, status, paid_at, from_cash_register, cash_movement_id, source, reference_id, created_by, notes)
      VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?, 'payroll', ?, ?, ?)`)
      .run(t, cat.id, `Nómina: ${cur.employeeName} (${cur.periodStart} a ${cur.periodEnd})`, cur.total, paymentMethod, now(db), fromCash ? 1 : 0, cashMovementId, cur.id, req.user?.name || '', cur.notes || '');
    expenseId = Number(info.lastInsertRowid);
  }
  db.prepare("UPDATE payroll_settlements SET status = 'paid', paid_at = ?, payment_method = ?, expense_id = ? WHERE id = ?").run(now(db), paymentMethod, expenseId, cur.id);
  db.prepare("UPDATE payroll_primas SET status = 'paid', paid_at = ?, payment_method = ?, from_cash_register = ? WHERE settlement_id = ?").run(now(db), paymentMethod, fromCash ? 1 : 0, cur.id);
  res.json(mapSet(db.prepare(`${SET_SELECT} WHERE s.id = ?`).get(cur.id)));
});

router.delete('/settlements/:id', ADMIN, (req, res) => {
  const db = getDb();
  const cur = db.prepare(`${SET_SELECT} WHERE s.id = ?`).get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Liquidación no encontrada' });
  if (cur.expenseId) {
    const exp = db.prepare('SELECT id, cash_movement_id AS cm FROM expenses WHERE id = ?').get(cur.expenseId);
    if (exp) { removeCashMovementIfOpen(db, exp.cm); db.prepare('DELETE FROM expenses WHERE id = ?').run(exp.id); }
  }
  db.prepare('UPDATE advances SET settled = 0, settlement_id = NULL WHERE settlement_id = ?').run(cur.id);
  db.prepare('UPDATE payroll_novelties SET settlement_id = NULL WHERE settlement_id = ?').run(cur.id);
  db.prepare("UPDATE payroll_primas SET settlement_id = NULL, status = 'pending', paid_at = NULL, payment_method = NULL, from_cash_register = 0 WHERE settlement_id = ?").run(cur.id);
  PX.revertLoanPayments(db, cur.id);
  db.prepare('DELETE FROM payroll_settlements WHERE id = ?').run(cur.id);
  res.json({ success: true });
});


/* ------------------------------------------------------------------ */
/* Prima de servicios: cálculo del semestre, guardado y pago aparte     */
/* ------------------------------------------------------------------ */
const semesterOf = (db, q) => {
  const t = today(db);
  const year = Number(q.year) >= 2000 && Number(q.year) <= 2100 ? Number(q.year) : Number(t.slice(0, 4));
  const semester = Number(q.semester) === 1 || Number(q.semester) === 2 ? Number(q.semester) : (Number(t.slice(5, 7)) <= 6 ? 1 : 2);
  return { year, semester };
};

router.get('/prima', ADMIN, (req, res) => {
  const db = getDb();
  const { year, semester } = semesterOf(db, req.query);
  res.json(PRIMA.primaPreview(db, year, semester, mapEmp, EMP_SELECT));
});

/** Guarda el cálculo (queda pendiente de pago). rows: [{ employeeId, include, salary, allowance, days, unpaidDays, notes }]. Lo ya pagado no se toca. */
router.put('/prima', ADMIN, (req, res) => {
  const db = getDb();
  PRIMA.ensurePrimaTable(db);
  const { year, semester } = semesterOf(db, req.body || {});
  const range = PRIMA.semesterRange(year, semester);
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const int = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
  let saved = 0, removed = 0, skipped = 0;
  db.transaction(() => {
    for (const r of rows) {
      const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(Number(r.employeeId));
      if (!emp) continue;
      const cur = db.prepare('SELECT id, status, settlement_id AS settlementId FROM payroll_primas WHERE employee_id = ? AND year = ? AND semester = ?').get(emp.id, year, semester);
      if (cur && (cur.status === 'paid' || cur.settlementId)) { skipped++; continue; }
      if (!r.include) { if (cur) { db.prepare('DELETE FROM payroll_primas WHERE id = ?').run(cur.id); removed++; } continue; }
      const salary = int(r.salary, 100000000), allowance = int(r.allowance, 10000000), days = int(r.days, 180), unpaidDays = int(r.unpaidDays, 180);
      const amount = PRIMA.primaAmount(salary, allowance, days);
      const start = emp.startDate && emp.startDate > range.from ? emp.startDate : range.from;
      const notes = String(r.notes || '').trim().slice(0, 300);
      if (cur) db.prepare('UPDATE payroll_primas SET period_start = ?, period_end = ?, salary = ?, allowance = ?, days = ?, unpaid_days = ?, amount = ?, notes = ? WHERE id = ?').run(start, range.to, salary, allowance, days, unpaidDays, amount, notes, cur.id);
      else db.prepare('INSERT INTO payroll_primas (employee_id, year, semester, period_start, period_end, salary, allowance, days, unpaid_days, amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(emp.id, year, semester, start, range.to, salary, allowance, days, unpaidDays, amount, notes, req.user?.name || '');
      saved++;
    }
  })();
  res.json({ saved, removed, skipped, ...PRIMA.primaPreview(db, year, semester, mapEmp, EMP_SELECT) });
});

router.post('/prima/:id/pay', ADMIN, (req, res) => {
  const db = getDb();
  PRIMA.ensurePrimaTable(db);
  const cur = PRIMA.mapPrima(db.prepare(`${PRIMA.PRIMA_SELECT} WHERE p.id = ?`).get(Number(req.params.id)));
  if (!cur) return res.status(404).json({ error: 'Prima no encontrada' });
  if (cur.status === 'paid') return res.status(400).json({ error: 'Esta prima ya está pagada' });
  if (cur.settlementId) return res.status(400).json({ error: `Esta prima está en la liquidación #${cur.settlementId}: se paga con ella` });
  if (!(cur.amount > 0)) return res.status(400).json({ error: 'La prima está en cero' });
  const paymentMethod = ['cash', 'transfer', 'card'].includes(req.body?.paymentMethod) ? req.body.paymentMethod : 'cash';
  const fromCash = Boolean(req.body?.fromCashRegister) && paymentMethod === 'cash';
  let cashMovementId = null;
  if (fromCash) {
    const r = registerCashWithdrawal(db, cur.amount, `Prima de servicios: ${cur.employeeName}`, req.user?.name);
    if (r.error) return res.status(400).json({ error: r.error });
    cashMovementId = r.id;
  }
  const cat = db.prepare("SELECT id FROM expense_categories WHERE kind = 'payroll' ORDER BY id LIMIT 1").get() || db.prepare('SELECT id FROM expense_categories ORDER BY id LIMIT 1').get();
  const t = today(db);
  let expenseId = null;
  if (cat) {
    const info = db.prepare(`INSERT INTO expenses (date, category_id, description, amount, payment_method, status, paid_at, from_cash_register, cash_movement_id, source, reference_id, created_by, notes)
      VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?, 'prima', ?, ?, ?)`)
      .run(t, cat.id, `Prima de servicios: ${cur.employeeName} (${PRIMA.semesterRange(cur.year, cur.semester).label})`, cur.amount, paymentMethod, now(db), fromCash ? 1 : 0, cashMovementId, cur.id, req.user?.name || '', cur.notes || '');
    expenseId = Number(info.lastInsertRowid);
  }
  db.prepare("UPDATE payroll_primas SET status = 'paid', paid_at = ?, payment_method = ?, from_cash_register = ?, cash_movement_id = ?, expense_id = ? WHERE id = ?")
    .run(now(db), paymentMethod, fromCash ? 1 : 0, cashMovementId, expenseId, cur.id);
  emitStaff(req);
  res.json(PRIMA.mapPrima(db.prepare(`${PRIMA.PRIMA_SELECT} WHERE p.id = ?`).get(cur.id)));
});

/** Borra la prima guardada; si estaba pagada, se reversa el gasto (y el retiro de caja si el turno sigue abierto). */
router.delete('/prima/:id', ADMIN, (req, res) => {
  const db = getDb();
  PRIMA.ensurePrimaTable(db);
  const cur = db.prepare('SELECT id, expense_id AS expenseId, settlement_id AS settlementId FROM payroll_primas WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Prima no encontrada' });
  if (cur.settlementId) return res.status(400).json({ error: `Esta prima está en la liquidación #${cur.settlementId}: anula esa liquidación primero` });
  if (cur.expenseId) {
    const exp = db.prepare('SELECT id, cash_movement_id AS cm FROM expenses WHERE id = ?').get(cur.expenseId);
    if (exp) { removeCashMovementIfOpen(db, exp.cm); db.prepare('DELETE FROM expense_payments WHERE expense_id = ?').run(exp.id); db.prepare('DELETE FROM expenses WHERE id = ?').run(exp.id); }
  }
  db.prepare('DELETE FROM payroll_primas WHERE id = ?').run(cur.id);
  emitStaff(req);
  res.json({ success: true });
});

/* ------------------------------------------------------------------ */
/* Propinas por colaborador: reparto, saldo, abonos y liquidación       */
/* ------------------------------------------------------------------ */
const PAYOUT_SELECT = `SELECT p.id, p.employee_id AS employeeId, e.name AS employeeName, e.document, e.position, p.date, p.amount, p.method, p.kind, p.period_start AS periodStart, p.period_end AS periodEnd,
  p.from_cash_register AS fromCashRegister, p.cash_movement_id AS cashMovementId, p.notes, p.created_by AS createdBy, p.created_at AS createdAt
  FROM tip_payouts p JOIN employees e ON e.id = p.employee_id`;
const mapPayout = r => ({ ...r, fromCashRegister: Boolean(r.fromCashRegister) });

router.get('/tips/config', STAFF, (req, res) => res.json(PX.readTipsConfig(getDb())));
router.put('/tips/config', ADMIN, (req, res) => res.json(PX.saveTipsConfig(getDb(), req.body || {})));

router.get('/tips/statement', STAFF, (req, res) => {
  const db = getDb();
  const from = isDate(req.query.from) ? req.query.from : `${today(db).slice(0, 7)}-01`;
  const to = isDate(req.query.to) ? req.query.to : today(db);
  if (from > to) return res.status(400).json({ error: 'Período inválido' });
  res.json(PX.tipStatement(db, from, to));
});

router.get('/tips/payouts', STAFF, (req, res) => {
  const db = getDb();
  let sql = `${PAYOUT_SELECT} WHERE 1=1`;
  const params = [];
  if (req.query.employeeId) { sql += ' AND p.employee_id = ?'; params.push(Number(req.query.employeeId)); }
  if (isDate(req.query.from)) { sql += ' AND p.date >= ?'; params.push(req.query.from); }
  if (isDate(req.query.to)) { sql += ' AND p.date <= ?'; params.push(req.query.to); }
  sql += ' ORDER BY p.date DESC, p.id DESC LIMIT 500';
  const rows = db.prepare(sql).all(...params).map(mapPayout);
  res.json({ payouts: rows, total: rows.reduce((a, r) => a + r.amount, 0) });
});

function createPayout(db, req, { employeeId, amount, date, method, fromCash, kind, periodStart, periodEnd, notes }) {
  const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(employeeId);
  if (!emp) return { error: 'Colaborador no encontrado' };
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'El monto debe ser mayor a cero' };
  const bal = PX.tipBalance(db, emp.id, date);
  if (amount > bal.balance) return { error: `${emp.name} tiene ${bal.balance.toLocaleString('es-CO')} de propinas por pagar; no se puede pagar más` };
  let cashMovementId = null;
  if (fromCash) {
    const r = registerCashWithdrawal(db, amount, `Propinas: ${emp.name}`, req.user?.name);
    if (r.error) return { error: r.error };
    cashMovementId = r.id;
  }
  const info = db.prepare('INSERT INTO tip_payouts (employee_id, date, amount, method, kind, period_start, period_end, from_cash_register, cash_movement_id, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(emp.id, date, amount, method, kind, periodStart || null, periodEnd || null, fromCash ? 1 : 0, cashMovementId, String(notes || '').trim(), req.user?.name || '');
  return { payout: mapPayout(db.prepare(`${PAYOUT_SELECT} WHERE p.id = ?`).get(info.lastInsertRowid)) };
}

// Abono: pago parcial de propinas en cualquier momento (sale de la caja o por transferencia)
router.post('/tips/payouts', STAFF, (req, res) => {
  const db = getDb();
  const method = ['cash', 'transfer'].includes(req.body.method) ? req.body.method : 'cash';
  const r = createPayout(db, req, {
    employeeId: Number(req.body.employeeId), amount: Math.round(Number(req.body.amount)), date: isDate(req.body.date) ? req.body.date : today(db),
    method, fromCash: method === 'cash' && Boolean(req.body.fromCashRegister), kind: 'abono', notes: req.body.notes,
  });
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json(r.payout);
});

// Liquidación de propinas del período (quincena o mes): paga el saldo pendiente de cada colaborador al corte
router.post('/tips/settle', ADMIN, (req, res) => {
  const db = getDb();
  const { from, to } = req.body;
  if (!isDate(from) || !isDate(to) || from > to) return res.status(400).json({ error: 'Período inválido' });
  const method = ['cash', 'transfer'].includes(req.body.method) ? req.body.method : 'cash';
  const fromCash = method === 'cash' && Boolean(req.body.fromCashRegister);
  const ids = Array.isArray(req.body.employeeIds) && req.body.employeeIds.length ? req.body.employeeIds.map(Number) : null;
  const st = PX.tipStatement(db, from, to);
  const targets = st.rows.filter(r => r.balance > 0 && (!ids || ids.includes(r.employeeId)));
  if (!targets.length) return res.status(400).json({ error: 'No hay propinas pendientes por pagar en ese corte' });
  const created = [], errors = [];
  const tx = db.transaction(() => {
    for (const t of targets) {
      const r = createPayout(db, req, { employeeId: t.employeeId, amount: t.balance, date: to > today(db) ? today(db) : to, method, fromCash, kind: 'liquidacion', periodStart: from, periodEnd: to, notes: req.body.notes || `Propinas ${from} a ${to}` });
      if (r.error) errors.push({ employeeId: t.employeeId, name: t.name, error: r.error }); else created.push(r.payout);
    }
    if (errors.length && fromCash) throw new Error(errors[0].error);
  });
  try { tx(); } catch (e) { return res.status(400).json({ error: e.message }); }
  res.status(201).json({ created, errors, total: created.reduce((a, p) => a + p.amount, 0) });
});

router.delete('/tips/payouts/:id', ADMIN, (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT * FROM tip_payouts WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Pago no encontrado' });
  removeCashMovementIfOpen(db, cur.cash_movement_id);
  db.prepare('DELETE FROM tip_payouts WHERE id = ?').run(cur.id);
  res.json({ success: true });
});

/* ------------------------------------------------------------------ */
/* Novedades de nómina (incidencias)                                    */
/* ------------------------------------------------------------------ */
router.get('/novelties/tasks', ADMIN, (req, res) => res.json(PX.readTasks(getDb())));
router.put('/novelties/tasks', ADMIN, (req, res) => res.json(PX.saveTasks(getDb(), req.body && req.body.tasks)));

/* ------------------------------------------------------------------ */
/* Préstamos a empleados (libranza sin intereses)                       */
/* ------------------------------------------------------------------ */
const LOAN_SELECT = `SELECT l.id, l.employee_id AS employeeId, e.name AS employeeName, e.document, l.date, l.amount, l.installments, l.installment_amount AS installmentAmount, l.paid_total AS paidTotal,
  l.amount - l.paid_total AS balance, l.status, l.from_cash_register AS fromCashRegister, l.notes, l.created_by AS createdBy, l.created_at AS createdAt, COALESCE(l.kind, 'loan') AS kind, l.order_id AS orderId,
  COALESCE(l.frequency, 'biweekly') AS frequency,
  (SELECT COUNT(*) FROM loan_payments p WHERE p.loan_id = l.id) AS paymentsCount,
  (SELECT COUNT(*) FROM loan_payments p WHERE p.loan_id = l.id AND p.settlement_id IS NULL) AS paymentsBefore,
  (SELECT MAX(p.settlement_id) FROM loan_payments p JOIN payroll_settlements s ON s.id = p.settlement_id WHERE p.loan_id = l.id AND s.status = 'pending') AS pendingSettlementId,
  (SELECT MAX(p.settlement_id) FROM loan_payments p WHERE p.loan_id = l.id AND p.settlement_id IS NOT NULL) AS lastSettlementId FROM employee_loans l JOIN employees e ON e.id = l.employee_id`;
const LOAN_FREQ_LABEL = { biweekly: 'cada quincena', monthly: 'cada mes' };
const mapLoan = r => ({ ...r, fromCashRegister: Boolean(r.fromCashRegister), frequencyLabel: LOAN_FREQ_LABEL[r.frequency] || r.frequency,
  remainingInstallments: r.status === 'active' && r.installmentAmount > 0 ? Math.max(1, Math.ceil(r.balance / r.installmentAmount)) : 0 });

router.get('/loans', ADMIN, (req, res) => {
  const db = getDb();
  PX.ensureConsumoCols(db);
  let sql = `${LOAN_SELECT} WHERE 1=1`;
  const params = [];
  if (req.query.employeeId) { sql += ' AND l.employee_id = ?'; params.push(Number(req.query.employeeId)); }
  if (req.query.status === 'active' || req.query.status === 'paid') { sql += ' AND l.status = ?'; params.push(req.query.status); }
  sql += ' ORDER BY (l.status = \'active\') DESC, l.date DESC, l.id DESC LIMIT 300';
  const rows = db.prepare(sql).all(...params).map(mapLoan);
  res.json({ loans: rows, lent: rows.reduce((a, r) => a + r.amount, 0), balance: rows.filter(r => r.status === 'active').reduce((a, r) => a + r.balance, 0) });
});

router.get('/loans/:id/payments', ADMIN, (req, res) => {
  res.json(getDb().prepare("SELECT p.id, p.date, p.amount, p.settlement_id AS settlementId, COALESCE(p.notes, '') AS notes FROM loan_payments p WHERE p.loan_id = ? ORDER BY p.id").all(Number(req.params.id)));
});

router.post('/loans', ADMIN, (req, res) => {
  const db = getDb();
  const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(Number(req.body.employeeId));
  if (!emp) return res.status(400).json({ error: 'Colaborador no encontrado' });
  const amount = Math.round(Number(req.body.amount));
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'El valor del préstamo debe ser mayor a cero' });
  const installments = Math.min(120, Math.max(1, Math.round(Number(req.body.installments) || 1)));
  let installmentAmount = Math.round(Number(req.body.installmentAmount));
  if (!Number.isFinite(installmentAmount) || installmentAmount <= 0) installmentAmount = Math.ceil(amount / installments);
  if (installmentAmount > amount) return res.status(400).json({ error: 'La cuota no puede ser mayor al préstamo' });
  const frequency = req.body.frequency === 'monthly' ? 'monthly' : 'biweekly';
  // Préstamo que venía de antes: cuotas que ya se habían descontado (no pasan por la caja ni por una liquidación)
  const paidBefore = Math.max(0, Math.min(installments - 1, Math.round(Number(req.body.paidInstallments) || 0)));
  const paidTotal = Math.min(amount, paidBefore * installmentAmount);
  const date = isDate(req.body.date) ? req.body.date : today(db);
  const fromCash = Boolean(req.body.fromCashRegister);
  let cashMovementId = null;
  if (fromCash) {
    const r = registerCashWithdrawal(db, amount, `Préstamo a ${emp.name}`, req.user?.name);
    if (r.error) return res.status(400).json({ error: r.error });
    cashMovementId = r.id;
  }
  const id = db.transaction(() => {
    const info = db.prepare('INSERT INTO employee_loans (employee_id, date, amount, installments, installment_amount, from_cash_register, cash_movement_id, notes, created_by, frequency, paid_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(emp.id, date, amount, installments, installmentAmount, fromCash ? 1 : 0, cashMovementId, String(req.body.notes || '').trim(), req.user?.name || '', frequency, paidTotal);
    const loanId = Number(info.lastInsertRowid);
    for (let i = 0; i < paidBefore; i++) {
      db.prepare("INSERT INTO loan_payments (loan_id, employee_id, date, amount, settlement_id, notes) VALUES (?, ?, ?, ?, NULL, 'Descontada antes de registrar el préstamo en el sistema')")
        .run(loanId, emp.id, date, i === paidBefore - 1 ? paidTotal - installmentAmount * (paidBefore - 1) : installmentAmount);
    }
    return loanId;
  })();
  res.status(201).json(mapLoan(db.prepare(`${LOAN_SELECT} WHERE l.id = ?`).get(id)));
});

router.delete('/loans/:id', ADMIN, (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT * FROM employee_loans WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Préstamo no encontrado' });
  // Solo bloquea si hay cuotas descontadas en una liquidación; las "de antes del sistema" se borran con el préstamo
  if (db.prepare('SELECT COUNT(*) AS c FROM loan_payments WHERE loan_id = ? AND settlement_id IS NOT NULL').get(cur.id).c > 0) return res.status(400).json({ error: 'Este préstamo ya tiene cuotas descontadas en nómina; no se puede eliminar' });
  if (cur.kind === 'consumo') return res.status(400).json({ error: `Es el consumo de la venta #${cur.order_id}: para quitarlo, anula esa venta en Caja → Ventas` });
  removeCashMovementIfOpen(db, cur.cash_movement_id);
  db.prepare('DELETE FROM loan_payments WHERE loan_id = ?').run(cur.id);
  db.prepare('DELETE FROM employee_loans WHERE id = ?').run(cur.id);
  res.json({ success: true });
});

/**
 * Consumo cargado al trabajador equivocado: se pasa a otro sin anular la venta, si aún no se ha descontado en una
 * liquidación. Cambia también el trabajador de la venta, el del descuento de trabajador (si era el mismo) y el tercero
 * del asiento contable.
 */
router.post('/loans/:id/employee', ADMIN, (req, res) => {
  const db = getDb();
  PX.ensureConsumoCols(db);
  const cur = db.prepare('SELECT * FROM employee_loans WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Consumo no encontrado' });
  if (cur.kind !== 'consumo') return res.status(400).json({ error: 'Solo los consumos por nómina se pueden pasar a otro trabajador' });
  if ((cur.paid_total || 0) > 0 || db.prepare('SELECT COUNT(*) AS c FROM loan_payments WHERE loan_id = ?').get(cur.id).c > 0)
    return res.status(400).json({ error: 'Este consumo ya se descontó en una liquidación de nómina: ya no se puede pasar a otro trabajador' });
  const emp = db.prepare('SELECT id, name FROM employees WHERE id = ? AND active = 1').get(Number(req.body.employeeId));
  if (!emp) return res.status(400).json({ error: 'Elige el trabajador al que se le carga el consumo' });
  const prev = db.prepare('SELECT id, name FROM employees WHERE id = ?').get(cur.employee_id) || { id: cur.employee_id, name: '' };
  if (emp.id === prev.id) return res.status(400).json({ error: `El consumo ya está a nombre de ${emp.name}` });
  const order = cur.order_id ? db.prepare('SELECT * FROM orders WHERE id = ?').get(cur.order_id) : null;
  if (order && order.status === 'cancelled') return res.status(400).json({ error: `La venta #${order.id} está anulada` });
  db.transaction(() => {
    db.prepare('UPDATE employee_loans SET employee_id = ? WHERE id = ?').run(emp.id, cur.id);
    if (!order) return;
    db.prepare('UPDATE orders SET payroll_employee_id = ? WHERE id = ?').run(emp.id, order.id);
    // El descuento de trabajador iba a la misma persona: se corrige también (el valor no depende de quién sea)
    if (order.discount_employee_id === prev.id) {
      const reason = order.discount_reason && prev.name && String(order.discount_reason).endsWith(`: ${prev.name}`)
        ? `${String(order.discount_reason).slice(0, -prev.name.length)}${emp.name}` : order.discount_reason;
      db.prepare('UPDATE orders SET discount_employee_id = ?, discount_employee_name = ?, discount_reason = ? WHERE id = ?').run(emp.id, emp.name, reason, order.id);
    }
    // El asiento de la venta lleva al trabajador como tercero: se anula y se vuelve a generar con el nuevo
    const entry = L.postedEntry(db, 'sale', order.id);
    if (entry) L.voidEntry(db, entry.id, `Consumo pasado de ${prev.name} a ${emp.name}`);
  })();
  try { L.syncLedger(db); } catch (e) { console.warn('Contabilidad:', e.message); }
  console.log(`[consumo] #${cur.id} venta #${cur.order_id || '-'}: de ${prev.name} a ${emp.name} por ${req.user?.name || '?'}`);
  res.json(mapLoan(db.prepare(`${LOAN_SELECT} WHERE l.id = ?`).get(cur.id)));
});

router.get('/novelties/types', STAFF, (req, res) => res.json(Object.entries(PX.NOVELTY_TYPES).map(([id, t]) => ({ id, ...t }))));

router.get('/novelties', ADMIN, (req, res) => {
  const db = getDb();
  let sql = `${PX.NOV_SELECT} WHERE 1=1`;
  const params = [];
  if (req.query.employeeId) { sql += ' AND n.employee_id = ?'; params.push(Number(req.query.employeeId)); }
  // carry=1: también las sin liquidar de antes del período (la próxima liquidación las incluye igual)
  if (isDate(req.query.from)) { sql += req.query.carry === '1' ? ' AND (n.date >= ? OR n.settlement_id IS NULL)' : ' AND n.date >= ?'; params.push(req.query.from); }
  if (isDate(req.query.to)) { sql += ' AND n.date <= ?'; params.push(req.query.to); }
  if (req.query.pending === '1') sql += ' AND n.settlement_id IS NULL';
  sql += ' ORDER BY n.date DESC, n.id DESC LIMIT 500';
  res.json(db.prepare(sql).all(...params).map(PX.mapNovelty));
});

function noveltyInput(db, body, preview = false) {
  const emp = db.prepare(`${EMP_SELECT} WHERE id = ?`).get(Number(body.employeeId));
  if (!emp) return { error: 'Colaborador no encontrado' };
  const type = String(body.type || '');
  const t = PX.NOVELTY_TYPES[type];
  if (!t) return { error: 'Tipo de novedad inválido' };
  const date = isDate(body.date) ? body.date : today(db);
  if (beforeStart(emp, date)) return { error: beforeStart(emp, date) };
  const quantity = Math.max(0, Number(body.quantity) || 0);
  const cfg = payroll.readConfig(db);
  let task = null;
  if (type === 'task') {
    task = PX.readTasks(db).find(x => x.id === String(body.taskId || ''));
    if (!task) return { error: 'Elige el adicional (armado de carne, lavado de campana...)' };
  }
  const auto = task ? { amount: Math.round(quantity * task.amount), pct: null } : PX.noveltyAmount(mapEmp(emp), type, quantity, date, cfg);
  if (task && !(task.amount > 0) && (body.amount === undefined || body.amount === '' || body.amount === null) && !preview) return { error: `Define la tarifa de "${task.name}" en Novedades → Adicionales y tarifas, o escribe el valor` };
  const manual = body.amount !== undefined && body.amount !== null && body.amount !== '' ? Math.round(Number(body.amount)) : null;
  const amount = manual !== null && Number.isFinite(manual) ? manual : auto.amount;
  if (preview && t.auto && amount === 0) return { emp, type, t, date, quantity, amount: 0, pct: auto.pct, suggested: 0, warnings: ['Este colaborador no tiene valor base (sueldo o valor por día) en su ficha; edítalo o escribe el valor a mano.'] };
  if (amount === null || !Number.isFinite(amount) || amount <= 0) return { error: t.auto ? 'Indica la cantidad (días u horas) o el valor' : 'Indica el valor' };
  // Novedad operativa: el concepto es obligatorio y queda como nombre de la novedad
  const concept = String(body.notes || '').trim();
  if (type === 'operational' && concept.length < 3 && !preview) return { error: 'Escribe el concepto (ej. domicilio repetido: pedido incompleto #1234)' };
  if (t.unit !== 'valor' && quantity <= 0 && manual === null) return { error: `Indica la cantidad de ${t.unit}` };
  // Aviso: si el colaborador tiene extras/recargos automáticos por asistencia, un festivo con asistencia ya se paga solo
  const warnings = [];
  if (type === 'holiday_worked' && emp.overtime && db.prepare('SELECT id FROM attendance WHERE employee_id = ? AND date = ?').get(emp.id, date) && payroll.isSundayOrHoliday(date))
    warnings.push('Ese día tiene asistencia y el colaborador tiene activos los recargos automáticos: el recargo festivo ya se calcula solo en la liquidación. Revisa que no se pague dos veces.');
  return { emp, type, t, date, quantity, amount, pct: manual === null ? auto.pct : null, suggested: auto.amount, warnings, label: task ? task.name : type === 'operational' ? concept.slice(0, 120) : null };
}

router.post('/novelties/preview', ADMIN, (req, res) => {
  const r = noveltyInput(getDb(), req.body || {}, true);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ amount: r.amount, suggested: r.suggested, pct: r.pct, label: r.t.label, unit: r.t.unit, group: r.t.group, warnings: r.warnings });
});

router.post('/novelties', ADMIN, (req, res) => {
  const db = getDb();
  const r = noveltyInput(db, req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  res.status(201).json({ ...insertNovelty(db, r, req.body.notes, req.user?.name), warnings: r.warnings });
});

function insertNovelty(db, r, notes, createdBy) {
  const info = db.prepare('INSERT INTO payroll_novelties (employee_id, date, type, quantity, amount, pct, notes, created_by, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(r.emp.id, r.date, r.type, r.quantity, r.amount, r.pct, String(notes || '').trim(), createdBy || '', r.label);
  return PX.mapNovelty(db.prepare(`${PX.NOV_SELECT} WHERE n.id = ?`).get(info.lastInsertRowid));
}

router.delete('/novelties/:id', ADMIN, (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT id, settlement_id FROM payroll_novelties WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Novedad no encontrada' });
  if (cur.settlement_id) return res.status(400).json({ error: 'Esta novedad ya está en una liquidación; elimina primero la liquidación' });
  db.prepare('DELETE FROM payroll_novelties WHERE id = ?').run(cur.id);
  res.json({ success: true });
});

/* ------------------------------------------------------------------ */
/* Resumen                                                              */
/* ------------------------------------------------------------------ */
router.get('/summary', ADMIN, (req, res) => {
  const db = getDb();
  const t = today(db);
  const monthStart = `${t.slice(0, 7)}-01`;
  res.json({
    activeEmployees: db.prepare('SELECT COUNT(*) AS c FROM employees WHERE active = 1').get().c,
    presentToday: db.prepare('SELECT COUNT(*) AS c FROM attendance WHERE date = ?').get(t).c,
    monthTips: db.prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM tips WHERE date >= ?').get(monthStart).t,
    unsettledAdvances: db.prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM advances WHERE settled = 0').get().t,
    pendingSettlements: db.prepare("SELECT COALESCE(SUM(total), 0) AS t, COUNT(*) AS c FROM payroll_settlements WHERE status = 'pending'").get(),
    monthPayrollPaid: db.prepare("SELECT COALESCE(SUM(total), 0) AS t FROM payroll_settlements WHERE status = 'paid' AND paid_at >= ?").get(monthStart).t,
    payModes: PAY_MODE_LABEL,
  });
});

/* ------------------------------------------------------------------ */
/* Parámetros de nómina (jornada, recargos, salario mínimo...)          */
/* ------------------------------------------------------------------ */
router.get('/payroll-config', STAFF, (req, res) => res.json({ ...payroll.readConfig(getDb()), defaults: payroll.DEFAULT_CONFIG }));
router.put('/payroll-config', ADMIN, (req, res) => {
  try { res.json({ ...payroll.saveConfig(getDb(), req.body || {}), defaults: payroll.DEFAULT_CONFIG }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
/* ------------------------------------------------------------------ */
/* Festivos: calendario del año y, por festivo, quién trabajó y a quién se le sumó el recargo */
/* ------------------------------------------------------------------ */
const isHolidayDate = d => isDate(d) && payroll.colombianHolidays(Number(d.slice(0, 4))).has(d);

router.get('/holidays/:year', STAFF, (req, res) => {
  const db = getDb();
  const year = Number(req.params.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ error: 'Año inválido' });
  const t = today(db);
  const range = [`${year}-01-01`, `${year}-12-31`];
  const paid = new Map(db.prepare("SELECT date, COUNT(DISTINCT employee_id) AS c, SUM(amount) AS total FROM payroll_novelties WHERE type = 'holiday_worked' AND date BETWEEN ? AND ? GROUP BY date").all(...range).map(r => [r.date, r]));
  const att = new Map(db.prepare('SELECT date, COUNT(DISTINCT employee_id) AS c FROM attendance WHERE date BETWEEN ? AND ? GROUP BY date').all(...range).map(r => [r.date, r.c]));
  // Desde cuándo se lleva la nómina en el sistema (primera liquidación o primera ficha): lo anterior no se marca como "sin recargo"
  const first = db.prepare('SELECT MIN(period_start) AS d FROM payroll_settlements').get().d || String(db.prepare('SELECT MIN(created_at) AS d FROM employees').get().d || t).slice(0, 10);
  res.json({
    year, today: t, trackedFrom: first,
    holidays: [...payroll.colombianHolidays(year)].sort().map(date => ({
      date, name: payroll.holidayName(date), past: date <= t, beforeSystem: date < first,
      paidCount: paid.get(date)?.c || 0, paidTotal: paid.get(date)?.total || 0, attendanceCount: att.get(date) || 0,
    })),
  });
});

/** Colaboradores frente a un festivo: si marcaron asistencia, si ya tienen el recargo y cuánto les correspondería. */
function holidayStaff(db, date) {
  const cfg = payroll.readConfig(db);
  const emps = db.prepare(`${EMP_SELECT} WHERE active = 1 OR id IN (SELECT employee_id FROM payroll_novelties WHERE type = 'holiday_worked' AND date = ?) ORDER BY name COLLATE NOCASE`).all(date);
  const novs = db.prepare(`SELECT n.id, n.employee_id AS employeeId, n.amount, n.settlement_id AS settlementId, s.status AS settlementStatus
    FROM payroll_novelties n LEFT JOIN payroll_settlements s ON s.id = n.settlement_id WHERE n.type = 'holiday_worked' AND n.date = ?`).all(date);
  const att = db.prepare('SELECT employee_id AS employeeId, check_in AS checkIn, check_out AS checkOut, hours FROM attendance WHERE date = ?').all(date);
  const sets = db.prepare('SELECT id, employee_id AS employeeId, status FROM payroll_settlements WHERE period_start <= ? AND period_end >= ?').all(date, date);
  return emps.map(r => {
    const emp = mapEmp(r);
    const n = novs.find(x => x.employeeId === r.id);
    const a = att.find(x => x.employeeId === r.id);
    const s = sets.find(x => x.employeeId === r.id);
    const sug = PX.noveltyAmount(emp, 'holiday_worked', 1, date, cfg);
    return {
      employeeId: r.id, name: r.name, position: r.position, payModeLabel: emp.payModeLabel, active: emp.active,
      attendance: a ? { checkIn: a.checkIn, checkOut: a.checkOut, hours: a.hours } : null,
      autoPaid: Boolean(emp.overtime && a && !n),
      novelty: n ? { id: n.id, amount: n.amount, settlementId: n.settlementId, settlementStatus: n.settlementStatus } : null,
      periodSettlement: s ? { id: s.id, status: s.status } : null,
      suggested: sug.amount || 0, pct: sug.pct,
    };
  });
}

router.get('/holidays/day/:date', ADMIN, (req, res) => {
  const db = getDb();
  const date = req.params.date;
  if (!isHolidayDate(date)) return res.status(400).json({ error: 'Esa fecha no es festivo' });
  const cfg = payroll.readConfig(db);
  res.json({ date, name: payroll.holidayName(date), past: date <= today(db), pct: cfg.sundayPct !== null && cfg.sundayPct !== undefined ? cfg.sundayPct : payroll.sundayPctFor(date), staff: holidayStaff(db, date) });
});

// Marca de una vez a los que trabajaron el festivo: a cada uno se le suma la novedad "Festivo trabajado" (recargo de ley)
router.post('/holidays/day/:date/worked', ADMIN, (req, res) => {
  const db = getDb();
  const date = req.params.date;
  if (!isHolidayDate(date)) return res.status(400).json({ error: 'Esa fecha no es festivo' });
  if (date > today(db)) return res.status(400).json({ error: 'Ese festivo todavía no ha llegado' });
  const ids = [...new Set(idList(req.body && req.body.employeeIds))];
  if (!ids.length) return res.status(400).json({ error: 'Elige al menos un colaborador' });
  const name = payroll.holidayName(date);
  const staff = new Map(holidayStaff(db, date).map(s => [s.employeeId, s]));
  const created = [], skipped = [];
  db.transaction(() => {
    for (const id of ids) {
      const s = staff.get(id);
      if (!s) { skipped.push({ employeeId: id, reason: 'Colaborador no encontrado' }); continue; }
      if (s.novelty) { skipped.push({ employeeId: id, name: s.name, reason: 'Ya tenía el recargo sumado' }); continue; }
      if (s.autoPaid) { skipped.push({ employeeId: id, name: s.name, reason: 'Marcó asistencia ese día y el recargo sale solo en su liquidación' }); continue; }
      const r = noveltyInput(db, { employeeId: id, date, type: 'holiday_worked', quantity: 1, notes: `Festivo: ${name}` });
      if (r.error) { skipped.push({ employeeId: id, name: s.name, reason: r.error }); continue; }
      const nov = insertNovelty(db, r, `Festivo: ${name}`, req.user?.name);
      created.push({ employeeId: id, name: s.name, amount: nov.amount, periodSettled: Boolean(s.periodSettlement) });
    }
  })();
  res.json({ created, skipped, date, name, staff: holidayStaff(db, date) });
});

/* ------------------------------------------------------------------ */
/* Mi cuenta: cada colaborador ve SOLO lo suyo (comprobantes, consumos, préstamos, propinas, próxima liquidación) */
/* ------------------------------------------------------------------ */
router.get('/me', (req, res) => {
  const db = getDb();
  PX.ensureConsumoCols(db);
  const emp = req.user && db.prepare(`${EMP_SELECT} WHERE user_id = ? AND active = 1 ORDER BY id LIMIT 1`).get(req.user.id);
  if (!emp) return res.json({ linked: false });
  // Período en curso: la quincena (cortes el 15 y el 30; el 31 pasa a la primera quincena del mes siguiente)
  const t = today(db);
  const day = Number(t.slice(8, 10));
  const lastDay = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).getUTCDate();
  const from = day <= 15 ? `${t.slice(0, 7)}-01` : `${t.slice(0, 7)}-16`;
  const to = day <= 15 ? `${t.slice(0, 7)}-15` : `${t.slice(0, 7)}-${String(Math.min(30, lastDay)).padStart(2, '0')}`;
  const tipsHidden = Boolean(PX.readTipsConfig(db).hideFromStaff);
  const novOut = n => ({ id: n.id, date: n.date, type: n.type, label: n.label, notes: n.notes, group: n.group, quantity: n.quantity, unit: n.unit, amount: n.amount,
    settlementId: n.settlementId || null, holidayName: n.type === 'holiday_worked' ? payroll.holidayName(n.date) : '' });
  // Comprobantes: a cada novedad de festivo se le pone el nombre del festivo
  const workerSet = st => {
    const det = st.details || null;
    if (det && Array.isArray(det.novelties)) det.novelties = det.novelties.map(n => ({ ...n, holidayName: n.holidayName || (n.type === 'holiday_worked' ? payroll.holidayName(n.date) : '') }));
    return st;
  };
  // ¿Ya está hecha la liquidación de esta quincena? Entonces se muestra la real (con el festivo y las demás novedades), no una estimación
  const currentRow = db.prepare(`${SET_SELECT} WHERE s.employee_id = ? AND s.period_start <= ? AND s.period_end >= ? ORDER BY s.id DESC LIMIT 1`).get(emp.id, to, from);
  const currentSettlement = currentRow ? workerSet(mapSet(currentRow)) : null;
  let preview = null;
  if (!currentSettlement) {
    try {
      const c = computeSettlement(db, emp, from, to);
      preview = { periodStart: from, periodEnd: to, units: c.units, unitLabel: c.unitLabel, baseTotal: c.baseTotal, extrasTotal: c.extrasTotal, allowanceTotal: c.allowanceTotal,
        tipsTotal: c.tipsTotal, tipsAccrued: c.tipsAccrued, tipsSeparate: c.tipsSeparate, advancesTotal: c.advancesTotal, loansTotal: c.loansTotal, legalDeductionsTotal: c.legalDeductionsTotal,
        noveltiesExtras: c.noveltiesExtras, noveltiesBonus: c.noveltiesBonus, noveltiesAbsence: c.noveltiesAbsence, noveltiesDeductions: c.noveltiesDeductions, subtotal: c.subtotal,
        attendance: c.attendance.length, novelties: c.novelties.map(novOut), extras: (c.extras && c.extras.lines) || [], primaTotal: c.primaTotal, primas: c.primas.map(p => ({ label: p.label, amount: p.amount })) };
    } catch (e) { preview = null; }
  }
  const loans = db.prepare(`${LOAN_SELECT} WHERE l.employee_id = ? ORDER BY (l.status = 'active') DESC, l.date DESC, l.id DESC LIMIT 200`).all(emp.id).map(mapLoan);
  // Consumos: qué productos fueron (de la venta cobrada por nómina)
  const itemsOf = db.prepare('SELECT name, size, quantity, price FROM order_items WHERE order_id = ? ORDER BY id');
  const orderOf = db.prepare('SELECT subtotal, discount, total, created_at AS createdAt, sale_label AS label FROM orders WHERE id = ?');
  for (const l of loans) if (l.kind === 'consumo' && l.orderId) { l.order = orderOf.get(l.orderId) || null; l.items = itemsOf.all(l.orderId); }
  const settlements = db.prepare(`${SET_SELECT} WHERE s.employee_id = ? ORDER BY s.period_end DESC, s.id DESC LIMIT 60`).all(emp.id).map(mapSet).map(workerSet);
  const advances = db.prepare(`${ADV_SELECT} WHERE a.employee_id = ? AND a.settled = 0 ORDER BY a.date DESC`).all(emp.id).map(mapAdv);
  PRIMA.ensurePrimaTable(db);
  const primas = db.prepare(`${PRIMA.PRIMA_SELECT} WHERE p.employee_id = ? ORDER BY p.year DESC, p.semester DESC LIMIT 20`).all(emp.id).map(PRIMA.mapPrima)
    .map(p => ({ id: p.id, label: PRIMA.semesterRange(p.year, p.semester).label, days: p.days, salary: p.salary, allowance: p.allowance, amount: p.amount, status: p.status, paidAt: p.paidAt, paymentMethod: p.paymentMethod, settlementId: p.settlementId }));
  // Novedades (festivos, bonificaciones, adicionales, descuentos...): primero las que faltan por liquidar
  const novelties = db.prepare(`${PX.NOV_SELECT} WHERE n.employee_id = ? ORDER BY (n.settlement_id IS NULL) DESC, n.date DESC, n.id DESC LIMIT 60`).all(emp.id).map(PX.mapNovelty).map(novOut);
  // Turnos (asistencia) recientes
  const attendance = db.prepare('SELECT date, check_in AS checkIn, check_out AS checkOut, hours, source FROM attendance WHERE employee_id = ? ORDER BY date DESC, id DESC LIMIT 45').all(emp.id);
  // Festivos de este año y el siguiente, con lo que se le pagó de cada uno
  const year = Number(t.slice(0, 4));
  const holNov = db.prepare(`SELECT n.date, n.amount, n.settlement_id AS settlementId, s.status AS settlementStatus FROM payroll_novelties n
    LEFT JOIN payroll_settlements s ON s.id = n.settlement_id WHERE n.employee_id = ? AND n.type = 'holiday_worked' AND n.date BETWEEN ? AND ?`).all(emp.id, `${year}-01-01`, `${year + 1}-12-31`);
  const attDays = new Set(db.prepare('SELECT date FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ?').all(emp.id, `${year}-01-01`, `${year + 1}-12-31`).map(r => r.date));
  // Desde cuándo se lleva su nómina en el sistema (su primera liquidación, o cuando se creó su ficha): lo anterior no sale como "sin recargo"
  const trackedFrom = db.prepare('SELECT MIN(period_start) AS d FROM payroll_settlements WHERE employee_id = ?').get(emp.id).d || String(emp.createdAt || t).slice(0, 10);
  const holidays = [year, year + 1].flatMap(y => [...payroll.colombianHolidays(y)]).sort().map(date => {
    const n = holNov.find(x => x.date === date);
    return {
      date, name: payroll.holidayName(date), past: date <= t, beforeStart: Boolean(emp.startDate && date < emp.startDate), beforeSystem: date < trackedFrom,
      attendance: attDays.has(date), autoPaid: Boolean(emp.overtime && attDays.has(date) && !n),
      paid: n ? { amount: n.amount, settlementId: n.settlementId || null, status: !n.settlementId ? 'pending' : n.settlementStatus === 'paid' ? 'paid' : 'settled' } : null,
    };
  });
  const yearPaid = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(total), 0) AS total FROM payroll_settlements WHERE employee_id = ? AND status = 'paid' AND substr(period_end, 1, 4) = ?").get(emp.id, String(year));
  const monthAttendance = db.prepare('SELECT COUNT(*) AS c FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ?').get(emp.id, `${t.slice(0, 7)}-01`, `${t.slice(0, 7)}-31`).c;
  const { bankAccount, notes, ...pub } = mapEmp(emp); void notes;
  // Propinas ocultas al personal: no se muestran ni se suman en la estimación que ve el colaborador
  if (preview && tipsHidden) { preview.subtotal -= preview.tipsTotal || 0; preview.tipsTotal = 0; preview.tipsAccrued = null; preview.tipsHidden = true; }
  res.json({
    linked: true, today: t, trackedFrom,
    employee: { ...pub, bankAccountLast4: bankAccount ? String(bankAccount).slice(-4) : '' },
    period: { from, to }, currentSettlement, preview, tipsHidden,
    loans, settlements, advances, novelties, attendance, holidays, monthAttendance, primas,
    yearSummary: {
      year, paidTotal: yearPaid.total, paidCount: yearPaid.c,
      holidaysPaid: holidays.filter(h => h.paid && h.date.startsWith(String(year))).length,
      holidaysPaidTotal: holidays.filter(h => h.paid && h.date.startsWith(String(year))).reduce((a, h) => a + h.paid.amount, 0),
    },
    balances: {
      consumos: loans.filter(l => l.kind === 'consumo' && l.status === 'active').reduce((a, l) => a + l.balance, 0),
      loans: loans.filter(l => l.kind !== 'consumo' && l.status === 'active').reduce((a, l) => a + l.balance, 0),
      advances: advances.reduce((a, r) => a + r.amount, 0),
    },
  });
});

module.exports = router;
// La demo liquida con el mismo cálculo (demoData.js)
module.exports.computeSettlement = computeSettlement;
module.exports.EMP_SELECT = EMP_SELECT;
