import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { UNIVERSAL_PROVIDERS } from '../shared/modelClassifier';
import { getPlanAmountCents } from '../shared/plans';
import {
  adminCentralAiConfigSchema,
  adminConnectProviderSchema,
  adminModelUpdateSchema,
  conversationSaveSchema,
  integrationKeySchema,
  projectSaveSchema,
  promptSaveSchema,
  providerTestSchema,
  settingsSchema,
} from '../shared/schemas';
import type {
  Conversation,
  MarcoSettings,
  PaymentTransactionRecord,
  Project,
  PromptTemplate,
} from '../shared/types';
import { ProviderFriendlyError } from './adapters/types';
import {
  type AuthenticatedRequest,
  getConfiguredOwnerUserId,
  getSystemOwnerConfig,
  getUserBillingStatus,
  isVerifiedOwnerUser,
  recordAudit,
  requireAdmin,
  requireAuth,
} from './auth';
import {
  getCentralAiAdminConfig,
  saveCentralAiAdminConfig,
  testCentralGatewayModels,
} from './centralAiService';
import { getMarcoDb } from './db';
import { logInfo } from './logger';
import {
  connectAndVerifyProvider,
  disconnectConnectedProvider,
  listCatalogModelsForUser,
  listConnectedProvidersForUser,
  pauseConnectedProvider,
  reverifyConnectedProvider,
  testProviderEndToEnd,
  updateCatalogModel,
} from './providerRegistry';

const upgradePlanSchema = z.object({
  billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
  paymentMethod: z.enum(['card', 'upi', 'netbanking', 'wallet', 'stripe_checkout']).default('card'),
  paymentDetailsMasked: z.string().trim().max(120).optional(),
});

