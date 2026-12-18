const { electronicInvoiceOf } = require('./einvoice');
const { parseMods } = require('./modifiers');

// Perfil (mesero, cajero, administrador…) de quien tomó el pedido: por el usuario que lo creó, o por su nombre en pedidos viejos
const creatorStmt = new WeakMap();
function creatorProfile(db, order) {
  if (!order.user_id && !order.created_by) return undefined;
  let st = creatorStmt.get(db);
  if (!st) {
    st = { byId: db.prepare('SELECT role, profile FROM users WHERE id = ?'), byName: db.prepare('SELECT role, profile FROM users WHERE name = ? ORDER BY active DESC LIMIT 1') };
    creatorStmt.set(db, st);
  }
  try {
    const u = (order.user_id && st.byId.get(order.user_id)) || (order.created_by && st.byName.get(order.created_by));
    return u ? (u.role === 'admin' ? 'admin' : u.profile || u.role) : undefined;
  } catch { return undefined; }
}

/** Pedido tal como lo consume el frontend (usado por /orders y /restaurant). */
function formatOrder(db, order) {
  const items = db.prepare(`
    SELECT oi.id, oi.product_id AS productId, oi.name, oi.size, oi.flavors, oi.modifiers, oi.quantity, oi.price, oi.notes, oi.seat, oi.original_price AS originalPrice, oi.price_note AS priceNote, oi.price_by AS priceBy,
           oi.batch, oi.sent_at AS sentAt, COALESCE(oi.kitchen_status, 'pending') AS kitchenStatus, oi.kitchen_ready_at AS kitchenReadyAt,
           COALESCE(p.station, 'cocina') AS station
    FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id
    WHERE oi.order_id = ? ORDER BY oi.id
  `).all(order.id).map(i => ({ ...i, batch: i.batch || undefined, sentAt: i.sentAt || undefined, kitchenReadyAt: i.kitchenReadyAt || undefined,
    originalPrice: i.originalPrice === null || i.originalPrice === undefined ? undefined : i.originalPrice, priceNote: i.priceNote || undefined, priceBy: i.priceBy || undefined,
    flavors: i.flavors || undefined, modifiers: i.modifiers ? parseMods(i.modifiers) : undefined }));
  const tip = order.tip || 0;

  return {
    id: order.id,
    type: order.type,
    status: order.status,
    channel: order.channel || 'local',
    label: order.sale_label || undefined,
    customer: {
      name: order.customer_name || 'Consumidor Final',
      doc: order.customer_doc || '222222222222',
      email: order.customer_email || undefined,
      phone: order.customer_phone || undefined,
      address: order.customer_address || undefined,
      address2: order.customer_address2 || undefined,
      neighborhood: order.customer_neighborhood || undefined,
      isElectronicInvoice: Boolean(order.is_electronic_invoice),
    },
    customerId: order.customer_id || undefined,
    tableId: order.table_id || undefined,
    tableLabel: order.table_label || (order.table_number ? String(order.table_number) : undefined),
    tableNumber: order.table_number || undefined,
    people: order.people || 0,
    waiterId: order.waiter_id || undefined,
    waiterName: order.waiter_name || undefined,
    items,
    unsentCount: items.filter(i => !i.batch).length,
    subtotal: order.subtotal,
    deliveryFee: order.delivery_fee || 0,
    discount: order.discount || 0,
    discountReason: order.discount_reason || undefined,
    discountKind: order.discount_kind || undefined,
    discountEmployeeId: order.discount_employee_id || undefined,
    discountEmployeeName: order.discount_employee_name || undefined,
    discountId: order.discount_id || undefined,
    discountName: order.discount_name || undefined,
    cancelReason: order.cancel_reason || undefined,
    createdBy: order.created_by || undefined,
    createdByProfile: creatorProfile(db, order),
    branchId: order.branch_id || 1,
    tip,
    tipTo: order.tip_to || undefined,
    total: order.total,
    amountDue: (order.total || 0) + tip,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    cashReceived: order.cash_received || 0,
    cashChange: order.cash_change || 0,
    // Vuelto a devolver: ya cobrado, el que quedó registrado; antes de cobrar, lo que el abono por transferencia pasa del total
    changeDue: order.payment_status === 'paid' ? (order.change_due || 0) : ((order.deposit_method || 'transfer') === 'transfer' ? Math.max(0, (order.deposit_amount || 0) - (order.total || 0) - tip) : 0),
    changeMethod: order.change_method || undefined,
    deposit: order.deposit_amount ? { amount: order.deposit_amount, method: order.deposit_method || 'transfer', note: order.deposit_note || '', at: order.deposit_at || null, by: order.deposit_by || null } : undefined,
    paymentSplit: order.payment_split ? (() => { const ps = require('./paymentSplit'); const parts = ps.splitParts(order.payment_split); return parts.length ? { ...ps.makeSplit(parts), parts } : undefined; })() : undefined,
    createdAt: order.created_at,
    readyAt: order.ready_at || undefined,
    shippedAt: order.shipped_at || undefined,
    deliveredAt: order.delivered_at || undefined,
    closedAt: order.closed_at || undefined,
    closedBy: order.closed_by || undefined,
    estimatedMinutes: order.estimated_minutes || undefined,
    driverId: order.driver_id || undefined,
    driverName: order.driver_name || undefined,
    receiptImage: order.receipt_image || undefined,
    notes: order.notes || '',
    shiftId: order.shift_id || undefined,
    cashierName: order.cashier_name || undefined,
    electronicInvoice: electronicInvoiceOf(order),
    cancellations: db.prepare('SELECT id, name, quantity, price, was_sent AS wasSent, reason, cancelled_by AS cancelledBy, cancelled_at AS cancelledAt FROM order_item_cancellations WHERE order_id = ? ORDER BY id').all(order.id),
    cancelReason: order.cancel_reason || undefined,
  };
}

module.exports = { formatOrder };
