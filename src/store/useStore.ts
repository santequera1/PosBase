import { create } from 'zustand';
import { api, setToken } from '@/lib/api';
import { toast } from 'sonner';
import { type ThemeInput, type ThemeMode, type CustomFont, BASE_THEME, resolveTheme, applyTheme, setFavicon } from '@/lib/theme';
import { type ReceiptDesign, type RasterLogo, DEFAULT_RECEIPT_DESIGN, parseReceiptDesign, parseRasterLogo } from '@/lib/receiptDesign';
import type { RestaurantConfig } from '@/lib/restaurant';

export type OrderStatus = 'open' | 'pending' | 'preparing' | 'ready' | 'shipped' | 'delivered' | 'billing' | 'cancelled';
export type OrderType = 'dine-in' | 'pickup' | 'delivery';
export type PaymentMethod = 'cash' | 'card_debit' | 'card_credit' | 'card' | 'transfer' | 'platform' | 'credit' | 'mixed' | 'payroll';
export type UserRole = 'admin' | 'cashier' | 'kitchen';
let lastMeRefresh = 0;

export interface PaymentSplit {
  method1: PaymentMethod;
  amount1: number;
  method2: PaymentMethod;
  amount2: number;
  /** Pago con más de dos medios */
  parts?: Array<{ method: string; amount: number }>;
}

export interface CashMovement {
  id: number;
  shift_id: number;
  type: 'withdrawal' | 'deposit';
  amount: number;
  reason: string;
  cashier_name?: string;
  created_at: string;
}

export interface Category {
  id: number;
  name: string;
  emoji: string;
  color: string;
  /** Foto de la categoría (reemplaza al emoji donde se muestra) */
  image?: string | null;
}

export interface ProductSize {
  name: string;
  price: number;
}

export interface Product {
  id: number;
  name: string;
  categoryId: number;
  price: number;
  available: boolean;
  image: string | null;
  description?: string;
  sizes?: ProductSize[] | null;
  color_bg?: string;
  color_accent?: string;
  featured?: boolean;
  trackStock?: boolean;
  stock?: number;
  minStock?: number;
  station?: 'cocina' | 'barra' | 'none';
  cost?: number;
}

export interface Customer {
  id: number;
  name: string;
  documentId?: string;
  email?: string;
  phone: string;
  address: string;
  address2?: string;
  neighborhood?: string;
  notes: string;
  isCompany?: boolean;
  docType?: string;
  dv?: string;
  legalName?: string;
  personType?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
  ciiu?: string;
  ivaResponsible?: boolean;
  regime?: string;
  creditDays?: number;
  totalOrders: number;
  totalSpent: number;
  lastOrder: string;
  tag: 'frequent' | 'new' | 'regular';
}

export interface OrderItem {
  id?: number;
  productId: number;
  name: string;
  size?: string;
  flavors?: string;
  quantity: number;
  price: number;
  notes: string;
  batch?: number;
  sentAt?: string;
  kitchenStatus?: 'pending' | 'preparing' | 'ready';
  station?: string;
  /** Cuentas separadas: persona (1, 2, 3...) a la que va el producto */
  seat?: number | null;
  /** Precio cambiado solo en esta venta (cortesía o precio especial): el del menú, por qué y quién */
  originalPrice?: number;
  priceNote?: string;
  priceBy?: string;
  /** Lo que el cliente escogió (toppings, salsas, frutas…); el texto legible va en `flavors` */
  modifiers?: import('@/lib/modifiers').ModPick[];
}

