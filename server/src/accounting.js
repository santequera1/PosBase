/**
 * Informe contable del período para el contador: libro de ventas (diario y por
 * comprobante), libro de compras y gastos, impuestos, nómina, cierres de caja y
 * cuentas por pagar. Todo se calcula desde las tablas operativas; no hay
 * asientos contables ni doble partida (eso lo sigue haciendo el contador en su
 * software), pero los datos salen listos para digitar o importar.
 */

const PAYMENT_LABEL = { cash: 'Efectivo', card_debit: 'Tarjeta débito', card_credit: 'Tarjeta crédito', card: 'Tarjeta', transfer: 'Transferencia / QR', platform: 'Plataforma (Rappi/DiDi)', mixed: 'Mixto', credit: 'A crédito' };
const TAX_LABEL = { none: 'Sin impuesto', iva: 'IVA', inc: 'INC (impuesto al consumo)' };

function readSettings(db, keys) {
  const rows = db.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`).all(...keys);
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

function taxConfig(db) {
  const s = readSettings(db, ['taxType', 'taxRate', 'deliveryFeeUntaxedFrom']);
  const type = ['none', 'iva', 'inc'].includes(s.taxType) ? s.taxType : 'none';
  const rate = type === 'none' ? 0 : Math.max(0, Number(s.taxRate) || 0);
  return { type, rate, label: TAX_LABEL[type], shortLabel: type === 'none' ? '' : type.toUpperCase(), deliveryUntaxedFrom: String(s.deliveryFeeUntaxedFrom || '') };
}

/** ¿El envío de este pedido lleva impuesto? No, si el domicilio es para el domiciliario y el pedido es de después de ese cambio. */
function deliveryFeeTaxed(o, tax) {
  return !(tax.deliveryUntaxedFrom && String(o.created_at || '') >= tax.deliveryUntaxedFrom);
}

/**
 * Impuesto de un pedido (los precios lo incluyen). Si el envío no lleva impuesto, el impuesto sale solo de los productos.
 * Devuelve base (total sin impuesto, envío incluido), tax, y aparte la base gravable de los productos y el envío sin impuesto.
 */
function orderTax(o, tax) {
  const total = o.total || 0, fee = o.delivery_fee || 0;
  if (!tax.rate) return { base: total, tax: 0, taxableBase: total, feeUntaxed: 0 };
  if (!fee || deliveryFeeTaxed(o, tax)) { const t = splitTax(total, tax.rate); return { ...t, taxableBase: t.base, feeUntaxed: 0 }; }
  const t = splitTax(Math.max(0, total - fee), tax.rate);
  return { base: total - t.tax, tax: t.tax, taxableBase: t.base, feeUntaxed: fee };
}

/** Los precios del POS incluyen el impuesto: base = total / (1 + tarifa). */
function splitTax(total, rate) {
  if (!rate) return { base: total, tax: 0 };
  const base = Math.round(total / (1 + rate / 100));
  return { base, tax: total - base };
}

function paymentParts(o) {
  const parts = { cash: 0, debit: 0, credit: 0, transfer: 0, platform: 0, onCredit: 0 };
  const add = (m, amt) => {
    if (m === 'cash') parts.cash += amt;
    else if (m === 'card_debit') parts.debit += amt;
    else if (m === 'card_credit' || m === 'card') parts.credit += amt;
    else if (m === 'transfer') parts.transfer += amt;
    else if (m === 'platform') parts.platform += amt;
    else if (m === 'credit' || m === 'payroll') parts.onCredit += amt;
  };
  if (o.payment_status && o.payment_status !== 'paid') { parts.onCredit += o.total; return parts; }
  if (o.payment_split) {
    try {
      const split = typeof o.payment_split === 'string' ? JSON.parse(o.payment_split) : o.payment_split;
      const sps = require('./paymentSplit').splitParts(split);
      if (sps.length) { for (const p of sps) add(p.method, p.amount); return parts; }
    } catch { /* cae al método simple */ }
  }
  add(o.payment_method, o.total);
  return parts;
}

function splitDateTime(ts) {
  const s = String(ts || '');
  return { date: s.slice(0, 10), time: s.includes('T') ? s.slice(11, 16) : s.slice(11, 16) };
}

function buildAccounting(db, range) {
  const { from, to } = range;
  const tax = taxConfig(db);
  const biz = readSettings(db, ['businessName', 'businessNit', 'businessAddress', 'businessPhone', 'invoicePrefix', 'dianResolution']);
  const prefix = biz.invoicePrefix || 'POS';

  /* ---------- Ventas ---------- */
  const orderRows = db.prepare(`
    SELECT id, created_at, customer_name, customer_doc, payment_method, payment_split, payment_status, subtotal, discount, delivery_fee, total, status, is_electronic_invoice, cashier_name, shift_id,
           type, channel, tip, table_label, waiter_name, driver_name, fe_number, fe_status, fe_issued_at
    FROM orders WHERE date(created_at) BETWEEN ? AND ? AND status != 'open' ORDER BY created_at, id
  `).all(from, to);

  const byDayMap = new Map();
  const byPaymentMap = { cash: 0, debit: 0, credit: 0, transfer: 0, platform: 0, onCredit: 0 };
  const byPaymentCount = { cash: 0, debit: 0, credit: 0, transfer: 0, platform: 0, onCredit: 0 };
  let count = 0, gross = 0, base = 0, taxTotal = 0, cancelledCount = 0, cancelledTotal = 0, discounts = 0, electronicCount = 0;

  const orders = orderRows.map(o => {
    const { date, time } = splitDateTime(o.created_at);
    const cancelled = o.status === 'cancelled';
    const parts = paymentParts(o);
    const t = cancelled ? { base: 0, tax: 0 } : orderTax(o, tax);
    if (cancelled) { cancelledCount++; cancelledTotal += o.total; }
    else {
      count++; gross += o.total; base += t.base; taxTotal += t.tax; discounts += o.discount || 0;
      if (o.is_electronic_invoice) electronicCount++;
      for (const k of Object.keys(parts)) { byPaymentMap[k] += parts[k]; if (parts[k] > 0) byPaymentCount[k]++; }
      const d = byDayMap.get(date) || { date, count: 0, total: 0, base: 0, tax: 0, cash: 0, debit: 0, credit: 0, transfer: 0, platform: 0, onCredit: 0 };
      d.count++; d.total += o.total; d.base += t.base; d.tax += t.tax; d.cash += parts.cash; d.debit += parts.debit; d.credit += parts.credit; d.transfer += parts.transfer; d.platform += parts.platform; d.onCredit += parts.onCredit;
      byDayMap.set(date, d);
    }
    return {
      id: o.id, number: `${prefix}-${o.id}`, date, time, customer: o.customer_name || 'Consumidor Final', doc: o.customer_doc || '',
      method: PAYMENT_LABEL[o.payment_method] || o.payment_method, methodKey: o.payment_method, status: cancelled ? 'Anulado' : 'Válido',
      subtotal: o.subtotal, discount: o.discount || 0, deliveryFee: o.delivery_fee || 0, total: o.total, base: t.base, tax: t.tax,
      electronic: Boolean(o.is_electronic_invoice),
      // Número de la factura electrónica aceptada por la DIAN (distinto del número interno de la venta)
      invoice: o.fe_status === 'accepted' ? o.fe_number || '' : '', invoiceDate: o.fe_status === 'accepted' && o.fe_issued_at ? String(o.fe_issued_at).slice(0, 10) : '', seller: o.cashier_name || '', shift: o.shift_id ? `#${o.shift_id}` : '', parts,
      type: o.type, channel: o.channel || 'local', tip: o.tip || 0, table: o.table_label || '', waiter: o.waiter_name || '', courier: o.driver_name || '', paid: o.payment_status === 'paid',
    };
  });

  const byPayment = [
    { key: 'cash', label: 'Efectivo', total: byPaymentMap.cash, count: byPaymentCount.cash },
    { key: 'debit', label: 'Tarjeta débito', total: byPaymentMap.debit, count: byPaymentCount.debit },
    { key: 'credit', label: 'Tarjeta crédito', total: byPaymentMap.credit, count: byPaymentCount.credit },
    { key: 'transfer', label: 'Transferencia / QR', total: byPaymentMap.transfer, count: byPaymentCount.transfer },
    { key: 'platform', label: 'Plataformas (Rappi / DiDi)', total: byPaymentMap.platform, count: byPaymentCount.platform },
    { key: 'onCredit', label: 'Por cobrar (crédito / sin pagar)', total: byPaymentMap.onCredit, count: byPaymentCount.onCredit },
  ];

  /* ---------- Compras y gastos ---------- */
  const expenseRows = db.prepare(`
    SELECT e.id, e.date, e.description, e.amount, COALESCE(e.tax_amount, 0) AS taxAmount, e.payment_method AS method, e.status, e.due_date AS dueDate, e.paid_at AS paidAt,
           e.invoice_number AS invoice, e.source, c.name AS category, c.kind, s.name AS supplier, s.nit AS supplierNit,
           COALESCE(c.pl_group, CASE c.kind WHEN 'cogs' THEN 'cost' WHEN 'payroll' THEN 'personnel' WHEN 'other' THEN 'other' ELSE 'admin' END) AS plGroup
    FROM expenses e JOIN expense_categories c ON c.id = e.category_id LEFT JOIN suppliers s ON s.id = e.supplier_id
    WHERE e.date BETWEEN ? AND ? AND e.voided_at IS NULL ORDER BY e.date, e.id
  `).all(from, to);
  // Compras con detalle por cuenta: la categoría muestra las cuentas de sus líneas
  const ED = require('./expenseDocs');
  const withLines = ED.attachLines(db, expenseRows);
  const purchases = withLines.map(e => ({
    ...e, base: e.amount - e.taxAmount, methodLabel: PAYMENT_LABEL[e.method] || e.method, statusLabel: e.status === 'paid' ? 'Pagado' : 'Pendiente',
    ...(e.lines ? { kind: 'lines', category: `Por cuenta: ${[...new Set(e.lines.map(l => `${l.account} ${l.accountName}`))].join('; ')}`.slice(0, 160) } : {}),
  }));
  // Para costos y gastos se usan las partes: los gastos con detalle se reparten por línea y las líneas de activo no son gasto
  const parts = ED.expenseParts(db, from, to);
  const pTotals = purchases.reduce((a, e) => {
    a.count++; a.total += e.amount; a.tax += e.taxAmount; a.base += e.base;
    if (e.status === 'pending') a.pending += e.amount;
    return a;
  }, { count: 0, total: 0, tax: 0, base: 0, pending: 0, byKind: {} });
  for (const p of parts) pTotals.byKind[p.kind] = (pTotals.byKind[p.kind] || 0) + p.amount;

  /* ---------- Nómina pagada en el período ---------- */
  const payrollRows = db.prepare(`
    SELECT s.id, e.name AS employee, e.document, s.period_start AS periodStart, s.period_end AS periodEnd, s.base_total AS baseTotal, s.tips_total AS tipsTotal,
           s.advances_total AS advancesTotal, s.bonuses, s.deductions, s.total, s.paid_at AS paidAt, s.payment_method AS method,
           COALESCE(s.extras_total, 0) AS extrasTotal, COALESCE(s.allowance_total, 0) AS allowanceTotal, COALESCE(s.legal_deductions_total, 0) AS legalDeductionsTotal
    FROM payroll_settlements s JOIN employees e ON e.id = s.employee_id
    WHERE s.status = 'paid' AND date(s.paid_at) BETWEEN ? AND ? ORDER BY s.paid_at
  `).all(from, to);
  const payrollTotal = payrollRows.reduce((a, r) => a + r.total, 0);

  /* ---------- Caja ---------- */
  const shifts = db.prepare(`
    SELECT id, cashier_name AS cashier, opened_at AS openedAt, closed_at AS closedAt, initial_cash AS initialCash, expected_cash AS expectedCash,
           actual_cash AS actualCash, difference, total_cash_sales AS cashSales, total_card_debit AS debitSales, total_card_credit AS creditSales,
           total_transfer AS transferSales, total_sales AS totalSales, total_orders AS totalOrders, notes
    FROM cash_shifts WHERE status = 'closed' AND date(closed_at) BETWEEN ? AND ? ORDER BY closed_at
  `).all(from, to);
  const movements = db.prepare(`
    SELECT type, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count FROM cash_movements WHERE date(created_at) BETWEEN ? AND ? GROUP BY type
  `).all(from, to);
  const cash = {
    shifts,
    withdrawals: movements.find(m => m.type === 'withdrawal')?.total || 0,
    deposits: movements.find(m => m.type === 'deposit')?.total || 0,
    difference: shifts.reduce((a, s) => a + (s.difference || 0), 0),
  };

  /* ---------- Cuentas por pagar (saldo actual) ---------- */
  const payables = db.prepare("SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count FROM expenses WHERE status = 'pending' AND voided_at IS NULL").get();

  /* ---------- Estado de resultados del período ---------- */
  const cogs = pTotals.byKind.cogs || 0, opex = pTotals.byKind.opex || 0, payrollExp = pTotals.byKind.payroll || 0, other = pTotals.byKind.other || 0;
  const expensesTotal = cogs + opex + payrollExp + other;

  // Estructura contable: ventas brutas → descuentos → impuesto recaudado → costo de ventas → gastos por grupo → financieros → renta estimada → utilidad neta
  const incomeTaxRate = Math.max(0, Math.min(100, Number(readSettings(db, ['incomeTaxRate']).incomeTaxRate) || 0));
  const GROUP_LABEL = { cost: 'Costo de ventas (insumos y empaques)', personnel: 'Gastos de personal (nómina)', admin: 'Gastos administrativos', sales: 'Gastos de ventas', financial: 'Gastos financieros (bancos, comisiones, intereses)', other: 'Otros gastos operativos' };
  const byGroup = {}, catByGroup = {};
  for (const e of parts) {
    const g = e.plGroup || 'admin';
    byGroup[g] = (byGroup[g] || 0) + e.amount;
    catByGroup[g] = catByGroup[g] || {};
    catByGroup[g][e.name] = (catByGroup[g][e.name] || 0) + e.amount;
  }
  const detail = g => Object.entries(catByGroup[g] || {}).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
  const grossSales = gross + discounts;
  const revenue = tax.rate > 0 ? base : gross;
  const cost = byGroup.cost || 0, personnel = byGroup.personnel || 0, admin = byGroup.admin || 0, salesExp = byGroup.sales || 0, otherExp = byGroup.other || 0, financial = byGroup.financial || 0;
  const grossProfit = revenue - cost;
  const opexTotal = personnel + admin + salesExp + otherExp;
  const operating = grossProfit - opexTotal;
  const ebt = operating - financial;
  const incomeTax = ebt > 0 && incomeTaxRate > 0 ? Math.round((ebt * incomeTaxRate) / 100) : 0;
  const net = ebt - incomeTax;
  const pctOf = v => (revenue > 0 ? Math.round((v / revenue) * 1000) / 10 : 0);
  const money = n => '$ ' + Math.round(n).toLocaleString('es-CO');
  const statementLines = [
    { key: 'grossSales', label: 'Ventas brutas', amount: grossSales, kind: 'line', note: `${count} comprobantes válidos${cancelledCount ? ` · ${cancelledCount} anulados por ${money(cancelledTotal)} (no incluidos)` : ''}` },
    { key: 'discounts', label: '(−) Descuentos otorgados', amount: -discounts, kind: 'line' },
    { key: 'netSales', label: 'Ventas netas', amount: gross, kind: 'subtotal' },
    ...(tax.rate > 0 ? [
      { key: 'taxCollected', label: `(−) ${tax.label} recaudado (${tax.rate}%), se traslada a la DIAN`, amount: -taxTotal, kind: 'line' },
      { key: 'revenue', label: 'Ingresos netos (sin impuesto)', amount: revenue, kind: 'subtotal' },
    ] : []),
    { key: 'cost', label: `(−) ${GROUP_LABEL.cost}`, amount: -cost, kind: 'line', detail: detail('cost') },
    { key: 'grossProfit', label: 'Utilidad bruta', amount: grossProfit, kind: 'subtotal', pct: pctOf(grossProfit) },
    { key: 'personnel', label: `(−) ${GROUP_LABEL.personnel}`, amount: -personnel, kind: 'line', detail: detail('personnel') },
    { key: 'admin', label: `(−) ${GROUP_LABEL.admin}`, amount: -admin, kind: 'line', detail: detail('admin') },
    { key: 'sales', label: `(−) ${GROUP_LABEL.sales}`, amount: -salesExp, kind: 'line', detail: detail('sales') },
    ...(otherExp ? [{ key: 'other', label: `(−) ${GROUP_LABEL.other}`, amount: -otherExp, kind: 'line', detail: detail('other') }] : []),
    { key: 'opexTotal', label: 'Gastos operativos totales', amount: -opexTotal, kind: 'subtotal' },
    { key: 'operating', label: 'Utilidad operativa', amount: operating, kind: 'subtotal', pct: pctOf(operating) },
    { key: 'financial', label: `(−) ${GROUP_LABEL.financial}`, amount: -financial, kind: 'line', detail: detail('financial') },
    { key: 'ebt', label: 'Utilidad antes de impuestos', amount: ebt, kind: 'subtotal' },
    { key: 'incomeTax', label: incomeTaxRate > 0 ? `(−) Impuesto de renta estimado (${incomeTaxRate}%)` : '(−) Impuesto de renta estimado (tarifa sin configurar)', amount: -incomeTax, kind: 'line' },
    { key: 'net', label: 'Utilidad neta', amount: net, kind: 'total', pct: pctOf(net) },
  ];
  const statement = {
    incomeTaxRate, lines: statementLines,
    totals: { grossSales, discounts, netSales: gross, taxCollected: taxTotal, revenue, cost, grossProfit, personnel, admin, sales: salesExp, other: otherExp, opexTotal, operating, financial, ebt, incomeTax, net, netMargin: pctOf(net) },
  };

  return {
    period: range,
    business: { name: biz.businessName || 'Mi Heladería', nit: biz.businessNit || '', address: biz.businessAddress || '', phone: biz.businessPhone || '', prefix, dianResolution: biz.dianResolution || '' },
    tax,
    sales: {
      totals: { count, gross, base, tax: taxTotal, discounts, cancelledCount, cancelledTotal, electronicCount },
      byDay: Array.from(byDayMap.values()),
      byPayment,
      orders,
    },
    purchases: { totals: pTotals, rows: purchases },
    payroll: { total: payrollTotal, rows: payrollRows },
    cash,
    payables,
    pnl: { sales: gross, cogs, opex, payroll: payrollExp, other, expenses: expensesTotal, net, netMargin: pctOf(net) },
    statement,
  };
}

module.exports = { buildAccounting, taxConfig, splitTax, orderTax, deliveryFeeTaxed };
