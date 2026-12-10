import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import type { Conversation } from '../../shared/types';
import { fetchSharedConversation } from '../services/api';
import { MarcoLogo } from './MarcoLogo';
import { MarkdownRenderer } from './MarkdownRenderer';

interface SharedViewProps {
  shareId: string;
  onExitShare: () => void;
}

export const SharedView: React.FC<SharedViewProps> = ({ shareId, onExitShare }) => {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSharedConversation(shareId)
      .then((res) => setConversation(res.conversation))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Shared conversation not found.')
      );
  }, [shareId]);

  return (
    <div className="min-h-screen bg-[#F9F6F2] dark:bg-[#11100E] text-stone-900 dark:text-[#F5EFE6]">
      <header className="border-b border-stone-200 dark:border-stone-800 px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onExitShare}
            className="inline-flex items-center gap-2 cursor-pointer"
            title="MARCO AI Home"
          >
            <MarcoLogo
              variant="compact"
              priority
              className="w-[28px] h-[28px] sm:w-[32px] sm:h-[32px]"
            />
          </button>
          <span className="inline-flex items-center gap-1 rounded-md bg-stone-200/70 dark:bg-stone-800 px-2 py-0.5 text-[11px] text-stone-600 dark:text-stone-300">
            <Lock className="w-3 h-3 text-[#E07A5F]" />
            Read-only shared chat
          </span>
        </div>
        <button
          type="button"
          onClick={onExitShare}
          className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-1.5 text-xs font-medium hover:border-[#E07A5F] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Open MARCO AI</span>
        </button>
      </header>

      <main className="max-w-3xl mx-auto p-4 sm:p-8 space-y-5">
        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-300">
            {error}
          </div>
        ) : !conversation ? (
          <p className="text-sm text-stone-400">Loading shared conversation...</p>
        ) : (
          <>
            <h1 className="font-serif-display text-2xl font-medium">{conversation.title}</h1>
            <div className="space-y-4">
              {conversation.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl p-4 border ${
                    m.role === 'user'
                      ? 'border-[#E07A5F]/30 bg-[#E07A5F]/8'
                      : 'border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512]'
                  }`}
                >
                  <div className="text-xs font-semibold uppercase tracking-wider text-stone-400 mb-2">
                    {m.role === 'user' ? 'User' : `MARCO AI (${m.modelId || ''})`}
                  </div>
                  <MarkdownRenderer content={m.content} enableCodePreview={false} />
                </div>
              ))}
            </div>
          </>
        )}
      </main>

      <footer className="border-t border-stone-200 dark:border-stone-800 py-5 px-4 flex flex-col items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
        <MarcoLogo variant="full" className="w-28" />
        <span>MARCO AI — Multi-Model AI Studio</span>
      </footer>
    </div>
  );
};
