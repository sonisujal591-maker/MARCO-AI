import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { getProviderMeta } from '../shared/providers';
import type {
  AiStatusSnapshot,
  AiToolConfig,
  GenerationRecord,
  ProviderAccountState,
  ProviderId,
  UserProfile,
  WorkspaceSettings,
} from '../shared/types';
import { MAX_PDF_BYTES, validateAuthInput, type FieldErrors } from '../shared/validation';
import {
  ApiError,
  clearHistory,
  deleteHistoryItem,
  loginAccount,
  readFileAsBase64,
  registerAccount,
  saveResultRecord,
  testAiConnection,
  type PdfPayload,
} from '../services/api';
import { Modal } from './Modal';

export type ActiveModalState =
  | { type: 'none' }
  | { type: 'login' }
  | { type: 'signup' }
  | { type: 'tool-config'; tool: AiToolConfig }
  | { type: 'api-settings' }
  | {
      type: 'confirm';
      title: string;
      description: string;
      confirmLabel: string;
      onConfirm: () => Promise<void> | void;
    }
  | { type: 'delete-history'; record?: GenerationRecord; clearAll?: boolean }
  | {
      type: 'save-result';
      tool: AiToolConfig;
      inputs: Record<string, string | boolean>;
      outputText?: string;
      imageDataUrl?: string;
      modelUsed: string;
    }
  | { type: 'image-preview'; imageUrl: string; title: string }
  | { type: 'file-upload' }
  | { type: 'success'; title: string; message: string }
  | { type: 'error'; title: string; message: string };

interface ModalsContainerProps {
  modal: ActiveModalState;
  onClose: () => void;
  onSwitchModal: (next: ActiveModalState) => void;
  onAuthSuccess: (user: UserProfile) => void;
  settings: WorkspaceSettings;
  onUpdateSettings: (next: WorkspaceSettings) => void;
  aiStatus: AiStatusSnapshot | null;
  connectedProviders: ProviderAccountState[];
  onAiStatusUpdated: (snapshot: AiStatusSnapshot) => void;
  onOpenApiManager: () => void;
  onHistorySaved: (record: GenerationRecord) => void;
  onHistoryDeleted: (id: string) => void;
  onHistoryCleared: () => void;
  onPdfUploadedFromModal: (pdf: PdfPayload) => void;
}

