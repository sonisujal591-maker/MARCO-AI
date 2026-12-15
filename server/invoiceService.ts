import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import PDFDocument from 'pdfkit';
import { formatInrFromPaise } from '../shared/plans';
import type { GstSettingsRecord, InvoiceRecord } from '../shared/types';
import { getMarcoDb } from './db';

interface DbGstSettingsRow {
  id: string;
  business_name: string;
  business_address: string;
  gstin: string;
  state_code: string;
  gst_rate_pct: number;
  invoice_prefix: string;
  next_sequence: number;
  updated_at: string;
}

export function getGstSettings(): GstSettingsRecord {
  const db = getMarcoDb();
  const row = db.prepare('SELECT * FROM gst_settings WHERE id = ?').get('default') as
    | DbGstSettingsRow
    | undefined;
  if (!row) {
    return {
      businessName: 'MARCO AI Studio',
      businessAddress: 'Ahmedabad, Gujarat, India',
      gstin: '24AABCM0000A1Z5',
      stateCode: '24',
      gstRatePct: 18,
      invoicePrefix: 'MARCO-INV',
      nextSequence: 1001,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    businessName: row.business_name,
    businessAddress: row.business_address,
    gstin: row.gstin,
    stateCode: row.state_code,
    gstRatePct: row.gst_rate_pct,
    invoicePrefix: row.invoice_prefix,
    nextSequence: row.next_sequence,
    updatedAt: row.updated_at,
  };
}

export function updateGstSettings(input: {
  businessName: string;
  businessAddress: string;
  gstin: string;
  stateCode: string;
  gstRatePct: number;
  invoicePrefix: string;
}): GstSettingsRecord {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE gst_settings
     SET business_name = ?, business_address = ?, gstin = ?, state_code = ?,
         gst_rate_pct = ?, invoice_prefix = ?, updated_at = ?
     WHERE id = 'default'`
  ).run(
    input.businessName,
    input.businessAddress,
    input.gstin,
    input.stateCode,
    input.gstRatePct,
    input.invoicePrefix,
    nowIso
  );
  return getGstSettings();
}

export function computeGstAmounts(opts: {
  taxablePaise: number;
  gstRatePct: number;
  customerState?: string | null;
  customerGstin?: string | null;
  businessStateCode: string;
}): {
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
} {
  const gstPaise = Math.round((opts.taxablePaise * opts.gstRatePct) / 100);
  const custGstinPrefix = opts.customerGstin?.trim().slice(0, 2);
  const custState = (opts.customerState || '').trim().toLowerCase();
  const isIntraState =
    !custState && !custGstinPrefix
      ? true
      : custGstinPrefix
      ? custGstinPrefix === opts.businessStateCode
      : custState === 'gujarat' || custState === opts.businessStateCode;

  if (isIntraState) {
    const cgstPaise = Math.floor(gstPaise / 2);
    const sgstPaise = gstPaise - cgstPaise;
    return {
      gstPaise,
      cgstPaise,
      sgstPaise,
      igstPaise: 0,
      totalPaise: opts.taxablePaise + gstPaise,
    };
  }

  return {
    gstPaise,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: gstPaise,
    totalPaise: opts.taxablePaise + gstPaise,
  };
}

export function createInvoiceForPaymentTx(
  db: Database.Database,
  opts: {
    paymentId: string;
    orderId: string;
    userId: string;
    customerName: string;
    customerEmail: string;
    customerGstin?: string | null;
    customerState?: string | null;
    planName: string;
    billingCycle: string;
    subtotalPaise: number;
    discountPaise: number;
    taxablePaise: number;
    gstRatePct: number;
    totalPaise: number;
    currency: string;
  }
): InvoiceRecord {
  const existing = db
    .prepare('SELECT * FROM invoices WHERE payment_id = ?')
    .get(opts.paymentId) as
    | {
        id: string;
        invoice_number: string;
        payment_id: string;
        order_id: string;
        user_id: string;
        customer_name: string;
        customer_email: string;
        customer_gstin: string | null;
        customer_state: string | null;
        plan_name: string;
        billing_cycle: string;
        subtotal_paise: number;
        discount_paise: number;
        taxable_paise: number;
        cgst_paise: number;
        sgst_paise: number;
        igst_paise: number;
        total_paise: number;
        currency: string;
        issued_at: string;
      }
    | undefined;

  if (existing) {
    return {
      id: existing.id,
      invoiceNumber: existing.invoice_number,
      paymentId: existing.payment_id,
      orderId: existing.order_id,
      userId: existing.user_id,
      customerName: existing.customer_name,
      customerEmail: existing.customer_email,
      customerGstin: existing.customer_gstin,
      customerState: existing.customer_state,
      planName: existing.plan_name,
      billingCycle: existing.billing_cycle,
      subtotalPaise: existing.subtotal_paise,
      discountPaise: existing.discount_paise,
      taxablePaise: existing.taxable_paise,
      cgstPaise: existing.cgst_paise,
      sgstPaise: existing.sgst_paise,
      igstPaise: existing.igst_paise,
      totalPaise: existing.total_paise,
      currency: existing.currency,
      issuedAt: existing.issued_at,
    };
  }

  const gstCfg = getGstSettings();
  const seq = gstCfg.nextSequence;
  db.prepare("UPDATE gst_settings SET next_sequence = next_sequence + 1 WHERE id = 'default'").run();

  const invoiceId = `inv-${crypto.randomUUID()}`;
  const invoiceNumber = `${gstCfg.invoicePrefix}-${seq}`;
  const nowIso = new Date().toISOString();
  const breakdown = computeGstAmounts({
    taxablePaise: opts.taxablePaise,
    gstRatePct: opts.gstRatePct,
    customerState: opts.customerState,
    customerGstin: opts.customerGstin,
    businessStateCode: gstCfg.stateCode,
  });

  db.prepare(
    `INSERT INTO invoices (
      id, invoice_number, payment_id, order_id, user_id, customer_name, customer_email,
      customer_gstin, customer_state, plan_name, billing_cycle, subtotal_paise, discount_paise,
      taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, currency, business_snapshot_json, issued_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    invoiceId,
    invoiceNumber,
    opts.paymentId,
    opts.orderId,
    opts.userId,
    opts.customerName,
    opts.customerEmail,
    opts.customerGstin || null,
    opts.customerState || null,
    opts.planName,
    opts.billingCycle,
    opts.subtotalPaise,
    opts.discountPaise,
    opts.taxablePaise,
    breakdown.cgstPaise,
    breakdown.sgstPaise,
    breakdown.igstPaise,
    opts.totalPaise,
    opts.currency,
    JSON.stringify(gstCfg),
    nowIso
  );

  return {
    id: invoiceId,
    invoiceNumber,
    paymentId: opts.paymentId,
    orderId: opts.orderId,
    userId: opts.userId,
    customerName: opts.customerName,
    customerEmail: opts.customerEmail,
    customerGstin: opts.customerGstin || null,
    customerState: opts.customerState || null,
    planName: opts.planName,
    billingCycle: opts.billingCycle,
    subtotalPaise: opts.subtotalPaise,
    discountPaise: opts.discountPaise,
    taxablePaise: opts.taxablePaise,
    cgstPaise: breakdown.cgstPaise,
    sgstPaise: breakdown.sgstPaise,
    igstPaise: breakdown.igstPaise,
    totalPaise: opts.totalPaise,
    currency: opts.currency,
    issuedAt: nowIso,
  };
}

export async function generateInvoicePdfBuffer(invoiceId: string): Promise<{
  buffer: Buffer;
  invoiceNumber: string;
  userId: string;
} | null> {
  const db = getMarcoDb();
  const inv = db
    .prepare(
      `SELECT i.*, p.razorpay_payment_id, p.method
       FROM invoices i
       JOIN payments p ON p.id = i.payment_id
       WHERE i.id = ? OR i.invoice_number = ?`
    )
    .get(invoiceId, invoiceId) as
    | {
        id: string;
        invoice_number: string;
        payment_id: string;
        order_id: string;
        user_id: string;
        customer_name: string;
        customer_email: string;
        customer_gstin: string | null;
        customer_state: string | null;
        plan_name: string;
        billing_cycle: string;
        subtotal_paise: number;
        discount_paise: number;
        taxable_paise: number;
        cgst_paise: number;
        sgst_paise: number;
        igst_paise: number;
        total_paise: number;
        currency: string;
        business_snapshot_json: string;
        issued_at: string;
        razorpay_payment_id: string | null;
        method: string | null;
      }
    | undefined;

  if (!inv) return null;

  let business = getGstSettings();
  try {
    business = JSON.parse(inv.business_snapshot_json) as GstSettingsRecord;
  } catch {
    // fallback to current GST settings
  }

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fontSize(20).fillColor('#111827').text(business.businessName || 'MARCO AI Studio', 48, 48);
    doc
      .fontSize(9.5)
      .fillColor('#4B5563')
      .text(business.businessAddress || 'Ahmedabad, Gujarat, India', 48, 74)
      .text(`GSTIN: ${business.gstin || 'N/A'} | State Code: ${business.stateCode || '24'}`, 48, 88);

    doc.fontSize(16).fillColor('#E8805A').text('TAX INVOICE', 360, 48, { align: 'right' });
    doc
      .fontSize(9.5)
      .fillColor('#374151')
      .text(`Invoice No: ${inv.invoice_number}`, 330, 72, { align: 'right' })
      .text(`Date: ${new Date(inv.issued_at).toLocaleDateString('en-IN')}`, 330, 86, {
        align: 'right',
      })
      .text(`Order Ref: ${inv.order_id}`, 330, 100, { align: 'right' });

    doc.moveTo(48, 126).lineTo(547, 126).strokeColor('#E5E7EB').stroke();

    // Billed To
    doc.fontSize(10).fillColor('#111827').text('Billed To:', 48, 142);
    doc
      .fontSize(10)
      .fillColor('#374151')
      .text(inv.customer_name || inv.customer_email, 48, 158)
      .text(inv.customer_email, 48, 173);
    if (inv.customer_gstin) {
      doc.text(`Customer GSTIN: ${inv.customer_gstin}`, 48, 188);
    }
    if (inv.customer_state) {
      doc.text(`Place of Supply: ${inv.customer_state}`, 48, 203);
    }

    doc.fontSize(10).fillColor('#111827').text('Payment Reference:', 330, 142, { align: 'right' });
    doc
      .fontSize(9.5)
      .fillColor('#374151')
      .text(`Razorpay ID: ${inv.razorpay_payment_id || inv.payment_id}`, 300, 158, {
        align: 'right',
      })
      .text(`Method: ${(inv.method || 'Razorpay').toUpperCase()}`, 300, 173, { align: 'right' });

    // Table Header
    const tableTop = 236;
    doc.rect(48, tableTop, 499, 24).fill('#F3F4F6');
    doc
      .fontSize(9.5)
      .fillColor('#111827')
      .text('Description (SAC 998314)', 58, tableTop + 7)
      .text('Cycle', 290, tableTop + 7)
      .text('Taxable (INR)', 440, tableTop + 7, { width: 98, align: 'right' });

    // Row
    const rowTop = tableTop + 34;
    doc
      .fontSize(10)
      .fillColor('#1F2937')
      .text(`MARCO AI — ${inv.plan_name} Subscription`, 58, rowTop)
      .text(inv.billing_cycle.toUpperCase(), 290, rowTop)
      .text(formatInrFromPaise(inv.subtotal_paise), 440, rowTop, { width: 98, align: 'right' });

    let y = rowTop + 28;
    if (inv.discount_paise > 0) {
      doc
        .fontSize(9.5)
        .fillColor('#059669')
        .text('Coupon / Promo Discount', 290, y)
        .text(`-${formatInrFromPaise(inv.discount_paise)}`, 440, y, {
          width: 98,
          align: 'right',
        });
      y += 20;
    }

    doc.moveTo(280, y + 6).lineTo(547, y + 6).strokeColor('#E5E7EB').stroke();
    y += 18;

    const addSummaryLine = (label: string, value: string, bold = false) => {
      doc
        .fontSize(bold ? 11 : 9.5)
        .fillColor(bold ? '#111827' : '#374151')
        .text(label, 290, y)
        .text(value, 440, y, { width: 98, align: 'right' });
      y += bold ? 24 : 18;
    };

    addSummaryLine('Taxable Value', formatInrFromPaise(inv.taxable_paise));
    if (inv.cgst_paise > 0 || inv.sgst_paise > 0) {
      addSummaryLine('CGST (9%)', formatInrFromPaise(inv.cgst_paise));
      addSummaryLine('SGST (9%)', formatInrFromPaise(inv.sgst_paise));
    }
    if (inv.igst_paise > 0) {
      addSummaryLine('IGST (18%)', formatInrFromPaise(inv.igst_paise));
    }
    doc.moveTo(280, y).lineTo(547, y).strokeColor('#111827').stroke();
    y += 10;
    addSummaryLine('Total Paid (INR)', formatInrFromPaise(inv.total_paise), true);

    doc
      .fontSize(8.5)
      .fillColor('#6B7280')
      .text(
        'This is a computer-generated GST tax invoice for digital AI SaaS services rendered by MARCO AI.',
        48,
        740,
        { align: 'center', width: 499 }
      );

    doc.end();
  });

  return {
    buffer,
    invoiceNumber: inv.invoice_number,
    userId: inv.user_id,
  };
}
