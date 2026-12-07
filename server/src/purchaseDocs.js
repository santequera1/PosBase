/**
 * Facturas de compra (soportes de gastos y compras de inventario).
 *
 * - Se puede subir el PDF, una foto, o la factura electrónica que manda el proveedor (el .zip de la DIAN con el PDF y
 *   el XML adentro, o el .xml solo). Los archivos quedan junto a la base de datos, en facturas-compra/ (no van a git).
 * - Si viene el XML, se lee: proveedor (nombre y NIT), número, fecha, IVA, total y cada producto con su cantidad y
 *   valor. Con eso se llenan el gasto y las líneas de la compra.
 * - Cada producto de la factura se puede asociar a un ingrediente; la próxima factura del mismo proveedor ya llega
 *   asociada, con la misma equivalencia (por ejemplo, 1 bulto = 50 kg).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const MAX_BYTES = 12 * 1024 * 1024;
const TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', xml: 'application/xml', zip: 'application/zip' };

function initPurchaseDocs(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS purchase_docs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      stored TEXT NOT NULL,
      xml_stored TEXT,
      invoice_json TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
    );
    CREATE TABLE IF NOT EXISTS supplier_item_map (
      nit TEXT NOT NULL,
      item_key TEXT NOT NULL,
      ingredient_id INTEGER NOT NULL,
      factor REAL NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '-5 hours')),
      PRIMARY KEY (nit, item_key)
    );
  `);
  const addCol = (t, c, def) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
  addCol('expenses', 'doc_id', 'INTEGER');
  addCol('ingredient_movements', 'doc_id', 'INTEGER');
}

/** Carpeta junto a la base de datos (igual que einvoices/). */
function docsDir() {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data.db');
  const dir = path.join(path.dirname(dbPath), 'facturas-compra');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/* ---------------- XML mínimo (sin dependencias) ---------------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e] !== undefined ? ENT[e] : m;
});
/** Convierte el XML en un árbol { name (sin prefijo), attrs, children, text }. */
function parseXml(src) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const s = String(src).replace(/^﻿/, '');
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { stack[stack.length - 1].text += decode(s.slice(i)); break; }
    if (lt > i) stack[stack.length - 1].text += decode(s.slice(i, lt));
    if (s.startsWith('<![CDATA[', lt)) { const end = s.indexOf(']]>', lt); if (end < 0) throw new Error('XML incompleto'); stack[stack.length - 1].text += s.slice(lt + 9, end); i = end + 3; continue; }
    if (s.startsWith('<!--', lt)) { const end = s.indexOf('-->', lt); i = end < 0 ? s.length : end + 3; continue; }
    if (s[lt + 1] === '?' || s[lt + 1] === '!') { const end = s.indexOf('>', lt); i = end < 0 ? s.length : end + 1; continue; }
    // Busca el cierre de la etiqueta respetando comillas
    let j = lt + 1, q = null;
    for (; j < s.length; j++) { const c = s[j]; if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break; }
    if (j >= s.length) throw new Error('XML incompleto');
    const raw = s.slice(lt + 1, j);
    i = j + 1;
    if (raw[0] === '/') { if (stack.length > 1) stack.pop(); continue; }
    const selfClose = raw.endsWith('/');
    const body = selfClose ? raw.slice(0, -1) : raw;
    const m = body.match(/^([^\s]+)/);
    const qname = m ? m[1] : '';
    const node = { name: qname.includes(':') ? qname.split(':').pop() : qname, attrs: {}, children: [], text: '' };
    body.slice(qname.length).replace(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, a, b) => { node.attrs[k.includes(':') ? k.split(':').pop() : k] = decode(a !== undefined ? a : b); return ''; });
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root;
}
const kid = (n, name) => (n ? n.children.find(c => c.name === name) : null);
const kids = (n, name) => (n ? n.children.filter(c => c.name === name) : []);
const at = (n, ...names) => { let cur = n; for (const nm of names) { cur = kid(cur, nm); if (!cur) return null; } return cur; };
const txt = n => (n ? n.text.trim() : '');
const amount = n => { const v = Number(txt(n)); return Number.isFinite(v) ? v : 0; };
function findDeep(n, name) { if (!n) return null; for (const c of n.children) { if (c.name === name) return c; const f = findDeep(c, name); if (f) return f; } return null; }

