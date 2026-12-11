import React, { useMemo } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import type { Conversation } from '../../shared/types';
import { decodeSharePayload } from '../utils/shareLink';
import { MarcoLogo } from './MarcoLogo';
import { MarkdownRenderer } from './MarkdownRenderer';

interface SharedViewProps {
  sharePayload: string;
  onExitShare: () => void;
}

export const SharedView: React.FC<SharedViewProps> = ({ sharePayload, onExitShare }) => {
  const conversation: Conversation | null = useMemo(
    () => decodeSharePayload(sharePayload),
    [sharePayload]
  );

  return (
    <div className="min-h-screen bg-[#F6F7FB] dark:bg-[#050507] text-[#11131C] dark:text-[#F5F6FA]">
      <header className="border-b border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-[#0B0D14]/85 backdrop-blur-xl px-4 sm:px-8 py-3.5 flex items-center justify-between">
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
          <span className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-[#647087] dark:text-[#909BB3]">
            <Lock className="w-3 h-3 text-[#E8805A]" />
            Read-only local share link
          </span>
        </div>
        <button
          type="button"
          onClick={onExitShare}
          className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-white/70 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium hover:border-[#E8805A]/50 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Open MARCO AI</span>
        </button>
      </header>

      <main className="max-w-3xl mx-auto p-4 sm:p-8 space-y-5">
        {!conversation ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-300">
            Shared conversation link is invalid or incomplete.
          </div>
        ) : (
          <>
            <h1 className="font-serif-display text-2xl font-medium">{conversation.title}</h1>
            <div className="space-y-4">
              {conversation.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-[20px] p-4 sm:p-5 border ${
                    m.role === 'user'
                      ? 'border-[#E8805A]/30 bg-[#E8805A]/[0.08]'
                      : 'border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0F16]/90'
                  }`}
                >
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#647087] dark:text-[#909BB3] mb-2">
                    {m.role === 'user' ? 'User' : `MARCO AI (${m.modelId || ''})`}
                  </div>
                  <MarkdownRenderer content={m.content} enableCodePreview={false} />
                </div>
              ))}
            </div>
          </>
        )}
      </main>

      <footer className="border-t border-black/[0.08] dark:border-white/[0.08] py-5 px-4 flex flex-col items-center gap-2 text-xs text-[#647087] dark:text-[#909BB3]">
        <MarcoLogo variant="full" className="w-28" />
        <span>MARCO AI — Multi-Model AI Studio</span>
      </footer>
    </div>
  );
};
