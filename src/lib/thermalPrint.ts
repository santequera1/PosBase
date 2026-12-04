import { splitParts, PAY_NAMES } from '@/lib/paymentSplit';
import { formatPrice, formatFullDate } from './format';
import { getBusinessInfo, orderNumber } from './orderNumber';
import { useStore } from '@/store/useStore';
import { type ReceiptDesign, type RasterLogo, receiptLogoHtml, thanksText } from './receiptDesign';

const escHtml = (v: any) => String(v ?? '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string));

/** Diseño vigente del recibo (o el que se está editando, para la vista previa). */
function receiptCfg(o: PrintOptions, branchLogo?: RasterLogo | null) {
  const s = useStore.getState();
  // Logo: el que se está editando (vista previa), el propio de la sede del pedido o el del negocio
  return { d: o.design || s.receiptDesign, logo: o.logo !== undefined ? o.logo : (branchLogo || s.receiptLogo), footer: o.footer !== undefined ? o.footer : s.receiptFooter };
}

/** Encabezado del recibo según Configuración → Recibos: logo, nombre, eslogan, texto extra, NIT, dirección y teléfono. */
export function receiptHeaderHtml(biz: ReturnType<typeof getBusinessInfo>, o: PrintOptions = {}): string {
  const { d, logo } = receiptCfg(o, biz.logo);
  return `${receiptLogoHtml(d, logo)}
        <p class="font-bold" style="font-size: 10px; letter-spacing: 0.2px;">${escHtml(biz.name)}</p>
        ${d.showSlogan && biz.slogan ? `<p class="font-bold" style="font-size: 9.5px;">${escHtml(biz.slogan.toUpperCase())}</p>` : ''}
        ${d.headerText ? `<p style="font-size: 7.5px; white-space: pre-line;">${escHtml(d.headerText)}</p>` : ''}
        ${[d.showNit && biz.nit ? 'NIT: ' + escHtml(biz.nit) : '', d.showAddress ? escHtml(biz.address) : ''].filter(Boolean).length ? `<p style="font-size: 7.5px;">${[d.showNit && biz.nit ? 'NIT: ' + escHtml(biz.nit) : '', d.showAddress ? escHtml(biz.address) : ''].filter(Boolean).join(' • ')}</p>` : ''}
        ${d.showPhone && biz.phone ? `<p style="font-size: 7.5px;">Tel: ${escHtml(biz.phone)}</p>` : ''}`;
}

export interface PrintOptions {
  paperSize?: '80mm' | '58mm';
  autoPrint?: boolean;
  /** Vista previa en Configuración → Recibos: diseño, logo y texto final sin guardar */
  design?: ReceiptDesign;
  logo?: RasterLogo | null;
  footer?: string;
}

export function printThermal(htmlInnerContent: string, title = 'Impresión POS'): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      let printContainer = document.getElementById('pos-thermal-print-area');
      if (!printContainer) {
        printContainer = document.createElement('div');
        printContainer.id = 'pos-thermal-print-area';
        document.body.appendChild(printContainer);
      }

      printContainer.innerHTML = htmlInnerContent;

      const triggerPrint = () => {
        try {
          window.focus();
          window.print();
        } catch (e) {
          console.error('window.print error:', e);
        } finally {
          setTimeout(() => {
            if (printContainer) printContainer.innerHTML = '';
            resolve(true);
          }, 1000);
        }
      };

      setTimeout(triggerPrint, 80);
    } catch (err) {
      console.error('printThermal error:', err);
      resolve(false);
    }
  });
}

