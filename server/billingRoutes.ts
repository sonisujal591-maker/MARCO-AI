import { Router, type Request, type Response } from 'express';
import {
  adminCouponSchema,
  adminCreditAdjustSchema,
  adminCreditRateSchema,
  adminGstSettingsSchema,
  adminPaymentSettingsSchema,
  adminPlanUpsertSchema,
  adminRefundSchema,
  createRazorpayOrderSchema,
  reportPaymentFailureSchema,
  validateCouponSchema,
  verifyRazorpayPaymentSchema,
} from '../shared/schemas';
import { ProviderFriendlyError } from './adapters/types';
import { type AuthenticatedRequest, getUserBillingStatus, isVerifiedOwnerUser, recordAudit, requireAuth } from './auth';
import {
  cancelUserSubscription,
  createRazorpayCheckoutOrder,
  deleteCoupon,
  getAdminBillingOverview,
  getPublicPricingOverview,
  issueAdminRefund,
  listCoupons,
  listPlans,
  listUserPaymentsAndInvoices,
  processRazorpayWebhookEvent,
  recordPaymentFailure,
  upsertAdminCreditRate,
  upsertAdminPlan,
  upsertCoupon,
  validateCouponAndComputeOrderTotals,
  verifyAndCaptureRazorpayPayment,
} from './billingService';
import {
  adjustUserCreditsAdmin,
  getCreditWallet,
  listModelCreditRates,
  listUserCreditTransactions,
} from './creditService';
import { generateInvoicePdfBuffer, getGstSettings, updateGstSettings } from './invoiceService';
import {
  getPaymentSettingsAdminView,
  savePaymentSettings,
  testRazorpayConnectionApi,
} from './razorpayService';

function requireAdminRole(req: AuthenticatedRequest, res: Response): boolean {
  if (!req.authUser || !isVerifiedOwnerUser(req.authUser)) {
    res.status(403).json({
      error: 'Owner Admin access required. Only the verified owner account can access this area.',
      code: 'ADMIN_REQUIRED',
    });
    return false;
  }
  return true;
}

