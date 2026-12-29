# PosBase — POS para restaurantes, comidas rápidas y heladerías

Producto de Stiven Antequera (no mencionar "DT Growth Partners": no trabaja ahí). **Un solo repositorio = el producto; cada cliente es una instalación
aparte en el VPS** (carpeta, base de datos, logos, `.env`, subdominio y proceso PM2 propios). No se copia el código por
cliente: las mejoras se hacen aquí y se despliegan a las instalaciones con `scripts/instancias/actualizar.sh`.

Idioma: todo en español (interfaz, mensajes, comentarios, commits). El usuario escribe con dictado por voz: nombres
propios pueden llegar mal escritos (p. ej. "Wonka's" como "OneCast"/"Wumpa"; "stiven.app" como "steven.app").

## Instalaciones (sin claves; las claves están en `documentacionyclaves.md`, local y fuera de git)
| Cliente | Dominio | Carpeta en VPS | PM2 | Puerto | Notas |
|---|---|---|---|---|---|
| Wonka's Burger (producción real desde 8-oct-2026) | pos.wailus.co | /home/ubuntu/apps/posbase | posbase-api | 3065 | Factus producción, impresión en red (agente en PC de caja) — ver `docs/clientes/wonkas.md` |
| Demo para prospectos | demo.stiven.app | /home/ubuntu/apps/pos-demo | pos-demo | 3101 | cada noche vuelve a la foto y regenera seis meses de datos con fechas de hoy |
| Fritop (en uso) | fritop.stiven.app | /home/ubuntu/apps/pos-fritop | pos-fritop | 3102 | migrada el 22-oct-2026 desde la versión vieja; ver `docs/clientes/fritop/fritop.md` (identidad visual y menú en esa carpeta) |
| Moodi Shake (heladería, prospecto) | moodi.stiven.app | /home/ubuntu/apps/pos-moodi | pos-moodi | 3103 | tipo heladería, estilo "Heladería pastel" y su logo; ver `docs/clientes/moodi/moodi.md` |
| Pokotoon (hamburguesas y perros, C.C. Gran Manzana) | pokotoon.stiven.app | /home/ubuntu/apps/pos-pokotoon | pos-pokotoon | 3104 | creada el 25-oct-2026, comidas rápidas; ver `docs/clientes/pokoton/pokotoon.md` |
| Fritop (versión vieja, eliminada) | fritop.wailus.co | — | — | — | otro repo (fritopApp); sin uso desde el 23-oct, eliminada el 29-dic-2026: la dirección redirige a fritop.stiven.app; copia en `/home/ubuntu/backups/fritop-viejo/` |