export interface Order {
  id: number;
  type: OrderType;
  status: OrderStatus;
  customer: {
    name: string;
    doc?: string;
    email?: string;
    phone?: string;
    address?: string;
    address2?: string;
    neighborhood?: string;
    isElectronicInvoice?: boolean;
  };
  customerId?: number;
  channel?: string;
  label?: string;
  tableId?: number;
  tableLabel?: string;
  tableNumber?: number;
  people?: number;
  waiterId?: number;
  waiterName?: string;
  driverName?: string;
  tip?: number;
  tipTo?: string;
  amountDue?: number;
  unsentCount?: number;
  estimatedMinutes?: number;
  readyAt?: string;
  shippedAt?: string;
  deliveredAt?: string;
  closedAt?: string;
  closedBy?: string;
  discountReason?: string;
  discountKind?: 'staff' | 'manual';
  discountEmployeeId?: number;
  discountEmployeeName?: string;
  discountId?: number;
  discountName?: string;
  cancelReason?: string;
  createdBy?: string;
  /** Perfil de quien tomó el pedido: admin, cashier, waiter… */
  createdByProfile?: string;
  branchId?: number;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  discount?: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentSplit?: PaymentSplit;
  paymentStatus: 'pending' | 'paid';
  cashReceived?: number;
  /** Abono de reserva ya pagado (se descuenta al cobrar) */
  deposit?: { amount: number; method: string; note?: string; at?: string | null; by?: string | null };
  cashChange?: number;
  /** Vuelto a devolver: el cliente transfirió de más (abono mayor que la cuenta o transferencia de más al cobrar) */
  changeDue?: number;
  /** Cómo se devuelve: en efectivo (lo lleva el domiciliario) o por transferencia */
  changeMethod?: 'cash' | 'transfer';
  createdAt: string;
  driverId?: number;
  receiptImage?: string;
  notes?: string;
  shiftId?: number;
  cashierName?: string;
  electronicInvoice?: { number: string; cufe: string; status: string; issuedAt: string; test?: boolean; provider?: string; qr?: string; publicUrl?: string; error?: string };
}

export interface CashShift {
  id: number;
  userId?: number;
  cashierName: string;
  openedAt?: string;
  closedAt?: string;
  initialCash: number;
  expectedCash: number;
  actualCash: number;
  difference: number;
  cashSales: number;
  debitSales: number;
  creditSales: number;
  transferSales: number;
  totalSales: number;
  totalOrders: number;
  totalWithdrawals?: number;
  totalDeposits?: number;
  movements?: CashMovement[];
  status: 'open' | 'closed';
  notes?: string;
  flavorStats?: Array<{ name: string; size?: string; flavors?: string; qty: number; revenue: number }>;
}

export interface Driver {
  id: number;
  name: string;
  phone: string;
  available: boolean;
}

export interface Branch { id: number; name: string; address: string; phone: string; invoicePrefix: string; color: string; active: boolean; receiptLogo?: RasterLogo | null; /** Tiene logo, colores o letras propios (si no, usa la marca general) */ hasBrand?: boolean }

export interface Branding {
  logoUrl: string;
  /** Barra lateral en modo oscuro (si no hay, se usa logoUrl) */
  logoDarkUrl: string;
  /** Menú recogido / tableta (si no hay, se usa el de la barra) */
  logoSmallUrl: string;
  /** El logo pequeño se muestra en círculo */
  logoSmallRound: boolean;
  logoLoginUrl: string;
  faviconUrl: string;
  appleIconUrl: string;
  theme: ThemeInput | null;
  customFonts: CustomFont[];
  /** Pantalla de acceso: título y descripción (vacío = predeterminado) y si se muestran */
  loginTitle: string;
  loginSubtitle: string;
  loginShowTitle: boolean;
  loginShowSubtitle: boolean;
  /** Foto que llena el panel de al lado (en computador) */
  loginImageUrl: string;
  /** Qué parte de la foto se ve cuando se recorta: left, center, right */
  loginImageFocus: string;
  /** cover = la foto llena el panel (se recorta) · contain = se ve completa, con la misma foto difuminada de fondo */
  loginImageFit: string;
  /** Color de fondo solo de la pantalla de acceso (hex); vacío = el fondo del tema */
  loginBg: string;
  /** Imagen de vista previa al compartir el enlace (WhatsApp, redes), 1200×630 */
  ogImageUrl: string;
  /** true = se genera sola del logo cada vez que cambia; false = subieron una a mano */
  ogImageAuto: boolean;
}

export const DEFAULT_BRANDING: Branding = { logoUrl: '', logoDarkUrl: '', logoSmallUrl: '', logoSmallRound: false, logoLoginUrl: '', faviconUrl: '', appleIconUrl: '', theme: null, customFonts: [], loginTitle: '', loginSubtitle: '', loginShowTitle: true, loginShowSubtitle: true, loginImageUrl: '', loginImageFocus: 'center', loginImageFit: 'cover', loginBg: '', ogImageUrl: '', ogImageAuto: true };

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'object') return value as T;
  try { return JSON.parse(String(value)) as T; } catch { return fallback; }
}

