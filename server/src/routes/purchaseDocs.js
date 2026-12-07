/** /api/purchase-docs — subir y ver las facturas de compra (PDF, foto o factura electrónica). */
const { Router } = require('express');
const { getDb } = require('../db');
const { hasView, hasAction } = require('../auth');
const DOCS = require('../purchaseDocs');

const router = Router();
// Las suben quienes registran gastos (Finanzas) o compras de inventario (editar el menú)
const CAN = (req, res, next) => (['finance', 'edit_menu'].some(k => hasView(req.user, k) || hasAction(req.user, k))
  ? next() : res.status(403).json({ error: 'No tienes permiso para subir facturas de compra' }));
router.use(CAN);

router.post('/', (req, res) => {
  try { res.status(201).json(DOCS.saveUpload(getDb(), req.body || {}, req.user?.name)); }
  catch (e) { res.status(400).json({ error: e.message || 'No se pudo guardar la factura' }); }
});

// Vuelve a leer una factura ya subida (por ejemplo, para llenar la compra desde el gasto)
router.get('/:id/invoice', (req, res) => {
  const db = getDb();
  const d = db.prepare('SELECT invoice_json FROM purchase_docs WHERE id = ?').get(Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'Factura no encontrada' });
  res.json({ invoice: d.invoice_json ? DOCS.enrichInvoice(db, JSON.parse(d.invoice_json)) : null });
});

router.get('/:id', (req, res) => {
  const d = DOCS.getDoc(getDb(), req.params.id);
  if (!d) return res.status(404).json({ error: 'El archivo de la factura no está' });
  res.setHeader('Content-Type', d.mime);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(d.filename)}"`);
  res.sendFile(d.file);
});

module.exports = router;
