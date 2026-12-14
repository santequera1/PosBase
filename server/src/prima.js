/**
 * Prima de servicios (Colombia, art. 306 CST): 30 días de salario por año, pagados en dos partes
 * (a más tardar el 30 de junio y el 20 de diciembre).
 *
 *   prima = (salario mensual + auxilio de transporte si aplica) × días trabajados del semestre ÷ 360
 *
 * - Solo para sueldo fijo (mensual o quincenal). Pago por día, por turno o por hora no la calcula:
 *   en los negocios que lo usan son personas que vienen ciertos días (lo decide el administrador).
 * - Días del semestre en base 360 (mes de 30), desde el 1 de enero / 1 de julio o la fecha de ingreso si es posterior.
 * - Se restan las faltas y licencias no remuneradas (novedades) y los días que se pagaron de menos en las
 *   liquidaciones del semestre (cuando en la liquidación se escribieron menos días trabajados). Todo se puede corregir a mano.
 * - La prima no lleva descuentos de salud ni pensión: se paga aparte de la liquidación de nómina.
 */
const payroll = require('./payroll');

const ready = new WeakSet();
function ensurePrimaTable(db) {
  if (ready.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS payroll_primas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      year INTEGER NOT NULL,
      semester INTEGER NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      salary INTEGER NOT NULL DEFAULT 0,
      allowance INTEGER NOT NULL DEFAULT 0,
      days INTEGER NOT NULL DEFAULT 0,
      unpaid_days INTEGER NOT NULL DEFAULT 0,
      amount INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      paid_at TEXT,
      payment_method TEXT,
      from_cash_register INTEGER DEFAULT 0,
      cash_movement_id INTEGER,
      expense_id INTEGER,
      notes TEXT DEFAULT '',
      created_by TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours')),
      UNIQUE(employee_id, year, semester)
    );
  `);
  // La prima pendiente puede pagarse dentro de la liquidación de nómina (una sola transferencia)
  const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  if (!cols('payroll_primas').includes('settlement_id')) db.exec('ALTER TABLE payroll_primas ADD COLUMN settlement_id INTEGER');
  if (!cols('payroll_settlements').includes('prima_total')) db.exec('ALTER TABLE payroll_settlements ADD COLUMN prima_total INTEGER DEFAULT 0');
  ready.add(db);
}

const semesterRange = (year, semester) => semester === 1
  ? { from: `${year}-01-01`, to: `${year}-06-30`, label: `enero a junio de ${year}`, due: `${year}-06-30` }
  : { from: `${year}-07-01`, to: `${year}-12-31`, label: `julio a diciembre de ${year}`, due: `${year}-12-20` };

/** Salario mensual equivalente (el quincenal se guarda por quincena). */
const monthlySalary = emp => emp.payMode === 'biweekly' ? Math.round(emp.baseAmount * 2) : Math.round(emp.baseAmount || 0);

const PRIMA_SELECT = `SELECT p.id, p.employee_id AS employeeId, e.name AS employeeName, e.document, e.position, p.year, p.semester, p.period_start AS periodStart, p.period_end AS periodEnd,
  p.salary, p.allowance, p.days, p.unpaid_days AS unpaidDays, p.amount, p.status, p.paid_at AS paidAt, p.payment_method AS paymentMethod,
  p.from_cash_register AS fromCashRegister, p.cash_movement_id AS cashMovementId, p.expense_id AS expenseId, p.settlement_id AS settlementId, p.notes, p.created_by AS createdBy, p.created_at AS createdAt
  FROM payroll_primas p JOIN employees e ON e.id = p.employee_id`;
const mapPrima = r => r && ({ ...r, fromCashRegister: Boolean(r.fromCashRegister) });

/** Días no trabajados del período: faltas y licencias (novedades) + días pagados de menos en liquidaciones de sueldo fijo. */
function unpaidDaysOf(db, empId, from, to) {
  const nov = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS q FROM payroll_novelties WHERE employee_id = ? AND type IN ('absence', 'unpaid_leave') AND date BETWEEN ? AND ?").get(empId, from, to).q;
  let settled = 0;
  const detail = [];
  for (const s of db.prepare("SELECT period_start AS a, period_end AS b, pay_mode AS m, units, details FROM payroll_settlements WHERE employee_id = ? AND pay_mode IN ('monthly', 'biweekly') AND period_start >= ? AND period_end <= ? ORDER BY period_start").all(empId, from, to)) {
    let det = null; try { det = s.details ? JSON.parse(s.details) : null; } catch { det = null; }
    const periodDays = det && Number.isFinite(Number(det.periodDays)) ? Number(det.periodDays) : payroll.days30(s.a, s.b);
    const worked = det && det.daysWorked !== null && det.daysWorked !== undefined ? Number(det.daysWorked) : Number(s.units);
    const gap = Number.isFinite(worked) ? Math.max(0, Math.round(periodDays - worked)) : 0;
    if (gap > 0) { settled += gap; detail.push({ from: s.a, to: s.b, days: gap }); }
  }
  return { novelties: Math.round(Number(nov) || 0), settlements: settled, settlementDetail: detail, total: Math.round(Number(nov) || 0) + settled };
}

/**
 * Cálculo sugerido de la prima del semestre para todos los colaboradores activos (y los inactivos que ya la tengan guardada).
 * Devuelve también lo guardado (pendiente o pagado), que manda sobre lo sugerido.
 */
function primaPreview(db, year, semester, mapEmp, EMP_SELECT) {
  ensurePrimaTable(db);
  const cfg = payroll.readConfig(db);
  const range = semesterRange(year, semester);
  const saved = new Map(db.prepare(`${PRIMA_SELECT} WHERE p.year = ? AND p.semester = ?`).all(year, semester).map(r => [r.employeeId, mapPrima(r)]));
  const emps = db.prepare(`${EMP_SELECT} ORDER BY name`).all().map(mapEmp).filter(e => e.active || saved.has(e.id));
  const rows = emps.map(emp => {
    const fixed = emp.payMode === 'monthly' || emp.payMode === 'biweekly';
    const salary = monthlySalary(emp);
    const warnings = [];
    let reason = '';
    if (!fixed) reason = `${emp.payModeLabel || emp.payMode}: no se calcula prima`;
    else if (!(salary > 0)) reason = 'No tiene sueldo escrito';
    const start = emp.startDate && emp.startDate > range.from ? emp.startDate : range.from;
    if (fixed && !emp.startDate) warnings.push('Sin fecha de ingreso: se toma el semestre completo');
    if (fixed && emp.startDate && emp.startDate > range.to) reason = reason || `Ingresó el ${emp.startDate}, después del semestre`;
    if (fixed && emp.startDate && emp.startDate > range.from) {
      const before = db.prepare('SELECT MIN(period_start) AS d FROM payroll_settlements WHERE employee_id = ? AND period_start < ? AND period_end >= ?').get(emp.id, emp.startDate, range.from).d;
      if (before) warnings.push(`Tiene liquidaciones desde el ${before}, antes de su fecha de ingreso (${emp.startDate}): revisa la fecha`);
    }
    const allowanceApplies = Boolean(emp.transportAllowance) && salary <= cfg.smmlv * 2;
    const periodDays = start <= range.to ? payroll.days30(start, range.to) : 0;
    const unpaid = unpaidDaysOf(db, emp.id, start, range.to);
    const days = Math.max(0, periodDays - unpaid.total);
    const allowance = allowanceApplies ? Math.round(cfg.transportAllowance) : 0;
    const amount = Math.round(((salary + allowance) * days) / 360);
    return {
      employeeId: emp.id, name: emp.name, document: emp.document, position: emp.position, active: emp.active, payMode: emp.payMode, payModeLabel: emp.payModeLabel,
      startDate: emp.startDate, eligible: !reason, reason, warnings, salary, transportAllowance: Boolean(emp.transportAllowance), allowanceApplies,
      allowanceValue: Math.round(cfg.transportAllowance), allowance, from: start, to: range.to, periodDays, unpaid, days, amount,
      saved: saved.get(emp.id) || null,
    };
  });
  return { year, semester, ...range, smmlv: cfg.smmlv, transportAllowance: cfg.transportAllowance, rows };
}

/** Primas guardadas y sin pagar que todavía no están en una liquidación: entran en la próxima (sin salud ni pensión). */
function pendingPrimas(db, empId) {
  ensurePrimaTable(db);
  return db.prepare(`${PRIMA_SELECT} WHERE p.employee_id = ? AND p.status = 'pending' AND p.settlement_id IS NULL AND p.amount > 0 ORDER BY p.year, p.semester`).all(empId).map(mapPrima)
    .map(p => ({ ...p, label: `Prima de servicios (${semesterRange(p.year, p.semester).label})` }));
}

const primaAmount = (salary, allowance, days) => Math.round(((Math.max(0, salary) + Math.max(0, allowance)) * Math.max(0, days)) / 360);

module.exports = { pendingPrimas, ensurePrimaTable, semesterRange, primaPreview, primaAmount, PRIMA_SELECT, mapPrima, monthlySalary };
