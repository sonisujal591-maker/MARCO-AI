import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  ChevronDown,
  ChevronRight,
  CloudSun,
  Code2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  Home,
  Image as ImageIcon,
  LogIn,
  MapPin,
  Menu,
  Mic,
  MicOff,
  Paperclip,
  Pencil,
  RefreshCw,
  Send,
  Settings,
  Share2,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Square,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import {
  classifyModel,
  estimateMessageCostUsd,
  estimateTokens,
  isChatCapableModel,
} from '../../shared/modelClassifier';
import { MAX_FILE_SIZE_BYTES } from '../../shared/schemas';
import type {
  ArtifactPayload,
  BillingStatusResponse,
  CentralAiPublicConfig,
  ChatMessage,
  Conversation,
  GuestConfig,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoCatalogModel,
  MarcoSettings,
  Project,
  ProviderSummary,
  UploadedFilePayload,
  UserPublic,
} from '../../shared/types';
import {
  ApiClientError,
  type StudioCapabilities,
  fetchPlacesCardData,
  fetchWeatherCardData,
  generateImage,
  streamChatCompletion,
} from '../services/api';
import { exportChatDocumentInBrowser } from '../utils/clientDocExport';
import { extractFilesInBrowser } from '../utils/clientFileParser';
import { MarcoLogo } from './MarcoLogo';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ModelDropdown } from './ModelDropdown';
import { ProviderLogo } from './ProviderLogo';
import { encodeSharePayload } from '../utils/shareLink';

const ArtifactPanel = lazy(() =>
  import('./ArtifactPanel').then((m) => ({ default: m.ArtifactPanel }))
);

interface ChatViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  guestConfig: GuestConfig;
  centralAi?: CentralAiPublicConfig | null;
  capabilities?: StudioCapabilities | null;
  imageModels?: MarcoCatalogModel[];
  catalogModels?: MarcoCatalogModel[];
  conversation: Conversation;
  providers: ProviderSummary[];
  keys: IntegrationKeyStatus[];
  settings: MarcoSettings;
  activeProject: Project | null;
  draftInsertText: string | null;
  focusComposerSignal?: number;
  onConsumeDraftInsert: () => void;
  onUpdateConversation: (
    conv: Conversation,
    options?: { persist?: boolean; skipBillingRefresh?: boolean }
  ) => void;
  onModelChange: (providerId: LlmProviderId, modelId: string) => void;
  onSyncModels: () => Promise<void>;
  onRefreshBilling: () => void;
  onReturnHome: () => void;
  onOpenHero?: () => void;
  onOpenPricing: () => void;
  onOpenSettings: () => void;
  onOpenSignIn: () => void;
  onOpenMobileMenu: () => void;
}