/** Construye el estado de marca a partir de la respuesta de /settings o /public/branding. */
export function brandingFromSettings(s: any): Branding {
  return {
    logoUrl: s?.logoUrl ? String(s.logoUrl) : '',
    logoDarkUrl: s?.logoDarkUrl ? String(s.logoDarkUrl) : '',
    logoSmallUrl: s?.logoSmallUrl ? String(s.logoSmallUrl) : '',
    logoSmallRound: String(s?.logoSmallRound ?? '0') === '1',
    logoLoginUrl: s?.logoLoginUrl ? String(s.logoLoginUrl) : '',
    faviconUrl: s?.faviconUrl ? String(s.faviconUrl) : '',
    appleIconUrl: s?.appleIconUrl ? String(s.appleIconUrl) : '',
    theme: parseJson<ThemeInput | null>(s?.theme, null),
    customFonts: parseJson<CustomFont[]>(s?.customFonts, []),
    loginTitle: s?.loginTitle ? String(s.loginTitle) : '',
    loginSubtitle: s?.loginSubtitle ? String(s.loginSubtitle) : '',
    loginShowTitle: String(s?.loginShowTitle ?? '1') !== '0',
    loginShowSubtitle: String(s?.loginShowSubtitle ?? '1') !== '0',
    loginImageUrl: s?.loginImageUrl ? String(s.loginImageUrl) : '',
    loginImageFocus: s?.loginImageFocus ? String(s.loginImageFocus) : 'center',
    loginImageFit: s?.loginImageFit === 'contain' ? 'contain' : 'cover',
    loginBg: /^#[0-9a-fA-F]{6}$/.test(String(s?.loginBg || '')) ? String(s.loginBg) : '',
    ogImageUrl: s?.ogImageUrl ? String(s.ogImageUrl) : '',
    ogImageAuto: String(s?.ogImageAuto ?? '1') !== '0',
  };
}

/** Aplica tema, fuentes, favicon y título del documento. */
/** Preferencia de modo claro/oscuro de este dispositivo (interruptor del encabezado). */
export function readModeOverride(): ThemeMode | null {
  try { const v = localStorage.getItem('pos_mode'); return v === 'dark' || v === 'light' ? v : null; } catch { return null; }
}