export function createWorkspaceRouter(): Router {
  const router = Router();

  /* --------------------------- Conversations ------------------------------- */

  router.get('/conversations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const rows = db
      .prepare(
        `SELECT id, title, pinned, project_id, system_prompt, provider_id, model_id, share_id, messages_json, created_at, updated_at
         FROM conversations
         WHERE user_id = ?
         ORDER BY pinned DESC, updated_at DESC`
      )
      .all(req.authUser!.id) as Array<{
      id: string;
      title: string;
      pinned: number;
      project_id: string | null;
      system_prompt: string | null;
      provider_id: Conversation['providerId'];
      model_id: string;
      share_id: string | null;
      messages_json: string;
      created_at: string;
      updated_at: string;
    }>;

    const conversations: Conversation[] = rows.map((r) => ({
      id: r.id,
      title: r.title,
      pinned: Boolean(r.pinned),
      projectId: r.project_id,
      systemPrompt: r.system_prompt || undefined,
      providerId: r.provider_id,
      modelId: r.model_id,
      shareId: r.share_id,
      messages: JSON.parse(r.messages_json) as Conversation['messages'],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    return res.json({ conversations });
  });

  router.put('/conversations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = conversationSaveSchema.safeParse({
      ...req.body,
      id: req.params.id,
    });
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid conversation payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const db = getMarcoDb();
    const userId = req.authUser!.id;
    const existing = db
      .prepare('SELECT user_id FROM conversations WHERE id = ?')
      .get(parsed.data.id) as { user_id: string } | undefined;

    if (existing && existing.user_id !== userId) {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }

    const conv = parsed.data;
    db.prepare(
      `INSERT INTO conversations (
        id, user_id, title, pinned, project_id, system_prompt, provider_id, model_id, share_id, messages_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        pinned = excluded.pinned,
        project_id = excluded.project_id,
        system_prompt = excluded.system_prompt,
        provider_id = excluded.provider_id,
        model_id = excluded.model_id,
        share_id = excluded.share_id,
        messages_json = excluded.messages_json,
        updated_at = excluded.updated_at`
    ).run(
      conv.id,
      userId,
      conv.title,
      conv.pinned ? 1 : 0,
      conv.projectId || null,
      conv.systemPrompt || null,
      conv.providerId,
      conv.modelId,
      conv.shareId || null,
      JSON.stringify(conv.messages),
      conv.createdAt,
      conv.updatedAt
    );

    return res.json({ ok: true });
  });

  router.delete('/conversations/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    db.prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.authUser!.id
    );
    return res.json({ ok: true });
  });

  /* ------------------------------ Projects --------------------------------- */

  router.get('/projects', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const rows = db
      .prepare(
        `SELECT id, name, custom_instruction, files_json, created_at, updated_at
         FROM projects
         WHERE user_id = ?
         ORDER BY updated_at DESC`
      )
      .all(req.authUser!.id) as Array<{
      id: string;
      name: string;
      custom_instruction: string;
      files_json: string;
      created_at: string;
      updated_at: string;
    }>;

    const projects: Project[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      customInstruction: r.custom_instruction,
      files: JSON.parse(r.files_json) as Project['files'],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    return res.json({ projects });
  });

  router.put('/projects/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = projectSaveSchema.safeParse({
      ...req.body,
      id: req.params.id,
    });
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid project payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const db = getMarcoDb();
    const userId = req.authUser!.id;
    const existing = db
      .prepare('SELECT user_id FROM projects WHERE id = ?')
      .get(parsed.data.id) as { user_id: string } | undefined;

    if (existing && existing.user_id !== userId) {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }

    const proj = parsed.data;
    db.prepare(
      `INSERT INTO projects (
        id, user_id, name, custom_instruction, files_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        custom_instruction = excluded.custom_instruction,
        files_json = excluded.files_json,
        updated_at = excluded.updated_at`
    ).run(
      proj.id,
      userId,
      proj.name,
      proj.customInstruction,
      JSON.stringify(proj.files),
      proj.createdAt,
      proj.updatedAt
    );

    return res.json({ ok: true });
  });

  router.delete('/projects/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.authUser!.id
    );
    return res.json({ ok: true });
  });

  /* ------------------------------ Prompts ---------------------------------- */

  router.get('/prompts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const rows = db
      .prepare(
        `SELECT id, title, tag, content, created_at
         FROM prompts
         WHERE user_id = ?
         ORDER BY created_at DESC`
      )
      .all(req.authUser!.id) as Array<{
      id: string;
      title: string;
      tag: string;
      content: string;
      created_at: string;
    }>;

    const prompts: PromptTemplate[] = rows.map((r) => ({
      id: r.id,
      title: r.title,
      tag: r.tag,
      content: r.content,
      createdAt: r.created_at,
    }));
    return res.json({ prompts });
  });

  router.put('/prompts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = promptSaveSchema.safeParse({
      ...req.body,
      id: req.params.id,
    });
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid prompt payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const db = getMarcoDb();
    const userId = req.authUser!.id;
    const existing = db
      .prepare('SELECT user_id FROM prompts WHERE id = ?')
      .get(parsed.data.id) as { user_id: string } | undefined;

    if (existing && existing.user_id !== userId) {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }

    const item = parsed.data;
    db.prepare(
      `INSERT INTO prompts (id, user_id, title, tag, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         tag = excluded.tag,
         content = excluded.content`
    ).run(item.id, userId, item.title, item.tag, item.content, item.createdAt);

    return res.json({ ok: true });
  });

  router.delete('/prompts/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    db.prepare('DELETE FROM prompts WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.authUser!.id
    );
    return res.json({ ok: true });
  });

  /* --------------------------- User Settings ------------------------------- */

  router.get('/user/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const row = db
      .prepare('SELECT settings_json FROM user_settings WHERE user_id = ?')
      .get(req.authUser!.id) as { settings_json: string } | undefined;

    if (!row) {
      return res.json({ settings: null });
    }
    try {
      return res.json({ settings: JSON.parse(row.settings_json) as MarcoSettings });
    } catch {
      return res.json({ settings: null });
    }
  });

  router.put('/user/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid settings payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const db = getMarcoDb();
    db.prepare(
      `INSERT INTO user_settings (user_id, settings_json) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json`
    ).run(req.authUser!.id, JSON.stringify(parsed.data));

    return res.json({ ok: true, settings: parsed.data });
  });

  /* ------------------------------- Billing --------------------------------- */

  router.get('/billing/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    return res.json({ billing: getUserBillingStatus(req.authUser!.id) });
  });

  router.get('/billing/transactions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const rows = db
      .prepare(
        `SELECT id, user_id, order_id, plan, billing_cycle, amount_cents, currency, gateway,
                payment_method, payment_details_masked, status, receipt_number, failure_reason,
                created_at, completed_at
         FROM payment_transactions
         WHERE user_id = ?
         ORDER BY created_at DESC`
      )
      .all(req.authUser!.id) as Array<{
      id: string;
      user_id: string;
      order_id: string;
      plan: PaymentTransactionRecord['plan'];
      billing_cycle: 'monthly' | 'yearly';
      amount_cents: number;
      currency: string;
      gateway: PaymentTransactionRecord['gateway'];
      payment_method: PaymentTransactionRecord['paymentMethod'];
      payment_details_masked: string | null;
      status: PaymentTransactionRecord['status'];
      receipt_number: string | null;
      failure_reason: string | null;
      created_at: string;
      completed_at: string | null;
    }>;

    const transactions: PaymentTransactionRecord[] = rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      orderId: r.order_id,
      plan: r.plan,
      billingCycle: r.billing_cycle,
      amountCents: r.amount_cents,
      currency: r.currency,
      gateway: r.gateway,
      paymentMethod: r.payment_method,
      paymentDetailsMasked: r.payment_details_masked,
      status: r.status,
      receiptNumber: r.receipt_number,
      failureReason: r.failure_reason,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    }));

    return res.json({ transactions });
  });

  router.post('/billing/upgrade', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = upgradePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid billing upgrade request.',
        code: 'VALIDATION_ERROR',
      });
    }

    const db = getMarcoDb();
    const userId = req.authUser!.id;
    const now = new Date();
    const nowIso = now.toISOString();
    const days = parsed.data.billingCycle === 'yearly' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    const amountCents = getPlanAmountCents('pro', parsed.data.billingCycle);
    const txnId = `txn-${crypto.randomUUID()}`;
    const orderId = `ORD-${Date.now().toString(36).toUpperCase()}`;
    const receiptNumber = `MARCO-${Math.floor(100000 + Math.random() * 900000)}`;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO subscriptions (user_id, plan, status, current_period_end, manual_grant_reason, updated_at)
         VALUES (?, 'pro', 'active', ?, 'Workspace Checkout', ?)
         ON CONFLICT(user_id) DO UPDATE SET
           plan = 'pro',
           status = 'active',
           current_period_end = excluded.current_period_end,
           manual_grant_reason = excluded.manual_grant_reason,
           updated_at = excluded.updated_at`
      ).run(userId, periodEnd, nowIso);

      db.prepare(
        `INSERT INTO payment_transactions (
          id, user_id, order_id, plan, billing_cycle, amount_cents, currency, gateway,
          payment_method, payment_details_masked, status, receipt_number, failure_reason, created_at, completed_at
        ) VALUES (?, ?, ?, 'pro', ?, ?, 'USD', 'marco_pay', ?, ?, 'succeeded', ?, NULL, ?, ?)`
      ).run(
        txnId,
        userId,
        orderId,
        parsed.data.billingCycle,
        amountCents,
        parsed.data.paymentMethod,
        parsed.data.paymentDetailsMasked || 'Sandbox',
        receiptNumber,
        nowIso,
        nowIso
      );
    });

    tx();
    recordAudit({
      actorUserId: userId,
      actorEmail: req.authUser!.email,
      action: 'billing_upgrade_pro',
      targetEmail: req.authUser!.email,
      details: `Upgraded to Pro (${parsed.data.billingCycle}) via ${parsed.data.paymentMethod}.`,
    });

    return res.json({
      ok: true,
      billing: getUserBillingStatus(userId),
      transaction: {
        id: txnId,
        userId,
        orderId,
        plan: 'pro',
        billingCycle: parsed.data.billingCycle,
        amountCents,
        currency: 'USD',
        gateway: 'marco_pay',
        paymentMethod: parsed.data.paymentMethod,
        paymentDetailsMasked: parsed.data.paymentDetailsMasked || 'Sandbox',
        status: 'succeeded',
        receiptNumber,
        failureReason: null,
        createdAt: nowIso,
        completedAt: nowIso,
      } satisfies PaymentTransactionRecord,
    });
  });

  router.post('/billing/cancel', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const userId = req.authUser!.id;
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, current_period_end, manual_grant_reason, updated_at)
       VALUES (?, 'free', 'canceled', NULL, NULL, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         plan = 'free',
         status = 'canceled',
         current_period_end = NULL,
         manual_grant_reason = NULL,
         updated_at = excluded.updated_at`
    ).run(userId, nowIso);

    return res.json({ ok: true, billing: getUserBillingStatus(userId) });
  });

  /* --------------------- User-Scoped Provider Management ------------------- */

  router.get('/providers', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.authUser!.id;
    return res.json({
      supportedProviders: UNIVERSAL_PROVIDERS,
      connectedProviders: listConnectedProvidersForUser(userId),
      models: listCatalogModelsForUser(userId),
    });
  });

  router.post(
    '/providers/connect',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = adminConnectProviderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid provider connection request.',
          code: 'VALIDATION_ERROR',
        });
      }

      const userId = req.authUser!.id;
      const { providerId, apiKey, confirmOverwrite } = parsed.data;
      try {
        const result = await connectAndVerifyProvider(userId, providerId, apiKey, {
          confirmOverwrite,
        });
        recordAudit({
          actorUserId: userId,
          actorEmail: req.authUser!.email,
          action: 'user_connect_provider',
          details: `Connected and verified provider ${providerId} (${result.models.length} models).`,
        });
        return res.json({
          ok: true,
          provider: result.provider,
          models: result.models,
        });
      } catch (err) {
        const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 400;
        const code = err instanceof ProviderFriendlyError ? err.code : 'VERIFY_FAILED';
        const error =
          err instanceof Error ? err.message : 'Failed to verify and connect provider.';
        if (err instanceof ProviderFriendlyError && err.retryAfterSeconds) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        return res.status(statusCode).json({
          error,
          code,
          providerId,
          ...(err instanceof ProviderFriendlyError
            ? {
                rateLimitCause: err.rateLimitCause,
                retryAfterSeconds: err.retryAfterSeconds,
                providerMessage: err.providerMessage,
              }
            : {}),
        });
      }
    }
  );

  const handleProviderVerifyOrTest = async (req: AuthenticatedRequest, res: Response) => {
    const parsed = providerTestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid provider test payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const userId = req.authUser!.id;
    const result = await testProviderEndToEnd(userId, parsed.data);
    if (!result.ok && result.retryAfterSeconds) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
    }
    logInfo('provider_e2e_test', {
      statusCode: result.statusCode,
      provider: result.providerId,
      latencyMs: result.latencyMs,
      status: result.status,
    });
    return res.status(result.ok ? 200 : result.statusCode).json(result);
  };

  router.post('/providers/test', requireAuth, handleProviderVerifyOrTest);
  router.post('/providers/verify', requireAuth, handleProviderVerifyOrTest);

  router.post(
    '/providers/:providerId/reverify',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsedId = integrationKeySchema.safeParse(req.params.providerId);
      if (!parsedId.success) {
        return res.status(400).json({ error: 'Invalid provider ID.', code: 'VALIDATION_ERROR' });
      }
      const result = await reverifyConnectedProvider(req.authUser!.id, parsedId.data);
      return res.json(result);
    }
  );

  router.post(
    '/providers/:providerId/disconnect',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const parsedId = integrationKeySchema.safeParse(req.params.providerId);
      if (!parsedId.success) {
        return res.status(400).json({ error: 'Invalid provider ID.', code: 'VALIDATION_ERROR' });
      }
      const userId = req.authUser!.id;
      const provider = pauseConnectedProvider(userId, parsedId.data);
      if (!provider) {
        return res.status(404).json({ error: 'Saved provider not found.', code: 'NOT_FOUND' });
      }
      recordAudit({
        actorUserId: userId,
        actorEmail: req.authUser!.email,
        action: 'user_pause_provider',
        details: `Paused/disconnected provider ${parsedId.data} (encrypted key retained).`,
      });
      return res.json({ ok: true, provider });
    }
  );

  router.delete(
    '/providers/:providerId',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const parsedId = integrationKeySchema.safeParse(req.params.providerId);
      if (!parsedId.success) {
        return res.status(400).json({ error: 'Invalid provider ID.', code: 'VALIDATION_ERROR' });
      }
      const userId = req.authUser!.id;
      const removed = disconnectConnectedProvider(userId, parsedId.data);
      recordAudit({
        actorUserId: userId,
        actorEmail: req.authUser!.email,
        action: 'user_delete_provider',
        details: `Deleted provider ${parsedId.data} (removed=${removed}).`,
      });
      return res.json({ ok: true, removed });
    }
  );

  router.patch('/providers/models/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = adminModelUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid model update payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const updated = updateCatalogModel(req.authUser!.id, req.params.id, parsed.data);
    if (!updated) {
      return res.status(404).json({ error: 'Catalog model not found.', code: 'NOT_FOUND' });
    }
    return res.json({ ok: true, model: updated });
  });

  /* --------------------- Admin Centralized AI Configuration ---------------- */

  router.get('/admin/ai-config', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    return res.json({ config: getCentralAiAdminConfig(req.authUser!.id) });
  });

  router.put('/admin/ai-config', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = adminCentralAiConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid AI model configuration.',
        code: 'VALIDATION_ERROR',
      });
    }
    const updated = saveCentralAiAdminConfig(req.authUser!.id, parsed.data);
    recordAudit({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin_update_central_ai_config',
      details: `Updated centralized models (default: ${updated.defaultModelId}).`,
    });
    return res.json({ ok: true, config: updated });
  });

  router.post(
    '/admin/ai-config/test',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const report = await testCentralGatewayModels(req.authUser!.id);
      return res.json(report);
    }
  );

  /* ---------------- Admin Universal API Provider Registry ------------------ */

  router.get('/admin/providers', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.authUser!.id;
    return res.json({
      supportedProviders: UNIVERSAL_PROVIDERS,
      connectedProviders: listConnectedProvidersForUser(userId),
      models: listCatalogModelsForUser(userId),
    });
  });

  router.post(
    '/admin/providers/connect',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = adminConnectProviderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid provider connection request.',
          code: 'VALIDATION_ERROR',
        });
      }

      const userId = req.authUser!.id;
      const { providerId, apiKey, confirmOverwrite } = parsed.data;
      try {
        const result = await connectAndVerifyProvider(userId, providerId, apiKey, {
          confirmOverwrite,
        });
        recordAudit({
          actorUserId: userId,
          actorEmail: req.authUser!.email,
          action: 'admin_connect_provider',
          details: `Connected and verified provider ${providerId} (${result.models.length} models).`,
        });
        return res.json({
          ok: true,
          provider: result.provider,
          models: result.models,
        });
      } catch (err) {
        const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 400;
        const code = err instanceof ProviderFriendlyError ? err.code : 'VERIFY_FAILED';
        const error =
          err instanceof Error ? err.message : 'Failed to verify and connect provider.';
        if (err instanceof ProviderFriendlyError && err.retryAfterSeconds) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        return res.status(statusCode).json({
          error,
          code,
          providerId,
          ...(err instanceof ProviderFriendlyError
            ? {
                rateLimitCause: err.rateLimitCause,
                retryAfterSeconds: err.retryAfterSeconds,
                providerMessage: err.providerMessage,
              }
            : {}),
        });
      }
    }
  );

  router.post(
    '/admin/providers/:providerId/reverify',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsedId = integrationKeySchema.safeParse(req.params.providerId);
      if (!parsedId.success) {
        return res.status(400).json({ error: 'Invalid provider ID.', code: 'VALIDATION_ERROR' });
      }
      const result = await reverifyConnectedProvider(req.authUser!.id, parsedId.data);
      return res.json(result);
    }
  );

  router.post(
    '/admin/providers/:providerId/disconnect',
    requireAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const parsedId = integrationKeySchema.safeParse(req.params.providerId);
      if (!parsedId.success) {
        return res.status(400).json({ error: 'Invalid provider ID.', code: 'VALIDATION_ERROR' });
      }
      const userId = req.authUser!.id;
      const provider = pauseConnectedProvider(userId, parsedId.data);
      if (!provider) {
        return res.status(404).json({ error: 'Saved provider not found.', code: 'NOT_FOUND' });
      }
      recordAudit({
        actorUserId: userId,
        actorEmail: req.authUser!.email,
        action: 'admin_pause_provider',
        details: `Paused/disconnected provider ${parsedId.data} (key retained in DB).`,
      });
      return res.json({ ok: true, provider });
    }
  );

  router.delete(
    '/admin/providers/:providerId',
    requireAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const parsedId = integrationKeySchema.safeParse(req.params.providerId);
      if (!parsedId.success) {
        return res.status(400).json({ error: 'Invalid provider ID.', code: 'VALIDATION_ERROR' });
      }
      const userId = req.authUser!.id;
      const removed = disconnectConnectedProvider(userId, parsedId.data);
      recordAudit({
        actorUserId: userId,
        actorEmail: req.authUser!.email,
        action: 'admin_delete_provider',
        details: `Deleted provider ${parsedId.data} (removed=${removed}).`,
      });
      return res.json({ ok: true, removed });
    }
  );

  router.get('/admin/models', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    return res.json({ models: listCatalogModelsForUser(req.authUser!.id) });
  });

  router.patch('/admin/models/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = adminModelUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid model update payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const updated = updateCatalogModel(req.authUser!.id, req.params.id, parsed.data);
    if (!updated) {
      return res.status(404).json({ error: 'Catalog model not found.', code: 'NOT_FOUND' });
    }
    return res.json({ ok: true, model: updated });
  });

  router.get('/admin/users', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const rows = db.prepare('SELECT id, email, name, role, disabled, created_at, last_login_at FROM users ORDER BY created_at DESC').all() as Array<any>;
    const users = rows.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      role: r.role,
      disabled: Boolean(r.disabled),
      createdAt: r.created_at,
      lastLoginAt: r.last_login_at,
      isOwnerAdmin: isVerifiedOwnerUser(r),
    }));
    const ownerConfig = getSystemOwnerConfig();
    return res.json({
      users,
      ownerUserId: getConfiguredOwnerUserId() || ownerConfig.owner_user_id || null,
    });
  });

  router.patch('/admin/users/:userId/status', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.params.userId;
    const { disabled } = req.body;
    if (typeof disabled !== 'boolean') {
      return res.status(400).json({ error: 'Invalid disabled status.', code: 'VALIDATION_ERROR' });
    }
    const db = getMarcoDb();
    const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });
    }
    if (isVerifiedOwnerUser(targetUser) && disabled) {
      return res.status(403).json({ error: 'Cannot disable the verified system owner account.', code: 'OWNER_PROTECTED' });
    }
    db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, userId);
    if (disabled) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
    recordAudit({
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin_update_user_status',
      targetEmail: targetUser.email,
      details: `Set user ${targetUser.email} disabled=${disabled}.`,
    });
    return res.json({ ok: true, userId, disabled });
  });

  router.get('/admin/analytics', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const db = getMarcoDb();
    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    const totalConversations = (db.prepare('SELECT COUNT(*) as c FROM conversations').get() as { c: number }).c;
    const totalPayments = (db.prepare('SELECT COUNT(*) as c FROM payments WHERE status = "captured"').get() as { c: number }).c;
    const totalRevenuePaise = (db.prepare('SELECT SUM(amount_paise) as s FROM payments WHERE status = "captured"').get() as { s: number | null }).s || 0;
    const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 50').all();
    return res.json({
      totalUsers,
      totalConversations,
      totalPayments,
      totalRevenuePaise,
      auditLogs,
    });
  });

  return router;
}