/* ---------------- ZIP mínimo (lo que manda la DIAN) ---------------- */
function unzip(buf) {
  let eocd = -1;
  for (let k = buf.length - 22; k >= Math.max(0, buf.length - 65557); k--) if (buf.readUInt32LE(k) === 0x06054b50) { eocd = k; break; }
  if (eocd < 0) throw new Error('El .zip está dañado');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  let total = 0;
  for (let n = 0; n < count && n < 50; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/') || buf.readUInt32LE(off) !== 0x04034b50) continue;
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(start, start + csize);
    let content;
    if (method === 0) content = data;
    else if (method === 8) content = zlib.inflateRawSync(data, { maxOutputLength: MAX_BYTES });
    else continue;
    total += content.length;
    if (total > 3 * MAX_BYTES) throw new Error('El .zip es demasiado grande');
    out.push({ name: path.basename(name), data: content });
  }
  return out;
}

/* ---------------- Lectura de la factura electrónica (UBL 2.1 de la DIAN) ---------------- */
const normKey = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const digits = s => String(s || '').replace(/\D/g, '');

/** Devuelve los datos de la factura, o null si el XML no es una factura electrónica. */
function parseInvoiceXml(xmlText) {
  let doc = parseXml(xmlText);
  let top = doc.children[0];
  // El "AttachedDocument" que manda el proveedor trae la factura adentro, como texto
  if (top && top.name === 'AttachedDocument') {
    const desc = findDeep(at(top, 'Attachment', 'ExternalReference'), 'Description') || findDeep(top, 'Description');
    const inner = txt(desc);
    if (!inner.includes('<')) return null;
    doc = parseXml(inner);
    top = doc.children[0];
  }
  if (!top) return null;
  if (top.name === 'CreditNote' || top.name === 'DebitNote') return { error: top.name === 'CreditNote' ? 'Este archivo es una nota crédito, no una factura' : 'Este archivo es una nota débito, no una factura' };
  if (top.name !== 'Invoice') return null;
  const party = at(top, 'AccountingSupplierParty', 'Party');
  const taxScheme = kid(party, 'PartyTaxScheme');
  const legal = kid(party, 'PartyLegalEntity');
  const companyId = kid(taxScheme, 'CompanyID') || kid(legal, 'CompanyID');
  const supplierName = txt(kid(taxScheme, 'RegistrationName')) || txt(kid(legal, 'RegistrationName')) || txt(at(party, 'PartyName', 'Name'));
  const totals = kid(top, 'LegalMonetaryTotal');
  // IVA (01) e impuesto al consumo (04) de toda la factura
  let iva = 0, otherTax = 0;
  for (const tt of kids(top, 'TaxTotal')) for (const st of kids(tt, 'TaxSubtotal')) {
    const scheme = txt(at(st, 'TaxCategory', 'TaxScheme', 'ID'));
    if (scheme === '01') iva += amount(kid(st, 'TaxAmount')); else otherTax += amount(kid(st, 'TaxAmount'));
  }
  const lines = kids(top, 'InvoiceLine').map((ln, k) => {
    const qtyNode = kid(ln, 'InvoicedQuantity');
    const item = kid(ln, 'Item');
    const description = txt(kid(item, 'Description')) || txt(at(item, 'StandardItemIdentification', 'ID')) || `Producto ${k + 1}`;
    const code = txt(at(item, 'SellersItemIdentification', 'ID')) || txt(at(item, 'StandardItemIdentification', 'ID'));
    const base = amount(kid(ln, 'LineExtensionAmount'));
    const tax = kids(ln, 'TaxTotal').reduce((a, t) => a + amount(kid(t, 'TaxAmount')), 0);
    const quantity = amount(qtyNode);
    return { key: normKey(code ? `cod ${code}` : description), code, description: description.slice(0, 160), quantity, unitCode: qtyNode ? qtyNode.attrs.unitCode || '' : '', base: Math.round(base * 100) / 100, tax: Math.round(tax * 100) / 100, total: Math.round(base + tax) };
  }).filter(l => l.quantity > 0 || l.total > 0);
  return {
    number: txt(kid(top, 'ID')),
    issueDate: txt(kid(top, 'IssueDate')),
    dueDate: txt(kid(top, 'DueDate')) || txt(at(top, 'PaymentMeans', 'PaymentDueDate')),
    supplier: { name: supplierName.slice(0, 120), nit: digits(txt(companyId)), dv: companyId ? digits(companyId.attrs.schemeID).slice(0, 1) : '' },
    subtotal: Math.round(amount(kid(totals, 'LineExtensionAmount'))),
    iva: Math.round(iva), otherTax: Math.round(otherTax),
    total: Math.round(amount(kid(totals, 'PayableAmount')) || amount(kid(totals, 'TaxInclusiveAmount'))),
    lines,
  };
}

