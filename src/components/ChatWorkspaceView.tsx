import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  FileText,
  KeyRound,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useConnection } from '../context/ConnectionContext';
import { ApiError, readFileAsText, streamAiChat } from '../services/api';
import {
  ProviderConnectionError,
  streamChatCompletion,
} from '../services/providerConnectionService';
import { getModelMeta, getProviderMeta } from '../shared/providers';
import type {
  ChatAttachment,
  ChatMessage,
  ChatSession,
  ProviderAccountState,
  ProviderId,
  WorkspaceSettings,
} from '../shared/types';
import { ChatDashboard3DScene } from './ChatDashboard3DScene';
import { MarkdownView } from './MarkdownView';
import type { ActiveModalState } from './ModalsContainer';
import { ModelSelector } from './ModelSelector';
import { OrbCatcherGame } from './OrbCatcherGame';
import { ProviderLogo } from './ProviderLogo';

interface ChatWorkspaceViewProps {
  sessions: ChatSession[];
  activeId: string;
  onUpdateSessions: (updater: (prev: ChatSession[]) => ChatSession[]) => void;
  onSelectSession: (id: string) => void;
  settings: WorkspaceSettings;
  connectedProviders: ProviderAccountState[];
  onOpenApiManager: () => void;
  onOpenModal: (modal: ActiveModalState) => void;
  onChatHistoryUpdated: () => void;
  initialGameOpen?: boolean;
}

const STARTER_PROMPTS = [
  'Compare clean architecture patterns for a multi-provider AI backend',
  'Draft a concise product launch announcement for developers',
  'Write a TypeScript rate-limiter utility with unit tests',
];

interface ChatDetailedError {
  message: string;
  providerName?: string;
  httpStatus?: number;
  reason?: string;
  suggestedSolution?: string;
}

