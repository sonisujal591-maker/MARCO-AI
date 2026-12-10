import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Download,
  Eraser,
  FileText,
  FlaskConical,
  History,
  KeyRound,
  Layers,
  Loader2,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { getModelMeta, getProviderMeta } from '../shared/providers';
import type {
  ConnectionState,
  ProviderAccountState,
  ProviderId,
  SandboxAttachment,
  SandboxHistoryItem,
  SandboxRunMetrics,
  SavedSandboxPrompt,
} from '../shared/types';
import { ApiError, readFileAsText, runSandboxRequest } from '../services/api';
import { MarkdownView } from './MarkdownView';
import { ProviderLogo } from './ProviderLogo';

interface SandboxViewProps {
  connectedProviders: ProviderAccountState[];
  defaultProvider: ProviderId;
  defaultModel: string;
  onOpenApiManager: () => void;
}

interface SandboxErrorDetail {
  message: string;
  providerName?: string;
  httpStatus?: number;
  connectionState?: ConnectionState;
  code?: string;
  reason?: string;
  suggestedSolution?: string;
}

type SidebarTab = 'models' | 'recent' | 'saved' | 'history';

const SAVED_PROMPTS_STORAGE_KEY = 'cairn_sandbox_saved_prompts_v1';
const SANDBOX_HISTORY_STORAGE_KEY = 'cairn_sandbox_history_v1';
const MAX_SANDBOX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

function loadStoredJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveStoredJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function SandboxView({
  connectedProviders,
  defaultProvider,
  defaultModel,
  onOpenApiManager,
}: SandboxViewProps) {
  const resolveInitialProvider = (): ProviderId => {
    const matched = connectedProviders.find((p) => p.providerId === defaultProvider);
    return matched?.providerId ?? connectedProviders[0]?.providerId ?? defaultProvider;
  };

  const [providerId, setProviderId] = useState<ProviderId>(resolveInitialProvider);
  const providerState =
    connectedProviders.find((s) => s.providerId === providerId) ?? connectedProviders[0];
  const textModels = (providerState?.availableModels ?? []).filter((m) => !m.supportsImageOutput);

  const [modelId, setModelId] = useState<string>(() => {
    const matched = textModels.find((m) => m.id === defaultModel);
    return matched?.id ?? textModels[0]?.id ?? providerState?.selectedModelId ?? defaultModel;
  });

  // Reconcile provider & model strictly against verified connectedProviders
  useEffect(() => {
    if (connectedProviders.length === 0) return;
    const currentConnected = connectedProviders.find((p) => p.providerId === providerId);
    if (!currentConnected) {
      const nextP =
        connectedProviders.find((p) => p.providerId === defaultProvider) ?? connectedProviders[0];
      setProviderId(nextP.providerId);
      const nextTextModels = nextP.availableModels.filter((m) => !m.supportsImageOutput);
      const nextM =
        nextTextModels.find((m) => m.id === defaultModel)?.id ??
        nextTextModels.find((m) => m.id === nextP.selectedModelId)?.id ??
        nextTextModels[0]?.id ??
        nextP.selectedModelId;
      setModelId(nextM);
      return;
    }

    const validTextModels = currentConnected.availableModels.filter((m) => !m.supportsImageOutput);
    if (validTextModels.length > 0 && !validTextModels.some((m) => m.id === modelId)) {
      setModelId(
        validTextModels.find((m) => m.id === currentConnected.selectedModelId)?.id ??
          validTextModels[0].id
      );
    }
  }, [connectedProviders, providerId, modelId, defaultProvider, defaultModel]);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('models');
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);

  const [systemPrompt, setSystemPrompt] = useState(
    'You are a precise technical assistant. Answer clearly and concisely.'
  );
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<SandboxAttachment[]>([]);
  const [paramsExpanded, setParamsExpanded] = useState(false);
  const [temperature, setTemperature] = useState(0.7);
  const [maxOutputTokens, setMaxOutputTokens] = useState(1024);
  const [topP, setTopP] = useState(1);
  const [timeoutMs, setTimeoutMs] = useState(28000);
  const [streamEnabled, setStreamEnabled] = useState(true);
  const [inputMode, setInputMode] = useState<'visual' | 'json'>('visual');
  const [rawJsonText, setRawJsonText] = useState(() =>
    JSON.stringify(
      {
        messages: [
          {
            role: 'system',
            content: 'You are a precise technical assistant. Answer clearly and concisely.',
          },
          {
            role: 'user',
            content: '',
          },
        ],
        model: defaultModel || 'gemini-2.5-flash',
        stream: true,
        temperature: 0.7,
      },
      null,
      2
    )
  );
  const [jsonNotice, setJsonNotice] = useState<string | null>(null);

  const [savingPromptMode, setSavingPromptMode] = useState(false);
  const [savePromptTitle, setSavePromptTitle] = useState('');
  const [promptSavedFlash, setPromptSavedFlash] = useState(false);

  const [savedPrompts, setSavedPrompts] = useState<SavedSandboxPrompt[]>(() =>
    loadStoredJson<SavedSandboxPrompt[]>(SAVED_PROMPTS_STORAGE_KEY, [])
  );
  const [sandboxHistory, setSandboxHistory] = useState<SandboxHistoryItem[]>(() =>
    loadStoredJson<SandboxHistoryItem[]>(SANDBOX_HISTORY_STORAGE_KEY, [])
  );

  const [running, setRunning] = useState(false);
  const [outputText, setOutputText] = useState('');
  const [errorDetail, setErrorDetail] = useState<SandboxErrorDetail | null>(null);
  const [metrics, setMetrics] = useState<SandboxRunMetrics | null>(null);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeProviderMeta = getProviderMeta(providerId);
  const modelMeta =
    getModelMeta(modelId, providerId, textModels) ??
    textModels[0] ?? {
      id: modelId,
      providerId,
      label: modelId || 'Select Model',
      tier: 'quality' as const,
      tierNote: 'Verified connected model',
      contextWindow: 128000,
      maxOutputTokensLimit: 8192,
      supportsStreaming: true,
      supportsTemperature: true,
      supportsSystemPrompt: true,
      supportsPdf: false,
      supportsImageOutput: false,
    };

  const handleProviderChange = (nextProvider: ProviderId) => {
    setProviderId(nextProvider);
    const nextState = connectedProviders.find((s) => s.providerId === nextProvider);
    const validText = (nextState?.availableModels ?? []).filter((m) => !m.supportsImageOutput);
    setModelId(
      validText.find((m) => m.id === nextState?.selectedModelId)?.id ??
        validText[0]?.id ??
        nextState?.selectedModelId ??
        ''
    );
    setErrorDetail(null);
  };

  const handleTierSwitch = (tier: 'fast' | 'quality') => {
    const currentPool = textModels;
    const matchInCurrent = currentPool.find((m) => m.tier === tier);
    if (matchInCurrent) {
      setModelId(matchInCurrent.id);
      return;
    }
    for (const p of connectedProviders) {
      const candidate = p.availableModels.find((m) => !m.supportsImageOutput && m.tier === tier);
      if (candidate) {
        setProviderId(p.providerId);
        setModelId(candidate.id);
        return;
      }
    }
  };

  const inferConnectedProviderForModelId = (targetModelId: string): ProviderId | null => {
    const trimmed = targetModelId.trim();
    if (!trimmed) return null;
    for (const st of connectedProviders) {
      if (st.availableModels?.some((m) => m.id === trimmed)) {
        return st.providerId;
      }
    }
    const curatedHit = getModelMeta(trimmed);
    if (
      curatedHit &&
      connectedProviders.some((p) => p.providerId === curatedHit.providerId)
    ) {
      return curatedHit.providerId;
    }
    const lower = trimmed.toLowerCase();
    const guess: ProviderId | null = lower.startsWith('grok-')
      ? 'xai'
      : lower.startsWith('claude-')
        ? 'anthropic'
        : lower.startsWith('gemini-')
          ? 'gemini'
          : lower.startsWith('deepseek-')
            ? 'deepseek'
            : lower.startsWith('mistral-') || lower.startsWith('codestral')
              ? 'mistral'
              : lower.startsWith('gpt-') || /^o[134](-|$)/.test(lower)
                ? 'openai'
                : trimmed.includes('/')
                  ? 'openrouter'
                  : null;
    if (guess && connectedProviders.some((p) => p.providerId === guess)) {
      return guess;
    }
    return null;
  };

  const applyJsonTextToState = (nextJson: string) => {
    setRawJsonText(nextJson);
    setJsonNotice(null);
    const trimmed = nextJson.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed) as {
        model?: unknown;
        temperature?: unknown;
        stream?: unknown;
        max_tokens?: unknown;
        maxOutputTokens?: unknown;
        top_p?: unknown;
        topP?: unknown;
        messages?: Array<{ role?: unknown; content?: unknown }>;
      };

      if (typeof parsed.model === 'string' && parsed.model.trim()) {
        const nextModel = parsed.model.trim();
        const inferred = inferConnectedProviderForModelId(nextModel);
        if (inferred) setProviderId(inferred);
        setModelId(nextModel);
      }
      if (typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)) {
        setTemperature(Math.min(2, Math.max(0, parsed.temperature)));
      }
      if (typeof parsed.stream === 'boolean') {
        setStreamEnabled(parsed.stream);
      }
      const rawMax = parsed.max_tokens ?? parsed.maxOutputTokens;
      if (typeof rawMax === 'number' && Number.isFinite(rawMax)) {
        setMaxOutputTokens(Math.max(64, Math.min(16384, Math.round(rawMax))));
      }
      const rawTopP = parsed.top_p ?? parsed.topP;
      if (typeof rawTopP === 'number' && Number.isFinite(rawTopP)) {
        setTopP(Math.min(1, Math.max(0.1, rawTopP)));
      }
      if (Array.isArray(parsed.messages)) {
        const sys = parsed.messages
          .filter((m) => m?.role === 'system' && typeof m.content === 'string')
          .map((m) => m.content as string)
          .join('\n\n');
        if (sys) setSystemPrompt(sys);
        const lastUser = [...parsed.messages]
          .reverse()
          .find((m) => m?.role === 'user' && typeof m.content === 'string');
        if (lastUser && typeof lastUser.content === 'string') {
          setPrompt(lastUser.content);
        } else if (parsed.messages.length > 0) {
          setJsonNotice(
            'This JSON messages array has no "user" turn yet. Add a user message before sending.'
          );
        }
      }
    } catch {
      // Allow user to finish editing JSON
    }
  };

  const switchInputMode = (nextMode: 'visual' | 'json') => {
    if (nextMode === inputMode) return;
    if (nextMode === 'json') {
      setRawJsonText(
        JSON.stringify(
          {
            messages: [
              ...(systemPrompt.trim() ? [{ role: 'system', content: systemPrompt.trim() }] : []),
              { role: 'user', content: prompt },
            ],
            model: modelMeta.id,
            stream: streamEnabled,
            temperature: Number(temperature.toFixed(2)),
          },
          null,
          2
        )
      );
      setJsonNotice(null);
    }
    setInputMode(nextMode);
  };

  const appendUserTurnToJson = () => {
    try {
      const parsed = JSON.parse(rawJsonText) as {
        messages?: Array<{ role?: string; content?: string }>;
        [k: string]: unknown;
      };
      const existing = Array.isArray(parsed.messages) ? parsed.messages : [];
      const updated = {
        ...parsed,
        messages: [
          ...existing,
          { role: 'user', content: 'Say hello and introduce yourself.' },
        ],
      };
      applyJsonTextToState(JSON.stringify(updated, null, 2));
    } catch {
      setErrorDetail({ message: 'Fix invalid JSON syntax before appending a user message.' });
    }
  };

  const handleAttachFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    for (const file of files.slice(0, 3)) {
      if (file.size > MAX_SANDBOX_ATTACHMENT_BYTES) {
        setErrorDetail({ message: `"${file.name}" exceeds the 2 MB Sandbox attachment limit.` });
        continue;
      }
      const isText =
        file.type.startsWith('text/') ||
        /\.(txt|md|json|csv|ts|tsx|js|py|log|html|css)$/i.test(file.name);
      if (!isText) {
        setErrorDetail({
          message: 'Sandbox attachments support .txt, .md, .json, .csv, .log, or source code files.',
        });
        continue;
      }
      try {
        const textContent = await readFileAsText(file);
        setAttachments((prev) => [
          ...prev.slice(0, 3),
          {
            id: `sb-att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'text/plain',
            sizeBytes: file.size,
            textContent: textContent.slice(0, 20000),
          },
        ]);
      } catch {
        setErrorDetail({ message: `Could not read "${file.name}".` });
      }
    }
  };

  const recordHistoryItem = (item: SandboxHistoryItem) => {
    setSandboxHistory((prev) => {
      const next = [item, ...prev].slice(0, 30);
      saveStoredJson(SANDBOX_HISTORY_STORAGE_KEY, next);
      return next;
    });
  };

  const executeRun = async (overrideTarget?: { providerId: ProviderId; modelId: string }) => {
    if (connectedProviders.length === 0) {
      setErrorDetail({
        message: 'No AI providers are connected.',
        reason: 'Connect a verified API key in API Manager to run Sandbox requests.',
        suggestedSolution: 'Open API Manager and connect a provider API key.',
      });
      return;
    }

    let text = prompt.trim();
    let parsedMessages:
      | Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
      | undefined;
    let effectiveProviderId = overrideTarget?.providerId ?? providerId;
    let effectiveModelId = overrideTarget?.modelId ?? modelMeta.id;
    let effectiveTemp = temperature;
    let effectiveMaxTokens = Math.min(maxOutputTokens, modelMeta.maxOutputTokensLimit);
    let effectiveTopP = topP;
    let effectiveStream = streamEnabled;

    if (inputMode === 'json') {
      let parsed: {
        model?: unknown;
        temperature?: unknown;
        stream?: unknown;
        max_tokens?: unknown;
        maxOutputTokens?: unknown;
        top_p?: unknown;
        topP?: unknown;
        messages?: Array<{ role?: unknown; content?: unknown }>;
      };
      try {
        parsed = JSON.parse(rawJsonText);
      } catch {
        setErrorDetail({
          message: 'JSON Payload is not valid JSON. Check brackets, quotes, and trailing commas.',
        });
        return;
      }

      if (typeof parsed.model === 'string' && parsed.model.trim()) {
        effectiveModelId = parsed.model.trim();
        effectiveProviderId =
          inferConnectedProviderForModelId(effectiveModelId) ?? effectiveProviderId;
      }
      if (typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)) {
        effectiveTemp = Math.min(2, Math.max(0, parsed.temperature));
      }
      if (typeof parsed.stream === 'boolean') {
        effectiveStream = parsed.stream;
      }
      const rawMax = parsed.max_tokens ?? parsed.maxOutputTokens;
      if (typeof rawMax === 'number' && Number.isFinite(rawMax)) {
        effectiveMaxTokens = Math.max(32, Math.min(16384, Math.round(rawMax)));
      }
      const rawTopP = parsed.top_p ?? parsed.topP;
      if (typeof rawTopP === 'number' && Number.isFinite(rawTopP)) {
        effectiveTopP = Math.min(1, Math.max(0.05, rawTopP));
      }
      if (Array.isArray(parsed.messages)) {
        parsedMessages = parsed.messages
          .filter((m) => m && typeof m.content === 'string' && m.content.trim())
          .map((m) => ({
            role:
              m.role === 'system'
                ? 'system'
                : m.role === 'assistant'
                  ? 'assistant'
                  : 'user',
            content: String(m.content),
          }));
      }
      if (!parsedMessages?.some((m) => m.role === 'user') && !text) {
        setErrorDetail({
          message:
            'Your JSON messages array only contains system messages — add a { "role": "user", "content": "..." } entry before sending.',
        });
        return;
      }
      text = '';
    } else if (!text && attachments.length === 0) {
      setErrorDetail({ message: 'Enter a prompt or attach a file before running a test.' });
      return;
    }

    if (running) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setOutputText('');
    setErrorDetail(null);
    setMetrics(null);

    const requestStartIso = new Date().toISOString();
    const clientStart = performance.now();
    let clientFirstTokenMs: number | null = null;
    let streamedAccum = '';

    const activeProviderObj = connectedProviders.find((p) => p.providerId === effectiveProviderId);
    const activeProviderLabel =
      activeProviderObj?.providerLabel ||
      getProviderMeta(effectiveProviderId)?.name ||
      effectiveProviderId;

    try {
      const res = await runSandboxRequest({
        providerId: effectiveProviderId,
        modelId: effectiveModelId,
        prompt: text,
        systemPrompt: inputMode === 'json' ? '' : systemPrompt,
        messages: parsedMessages,
        attachments:
          attachments.length > 0
            ? attachments.map((a) => ({ name: a.name, textContent: a.textContent }))
            : undefined,
        temperature: effectiveTemp,
        maxOutputTokens: effectiveMaxTokens,
        topP: effectiveTopP,
        timeoutMs,
        stream: effectiveStream,
        signal: controller.signal,
        onChunk: (chunk) => {
          if (clientFirstTokenMs === null) {
            clientFirstTokenMs = Math.round(performance.now() - clientStart);
          }
          streamedAccum += chunk;
          setOutputText((prev) => prev + chunk);
        },
      });

      const finalOutput = !effectiveStream && res.outputText ? res.outputText : streamedAccum;
      if (!effectiveStream && res.outputText) {
        setOutputText(res.outputText);
      }

      const finalMetrics: SandboxRunMetrics = {
        ...res.metrics,
        actualProvider: res.metrics?.actualProvider || activeProviderLabel,
        actualModel: res.metrics?.actualModel || effectiveModelId,
        requestStartTime: res.metrics?.requestStartTime || requestStartIso,
        firstTokenLatencyMs:
          res.metrics?.firstTokenLatencyMs !== undefined
            ? res.metrics.firstTokenLatencyMs
            : effectiveStream
              ? clientFirstTokenMs
              : res.metrics?.latencyMs ?? null,
        latencyMs: res.metrics?.latencyMs ?? Math.round(performance.now() - clientStart),
      };
      setMetrics(finalMetrics);

      const promptSummary =
        text ||
        parsedMessages?.find((m) => m.role === 'user')?.content ||
        attachments.map((a) => a.name).join(', ') ||
        'Sandbox Prompt';
      recordHistoryItem({
        id: `sb-hist-${Date.now()}`,
        providerId: effectiveProviderId,
        providerName: finalMetrics.actualProvider,
        modelId: finalMetrics.actualModel,
        systemPrompt: inputMode === 'json' ? '' : systemPrompt,
        prompt: promptSummary,
        outputPreview: finalOutput.slice(0, 140),
        outputText: finalOutput,
        metrics: finalMetrics,
        createdAt: requestStartIso,
      });
    } catch (err) {
      const isAbort =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof ApiError && err.code === 'REQUEST_ABORTED');

      if (isAbort) {
        setMetrics({
          providerId: effectiveProviderId,
          actualProvider: activeProviderLabel,
          modelId: effectiveModelId,
          actualModel: effectiveModelId,
          httpStatus: 499,
          requestStartTime: requestStartIso,
          firstTokenLatencyMs: clientFirstTokenMs,
          latencyMs: Math.round(performance.now() - clientStart),
          aborted: true,
        });
      } else if (err instanceof ApiError) {
        setErrorDetail({
          message: err.message,
          providerName: err.providerName || activeProviderLabel,
          httpStatus: err.status || 502,
          connectionState: err.connectionState,
          code: err.code,
          reason: err.reason,
          suggestedSolution: err.suggestedSolution,
        });
        setMetrics({
          providerId: effectiveProviderId,
          actualProvider: err.providerName || activeProviderLabel,
          modelId: effectiveModelId,
          actualModel: effectiveModelId,
          httpStatus: err.status || 502,
          requestStartTime: requestStartIso,
          firstTokenLatencyMs: null,
          latencyMs: Math.round(performance.now() - clientStart),
        });
      } else {
        setErrorDetail({
          message: err instanceof Error ? err.message : 'Sandbox request failed.',
          providerName: activeProviderLabel,
          httpStatus: 500,
        });
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const handleQuickRun = () => {
    // Pick fastest verified connected model (prefer current provider first, else any connected)
    const fastInCurrent = textModels.find((m) => m.tier === 'fast');
    let fastProviderId = providerId;
    let fastModelId = fastInCurrent?.id ?? modelMeta.id;

    if (!fastInCurrent) {
      for (const p of connectedProviders) {
        const candidate = p.availableModels.find((m) => !m.supportsImageOutput && m.tier === 'fast');
        if (candidate) {
          fastProviderId = p.providerId;
          fastModelId = candidate.id;
          break;
        }
      }
    }

    setProviderId(fastProviderId);
    setModelId(fastModelId);

    if ((inputMode === 'visual' && prompt.trim()) || (inputMode === 'json' && rawJsonText.trim())) {
      void executeRun({ providerId: fastProviderId, modelId: fastModelId });
    } else {
      promptTextareaRef.current?.focus();
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleClear = () => {
    if (running) return;
    setPrompt('');
    setAttachments([]);
    setOutputText('');
    setErrorDetail(null);
    setMetrics(null);
  };

  const handleClearResult = () => {
    if (running) return;
    setOutputText('');
    setErrorDetail(null);
    setMetrics(null);
  };

  const handleNewTest = () => {
    if (running) abortRef.current?.abort();
    setPrompt('');
    setAttachments([]);
    setSystemPrompt('You are a precise technical assistant. Answer clearly and concisely.');
    setOutputText('');
    setErrorDetail(null);
    setMetrics(null);
  };

  const handleSavePrompt = () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setErrorDetail({ message: 'Enter a prompt before saving to Saved Prompts.' });
      return;
    }
    const title = savePromptTitle.trim() || cleanPrompt.slice(0, 40);
    const nextItem: SavedSandboxPrompt = {
      id: `sb-saved-${Date.now()}`,
      title,
      providerId,
      modelId: modelMeta.id,
      systemPrompt,
      prompt: cleanPrompt,
      temperature,
      maxOutputTokens,
      topP,
      createdAt: new Date().toISOString(),
    };
    const nextList = [nextItem, ...savedPrompts].slice(0, 30);
    setSavedPrompts(nextList);
    saveStoredJson(SAVED_PROMPTS_STORAGE_KEY, nextList);
    setSavePromptTitle('');
    setSavingPromptMode(false);
    setPromptSavedFlash(true);
    setTimeout(() => setPromptSavedFlash(false), 1800);
  };

  const handleLoadSavedPrompt = (item: SavedSandboxPrompt) => {
    const connectedMatch = connectedProviders.find((p) => p.providerId === item.providerId);
    if (connectedMatch) {
      setProviderId(connectedMatch.providerId);
      if (connectedMatch.availableModels.some((m) => m.id === item.modelId)) {
        setModelId(item.modelId);
      }
    }
    setSystemPrompt(item.systemPrompt);
    setPrompt(item.prompt);
    setTemperature(item.temperature);
    setMaxOutputTokens(item.maxOutputTokens);
    setTopP(item.topP);
    setInputMode('visual');
    setErrorDetail(null);
  };

  const handleDeleteSavedPrompt = (id: string) => {
    const next = savedPrompts.filter((p) => p.id !== id);
    setSavedPrompts(next);
    saveStoredJson(SAVED_PROMPTS_STORAGE_KEY, next);
  };

  const handleLoadHistoryItem = (item: SandboxHistoryItem) => {
    const connectedMatch = connectedProviders.find((p) => p.providerId === item.providerId);
    if (connectedMatch) {
      setProviderId(connectedMatch.providerId);
      if (connectedMatch.availableModels.some((m) => m.id === item.modelId)) {
        setModelId(item.modelId);
      }
    }
    if (item.systemPrompt) setSystemPrompt(item.systemPrompt);
    setPrompt(item.prompt);
    setOutputText(item.outputText || item.outputPreview || '');
    setMetrics(item.metrics ?? null);
    setErrorDetail(null);
    setInputMode('visual');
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

  const handleDownload = () => {
    if (!outputText) return;
    const blob = new Blob([outputText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sandbox-${providerId}-${modelMeta.id}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  // STRICT EMPTY STATE WHEN ZERO CONNECTED PROVIDERS
  if (connectedProviders.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
              AI Sandbox
            </h1>
            <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
              Fast Claude-inspired playground for testing connected AI models and inspecting real
              latency, HTTP status, and token telemetry.
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-2xl p-10 text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center mx-auto mb-4 text-[#C25B3A] dark:text-[#D97757]">
            <FlaskConical className="w-6 h-6" />
          </div>
          <h2 className="font-serif text-2xl font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
            No AI providers connected
          </h2>
          <p className="mt-2 text-sm text-[#6B6862] dark:text-[#9F9A90] max-w-md mx-auto leading-relaxed">
            Connect at least one verified AI API key in API Manager to unlock Sandbox model testing,
            live streaming, and telemetry inspection.
          </p>
          <button
            type="button"
            onClick={onOpenApiManager}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            Open API Manager
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
            AI Sandbox
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-[#6B6862] dark:text-[#9F9A90]">
            Fast multi-model playground across your verified connected AI providers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile((v) => !v)}
            className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
          >
            <Layers className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            {sidebarOpenMobile ? 'Hide Library' : 'Models & History'}
          </button>

          <button
            type="button"
            onClick={onOpenApiManager}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:border-[#C25B3A]/60"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            API Manager
          </button>
        </div>
      </div>

      {/* Sandbox Top Control Bar */}
      <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Connected Provider Selector */}
          <div className="flex items-center gap-2">
            <ProviderLogo
              providerId={providerId}
              className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757] shrink-0"
            />
            <select
              id="sb-provider"
              aria-label="Connected Provider"
              value={providerId}
              onChange={(e) => handleProviderChange(e.target.value as ProviderId)}
              className="px-2.5 py-1.5 text-xs sm:text-sm font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413]"
            >
              {connectedProviders.map((p) => (
                <option key={p.providerId} value={p.providerId}>
                  {p.providerLabel || getProviderMeta(p.providerId)?.name || p.providerId}
                </option>
              ))}
            </select>
          </div>

          {/* Connected Model Selector */}
          <select
            id="sb-model"
            aria-label="Connected Model"
            value={modelMeta.id}
            onChange={(e) => setModelId(e.target.value)}
            className="px-2.5 py-1.5 text-xs sm:text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] max-w-[260px]"
          >
            {textModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({m.tier === 'fast' ? 'Fast' : 'Quality'})
              </option>
            ))}
          </select>

          {/* Model Status */}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium ${
              running
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800'
                : errorDetail
                  ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                  : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                running ? 'bg-amber-500 animate-pulse' : errorDetail ? 'bg-red-500' : 'bg-emerald-500'
              }`}
            />
            {running
              ? 'Running'
              : errorDetail?.httpStatus
                ? `HTTP ${errorDetail.httpStatus}`
                : 'Connected'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleQuickRun}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#C25B3A]/40 text-[#C25B3A] dark:text-[#D97757] bg-[#FAF9F5] dark:bg-[#141413] hover:bg-[#C25B3A]/10 disabled:opacity-50 transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            Quick Run
          </button>

          <button
            type="button"
            onClick={handleNewTest}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Test
          </button>
        </div>
      </div>

      {/* Main Claude-Inspired Split Workspace */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* Left Sidebar: Connected Models, Recent Tests, Saved Prompts, History */}
        <aside
          aria-label="Sandbox library"
          className={`${
            sidebarOpenMobile ? 'block' : 'hidden'
          } lg:block w-full lg:w-[272px] shrink-0 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl overflow-hidden`}
        >
          <div className="grid grid-cols-4 border-b border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[11px] font-medium">
            {(
              [
                { id: 'models', label: 'Models' },
                { id: 'recent', label: 'Recent' },
                { id: 'saved', label: 'Saved' },
                { id: 'history', label: 'History' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSidebarTab(tab.id)}
                className={`py-2.5 text-center transition-colors border-b-2 ${
                  sidebarTab === tab.id
                    ? 'border-[#C25B3A] text-[#1F1E1D] dark:text-[#F3F1EA] bg-white dark:bg-[#1F1E1C]'
                    : 'border-transparent text-[#6B6862] dark:text-[#9F9A90] hover:text-[#1F1E1D]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-3 max-h-[540px] overflow-y-auto space-y-3">
            {sidebarTab === 'models' && (
              <div className="space-y-3">
                {connectedProviders.map((prov) => {
                  const provModels = prov.availableModels.filter((m) => !m.supportsImageOutput);
                  return (
                    <div key={prov.providerId} className="space-y-1">
                      <div className="flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B6862] dark:text-[#9F9A90]">
                        <span className="inline-flex items-center gap-1.5">
                          <ProviderLogo
                            providerId={prov.providerId}
                            className="w-3 h-3 text-[#C25B3A] dark:text-[#D97757]"
                          />
                          {prov.providerLabel || activeProviderMeta?.shortName || prov.providerId}
                        </span>
                        <span className="font-mono">{provModels.length}</span>
                      </div>
                      <div className="space-y-1">
                        {provModels.map((m) => {
                          const isSelected =
                            providerId === prov.providerId && modelMeta.id === m.id;
                          return (
                            <button
                              key={`${prov.providerId}-${m.id}`}
                              type="button"
                              onClick={() => {
                                setProviderId(prov.providerId);
                                setModelId(m.id);
                              }}
                              className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                                isSelected
                                  ? 'bg-[#EFECE4] dark:bg-[#2B2926] text-[#1F1E1D] dark:text-[#F3F1EA] font-medium'
                                  : 'text-[#524F4A] dark:text-[#B5B0A6] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]'
                              }`}
                            >
                              <span className="truncate">{m.label}</span>
                              <span className="font-mono text-[10px] uppercase text-[#6B6862] shrink-0">
                                {m.tier}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {sidebarTab === 'recent' && (
              <div className="space-y-1.5">
                {sandboxHistory.slice(0, 6).length === 0 ? (
                  <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] py-6 text-center">
                    No recent Sandbox runs yet.
                  </p>
                ) : (
                  sandboxHistory.slice(0, 6).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleLoadHistoryItem(item)}
                      className="w-full text-left p-2.5 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:border-[#C25B3A]/60 bg-[#FAF9F5] dark:bg-[#141413] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#6B6862]">
                        <span className="truncate">{item.modelId}</span>
                        <span>{item.metrics?.latencyMs ? `${item.metrics.latencyMs}ms` : ''}</span>
                      </div>
                      <p className="text-xs text-[#1F1E1D] dark:text-[#F3F1EA] line-clamp-2">
                        {item.prompt}
                      </p>
                    </button>
                  ))
                )}
              </div>
            )}

            {sidebarTab === 'saved' && (
              <div className="space-y-2">
                {savedPrompts.length === 0 ? (
                  <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] py-6 text-center">
                    Click Save Prompt in the editor to store reusable Sandbox prompts.
                  </p>
                ) : (
                  savedPrompts.map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleLoadSavedPrompt(item)}
                          className="text-left text-xs font-medium text-[#1F1E1D] dark:text-[#F3F1EA] hover:text-[#C25B3A] line-clamp-1"
                        >
                          {item.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedPrompt(item.id)}
                          aria-label={`Delete saved prompt ${item.title}`}
                          className="text-[#6B6862] hover:text-red-600 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] text-[#6B6862] dark:text-[#9F9A90] line-clamp-2">
                        {item.prompt}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {sidebarTab === 'history' && (
              <div className="space-y-2">
                {sandboxHistory.length > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setSandboxHistory([]);
                        saveStoredJson(SANDBOX_HISTORY_STORAGE_KEY, []);
                      }}
                      className="text-[11px] text-red-600 hover:underline"
                    >
                      Clear History
                    </button>
                  </div>
                )}
                {sandboxHistory.length === 0 ? (
                  <div className="py-6 text-center space-y-1.5">
                    <History className="w-5 h-5 text-[#6B6862] mx-auto" />
                    <p className="text-xs text-[#6B6862] dark:text-[#9F9A90]">
                      Sandbox history is empty.
                    </p>
                  </div>
                ) : (
                  sandboxHistory.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleLoadHistoryItem(item)}
                      className="w-full text-left p-2.5 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:border-[#C25B3A]/60 bg-[#FAF9F5] dark:bg-[#141413] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B6862]">
                        <span className="truncate font-medium">{item.providerName}</span>
                        <span className="font-mono">{formatTimeShort(item.createdAt)}</span>
                      </div>
                      <p className="text-xs text-[#1F1E1D] dark:text-[#F3F1EA] line-clamp-2">
                        {item.prompt}
                      </p>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Center + Right Workspace */}
        <div className="flex-1 min-w-0 grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch w-full">
          {/* Prompt Editor Panel */}
          <section
            aria-label="Sandbox prompt editor"
            className="xl:col-span-6 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-4 sm:p-5 flex flex-col space-y-3.5"
          >
            {/* Mode Toggle + Attachments + Parameter Drawer Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => switchInputMode('visual')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    inputMode === 'visual'
                      ? 'bg-white dark:bg-[#272522] text-[#1F1E1D] dark:text-[#F3F1EA] shadow-xs'
                      : 'text-[#6B6862] dark:text-[#9F9A90]'
                  }`}
                >
                  Prompt
                </button>
                <button
                  type="button"
                  onClick={() => switchInputMode('json')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors ${
                    inputMode === 'json'
                      ? 'bg-white dark:bg-[#272522] text-[#1F1E1D] dark:text-[#F3F1EA] shadow-xs'
                      : 'text-[#6B6862] dark:text-[#9F9A90]'
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  JSON Payload
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.json,.csv,.ts,.tsx,.js,.py,.log"
                  multiple
                  onChange={(e) => void handleAttachFiles(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  Attach
                </button>

                <button
                  type="button"
                  onClick={() => setParamsExpanded((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Parameters
                  {paramsExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Expandable Parameter Drawer */}
            {paramsExpanded && (
              <div className="p-3.5 rounded-xl bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                    Model Tier Preference
                  </span>
                  <div className="inline-flex rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => handleTierSwitch('fast')}
                      className={`px-2.5 py-1 rounded-md font-medium ${
                        modelMeta.tier === 'fast'
                          ? 'bg-[#C25B3A] text-white'
                          : 'text-[#6B6862] dark:text-[#9F9A90]'
                      }`}
                    >
                      Fast
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTierSwitch('quality')}
                      className={`px-2.5 py-1 rounded-md font-medium ${
                        modelMeta.tier === 'quality'
                          ? 'bg-[#C25B3A] text-white'
                          : 'text-[#6B6862] dark:text-[#9F9A90]'
                      }`}
                    >
                      Quality
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="sb-temp" className="font-medium">
                        Temperature
                      </label>
                      <span className="font-mono tabular-nums text-[#6B6862]">
                        {modelMeta.supportsTemperature ? temperature.toFixed(2) : 'N/A'}
                      </span>
                    </div>
                    <input
                      id="sb-temp"
                      type="range"
                      min="0"
                      max={providerId === 'anthropic' ? '1' : '2'}
                      step="0.05"
                      disabled={!modelMeta.supportsTemperature}
                      value={temperature}
                      onChange={(e) => setTemperature(Number(e.target.value))}
                      className="w-full accent-[#C25B3A] disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="sb-tokens" className="font-medium">
                        Max Output Tokens
                      </label>
                      <span className="font-mono tabular-nums text-[#6B6862]">
                        {Math.min(maxOutputTokens, modelMeta.maxOutputTokensLimit)}
                      </span>
                    </div>
                    <input
                      id="sb-tokens"
                      type="range"
                      min="64"
                      max={modelMeta.maxOutputTokensLimit}
                      step="64"
                      value={Math.min(maxOutputTokens, modelMeta.maxOutputTokensLimit)}
                      onChange={(e) => setMaxOutputTokens(Number(e.target.value))}
                      className="w-full accent-[#C25B3A]"
                    />
                  </div>

                  <div>
                    <label htmlFor="sb-top-p" className="block font-medium mb-1">
                      Top-P ({topP.toFixed(2)})
                    </label>
                    <input
                      id="sb-top-p"
                      type="range"
                      min="0.1"
                      max="1"
                      step="0.05"
                      value={topP}
                      onChange={(e) => setTopP(Number(e.target.value))}
                      className="w-full accent-[#C25B3A]"
                    />
                  </div>

                  <div className="flex items-end justify-between gap-3">
                    <div className="flex-1">
                      <label htmlFor="sb-timeout" className="block font-medium mb-1">
                        Timeout
                      </label>
                      <select
                        id="sb-timeout"
                        value={timeoutMs}
                        onChange={(e) => setTimeoutMs(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
                      >
                        <option value={10000}>10 sec</option>
                        <option value={28000}>28 sec</option>
                        <option value={45000}>45 sec</option>
                        <option value={60000}>60 sec</option>
                      </select>
                    </div>

                    <label className="flex items-center gap-1.5 font-medium cursor-pointer pb-1.5">
                      <input
                        type="checkbox"
                        checked={streamEnabled}
                        onChange={(e) => setStreamEnabled(e.target.checked)}
                        className="w-4 h-4 accent-[#C25B3A] rounded"
                      />
                      <span>Stream</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* System Prompt */}
            {inputMode === 'visual' && (
              <div>
                <label htmlFor="sb-system" className="block text-xs font-medium mb-1">
                  System Prompt
                </label>
                <textarea
                  id="sb-system"
                  rows={2}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="Optional system instruction..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40"
                />
              </div>
            )}

            {/* Attachment Chips */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] text-xs"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#C25B3A]" />
                    <span className="max-w-[160px] truncate">{att.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      aria-label={`Remove ${att.name}`}
                      className="text-[#6B6862] hover:text-red-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Prompt or JSON Editor */}
            {inputMode === 'visual' ? (
              <textarea
                ref={promptTextareaRef}
                id="sb-prompt"
                aria-label="Sandbox Prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Write a prompt to run against your connected AI model..."
                className="flex-1 min-h-[180px] w-full p-3.5 text-sm rounded-xl border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40 resize-y"
              />
            ) : (
              <div className="flex-1 flex flex-col space-y-2">
                <textarea
                  id="sb-json-payload"
                  aria-label="Raw JSON API Payload"
                  value={rawJsonText}
                  onChange={(e) => applyJsonTextToState(e.target.value)}
                  spellCheck={false}
                  placeholder='Paste OpenAI/xAI JSON payload (e.g. {"messages":[...],"model":"grok-3-latest","stream":false,"temperature":0})'
                  className="flex-1 min-h-[200px] w-full p-3.5 text-xs font-mono rounded-xl border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40 resize-y"
                />
                {jsonNotice && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                    <span>{jsonNotice}</span>
                    <button
                      type="button"
                      onClick={appendUserTurnToJson}
                      className="px-2 py-1 rounded font-medium bg-white dark:bg-[#1F1E1C] border border-amber-300 dark:border-amber-700 hover:bg-amber-100/60"
                    >
                      + Add User Message
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Save Prompt Inline Bar */}
            {savingPromptMode && (
              <div className="flex items-center gap-2 p-2 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27]">
                <input
                  type="text"
                  value={savePromptTitle}
                  onChange={(e) => setSavePromptTitle(e.target.value)}
                  placeholder="Optional title for saved prompt..."
                  className="flex-1 px-2.5 py-1.5 text-xs rounded border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
                />
                <button
                  type="button"
                  onClick={handleSavePrompt}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#C25B3A] rounded-md"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setSavingPromptMode(false)}
                  className="px-2 py-1.5 text-xs text-[#6B6862]"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Action Bar */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void executeRun()}
                disabled={running}
                className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-50 rounded-lg transition-colors"
              >
                {running ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Running...
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    {inputMode === 'json' ? 'Run JSON Payload' : 'Run'}
                  </>
                )}
              </button>

              {running && (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop
                </button>
              )}

              <button
                type="button"
                onClick={handleClear}
                disabled={running}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] disabled:opacity-50 rounded-lg"
              >
                <Eraser className="w-3.5 h-3.5" />
                Clear
              </button>

              <button
                type="button"
                onClick={() => {
                  if (prompt.trim()) {
                    setSavingPromptMode((v) => !v);
                  } else {
                    setErrorDetail({ message: 'Enter a prompt before saving.' });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
              >
                {promptSavedFlash ? (
                  <BookmarkCheck className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Bookmark className="w-3.5 h-3.5" />
                )}
                {promptSavedFlash ? 'Saved' : 'Save Prompt'}
              </button>
            </div>
          </section>

          {/* Response & Telemetry Panel */}
          <section
            aria-label="Sandbox response and telemetry"
            className="xl:col-span-6 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl flex flex-col min-h-[460px]"
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E6E2D8] dark:border-[#2D2B27] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ProviderLogo
                  providerId={providerId}
                  className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757]"
                />
                <h2 className="font-display text-sm font-semibold">AI Response</h2>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {outputText && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-md"
                    >
                      {copied ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-md"
                    >
                      <Download className="w-3 h-3" />
                      Download
                    </button>
                  </>
                )}
                {(outputText || errorDetail) && !running && (
                  <>
                    <button
                      type="button"
                      onClick={() => void executeRun()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-md"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Regenerate
                    </button>
                    <button
                      type="button"
                      onClick={handleClearResult}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-md"
                    >
                      Clear Result
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Honest Telemetry Bar (shows "—" when unavailable) */}
            <div className="px-4 sm:px-5 py-2.5 bg-[#FAF9F5] dark:bg-[#141413] border-b border-[#E6E2D8] dark:border-[#2D2B27] grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4 gap-x-3 gap-y-1.5 text-[11px] font-mono tabular-nums text-[#6B6862] dark:text-[#9F9A90]">
              <span className="whitespace-nowrap">
                Start:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {formatTimeShort(metrics?.requestStartTime)}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                TTFT:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.firstTokenLatencyMs !== null &&
                  metrics?.firstTokenLatencyMs !== undefined
                    ? `${metrics.firstTokenLatencyMs} ms`
                    : '—'}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <Clock className="w-3 h-3 shrink-0 text-[#C25B3A] dark:text-[#D97757]" />
                Total:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.latencyMs !== undefined ? `${metrics.latencyMs} ms` : '—'}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                HTTP:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.httpStatus ?? errorDetail?.httpStatus ?? '—'}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                In Tokens:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.promptTokens ?? '—'}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                Out Tokens:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.completionTokens ?? '—'}
                </strong>
              </span>
              <span className="truncate whitespace-nowrap">
                Provider:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.actualProvider ?? '—'}
                </strong>
              </span>
              <span className="truncate whitespace-nowrap">
                Model:{' '}
                <strong className="text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {metrics?.actualModel ?? '—'}
                </strong>
              </span>
            </div>

            <div className="p-4 sm:p-5 flex-1 overflow-y-auto max-h-[460px]">
              {errorDetail && (
                <div
                  role="alert"
                  className={`p-4 rounded-lg border flex items-start gap-3 text-xs ${
                    errorDetail.httpStatus === 402 ||
                    errorDetail.connectionState === 'BILLING_REQUIRED'
                      ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100'
                      : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
                  }`}
                >
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      errorDetail.httpStatus === 402 ||
                      errorDetail.connectionState === 'BILLING_REQUIRED'
                        ? 'text-amber-700'
                        : 'text-red-600'
                    }`}
                  />
                  <div className="space-y-1.5 flex-1">
                    <p className="font-semibold text-sm">
                      {errorDetail.providerName
                        ? `${errorDetail.providerName} Request Failed`
                        : 'API Request Failed'}
                      {errorDetail.httpStatus ? ` · HTTP ${errorDetail.httpStatus}` : ''}
                    </p>
                    {(errorDetail.connectionState || errorDetail.code) && (
                      <p className="font-mono text-[11px] uppercase tracking-wider opacity-85">
                        State / Code: {errorDetail.connectionState || errorDetail.code}
                      </p>
                    )}
                    <p className="leading-relaxed">
                      <span className="font-semibold">Reason: </span>
                      {errorDetail.reason || errorDetail.message}
                    </p>
                    {errorDetail.suggestedSolution && (
                      <p className="leading-relaxed">
                        <span className="font-semibold">Suggested Solution: </span>
                        {errorDetail.suggestedSolution}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={onOpenApiManager}
                      className="mt-1 inline-flex items-center px-2.5 py-1 text-[11px] font-medium rounded border border-current/25 hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      Open API Manager
                    </button>
                  </div>
                </div>
              )}

              {running && !outputText ? (
                <div className="space-y-3 animate-pulse py-2" aria-busy="true">
                  <div className="h-3.5 w-3/4 bg-[#E6E2D8] dark:bg-[#2D2B27] rounded" />
                  <div className="h-3.5 w-full bg-[#E6E2D8] dark:bg-[#2D2B27] rounded" />
                  <div className="h-3.5 w-5/6 bg-[#E6E2D8] dark:bg-[#2D2B27] rounded" />
                </div>
              ) : outputText ? (
                <div className="space-y-1">
                  <MarkdownView content={outputText} />
                  {running && (
                    <span
                      aria-label="Streaming response"
                      className="inline-block w-2 h-4 bg-[#C25B3A] dark:bg-[#D97757] animate-pulse align-middle ml-0.5 rounded-xs"
                    />
                  )}
                </div>
              ) : !errorDetail ? (
                <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-4">
                  <FlaskConical className="w-8 h-8 text-[#6B6862] mb-2.5" />
                  <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                    Ready to test {modelMeta.label}
                  </p>
                  <p className="mt-1 text-xs text-[#6B6862] dark:text-[#9F9A90] max-w-xs leading-relaxed">
                    Enter a prompt or JSON payload, attach context files if needed, and click Run to
                    stream live output and inspect real telemetry.
                  </p>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
