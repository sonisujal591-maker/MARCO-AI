import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  Menu,
  Moon,
  Paperclip,
  Pencil,
  RefreshCw,
  Settings,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { ApiRequestError, SessionExpiredError, streamChat } from '../services/api';
import { formatModelLabel } from '../shared/modelFilter';
import type {
  ChatErrorState,
  ChatMessage,
  ChatSettings,
  Conversation,
  ProviderId,
  ProviderStatus,
  ThemeMode,
} from '../shared/types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ModelDropdown } from './ModelDropdown';
import { ProviderLogo } from './ProviderLogo';
import { WireframeTorus } from './WireframeTorus';

interface ChatViewProps {
  conversation: Conversation;
  providers: ProviderStatus[];
  settings: ChatSettings;
  theme: ThemeMode;
  onOpenMobileSidebar: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onUpdateConversation: (id: string, updater: (conv: Conversation) => Conversation) => void;
}

const SUGGESTION_PROMPTS = [
  {
    title: 'Architecture trade-offs',
    prompt: 'Compare event-driven microservices vs a modular monolith for a 10-person team.',
  },
  {
    title: 'TypeScript utility',
    prompt: 'Write a clean TypeScript sliding-window rate limiter with unit test examples.',
  },
  {
    title: 'Product launch note',
    prompt: 'Draft a concise, grounded product changelog announcing multi-model streaming support.',
  },
];

