import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  FileText,
  FileUp,
  Loader2,
  Maximize2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { getModelMeta, getProviderMeta } from '../shared/providers';
import { CATEGORY_META, modelSupportsImageOutput } from '../shared/tools';
import type {
  AiStatusSnapshot,
  AiToolConfig,
  GenerationRecord,
  ProviderAccountState,
  ProviderId,
  WorkspaceSettings,
} from '../shared/types';
import { MAX_PDF_BYTES, validateToolExecution, type FieldErrors } from '../shared/validation';
import {
  ApiError,
  executeAiTool,
  readFileAsBase64,
  streamAiTool,
  type PdfPayload,
} from '../services/api';
import { MarkdownView } from './MarkdownView';
import type { ActiveModalState } from './ModalsContainer';
import { ModelSelector } from './ModelSelector';
import { ProviderLogo } from './ProviderLogo';
import { ToolIcon } from './ToolIcon';

interface ToolWorkspaceViewProps {
  tool: AiToolConfig;
  settings: WorkspaceSettings;
  aiStatus: AiStatusSnapshot | null;
  connectedProviders: ProviderAccountState[];
  initialInputs?: Record<string, string | boolean>;
  initialPdf?: PdfPayload | null;
  isFavorite: boolean;
  onToggleFavorite: (toolId: string) => void;
  onBackToExplore: () => void;
  onOpenApiManager: () => void;
  onOpenModal: (modal: ActiveModalState) => void;
  onGenerationComplete: (record: GenerationRecord | null) => void;
}

interface DetailedToolError {
  message: string;
  providerName?: string;
  httpStatus?: number;
  code?: string;
  reason?: string;
  suggestedSolution?: string;
}

