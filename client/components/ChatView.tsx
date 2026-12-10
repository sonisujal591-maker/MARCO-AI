import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { FREE_MAX_UPLOAD_BYTES } from '../../shared/plans';
import type {
  ArtifactPayload,
  BillingStatusResponse,
  ChatMessage,
  Conversation,
  GuestConfig,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  Project,
  ProviderSummary,
  UploadedFilePayload,
  UserPublic,
} from '../../shared/types';
import {
  ApiClientError,
  exportChatDocument,
  fetchPlacesCardData,
  fetchWeatherCardData,
  generateImage,
  shareConversation,
  streamChatCompletion,
  uploadAndExtractFiles,
} from '../services/api';
import { ArtifactPanel } from './ArtifactPanel';
import { MarcoLogo } from './MarcoLogo';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ModelDropdown } from './ModelDropdown';
import { ProviderLogo } from './ProviderLogo';
import { WireframeTorus } from './WireframeTorus';

interface ChatViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  guestConfig: GuestConfig;
  guestByokKeys: Partial<Record<LlmProviderId, string>>;
  conversation: Conversation;
  providers: ProviderSummary[];
  keys: IntegrationKeyStatus[];
  settings: MarcoSettings;
  activeProject: Project | null;
  draftInsertText: string | null;
  onConsumeDraftInsert: () => void;
  onUpdateConversation: (conv: Conversation) => void;
  onModelChange: (providerId: LlmProviderId, modelId: string) => void;
  onSyncModels: () => Promise<void>;
  onRefreshBilling: () => void;
  onReturnHome: () => void;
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
  guestByokKeys,
  conversation,
  providers,
  keys,
  settings,
  activeProject,
  draftInsertText,
  onConsumeDraftInsert,
  onUpdateConversation,
  onModelChange,
  onSyncModels,
  onRefreshBilling,
  onReturnHome,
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
  const [errorUpgradeCta, setErrorUpgradeCta] = useState(false);
  const [modelSwitchNotice, setModelSwitchNotice] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareTarget, setCompareTarget] = useState<{
    providerId: LlmProviderId;
    modelId: string;
  }>({ providerId: 'openai', modelId: 'gpt-4o-mini' });
  const [webSearchActive, setWebSearchActive] = useState(false);
  const [imageModeActive, setImageModeActive] = useState(false);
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
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const convRef = useRef(conversation);
  convRef.current = conversation;

  const isGuest = !currentUser;
  const isSignedFreePlan = Boolean(currentUser && billing?.plan === 'free');
  const maxUploadLimitBytes = isGuest
    ? guestConfig.maxUploadBytes
    : billing?.maxUploadBytes ?? FREE_MAX_UPLOAD_BYTES;
  const canUseProWebSearch = !isSignedFreePlan;
  const canUseProImageGen = !isSignedFreePlan;
  const hasSearchKey = isGuest
    ? guestConfig.allowWebSearch
    : canUseProWebSearch && keys.some((k) => (k.id === 'tavily' || k.id === 'brave') && k.connected);
  const hasImageKey = isGuest
    ? guestConfig.allowImageGen
    : canUseProImageGen && keys.some((k) => (k.id === 'openai' || k.id === 'gemini') && k.connected);
  const hasWeatherKey = !isGuest && keys.some((k) => k.id === 'openweather' && k.connected);
  const hasPlacesKey = !isGuest && keys.some((k) => k.id === 'google_places' && k.connected);
  const anyConnectedProvider = providers.some((p) => p.connected && p.models.length > 0);
  const showUsageMeter = Boolean(
    currentUser &&
      billing &&
      billing.dailyLimit > 0 &&
      billing.usageToday >= Math.ceil(billing.dailyLimit * 0.8)
  );

  // Sync draft prompt insertion from Prompt Library
  useEffect(() => {
    if (draftInsertText) {
      setInput((prev) => (prev ? `${prev}\n${draftInsertText}` : draftInsertText));
      onConsumeDraftInsert();
      textareaRef.current?.focus();
    }
  }, [draftInsertText, onConsumeDraftInsert]);

  useEffect(() => {
    setSystemPromptDraft(conversation.systemPrompt || '');
  }, [conversation.id, conversation.systemPrompt]);

  // Pick a second connected model automatically for Compare Mode
  useEffect(() => {
    const allModels = providers.flatMap((p) => (p.connected ? p.models.filter(isChatCapableModel) : []));
    const alternate =
      allModels.find(
        (m) => m.providerId !== conversation.providerId || m.id !== conversation.modelId
      ) || allModels[0];
    if (alternate) {
      setCompareTarget({ providerId: alternate.providerId, modelId: alternate.id });
    }
  }, [providers, conversation.providerId, conversation.modelId]);

  // Auto-switch away from non-chat-capable models and notify the user
  useEffect(() => {
    const selectedProv = providers.find((p) => p.id === conversation.providerId);
    if (!selectedProv?.connected) return;
    const chatModels = selectedProv.models.filter(isChatCapableModel);
    if (chatModels.some((m) => m.id === conversation.modelId)) return;

    const isNonChatModel =
      selectedProv.models.some((m) => m.id === conversation.modelId && !isChatCapableModel(m)) ||
      selectedProv.hiddenModels.some((m) => m.id === conversation.modelId) ||
      !isChatCapableModel(classifyModel(conversation.providerId, conversation.modelId));

    if (!isNonChatModel) return;

    const fallback =
      (selectedProv.id === 'openai'
        ? chatModels.find((m) => m.id === 'gpt-4o-mini')
        : undefined) ||
      chatModels[0] ||
      providers
        .filter((p) => p.connected)
        .flatMap((p) => p.models.filter(isChatCapableModel))[0];

    if (
      fallback &&
      (fallback.providerId !== conversation.providerId || fallback.id !== conversation.modelId)
    ) {
      onModelChange(fallback.providerId, fallback.id);
      setModelSwitchNotice(
        `Switched to ${fallback.label} — "${conversation.modelId}" is not a chat-capable model.`
      );
    }
  }, [providers, conversation.providerId, conversation.modelId, onModelChange]);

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

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation.messages.length, isGenerating]);

  const findModelMeta = (providerId: LlmProviderId, modelId: string) => {
    const prov = providers.find((p) => p.id === providerId);
    return (
      prov?.models.find((m) => m.id === modelId) ||
      prov?.hiddenModels.find((m) => m.id === modelId)
    );
  };

  const handleFilesSelected = async (files: File[]) => {
    if (files.length === 0) return;
    if (isGuest) {
      const oversized = files.find((f) => f.size > guestConfig.maxUploadBytes);
      if (oversized) {
        setErrorUpgradeCta(false);
        setErrorBanner(
          'Guest file uploads are limited to 5 MB. Sign in to unlock higher upload limits.'
        );
        return;
      }
    } else if (isSignedFreePlan) {
      const oversized = files.find((f) => f.size > maxUploadLimitBytes);
      if (oversized) {
        setErrorUpgradeCta(true);
        setErrorBanner(
          'Free plan file uploads are limited to 5 MB. Upgrade to Pro for uploads up to 20 MB.'
        );
        return;
      }
    }
    setUploadingFiles(true);
    setErrorBanner(null);
    setErrorUpgradeCta(false);
    try {
      const processed = await uploadAndExtractFiles(files);
      setAttachments((prev) => [...prev, ...processed].slice(0, 6));
    } catch (err) {
      const upgradeNeeded =
        err instanceof ApiClientError &&
        (err.code === 'FREE_FILE_TOO_LARGE' || err.code === 'PRO_PLAN_REQUIRED');
      setErrorUpgradeCta(upgradeNeeded);
      setErrorBanner(err instanceof Error ? err.message : 'Unable to process uploaded file.');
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
      parts.push(`Project instructions (${activeProject.name}):\n${activeProject.customInstruction.trim()}`);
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
    onUpdateConv: (updater: (c: Conversation) => Conversation) => void;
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
      byokKey: isGuest && guestConfig.mode === 'byok' ? guestByokKeys[opts.providerId] : undefined,
      signal: opts.signal,
      onReasoning: (chunk) => {
        if (!receivedFirst) {
          receivedFirst = true;
          setHasFirstToken(true);
        }
        accReasoning += chunk;
        opts.onUpdateConv((c) => ({
          ...c,
          messages: c.messages.map((msg) =>
            msg.id === opts.assistantMsgId ? { ...msg, reasoning: accReasoning } : msg
          ),
        }));
      },
      onChunk: (chunk) => {
        if (!receivedFirst) {
          receivedFirst = true;
          setHasFirstToken(true);
        }
        accText += chunk;
        opts.onUpdateConv((c) => ({
          ...c,
          messages: c.messages.map((msg) =>
            msg.id === opts.assistantMsgId ? { ...msg, content: accText } : msg
          ),
        }));
      },
      onSources: (sources) => {
        opts.onUpdateConv((c) => ({
          ...c,
          messages: c.messages.map((msg) =>
            msg.id === opts.assistantMsgId ? { ...msg, sources } : msg
          ),
        }));
      },
    });

    const promptTokens = completion.promptTokens ?? estimateTokens(inputTextForTokens);
    const completionTokens = completion.completionTokens ?? estimateTokens(accText);
    const cost = estimateMessageCostUsd(promptTokens, completionTokens, modelMeta);

    opts.onUpdateConv((c) => ({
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
    }));
  };

  const handleSend = async (overridePrompt?: string, replaceHistory?: ChatMessage[]) => {
    const rawPrompt = (overridePrompt ?? input).trim();
    if (!rawPrompt && attachments.length === 0) return;
    if (isGenerating) return;

    setErrorBanner(null);
    setErrorUpgradeCta(false);

    // Image generation mode
    if (imageModeActive && !overridePrompt) {
      if (isGuest && !guestConfig.allowImageGen) {
        setErrorUpgradeCta(false);
        setErrorBanner('Sign in to use image generation.');
        return;
      }
      if (isSignedFreePlan) {
        setErrorUpgradeCta(true);
        setErrorBanner('Image generation requires a Pro plan. Upgrade to Pro to create images.');
        return;
      }
      if (!hasImageKey) {
        setErrorUpgradeCta(false);
        setErrorBanner(
          'No image generation key connected. Add an OpenAI or Google Gemini API key in Settings to generate images.'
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
        title:
          conversation.messages.length === 0
            ? rawPrompt.slice(0, 48)
            : conversation.title,
        updatedAt: new Date().toISOString(),
        messages: [...conversation.messages, userMsg],
      };
      onUpdateConversation(nextConv);
      setInput('');
      setIsGenerating(true);
      setHasFirstToken(false);
      const started = Date.now();
      try {
        const imgRes = await generateImage({
          providerId:
            conversation.providerId === 'openai' || conversation.providerId === 'gemini'
              ? conversation.providerId
              : undefined,
          prompt: rawPrompt,
        });
        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: `Generated image for: **${rawPrompt}**`,
          providerId: imgRes.providerId,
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
        const upgradeNeeded =
          err instanceof ApiClientError &&
          (err.code === 'PRO_PLAN_REQUIRED' ||
            err.code === 'DAILY_LIMIT_REACHED' ||
            err.status === 429);
        setErrorUpgradeCta(upgradeNeeded);
        setErrorBanner(
          err instanceof Error ? err.message : 'Unable to generate an image right now.'
        );
      } finally {
        setIsGenerating(false);
        onRefreshBilling();
      }
      return;
    }

    let activeProviderId = conversation.providerId;
    let activeModelId = conversation.modelId;

    const currentClassified =
      findModelMeta(activeProviderId, activeModelId) ||
      classifyModel(activeProviderId, activeModelId);
    if (!isChatCapableModel(currentClassified)) {
      const selectedProv = providers.find((p) => p.id === activeProviderId);
      const sameProvChat = selectedProv?.connected
        ? selectedProv.models.filter(isChatCapableModel)
        : [];
      const anyChat = providers
        .filter((p) => p.connected)
        .flatMap((p) => p.models.filter(isChatCapableModel));
      const fallback =
        (activeProviderId === 'openai'
          ? sameProvChat.find((m) => m.id === 'gpt-4o-mini')
          : undefined) ||
        sameProvChat[0] ||
        anyChat[0];

      if (fallback) {
        activeProviderId = fallback.providerId;
        activeModelId = fallback.id;
        onModelChange(fallback.providerId, fallback.id);
        setModelSwitchNotice(
          `Switched to ${fallback.label} — "${conversation.modelId}" is not a chat-capable model.`
        );
      }
    }

    if (isGuest && guestConfig.mode === 'none') {
      setErrorBanner('Sign in or add your own API key in Settings to chat.');
      return;
    }
    if (isGuest && guestConfig.mode === 'byok' && !guestByokKeys[activeProviderId]) {
      setErrorBanner('Add your API key in Settings to chat');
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

    onUpdateConversation(workingConv);
    if (!overridePrompt && !replaceHistory) {
      setInput('');
      setAttachments([]);
    }
    setEditingLastUser(false);
    setIsGenerating(true);
    setHasFirstToken(false);

    const controller = new AbortController();
    abortRef.current = controller;

    const applyUpdate = (updater: (c: Conversation) => Conversation) => {
      workingConv = updater(workingConv);
      onUpdateConversation(workingConv);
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
        const upgradeNeeded =
          err instanceof ApiClientError &&
          (err.code === 'DAILY_LIMIT_REACHED' ||
            err.code === 'PRO_PLAN_REQUIRED' ||
            err.status === 429);
        setErrorUpgradeCta(upgradeNeeded);
        setErrorBanner(
          err instanceof Error
            ? err.message
            : 'Something went wrong generating a response. Please retry.'
        );
        // Remove empty assistant placeholder on hard failure
        applyUpdate((c) => ({
          ...c,
          messages: c.messages.filter(
            (m) =>
              (m.id !== primaryAssistantId && m.id !== secondaryAssistantId) ||
              m.content.trim().length > 0
          ),
        }));
      }
    } finally {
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
      const res = await exportChatDocument({
        format,
        title: conversation.title || 'MARCO AI Conversation',
        messages: conversation.messages.map((m) => ({
          role: m.role,
          content: m.content,
          modelId: m.modelId,
          createdAt: m.createdAt,
        })),
      });
      const link = document.createElement('a');
      link.href = res.downloadUrl;
      link.download = res.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleShare = async () => {
    if (isGuest) {
      setErrorBanner('Sign in to use this — sharing saved conversations requires an account.');
      return;
    }
    if (conversation.messages.length === 0) return;
    try {
      const res = await shareConversation(conversation.id);
      const url = `${window.location.origin}/?share=${res.shareId}`;
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      setErrorBanner('Save at least one exchange before creating a share link.');
    }
  };

  // Group compare-mode paired assistant replies so they render side-by-side cleanly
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
        className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#171411] p-4 sm:p-5 space-y-3 animate-marco-fade"
      >
        <div className="flex items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
          <div className="flex items-center gap-2">
            {m.providerId && <ProviderLogo providerId={m.providerId} className="w-3.5 h-3.5 text-[#E07A5F]" />}
            <span className="font-semibold text-stone-800 dark:text-stone-200">
              {m.modelId || 'MARCO AI'}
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
          <div className="flex items-center gap-2 text-xs text-[#E07A5F] py-1 font-mono-code tabular-nums">
            <span className="w-2 h-2 rounded-full bg-[#E07A5F] animate-pulse" />
            <span>
              {strings.thinking}... ({(thinkingElapsedMs / 1000).toFixed(1)}s)
            </span>
          </div>
        )}

        {m.reasoning && (
          <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#12100E] overflow-hidden">
            <button
              type="button"
              onClick={() =>
                setExpandedReasoning((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
              }
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800/50 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#E07A5F]" />
                <span>{strings.reasoning}</span>
              </span>
              {isReasoningOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {isReasoningOpen && (
              <div className="px-3 pb-3 pt-1 text-xs text-stone-600 dark:text-stone-400 whitespace-pre-wrap border-t border-stone-200 dark:border-stone-800">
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#12100E] px-2.5 py-1 text-[11px] text-stone-700 dark:text-stone-300 hover:border-[#E07A5F] max-w-[260px]"
              >
                <Globe className="w-3 h-3 text-[#E07A5F] shrink-0" />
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
              className="rounded-xl border border-stone-200 dark:border-stone-800 max-h-[420px] w-auto object-contain bg-stone-950"
            />
            <div className="flex items-center gap-2">
              <a
                href={m.generatedImage.dataUrl}
                download={`marco-image-${m.id.slice(0, 6)}.png`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 dark:border-stone-700 px-2.5 py-1 text-xs text-stone-700 dark:text-stone-200 hover:border-[#E07A5F]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PNG</span>
              </a>
              <button
                type="button"
                onClick={() => handleMakeVariation(m.generatedImage!.prompt)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] px-2.5 py-1 text-xs font-medium hover:bg-[#E07A5F]/25 cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Make variation</span>
              </button>
            </div>
          </div>
        )}

        {m.content && (
          <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] text-stone-400">
            <button
              type="button"
              onClick={() => handleCopyMessage(m.id, m.content)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
            >
              {copiedMessageId === m.id ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedMessageId === m.id ? 'Copied' : 'Copy'}</span>
            </button>

            {settings.features.voice && (
              <button
                type="button"
                onClick={() => handleSpeakMessage(m.id, m.content)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
              >
                {speakingMessageId === m.id ? (
                  <VolumeX className="w-3 h-3 text-[#E07A5F]" />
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
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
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
      className="flex-1 flex h-full min-w-0 relative bg-[#F9F6F2] dark:bg-[#11100E]"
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
      {isDragging && (
        <div className="fixed inset-0 z-40 bg-[#E07A5F]/15 border-2 border-dashed border-[#E07A5F] flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-[#181512] px-6 py-4 shadow-xl text-sm font-medium text-stone-900 dark:text-[#F5EFE6]">
            Drop PDF, DOCX, XLSX, CSV, code, or images to attach
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top Bar */}
        <header className="px-3 sm:px-5 py-2.5 border-b border-stone-200 dark:border-stone-800/90 flex flex-wrap items-center justify-between gap-2 bg-white/70 dark:bg-[#151310]/80 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 rounded-xl border border-stone-300/70 dark:border-stone-700 text-stone-700 dark:text-stone-200"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onReturnHome}
              title="MARCO AI Home"
              aria-label="MARCO AI Home"
              className="inline-flex items-center rounded-xl hover:opacity-90 transition-opacity cursor-pointer"
            >
              <MarcoLogo
                variant="compact"
                priority
                className="w-[28px] h-[28px] sm:w-[32px] sm:h-[32px]"
              />
            </button>

            <ModelDropdown
              providers={providers}
              selectedProviderId={conversation.providerId}
              selectedModelId={conversation.modelId}
              showHiddenModels={settings.showHiddenModels}
              onSelect={onModelChange}
              onSync={onSyncModels}
              onOpenSettings={onOpenSettings}
              labelPrefix={compareMode ? 'Model A' : undefined}
            />

            {compareMode && (
              <ModelDropdown
                providers={providers}
                selectedProviderId={compareTarget.providerId}
                selectedModelId={compareTarget.modelId}
                showHiddenModels={settings.showHiddenModels}
                onSelect={(providerId, modelId) => setCompareTarget({ providerId, modelId })}
                onSync={onSyncModels}
                onOpenSettings={onOpenSettings}
                compact
                labelPrefix="Model B"
              />
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCompareMode((v) => !v)}
              title="Compare 2 models side-by-side"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                compareMode
                  ? 'border-[#E07A5F] bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88]'
                  : 'border-stone-300/80 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F]'
              }`}
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{strings.compareMode}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSystemPromptBar((v) => !v)}
              title="Per-chat system prompt"
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs cursor-pointer ${
                conversation.systemPrompt
                  ? 'border-[#E07A5F] text-[#E07A5F]'
                  : 'border-stone-300/80 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F]'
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
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-300/80 dark:border-stone-700 px-2.5 py-1.5 text-xs text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer"
                    title="Export conversation"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Export</span>
                  </button>
                  {showExportMenu && (
                    <div className="absolute right-0 mt-1.5 z-40 w-36 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] shadow-xl p-1 text-xs">
                      {(['md', 'pdf', 'docx', 'pptx', 'xlsx'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => handleExport(fmt)}
                          className="w-full text-left rounded-lg px-2.5 py-1.5 hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 uppercase cursor-pointer"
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
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-300/80 dark:border-stone-700 px-2.5 py-1.5 text-xs text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer"
                >
                  {shareCopied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onOpenPricing}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-300/80 dark:border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E07A5F]" />
              <span className="hidden sm:inline">
                {currentUser && billing?.plan === 'pro' ? 'Pro' : strings.pricing}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              title="Settings & API Keys"
              className="p-2 rounded-xl border border-stone-300/80 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            {isGuest && (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-3 py-1.5 text-xs font-medium text-white shadow-xs transition-colors cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </header>

        {isGuest && (
          <div className="px-4 sm:px-6 py-2 border-b border-[#E07A5F]/20 bg-[#E07A5F]/8 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-700 dark:text-stone-300">
            <span>
              Sign in to save your chats and keys across devices.
            </span>
            <button
              type="button"
              onClick={onOpenSignIn}
              className="font-semibold text-[#E07A5F] hover:underline cursor-pointer"
            >
              Sign in →
            </button>
          </div>
        )}

        {modelSwitchNotice && (
          <div className="px-4 sm:px-6 py-2 border-b border-amber-500/25 bg-amber-500/10 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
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
        )}

        {showSystemPromptBar && (
          <div className="px-4 sm:px-6 py-3 border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#15120F] flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
            <input
              type="text"
              value={systemPromptDraft}
              onChange={(e) => setSystemPromptDraft(e.target.value)}
              placeholder="Per-chat custom system prompt (overrides or extends global instructions)..."
              className="flex-1 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#11100E] px-3 py-1.5 text-xs text-stone-900 dark:text-[#F5EFE6]"
            />
            <button
              type="button"
              onClick={() => {
                onUpdateConversation({ ...conversation, systemPrompt: systemPromptDraft.trim() });
                setShowSystemPromptBar(false);
              }}
              className="rounded-xl bg-[#E07A5F] px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              Apply
            </button>
          </div>
        )}

        {/* Messages or Empty Hero State */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-5">
          {conversation.messages.length === 0 ? (
            <div className="max-w-3xl mx-auto flex flex-col items-center text-center pt-3 sm:pt-6 pb-8 space-y-5">
              <MarcoLogo variant="full" heroGlow className="w-44 sm:w-[220px]" />

              <WireframeTorus size={160} />

              <div className="space-y-2 max-w-xl">
                <h1 className="font-serif-display text-2xl sm:text-4xl font-medium tracking-tight text-stone-900 dark:text-[#F5EFE6]">
                  {strings.heroTitle}
                </h1>
                <p className="text-sm text-stone-600 dark:text-[#A3927D] leading-relaxed">
                  {strings.heroSubtitle}
                </p>
              </div>

              {/* 5 Quick Actions */}
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#E07A5F]" />
                  <span>Summarize a file</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setInput('Write a clean, modular TypeScript function with unit tests to ')
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
                >
                  <Code2 className="w-3.5 h-3.5 text-[#E07A5F]" />
                  <span>Write code</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isGuest && !guestConfig.allowImageGen) {
                      setErrorUpgradeCta(false);
                      setErrorBanner('Sign in to use image generation.');
                      return;
                    }
                    if (isSignedFreePlan) {
                      setErrorUpgradeCta(true);
                      setErrorBanner('Image generation requires a Pro plan. Upgrade to Pro to create images.');
                      return;
                    }
                    setImageModeActive(true);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#E07A5F]" />
                  <span>Create an image</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isGuest && !guestConfig.allowWebSearch) {
                      setErrorUpgradeCta(false);
                      setErrorBanner('Sign in to use web search.');
                      return;
                    }
                    if (isSignedFreePlan) {
                      setErrorUpgradeCta(true);
                      setErrorBanner('Web search grounding requires a Pro plan. Upgrade to Pro to enable live search.');
                      return;
                    }
                    setWebSearchActive(true);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-[#E07A5F]" />
                  <span>Search the web</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setInput(
                      'Analyze this dataset and highlight top trends, anomalies, and next steps:\n'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#E07A5F]" />
                  <span>Analyze data</span>
                </button>
              </div>

              {isGuest && !anyConnectedProvider && (
                <div className="w-full rounded-xl border border-stone-200 dark:border-stone-800 bg-white/80 dark:bg-[#171411] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-700 dark:text-stone-300">
                  <span>
                    {guestConfig.mode === 'byok'
                      ? 'Add your API key in Settings to chat'
                      : 'Sign in or add your own API key in Settings to chat.'}
                  </span>
                  <div className="flex items-center gap-2">
                    {guestConfig.mode === 'byok' && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="rounded-lg border border-stone-300 dark:border-stone-700 px-2.5 py-1 font-medium hover:border-[#E07A5F] cursor-pointer"
                      >
                        {strings.openSettings}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenSignIn}
                      className="rounded-lg bg-[#E07A5F] px-2.5 py-1 font-medium text-white hover:bg-[#cf6a4f] cursor-pointer"
                    >
                      Sign in
                    </button>
                  </div>
                </div>
              )}

              {/* 3 Suggestion Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full text-left">
                {SUGGESTION_CARDS.map((card) => (
                  <button
                    key={card.title}
                    type="button"
                    onClick={() => handleSend(card.prompt)}
                    className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white/90 dark:bg-[#171411] hover:border-[#E07A5F]/70 p-4 transition-colors cursor-pointer space-y-1.5"
                  >
                    <div className="text-xs font-semibold text-[#E07A5F]">{card.title}</div>
                    <p className="text-xs text-stone-600 dark:text-stone-400 line-clamp-3 leading-relaxed">
                      {card.prompt}
                    </p>
                  </button>
                ))}
              </div>

              {/* Optional Weather / Places utility cards ONLY when configured */}
              {(hasWeatherKey || hasPlacesKey) && (
                <div className="w-full rounded-2xl border border-stone-200 dark:border-stone-800 bg-white/80 dark:bg-[#171411] p-3.5 text-left space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={utilityQuery}
                      onChange={(e) => setUtilityQuery(e.target.value)}
                      placeholder="City for weather or place query..."
                      className="flex-1 rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-1.5 text-xs"
                    />
                    {hasWeatherKey && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!utilityQuery.trim()) return;
                          const r = await fetchWeatherCardData(utilityQuery.trim());
                          setWeatherResult(r.weather);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-stone-900 dark:bg-stone-800 text-white px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <CloudSun className="w-3.5 h-3.5 text-[#E07A5F]" />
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
                        className="inline-flex items-center gap-1 rounded-xl bg-stone-900 dark:bg-stone-800 text-white px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#E07A5F]" />
                        <span>Places</span>
                      </button>
                    )}
                  </div>
                  {weatherResult && (
                    <div className="text-xs text-stone-700 dark:text-stone-300">
                      <strong>{weatherResult.location}</strong>: {weatherResult.tempC}°C ({weatherResult.condition}), feels like {weatherResult.feelsLikeC}°C, humidity {weatherResult.humidity}%
                    </div>
                  )}
                  {placesResult && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {placesResult.map((p, idx) => (
                        <div key={idx} className="rounded-lg border border-stone-200 dark:border-stone-800 p-2">
                          <div className="font-medium">{p.name}</div>
                          <div className="text-stone-400 text-[11px]">{p.address}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-5">
              {renderedRows.map((row) => {
                if (row.kind === 'compare') {
                  return (
                    <div key={row.left.id} className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                      {renderAssistantCard(row.left, false)}
                      {renderAssistantCard(
                        row.right,
                        row.idx >= conversation.messages.length - 2
                      )}
                    </div>
                  );
                }

                const m = row.msg;
                if (m.role === 'user') {
                  const isLastUser = m.id === lastUserMessageId;
                  return (
                    <div key={m.id} className="flex justify-end animate-marco-fade">
                      <div className="max-w-[85%] sm:max-w-[78%] rounded-2xl border border-[#E07A5F]/30 bg-[#E07A5F]/12 dark:bg-[#E07A5F]/15 px-4 py-3 space-y-2">
                        {m.attachments && m.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {m.attachments.map((att, aIdx) =>
                              att.kind === 'image' && att.imageDataUrl ? (
                                <img
                                  key={aIdx}
                                  src={att.imageDataUrl}
                                  alt={att.name}
                                  className="h-20 w-20 rounded-lg object-cover border border-stone-300 dark:border-stone-700"
                                />
                              ) : (
                                <span
                                  key={aIdx}
                                  className="inline-flex items-center gap-1 rounded-lg bg-white/80 dark:bg-stone-900 px-2 py-1 text-[11px]"
                                >
                                  <FileText className="w-3 h-3 text-[#E07A5F]" />
                                  {att.name}
                                </span>
                              )
                            )}
                          </div>
                        )}

                        <p className="text-sm whitespace-pre-wrap text-stone-900 dark:text-[#F5EFE6]">
                          {m.content.split('\n\n[Attached file:')[0]}
                        </p>

                        {isLastUser && !isGenerating && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleEditLastUser}
                              className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-[#E07A5F] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                return renderAssistantCard(m, row.idx === conversation.messages.length - 1);
              })}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* Friendly Error Banner */}
        {errorBanner && (
          <div className="px-3 sm:px-6 pb-2">
            <div
              role="alert"
              className="max-w-4xl mx-auto rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300"
            >
              <span>{errorBanner}</span>
              <div className="flex items-center gap-2">
                {errorUpgradeCta && (
                  <button
                    type="button"
                    onClick={onOpenPricing}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#E07A5F] hover:bg-[#cf6a4f] text-white px-2.5 py-1 font-medium cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{strings.upgradeToPro}</span>
                  </button>
                )}
                {conversation.messages.some((m) => m.role === 'user') && !errorUpgradeCta && (
                  <button
                    type="button"
                    onClick={handleRegenerate}
                    className="rounded-lg bg-red-600 text-white px-2.5 py-1 font-medium hover:bg-red-700 cursor-pointer"
                  >
                    {strings.retry}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded-lg border border-red-500/40 px-2.5 py-1 font-medium hover:bg-red-500/15 cursor-pointer"
                >
                  {strings.openSettings}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErrorBanner(null);
                    setErrorUpgradeCta(false);
                  }}
                  className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Composer */}
        <div className="px-3 sm:px-6 pb-2 pt-1 space-y-2">
          {showUsageMeter && billing && (
            <div className="max-w-4xl mx-auto rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                <span className="font-medium shrink-0">{strings.dailyUsageNearLimit}:</span>
                <div className="flex-1 max-w-xs h-1.5 rounded-full bg-amber-500/20 overflow-hidden">
                  <div
                    className="h-full bg-[#E07A5F] transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((billing.usageToday / billing.dailyLimit) * 100))}%`,
                    }}
                  />
                </div>
                <span className="font-mono-code tabular-nums shrink-0">
                  {billing.usageToday} / {billing.dailyLimit} {strings.messagesLabel}
                </span>
              </div>
              {billing.plan === 'free' && (
                <button
                  type="button"
                  onClick={onOpenPricing}
                  className="font-semibold text-[#E07A5F] hover:underline cursor-pointer shrink-0"
                >
                  {strings.upgradeToPro} →
                </button>
              )}
            </div>
          )}

          <div className="max-w-4xl mx-auto rounded-2xl border border-stone-300/90 dark:border-stone-700/90 bg-white dark:bg-[#181512] shadow-lg p-2.5 space-y-2">
            {editingLastUser && (
              <div className="px-2 text-[11px] text-[#E07A5F] font-medium">
                Editing your last message — press Enter to resend
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 px-1">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-2.5 py-1 text-xs"
                  >
                    {att.kind === 'image' && att.imageDataUrl ? (
                      <img
                        src={att.imageDataUrl}
                        alt={att.name}
                        className="w-5 h-5 rounded object-cover"
                      />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[#E07A5F]" />
                    )}
                    <span className="truncate max-w-[140px]">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((f) => f.id !== att.id))}
                      className="text-stone-400 hover:text-red-500 cursor-pointer"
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
              className="w-full resize-none bg-transparent px-2.5 py-1.5 text-sm text-stone-900 dark:text-[#F5EFE6] placeholder:text-stone-400 focus:outline-none max-h-44"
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
                  title={
                    isGuest || isSignedFreePlan
                      ? 'Attach PDF, DOCX, XLSX, CSV, TXT, MD, JSON, or images (max 5 MB on Free/Guest; 20 MB on Pro)'
                      : 'Attach PDF, DOCX, XLSX, CSV, TXT, MD, JSON, or images (max 20 MB)'
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-200 dark:border-stone-700 px-2.5 py-1.5 text-xs text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {uploadingFiles ? 'Uploading...' : 'Attach'}
                  </span>
                </button>

                {settings.features.webSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isGuest && !guestConfig.allowWebSearch) {
                        setErrorUpgradeCta(false);
                        setErrorBanner('Sign in to use web search.');
                        return;
                      }
                      if (isSignedFreePlan) {
                        setErrorUpgradeCta(true);
                        setErrorBanner(
                          'Web search grounding requires a Pro plan. Upgrade to Pro to enable live search.'
                        );
                        return;
                      }
                      if (!hasSearchKey) {
                        setErrorUpgradeCta(false);
                        setErrorBanner(
                          'Connect a Tavily or Brave Search key in Settings to ground answers with live web search.'
                        );
                        return;
                      }
                      setWebSearchActive((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs cursor-pointer ${
                      webSearchActive
                        ? 'border-[#E07A5F] bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] font-medium'
                        : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F]'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{strings.webSearch}</span>
                  </button>
                )}

                {settings.features.imageGen && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isGuest && !guestConfig.allowImageGen) {
                        setErrorUpgradeCta(false);
                        setErrorBanner('Sign in to use image generation.');
                        return;
                      }
                      if (isSignedFreePlan) {
                        setErrorUpgradeCta(true);
                        setErrorBanner(
                          'Image generation requires a Pro plan. Upgrade to Pro to create images.'
                        );
                        return;
                      }
                      setImageModeActive((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs cursor-pointer ${
                      imageModeActive
                        ? 'border-[#E07A5F] bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] font-medium'
                        : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F]'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{strings.createImage}</span>
                  </button>
                )}

                {settings.features.voice && (
                  <button
                    type="button"
                    onClick={toggleVoiceInput}
                    title="Voice input"
                    className={`p-1.5 rounded-xl border cursor-pointer ${
                      isListeningVoice
                        ? 'border-red-500 bg-red-500/15 text-red-500'
                        : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F]'
                    }`}
                  >
                    {isListeningVoice ? (
                      <MicOff className="w-3.5 h-3.5" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-stone-800 dark:bg-stone-200 text-white dark:text-stone-900 px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>{strings.stop}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={!input.trim() && attachments.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] disabled:opacity-45 text-white px-4 py-1.5 text-xs font-medium shadow-sm transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send</span>
                  </button>
                )}
              </div>
            </div>
          </div>
          <footer className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-stone-500 dark:text-stone-400">
            <div className="flex items-center gap-2">
              <MarcoLogo variant="full" className="w-16" />
              <span>Multi-Model AI Studio</span>
            </div>
            <button
              type="button"
              onClick={onOpenPricing}
              className="hover:text-[#E07A5F] transition-colors cursor-pointer"
            >
              {strings.plansAndPricing}
            </button>
          </footer>
        </div>
      </div>

      {/* Live Sandboxed Code Artifact & Pyodide Runner Side Panel */}
      {artifact && <ArtifactPanel artifact={artifact} onClose={() => setArtifact(null)} />}
    </div>
  );
};