export function ChatView({
  conversation,
  providers,
  settings,
  theme,
  onOpenMobileSidebar,
  onToggleTheme,
  onOpenSettings,
  onUpdateConversation,
}: ChatViewProps) {
  const [composerText, setComposerText] = useState('');
  const [attachmentPlaceholder, setAttachmentPlaceholder] = useState<{
    name: string;
    note: string;
  } | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<ChatErrorState | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeProvider = providers.find((p) => p.id === conversation.providerId);
  const anyConnected = providers.some((p) => p.connected);

  // Auto-scroll smoothly as messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation.messages.length, streaming]);

  // Auto-resize composer textarea without layout jump
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [composerText]);

  const stopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const runCompletion = async (
    historyToSend: ChatMessage[],
    targetProviderId: ProviderId,
    targetModelId: string
  ) => {
    if (streaming) return;
    setError(null);

    if (!anyConnected) {
      setError({
        message:
          'No AI provider API keys are configured on the server yet. Add at least one key in your environment settings.',
        retryable: false,
      });
      return;
    }

    const providerStatus = providers.find((p) => p.id === targetProviderId);
    if (!providerStatus?.connected) {
      setError({
        message: `${providerStatus?.name || targetProviderId} is not configured. Select a connected model or check your API settings.`,
        retryable: false,
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    const assistantMsgId = `msg-a-${Date.now()}`;
    const placeholderAssistant: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      providerId: targetProviderId,
      modelId: targetModelId,
      createdAt: new Date().toISOString(),
    };

    const firstUser = historyToSend.find((m) => m.role === 'user')?.content || 'New Conversation';
    const nextTitle =
      conversation.title === 'New Conversation' || conversation.messages.length === 0
        ? firstUser.slice(0, 46)
        : conversation.title;

    onUpdateConversation(conversation.id, (conv) => ({
      ...conv,
      title: nextTitle,
      providerId: targetProviderId,
      modelId: targetModelId,
      messages: [...historyToSend, placeholderAssistant],
      updatedAt: new Date().toISOString(),
    }));

    try {
      await streamChat({
        providerId: targetProviderId,
        modelId: targetModelId,
        messages: historyToSend.map((m) => ({ role: m.role, content: m.content })),
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        signal: controller.signal,
        onChunk: (chunk) => {
          onUpdateConversation(conversation.id, (conv) => ({
            ...conv,
            messages: conv.messages.map((m) =>
              m.id === assistantMsgId ? { ...m, content: m.content + chunk } : m
            ),
          }));
        },
      });
    } catch (err) {
      if (err instanceof SessionExpiredError) return;
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }

      // Remove empty assistant placeholder if generation failed before producing text
      onUpdateConversation(conversation.id, (conv) => ({
        ...conv,
        messages: conv.messages.filter((m) => !(m.id === assistantMsgId && !m.content.trim())),
      }));

      if (err instanceof ApiRequestError) {
        setError({
          message: err.message,
          code: err.code,
          providerName: err.providerName,
          retryable: true,
        });
      } else {
        setError({
          message: 'Connection interrupted while streaming response. Please try again.',
          retryable: true,
        });
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSendPrompt = (rawText?: string) => {
    const text = (rawText ?? composerText).trim();
    if (!text || streaming) return;

    const userMessage: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };

    if (!rawText) {
      setComposerText('');
      setAttachmentPlaceholder(null);
    }

    const nextHistory = [...conversation.messages, userMessage];
    void runCompletion(nextHistory, conversation.providerId, conversation.modelId);
  };

  const handleRegenerate = () => {
    if (streaming || conversation.messages.length === 0) return;
    // Trim trailing assistant messages so we resend up to the last user prompt
    let cutIndex = conversation.messages.length;
    while (cutIndex > 0 && conversation.messages[cutIndex - 1].role === 'assistant') {
      cutIndex -= 1;
    }
    const baseHistory = conversation.messages.slice(0, cutIndex);
    if (baseHistory.length === 0) return;
    void runCompletion(baseHistory, conversation.providerId, conversation.modelId);
  };

  const handleRetry = () => {
    if (streaming || conversation.messages.length === 0) return;
    let cutIndex = conversation.messages.length;
    while (cutIndex > 0 && conversation.messages[cutIndex - 1].role === 'assistant') {
      cutIndex -= 1;
    }
    const baseHistory = conversation.messages.slice(0, cutIndex);
    if (baseHistory.length === 0) return;
    void runCompletion(baseHistory, conversation.providerId, conversation.modelId);
  };

  const handleSaveEditLastMessage = (msgId: string) => {
    const trimmed = editingText.trim();
    if (!trimmed || streaming) return;
    const msgIdx = conversation.messages.findIndex((m) => m.id === msgId);
    if (msgIdx === -1) return;

    const updatedHistory: ChatMessage[] = [
      ...conversation.messages.slice(0, msgIdx),
      { ...conversation.messages[msgIdx], content: trimmed },
    ];
    setEditingMsgId(null);
    setEditingText('');
    void runCompletion(updatedHistory, conversation.providerId, conversation.modelId);
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendPrompt();
    }
  };

  const handleFilePlaceholderChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAttachmentPlaceholder({
      name: file.name,
      note: 'Attachment preview (file context upload coming soon)',
    });
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(id);
      setTimeout(() => setCopiedMsgId(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  // Identify indices for "edit last user message" and "regenerate last assistant message"
  let lastUserIdx = -1;
  let lastAssistantIdx = -1;
  conversation.messages.forEach((m, idx) => {
    if (m.role === 'user') lastUserIdx = idx;
    if (m.role === 'assistant') lastAssistantIdx = idx;
  });

  const isEmpty = conversation.messages.length === 0;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-screen bg-[#FAF8F5] dark:bg-[#11100E] text-[#1B1815] dark:text-[#F4EFE6]">
      {/* Top Bar */}
      <header className="h-14 px-3 sm:px-6 border-b border-[#E3DDD3] dark:border-[#2E2924] flex items-center justify-between gap-3 bg-[#FAF8F5]/90 dark:bg-[#11100E]/90 backdrop-blur shrink-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open conversation history"
            className="lg:hidden p-2 rounded-lg text-[#685F55] dark:text-[#A69C8E] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Switching models mid-conversation preserves chat history */}
          <ModelDropdown
            providers={providers}
            providerId={conversation.providerId}
            modelId={conversation.modelId}
            disabled={streaming}
            onSelect={(nextPid, nextMid) => {
              onUpdateConversation(conversation.id, (conv) => ({
                ...conv,
                providerId: nextPid,
                modelId: nextMid,
              }));
            }}
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="p-2 rounded-lg border border-[#E3DDD3] dark:border-[#2E2924] text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open API and model settings"
            className="p-2 rounded-lg border border-[#E3DDD3] dark:border-[#2E2924] text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Message / Empty State Area */}
      <div className="flex-1 overflow-y-auto">
        {isEmpty ? (
          <div className="min-h-full flex flex-col items-center justify-center px-4 py-10 text-center cairn-fade-in">
            <WireframeTorus className="w-40 h-40 sm:w-44 sm:h-44 mb-4" />

            <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight max-w-xl">
              Every model, one calm thread.
            </h1>
            <p className="mt-2.5 text-sm sm:text-base text-[#685F55] dark:text-[#A69C8E] max-w-lg">
              {activeProvider?.connected
                ? `Connected to ${activeProvider.name} (${formatModelLabel(conversation.providerId, conversation.modelId)}). Switch models anytime without losing context.`
                : 'Configure a provider API key on the server and check status in Settings to start chatting.'}
            </p>

            {/* 3 Empty-State Suggestion Cards */}
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-3xl w-full text-left">
              {SUGGESTION_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => handleSendPrompt(item.prompt)}
                  className="group p-4 rounded-xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] hover:border-[#E07A5F]/65 hover:-translate-y-0.5 transition-all duration-150 flex flex-col justify-between"
                >
                  <span className="text-xs font-semibold text-[#D2684B] dark:text-[#E07A5F]">
                    {item.title}
                  </span>
                  <span className="mt-1.5 text-xs sm:text-[13px] text-[#685F55] dark:text-[#A69C8E] group-hover:text-[#1B1815] dark:group-hover:text-[#F4EFE6] leading-relaxed">
                    {item.prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
            {conversation.messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isLastUser = isUser && idx === lastUserIdx;
              const isLastAssistant = !isUser && idx === lastAssistantIdx;
              const isEditing = editingMsgId === msg.id;

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end cairn-fade-in">
                    <div className="max-w-[88%] sm:max-w-[78%] space-y-1.5">
                      {isEditing ? (
                        <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E07A5F] p-3 space-y-2.5 w-full sm:min-w-[360px]">
                          <textarea
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            rows={3}
                            aria-label="Edit your last message"
                            className="w-full bg-transparent text-sm focus:outline-none resize-y"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditingText('');
                              }}
                              className="px-3 py-1 rounded-lg text-xs border border-[#E3DDD3] dark:border-[#2E2924] text-[#685F55] dark:text-[#A69C8E]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditLastMessage(msg.id)}
                              className="px-3 py-1 rounded-lg text-xs font-medium bg-[#D2684B] dark:bg-[#E07A5F] text-white"
                            >
                              Save & resend
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-2xl rounded-tr-sm bg-[#EAE3D7] dark:bg-[#24201C] border border-[#E3DDD3] dark:border-[#2E2924] px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      )}

                      {isLastUser && !isEditing && !streaming && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsgId(msg.id);
                              setEditingText(msg.content);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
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

              return (
                <div key={msg.id} className="flex items-start gap-3 cairn-fade-in">
                  <div className="w-7 h-7 rounded-full bg-[#E07A5F]/15 border border-[#E07A5F]/35 flex items-center justify-center shrink-0 mt-0.5">
                    <ProviderLogo
                      providerId={msg.providerId || conversation.providerId}
                      className="w-3.5 h-3.5 text-[#D2684B] dark:text-[#E07A5F]"
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="text-[11px] font-medium text-[#685F55] dark:text-[#A69C8E]">
                      {formatModelLabel(
                        msg.providerId || conversation.providerId,
                        msg.modelId || conversation.modelId
                      )}
                    </div>

                    {msg.content ? (
                      <MarkdownRenderer content={msg.content} />
                    ) : (
                      <div className="flex items-center gap-1.5 py-2 text-xs text-[#685F55] dark:text-[#A69C8E]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#E07A5F] animate-pulse" />
                        <span>Thinking...</span>
                      </div>
                    )}

                    {msg.content && !(streaming && isLastAssistant) && (
                      <div className="flex items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 text-xs text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
                        >
                          {copiedMsgId === msg.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>

                        {isLastAssistant && (
                          <button
                            type="button"
                            onClick={handleRegenerate}
                            className="inline-flex items-center gap-1 text-xs text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Friendly Error Banner + Retry + Link to API Settings */}
      {error && (
        <div className="max-w-3xl w-full mx-auto px-4 sm:px-6 pb-2">
          <div
            role="alert"
            className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm"
          >
            <div className="flex items-start gap-2.5 text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error.message}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {error.retryable && conversation.messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleRetry}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#E07A5F] text-white text-xs font-medium hover:bg-[#CE674C] transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3 py-1 rounded-lg border border-red-500/30 text-xs font-medium text-red-700 dark:text-red-200 hover:bg-red-500/10 transition-colors"
              >
                API Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-[#E3DDD3] dark:border-[#2E2924] bg-[#FAF8F5] dark:bg-[#11100E] px-4 sm:px-6 py-3.5 shrink-0">
        <div className="max-w-3xl mx-auto space-y-2">
          {attachmentPlaceholder && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#EAE3D7] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] text-xs">
              <span className="font-medium truncate max-w-[180px]">
                {attachmentPlaceholder.name}
              </span>
              <span className="text-[#685F55] dark:text-[#A69C8E]">
                · {attachmentPlaceholder.note}
              </span>
              <button
                type="button"
                aria-label="Remove attachment placeholder"
                onClick={() => setAttachmentPlaceholder(null)}
                className="text-[#685F55] hover:text-[#1B1815] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-2 rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] focus-within:border-[#E07A5F] px-3 py-2.5 shadow-sm transition-colors">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFilePlaceholderChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach file (placeholder)"
              aria-label="Attach file"
              className="p-2 rounded-lg text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] hover:bg-black/5 dark:hover:bg-white/5 transition-colors shrink-0"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder="Message Cairn... (Enter to send, Shift+Enter for new line)"
              aria-label="Chat message input"
              className="flex-1 bg-transparent text-sm sm:text-[15px] text-[#1B1815] dark:text-[#F4EFE6] placeholder-[#685F55]/70 dark:placeholder-[#A69C8E]/70 focus:outline-none resize-none max-h-[180px] py-1.5"
            />

            {streaming ? (
              <button
                type="button"
                onClick={stopGeneration}
                aria-label="Stop generation"
                className="px-3 py-2 rounded-xl bg-[#282420] dark:bg-[#2E2924] text-[#F4EFE6] hover:bg-[#3A342E] text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSendPrompt()}
                disabled={!composerText.trim()}
                aria-label="Send message"
                className="w-9 h-9 rounded-xl bg-[#D2684B] hover:bg-[#BA553A] dark:bg-[#E07A5F] dark:hover:bg-[#CE674C] text-white flex items-center justify-center shrink-0 transition-colors disabled:opacity-40"
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
