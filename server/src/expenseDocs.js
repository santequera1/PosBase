/**
 * Documentos contables de compras y terceros que pidió el contador:
 *  - Compra o gasto con detalle por cuenta: una sola factura (proveedor, número, fecha, forma de pago, retención) con varias
 *    líneas, cada una con su cuenta del PUC (activo fijo 15xx, inventario 14xx, gasto 5xxx, costo 6xxx…), su valor antes de IVA y su IVA.
 *  - Notas crédito y débito de proveedor y de cliente: comprobantes del libro diario con numeración propia (NCP, NDP, NCC, NDC)
 *    y tercero obligatorio. La nota crédito de proveedor se puede aplicar a una factura pendiente y le baja el saldo por pagar.
 */
const LINES_KEY = 'lines';
const NOTE_SOURCES = ['note_cp', 'note_dp', 'note_cc', 'note_dc'];
/** Comprobantes que registra el contador a mano (no salen de un documento del POS): no se borran al regenerar la contabilidad. */
const HAND_SOURCES = ['manual', ...NOTE_SOURCES];

function hasCol(db, table, col) { return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col); }
function addCol(db, table, col, def) { if (!hasCol(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); }

function initExpenseDocs(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS expense_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
      account_code TEXT NOT NULL,
      description TEXT DEFAULT '',
      amount INTEGER NOT NULL DEFAULT 0,
      tax_amount INTEGER NOT NULL DEFAULT 0,
      sort INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_expense_lines ON expense_lines(expense_id);
  `);
  addCol(db, 'expenses', 'lines_sig', 'TEXT');
  addCol(db, 'expense_categories', 'system_key', 'TEXT');
  addCol(db, 'expense_payments', 'note_entry_id', 'INTEGER');
  linesCategoryId(db);
}

/** Categoría interna de los gastos con detalle por cuenta (la cuenta va en cada línea, no en la categoría). */
function linesCategoryId(db) {
  const cur = db.prepare('SELECT id FROM expense_categories WHERE system_key = ?').get(LINES_KEY);
  if (cur) return cur.id;
  let name = 'Detalle por cuenta';
  if (db.prepare('SELECT id FROM expense_categories WHERE LOWER(name) = LOWER(?)').get(name)) name = 'Detalle por cuenta (contador)';
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM expense_categories').get().m;
  const info = db.prepare("INSERT INTO expense_categories (name, emoji, kind, pl_group, sort_order, is_system, account_code, system_key) VALUES (?, '🧾', 'other', 'other', ?, 1, '519595', ?)").run(name, max + 1, LINES_KEY);
  return Number(info.lastInsertRowid);
}

/** Dónde cae una cuenta del PUC en los informes de gestión. null = no es gasto del período (activo, pasivo…). */
function accountGroup(code) {
  const c = String(code || '');
  if (c.startsWith('14') || c[0] === '6' || c[0] === '7') return { kind: 'cogs', plGroup: 'cost' };
  if (c.startsWith('5105')) return { kind: 'payroll', plGroup: 'personnel' };
  if (c.startsWith('52')) return { kind: 'opex', plGroup: 'sales' };
  if (c.startsWith('53')) return { kind: 'opex', plGroup: 'financial' };
  if (c.startsWith('54')) return { kind: 'other', plGroup: 'other' };
  if (c[0] === '5') return { kind: 'opex', plGroup: 'admin' };
  return null;
}

const DEFAULT_GROUP_SQL = "COALESCE(c.pl_group, CASE c.kind WHEN 'cogs' THEN 'cost' WHEN 'payroll' THEN 'personnel' WHEN 'other' THEN 'other' ELSE 'admin' END)";

/**
 * Partes de los gastos del rango para los informes de gestión (resumen, estado de resultados mes a mes, informe contable).
 * Un gasto normal es una parte con su categoría; uno con detalle por cuenta se reparte por líneas según la cuenta,
 * y las líneas de activo (muebles, equipos, anticipos…) no cuentan como gasto.
 */
function expenseParts(db, from, to = '9999-12-31') {
  const plain = db.prepare(`
    SELECT e.id AS expenseId, e.date, e.amount, c.id AS categoryId, c.name, c.emoji, c.kind, ${DEFAULT_GROUP_SQL} AS plGroup
    FROM expenses e JOIN expense_categories c ON c.id = e.category_id
    WHERE e.date BETWEEN ? AND ? AND e.voided_at IS NULL AND NOT EXISTS (SELECT 1 FROM expense_lines l WHERE l.expense_id = e.id)
  `).all(from, to);
  const lines = db.prepare(`
    SELECT e.id AS expenseId, e.date, l.account_code AS code, COALESCE(a.name, l.account_code) AS accountName, l.amount + l.tax_amount AS amount
    FROM expense_lines l JOIN expenses e ON e.id = l.expense_id LEFT JOIN accounts a ON a.code = l.account_code
    WHERE e.date BETWEEN ? AND ? AND e.voided_at IS NULL
  `).all(from, to);
  const parts = plain.map(p => ({ ...p, account: null }));
  for (const l of lines) {
    const g = accountGroup(l.code);
    if (!g) continue;
    parts.push({ expenseId: l.expenseId, date: l.date, amount: l.amount, categoryId: null, account: l.code, name: `${l.code} ${l.accountName}`, emoji: '🧾', kind: g.kind, plGroup: g.plGroup });
  }
  return parts;
}

/** Valida las líneas de un gasto con detalle por cuenta y calcula el total y el IVA del encabezado. */
function prepareLines(db, rawLines, fallbackDescription = '') {
  if (!Array.isArray(rawLines) || !rawLines.length) return { lines: [] };
  if (rawLines.length > 60) return { error: 'Máximo 60 líneas por documento' };
  const lines = [];
  for (const [i, r] of rawLines.entries()) {
    const code = String(r.account || r.accountCode || '').trim();
    const n = i + 1;
    if (!/^\d{6,10}$/.test(code)) return { error: `Línea ${n}: escoge una subcuenta o auxiliar (6 u 8 dígitos)` };
    if (!db.prepare('SELECT code FROM accounts WHERE code = ? AND active = 1').get(code)) return { error: `Línea ${n}: la cuenta ${code} no existe o está inactiva en el plan de cuentas` };
    const amount = Math.round(Number(r.amount) || 0);
    const taxAmount = Math.round(Number(r.taxAmount) || 0);
    if (amount < 0 || taxAmount < 0) return { error: `Línea ${n}: los valores no pueden ser negativos` };
    if (amount + taxAmount <= 0) return { error: `Línea ${n}: escribe el valor` };
    const description = String(r.description || '').trim().slice(0, 160) || String(fallbackDescription || '').slice(0, 160);
    lines.push({ account: code, description, amount, taxAmount });
  }
  const amount = lines.reduce((a, l) => a + l.amount + l.taxAmount, 0);
  const taxAmount = lines.reduce((a, l) => a + l.taxAmount, 0);
  const sig = JSON.stringify(lines.map(l => [l.account, l.amount, l.taxAmount, l.description]));
  return { lines, amount, taxAmount, sig };
}

/** Guarda (o quita, si lines está vacío) el detalle por cuenta de un gasto. */
function saveLines(db, expenseId, lines, sig) {
  db.prepare('DELETE FROM expense_lines WHERE expense_id = ?').run(expenseId);
  const ins = db.prepare('INSERT INTO expense_lines (expense_id, account_code, description, amount, tax_amount, sort) VALUES (?, ?, ?, ?, ?, ?)');
  lines.forEach((l, i) => ins.run(expenseId, l.account, l.description, l.amount, l.taxAmount, i));
  db.prepare('UPDATE expenses SET lines_sig = ? WHERE id = ?').run(lines.length ? sig : null, expenseId);
}

function linesOf(db, expenseId) {
  return db.prepare(`SELECT l.account_code AS account, COALESCE(a.name, '') AS accountName, l.description, l.amount, l.tax_amount AS taxAmount
    FROM expense_lines l LEFT JOIN accounts a ON a.code = l.account_code WHERE l.expense_id = ? ORDER BY l.sort, l.id`).all(expenseId);
}

/** Agrega `lines` a los gastos que tienen detalle por cuenta (una sola consulta para toda la lista). */
function attachLines(db, rows) {
  const ids = rows.map(r => r.id);
  if (!ids.length) return rows;
  const all = db.prepare(`SELECT l.expense_id AS expenseId, l.account_code AS account, COALESCE(a.name, '') AS accountName, l.description, l.amount, l.tax_amount AS taxAmount
    FROM expense_lines l LEFT JOIN accounts a ON a.code = l.account_code WHERE l.expense_id IN (${ids.map(() => '?').join(',')}) ORDER BY l.sort, l.id`).all(...ids);
  if (!all.length) return rows;
  const by = new Map();
  for (const { expenseId, ...l } of all) by.set(expenseId, [...(by.get(expenseId) || []), l]);
  return rows.map(r => (by.has(r.id) ? { ...r, lines: by.get(r.id) } : r));
}

/** Recalcula lo pagado, el estado y el medio de pago de un gasto a partir de sus abonos (las notas crédito cuentan como abono). */
function refreshExpenseBalance(db, id, now) {
  const e = db.prepare('SELECT amount, COALESCE(retention, 0) AS retention, payment_method AS pm, paid_at AS paidAt FROM expenses WHERE id = ?').get(id);
  if (!e) return;
  const paid = db.prepare("SELECT COALESCE(SUM(amount), 0) AS s, MAX(date) AS last, (SELECT method FROM expense_payments WHERE expense_id = ? AND method != 'credit_note' ORDER BY id DESC LIMIT 1) AS lastMethod FROM expense_payments WHERE expense_id = ?").get(id, id);
  const due = e.amount - e.retention;
  const status = paid.s >= due ? 'paid' : 'pending';
  const method = status === 'paid' ? (paid.lastMethod || e.pm) : (paid.s > 0 ? (paid.lastMethod || e.pm) : 'credit');
  db.prepare('UPDATE expenses SET paid_amount = ?, status = ?, paid_at = CASE WHEN ? = \'paid\' THEN COALESCE(paid_at, ?) ELSE NULL END, payment_method = ? WHERE id = ?')
    .run(paid.s, status, status, paid.last ? `${paid.last} 12:00:00` : now, method, id);
}

/** Notas crédito aplicadas a una factura (para no dejar editarla ni anularla mientras estén vigentes). */
function creditNotesOf(db, expenseId) {
  return db.prepare("SELECT p.id, p.amount, j.number FROM expense_payments p LEFT JOIN journal_entries j ON j.id = p.note_entry_id WHERE p.expense_id = ? AND p.method = 'credit_note'").all(expenseId);
}

module.exports = { initExpenseDocs, linesCategoryId, accountGroup, expenseParts, prepareLines, saveLines, linesOf, attachLines, refreshExpenseBalance, creditNotesOf, NOTE_SOURCES, HAND_SOURCES, LINES_KEY };
