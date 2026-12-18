// Carga server/.env (PORT, JWT_SECRET, WHATSAPP_AI_API_KEY, NODE_ENV) sin dependencias externas.
// Las variables ya definidas en el entorno (p. ej. por PM2) tienen prioridad.
(() => {
  const fs = require('fs');
  const path = require('path');
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
})();

const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { getDb } = require('./db');
const { authMiddleware } = require('./auth');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
});

// Make io accessible in routes
app.io = io;
// Avisos al bot de WhatsApp cuando un pedido queda listo para recoger o sale en camino (solo con BOT_WEBHOOK_URL)
require('./botEvents').attach(io, getDb);

// Middleware
app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(express.urlencoded({ limit: '30mb', extended: true }));
// Sede activa de cada petición (encabezado X-Branch-Id): caja, mesas, cocina y ventas por sede
app.use(require('./branches').branchMiddleware(getDb));

// Initialize database
getDb();

// Public routes
app.use('/api/auth', require('./routes/auth'));
// Configuración inicial de una instalación nueva (pública: solo funciona mientras está pendiente)
app.use('/api/setup', require('./routes/setup'));
app.use('/api/public', require('./routes/public'));

// Protected routes
app.use('/api/categories', authMiddleware, require('./routes/categories'));
app.use('/api/products', authMiddleware, require('./routes/products'));
app.use('/api/inventory', authMiddleware, require('./routes/inventory'));
app.use('/api/modifiers', authMiddleware, require('./routes/modifiers'));
app.use('/api/purchase-docs', authMiddleware, require('./routes/purchaseDocs'));
app.use('/api/media', authMiddleware, require('./routes/media'));
app.use('/api/customers', authMiddleware, require('./routes/customers'));
app.use('/api/orders', authMiddleware, require('./routes/orders'));
app.use('/api/reports', authMiddleware, require('./routes/reports'));
app.use('/api/shifts', authMiddleware, require('./routes/shifts'));
app.use('/api/settings', authMiddleware, require('./routes/settings'));
app.use('/api/drivers', authMiddleware, require('./routes/drivers'));
app.use('/api/branding', authMiddleware, require('./routes/branding'));
app.use('/api/users', authMiddleware, require('./routes/users'));
app.use('/api/finance', authMiddleware, require('./routes/finance'));
app.use('/api/staff', authMiddleware, require('./routes/staff'));
app.use('/api/restaurant', authMiddleware, require('./routes/restaurant'));
app.use('/api/accounting', authMiddleware, require('./routes/accounting'));
app.use('/api/einvoicing', authMiddleware, require('./routes/einvoicing'));
app.use('/api/caja', authMiddleware, require('./routes/caja'));
app.use('/api/branches', authMiddleware, require('./routes/branches'));
// Modo demostración (paquetes de negocio ficticio): solo actúa con DEMO_MODE=1
app.use('/api/demo', authMiddleware, require('./routes/demo'));
// Impresión en red: configuración (usuarios) y agente del restaurante (token propio)
const printingRoutes = require('./routes/printing');
app.use('/api/printing', authMiddleware, printingRoutes.router);
app.use('/api/print-agent', printingRoutes.agentRouter);

// WhatsApp AI Integration (API Key authenticated)
app.use('/api/whatsapp-ai', require('./routes/whatsappAi'));
// Bot de WhatsApp para clientes: solo consulta (menú con precios y clientes), clave BOT_API_KEY
app.use('/api/bot', require('./routes/botApi'));

// Health check
app.get('/api/health', (req, res) => {
  let business = 'POS';
  try {
    const row = getDb().prepare("SELECT value FROM settings WHERE key = 'businessName'").get();
    if (row && row.value) business = row.value;
  } catch {}
  res.json({ status: 'ok', business });
});

// La página de la app (cualquier ruta que no sea /api, /socket.io ni un archivo del build) con los metadatos del negocio.
// En producción nginx sirve los archivos y manda aquí lo demás; en desarrollo Vite sirve la página y esto no se usa.
app.get(/^\/(?!api\/|socket\.io\/|assets\/).*/, require('./indexHtml').indexHandler);

// Socket.IO
io.on('connection', (socket) => {
  console.log('🔌 Client connected:', socket.id);
  socket.on('disconnect', () => console.log('🔌 Client disconnected:', socket.id));
});

const PORT = process.env.PORT || 3001;
// Demostración (DEMO_MODE=1): las ventas de hoy van apareciendo durante el día
require('./demoPacks').startDemoTicker(getDb);

server.listen(PORT, () => {
  console.log(`🍦 POS Backend running on http://localhost:${PORT}`);
});