export function createBillingRouter(): Router {
  const router = Router();

  /* ---------------------------- Public Pricing ----------------------------- */

  router.get('/pricing/public', (_req: Request, res: Response) => {
    try {
      return res.json({ ok: true, ...getPublicPricingOverview() });
    } catch {
      return res.status(500).json({ error: 'Unable to load pricing plans.', code: 'PRICING_ERROR' });
    }
  });

  /* --------------------------- Authenticated User -------------------------- */

  router.post('/billing/validate-coupon', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = validateCouponSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid coupon payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const result = validateCouponAndComputeOrderTotals({
        userId: req.authUser!.id,
        planId: parsed.data.planId,
        billingCycle: parsed.data.billingCycle,
        couponCode: parsed.data.code,
      });
      return res.json({
        ok: result.valid,
        valid: result.valid,
        code: result.code,
        discountType: result.discountType,
        discountValue: result.discountValue,
        subtotalPaise: result.subtotalPaise,
        discountPaise: result.discountPaise,
        taxablePaise: result.taxablePaise,
        gstRatePct: result.gstRatePct,
        gstPaise: result.gstPaise,
        totalPaise: result.totalPaise,
        reason: result.reason,
      });
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      const code = err instanceof ProviderFriendlyError ? err.code : 'COUPON_ERROR';
      return res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to validate coupon.',
        code,
      });
    }
  });

  router.post('/billing/razorpay/order', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = createRazorpayOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid checkout order payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    try {
      const user = req.authUser!;
      const checkout = await createRazorpayCheckoutOrder({
        userId: user.id,
        userEmail: user.email,
        userName: user.name || null,
        userPhone: user.phoneNumber || null,
        planId: parsed.data.planId,
        billingCycle: parsed.data.billingCycle,
        couponCode: parsed.data.couponCode,
        recurringConsent: parsed.data.recurringConsent,
        customerGstin: parsed.data.customerGstin,
        customerState: parsed.data.customerState,
      });
      return res.json({ ok: true, checkout });
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 500;
      const code = err instanceof ProviderFriendlyError ? err.code : 'ORDER_CREATE_FAILED';
      return res.status(status).json({
        error: err instanceof Error ? err.message : 'Could not initiate Razorpay order.',
        code,
      });
    }
  });

  router.post('/billing/razorpay/verify', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = verifyRazorpayPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid verification payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    try {
      const result = await verifyAndCaptureRazorpayPayment({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        orderId: parsed.data.orderId,
        razorpayOrderId: parsed.data.razorpay_order_id,
        razorpaySubscriptionId: parsed.data.razorpay_subscription_id,
        razorpayPaymentId: parsed.data.razorpay_payment_id,
        razorpaySignature: parsed.data.razorpay_signature,
        customerGstin: parsed.data.customerGstin,
        customerState: parsed.data.customerState,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      const code = err instanceof ProviderFriendlyError ? err.code : 'VERIFY_FAILED';
      return res.status(status).json({
        error: err instanceof Error ? err.message : 'Payment verification failed.',
        code,
      });
    }
  });

  router.post('/billing/razorpay/fail', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = reportPaymentFailureSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid failure report.',
        code: 'VALIDATION_ERROR',
      });
    }
    recordPaymentFailure({
      orderId: parsed.data.orderId,
      userId: req.authUser!.id,
      razorpayPaymentId: parsed.data.razorpay_payment_id,
      reason: parsed.data.reason,
    });
    return res.json({ ok: true, billing: getUserBillingStatus(req.authUser!.id) });
  });

  router.post('/billing/subscription/cancel', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const immediate = Boolean((req.body as { immediate?: boolean } | undefined)?.immediate);
    const billing = await cancelUserSubscription({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      immediate,
    });
    return res.json({ ok: true, billing });
  });

  router.get('/billing/dashboard', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.authUser!.id;
    const billing = getUserBillingStatus(userId);
    const wallet = getCreditWallet(userId);
    const creditTransactions = listUserCreditTransactions(userId, 50);
    const { payments, invoices } = listUserPaymentsAndInvoices(userId);
    return res.json({
      ok: true,
      billing,
      wallet,
      creditTransactions,
      payments,
      invoices,
    });
  });

  router.get('/billing/invoices/:invoiceId/pdf', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pdf = await generateInvoicePdfBuffer(req.params.invoiceId);
    if (!pdf) {
      return res.status(404).json({ error: 'Invoice not found.', code: 'NOT_FOUND' });
    }
    if (pdf.userId !== req.authUser!.id && !isVerifiedOwnerUser(req.authUser)) {
      return res.status(403).json({ error: 'Access denied to this invoice.', code: 'FORBIDDEN' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pdf.invoiceNumber}.pdf"`);
    return res.send(pdf.buffer);
  });

  /* --------------------------- Razorpay Webhooks --------------------------- */

  router.post('/webhooks/razorpay', (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || JSON.stringify(req.body || {});
    const sig = req.headers['x-razorpay-signature'] as string | undefined;
    const eventIdHeader = req.headers['x-razorpay-event-id'] as string | undefined;

    try {
      const result = processRazorpayWebhookEvent({
        rawBody,
        signatureHeader: sig,
        eventIdHeader,
      });
      return res.json(result);
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      const code = err instanceof ProviderFriendlyError ? err.code : 'WEBHOOK_ERROR';
      return res.status(status).json({
        error: err instanceof Error ? err.message : 'Webhook rejected.',
        code,
      });
    }
  });

  /* ----------------------- Admin Pricing & Payments ------------------------ */

  router.get('/admin/billing/overview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    return res.json({
      ok: true,
      plans: listPlans(true),
      creditRates: listModelCreditRates(),
      coupons: listCoupons(),
      paymentSettings: getPaymentSettingsAdminView(),
      gstSettings: getGstSettings(),
      overview: getAdminBillingOverview(),
    });
  });

  router.put('/admin/billing/plans', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminPlanUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid plan payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const plan = upsertAdminPlan(parsed.data);
    recordAudit({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin_update_plan',
      details: `Updated plan ${plan.id} (monthly ${plan.monthlyPriceInrPaise}p, ${plan.monthlyCredits} credits).`,
    });
    return res.json({ ok: true, plan });
  });

  router.put('/admin/billing/credit-rates', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminCreditRateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid credit rate payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const creditRates = upsertAdminCreditRate(parsed.data);
    recordAudit({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin_update_credit_rate',
      details: `Updated credit rate ${parsed.data.id} (${parsed.data.creditsPerUnit} credits).`,
    });
    return res.json({ ok: true, creditRates });
  });

  router.post('/admin/billing/coupons', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminCouponSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid coupon payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const coupon = upsertCoupon(parsed.data);
      recordAudit({
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'admin_upsert_coupon',
        details: `Saved coupon ${coupon.code} (${coupon.discountType} ${coupon.discountValue}).`,
      });
      return res.json({ ok: true, coupon });
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      return res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to save coupon.',
        code: 'COUPON_SAVE_FAILED',
      });
    }
  });

  router.delete('/admin/billing/coupons/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const removed = deleteCoupon(req.params.id);
    return res.json({ ok: true, removed });
  });

  router.put('/admin/billing/payment-settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminPaymentSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid payment settings.',
        code: 'VALIDATION_ERROR',
      });
    }
    const paymentSettings = savePaymentSettings(parsed.data);
    recordAudit({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin_update_payment_settings',
      details: `Updated Razorpay settings (mode=${paymentSettings.mode}, keyId=${paymentSettings.razorpayKeyId ? 'set' : 'empty'}).`,
    });
    return res.json({ ok: true, paymentSettings });
  });

  router.post('/admin/billing/razorpay/test', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    try {
      const report = await testRazorpayConnectionApi();
      return res.status(report.ok ? 200 : 400).json(report);
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      return res.status(status).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Razorpay test failed.',
      });
    }
  });

  router.put('/admin/billing/gst-settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminGstSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid GST settings.',
        code: 'VALIDATION_ERROR',
      });
    }
    const gstSettings = updateGstSettings(parsed.data);
    return res.json({ ok: true, gstSettings });
  });

  router.post('/admin/billing/payments/:id/refund', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminRefundSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid refund payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const result = await issueAdminRefund({
        paymentId: req.params.id,
        reason: parsed.data.reason,
        revokePlan: parsed.data.revokePlan,
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      const status = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      return res.status(status).json({
        error: err instanceof Error ? err.message : 'Refund failed.',
        code: 'REFUND_FAILED',
      });
    }
  });

  router.post('/admin/billing/credits/adjust', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!requireAdminRole(req, res)) return;
    const parsed = adminCreditAdjustSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid credit adjustment.',
        code: 'VALIDATION_ERROR',
      });
    }
    const wallet = adjustUserCreditsAdmin({
      userId: parsed.data.userId,
      delta: parsed.data.delta,
      reason: parsed.data.reason,
      actorEmail: req.authUser!.email,
    });
    return res.json({ ok: true, wallet });
  });

  return router;
}