Dominios nuevos: `*.stiven.app` (comodín apuntando al VPS). Estilos predeterminados (Configuración → Marca): "Restaurante" (negro/amarillo, Inter — el de Wonka's), "Natural" y "Heladería pastel" (Fredoka + Inter); el asistente aplica uno según el tipo de negocio. Los antiguos quedan en `*.wailus.co`.
Registro de instalaciones en el VPS: `/home/ubuntu/apps/pos-instancias.tsv` (slug, carpeta, puerto, dominio, pm2).

## Stack
- Frontend: React 18 + Vite + TypeScript + Tailwind + zustand (`src/`). Build: `npm run build` → `dist/` (pantallas en archivos aparte, `React.lazy` en `src/App.tsx`, y copias `.gz` para nginx).
- Backend: Express + better-sqlite3 + socket.io + JWT (`server/src/`). Una base SQLite por instalación (`server/data.db`, o `DB_PATH`).
- Producción: nginx sirve `dist/` y hace proxy de `/api` y `/socket.io` al puerto de la instalación; PM2 mantiene el proceso.
- Variables (`server/.env`): `PORT`, `JWT_SECRET`, `SETUP_TOKEN` (solo instalaciones nuevas), `NODE_ENV`, opcional `WHATSAPP_AI_API_KEY`.

## Mapa rápido
- Mesas / para llevar / domicilios / cocina: `server/src/routes/restaurant.js`, `src/pages/{TablesPage,CounterPage,DeliveryPage,OpenOrderPage,KitchenPage,CourierPage}.tsx`, cobro `src/components/restaurant/CloseOrderModal.tsx`.
- Caja y arqueos: `server/src/routes/{shifts,caja}.js`, `src/components/caja/*`.
- Impresión térmica: en red (agente ESC/POS) `server/src/printing.js`; navegador (respaldo) `src/lib/{thermalPrint,restaurantPrint,netPrint}.ts`.
- Factura electrónica (Factus v1/v2): `server/src/factus.js`, `src/components/ElectronicInvoiceModal.tsx`.
- Personal y nómina (asistencia, propinas, anticipos, préstamos, consumos, novedades, liquidaciones): `server/src/routes/staff.js`, `server/src/payrollExtras.js`, `server/src/payroll.js`, `src/pages/StaffPage.tsx`, `src/components/staff/*`; "Mi cuenta" del colaborador `src/pages/MyAccountPage.tsx`, comprobante `src/lib/payslip.ts`.
- Contabilidad (PUC, asientos automáticos): `server/src/ledger.js`, `server/src/accounting*.js`. Compras con detalle por cuenta (varias líneas, cada una con su cuenta) y notas crédito/débito de proveedor y cliente (NCP, NDP, NCC, NDC): `server/src/expenseDocs.js`, `src/components/finance/{JournalTab,AccountPicker}.tsx`.
- Inventario y recetas: `server/src/inventory.js`, `src/components/inventory/InventoryModule.tsx`.
- Permisos y perfiles (admin, cajero, mesero, cocina, domiciliario): `server/src/permissions.js`, `src/lib/permissions.ts`.
- Instalación nueva: asistente `/setup` (`server/src/routes/setup.js`, `src/pages/SetupPage.tsx`). Una base recién creada queda con `setupPending=1` y no deja iniciar sesión hasta completarlo.

## Reglas de trabajo (aprendidas en producción)
- **Nunca** subir a git: `.env`, `data.db`, `documentacionyclaves.md`, logos/fotos subidos (`public/branding`, `public/images/uploads`, `public/fonts/uploads`), `server/einvoices/`, `scripts/wonkas/`.
- Antes de tocar datos de una instalación en producción: respaldo con better-sqlite3 `.backup()` en `/home/ubuntu/backups/...`. Preguntar antes de borrar o cambiar datos reales.
- No emitir facturas electrónicas reales (Factus producción va a la DIAN) sin el usuario.
- La pantalla de sabores (helados) depende de `businessType = icecream`; las categorías 1-3 de otros negocios son normales. El viejo ajuste del catálogo GIA (`syncSpecialProducts` en db.js) solo corre con `legacyGiaCatalog=1`: nunca activarlo.
- Diferencias entre clientes = configuración (Configuración, módulos, Personal → Propinas…), nunca código aparte.
- Paquetes de demostración (`server/src/demoPacks.js` y `demoData.js`, solo con `DEMO_MODE=1`): borran toda la operación, y con `DEMO_MODE=1` el servidor crea ventas solo; nunca activar `DEMO_MODE` en un cliente.
- Desplegar primero a la demo, probar, y luego a los clientes (`actualizar.sh demo`, luego `actualizar.sh wonkas`).
- Probar antes de desplegar: el chequeo de tipos real es `npx tsc --noEmit -p tsconfig.app.json` (el `tsconfig.json` raíz no revisa nada). Hay errores de tipo viejos en CheckoutModal, InventoryModule, POSPage y ProductsPage que no afectan el build.
- Pruebas: los scripts de prueba levantan el servidor con `DB_PATH` apuntando a una copia de la base (o restauran la base al terminar) y Playwright contra Vite. Nunca probar contra producción.
- En el VPS el shell remoto mangla las plantillas `${...}` y las barras invertidas dentro de `node -e`: escribir scripts a archivo y copiarlos.
- Los textos para el cliente (WhatsApp) van en español sencillo, sin jerga técnica.

## Comandos
```bash
npm run dev                      # Vite (frontend) — el backend: cd server && npm run dev
npm run build                    # compila dist/
# En el VPS (ver docs/INSTALACION.md):
bash scripts/instancias/nueva-instancia.sh <slug> <dominio>
bash scripts/instancias/actualizar.sh <slug|todas>
bash scripts/instancias/respaldar.sh
```

## Documentos
- `docs/INSTALACION.md` — crear, actualizar y respaldar instalaciones; la demo; repo privado (deploy key).
- `docs/clientes/` — lo propio de cada cliente (sin claves): `wonkas.md`, y carpetas `fritop/`, `moodi/`, `pokoton/` con su .md, logos e identidad.
- `docs/ACTUALIZACION-2026-10-10.md` — bitácora de la puesta en marcha de Wonka's.