const SUGGESTION_CARDS = [
  {
    title: 'Design a resilient system',
    prompt:
      'Compare a modular monolith vs event-driven microservices for a 10-person engineering team. Include a Mermaid architecture diagram.',
  },
  {
    title: 'Build a live code artifact',
    prompt:
      'Create a sleek, self-contained HTML + CSS + JS Pomodoro focus timer widget with dark styling and sound-free visual progress.',
  },
  {
    title: 'Analyze & visualize data',
    prompt:
      'Generate a realistic quarterly SaaS metrics breakdown in a Markdown table plus a Chart.js JSON block showing MRR growth.',
  },
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  currentUser,
  billing,
  guestConfig,
  centralAi,
  capabilities,
  imageModels = [],
  catalogModels = [],
  conversation,
  providers,
  keys,
  settings,
  activeProject,
  draftInsertText,
  focusComposerSignal = 0,
  onConsumeDraftInsert,
  onUpdateConversation,
  onModelChange,
  onSyncModels,
  onRefreshBilling,
  onReturnHome,
  onOpenHero,
  onOpenPricing,
  onOpenSettings,
  onOpenSignIn,
  onOpenMobileMenu,
}) => {
  const strings = UI_STRINGS[settings.language];
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<UploadedFilePayload[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [hasFirstToken, setHasFirstToken] = useState(false);
  const [thinkingElapsedMs, setThinkingElapsedMs] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [modalError, setModalError] = useState<{
    title: string;
    message: string;
    providerMessage?: string;
    meta?: string;
  } | null>(null);
  const [retryingNotice, setRetryingNotice] = useState<{
    attempt: number;
    maxRetries: number;
    waitMs: number;
    retryAfterSeconds?: number;
    message: string;
  } | null>(null);
  const [modelSwitchNotice, setModelSwitchNotice] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareTarget, setCompareTarget] = useState<{
    providerId: LlmProviderId;
    modelId: string;
  }>({ providerId: 'openrouter', modelId: '' });
  const [webSearchActive, setWebSearchActive] = useState(false);
  const [imageModeActive, setImageModeActive] = useState(false);
  const [selectedImageModelId, setSelectedImageModelId] = useState<string>('');
  const [showSystemPromptBar, setShowSystemPromptBar] = useState(false);
  const [systemPromptDraft, setSystemPromptDraft] = useState(conversation.systemPrompt || '');
  const [editingLastUser, setEditingLastUser] = useState(false);
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [artifact, setArtifact] = useState<ArtifactPayload | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [utilityQuery, setUtilityQuery] = useState('');
  const [weatherResult, setWeatherResult] = useState<{
    location: string;
    tempC: number;
    feelsLikeC: number;
    humidity: number;
    windMps: number;
    condition: string;
  } | null>(null);
  const [placesResult, setPlacesResult] = useState<
    Array<{ name: string; address: string; rating: number | null; reviews: number | null }> | null
  >(null);

  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const isGuest = !currentUser;
  const maxUploadLimitBytes = guestConfig.maxUploadBytes || MAX_FILE_SIZE_BYTES;
  const hasSearchKey =
    Boolean(capabilities?.search) ||
    keys.some((k) => (k.id === 'tavily' || k.id === 'brave') && k.connected);
  const hasImageKey =
    Boolean(capabilities?.image || imageModels.length > 0) ||
    keys.some(
      (k) =>
        (k.id === 'openai' ||
          k.id === 'gemini' ||
          k.id === 'fal_ai' ||
          k.id === 'replicate' ||
          k.id === 'stability') &&
        k.connected
    );
  const hasWeatherKey =
    Boolean(capabilities?.weather) ||
    keys.some((k) => k.id === 'openweather' && k.connected);
  const hasPlacesKey =
    Boolean(capabilities?.places) ||
    keys.some((k) => k.id === 'google_places' && k.connected);
  const isCentralReady = Boolean(
    centralAi?.configured && centralAi.models.some((m) => m.enabled)
  );
  const anyConnectedProvider =
    isCentralReady || providers.some((p) => p.connected && p.models.length > 0);
  const activeCentralSlot = centralAi?.models.find((m) => m.id === conversation.modelId);

  useEffect(() => {
    if (imageModels.length === 0) {
      setSelectedImageModelId('');
      return;
    }
    if (!imageModels.some((m) => m.id === selectedImageModelId)) {
      const def = imageModels.find((m) => m.isDefault) || imageModels[0];
      setSelectedImageModelId(def.id);
    }
  }, [imageModels, selectedImageModelId]);

  // Sync draft prompt insertion from Prompt Library
  useEffect(() => {
    if (draftInsertText) {
      setInput((prev) => (prev ? `${prev}\n${draftInsertText}` : draftInsertText));
      onConsumeDraftInsert();
      textareaRef.current?.focus();
    }
  }, [draftInsertText, onConsumeDraftInsert]);

  // Focus composer smoothly when navigating from Hero -> Chat
  useEffect(() => {
    if (focusComposerSignal > 0) {
      const id = window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [focusComposerSignal]);

  useEffect(() => {
    setSystemPromptDraft(conversation.systemPrompt || '');
  }, [conversation.id, conversation.systemPrompt]);

  // Pick a second connected model automatically for Compare Mode
  useEffect(() => {
    const centralCandidates = isCentralReady
      ? (centralAi?.models.filter((m) => m.enabled) || []).map((slot) => ({
          providerId: 'openrouter' as LlmProviderId,
          id: slot.id,
        }))
      : [];
    const providerModels = providers
      .filter((p) => p.id !== 'openrouter' && p.connected)
      .flatMap((p) => p.models.filter(isChatCapableModel))
      .map((m) => ({ providerId: m.providerId, id: m.id }));
    const allModels = [...centralCandidates, ...providerModels];
    const alternate =
      allModels.find(
        (m) => m.providerId !== conversation.providerId || m.id !== conversation.modelId
      ) || allModels[0];
    if (alternate) {
      setCompareTarget({ providerId: alternate.providerId, modelId: alternate.id });
    } else {
      setCompareTarget({ providerId: 'openrouter', modelId: '' });
    }
  }, [centralAi, isCentralReady, providers, conversation.providerId, conversation.modelId]);

  // Never auto-switch models without explicit user permission.

  // Live "Thinking... (Xs)" elapsed timer until first token
  useEffect(() => {
    if (!isGenerating || hasFirstToken) return;
    const started = Date.now();
    setThinkingElapsedMs(0);
    const id = setInterval(() => {
      setThinkingElapsedMs(Date.now() - started);
    }, 100);
    return () => clearInterval(id);
  }, [isGenerating, hasFirstToken]);

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  // Group compare-mode paired assistant replies
  const renderedRows = useMemo(() => {
    const rows: Array<
      | { kind: 'single'; msg: ChatMessage; idx: number }
      | { kind: 'compare'; left: ChatMessage; right: ChatMessage; idx: number }
    > = [];
    const consumed = new Set<string>();

    conversation.messages.forEach((msg, idx) => {
      if (consumed.has(msg.id)) return;
      if (msg.role === 'assistant' && msg.comparePeerId) {
        const peer = conversation.messages.find((m) => m.id === msg.comparePeerId);
        if (peer) {
          consumed.add(msg.id);
          consumed.add(peer.id);
          rows.push({ kind: 'compare', left: msg, right: peer, idx });
          return;
        }
      }
      consumed.add(msg.id);
      rows.push({ kind: 'single', msg, idx });
    });

    return rows;
  }, [conversation.messages]);

  const rowVirtualizer = useVirtualizer({
    count: renderedRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 180,
    overscan: 6,
  });

  useEffect(() => {
    if (renderedRows.length === 0) return;
    const el = scrollParentRef.current;
    if (!el) return;
    rowVirtualizer.scrollToIndex(renderedRows.length - 1, { align: 'end' });
  }, [renderedRows.length, isGenerating, rowVirtualizer]);

  const findModelMeta = (providerId: LlmProviderId, modelId: string) => {
    const prov = providers.find((p) => p.id === providerId);
    return (
      prov?.models.find((m) => m.id === modelId) ||
      prov?.hiddenModels.find((m) => m.id === modelId)
    );
  };

  const handleFilesSelected = async (files: File[]) => {
    if (files.length === 0) return;
    setUploadingFiles(true);
    setErrorBanner(null);
    try {
      const processed = await extractFilesInBrowser(files, maxUploadLimitBytes);
      setAttachments((prev) => [...prev, ...processed].slice(0, 6));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to parse file in browser.');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      await handleFilesSelected(imageFiles);
    }
  };

  const buildEffectiveSystemPrompt = () => {
    const parts: string[] = [];
    if (settings.systemPrompt.trim()) parts.push(settings.systemPrompt.trim());
    if (activeProject?.customInstruction?.trim()) {
      parts.push(
        `Project instructions (${activeProject.name}):\n${activeProject.customInstruction.trim()}`
      );
    }
    if (activeProject?.files && activeProject.files.length > 0) {
      const projectFilesCtx = activeProject.files
        .filter((f) => f.extractedText)
        .map((f) => `[Project File: ${f.name}]\n${f.extractedText}`)
        .join('\n\n');
      if (projectFilesCtx) parts.push(projectFilesCtx);
    }
    if (conversation.systemPrompt?.trim()) {
      parts.push(conversation.systemPrompt.trim());
    }
    return parts.join('\n\n');
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setIsGenerating(false);
  };

  const runSingleStream = async (opts: {
    targetConv: Conversation;
    historyMessages: ChatMessage[];
    providerId: LlmProviderId;
    modelId: string;
    assistantMsgId: string;
    comparePeerId?: string;
    signal: AbortSignal;
    onUpdateConv: (updater: (c: Conversation) => Conversation, persist?: boolean) => void;
  }) => {
    const startedAt = Date.now();
    let accText = '';
    let accReasoning = '';
    let receivedFirst = false;

    const modelMeta = findModelMeta(opts.providerId, opts.modelId);
    const inputTextForTokens = opts.historyMessages.map((m) => m.content).join('\n');

    const completion = await streamChatCompletion({
      providerId: opts.providerId,
      modelId: opts.modelId,
      messages: opts.historyMessages.map((m) => ({
        role: m.role,
        content: m.content,
        attachments: m.attachments?.map((a, idx) => ({
          id: `${m.id}-${idx}`,
          name: a.name,
          mimeType: a.kind === 'image' ? 'image/png' : 'text/plain',
          sizeBytes: 0,
          kind: a.kind,
          imageDataUrl: a.imageDataUrl,
        })),
      })),
      temperature: settings.temperature,
      maxTokens: settings.maxTokens,
      topP: settings.topP,
      systemPrompt: buildEffectiveSystemPrompt(),
      useWebSearch: webSearchActive && hasSearchKey,
      signal: opts.signal,
      onRetry: (info) => {
        setRetryingNotice(info);
      },
      onReasoning: (chunk) => {
        setRetryingNotice(null);
        if (!receivedFirst) {
          receivedFirst = true;
          setHasFirstToken(true);
        }
        accReasoning += chunk;
        opts.onUpdateConv(
          (c) => ({
            ...c,
            messages: c.messages.map((msg) =>
              msg.id === opts.assistantMsgId ? { ...msg, reasoning: accReasoning } : msg
            ),
          }),
          false
        );
      },
      onChunk: (chunk) => {
        setRetryingNotice(null);
        if (!receivedFirst) {
          receivedFirst = true;
          setHasFirstToken(true);
        }
        accText += chunk;
        opts.onUpdateConv(
          (c) => ({
            ...c,
            messages: c.messages.map((msg) =>
              msg.id === opts.assistantMsgId ? { ...msg, content: accText } : msg
            ),
          }),
          false
        );
      },
      onSources: (sources) => {
        opts.onUpdateConv(
          (c) => ({
            ...c,
            messages: c.messages.map((msg) =>
              msg.id === opts.assistantMsgId ? { ...msg, sources } : msg
            ),
          }),
          false
        );
      },
    });

    const promptTokens = completion.promptTokens ?? estimateTokens(inputTextForTokens);
    const completionTokens = completion.completionTokens ?? estimateTokens(accText);
    const cost = estimateMessageCostUsd(promptTokens, completionTokens, modelMeta);

    opts.onUpdateConv(
      (c) => ({
        ...c,
        updatedAt: new Date().toISOString(),
        messages: c.messages.map((msg) =>
          msg.id === opts.assistantMsgId
            ? {
                ...msg,
                content: accText || msg.content,
                reasoning: accReasoning || msg.reasoning,
                sources: completion.sources.length > 0 ? completion.sources : msg.sources,
                metrics: {
                  promptTokens,
                  completionTokens,
                  estimatedCostUsd: cost,
                  responseTimeMs: completion.responseTimeMs || Date.now() - startedAt,
                },
              }
            : msg
        ),
      }),
      true
    );
  };

  const handleSend = async (overridePrompt?: string, replaceHistory?: ChatMessage[]) => {
    const rawPrompt = (overridePrompt ?? input).trim();
    if (!rawPrompt && attachments.length === 0) return;
    if (isGenerating) return;

    setErrorBanner(null);
    setModalError(null);

    const raiseChatError = (
      title: string,
      message: string,
      extra?: { providerMessage?: string; meta?: string }
    ) => {
      setErrorBanner(
        extra?.providerMessage ? `${message} (${extra.providerMessage})` : message
      );
      setModalError({
        title,
        message,
        ...(extra?.providerMessage ? { providerMessage: extra.providerMessage } : {}),
        ...(extra?.meta ? { meta: extra.meta } : {}),
      });
    };

    // Image generation mode
    if (imageModeActive && !overridePrompt) {
      if (!hasImageKey) {
        raiseChatError(
          'Image API Not Connected',
          'No image generation key connected. Connect OpenAI, Google Gemini, fal.ai, Replicate, or Stability AI in Settings.'
        );
        return;
      }
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: rawPrompt,
        createdAt: new Date().toISOString(),
      };
      const nextConv: Conversation = {
        ...conversation,
        title: conversation.messages.length === 0 ? rawPrompt.slice(0, 48) : conversation.title,
        updatedAt: new Date().toISOString(),
        messages: [...conversation.messages, userMsg],
      };
      onUpdateConversation(nextConv);
      setInput('');
      setIsGenerating(true);
      setHasFirstToken(false);
      const started = Date.now();
      try {
        const selectedImgCatalog =
          imageModels.find((m) => m.id === selectedImageModelId) || imageModels[0] || null;

        type SupportedImageProvider = 'openai' | 'gemini' | 'fal_ai' | 'replicate' | 'stability';
        const isImgProvider = (id: string): id is SupportedImageProvider =>
          id === 'openai' ||
          id === 'gemini' ||
          id === 'fal_ai' ||
          id === 'replicate' ||
          id === 'stability';

        const chosenImageProvider: SupportedImageProvider | undefined =
          selectedImgCatalog && isImgProvider(selectedImgCatalog.providerId)
            ? selectedImgCatalog.providerId
            : (conversation.providerId === 'openai' || conversation.providerId === 'gemini') &&
              providers.find((p) => p.id === conversation.providerId)?.connected
            ? conversation.providerId
            : providers.find((p) => p.id === 'openai' && p.connected)
            ? 'openai'
            : providers.find((p) => p.id === 'gemini' && p.connected)
            ? 'gemini'
            : undefined;

        if (!chosenImageProvider) {
          throw new Error(
            'No connected image API was found for the selected model. Connect one in Settings.'
          );
        }

        const imgRes = await generateImage({
          providerId: chosenImageProvider,
          modelId: selectedImgCatalog?.rawModelId,
          prompt: rawPrompt,
        });
        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `Generated image for: **${rawPrompt}**`,
          providerId:
            imgRes.providerId === 'openai' || imgRes.providerId === 'gemini'
              ? imgRes.providerId
              : 'openrouter',
          modelId: imgRes.modelId,
          generatedImage: {
            dataUrl: imgRes.dataUrl,
            prompt: rawPrompt,
            modelId: imgRes.modelId,
            providerId: imgRes.providerId,
          },
          metrics: {
            promptTokens: estimateTokens(rawPrompt),
            completionTokens: 0,
            estimatedCostUsd: 0.04,
            responseTimeMs: Date.now() - started,
          },
          createdAt: new Date().toISOString(),
        };
        onUpdateConversation({
          ...nextConv,
          updatedAt: new Date().toISOString(),
          messages: [...nextConv.messages, assistantMsg],
        });
      } catch (err) {
        raiseChatError(
          'Image Generation Failed',
          err instanceof Error ? err.message : 'Unable to generate an image right now.'
        );
      } finally {
        setIsGenerating(false);
        onRefreshBilling();
      }
      return;
    }

    const activeProviderId = conversation.providerId;
    const activeModelId = conversation.modelId;

    const activeProvObj = providers.find((p) => p.id === activeProviderId);
    const canRouteCentral = isCentralReady && activeProviderId === 'openrouter';
    if (!activeModelId || (!canRouteCentral && !activeProvObj?.connected)) {
      raiseChatError(
        'API Not Connected',
        'No API is connected for the selected model. Add and connect your own API key in Settings → Universal API Connection.'
      );
      return;
    }

    const currentClassified =
      findModelMeta(activeProviderId, activeModelId) ||
      classifyModel(activeProviderId, activeModelId);
    if (!isChatCapableModel(currentClassified) && activeProvObj?.connected) {
      raiseChatError(
        'Non-Chat Model Selected',
        `Selected model "${activeModelId}" does not support text chat. Please select another chat-capable model from the model dropdown or Settings.`
      );
      return;
    }

    if (compareMode && (!compareTarget.modelId || !anyConnectedProvider)) {
      raiseChatError(
        'Compare Model Not Connected',
        'Select a connected Model B for Compare Mode or disable Compare Mode.'
      );
      return;
    }

    const baseMessages = replaceHistory ?? conversation.messages;
    const promptWithFiles =
      attachments.length > 0 && !replaceHistory
        ? `${rawPrompt || 'Analyze the attached files.'}${attachments
            .filter((a) => a.kind === 'text' && a.extractedText)
            .map((a) => `\n\n[Attached file: ${a.name}]\n${a.extractedText}`)
            .join('')}`
        : rawPrompt;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: promptWithFiles,
      attachments:
        !replaceHistory && attachments.length > 0
          ? attachments.map((a) => ({
              name: a.name,
              kind: a.kind,
              imageDataUrl: a.imageDataUrl,
            }))
          : undefined,
      createdAt: new Date().toISOString(),
    };

    const primaryAssistantId = crypto.randomUUID();
    const secondaryAssistantId = compareMode ? crypto.randomUUID() : undefined;

    const placeholderMessages: ChatMessage[] = [
      {
        id: primaryAssistantId,
        role: 'assistant',
        content: '',
        providerId: activeProviderId,
        modelId: activeModelId,
        comparePeerId: secondaryAssistantId,
        createdAt: new Date().toISOString(),
      },
    ];
    if (secondaryAssistantId) {
      placeholderMessages.push({
        id: secondaryAssistantId,
        role: 'assistant',
        content: '',
        providerId: compareTarget.providerId,
        modelId: compareTarget.modelId,
        comparePeerId: primaryAssistantId,
        createdAt: new Date().toISOString(),
      });
    }

    const historyForModel = replaceHistory ? replaceHistory : [...baseMessages, userMsg];
    let workingConv: Conversation = {
      ...conversation,
      providerId: activeProviderId,
      modelId: activeModelId,
      title:
        conversation.messages.length === 0
          ? (rawPrompt || attachments[0]?.name || 'New chat').slice(0, 48)
          : conversation.title,
      updatedAt: new Date().toISOString(),
      messages: replaceHistory
        ? [...replaceHistory, ...placeholderMessages]
        : [...baseMessages, userMsg, ...placeholderMessages],
    };

    onUpdateConversation(workingConv, { persist: true, skipBillingRefresh: true });
    if (!overridePrompt && !replaceHistory) {
      setInput('');
      setAttachments([]);
    }
    setEditingLastUser(false);
    setIsGenerating(true);
    setHasFirstToken(false);

    const controller = new AbortController();
    abortRef.current = controller;

    const applyUpdate = (
      updater: (c: Conversation) => Conversation,
      persist = false
    ) => {
      workingConv = updater(workingConv);
      onUpdateConversation(workingConv, { persist, skipBillingRefresh: true });
    };

    try {
      const tasks: Array<Promise<void>> = [
        runSingleStream({
          targetConv: workingConv,
          historyMessages: historyForModel,
          providerId: activeProviderId,
          modelId: activeModelId,
          assistantMsgId: primaryAssistantId,
          comparePeerId: secondaryAssistantId,
          signal: controller.signal,
          onUpdateConv: applyUpdate,
        }),
      ];

      if (secondaryAssistantId) {
        tasks.push(
          runSingleStream({
            targetConv: workingConv,
            historyMessages: historyForModel,
            providerId: compareTarget.providerId,
            modelId: compareTarget.modelId,
            assistantMsgId: secondaryAssistantId,
            comparePeerId: primaryAssistantId,
            signal: controller.signal,
            onUpdateConv: applyUpdate,
          })
        );
      }

      await Promise.all(tasks);
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err instanceof ApiClientError && err.modelHidden) {
          onSyncModels().catch(() => undefined);
        }
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Something went wrong generating a response. Please retry.';
        let title = 'API Request Failed';
        let meta: string | undefined;
        let providerMessage: string | undefined;
        if (err instanceof ApiClientError) {
          providerMessage = err.providerMessage;
          if (err.rateLimitCause === 'credits_exhausted') title = 'Credits Exhausted';
          else if (err.rateLimitCause === 'quota_exhausted') title = 'Quota Exhausted';
          else if (err.rateLimitCause === 'provider_restriction') title = 'Provider Restricted';
          else if (err.rateLimitCause === 'rate_limit' || err.status === 429) {
            title = 'Rate Limit Reached';
          }
          const parts: string[] = [];
          if (err.status) parts.push(`HTTP ${err.status}`);
          if (typeof err.retryAttempts === 'number' && err.retryAttempts > 0) {
            parts.push(`Retries attempted: ${err.retryAttempts}`);
          }
          if (typeof err.retryAfterSeconds === 'number') {
            parts.push(`Retry-After: ${err.retryAfterSeconds}s`);
          }
          if (parts.length > 0) meta = parts.join(' • ');
        }
        raiseChatError(title, errMsg, { providerMessage, meta });
        applyUpdate(
          (c) => ({
            ...c,
            messages: c.messages.filter(
              (m) =>
                (m.id !== primaryAssistantId && m.id !== secondaryAssistantId) ||
                m.content.trim().length > 0
            ),
          }),
          true
        );
      } else {
        applyUpdate(
          (c) => ({
            ...c,
            updatedAt: new Date().toISOString(),
            messages: c.messages.filter(
              (m) =>
                (m.id !== primaryAssistantId && m.id !== secondaryAssistantId) ||
                m.content.trim().length > 0
            ),
          }),
          true
        );
      }
    } finally {
      setRetryingNotice(null);
      setIsGenerating(false);
      abortRef.current = null;
      if (currentUser) {
        onRefreshBilling();
      }
    }
  };

  const handleRegenerate = () => {
    const msgs = conversation.messages;
    if (msgs.length === 0 || isGenerating) return;
    let cutIndex = msgs.length;
    while (cutIndex > 0 && msgs[cutIndex - 1].role === 'assistant') {
      cutIndex--;
    }
    const historyUpToUser = msgs.slice(0, cutIndex);
    if (historyUpToUser.length === 0) return;
    handleSend(historyUpToUser[historyUpToUser.length - 1].content, historyUpToUser);
  };

  const handleEditLastUser = () => {
    const lastUserIdx = [...conversation.messages]
      .reverse()
      .findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const realIdx = conversation.messages.length - 1 - lastUserIdx;
    const msg = conversation.messages[realIdx];
    setInput(msg.content);
    setEditingLastUser(true);
    onUpdateConversation({
      ...conversation,
      messages: conversation.messages.slice(0, realIdx),
    });
    textareaRef.current?.focus();
  };

  const handleMakeVariation = async (prompt: string) => {
    setImageModeActive(true);
    await handleSend(`Create a fresh creative variation of: ${prompt}`);
  };

  const handleCopyMessage = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedMessageId(id);
    setTimeout(() => setCopiedMessageId(null), 1600);
  };

  const handleSpeakMessage = (id: string, text: string) => {
    if (!('speechSynthesis' in window)) return;
    if (speakingMessageId === id) {
      window.speechSynthesis.cancel();
      setSpeakingMessageId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/```[\s\S]*?```/g, 'Code block omitted.'));
    utter.onend = () => setSpeakingMessageId(null);
    utter.onerror = () => setSpeakingMessageId(null);
    setSpeakingMessageId(id);
    window.speechSynthesis.speak(utter);
  };

  const toggleVoiceInput = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      setErrorBanner('Voice input is not supported in this browser.');
      return;
    }
    if (isListeningVoice && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListeningVoice(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = settings.language === 'gu' ? 'gu-IN' : 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript || '';
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onend = () => setIsListeningVoice(false);
    rec.onerror = () => setIsListeningVoice(false);
    recognitionRef.current = rec;
    setIsListeningVoice(true);
    rec.start();
  };

  const handleExport = async (format: 'md' | 'pdf' | 'docx' | 'pptx' | 'xlsx') => {
    setShowExportMenu(false);
    if (conversation.messages.length === 0) return;
    try {
      await exportChatDocumentInBrowser({
        format,
        title: conversation.title || 'MARCO AI Conversation',
        messages: conversation.messages.map((m) => ({
          role: m.role,
          content: m.content,
          modelId: m.modelId,
          createdAt: m.createdAt,
        })),
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleShare = async () => {
    if (conversation.messages.length === 0) return;
    try {
      const encoded = encodeSharePayload(conversation);
      const url = `${window.location.origin}/#share=${encoded}`;
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      setErrorBanner('Unable to copy share link to clipboard.');
    }
  };

  const lastUserMessageId = useMemo(() => {
    const rev = [...conversation.messages].reverse().find((m) => m.role === 'user');
    return rev?.id || null;
  }, [conversation.messages]);

  const renderAssistantCard = (m: ChatMessage, isLastInChat: boolean) => {
    const isEmptyStreaming = isGenerating && !m.content && !m.reasoning && !m.generatedImage;
    const isReasoningOpen = Boolean(expandedReasoning[m.id]);

    return (
      <div
        key={m.id}
        className="rounded-2xl border border-slate-200/85 dark:border-white/[0.08] bg-white/90 dark:bg-[#0D0F16]/90 backdrop-blur-md p-4 sm:p-5 space-y-3 animate-marco-fade shadow-xs"
      >
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-[#8E99B2]">
          <div className="flex items-center gap-2">
            {m.providerId && <ProviderLogo providerId={m.providerId} className="w-3.5 h-3.5 text-[#E8805A]" />}
            <span className="font-semibold text-slate-900 dark:text-[#F5F6FA]">
              {catalogModels.find((c) => c.rawModelId === m.modelId)?.displayName ||
                m.modelId ||
                'MARCO AI'}
            </span>
          </div>
          {m.metrics && (
            <div className="flex items-center gap-2 font-mono-code text-[11px] tabular-nums">
              <span>{(m.metrics.responseTimeMs / 1000).toFixed(2)}s</span>
              <span>•</span>
              <span>{m.metrics.promptTokens + m.metrics.completionTokens} tok</span>
              <span>•</span>
              <span>${m.metrics.estimatedCostUsd.toFixed(5)}</span>
            </div>
          )}
        </div>

        {isEmptyStreaming && (
          <div className="space-y-1 py-1">
            <div className="flex items-center gap-2 text-xs text-[#E8805A] font-mono-code tabular-nums">
              <span className="w-2 h-2 rounded-full bg-[#E8805A] animate-pulse" />
              <span>
                {strings.thinking}... ({(thinkingElapsedMs / 1000).toFixed(1)}s)
              </span>
            </div>
            {retryingNotice && (
              <div className="text-[11px] text-amber-600 dark:text-amber-300 font-medium">
                {retryingNotice.message}
              </div>
            )}
          </div>
        )}

        {m.reasoning && (
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#07080C] overflow-hidden">
            <button
              type="button"
              onClick={() =>
                setExpandedReasoning((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
              }
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#E8805A]" />
                <span>{strings.reasoning}</span>
              </span>
              {isReasoningOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {isReasoningOpen && (
              <div className="px-3 pb-3 pt-1 text-xs text-slate-600 dark:text-[#909BB3] whitespace-pre-wrap border-t border-slate-200 dark:border-white/[0.07]">
                {m.reasoning}
              </div>
            )}
          </div>
        )}

        {m.sources && m.sources.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {m.sources.map((src, sIdx) => (
              <a
                key={sIdx}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-3 py-1 text-[11px] text-slate-700 dark:text-slate-300 hover:border-[#E8805A]/60 max-w-[260px] transition-colors"
              >
                <Globe className="w-3 h-3 text-[#E8805A] shrink-0" />
                <span className="truncate">
                  [{sIdx + 1}] {src.title}
                </span>
              </a>
            ))}
          </div>
        )}

        {m.content && (
          <MarkdownRenderer
            content={m.content}
            enableCodePreview={settings.features.codePreview}
            onOpenArtifact={setArtifact}
          />
        )}

        {m.generatedImage && (
          <div className="space-y-2.5">
            <img
              src={m.generatedImage.dataUrl}
              alt={m.generatedImage.prompt}
              className="rounded-xl border border-slate-200 dark:border-white/10 max-h-[420px] w-auto object-contain bg-[#050507]"
            />
            <div className="flex items-center gap-2">
              <a
                href={m.generatedImage.dataUrl}
                download={`marco-image-${m.id.slice(0, 6)}.png`}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/10 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PNG</span>
              </a>
              <button
                type="button"
                onClick={() => handleMakeVariation(m.generatedImage!.prompt)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] px-3 py-1.5 text-xs font-medium hover:bg-[#E8805A]/25 transition-colors cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Make variation</span>
              </button>
            </div>
          </div>
        )}

        {m.content && (
          <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 dark:text-[#8E99B2]">
            <button
              type="button"
              onClick={() => handleCopyMessage(m.id, m.content)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-800 dark:hover:text-white transition-colors cursor-pointer"
            >
              {copiedMessageId === m.id ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedMessageId === m.id ? 'Copied' : 'Copy'}</span>
            </button>

            {settings.features.voice && (
              <button
                type="button"
                onClick={() => handleSpeakMessage(m.id, m.content)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-800 dark:hover:text-white transition-colors cursor-pointer"
              >
                {speakingMessageId === m.id ? (
                  <VolumeX className="w-3 h-3 text-[#E8805A]" />
                ) : (
                  <Volume2 className="w-3 h-3" />
                )}
                <span>{speakingMessageId === m.id ? 'Stop audio' : 'Read aloud'}</span>
              </button>
            )}

            {isLastInChat && !isGenerating && (
              <button
                type="button"
                onClick={handleRegenerate}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-800 dark:hover:text-white transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Regenerate</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="flex-1 flex h-full min-w-0 relative bg-[#F6F7FB] dark:bg-[#050507] overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFilesSelected(Array.from(e.dataTransfer.files));
      }}
    >
      {/* Subtle Aurora & Light-Beam Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 marco-aurora-backdrop"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 w-[780px] h-[260px] rounded-full bg-gradient-to-r from-[#5B8DEF]/15 via-[#E8805A]/18 to-[#8B5CF6]/15 blur-3xl opacity-70 dark:opacity-90"
      />

      {isDragging && (
        <div className="fixed inset-0 z-40 bg-[#E8805A]/12 border-2 border-dashed border-[#E8805A] flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-[#0D0F16] px-6 py-4 shadow-2xl text-sm font-medium text-slate-900 dark:text-[#F5F6FA] border border-slate-200 dark:border-white/10">
            Drop PDF, DOCX, XLSX, CSV, code, or images to parse locally
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 h-full">
        {/* Floating Centered Pill Navbar */}
        <header className="px-3 sm:px-6 pt-3 pb-1.5 relative z-20 shrink-0">
          <div className="max-w-5xl mx-auto w-full rounded-full border border-slate-200/85 dark:border-white/10 bg-white/80 dark:bg-[#0D0F16]/75 backdrop-blur-xl px-2.5 sm:px-3.5 py-1.5 shadow-[0_10px_35px_-18px_rgba(15,23,42,0.18)] dark:shadow-[0_14px_42px_-12px_rgba(0,0,0,0.8)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <button
                type="button"
                onClick={onOpenMobileMenu}
                className="lg:hidden p-1.5 rounded-full border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 transition-colors cursor-pointer shrink-0"
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onReturnHome}
                title="MARCO AI New / Blank Chat"
                aria-label="MARCO AI Blank Chat"
                className="inline-flex items-center rounded-full hover:opacity-90 transition-opacity cursor-pointer shrink-0"
              >
                <MarcoLogo
                  variant="compact"
                  priority
                  className="w-[28px] h-[28px] sm:w-[30px] sm:h-[30px]"
                />
              </button>

              {onOpenHero && (
                <button
                  type="button"
                  onClick={onOpenHero}
                  title="Back to Home"
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 dark:border-white/10 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-[#A3AFC7] hover:border-[#E8805A]/55 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Home className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span className="hidden sm:inline">Home</span>
                </button>
              )}

              <ModelDropdown
                providers={providers}
                centralAi={centralAi}
                catalogModels={catalogModels}
                selectedProviderId={conversation.providerId}
                selectedModelId={conversation.modelId}
                showHiddenModels={settings.showHiddenModels}
                onSelect={onModelChange}
                onSync={onSyncModels}
                onOpenSettings={onOpenSettings}
                labelPrefix={compareMode ? 'Model A' : undefined}
              />

              {compareMode && (
                <div className="hidden md:block">
                  <ModelDropdown
                    providers={providers}
                    centralAi={centralAi}
                    catalogModels={catalogModels}
                    selectedProviderId={compareTarget.providerId}
                    selectedModelId={compareTarget.modelId}
                    showHiddenModels={settings.showHiddenModels}
                    onSelect={(providerId, modelId) => setCompareTarget({ providerId, modelId })}
                    onSync={onSyncModels}
                    onOpenSettings={onOpenSettings}
                    compact
                    labelPrefix="Model B"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setCompareMode((v) => !v)}
                title="Compare 2 models side-by-side"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 sm:px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  compareMode
                    ? 'border-[#E8805A]/70 bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284]'
                    : 'border-transparent hover:border-slate-200 dark:hover:border-white/10 text-slate-600 dark:text-[#A3AFC7] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <SplitSquareHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{strings.compareMode}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSystemPromptBar((v) => !v)}
                title="Per-chat system prompt"
                className={`inline-flex items-center justify-center rounded-full border p-1.5 text-xs transition-colors cursor-pointer shrink-0 ${
                  conversation.systemPrompt
                    ? 'border-[#E8805A]/70 text-[#E8805A] bg-[#E8805A]/10'
                    : 'border-transparent hover:border-slate-200 dark:hover:border-white/10 text-slate-600 dark:text-[#A3AFC7] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              {conversation.messages.length > 0 && (
                <>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowExportMenu((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-full border border-transparent hover:border-slate-200 dark:hover:border-white/10 px-2.5 py-1.5 text-xs text-slate-600 dark:text-[#A3AFC7] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      title="Export conversation locally"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">Export</span>
                    </button>
                    {showExportMenu && (
                      <div className="absolute right-0 mt-2 z-40 w-36 rounded-2xl border border-slate-200 dark:border-white/10 bg-white/95 dark:bg-[#0D0F16]/95 backdrop-blur-xl shadow-2xl p-1.5 text-xs">
                        {(['md', 'pdf', 'docx', 'pptx', 'xlsx'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => handleExport(fmt)}
                            className="w-full text-left rounded-xl px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 uppercase cursor-pointer"
                          >
                            Export .{fmt}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleShare}
                    title="Copy read-only share link"
                    className="inline-flex items-center justify-center rounded-full border border-transparent hover:border-slate-200 dark:hover:border-white/10 p-1.5 text-xs text-slate-600 dark:text-[#A3AFC7] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                  >
                    {shareCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Share2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={onOpenPricing}
                className="inline-flex items-center gap-1.5 rounded-full border border-transparent hover:border-slate-200 dark:hover:border-white/10 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-[#D1D8E8] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#E8805A]" />
                <span className="hidden sm:inline">
                  {currentUser && billing?.plan === 'pro' ? 'Pro' : strings.pricing}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                title="Settings & API Keys"
                className="p-1.5 rounded-full border border-transparent hover:border-slate-200 dark:hover:border-white/10 text-slate-600 dark:text-[#A3AFC7] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>

              {isGuest && (
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className="marco-gradient-border inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-[#F5F6FA] hover:-translate-y-0.5 transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>Sign in</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Mobile Compare Target selector row */}
        {compareMode && (
          <div className="md:hidden px-4 pt-1 flex justify-center">
            <ModelDropdown
              providers={providers}
              centralAi={centralAi}
              catalogModels={catalogModels}
              selectedProviderId={compareTarget.providerId}
              selectedModelId={compareTarget.modelId}
              showHiddenModels={settings.showHiddenModels}
              onSelect={(providerId, modelId) => setCompareTarget({ providerId, modelId })}
              onSync={onSyncModels}
              onOpenSettings={onOpenSettings}
              compact
              labelPrefix="Model B"
            />
          </div>
        )}

        {modelSwitchNotice && (
          <div className="px-3 sm:px-6 pt-1.5">
            <div className="max-w-4xl mx-auto rounded-full border border-amber-500/25 bg-amber-500/10 px-4 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
              <span>{modelSwitchNotice}</span>
              <button
                type="button"
                onClick={() => setModelSwitchNotice(null)}
                className="p-0.5 opacity-75 hover:opacity-100 cursor-pointer"
                aria-label="Dismiss notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {showSystemPromptBar && (
          <div className="px-3 sm:px-6 pt-2">
            <div className="max-w-4xl mx-auto rounded-2xl border border-slate-200 dark:border-white/10 bg-white/85 dark:bg-[#0D0F16]/90 backdrop-blur-md p-2.5 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
              <input
                type="text"
                value={systemPromptDraft}
                onChange={(e) => setSystemPromptDraft(e.target.value)}
                placeholder="Per-chat custom system prompt (overrides or extends global instructions)..."
                className="flex-1 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-1.5 text-xs text-slate-900 dark:text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
              />
              <button
                type="button"
                onClick={() => {
                  onUpdateConversation({ ...conversation, systemPrompt: systemPromptDraft.trim() });
                  setShowSystemPromptBar(false);
                }}
                className="rounded-xl marco-cta-gradient px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        )}

        {/* Messages (Virtualized) or Empty Hero State */}
        <div ref={scrollParentRef} className="flex-1 overflow-y-auto px-3 sm:px-6 py-5">
          {conversation.messages.length === 0 ? (
            <div className="max-w-4xl mx-auto flex flex-col items-center text-center pt-4 sm:pt-8 pb-8 space-y-6 animate-marco-fade">
              <MarcoLogo variant="full" heroGlow className="w-44 sm:w-[210px]" />

              <div className="space-y-3 max-w-2xl px-2">
                <h1 className="text-[clamp(1.85rem,4vw,3.15rem)] font-bold tracking-tight leading-[1.1] text-slate-900 dark:text-[#F5F6FA] text-balance">
                  {strings.heroTitle}
                </h1>
                <p className="text-sm sm:text-[15px] text-slate-600 dark:text-[#909BB3] leading-relaxed">
                  {strings.heroSubtitle}
                </p>
              </div>

              <div className="flex flex-wrap lg:flex-nowrap items-center justify-center gap-2 max-w-full">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-[#D5DCEA] hover:border-[#E8805A]/60 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>Summarize a file</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setInput('Write a clean, modular TypeScript function with unit tests to ')
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-[#D5DCEA] hover:border-[#E8805A]/60 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Code2 className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>Write code</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!hasImageKey) {
                      setErrorBanner(
                        'Connect OpenAI, Google Gemini, fal.ai, Replicate, or Stability AI in Settings to generate images.'
                      );
                      return;
                    }
                    setImageModeActive(true);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-[#D5DCEA] hover:border-[#E8805A]/60 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>Create an image</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!hasSearchKey) {
                      setErrorBanner(
                        'Connect a Tavily or Brave Search key in Settings to enable web grounding.'
                      );
                      return;
                    }
                    setWebSearchActive(true);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-[#D5DCEA] hover:border-[#E8805A]/60 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Globe className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>Search the web</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setInput(
                      'Analyze this dataset and highlight top trends, anomalies, and next steps:\n'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-[#D5DCEA] hover:border-[#E8805A]/60 hover:-translate-y-0.5 transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>Analyze data</span>
                </button>
              </div>

              {isCentralReady ? (
                <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] px-3.5 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                  <span>
                    24/7 Gateway Active ·{' '}
                    <strong className="font-semibold">
                      {activeCentralSlot
                        ? `${activeCentralSlot.providerTag} · ${activeCentralSlot.label}`
                        : conversation.modelId}
                    </strong>
                  </span>
                </div>
              ) : !anyConnectedProvider ? (
                <div className="w-full max-w-3xl rounded-2xl border border-amber-500/25 bg-amber-500/[0.08] backdrop-blur-md px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
                  <span>
                    No AI chat provider is connected yet. Connect a provider in Settings → Universal API Connection.
                  </span>
                  {currentUser && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="rounded-full marco-cta-gradient px-3.5 py-1 font-medium text-white cursor-pointer"
                    >
                      Open Settings
                    </button>
                  )}
                </div>
              ) : null}

              {/* 3-Column Bento Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 w-full text-left pt-1">
                {SUGGESTION_CARDS.map((card, cardIdx) => {
                  const glowTone =
                    cardIdx === 0
                      ? 'from-[#E8805A]/15 via-[#E8805A]/5 to-transparent'
                      : cardIdx === 1
                      ? 'from-violet-500/15 via-violet-500/5 to-transparent'
                      : 'from-sky-500/15 via-sky-500/5 to-transparent';
                  const bottomEdge =
                    cardIdx === 0
                      ? 'via-[#E8805A]/55'
                      : cardIdx === 1
                      ? 'via-violet-400/55'
                      : 'via-sky-400/55';

                  return (
                    <button
                      key={card.title}
                      type="button"
                      onClick={() => handleSend(card.prompt)}
                      className="marco-card-lift group relative overflow-hidden rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md hover:border-[#E8805A]/45 p-5 transition-all duration-200 hover:-translate-y-1 cursor-pointer space-y-2 shadow-[0_12px_32px_-20px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_40px_-22px_rgba(0,0,0,0.85)]"
                    >
                      <div className="text-[13px] font-semibold text-[#E8805A] tracking-tight">
                        {card.title}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-[#909BB3] line-clamp-3 leading-relaxed relative z-10">
                        {card.prompt}
                      </p>
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t ${glowTone} opacity-70 group-hover:opacity-100 transition-opacity`}
                      />
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-x-4 bottom-0 h-px bg-gradient-to-r from-transparent ${bottomEdge} to-transparent`}
                      />
                    </button>
                  );
                })}
              </div>

              {(hasWeatherKey || hasPlacesKey) && (
                <div className="w-full rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-4 text-left space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={utilityQuery}
                      onChange={(e) => setUtilityQuery(e.target.value)}
                      placeholder="City for weather or place query..."
                      className="flex-1 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-1.5 text-xs text-slate-900 dark:text-[#F5F6FA]"
                    />
                    {hasWeatherKey && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!utilityQuery.trim()) return;
                          const r = await fetchWeatherCardData(utilityQuery.trim());
                          setWeatherResult(r.weather);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-slate-900 dark:bg-white/[0.08] text-white px-3.5 py-1.5 text-xs cursor-pointer"
                      >
                        <CloudSun className="w-3.5 h-3.5 text-[#E8805A]" />
                        <span>Weather</span>
                      </button>
                    )}
                    {hasPlacesKey && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!utilityQuery.trim()) return;
                          const r = await fetchPlacesCardData(utilityQuery.trim());
                          setPlacesResult(r.places);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-slate-900 dark:bg-white/[0.08] text-white px-3.5 py-1.5 text-xs cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#E8805A]" />
                        <span>Places</span>
                      </button>
                    )}
                  </div>
                  {weatherResult && (
                    <div className="text-xs text-slate-700 dark:text-slate-300">
                      <strong>{weatherResult.location}</strong>: {weatherResult.tempC}°C ({weatherResult.condition}), feels like {weatherResult.feelsLikeC}°C, humidity {weatherResult.humidity}%
                    </div>
                  )}
                  {placesResult && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {placesResult.map((p, idx) => (
                        <div key={idx} className="rounded-xl border border-slate-200 dark:border-white/10 p-2.5">
                          <div className="font-medium text-slate-900 dark:text-white">{p.name}</div>
                          <div className="text-slate-400 text-[11px]">{p.address}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div
              className="max-w-4xl mx-auto relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const row = renderedRows[virtualRow.index];
                if (!row) return null;

                return (
                  <div
                    key={virtualRow.key}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    className="absolute top-0 left-0 w-full pb-5"
                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                  >
                    {row.kind === 'compare' ? (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                        {renderAssistantCard(row.left, false)}
                        {renderAssistantCard(
                          row.right,
                          row.idx >= conversation.messages.length - 2
                        )}
                      </div>
                    ) : row.msg.role === 'user' ? (
                      <div className="flex justify-end animate-marco-fade">
                        <div className="max-w-[85%] sm:max-w-[78%] rounded-2xl border border-[#E8805A]/30 bg-[#E8805A]/10 dark:bg-[#E8805A]/12 px-4 py-3 space-y-2">
                          {row.msg.attachments && row.msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {row.msg.attachments.map((att, aIdx) =>
                                att.kind === 'image' && att.imageDataUrl ? (
                                  <img
                                    key={aIdx}
                                    src={att.imageDataUrl}
                                    alt={att.name}
                                    className="h-20 w-20 rounded-xl object-cover border border-slate-300 dark:border-white/10"
                                  />
                                ) : (
                                  <span
                                    key={aIdx}
                                    className="inline-flex items-center gap-1 rounded-lg bg-white/80 dark:bg-white/[0.06] px-2 py-1 text-[11px]"
                                  >
                                    <FileText className="w-3 h-3 text-[#E8805A]" />
                                    {att.name}
                                  </span>
                                )
                              )}
                            </div>
                          )}

                          <p className="text-sm whitespace-pre-wrap text-slate-900 dark:text-[#F5F6FA]">
                            {row.msg.content.split('\n\n[Attached file:')[0]}
                          </p>

                          {row.msg.id === lastUserMessageId && !isGenerating && (
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={handleEditLastUser}
                                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-[#E8805A] cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      renderAssistantCard(row.msg, row.idx === conversation.messages.length - 1)
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Friendly Error Banner */}
        {errorBanner && (
          <div className="px-3 sm:px-6 pb-2">
            <div
              role="alert"
              className="max-w-4xl mx-auto rounded-2xl border border-red-500/35 bg-red-500/10 backdrop-blur-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300"
            >
              <span>{errorBanner}</span>
              <div className="flex items-center gap-2">
                {conversation.messages.some((m) => m.role === 'user') && (
                  <button
                    type="button"
                    onClick={handleRegenerate}
                    className="rounded-full bg-red-600 text-white px-3 py-1 font-medium hover:bg-red-700 cursor-pointer"
                  >
                    {strings.retry}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded-full border border-red-500/40 px-3 py-1 font-medium hover:bg-red-500/15 cursor-pointer"
                >
                  {strings.openSettings}
                </button>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Composer */}
        <div className="px-3 sm:px-6 pb-3.5 pt-1 space-y-2 shrink-0">
          <div className="max-w-4xl mx-auto rounded-[24px] border border-slate-200/90 dark:border-white/10 bg-white/95 dark:bg-[#0D0F16]/90 backdrop-blur-xl shadow-[0_18px_50px_-24px_rgba(15,23,42,0.2)] dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85)] marco-composer-shell p-3 sm:p-3.5 space-y-2.5">
            {editingLastUser && (
              <div className="px-2 text-[11px] text-[#E8805A] font-medium">
                Editing your last message — press Enter to resend
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 px-1">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-3 py-1 text-xs"
                  >
                    {att.kind === 'image' && att.imageDataUrl ? (
                      <img
                        src={att.imageDataUrl}
                        alt={att.name}
                        className="w-4 h-4 rounded-full object-cover"
                      />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[#E8805A]" />
                    )}
                    <span className="truncate max-w-[140px]">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((f) => f.id !== att.id))}
                      className="text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                imageModeActive
                  ? 'Describe the image you want MARCO AI to generate...'
                  : strings.sendPlaceholder
              }
              className="w-full resize-none bg-transparent px-2 py-1.5 text-sm text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 dark:placeholder:text-[#69748C] focus:outline-none max-h-44"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleFilesSelected(Array.from(e.target.files || []));
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingFiles}
                  title="Attach PDF, DOCX, XLSX, CSV, TXT, MD, JSON, or images (parsed locally, max 20 MB)"
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] px-3 py-1.5 text-xs text-slate-600 dark:text-[#9AA5BC] hover:border-[#E8805A]/60 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {uploadingFiles ? 'Parsing...' : 'Attach'}
                  </span>
                </button>

                {settings.features.webSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!hasSearchKey) {
                        setErrorBanner(
                          'Connect a Tavily or Brave Search key in Settings to ground answers with live web search.'
                        );
                        return;
                      }
                      setWebSearchActive((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                      webSearchActive
                        ? 'border-[#E8805A]/70 bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] font-medium'
                        : 'border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] text-slate-600 dark:text-[#9AA5BC] hover:border-[#E8805A]/60 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{strings.webSearch}</span>
                  </button>
                )}

                {settings.features.imageGen && (
                  <button
                    type="button"
                    onClick={() => setImageModeActive((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                      imageModeActive
                        ? 'border-[#E8805A]/70 bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] font-medium'
                        : 'border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] text-slate-600 dark:text-[#9AA5BC] hover:border-[#E8805A]/60 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{strings.createImage}</span>
                  </button>
                )}

                {imageModeActive && imageModels.length > 0 && (
                  <select
                    value={selectedImageModelId}
                    onChange={(e) => setSelectedImageModelId(e.target.value)}
                    aria-label="Image generation model"
                    className="rounded-full border border-[#E8805A]/45 bg-[#E8805A]/10 px-2.5 py-1 text-xs font-medium text-[#c85e38] dark:text-[#F4A284] focus:outline-none cursor-pointer"
                  >
                    {imageModels.map((im) => (
                      <option key={im.id} value={im.id} className="bg-white dark:bg-[#0D0F16] text-slate-900 dark:text-white">
                        {im.displayName}
                      </option>
                    ))}
                  </select>
                )}

                {settings.features.voice && (
                  <button
                    type="button"
                    onClick={toggleVoiceInput}
                    title="Voice input"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                      isListeningVoice
                        ? 'border-red-500 bg-red-500/15 text-red-500'
                        : 'border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] text-slate-600 dark:text-[#9AA5BC] hover:border-[#E8805A]/60 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {isListeningVoice ? (
                      <MicOff className="w-3.5 h-3.5" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">Voice</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-950 px-4 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>{strings.stop}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={!input.trim() && attachments.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient disabled:opacity-40 text-white px-4 py-1.5 text-xs font-semibold shadow-[0_8px_24px_-6px_rgba(232,128,90,0.65)] transition-all duration-200 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Lazy-Loaded Sandboxed Code Artifact & Pyodide Runner Side Panel */}
      {artifact && (
        <Suspense
          fallback={
            <aside className="w-full lg:w-[46%] xl:w-[44%] border-l border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#08090E] flex items-center justify-center text-xs text-slate-500 dark:text-[#909BB3]">
              Loading artifact preview...
            </aside>
          }
        >
          <ArtifactPanel artifact={artifact} onClose={() => setArtifact(null)} />
        </Suspense>
      )}

      {/* Modal Error Dialog with OK button */}
      {modalError && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          onClick={() => setModalError(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
              {modalError.title}
            </h3>
            <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
              {modalError.message}
            </p>
            {modalError.providerMessage && (
              <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-[11px] font-mono-code text-slate-700 dark:text-slate-300 break-words">
                {modalError.providerMessage}
              </div>
            )}
            {modalError.meta && (
              <div className="text-[11px] font-mono-code text-slate-500 dark:text-[#909BB3]">
                {modalError.meta}
              </div>
            )}
            <div className="flex justify-end gap-2">
              {currentUser && (
                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    onOpenSettings();
                  }}
                  className="rounded-full border border-slate-300 dark:border-white/15 px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Open Settings
                </button>
              )}
              <button
                type="button"
                onClick={() => setModalError(null)}
                className="rounded-full marco-cta-gradient px-5 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