export function generateSalesTicketHtml(order: any, options: PrintOptions = {}): string {
  const biz = getBusinessInfo(order?.branchId);
  const paperSize = options.paperSize || '80mm';
  const widthCss = '50mm';
  const fontSize = '8.5px';

  const items = order.items || [];
  const subtotal = order.subtotal || items.reduce((a: number, i: any) => a + (i.price || 0) * (i.quantity || 1), 0);
  const discount = order.discount || 0;
  const total = order.total !== undefined ? order.total : Math.max(0, subtotal - discount);
  const docNumber = orderNumber(order.id || 1001);
  // Envío para el domiciliario (Configuración → Impuestos): el impuesto sale solo de los productos
  const feeUntaxed = biz.taxRate > 0 && (order.deliveryFee || 0) > 0 && biz.deliveryUntaxedFrom && String(order.createdAt || '').replace('T', ' ') >= biz.deliveryUntaxedFrom ? order.deliveryFee : 0;
  const taxBase = biz.taxRate > 0 ? Math.round((total - feeUntaxed) / (1 + biz.taxRate / 100)) : total;
  const taxAmount = biz.taxRate > 0 ? total - feeUntaxed - taxBase : 0;

  const orderDate = order.createdAt ? new Date(order.createdAt) : new Date();
  const formattedDate = orderDate.toLocaleDateString('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const formattedTime = orderDate.toLocaleTimeString('es-CO', {
    timeZone: 'America/Bogota',
    hour: '2-digit',
    minute: '2-digit',
  });

  const customerName = escHtml(order.customerName || order.customer?.name || 'Consumidor Final');
  const customerDoc = escHtml(order.customerDoc || order.customer?.documentId || order.customer?.doc || '222222222222');

  let paymentMethodLabel = 'Efectivo';
  if (order.paymentMethod === 'mixed' || order.paymentSplit) paymentMethodLabel = 'Mixto / Combinado';
  else if (order.paymentMethod === 'card') paymentMethodLabel = 'Datáfono';
  else if (order.paymentMethod === 'card_debit') paymentMethodLabel = 'T. Débito';
  else if (order.paymentMethod === 'card_credit') paymentMethodLabel = 'T. Crédito';
  else if (order.paymentMethod === 'transfer') paymentMethodLabel = 'QR / Nequi';
  else if (order.paymentMethod === 'card') paymentMethodLabel = 'Tarjeta';
  else if (order.paymentMethod === 'platform') paymentMethodLabel = 'Plataforma (Rappi/DiDi)';
  else if (order.paymentMethod === 'credit') paymentMethodLabel = 'A crédito (por cobrar)';
  const tip = Number(order.tip) || 0;
  const c = order.customer || {};
  const rc = receiptCfg(options);

  return `
    <div class="ticket" style="width: ${widthCss}; max-width: ${widthCss};">
      <div class="text-center">
        ${receiptHeaderHtml(biz, options)}
      </div>

      <div class="divider"></div>

      <div class="text-center" style="font-size: 8px;">
        <p class="font-bold">RECIBO DE VENTA No. ${docNumber}</p>
        <p style="font-size: 7.5px;">${formattedDate} • ${formattedTime}</p>
      </div>

      <div class="dashed"></div>

      <div style="font-size: 8px; margin-bottom: 2px;">
        <div class="row"><span><strong>Cliente:</strong> ${customerName}</span></div>
        <div class="row"><span><strong>C.C / NIT:</strong> ${customerDoc}</span></div>
        ${order.type === 'dine-in' ? `<div class="row"><span><strong>Mesa:</strong> ${escHtml(order.tableLabel || order.tableNumber || '')}${order.people ? ` · ${escHtml(order.people)} personas` : ''}${order.waiterName ? ` · Atiende: ${escHtml(order.waiterName)}` : ''}</span></div>` : ''}
        ${order.type === 'pickup' && order.label ? `<div class="row"><span><strong>Para llevar:</strong> ${escHtml(order.label)}</span></div>` : ''}
        ${order.type === 'delivery' ? `<div class="row"><span><strong>Domicilio:</strong> ${escHtml(c.address)}${c.address2 ? `, ${escHtml(c.address2)}` : ''}${c.neighborhood ? ` · ${escHtml(c.neighborhood)}` : ''}</span></div>${c.phone ? `<div class="row"><span><strong>Tel:</strong> ${escHtml(c.phone)}</span></div>` : ''}${order.driverName ? `<div class="row"><span><strong>Repartidor:</strong> ${escHtml(order.driverName)}</span></div>` : ''}` : ''}
        ${order.electronicInvoice && order.electronicInvoice.number ? (order.electronicInvoice.test === false
          ? `<div class="row"><span><strong>FACTURA ELECTRÓNICA DE VENTA:</strong> ${escHtml(order.electronicInvoice.number)}</span></div><div style="font-size: 6.5px; word-break: break-all;">CUFE: ${escHtml(order.electronicInvoice.cufe)}</div><div style="font-size: 6.5px;">Validada por la DIAN${order.electronicInvoice.publicUrl ? ` · ${escHtml(order.electronicInvoice.publicUrl)}` : ''}</div>`
          : `<div class="row"><span><strong>F.E. PRUEBA:</strong> ${escHtml(order.electronicInvoice.number)}</span></div><div style="font-size: 6.5px; word-break: break-all;">CUFE (simulado): ${escHtml(String(order.electronicInvoice.cufe).slice(0, 48))}…</div><div style="font-size: 6.5px; font-weight: bold;">DOCUMENTO DE PRUEBA · SIN VALIDEZ FISCAL</div>`) : ''}
      </div>

      <div class="divider"></div>

      <div style="margin-bottom: 2px;">
        <div class="row font-bold" style="font-size: 8px; border-bottom: 1px dashed #666; padding-bottom: 2px;">
          <span style="width: 18px;">Cant</span>
          <span style="flex: 1; text-align: left; padding-left: 2px;">Producto</span>
          <span style="width: 50px; text-align: right; white-space: nowrap;">Total</span>
        </div>
        ${items.map((item: any) => `
          <div style="margin: 2px 0;">
            <div class="row" style="font-size: ${fontSize};">
              <span style="width: 18px; font-weight: bold;">${item.quantity || 1}x</span>
              <span style="flex: 1; text-align: left; padding-left: 2px;" class="item-desc">${escHtml(item.name)}${!item.price && item.originalPrice > 0 ? ' (cortesía)' : ''}</span>
              <span style="width: 50px; text-align: right; font-weight: bold; white-space: nowrap;">${formatPrice((item.price || 0) * (item.quantity || 1))}</span>
            </div>
            ${item.flavors ? `<div class="item-flavors">• ${escHtml(item.flavors)}</div>` : ''}
          </div>
        `).join('')}
      </div>

      <div class="divider"></div>

      <div style="font-size: 8.5px;">
        <div class="row"><span>Subtotal:</span><span style="white-space: nowrap;">${formatPrice(subtotal)}</span></div>
        ${order.deliveryFee > 0 ? `<div class="row"><span>Envío:</span><span style="white-space: nowrap;">${formatPrice(order.deliveryFee)}</span></div>` : ''}
        ${discount > 0 ? `<div class="row font-bold" style="color: #000;"><span>Descuento${order.discountReason ? ` (${escHtml(order.discountReason)})` : ''}:</span><span style="white-space: nowrap;">-${formatPrice(discount)}</span></div>` : ''}
        ${biz.taxRate > 0 ? `<div class="row" style="font-size: 7.5px;"><span>Base gravable:</span><span style="white-space: nowrap;">${formatPrice(taxBase)}</span></div><div class="row" style="font-size: 7.5px;"><span>${biz.taxLabel} ${biz.taxRate}% (incluido):</span><span style="white-space: nowrap;">${formatPrice(taxAmount)}</span></div>${feeUntaxed ? `<div class="row" style="font-size: 7.5px;"><span>Envío (sin impuesto):</span><span style="white-space: nowrap;">${formatPrice(feeUntaxed)}</span></div>` : ''}` : ''}
        <div class="row font-bold" style="font-size: 10px; margin-top: 3px; border-top: 1px solid #000; padding-top: 2px;">
          <span>${tip > 0 ? 'TOTAL:' : 'TOTAL A PAGAR:'}</span>
          <span style="white-space: nowrap;">${formatPrice(total)}</span>
        </div>
        ${tip > 0 ? `<div class="row" style="font-size: 8px;"><span>Propina:</span><span style="white-space: nowrap;">${formatPrice(tip)}</span></div><div class="row font-bold" style="font-size: 10px;"><span>TOTAL A PAGAR:</span><span style="white-space: nowrap;">${formatPrice(total + tip)}</span></div>` : ''}
        <div class="row" style="font-size: 8px; margin-top: 2px;">
          <span>Forma de Pago:</span>
          <span class="font-bold">${paymentMethodLabel}</span>
        </div>
        ${order.paymentSplit ? `
          <div style="font-size: 7.5px; padding-left: 3px;">
            ${splitParts(order.paymentSplit).map(p => `<div>• ${escHtml(PAY_NAMES[p.method] || p.method)}: ${formatPrice(p.amount)}</div>`).join('')}
          </div>
        ` : ''}
        ${order.paymentMethod === 'cash' && order.cashReceived > 0 ? `
          <div class="row" style="font-size: 7.5px;"><span>Recibido:</span><span style="white-space: nowrap;">${formatPrice(order.cashReceived)}</span></div>
          <div class="row" style="font-size: 7.5px;"><span>Cambio / Vueltas:</span><span style="white-space: nowrap;">${formatPrice(order.cashChange || (order.cashReceived - total))}</span></div>
        ` : ''}
      </div>

      <div class="dashed" style="margin-top: 5px;"></div>

      <div class="text-center" style="font-size: 7.5px; margin-top: 3px; line-height: 1.3;">
        ${rc.footer ? `<p style="white-space: pre-line;">${escHtml(rc.footer)}</p>` : ''}
        ${thanksText(rc.d, biz.name) ? `<p class="font-bold">${escHtml(thanksText(rc.d, biz.name))}</p>` : ''}
        ${rc.d.showHours && biz.hours ? `<p style="font-size: 7px; white-space: pre-line;">Horario: ${escHtml(biz.hours)}</p>` : ''}
        ${biz.dianResolution ? `<p style="font-size: 6.5px; margin-top: 2px;">${escHtml(biz.dianResolution)}</p>` : ''}
      </div>
    </div>
  `;
}

