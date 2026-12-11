import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { PromptTemplate } from '../../shared/types';
import { deleteServerPrompt, saveServerPrompt } from '../services/api';
import { deleteLocalPrompt, saveLocalPrompt } from '../services/localDb';

interface PromptLibraryModalProps {
  userId: string;
  prompts: PromptTemplate[];
  onClose: () => void;
  onPromptsChange: (next: PromptTemplate[]) => void;
  onInsertPrompt: (content: string) => void;
}

export const PromptLibraryModal: React.FC<PromptLibraryModalProps> = ({
  userId,
  prompts,
  onClose,
  onPromptsChange,
  onInsertPrompt,
}) => {
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('General');
  const [content, setContent] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const item: PromptTemplate = {
      id: `prompt-${crypto.randomUUID()}`,
      title: title.trim(),
      tag: tag.trim() || 'General',
      content: content.trim(),
      createdAt: new Date().toISOString(),
    };
    const saved = await saveLocalPrompt(userId, item);
    if (userId !== 'guest') {
      await saveServerPrompt(saved).catch(() => undefined);
    }
    onPromptsChange([saved, ...prompts]);
    setTitle('');
    setContent('');
  };

  const handleDelete = async (id: string) => {
    await deleteLocalPrompt(id);
    if (userId !== 'guest') {
      await deleteServerPrompt(id).catch(() => undefined);
    }
    onPromptsChange(prompts.filter((p) => p.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-[22px] border border-slate-200 dark:border-white/10 bg-white dark:bg-[#090B11] shadow-2xl overflow-hidden flex flex-col max-h-[88vh] animate-marco-fade">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
              Prompt Library
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#909BB3]">
              Save, tag, and reuse your best MARCO AI prompts in one click (synced to your account).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          <form
            onSubmit={handleSave}
            className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#07080C] p-4 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Prompt title"
                required
                className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-[#0D0F16] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
              />
              <input
                type="text"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="Tag (e.g. Code)"
                className="rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-[#0D0F16] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
              />
            </div>
            <textarea
              rows={2}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write reusable prompt text..."
              required
              className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-[#0D0F16] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save Prompt</span>
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {prompts.length === 0 ? (
              <p className="text-center text-xs text-slate-400 py-4">No prompts saved yet.</p>
            ) : (
              prompts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 dark:border-white/[0.08] p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-[#F5F6FA]">
                        {p.title}
                      </h4>
                      <span className="rounded-full bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] px-2 py-0.5 text-[10px] font-medium">
                        {p.tag}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-[#909BB3] line-clamp-2">
                      {p.content}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onInsertPrompt(p.content);
                        onClose();
                      }}
                      className="rounded-full bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] px-3 py-1.5 text-xs font-medium hover:bg-[#E8805A]/25 cursor-pointer"
                    >
                      Insert
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(p.id)}
                      className="p-1.5 rounded-full text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