export function applyBranding(b: Branding, businessName?: string) {
  const override = readModeOverride();
  const theme: ThemeInput = { ...BASE_THEME, ...(b.theme || {}), mode: override ?? b.theme?.mode ?? 'light' };
  applyTheme(resolveTheme(theme), b.customFonts);
  setFavicon(b.faviconUrl || '/logo.svg', b.appleIconUrl || undefined);
  if (typeof document !== 'undefined' && businessName) document.title = `${businessName} — Punto de Venta`;
  // Caché local: el próximo arranque pinta la marca de inmediato (sin mostrar la plantilla)
  try {
    if (typeof document !== 'undefined' && businessName) {
      const fonts = Array.from(document.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')).map(l => (l as HTMLLinkElement).href);
      const meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
      localStorage.setItem('pos-brand-cache', JSON.stringify({ title: document.title, css: document.documentElement.getAttribute('style') || '', dark: document.documentElement.classList.contains('dark'), favicon: b.faviconUrl || '/logo.svg', themeColor: meta?.content || '', fonts, branding: b, businessName }));
    }
  } catch { /* almacenamiento no disponible */ }
}
function readBrandCache(): { branding?: Branding; businessName?: string } {
  try { return JSON.parse(localStorage.getItem('pos-brand-cache') || 'null') || {}; } catch { return {}; }
}
const brandCache = typeof window !== 'undefined' ? readBrandCache() : {};

interface AppState {
  user: { id?: number; name: string; role: UserRole; profile?: string; perms?: { views: string[]; actions: string[] }; linked?: boolean } | null;
  refreshMe: () => Promise<void>;
  restoring: boolean;
  categories: Category[];
  products: Product[];
  customers: Customer[];
  orders: Order[];
  drivers: Driver[];
  restaurant: RestaurantConfig | null;
  currentShift: CashShift | null;
  deliveryFee: number;
  tableCount: number;
  businessName: string;
  businessSlogan: string;
  businessAddress: string;
  businessHours: string;
  /** Tipo de negocio del asistente: restaurant, fastfood, icecream, bar (vacío en instalaciones antiguas) */
  businessType: string;
  /** Recibos (Configuración → Recibos): diseño, logo en 1 bit y texto final */
  receiptDesign: ReceiptDesign;
  receiptLogo: RasterLogo | null;
  /** El logo del recibo se genera solo del logo de la marca (hasta que alguien suba uno a mano en Recibos) */
  receiptLogoAuto: boolean;
  receiptFooter: string;
  businessPhone: string;
  businessNit: string;
  invoicePrefix: string;
  taxType: string;
  taxRate: number;
  /** Desde cuándo el envío es para el domiciliario y no lleva impuesto ('' = sí lleva) */
  deliveryFeeUntaxedFrom: string;
  dianResolution: string;
  branding: Branding;
  modeOverride: ThemeMode | null;
  initialized: boolean;
  sidebarCollapsed: boolean;
  hiddenViews: string[];
  branches: Branch[];
  branchId: number;
  /** El usuario está atado a una sede (no puede cambiarse de sede) */
  branchLocked: boolean;
  /** Sede de origen de cada categoría (qué sede prepara sus productos): { categoryId: branchId | null } */
  categoryBranch: Record<number, number | null>;
  loadBranches: () => Promise<void>;
  setBranch: (id: number) => Promise<void>;
  setHiddenViews: (v: string[]) => void;

  // Auth
  loginWithCredentials: (username: string, password: string) => Promise<void>;
  login: (role: UserRole) => void;
  logout: () => void;
  restoreSession: () => Promise<void>;

  // Data loading
  initialize: () => Promise<void>;
  refreshOrders: () => Promise<void>;
  refreshCurrentShift: () => Promise<void>;

  // Orders
  addOrder: (order: Omit<Order, 'id' | 'createdAt'>) => Promise<number>;
  updateOrderStatus: (id: number, status: OrderStatus) => void;
  updatePaymentStatus: (id: number, paymentStatus: 'pending' | 'paid', paymentMethod?: PaymentMethod) => void;
  updateOrderCustomer: (id: number, data: { name?: string; phone?: string; address?: string; doc?: string; email?: string }) => void;
  updateOrderNotes: (id: number, notes: string) => void;
  uploadReceipt: (id: number, receiptImage: string) => void;
  assignDriver: (orderId: number, driverId: number) => void;
  deleteOrder: (id: number) => void;
  deleteOrders: (ids: number[]) => void;
  updateOrdersStatus: (ids: number[], status: OrderStatus) => void;
  issueTestInvoice: (id: number) => Promise<void>;

  // Shifts
  openShift: (initialCash: number, cashierName?: string, notes?: string) => Promise<void>;
  closeShift: (actualCash: number, notes?: string) => Promise<CashShift>;
  addCashMovement: (amount: number, reason: string, type?: 'withdrawal' | 'deposit') => Promise<void>;

  // Products
  addProduct: (product: Omit<Product, 'id'>) => void;
  updateProduct: (id: number, data: Partial<Product>) => void;
  deleteProduct: (id: number) => void;
  toggleProductAvailability: (id: number) => void;
  adjustStock: (id: number, data: { delta?: number; set?: number; reason?: string }) => Promise<void>;

  // Categories
  addCategory: (category: Omit<Category, 'id'>) => void;
  updateCategory: (id: number, data: Partial<Category>) => void;
  deleteCategory: (id: number) => Promise<void>;

  // Customers
  addCustomer: (customer: Omit<Customer, 'id' | 'totalOrders' | 'totalSpent' | 'lastOrder' | 'tag'>) => void;
  updateCustomer: (id: number, data: Partial<Customer>) => void;
  deleteCustomer: (id: number) => void;
  findCustomerByPhone: (phone: string) => Customer | undefined;
  findCustomerByDoc: (doc: string) => Customer | undefined;

  // Drivers
  addDriver: (driver: Omit<Driver, 'id'>) => void;
  updateDriver: (id: number, data: Partial<Driver>) => void;
  deleteDriver: (id: number) => void;

  // UI
  toggleSidebar: () => void;

  // Marca
  setBranding: (b: Partial<Branding>) => void;
  setModeOverride: (mode: ThemeMode | null) => void;
  loadPublicBranding: () => Promise<void>;

  // Socket handler
  handleOrderEvent: (order: Order) => void;
  loadRestaurantConfig: () => Promise<void>;
  handleProductEvent: (product: Product) => void;
}

export const useStore = create<AppState>((set, get) => ({
  user: null,
  restoring: true,
  categories: [],
  products: [],
  customers: [],
  orders: [],
  drivers: [],
  restaurant: null,
  currentShift: null,
  deliveryFee: 5000,
  tableCount: 8,
  businessName: brandCache.businessName || '',
  businessSlogan: '',
  businessAddress: '',
  businessHours: '',
  businessType: '',
  receiptDesign: { ...DEFAULT_RECEIPT_DESIGN },
  receiptLogo: null,
  receiptLogoAuto: true,
  receiptFooter: '',
  businessPhone: '',
  businessNit: '',
  invoicePrefix: 'POS',
  taxType: 'none',
  deliveryFeeUntaxedFrom: '',
  taxRate: 0,
  dianResolution: '',
  branding: brandCache.branding || DEFAULT_BRANDING,
  modeOverride: readModeOverride(),
  initialized: false,
  sidebarCollapsed: false,
  hiddenViews: [],
  branches: [],
  branchId: Number((typeof localStorage !== 'undefined' && localStorage.getItem('pos-branch')) || 1),
  branchLocked: false,
  categoryBranch: {},
  setHiddenViews: (v) => set({ hiddenViews: v }),

  loginWithCredentials: async (username, password) => {
    const { token, user } = await api.login(username, password);
    setToken(token);
    set({ user: { id: user.id, name: user.name, role: user.role as UserRole, profile: user.profile, perms: user.perms } });
    await get().initialize();
  },

  login: (role) => {
    const creds: Record<string, [string, string]> = {
      admin: ['admin', 'admin123'],
      cashier: ['cajero', 'cajero123'],
      kitchen: ['cocina', 'cocina123'],
    };
    const [u, p] = creds[role];
    get().loginWithCredentials(u, p).catch(console.error);
  },

  logout: () => {
    setToken(null);
    set({
      user: null,
      restoring: false,
      initialized: false,
      categories: [],
      products: [],
      customers: [],
      orders: [],
      drivers: [],
      currentShift: null,
    });
  },

  restoreSession: async () => {
    const token = localStorage.getItem('token');
    if (!token) {
      set({ restoring: false });
      return;
    }
    try {
      // El JWT viene en base64url (- y _ sin relleno): atob solo entiende base64 normal
      let b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const payload = JSON.parse(new TextDecoder().decode(bytes));
      if (payload.exp && payload.exp * 1000 < Date.now()) {
        setToken(null);
        set({ restoring: false });
        return;
      }
      set({ user: { id: payload.id, name: payload.name, role: payload.role as UserRole, profile: payload.profile, perms: payload.perms }, restoring: false });
      await get().initialize();
    } catch {
      setToken(null);
      set({ restoring: false });
    }
  },

  // Permisos vigentes (los cambios del administrador aplican sin volver a entrar); como mucho una consulta cada 20 s
  refreshMe: async () => {
    const now = Date.now();
    if (now - lastMeRefresh < 20000) return;
    lastMeRefresh = now;
    try {
      const u = await api.me();
      if (u && u.token) setToken(u.token);
      if (u && u.role) set(s => ({ user: { ...(s.user || { name: u.name }), id: u.id, name: u.name, role: u.role as UserRole, profile: u.profile, perms: u.perms, linked: u.linked } }));
    } catch { /* sin conexión: se conservan los permisos conocidos */ }
  },

  initialize: async () => {
    get().refreshMe();
    // Meseros, domiciliarios y ajustes del restaurante desde el arranque (no al final): en el celular la página se recarga
    // al volver a abrirla y el mesero alcanzaba a abrir una mesa antes de que llegara la lista de meseros
    get().loadRestaurantConfig();
    try {
      const [categories, products, customers, orders, settings, drivers, shift] = await Promise.all([
        api.getCategories().catch(() => []),
        api.getProducts().catch(() => []),
        api.getCustomers().catch(() => []),
        api.getOrders().catch(() => []),
        api.getSettings().catch(() => ({})),
        api.getDrivers().catch(() => []),
        api.getCurrentShift().catch(() => null),
      ]);
      set({
        categories,
        products,
        customers,
        orders,
        drivers,
        currentShift: shift,
        deliveryFee: settings.deliveryFee ? Number(settings.deliveryFee) : 5000,
        tableCount: settings.tableCount ? Number(settings.tableCount) : 8,
        businessName: settings.businessName || 'Mi Negocio',
        businessHours: settings.businessHours ? String(settings.businessHours) : '',
        businessType: settings.businessType ? String(settings.businessType) : '',
        receiptDesign: parseReceiptDesign(settings.receiptDesign),
        receiptLogo: parseRasterLogo(settings.receiptLogo),
        receiptLogoAuto: String(settings.receiptLogoAuto ?? '1') !== '0',
        receiptFooter: settings.receiptFooter ? String(settings.receiptFooter) : '',
        businessSlogan: settings.businessSlogan || '',
        businessAddress: settings.businessAddress ? String(settings.businessAddress) : '',
        businessPhone: settings.businessPhone ? String(settings.businessPhone) : '',
        businessNit: settings.businessNit ? String(settings.businessNit) : '',
        invoicePrefix: settings.invoicePrefix ? String(settings.invoicePrefix) : 'POS',
        taxType: settings.taxType ? String(settings.taxType) : 'none',
        taxRate: Number(settings.taxRate) || 0,
        deliveryFeeUntaxedFrom: settings.deliveryFeeUntaxedFrom ? String(settings.deliveryFeeUntaxedFrom) : '',
        dianResolution: settings.dianResolution ? String(settings.dianResolution) : '',
        branding: brandingFromSettings(settings),
        hiddenViews: (() => { try { const h = JSON.parse(String(settings.hiddenViews || '[]')); return Array.isArray(h) ? h.filter((x: any) => typeof x === 'string' && x !== 'settings') : []; } catch { return []; } })(),
        initialized: true,
      });
      applyBranding(get().branding, get().businessName);
      get().loadBranches();
    } catch (err) {
      console.error('Error initializing data:', err);
    }
  },

  refreshOrders: async () => {
    try {
      const orders = await api.getOrders();
      set({ orders });
    } catch (err) {
      console.error('Error refreshing orders:', err);
    }
  },

  refreshCurrentShift: async () => {
    try {
      const shift = await api.getCurrentShift();
      set({ currentShift: shift });
    } catch (err) {
      console.error('Error refreshing shift:', err);
    }
  },

  addOrder: async (order) => {
    try {
      const created = await api.addOrder(order);
      set(s => {
        if (s.orders.some(o => o.id === created.id)) return s;
        return { orders: [created, ...s.orders] };
      });
      // Refresh shift stats in background
      get().refreshCurrentShift();
      // Si la venta trae cliente identificado (F.E.), el directorio en memoria se actualiza para reconocerlo en la próxima venta
      const doc = (order as any).customer?.doc;
      if (doc && doc !== '222222222222') api.getCustomers().then(customers => set({ customers })).catch(() => {});
      return created.id;
    } catch (err) {
      console.error('Error creating order:', err);
      return -1;
    }
  },

  updateOrderStatus: (id, status) => {
    set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, status } : o) }));
    api.updateOrderStatus(id, status).then(() => {
      get().refreshCurrentShift();
    }).catch(err => {
      console.error('Error updating order status:', err);
      get().refreshOrders();
    });
  },

  updatePaymentStatus: (id, paymentStatus, paymentMethod) => {
    set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, paymentStatus, ...(paymentMethod ? { paymentMethod } : {}) } : o) }));
    api.updatePaymentStatus(id, paymentStatus, paymentMethod).then(() => {
      get().refreshCurrentShift();
    }).catch(err => {
      console.error('Error updating payment status:', err);
      get().refreshOrders();
    });
  },

  updateOrderCustomer: (id, data) => {
    set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, customer: { ...o.customer, ...data } } : o) }));
    api.updateOrderCustomer(id, data).catch(err => {
      console.error('Error updating order customer:', err);
      get().refreshOrders();
    });
  },

  uploadReceipt: (id, receiptImage) => {
    set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, receiptImage } : o) }));
    api.uploadReceipt(id, receiptImage).catch(err => {
      console.error('Error uploading receipt:', err);
    });
  },

  updateOrderNotes: (id, notes) => {
    set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, notes } : o) }));
    api.updateOrderNotes(id, notes).catch(err => {
      console.error('Error updating order notes:', err);
    });
  },

  assignDriver: (orderId, driverId) => {
    set(s => ({ orders: s.orders.map(o => o.id === orderId ? { ...o, driverId } : o) }));
    api.assignDriver(orderId, driverId).catch(console.error);
  },

  deleteOrder: (id) => {
    set(s => ({ orders: s.orders.filter(o => o.id !== id) }));
    api.deleteOrder(id).then(() => {
      get().refreshCurrentShift();
    }).catch(err => {
      console.error('Error deleting order:', err);
      get().refreshOrders();
    });
  },

  deleteOrders: (ids) => {
    set(s => ({ orders: s.orders.filter(o => !ids.includes(o.id)) }));
    Promise.all(ids.map(id => api.deleteOrder(id))).then(() => {
      get().refreshCurrentShift();
    }).catch(err => {
      console.error('Error deleting orders:', err);
      get().refreshOrders();
    });
  },

  updateOrdersStatus: (ids, status) => {
    set(s => ({ orders: s.orders.map(o => ids.includes(o.id) ? { ...o, status } : o) }));
    Promise.all(ids.map(id => api.updateOrderStatus(id, status))).then(() => {
      get().refreshCurrentShift();
    }).catch(err => {
      console.error('Error updating orders status:', err);
      get().refreshOrders();
    });
  },

  issueTestInvoice: async (id) => {
    const updated = await api.issueTestInvoice(id);
    set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, ...updated } : o) }));
  },

  openShift: async (initialCash, cashierName, notes) => {
    const shift = await api.openShift({ initialCash, cashierName, notes });
    set({ currentShift: shift });
  },

  closeShift: async (actualCash, notes) => {
    const shift = await api.closeShift({ actualCash, notes });
    set({ currentShift: null });
    return shift;
  },

  addCashMovement: async (amount, reason, type = 'withdrawal') => {
    const res = await api.addCashMovement({ amount, reason, type });
    if (res.shift) {
      set({ currentShift: res.shift });
    } else {
      get().refreshCurrentShift();
    }
  },

  addProduct: (product) => {
    api.addProduct(product).then(created => {
      set(s => ({ products: s.products.some(p => p.id === created.id) ? s.products : [...s.products, created] }));
      toast.success('Producto agregado');
    }).catch((e: any) => toast.error('No se pudo guardar el producto: ' + (e?.message || 'error')));
  },

  updateProduct: (id, data) => {
    set(s => ({ products: s.products.map(p => p.id === id ? { ...p, ...data } : p) }));
    api.updateProduct(id, data).catch((e: any) => toast.error('No se pudo guardar el producto: ' + (e?.message || 'error')));
  },

  toggleProductAvailability: (id) => {
    set(s => ({ products: s.products.map(p => p.id === id ? { ...p, available: !p.available } : p) }));
    api.toggleAvailability(id).catch(console.error);
  },

  adjustStock: async (id, data) => {
    const r = await api.adjustStock(id, data);
    set(s => ({ products: s.products.map(p => p.id === id ? { ...p, ...r.product } : p) }));
  },

  deleteProduct: (id) => {
    set(s => ({ products: s.products.filter(p => p.id !== id) }));
    api.deleteProduct(id).catch(console.error);
  },

  addCategory: (category) => {
    api.addCategory(category).then(created => {
      // Creada estando en otra sede (la heladería), queda como de esa sede
      set(s => ({ categories: [...s.categories, created], categoryBranch: { ...s.categoryBranch, [created.id]: created.branch_id ?? created.branchId ?? null } }));
    }).catch(console.error);
  },

  updateCategory: (id, data) => {
    set(s => ({ categories: s.categories.map(c => c.id === id ? { ...c, ...data } : c) }));
    api.updateCategory(id, data).catch(console.error);
  },

  deleteCategory: async (id) => {
    try {
      await api.deleteCategory(id);
      set(s => ({ categories: s.categories.filter(c => c.id !== id) }));
      toast.success('Categoría eliminada');
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo eliminar la categoría');
    }
  },

  addCustomer: (customer) => {
    api.addCustomer(customer).then(created => {
      set(s => ({ customers: [...s.customers, created] }));
    }).catch(console.error);
  },

  updateCustomer: (id, data) => {
    set(s => ({ customers: s.customers.map(c => c.id === id ? { ...c, ...data } : c) }));
    api.updateCustomer(id, data).catch(console.error);
  },

  deleteCustomer: (id) => {
    set(s => ({ customers: s.customers.filter(c => c.id !== id) }));
    api.deleteCustomer(id).catch(console.error);
  },

  findCustomerByPhone: (phone) => {
    return get().customers.find(c => c.phone === phone);
  },

  findCustomerByDoc: (doc) => {
    return get().customers.find(c => c.documentId === doc);
  },

  addDriver: (driver) => {
    api.addDriver(driver).then(created => {
      set(s => ({ drivers: [...s.drivers, created] }));
    }).catch(console.error);
  },

  updateDriver: (id, data) => {
    set(s => ({ drivers: s.drivers.map(d => d.id === id ? { ...d, ...data } : d) }));
    api.updateDriver(id, data).catch(console.error);
  },

  deleteDriver: (id) => {
    set(s => ({ drivers: s.drivers.filter(d => d.id !== id) }));
    api.deleteDriver(id).catch(console.error);
  },

  toggleSidebar: () => set(s => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setBranding: (b) => {
    set(s => ({ branding: { ...s.branding, ...b } }));
    applyBranding(get().branding, get().businessName);
  },

  setModeOverride: (mode) => {
    try { if (mode) localStorage.setItem('pos_mode', mode); else localStorage.removeItem('pos_mode'); } catch { /* sin almacenamiento */ }
    set({ modeOverride: mode });
    applyBranding(get().branding, get().businessName);
  },

  loadPublicBranding: async () => {
    try {
      const pb = await api.getPublicBranding();
      const branding = brandingFromSettings(pb);
      set(s => ({
        branding,
        businessName: pb.businessName || s.businessName,
        businessSlogan: pb.businessSlogan || s.businessSlogan,
      }));
      applyBranding(branding, get().businessName);
    } catch {
      applyBranding(get().branding, get().businessName);
    }
  },

  loadBranches: async () => {
    try {
      const r = await api.getBranches();
      set({ branches: r.branches || [], branchId: r.current || 1, branchLocked: Boolean(r.locked), categoryBranch: Object.fromEntries((r.categories || []).map((c: any) => [c.id, c.branchId ?? null])) });
      try { if ((r.branches || []).length > 1 || r.locked) localStorage.setItem('pos-branch', String(r.current)); } catch { /* sin almacenamiento */ }
    } catch { /* sin sedes */ }
  },

  /** Cambia la sede activa: la caja, las mesas, la cocina y las ventas pasan a ser las de esa sede. */
  setBranch: async (id) => {
    try { localStorage.setItem('pos-branch', String(id)); } catch { /* sin almacenamiento */ }
    set({ branchId: id, orders: [], currentShift: null });
    await get().initialize();
  },

  loadRestaurantConfig: async () => {
    try { set({ restaurant: await api.getRestaurantConfig() }); } catch { /* sin módulo de restaurante */ }
  },

  handleOrderEvent: (order) => {
    // Los pedidos de otra sede no se mezclan con los de la sede activa
    if ((order as any).branchId && (order as any).branchId !== get().branchId && get().branches.length > 1) { set(s => ({ orders: s.orders.filter(o => o.id !== order.id) })); return; }
    set(s => {
      const idx = s.orders.findIndex(o => o.id === order.id);
      if (idx >= 0) {
        const updated = [...s.orders];
        updated[idx] = order;
        return { orders: updated };
      }
      return { orders: [order, ...s.orders] };
    });
    get().refreshCurrentShift();
  },

  handleProductEvent: (product) => {
    set(s => ({ products: s.products.some(p => p.id === product.id) ? s.products.map(p => p.id === product.id ? { ...p, ...product } : p) : [...s.products, product] }));
  },
}));