export function generateZReportHtml(shiftData: any, options: PrintOptions & { isReportX?: boolean } = {}): string {
  const biz = getBusinessInfo(shiftData?.branch_id || shiftData?.branchId);
  const paperSize = options.paperSize || '80mm';
  const widthCss = '50mm';
  const fontSize = '8px';

  const shiftId = shiftData.id || 1;
  const cashier = shiftData.cashierName || shiftData.cashier_name || 'Cajero';
  const initial = shiftData.initialCash !== undefined ? shiftData.initialCash : shiftData.initial_cash || 0;
  const cash = shiftData.cashSales !== undefined ? shiftData.cashSales : shiftData.cash_sales || 0;
  const withdrawals = shiftData.totalWithdrawals !== undefined ? shiftData.totalWithdrawals : shiftData.total_withdrawals || 0;
  const debit = shiftData.debitSales !== undefined ? shiftData.debitSales : shiftData.debit_sales || 0;
  const credit = shiftData.creditSales !== undefined ? shiftData.creditSales : shiftData.credit_sales || 0;
  const transfer = shiftData.transferSales !== undefined ? shiftData.transferSales : shiftData.transfer_sales || 0;
  const totalSales = shiftData.totalSales !== undefined ? shiftData.totalSales : shiftData.total_sales || 0;
  const totalOrders = shiftData.totalOrders !== undefined ? shiftData.totalOrders : shiftData.total_orders || 0;
  const expected = shiftData.expectedCash !== undefined ? shiftData.expectedCash : (initial + cash - withdrawals);
  const actual = shiftData.actualCash !== undefined ? shiftData.actualCash : shiftData.actual_cash || 0;
  const diff = shiftData.difference !== undefined ? shiftData.difference : (actual - expected);
  const closingNotes = String(shiftData.notes || '').trim().replace(/[<>&]/g, (c: string) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string));

  const dateStr = formatFullDate(shiftData.closedAt || shiftData.closed_at || shiftData.openedAt || shiftData.opened_at || new Date().toISOString());
  const reportTitle = options.isReportX ? 'CORTE PARCIAL (REPORTE X)' : 'CIERRE DE CAJA (REPORTE Z)';

  return `
    <div class="ticket" style="width: ${widthCss}; max-width: ${widthCss};">
      <div class="text-center">
        <p class="font-bold" style="font-size: 10px; letter-spacing: 0.2px;">${biz.name}</p>
        <p class="font-bold" style="font-size: 9.5px;">${biz.slogan.toUpperCase()}</p>
        <p style="font-size: 7.5px;">${[biz.nit ? 'NIT: ' + biz.nit : '', biz.address].filter(Boolean).join(' • ')}</p>
        <p class="font-bold" style="font-size: 8.5px; margin-top: 2px; border: 1px solid #000; padding: 1px 3px; display: inline-block;">
          ${reportTitle}
        </p>
      </div>

      <div class="divider"></div>

      <div style="font-size: 8px;">
        <div class="row"><span><strong>Turno ID:</strong> #${shiftId}</span><span style="white-space: nowrap;">${dateStr}</span></div>
        <div class="row"><span><strong>Cajero:</strong> ${cashier}</span><span><strong>Pedidos:</strong> ${totalOrders}</span></div>
      </div>

      <div class="divider"></div>

      <div style="font-size: 8.5px;">
        <p class="font-bold" style="font-size: 8px; text-decoration: underline; margin-bottom: 2px;">VENTAS POR MEDIO DE PAGO:</p>
        <div class="row"><span>Ventas Efectivo:</span><span class="font-bold" style="white-space: nowrap;">+${formatPrice(cash)}</span></div>
        <div class="row font-bold"><span>Total Datáfono (Tarjetas):</span><span style="white-space: nowrap;">${formatPrice(debit + credit)}</span></div>
        <div class="row" style="font-size: 7.5px; color: #333; padding-left: 6px;"><span>↳ Débito: ${formatPrice(debit)} | Crédito: ${formatPrice(credit)}</span></div>
        <div class="row"><span>Ventas QR / Nequi:</span><span style="white-space: nowrap;">${formatPrice(transfer)}</span></div>
        ${(shiftData.platformSales || 0) > 0 ? `<div class="row"><span>Plataformas (Rappi/DiDi):</span><span style="white-space: nowrap;">${formatPrice(shiftData.platformSales)}</span></div>` : ''}
        ${(shiftData.pendingSales || 0) > 0 ? `<div class="row"><span>Por cobrar (crédito / sin pagar):</span><span style="white-space: nowrap;">${formatPrice(shiftData.pendingSales)}</span></div>` : ''}
        <div class="row font-bold" style="font-size: 9.5px; margin-top: 3px; border-top: 1px solid #000; padding-top: 2px;">
          <span>TOTAL VENTAS:</span>
          <span style="white-space: nowrap;">${formatPrice(totalSales)}</span>
        </div>
      </div>

      <div class="dashed"></div>

      <div style="font-size: 8.5px;">
        <p class="font-bold" style="font-size: 8px; text-decoration: underline; margin-bottom: 2px;">ARQUEO Y CUADRE DE GAVETA:</p>
        <div class="row"><span>Base Inicial en Caja:</span><span style="white-space: nowrap;">${formatPrice(initial)}</span></div>
        <div class="row"><span>+ Efectivo por Ventas:</span><span style="white-space: nowrap;">${formatPrice(cash)}</span></div>
        ${shiftData.tips && shiftData.tips.cash > 0 ? `<div class="row"><span>+ Propinas en efectivo:</span><span style="white-space: nowrap;">${formatPrice(shiftData.tips.cash)}</span></div>` : ''}
        ${shiftData.totalDeposits > 0 ? `<div class="row"><span>+ Ingresos de efectivo:</span><span style="white-space: nowrap;">${formatPrice(shiftData.totalDeposits)}</span></div>` : ''}
        ${withdrawals > 0 ? `<div class="row font-bold" style="color: #000;"><span>- Retiros / Gastos:</span><span style="white-space: nowrap;">-${formatPrice(withdrawals)}</span></div>` : ''}
        ${shiftData.changeReturned > 0 ? `<div class="row font-bold" style="color: #000;"><span>- Vueltos de transferencias:</span><span style="white-space: nowrap;">-${formatPrice(shiftData.changeReturned)}</span></div>` : ''}
        <div class="row font-bold" style="font-size: 8.5px; border-top: 1px dashed #666; padding-top: 2px;">
          <span>= Efectivo Esperado:</span>
          <span style="white-space: nowrap;">${formatPrice(expected)}</span>
        </div>
        <div class="row font-bold" style="font-size: 8.5px;">
          <span>= Efectivo Contado:</span>
          <span style="white-space: nowrap;">${formatPrice(actual)}</span>
        </div>
        <div class="row font-bold" style="font-size: 9px; margin-top: 2px; border-top: 1px solid #000; padding-top: 2px;">
          <span>DIFERENCIA CAJA:</span>
          <span style="white-space: nowrap;">${diff === 0 ? 'Exacto ($0)' : diff > 0 ? '+' + formatPrice(diff) + ' (Sobrante)' : formatPrice(diff) + ' (Faltante)'}</span>
        </div>
        ${shiftData.totalTips > 0 ? `<div class="row" style="margin-top: 3px;"><span>PROPINAS DEL TURNO:</span><span style="white-space: nowrap;">${formatPrice(shiftData.totalTips)}</span></div>` : ''}
        ${shiftData.countedDetail && shiftData.expectedByMethod ? `<div style="margin-top: 4px; border-top: 1px dashed #666; padding-top: 2px;"><p class="font-bold" style="font-size: 8px;">ARQUEO POR MEDIO (SISTEMA / CONTADO):</p>${[['cash', 'Efectivo'], ['transfer', 'Transferencias'], ['card', 'Datáfono']].map(([k, l]) => { const e = shiftData.expectedByMethod[k] || 0; const c = shiftData.countedDetail[k] ?? e; const d = c - e; return `<div class="row"><span>${l}: ${formatPrice(e)} / ${formatPrice(c)}</span><span style="white-space: nowrap;">${d === 0 ? 'OK' : (d > 0 ? '+' : '') + formatPrice(d)}</span></div>`; }).join('')}</div>` : ''}
        ${closingNotes ? `<div style="margin-top: 4px; padding: 3px 4px; border: 1px dashed #666; font-size: 7.5px; text-align: left; white-space: normal;"><b>OBSERVACIONES DEL CIERRE:</b><br/>${closingNotes}</div>` : ''}
      </div>

      <div class="divider"></div>

      <div style="margin-top: 6px; padding-top: 2px; text-align: center; font-size: 7.5px;">
        <div style="border-bottom: 1px solid #000; width: 60%; margin: 12px auto 3px auto;"></div>
        <p>Firma Cajero / Responsable</p>
        <p style="margin-top: 2px; font-size: 7px; color: #444;">${biz.name} POS • Sistema de Facturación</p>
      </div>
    </div>
  `;
}