/* Equivalencia sugerida entre la unidad de la factura y la del ingrediente */
const UNIT_FACTORS = { KGM: { kg: 1, g: 1000 }, GRM: { kg: 0.001, g: 1 }, LTR: { l: 1, ml: 1000 }, MLT: { l: 0.001, ml: 1 } };
function unitFactor(unitCode, ingUnit) {
  const f = UNIT_FACTORS[String(unitCode || '').toUpperCase()];
  if (f && f[ingUnit] !== undefined) return { factor: f[ingUnit], sure: true };
  if (['94', 'NIU', 'EA', 'UN', 'UND', 'H87', 'C62'].includes(String(unitCode || '').toUpperCase()) && ingUnit === 'unid') return { factor: 1, sure: true };
  return { factor: 1, sure: false };
}

/** Agrega a la factura: proveedor ya creado, si ya se registró, y el ingrediente sugerido para cada producto. */
function enrichInvoice(db, inv) {
  if (!inv || inv.error) return inv;
  const nit = inv.supplier.nit;
  const sup = nit ? db.prepare("SELECT id, name FROM suppliers WHERE REPLACE(REPLACE(REPLACE(COALESCE(nit, ''), '.', ''), '-', ''), ' ', '') IN (?, ?)").get(nit, nit + inv.supplier.dv) : null;
  inv.supplier.id = sup ? sup.id : null;
  inv.supplier.existingName = sup ? sup.name : null;
  const dup = inv.number ? db.prepare('SELECT e.id, e.number FROM expenses e WHERE e.invoice_number = ? AND e.voided_at IS NULL AND (? IS NULL OR e.supplier_id = ? OR e.supplier_id IS NULL) ORDER BY e.id DESC LIMIT 1').get(inv.number, sup ? sup.id : null, sup ? sup.id : null) : null;
  inv.duplicate = dup || null;
  const ings = db.prepare('SELECT id, name, unit FROM ingredients WHERE active = 1 OR active IS NULL').all();
  const byId = Object.fromEntries(ings.map(i => [i.id, i]));
  for (const l of inv.lines) {
    const m = nit ? db.prepare('SELECT ingredient_id AS ingredientId, factor FROM supplier_item_map WHERE nit = ? AND item_key = ?').get(nit, l.key) : null;
    if (m && byId[m.ingredientId]) { l.suggestion = { ingredientId: m.ingredientId, factor: m.factor, remembered: true }; continue; }
    // Sin historial: busca un ingrediente cuyo nombre aparezca completo en la descripción
    const d = ` ${normKey(l.description)} `;
    const hit = ings.map(i => ({ i, k: normKey(i.name) })).filter(x => x.k.length >= 4 && d.includes(` ${x.k} `)).sort((a, b) => b.k.length - a.k.length)[0];
    if (hit) { const u = unitFactor(l.unitCode, hit.i.unit); l.suggestion = { ingredientId: hit.i.id, factor: u.factor, remembered: false, unitSure: u.sure }; }
  }
  return inv;
}