export function ChatWorkspaceView({
  sessions,
  activeId,
  onUpdateSessions,
  settings,
  connectedProviders,
  onOpenApiManager,
  onOpenModal,
  onChatHistoryUpdated,
  initialGameOpen = false,
}: ChatWorkspaceViewProps) {
  const { getSessionKey, getProviderBaseUrl } = useConnection();

  const [providerId, setProviderId] = useState<ProviderId>(settings.defaultProvider);
  const [modelId, setModelId] = useState<string>(settings.defaultModel);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<ChatDetailedError | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [gameOpen, setGameOpen] = useState(initialGameOpen);

  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (connectedProviders.length === 0) return;
    const matched = connectedProviders.find((p) => p.providerId === settings.defaultProvider);
    if (matched) {
      setProviderId(matched.providerId);
      const validModel = matched.availableModels.some((m) => m.id === settings.defaultModel)
        ? settings.defaultModel
        : matched.availableModels.find((m) => !m.supportsImageOutput)?.id || matched.selectedModelId;
      setModelId(validModel);
    } else {
      const first = connectedProviders[0];
      setProviderId(first.providerId);
      setModelId(
        first.availableModels.find((m) => !m.supportsImageOutput)?.id || first.selectedModelId
      );
    }
  }, [connectedProviders, settings.defaultProvider, settings.defaultModel]);

  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }, [activeSession?.messages.length, streaming, prefersReducedMotion]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const handleAttachFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    for (const file of files.slice(0, 3)) {
      if (file.size > 1024 * 1024) {
        setError({ message: `"${file.name}" exceeds the 1 MB chat attachment limit.` });
        continue;
      }
      const isText =
        file.type.startsWith('text/') ||
        /\.(txt|md|json|csv|ts|tsx|js|py|html|css)$/i.test(file.name);
      if (!isText) {
        setError({ message: 'Chat attachments support .txt, .md, .json, .csv, or source code files.' });
        continue;
      }
      try {
        const textContent = await readFileAsText(file);
        setAttachments((prev) => [
          ...prev,
          {
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'text/plain',
            sizeBytes: file.size,
            textContent: textContent.slice(0, 12000),
          },
        ]);
      } catch {
        setError({ message: `Could not read "${file.name}".` });
      }
    }
  };

  const sendConversation = async (historyToSend: ChatMessage[]) => {
    if (streaming || !activeSession) return;
    if (connectedProviders.length === 0) {
      setError({
        message: 'No AI provider is connected yet.',
        reason: 'Connect a verified API key in API Manager to start chatting.',
        suggestedSolution: 'Click API Manager to connect a key.',
      });
      return;
    }
    setError(null);
    setStreaming(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const assistantId = `msg-a-${Date.now()}`;
    const placeholderMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      providerId,
      modelId,
      createdAt: new Date().toISOString(),
    };

    const firstUserText = historyToSend.find((m) => m.role === 'user')?.content || 'New Chat';
    const nextTitle = firstUserText.slice(0, 42);

    onUpdateSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              title: s.messages.length === 0 ? nextTitle : s.title,
              messages: [...historyToSend, placeholderMsg],
              updatedAt: new Date().toISOString(),
            }
          : s
      )
    );

    const activeProv = connectedProviders.find((p) => p.providerId === providerId);
    const activeMeta = getProviderMeta(providerId);
    const providerLabel = activeProv?.providerLabel || activeMeta?.name || providerId;
    const sessionKey = getSessionKey(providerId);

    const appendChunk = (chunk: string) => {
      onUpdateSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + chunk } : m
                ),
              }
            : s
        )
      );
    };

    try {
      if (sessionKey) {
        await streamChatCompletion({
          providerId,
          providerLabel,
          baseUrl: getProviderBaseUrl(providerId),
          apiKey: sessionKey,
          modelId,
          messages: historyToSend.map((m) => ({ role: m.role, content: m.content })),
          signal: controller.signal,
          onChunk: appendChunk,
        });
        onUpdateSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, providerId, modelId } : m
                  ),
                }
              : s
          )
        );
      } else {
        const res = await streamAiChat({
          messages: historyToSend.map((m) => ({ role: m.role, content: m.content })),
          providerId,
          model: modelId,
          signal: controller.signal,
          onChunk: appendChunk,
        });
        onUpdateSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId
                      ? { ...m, providerId: res.providerId ?? providerId, modelId: res.modelUsed }
                      : m
                  ),
                }
              : s
          )
        );
        onChatHistoryUpdated();
      }
    } catch (err) {
      const aborted =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof ApiError && err.code === 'REQUEST_ABORTED');

      if (!aborted) {
        if (err instanceof ProviderConnectionError) {
          setError({
            message: err.message,
            providerName: err.providerName,
            httpStatus: err.httpStatus || undefined,
            reason: err.reason,
            suggestedSolution: err.suggestedSolution,
          });
        } else if (err instanceof ApiError) {
          setError({
            message: err.message,
            providerName: err.providerName,
            httpStatus: err.status || undefined,
            reason: err.reason,
            suggestedSolution: err.suggestedSolution,
          });
        } else {
          setError({
            message: err instanceof Error ? err.message : 'Unable to complete AI chat response.',
            suggestedSolution: 'Click Retry to try the request again.',
          });
        }
      }

      onUpdateSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                messages: s.messages.filter(
                  (m) => m.id !== assistantId || m.content.trim().length > 0
                ),
              }
            : s
        )
      );
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  const handleSubmit = (e?: FormEvent, presetText?: string) => {
    e?.preventDefault();
    const text = (presetText ?? input).trim();
    if ((!text && attachments.length === 0) || streaming || !activeSession) return;
    if (connectedProviders.length === 0) return;

    const attachmentContext = attachments
      .map((a) => `\n\n[Attached file: ${a.name}]\n${a.textContent || ''}`)
      .join('');

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      content: `${text}${attachmentContext}`.trim(),
      attachmentNames: attachments.map((a) => a.name),
      createdAt: new Date().toISOString(),
    };

    if (!presetText) setInput('');
    setAttachments([]);
    void sendConversation([...activeSession.messages, userMsg]);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleRegenerateLast = () => {
    if (streaming || !activeSession || activeSession.messages.length === 0) return;
    const msgs = [...activeSession.messages];
    if (msgs[msgs.length - 1].role === 'assistant') {
      msgs.pop();
    }
    if (msgs.length > 0) {
      void sendConversation(msgs);
    }
  };

  const handleRetryFailed = () => {
    if (streaming || !activeSession || activeSession.messages.length === 0) return;
    const msgs = [...activeSession.messages];
    if (msgs[msgs.length - 1].role === 'assistant') {
      msgs.pop();
    }
    if (msgs.length > 0) {
      void sendConversation(msgs);
    }
  };

  const handleClearCurrent = () => {
    if (streaming || !activeSession) return;
    onOpenModal({
      type: 'confirm',
      title: 'Clear Conversation',
      description: 'Remove all messages from this chat thread?',
      confirmLabel: 'Clear Chat',
      onConfirm: () => {
        onUpdateSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id ? { ...s, title: 'New Conversation', messages: [] } : s
          )
        );
        setError(null);
      },
    });
  };

  const handleCopy = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  const isEmpty = !activeSession || activeSession.messages.length === 0;
  const activeConnectedProvider = connectedProviders.find((p) => p.providerId === providerId);
  const activeProviderMeta = getProviderMeta(providerId);
  const activeModelMeta = getModelMeta(
    modelId,
    providerId,
    activeConnectedProvider?.availableModels
  );
  const providerDisplayName =
    activeConnectedProvider?.providerLabel || activeProviderMeta?.shortName || providerId;
  const modelDisplayName = activeModelMeta?.label ?? modelId;

  const canSend =
    connectedProviders.length > 0 && (Boolean(input.trim()) || attachments.length > 0);

  return (
    <div className="relative flex flex-col h-[calc(100vh-7.5rem)]">
      {/* Interactive 3D Three.js Dashboard Background (fades out after 1st message, back in on New Chat) */}
      <ChatDashboard3DScene visible={isEmpty && !gameOpen} />

      <div className="relative z-10 flex flex-col flex-1 min-h-0 max-w-4xl w-full mx-auto">

      {/* Top Strip inside Chat */}
      <div className="relative z-10 flex items-center justify-between gap-3 pb-3">
        {activeConnectedProvider ? (
          <div
            data-testid="chat-connected-status"
            className="inline-flex items-center gap-2 text-xs text-[#6B6862] dark:text-[#9F9A90]"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
            <ProviderLogo
              providerId={providerId}
              className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]"
            />
            <span className="font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
              Connected: {providerDisplayName} · {modelDisplayName}
            </span>
            {activeConnectedProvider.viaProxy && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#F4F2EC] dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27]">
                via proxy
              </span>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenApiManager}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Connect an AI API key to start chatting
          </button>
        )}

        <div className="flex items-center gap-2">
          {!isEmpty && (
            <>
              <button
                type="button"
                onClick={handleRegenerateLast}
                disabled={streaming || connectedProviders.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] rounded-lg disabled:opacity-40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Regenerate
              </button>
              <button
                type="button"
                onClick={handleClearCurrent}
                disabled={streaming}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] rounded-lg disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* Scrollable Conversation Body */}
      <div className="relative z-10 flex-1 overflow-y-auto px-1 sm:px-4 py-4 space-y-6">
        {isEmpty ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto py-8 select-none">
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="space-y-3"
            >
              <div className="w-11 h-11 rounded-2xl bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center mx-auto text-[#C25B3A] dark:text-[#D97757] shadow-2xs">
                {activeConnectedProvider ? (
                  <ProviderLogo providerId={providerId} className="w-5 h-5" />
                ) : (
                  <MessageSquare className="w-5 h-5" />
                )}
              </div>
              <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA] drop-shadow-[0_2px_10px_rgba(20,20,19,0.7)]">
                How can I help you today?
              </h1>
              <p className="text-sm text-[#6B6862] dark:text-[#D1CBC0] drop-shadow-[0_1px_6px_rgba(20,20,19,0.75)]">
                {connectedProviders.length > 0
                  ? 'Switch seamlessly between connected AI providers below and stream responses in real time.'
                  : 'No AI providers are connected yet. Connect a verified API key in API Manager to start streaming conversations.'}
              </p>
            </motion.div>

            {connectedProviders.length > 0 ? (
              <div className="mt-7 w-full space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full">
                  {STARTER_PROMPTS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => handleSubmit(undefined, starter)}
                      className="text-left p-3.5 rounded-xl bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] hover:border-[#C25B3A]/70 text-xs text-[#524F4A] dark:text-[#B5B0A6] leading-relaxed transition-colors"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setGameOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:border-[#D97757] text-[#1F1E1D] dark:text-[#F3F1EA] transition-colors"
                  >
                    <span>🎮 Play</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-6 flex flex-col items-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenApiManager}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg transition-colors"
                >
                  <KeyRound className="w-4 h-4" />
                  Connect AI API in API Manager
                </button>
                <button
                  type="button"
                  onClick={() => setGameOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:border-[#D97757] text-[#1F1E1D] dark:text-[#F3F1EA] transition-colors"
                >
                  <span>🎮 Play</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-6 pb-4">
            {activeSession.messages.map((msg) => (
              <motion.div
                key={msg.id}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed bg-[#EFECE4] dark:bg-[#272522] text-[#1F1E1D] dark:text-[#F3F1EA]">
                    {msg.attachmentNames && msg.attachmentNames.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {msg.attachmentNames.map((name) => (
                          <span
                            key={name}
                            className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-white dark:bg-[#141413] text-[#6B6862]"
                          >
                            <FileText className="w-3 h-3" />
                            {name}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  </div>
                ) : (
                  <div className="w-full space-y-2">
                    <div className="flex items-center gap-2 text-xs text-[#6B6862] dark:text-[#9F9A90]">
                      <ProviderLogo
                        providerId={msg.providerId ?? providerId}
                        className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]"
                      />
                      <span className="font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                        {getModelMeta(
                          msg.modelId || modelId,
                          msg.providerId ?? providerId,
                          connectedProviders.find(
                            (s) => s.providerId === (msg.providerId ?? providerId)
                          )?.availableModels
                        )?.label ||
                          msg.modelId ||
                          'Assistant'}
                      </span>
                    </div>

                    {msg.content ? (
                      <MarkdownView content={msg.content} />
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-[#6B6862] dark:text-[#9F9A90] py-1">
                        <span className="w-2 h-2 rounded-full bg-[#C25B3A] animate-pulse" />
                        Generating response...
                      </span>
                    )}

                    {msg.content && (
                      <div className="flex items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 text-xs text-[#6B6862] hover:text-[#1F1E1D] dark:hover:text-[#F3F1EA]"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedId === msg.id ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            ))}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Inline Error Banner with Retry & API Manager */}
      {error && (
        <div
          role="alert"
          className="relative z-20 max-w-3xl w-full mx-auto mb-2 px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 flex items-start justify-between gap-3 text-xs text-red-900 dark:text-red-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                {error.providerName ? `${error.providerName}` : 'Chat Error'}
                {error.httpStatus ? ` · HTTP ${error.httpStatus}` : ''}
              </p>
              <p>{error.reason || error.message}</p>
              {error.suggestedSolution && (
                <p className="opacity-90">
                  <span className="font-semibold">Fix: </span>
                  {error.suggestedSolution}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeSession && activeSession.messages.length > 0 && !streaming && (
              <button
                type="button"
                onClick={handleRetryFailed}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={onOpenApiManager}
              className="font-semibold underline"
            >
              API Manager
            </button>
          </div>
        </div>
      )}

      {/* Centered Composer */}
      <form
        onSubmit={(e) => handleSubmit(e)}
        className="relative z-20 max-w-3xl w-full mx-auto bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] focus-within:border-[#C25B3A]/70 rounded-2xl p-3 shadow-sm transition-colors"
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2 px-1">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] text-xs"
              >
                <FileText className="w-3.5 h-3.5 text-[#C25B3A]" />
                <span className="max-w-[160px] truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label={`Remove attachment ${att.name}`}
                  className="text-[#6B6862] hover:text-red-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <label htmlFor="chat-composer" className="sr-only">
          Message AI Chat
        </label>
        <textarea
          ref={textareaRef}
          id="chat-composer"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message Cairn... (Enter to send, Shift+Enter for new line)"
          className="w-full px-2 py-1.5 text-sm bg-transparent text-[#1F1E1D] dark:text-[#F3F1EA] placeholder-[#6B6862] dark:placeholder-[#9F9A90] focus:outline-none resize-none max-h-[180px]"
        />

        <div className="mt-2 pt-2 border-t border-[#E6E2D8]/70 dark:border-[#2D2B27] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.json,.csv,.ts,.tsx,.js,.py"
              multiple
              onChange={(e) => void handleAttachFiles(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach text or code file"
              title="Attach text or code file"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] text-[#6B6862] hover:text-[#1F1E1D] dark:text-[#9F9A90] dark:hover:text-[#F3F1EA] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Attach</span>
            </button>

            <ModelSelector
              providerId={providerId}
              modelId={modelId}
              connectedProviders={connectedProviders}
              compact
              onChange={(nextProvider, nextModel) => {
                setProviderId(nextProvider);
                setModelId(nextModel);
              }}
              onOpenApiManager={onOpenApiManager}
            />
          </div>

          <div className="flex items-center gap-2">
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                aria-label="Send message"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-40 rounded-lg transition-colors"
              >
                <span>Send</span>
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </form>
      </div>

      {gameOpen && <OrbCatcherGame onClose={() => setGameOpen(false)} />}
    </div>
  );
}