export function ToolWorkspaceView({
  tool,
  settings,
  aiStatus,
  connectedProviders,
  initialInputs,
  initialPdf,
  isFavorite,
  onToggleFavorite,
  onBackToExplore,
  onOpenApiManager,
  onOpenModal,
  onGenerationComplete,
}: ToolWorkspaceViewProps) {
  const [inputs, setInputs] = useState<Record<string, string | boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [pdfFile, setPdfFile] = useState<PdfPayload | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [draggingPdf, setDraggingPdf] = useState(false);

  const perToolAssignment = settings.perToolModels?.[tool.id];
  const resolveInitialSelection = (): { providerId: ProviderId; modelId: string } => {
    const pickModelFromState = (st: ProviderAccountState, pdfOnly: boolean): string => {
      const pool = st.availableModels.filter((m) =>
        pdfOnly ? m.supportsPdf : !m.supportsImageOutput
      );
      return (
        pool.find((m) => m.id === st.selectedModelId)?.id ||
        pool[0]?.id ||
        st.selectedModelId ||
        'gemini-2.5-flash'
      );
    };

    if (tool.isPdfUpload) {
      const gem = connectedProviders.find((p) => p.providerId === 'gemini');
      return {
        providerId: 'gemini',
        modelId: gem ? pickModelFromState(gem, true) : 'gemini-2.5-flash',
      };
    }

    if (perToolAssignment) {
      const connectedMatch = connectedProviders.find(
        (p) => p.providerId === perToolAssignment.providerId
      );
      if (connectedMatch) {
        return {
          providerId: connectedMatch.providerId,
          modelId: connectedMatch.availableModels.some((m) => m.id === perToolAssignment.modelId)
            ? perToolAssignment.modelId
            : pickModelFromState(connectedMatch, false),
        };
      }
    }

    const defaultConnected = connectedProviders.find(
      (p) => p.providerId === settings.defaultProvider
    );
    if (defaultConnected) {
      return {
        providerId: defaultConnected.providerId,
        modelId: defaultConnected.availableModels.some((m) => m.id === settings.defaultModel)
          ? settings.defaultModel
          : pickModelFromState(defaultConnected, false),
      };
    }

    const first = connectedProviders[0];
    if (first) {
      return {
        providerId: first.providerId,
        modelId: pickModelFromState(first, false),
      };
    }

    return {
      providerId: settings.defaultProvider,
      modelId: settings.defaultModel,
    };
  };

  const initialSel = resolveInitialSelection();
  const [selectedProviderId, setSelectedProviderId] = useState<ProviderId>(initialSel.providerId);
  const [selectedModelId, setSelectedModelId] = useState<string>(initialSel.modelId);

  const [generating, setGenerating] = useState(false);
  const [outputText, setOutputText] = useState<string>('');
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [modelUsed, setModelUsed] = useState<string>(initialSel.modelId);
  const [providerUsed, setProviderUsed] = useState<ProviderId>(initialSel.providerId);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [apiError, setApiError] = useState<DetailedToolError | null>(null);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const next: Record<string, string | boolean> = {};
    for (const field of tool.fields) {
      if (field.type === 'file') continue;
      if (initialInputs && initialInputs[field.id] !== undefined) {
        next[field.id] = initialInputs[field.id];
      } else if (field.id === 'tone') {
        next[field.id] = settings.defaultTone || field.defaultValue;
      } else if (field.id === 'language') {
        next[field.id] = settings.defaultLanguage || field.defaultValue;
      } else {
        next[field.id] = field.defaultValue;
      }
    }
    setInputs(next);
    setFieldErrors({});
    setApiError(null);
    setOutputText('');
    setImageDataUrl('');
    setLatencyMs(null);
    setPdfFile(tool.isPdfUpload && initialPdf ? initialPdf : null);
    setUploadProgress(tool.isPdfUpload && initialPdf ? 100 : 0);

    const resolved = resolveInitialSelection();
    setSelectedProviderId(resolved.providerId);
    setSelectedModelId(resolved.modelId);
    setProviderUsed(resolved.providerId);
    setModelUsed(resolved.modelId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tool,
    initialInputs,
    initialPdf,
    connectedProviders,
    settings.defaultLanguage,
    settings.defaultTone,
    settings.defaultProvider,
    settings.defaultModel,
    settings.perToolModels,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const selectedImageModel = String(inputs.model || 'gemini-3.1-flash-lite-image');
  const imageModelSupported = !tool.isImageTool || modelSupportsImageOutput(selectedImageModel);
  const imageCapabilityReady =
    !tool.isImageTool || (imageModelSupported && Boolean(aiStatus?.paidImageEnabled));

  const handleFieldChange = (fieldId: string, value: string | boolean) => {
    setInputs((prev) => ({ ...prev, [fieldId]: value }));
    if (fieldErrors[fieldId]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[fieldId];
        return copy;
      });
    }
  };

  const handleSelectPdfFile = async (file: File | undefined) => {
    if (!file) return;
    setFieldErrors((prev) => {
      const copy = { ...prev };
      delete copy.file;
      return copy;
    });

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setFieldErrors((prev) => ({ ...prev, file: 'Only PDF (.pdf) files are supported.' }));
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setFieldErrors((prev) => ({ ...prev, file: 'PDF file exceeds the 6 MB maximum limit.' }));
      return;
    }

    setUploadProgress(35);
    try {
      const base64Data = await readFileAsBase64(file);
      setUploadProgress(100);
      setPdfFile({
        name: file.name,
        mimeType: 'application/pdf',
        sizeBytes: file.size,
        base64Data,
      });
    } catch (err) {
      setUploadProgress(0);
      setFieldErrors((prev) => ({
        ...prev,
        file: err instanceof Error ? err.message : 'Unable to read PDF file.',
      }));
    }
  };

  const handleDropPdf = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingPdf(false);
    void handleSelectPdfFile(e.dataTransfer.files?.[0]);
  };

  const runGeneration = async () => {
    if (generating) return;

    const validation = validateToolExecution(tool.id, inputs, pdfFile);
    if (!validation.valid || !validation.sanitizedInputs) {
      setFieldErrors(validation.errors);
      return;
    }

    if (connectedProviders.length === 0) {
      setApiError({
        message: 'No AI provider is currently connected.',
        reason: 'Connect a verified API key in API Manager before running AI tools.',
        suggestedSolution: 'Open API Manager, paste any supported API key, and run Auto Detect & Connect.',
      });
      return;
    }

    if (tool.isImageTool && !aiStatus?.paidImageEnabled) {
      setApiError({
        message:
          'Image generation requires a billing-enabled Gemini API key. Configure a paid key in Secrets with ENABLE_PAID_IMAGE_MODELS=true.',
        providerName: 'Google Gemini',
        httpStatus: 403,
        code: 'BILLING_REQUIRED',
        reason: 'Paid Gemini billing is required for image generation.',
        suggestedSolution: 'Enable billing on your Gemini project or switch to a text tool.',
      });
      return;
    }

    setFieldErrors({});
    setApiError(null);
    setGenerating(true);
    setLatencyMs(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (!tool.isPdfUpload && !tool.isImageTool) {
        setOutputText('');
        setImageDataUrl('');
        setProviderUsed(selectedProviderId);
        setModelUsed(selectedModelId);

        const res = await streamAiTool({
          toolId: tool.id,
          inputs: validation.sanitizedInputs,
          providerId: selectedProviderId,
          model: selectedModelId,
          signal: controller.signal,
          onChunk: (chunk) => {
            setOutputText((prev) => prev + chunk);
          },
        });
        setModelUsed(res.modelUsed || selectedModelId);
        setProviderUsed(res.providerId ?? selectedProviderId);
        setLatencyMs(res.latencyMs ?? null);
        onGenerationComplete(res.historyItem ?? null);
      } else {
        const res = await executeAiTool({
          route: tool.apiRoute,
          toolId: tool.id,
          inputs: validation.sanitizedInputs,
          providerId: tool.isImageTool || tool.isPdfUpload ? 'gemini' : selectedProviderId,
          model: tool.isImageTool ? String(validation.sanitizedInputs.model) : selectedModelId,
          pdfFile: tool.isPdfUpload ? pdfFile : undefined,
          signal: controller.signal,
        });

        setOutputText(res.outputText || res.caption || '');
        setImageDataUrl(res.imageDataUrl || '');
        setModelUsed(res.modelUsed);
        setProviderUsed(res.providerId ?? 'gemini');
        setLatencyMs(res.latencyMs ?? null);
        onGenerationComplete(res.historyItem);
      }
    } catch (err) {
      const aborted =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof ApiError && err.code === 'REQUEST_ABORTED');
      if (!aborted) {
        if (err instanceof ApiError) {
          if (err.fields) {
            setFieldErrors(err.fields);
          }
          setApiError({
            message: err.message,
            providerName: err.providerName,
            httpStatus: err.status || undefined,
            code: err.connectionState || err.code,
            reason: err.reason,
            suggestedSolution: err.suggestedSolution,
          });
        } else {
          setApiError({
            message: err instanceof Error ? err.message : 'Unable to complete generation.',
          });
        }
      }
    } finally {
      abortRef.current = null;
      setGenerating(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runGeneration();
  };

  const handleCopy = async () => {
    if (!outputText) return;
    try {
      await navigator.clipboard.writeText(outputText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadText = () => {
    if (!outputText) return;
    const blob = new Blob([outputText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${tool.id}-output.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const usedProviderMeta = getProviderMeta(providerUsed);
  const usedProviderState = connectedProviders.find((s) => s.providerId === providerUsed);
  const usedModelMeta = getModelMeta(modelUsed, providerUsed, usedProviderState?.availableModels);

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E6E2D8] dark:border-[#2D2B27]">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToExplore}
            aria-label="Back to Explore AI Tools"
            className="p-2 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center text-[#C25B3A] dark:text-[#D97757] shrink-0">
            <ToolIcon name={tool.iconName} className="w-5 h-5" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#6B6862] dark:text-[#9F9A90]">
              <span>{CATEGORY_META[tool.category].label}</span>
              <span aria-hidden="true">·</span>
              <span>{tool.outputLabel}</span>
            </div>
            <h1 className="font-serif text-2xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA] truncate">
              {tool.name}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!tool.isImageTool && (
            <ModelSelector
              providerId={selectedProviderId}
              modelId={selectedModelId}
              connectedProviders={connectedProviders}
              filterPdfOnly={tool.isPdfUpload}
              compact
              align="right"
              onChange={(nextProvider, nextModel) => {
                setSelectedProviderId(nextProvider);
                setSelectedModelId(nextModel);
              }}
              onOpenApiManager={onOpenApiManager}
            />
          )}

          <button
            type="button"
            onClick={() => onToggleFavorite(tool.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-400 text-amber-500' : ''}`} />
            {isFavorite ? 'Favorited' : 'Favorite'}
          </button>

          <button
            type="button"
            onClick={() => onOpenModal({ type: 'tool-config', tool })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Configure
          </button>
        </div>
      </div>

      {/* Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Input & Settings */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="lg:col-span-5 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-5 sm:p-6 space-y-4"
        >
          <div>
            <h2 className="font-display text-base font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
              Input & Options
            </h2>
            <p className="mt-1 text-xs text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
              {tool.shortDescription}
            </p>
          </div>

          {tool.isImageTool && (
            <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-semibold">
                {!imageModelSupported
                  ? 'Selected Model Does Not Support Image Output'
                  : aiStatus?.paidImageEnabled
                    ? 'Image Output Ready'
                    : 'Paid API Key Required for Image Generation'}
              </p>
              <p className="leading-relaxed">
                {!imageModelSupported
                  ? `Choose ${aiStatus?.imageModel || 'gemini-3.1-flash-lite-image'} to enable image generation.`
                  : aiStatus?.paidImageEnabled
                    ? `Using ${selectedImageModel} for visual generation.`
                    : 'Paid API key setup was declined. Configure a billing-enabled key in Secrets and set ENABLE_PAID_IMAGE_MODELS=true.'}
              </p>
            </div>
          )}

          {tool.fields.map((field) => {
            if (field.type === 'file') {
              return (
                <div key={field.id} className="space-y-2">
                  <label className="block text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                    {field.label}
                  </label>

                  {!pdfFile ? (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDraggingPdf(true);
                      }}
                      onDragLeave={() => setDraggingPdf(false)}
                      onDrop={handleDropPdf}
                      className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
                        draggingPdf
                          ? 'border-[#C25B3A] bg-[#C25B3A]/5'
                          : 'border-[#E6E2D8] dark:border-[#2D2B27]'
                      }`}
                    >
                      <FileUp className="w-7 h-7 text-[#C25B3A] dark:text-[#D97757] mx-auto mb-2" />
                      <p className="text-sm font-medium">Drag & drop PDF here</p>
                      <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] mt-1">
                        {field.helperText}
                      </p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        className="hidden"
                        onChange={(e) => void handleSelectPdfFile(e.target.files?.[0])}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Browse Files
                      </button>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757] shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{pdfFile.name}</p>
                            <p className="font-mono text-xs tabular-nums text-[#6B6862]">
                              {(pdfFile.sizeBytes / 1024).toFixed(1)} KB · PDF ready
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPdfFile(null);
                            setUploadProgress(0);
                          }}
                          aria-label="Remove PDF file"
                          className="p-1.5 text-[#6B6862] hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="h-1.5 w-full bg-[#E6E2D8] dark:bg-[#2D2B27] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#C25B3A] dark:bg-[#D97757] transition-all"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {fieldErrors[field.id] && (
                    <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                      {fieldErrors[field.id]}
                    </p>
                  )}
                </div>
              );
            }

            if (field.type === 'textarea') {
              return (
                <div key={field.id}>
                  <label
                    htmlFor={`field-${field.id}`}
                    className="block text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA] mb-1.5"
                  >
                    {field.label}
                  </label>
                  <textarea
                    id={`field-${field.id}`}
                    rows={field.rows ?? 4}
                    value={String(inputs[field.id] ?? '')}
                    onChange={(e) => handleFieldChange(field.id, e.target.value)}
                    placeholder={field.placeholder}
                    required={field.required}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
                  />
                  {fieldErrors[field.id] && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
                      {fieldErrors[field.id]}
                    </p>
                  )}
                </div>
              );
            }

            if (field.type === 'text') {
              return (
                <div key={field.id}>
                  <label
                    htmlFor={`field-${field.id}`}
                    className="block text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA] mb-1.5"
                  >
                    {field.label}
                  </label>
                  <input
                    id={`field-${field.id}`}
                    type="text"
                    value={String(inputs[field.id] ?? '')}
                    onChange={(e) => handleFieldChange(field.id, e.target.value)}
                    placeholder={field.placeholder}
                    required={field.required}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
                  />
                  {fieldErrors[field.id] && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
                      {fieldErrors[field.id]}
                    </p>
                  )}
                </div>
              );
            }

            if (field.type === 'select') {
              return (
                <div key={field.id}>
                  <label
                    htmlFor={`field-${field.id}`}
                    className="block text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA] mb-1.5"
                  >
                    {field.label}
                  </label>
                  <select
                    id={`field-${field.id}`}
                    value={String(inputs[field.id] ?? field.defaultValue)}
                    onChange={(e) => handleFieldChange(field.id, e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]"
                  >
                    {field.options?.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {fieldErrors[field.id] && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
                      {fieldErrors[field.id]}
                    </p>
                  )}
                </div>
              );
            }

            return (
              <label
                key={field.id}
                className="flex items-center gap-2.5 text-sm text-[#1F1E1D] dark:text-[#F3F1EA] cursor-pointer pt-1"
              >
                <input
                  type="checkbox"
                  checked={Boolean(inputs[field.id])}
                  onChange={(e) => handleFieldChange(field.id, e.target.checked)}
                  className="w-4 h-4 rounded border-[#E6E2D8] text-[#C25B3A] focus:ring-[#C25B3A]"
                />
                <span>{field.label}</span>
              </label>
            );
          })}

          <div className="pt-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={generating || (tool.isImageTool && !imageCapabilityReady)}
              className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {tool.isImageTool ? 'Generate Image' : 'Generate Output'}
                </>
              )}
            </button>

            {generating && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex items-center gap-1.5 px-4 py-3 text-sm font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg"
              >
                <Square className="w-4 h-4" />
                Stop
              </button>
            )}
          </div>
        </form>

        {/* Right: Output Area */}
        <section
          aria-label="Generated output"
          className="lg:col-span-7 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl flex flex-col min-h-[420px]"
        >
          <div className="px-5 py-4 border-b border-[#E6E2D8] dark:border-[#2D2B27] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
                {tool.outputLabel}
              </h2>
              {(outputText || imageDataUrl) && (
                <p className="mt-0.5 flex items-center gap-1.5 text-xs font-mono text-[#6B6862] dark:text-[#9F9A90]">
                  <ProviderLogo providerId={providerUsed} className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
                  <span>
                    {usedProviderMeta?.shortName} · {usedModelMeta?.label ?? modelUsed}
                  </span>
                  {latencyMs !== null && <span>· {latencyMs} ms</span>}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {outputText && (
                <>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadText}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </button>
                </>
              )}

              {imageDataUrl && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenModal({
                        type: 'image-preview',
                        imageUrl: imageDataUrl,
                        title: String(inputs.prompt || 'Generated Image'),
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Preview
                  </button>
                  <a
                    href={imageDataUrl}
                    download="cairn-generated.png"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download PNG
                  </a>
                </>
              )}

              {(outputText || imageDataUrl) && (
                <>
                  <button
                    type="button"
                    onClick={() => void runGeneration()}
                    disabled={generating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Regenerate
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenModal({
                        type: 'save-result',
                        tool,
                        inputs,
                        outputText,
                        imageDataUrl,
                        modelUsed,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Save
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="p-5 sm:p-6 flex-1">
            {apiError && (
              <div
                role="alert"
                className="mb-4 p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 flex items-start gap-3 text-sm text-red-900 dark:text-red-200"
              >
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-2 flex-1">
                  <div className="space-y-1 text-xs">
                    <p className="text-sm font-semibold">
                      {apiError.providerName
                        ? `${apiError.providerName} Request Failed`
                        : 'Generation Could Not Complete'}
                      {apiError.httpStatus ? ` · HTTP ${apiError.httpStatus}` : ''}
                    </p>
                    {apiError.code && (
                      <p className="font-mono text-[11px] uppercase tracking-wider opacity-80">
                        State: {apiError.code}
                      </p>
                    )}
                    <p className="leading-relaxed">
                      <span className="font-semibold">Reason: </span>
                      {apiError.reason || apiError.message}
                    </p>
                    {apiError.suggestedSolution && (
                      <p className="leading-relaxed">
                        <span className="font-semibold">Suggested Solution: </span>
                        {apiError.suggestedSolution}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={onOpenApiManager}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-red-950/60 hover:bg-red-100/60 dark:hover:bg-red-900/50 transition-colors"
                  >
                    Open API Manager
                  </button>
                </div>
              </div>
            )}

            {generating && !outputText && !imageDataUrl ? (
              <div className="space-y-3 animate-pulse" aria-busy="true">
                <div className="h-4 w-2/3 bg-[#EDEAE2] dark:bg-[#272522] rounded" />
                <div className="h-4 w-full bg-[#EDEAE2] dark:bg-[#272522] rounded" />
                <div className="h-4 w-5/6 bg-[#EDEAE2] dark:bg-[#272522] rounded" />
                <div className="h-4 w-3/4 bg-[#EDEAE2] dark:bg-[#272522] rounded" />
              </div>
            ) : imageDataUrl ? (
              <div className="space-y-4">
                <img
                  src={imageDataUrl}
                  alt={String(inputs.prompt || 'Generated output')}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[420px] object-contain rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27]"
                />
                {outputText && <MarkdownView content={outputText} />}
              </div>
            ) : outputText ? (
              <MarkdownView content={outputText} />
            ) : !apiError ? (
              <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-4">
                <Sparkles className="w-8 h-8 text-[#6B6862] dark:text-[#9F9A90] mb-3" />
                <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                  Ready to generate
                </p>
                <p className="mt-1 text-xs text-[#6B6862] dark:text-[#9F9A90] max-w-sm leading-relaxed">
                  Complete the fields on the left and click{' '}
                  {tool.isImageTool ? 'Generate Image' : 'Generate Output'} to stream a response
                  from your selected AI provider.
                </p>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