export function ModalsContainer({
  modal,
  onClose,
  onSwitchModal,
  onAuthSuccess,
  settings,
  onUpdateSettings,
  aiStatus,
  connectedProviders,
  onAiStatusUpdated,
  onOpenApiManager,
  onHistorySaved,
  onHistoryDeleted,
  onHistoryCleared,
  onPdfUploadedFromModal,
}: ModalsContainerProps) {
  return (
    <>
      <AuthModal
        mode={modal.type === 'login' ? 'login' : modal.type === 'signup' ? 'signup' : null}
        onClose={onClose}
        onSwitchMode={(nextMode) => onSwitchModal({ type: nextMode })}
        onSuccess={(user) => {
          onAuthSuccess(user);
          onClose();
        }}
      />

      <ToolConfigModal
        tool={modal.type === 'tool-config' ? modal.tool : null}
        settings={settings}
        connectedProviders={connectedProviders}
        onOpenApiManager={() => {
          onClose();
          onOpenApiManager();
        }}
        onClose={onClose}
        onSave={(updated) => {
          onUpdateSettings(updated);
          onClose();
        }}
      />

      <ApiSettingsModal
        open={modal.type === 'api-settings'}
        aiStatus={aiStatus}
        connectedProviders={connectedProviders}
        activeModel={settings.defaultModel}
        onStatusUpdated={onAiStatusUpdated}
        onOpenApiManager={() => {
          onClose();
          onOpenApiManager();
        }}
        onClose={onClose}
      />

      <DeleteHistoryModal
        open={modal.type === 'delete-history'}
        record={modal.type === 'delete-history' ? modal.record : undefined}
        clearAll={modal.type === 'delete-history' ? Boolean(modal.clearAll) : false}
        onClose={onClose}
        onDeleted={onHistoryDeleted}
        onCleared={onHistoryCleared}
      />

      <SaveResultModal
        payload={modal.type === 'save-result' ? modal : null}
        onClose={onClose}
        onSaved={(record) => {
          onHistorySaved(record);
          onSwitchModal({
            type: 'success',
            title: 'Result Saved',
            message: `"${record.savedTitle || record.toolName}" has been saved to your Favorites and History.`,
          });
        }}
      />

      <ImagePreviewModal
        open={modal.type === 'image-preview'}
        imageUrl={modal.type === 'image-preview' ? modal.imageUrl : ''}
        title={modal.type === 'image-preview' ? modal.title : ''}
        onClose={onClose}
      />

      <FileUploadModal
        open={modal.type === 'file-upload'}
        onClose={onClose}
        onSelected={(pdf) => {
          onClose();
          onPdfUploadedFromModal(pdf);
        }}
      />

      <ConfirmModal
        open={modal.type === 'confirm'}
        title={modal.type === 'confirm' ? modal.title : ''}
        description={modal.type === 'confirm' ? modal.description : ''}
        confirmLabel={modal.type === 'confirm' ? modal.confirmLabel : 'Confirm'}
        onConfirm={modal.type === 'confirm' ? modal.onConfirm : async () => {}}
        onClose={onClose}
      />

      <Modal
        open={modal.type === 'success'}
        onClose={onClose}
        title={modal.type === 'success' ? modal.title : ''}
        maxWidthClass="max-w-md"
      >
        {modal.type === 'success' && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-sm text-[#1F1E1D] dark:text-[#F3F1EA] leading-relaxed">
                {modal.message}
              </p>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={modal.type === 'error'}
        onClose={onClose}
        title={modal.type === 'error' ? modal.title : ''}
        maxWidthClass="max-w-md"
      >
        {modal.type === 'error' && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900">
              <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <p className="text-sm text-red-900 dark:text-red-200 leading-relaxed">
                {modal.message}
              </p>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1F1E1D] dark:bg-[#272522] hover:opacity-90 rounded-lg transition-opacity"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function AuthModal({
  mode,
  onClose,
  onSwitchMode,
  onSuccess,
}: {
  mode: 'login' | 'signup' | null;
  onClose: () => void;
  onSwitchMode: (mode: 'login' | 'signup') => void;
  onSuccess: (user: UserProfile) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('Product Creator');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setErrors({});
    setSubmitError(null);
    setPassword('');
  }, [mode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!mode || submitting) return;

    const validationMode = mode === 'signup' ? 'register' : 'login';
    const check = validateAuthInput(validationMode, { name, email, password, role });
    if (!check.valid || !check.sanitized) {
      setErrors(check.errors);
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'signup'
          ? await registerAccount(check.sanitized)
          : await loginAccount({ email: check.sanitized.email, password: check.sanitized.password });
      onSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fields) setErrors(err.fields);
        setSubmitError(err.message);
      } else {
        setSubmitError('Unable to sign in right now.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={mode !== null}
      onClose={onClose}
      title={mode === 'signup' ? 'Create Account' : 'Sign In'}
      description={
        mode === 'signup'
          ? 'Create a workspace account to bind encrypted provider API keys to your profile.'
          : 'Sign in with your email and password.'
      }
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-800 dark:text-red-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        {mode === 'signup' && (
          <>
            <div>
              <label htmlFor="modal-auth-name" className="block text-sm font-medium mb-1.5">
                Full Name
              </label>
              <input
                id="modal-auth-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Elena Vance"
                required
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name}</p>}
            </div>

            <div>
              <label htmlFor="modal-auth-role" className="block text-sm font-medium mb-1.5">
                Role
              </label>
              <input
                id="modal-auth-role"
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Content Lead"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
              />
            </div>
          </>
        )}

        <div>
          <label htmlFor="modal-auth-email" className="block text-sm font-medium mb-1.5">
            Email Address
          </label>
          <input
            id="modal-auth-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
            required
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
          />
          {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email}</p>}
        </div>

        <div>
          <label htmlFor="modal-auth-password" className="block text-sm font-medium mb-1.5">
            Password
          </label>
          <input
            id="modal-auth-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            required
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
          />
          {errors.password && <p className="mt-1 text-xs text-red-600">{errors.password}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => onSwitchMode(mode === 'signup' ? 'login' : 'signup')}
            className="text-sm text-[#C25B3A] dark:text-[#D97757] hover:underline font-medium"
          >
            {mode === 'signup' ? 'Already have an account? Sign in' : 'New here? Sign up'}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-60 rounded-lg transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'signup' ? 'Create Account' : 'Sign In'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ToolConfigModal({
  tool,
  settings,
  connectedProviders,
  onOpenApiManager,
  onClose,
  onSave,
}: {
  tool: AiToolConfig | null;
  settings: WorkspaceSettings;
  connectedProviders: ProviderAccountState[];
  onOpenApiManager: () => void;
  onClose: () => void;
  onSave: (next: WorkspaceSettings) => void;
}) {
  const existingOverride = tool ? settings.perToolModels?.[tool.id] : undefined;
  const [providerId, setProviderId] = useState<ProviderId>(
    existingOverride?.providerId || settings.defaultProvider
  );
  const [modelId, setModelId] = useState(
    existingOverride?.modelId || settings.defaultModel
  );
  const [useWorkspaceDefault, setUseWorkspaceDefault] = useState(!existingOverride);
  const [defaultTone, setDefaultTone] = useState(settings.defaultTone);

  useEffect(() => {
    const override = tool ? settings.perToolModels?.[tool.id] : undefined;
    setUseWorkspaceDefault(!override);
    const eligibleProviders = connectedProviders.filter(
      (p) => !tool?.isPdfUpload || p.providerId === 'gemini'
    );
    const targetP =
      eligibleProviders.find((p) => p.providerId === (override?.providerId || settings.defaultProvider)) ??
      eligibleProviders[0];
    if (targetP) {
      setProviderId(targetP.providerId);
      const validModels = targetP.availableModels.filter((m) =>
        tool?.isPdfUpload ? m.supportsPdf : !m.supportsImageOutput
      );
      const targetModel =
        (override?.modelId && validModels.some((m) => m.id === override.modelId)
          ? override.modelId
          : validModels.find((m) => m.id === settings.defaultModel)?.id ||
            validModels[0]?.id ||
            targetP.selectedModelId) ?? '';
      setModelId(targetModel);
    } else {
      setProviderId(override?.providerId || settings.defaultProvider);
      setModelId(override?.modelId || settings.defaultModel);
    }
    setDefaultTone(settings.defaultTone);
  }, [connectedProviders, settings, tool]);

  if (!tool) {
    return (
      <Modal open={false} onClose={onClose} title="">
        {null}
      </Modal>
    );
  }

  const eligibleConnected = connectedProviders.filter(
    (p) => !tool.isPdfUpload || p.providerId === 'gemini'
  );
  const selectedState = eligibleConnected.find((p) => p.providerId === providerId);
  const candidateModels = (selectedState?.availableModels ?? []).filter((m) =>
    tool.isPdfUpload ? m.supportsPdf : !m.supportsImageOutput
  );

  const handleApply = () => {
    const nextPerTool = { ...(settings.perToolModels || {}) };
    if (useWorkspaceDefault || eligibleConnected.length === 0) {
      delete nextPerTool[tool.id];
    } else {
      nextPerTool[tool.id] = { providerId, modelId };
    }
    onSave({
      ...settings,
      defaultTone,
      perToolModels: nextPerTool,
    });
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`Configure ${tool.name}`}
      description="Assign a connected AI provider and model for this tool or inherit workspace defaults."
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] text-xs space-y-1.5">
          <p className="font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
            Output Format: {tool.outputLabel}
          </p>
          <p className="text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
            System Role: {tool.systemInstruction}
          </p>
        </div>

        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={useWorkspaceDefault}
            onChange={(e) => setUseWorkspaceDefault(e.target.checked)}
            className="w-4 h-4 rounded border-[#E6E2D8] text-[#C25B3A] focus:ring-[#C25B3A]"
          />
          <span>
            {connectedProviders.length > 0
              ? `Use workspace default model (${settings.defaultModel})`
              : 'Use workspace default model'}
          </span>
        </label>

        {!useWorkspaceDefault && (
          eligibleConnected.length === 0 ? (
            <div className="p-3 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] text-xs text-[#6B6862] dark:text-[#9F9A90] flex items-center justify-between gap-3">
              <span>
                No eligible connected AI providers yet. Connect a verified key to assign a per-tool
                model.
              </span>
              <button
                type="button"
                onClick={onOpenApiManager}
                className="font-semibold text-[#C25B3A] dark:text-[#D97757] hover:underline shrink-0"
              >
                API Manager
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cfg-provider" className="block text-xs font-medium mb-1">
                  Connected Provider
                </label>
                <select
                  id="cfg-provider"
                  value={providerId}
                  disabled={tool.isPdfUpload}
                  onChange={(e) => {
                    const nextP = e.target.value as ProviderId;
                    setProviderId(nextP);
                    const nextSt = eligibleConnected.find((p) => p.providerId === nextP);
                    const nextModels = (nextSt?.availableModels ?? []).filter((m) =>
                      tool.isPdfUpload ? m.supportsPdf : !m.supportsImageOutput
                    );
                    setModelId(nextModels[0]?.id || nextSt?.selectedModelId || '');
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413]"
                >
                  {eligibleConnected.map((p) => (
                    <option key={p.providerId} value={p.providerId}>
                      {p.providerLabel || getProviderMeta(p.providerId)?.name || p.providerId}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cfg-model" className="block text-xs font-medium mb-1">
                  Connected Model
                </label>
                <select
                  id="cfg-model"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413]"
                >
                  {candidateModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )
        )}

        <div>
          <label htmlFor="cfg-tone" className="block text-sm font-medium mb-1.5">
            Default Workspace Tone
          </label>
          <select
            id="cfg-tone"
            value={defaultTone}
            onChange={(e) => setDefaultTone(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413]"
          >
            <option value="Professional">Professional</option>
            <option value="Friendly">Friendly</option>
            <option value="Conversational">Conversational</option>
            <option value="Formal">Formal</option>
            <option value="Persuasive">Persuasive</option>
          </select>
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#6B6862] hover:text-[#1F1E1D] dark:hover:text-[#F3F1EA] rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg transition-colors"
          >
            Apply Configuration
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ApiSettingsModal({
  open,
  aiStatus,
  connectedProviders,
  activeModel,
  onStatusUpdated,
  onOpenApiManager,
  onClose,
}: {
  open: boolean;
  aiStatus: AiStatusSnapshot | null;
  connectedProviders: ProviderAccountState[];
  activeModel: string;
  onStatusUpdated: (snapshot: AiStatusSnapshot) => void;
  onOpenApiManager: () => void;
  onClose: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestNote(null);
    try {
      const res = await testAiConnection(activeModel);
      onStatusUpdated(res.snapshot);
      setTestNote(`${res.message} (${res.latencyMs}ms)`);
    } catch (err) {
      setTestNote(err instanceof Error ? err.message : 'Connection check failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Connected AI Providers"
      description="Inspect active connected AI providers and server-side credential security without exposing secrets."
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="divide-y divide-[#E6E2D8] dark:divide-[#2D2B27] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-lg text-sm">
          <div className="px-4 py-3 flex items-center justify-between">
            <span className="text-[#6B6862] dark:text-[#9F9A90]">Connected Providers</span>
            <span className="font-medium font-mono text-xs">
              {connectedProviders.length} active
            </span>
          </div>
          {connectedProviders.length > 0 ? (
            connectedProviders.map((provider) => (
              <div key={provider.providerId} className="px-4 py-3 flex items-center justify-between">
                <span className="font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {provider.providerLabel || getProviderMeta(provider.providerId)?.name || provider.providerId}
                </span>
                <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
                  Connected · {provider.selectedModelId}
                </span>
              </div>
            ))
          ) : (
            <div className="px-4 py-3 text-xs text-[#6B6862] dark:text-[#9F9A90]">
              No AI providers connected yet. Connect a verified API key in API Manager.
            </div>
          )}
          <div className="px-4 py-3 flex items-center justify-between">
            <span className="text-[#6B6862] dark:text-[#9F9A90]">Image Generation</span>
            <span className="text-xs font-medium text-[#6B6862] dark:text-[#9F9A90]">
              {aiStatus?.paidImageEnabled ? 'Enabled (Paid Key)' : 'Paid Key Required'}
            </span>
          </div>
        </div>

        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] text-xs text-[#6B6862] dark:text-[#9F9A90]">
          <ShieldCheck className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757] shrink-0 mt-0.5" />
          <span>
            API keys are encrypted on the server or held in memory-only sessions and are never
            returned to the browser.
          </span>
        </div>

        {testNote && (
          <p className="text-xs text-[#1F1E1D] dark:text-[#F3F1EA] bg-[#FAF9F5] dark:bg-[#272522] px-3 py-2 rounded-lg">
            {testNote}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={onOpenApiManager}
            className="text-xs font-semibold text-[#C25B3A] dark:text-[#D97757] hover:underline"
          >
            Open Multi-Model API Manager
          </button>

          <div className="flex items-center gap-2">
            {connectedProviders.length > 0 && (
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg transition-colors"
              >
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Test Connection
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function DeleteHistoryModal({
  open,
  record,
  clearAll,
  onClose,
  onDeleted,
  onCleared,
}: {
  open: boolean;
  record?: GenerationRecord;
  clearAll: boolean;
  onClose: () => void;
  onDeleted: (id: string) => void;
  onCleared: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (clearAll) {
        await clearHistory();
        onCleared();
      } else if (record) {
        await deleteHistoryItem(record.id);
        onDeleted(record.id);
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={clearAll ? 'Clear All Generation History?' : 'Delete History Record?'}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <p className="text-sm text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
          {clearAll
            ? 'This permanently removes all saved and recent generation entries from your workspace.'
            : `Delete the saved output for "${record?.savedTitle || record?.toolName || 'this entry'}"?`}
        </p>

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#6B6862] hover:text-[#1F1E1D] dark:hover:text-[#F3F1EA] rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            {clearAll ? 'Clear History' : 'Delete Record'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function SaveResultModal({
  payload,
  onClose,
  onSaved,
}: {
  payload: Extract<ActiveModalState, { type: 'save-result' }> | null;
  onClose: () => void;
  onSaved: (record: GenerationRecord) => void;
}) {
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (payload) {
      setTitle(`${payload.tool.name} · ${new Date().toLocaleDateString()}`);
    }
  }, [payload]);

  if (!payload) {
    return (
      <Modal open={false} onClose={onClose} title="">
        {null}
      </Modal>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !title.trim()) return;
    setSaving(true);
    try {
      const record = await saveResultRecord({
        toolId: payload.tool.id,
        promptPreview: String(payload.inputs.prompt || payload.tool.name).slice(0, 140),
        inputs: payload.inputs,
        outputText: payload.outputText,
        imageDataUrl: payload.imageDataUrl,
        modelUsed: payload.modelUsed,
        savedTitle: title.trim(),
        isFavorite: true,
      });
      onSaved(record);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      title="Save Generated Result"
      description="Give this output a memorable name to pin it in your Favorites."
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="save-res-title" className="block text-sm font-medium mb-1.5">
            Result Title
          </label>
          <input
            id="save-res-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
          />
        </div>
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#6B6862] hover:text-[#1F1E1D] rounded-lg"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !title.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-60 rounded-lg"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Save to Favorites
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ImagePreviewModal({
  open,
  imageUrl,
  title,
  onClose,
}: {
  open: boolean;
  imageUrl: string;
  title: string;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title || 'Image Preview'} maxWidthClass="max-w-2xl">
      <div className="space-y-4">
        {imageUrl && (
          <div className="rounded-lg overflow-hidden border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413]">
            <img
              src={imageUrl}
              alt={title || 'Generated AI visual'}
              referrerPolicy="no-referrer"
              className="w-full max-h-[60vh] object-contain mx-auto"
            />
          </div>
        )}
        <div className="flex justify-end gap-3">
          {imageUrl && (
            <a
              href={imageUrl}
              download="cairn-generated-image.png"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
            >
              <Download className="w-4 h-4" />
              Download PNG
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

function FileUploadModal({
  open,
  onClose,
  onSelected,
}: {
  open: boolean;
  onClose: () => void;
  onSelected: (pdf: PdfPayload) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Only PDF (.pdf) files are supported.');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setError('File exceeds the 6 MB upload limit.');
      return;
    }

    setReading(true);
    try {
      const base64Data = await readFileAsBase64(file);
      onSelected({
        name: file.name,
        mimeType: 'application/pdf',
        sizeBytes: file.size,
        base64Data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read PDF file.');
    } finally {
      setReading(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void handleFile(e.dataTransfer.files?.[0]);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Upload PDF for Summarization"
      description="Select a PDF document up to 6 MB to open in the PDF Summarizer."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
            dragging
              ? 'border-[#C25B3A] bg-[#C25B3A]/5'
              : 'border-[#E6E2D8] dark:border-[#2D2B27]'
          }`}
        >
          <FileUp className="w-8 h-8 text-[#C25B3A] dark:text-[#D97757] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
            Drop a PDF here, or browse from disk
          </p>
          <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] mt-1">
            Maximum file size: 6 MB (.pdf)
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={reading}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg"
          >
            {reading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Browse Files
          </button>
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md">
      <div className="space-y-5">
        <p className="text-sm text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">{description}</p>
        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#6B6862] hover:text-[#1F1E1D] rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-60 rounded-lg"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