/** Recuerda la equivalencia de cada producto del proveedor con su ingrediente. */
function rememberItems(db, nit, lines) {
  const n = digits(nit);
  if (!n) return;
  const up = db.prepare(`INSERT INTO supplier_item_map (nit, item_key, ingredient_id, factor, updated_at) VALUES (?, ?, ?, ?, datetime('now', '-5 hours'))
    ON CONFLICT(nit, item_key) DO UPDATE SET ingredient_id = excluded.ingredient_id, factor = excluded.factor, updated_at = excluded.updated_at`);
  for (const l of lines) {
    if (!l.sourceKey || !(Number(l.sourceQty) > 0) || !(Number(l.quantity) > 0)) continue;
    up.run(n, String(l.sourceKey).slice(0, 200), Number(l.ingredientId), Math.round((Number(l.quantity) / Number(l.sourceQty)) * 1e6) / 1e6);
  }
}

/**
 * Guarda el archivo subido. data = "data:<tipo>;base64,<...>". Si es la factura electrónica (.zip o .xml) la lee y,
 * si el .zip trae el PDF, ese PDF es el que se guarda para verlo.
 */
function saveUpload(db, { filename, data }, user) {
  const m = String(data || '').match(/^data:([^;,]*)(;base64)?,(.*)$/s);
  if (!m || !m[2]) throw new Error('Archivo inválido');
  const buf = Buffer.from(m[3], 'base64');
  if (!buf.length) throw new Error('El archivo está vacío');
  if (buf.length > MAX_BYTES) throw new Error('El archivo pesa más de 12 MB. Si es una foto, tómala con menos resolución.');
  let ext = path.extname(String(filename || '')).slice(1).toLowerCase();
  if (!TYPES[ext]) {
    if (buf.slice(0, 4).toString('latin1') === '%PDF') ext = 'pdf';
    else if (buf.readUInt32LE(0) === 0x04034b50) ext = 'zip';
    else if (buf[0] === 0xff && buf[1] === 0xd8) ext = 'jpg';
    else if (buf.slice(1, 4).toString('latin1') === 'PNG') ext = 'png';
    else throw new Error('Sube la factura en PDF, foto (JPG o PNG) o el .zip / .xml de la factura electrónica');
  }
  let main = { ext, data: buf, name: path.basename(String(filename || `factura.${ext}`)).slice(0, 120) };
  let xml = null;
  if (ext === 'zip') {
    const files = unzip(buf);
    const x = files.find(f => /\.xml$/i.test(f.name));
    const pdf = files.find(f => /\.pdf$/i.test(f.name));
    if (!x && !pdf) throw new Error('El .zip no trae ni el PDF ni el XML de la factura');
    if (x) xml = x.data;
    main = pdf ? { ext: 'pdf', data: pdf.data, name: pdf.name.slice(0, 120) } : { ext: 'xml', data: x.data, name: x.name.slice(0, 120) };
  } else if (ext === 'xml') xml = buf;
  let invoice = null;
  if (xml) {
    try { invoice = parseInvoiceXml(xml.toString('utf8')); } catch { invoice = null; }
    if (invoice && invoice.error) throw new Error(invoice.error);
  }
  const dir = docsDir();
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const base = `${stamp}-${crypto.randomBytes(6).toString('hex')}`;
  fs.writeFileSync(path.join(dir, `${base}.${main.ext}`), main.data);
  let xmlStored = null;
  if (xml && main.ext !== 'xml') { xmlStored = `${base}.xml`; fs.writeFileSync(path.join(dir, xmlStored), xml); }
  const info = db.prepare('INSERT INTO purchase_docs (filename, mime, size, stored, xml_stored, invoice_json, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(main.name, TYPES[main.ext], main.data.length, `${base}.${main.ext}`, xmlStored, invoice ? JSON.stringify(invoice) : null, user || '');
  const id = Number(info.lastInsertRowid);
  return { doc: { id, filename: main.name, mime: TYPES[main.ext], size: main.data.length }, invoice: invoice ? enrichInvoice(db, invoice) : null };
}

function getDoc(db, id) {
  const d = db.prepare('SELECT id, filename, mime, stored FROM purchase_docs WHERE id = ?').get(Number(id));
  if (!d) return null;
  const file = path.join(docsDir(), path.basename(d.stored));
  return fs.existsSync(file) ? { ...d, file } : null;
}

module.exports = { initPurchaseDocs, saveUpload, getDoc, parseInvoiceXml, enrichInvoice, rememberItems, unzip, parseXml, docsDir };
