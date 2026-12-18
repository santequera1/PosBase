const { Router } = require('express');
const { getDb } = require('../db');
const { requirePerm } = require('../auth');

const router = Router();

function getPeriodFilter(period) {
  const { currentBranch } = require('../branches');
  return "AND status != 'open' " + periodClause(period) + ` AND COALESCE(branch_id, 1) = ${Number(currentBranch())}`;
}
function periodClause(period) {
  switch (period) {
    case 'today': return "AND date(created_at) = date('now', '-5 hours')";
    case 'yesterday': return "AND date(created_at) = date('now', '-5 hours', '-1 day')";
    case 'week': return "AND created_at >= datetime('now', '-5 hours', '-7 days')";
    case 'month': return "AND created_at >= datetime('now', '-5 hours', '-30 days')";
    default: return '';
  }
}

router.get('/summary', requirePerm('reports'), (req, res) => {
  const db = getDb();
  const pf = getPeriodFilter(req.query.period);

  const sales = db.prepare(`SELECT COALESCE(SUM(total), 0) as totalSales, COUNT(*) as totalOrders FROM orders WHERE status != 'cancelled' ${pf}`).get();
  const completed = db.prepare(`SELECT COUNT(*) as count FROM orders WHERE status = 'delivered' ${pf}`).get();
  const avgTicket = sales.totalOrders > 0 ? Math.round(sales.totalSales / sales.totalOrders) : 0;

  res.json({
    totalSales: sales.totalSales,
    totalOrders: sales.totalOrders,
    completedOrders: completed.count,
    averageTicket: avgTicket,
  });
});

router.get('/top-products', requirePerm('reports'), (req, res) => {
  const db = getDb();
  const pf = getPeriodFilter(req.query.period);

  const rows = db.prepare(`
    SELECT oi.name, oi.size, CASE WHEN oi.modifiers IS NULL THEN oi.flavors END AS flavors, SUM(oi.quantity) as totalQty, SUM(oi.quantity * oi.price) as totalRevenue
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE o.status != 'cancelled' ${pf}
    GROUP BY oi.name, oi.size, CASE WHEN oi.modifiers IS NULL THEN oi.flavors END
    ORDER BY totalQty DESC
    LIMIT 15
  `).all();

  res.json(rows);
});

router.get('/by-payment', requirePerm('reports'), (req, res) => {
  const db = getDb();
  const pf = getPeriodFilter(req.query.period);

  const rows = db.prepare(`
    SELECT payment_method as method, COUNT(*) as count, COALESCE(SUM(total), 0) as total
    FROM orders WHERE status != 'cancelled' ${pf}
    GROUP BY payment_method
  `).all();

  res.json(rows);
});

router.get('/by-type', requirePerm('reports'), (req, res) => {
  const db = getDb();
  const pf = getPeriodFilter(req.query.period);

  const rows = db.prepare(`
    SELECT type, COUNT(*) as count, COALESCE(SUM(total), 0) as total
    FROM orders WHERE status != 'cancelled' ${pf}
    GROUP BY type
  `).all();

  res.json(rows);
});

router.get('/by-hour', requirePerm('reports'), (req, res) => {
  const db = getDb();
  const pf = getPeriodFilter(req.query.period);

  const rows = db.prepare(`
    SELECT CAST(strftime('%H', created_at) AS INTEGER) as hour, COUNT(*) as count, COALESCE(SUM(total), 0) as total
    FROM orders WHERE status != 'cancelled' ${pf}
    GROUP BY hour
    ORDER BY hour
  `).all();

  res.json(rows);
});

// Top drivers by order count
router.get('/top-drivers', requirePerm('reports'), (req, res) => {
  const db = getDb();
  const pf = getPeriodFilter(req.query.period);

  const rows = db.prepare(`
    SELECT d.id, d.name, d.phone, COUNT(o.id) as orderCount, COALESCE(SUM(o.total), 0) as totalRevenue, COALESCE(SUM(o.delivery_fee), 0) as deliveryFees
    FROM employees d
    JOIN orders o ON o.driver_id = d.id AND o.type = 'delivery'
    WHERE o.status != 'cancelled' ${pf}
    GROUP BY d.id
    ORDER BY orderCount DESC
  `).all();

  res.json(rows);
});

module.exports = router;
