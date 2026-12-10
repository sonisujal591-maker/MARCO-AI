import React, { useState } from 'react';
import { Lock, Plus, Trash2, X } from 'lucide-react';
import type { PromptTemplate } from '../../shared/types';
import { deletePromptTemplate, savePromptTemplate } from '../services/api';

interface PromptLibraryModalProps {
  isAuthenticated: boolean;
  prompts: PromptTemplate[];
  onClose: () => void;
  onOpenSignIn: () => void;
  onPromptsChange: (next: PromptTemplate[]) => void;
  onInsertPrompt: (content: string) => void;
}

export const PromptLibraryModal: React.FC<PromptLibraryModalProps> = ({
  isAuthenticated,
  prompts,
  onClose,
  onOpenSignIn,
  onPromptsChange,
  onInsertPrompt,
}) => {
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('General');
  const [content, setContent] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated || !title.trim() || !content.trim()) return;
    const item: PromptTemplate = {
      id: `prompt-${crypto.randomUUID()}`,
      title: title.trim(),
      tag: tag.trim() || 'General',
      content: content.trim(),
      createdAt: new Date().toISOString(),
    };
    const res = await savePromptTemplate(item);
    onPromptsChange([res.prompt, ...prompts]);
    setTitle('');
    setContent('');
  };

  const handleDelete = async (id: string) => {
    if (!isAuthenticated) return;
    await deletePromptTemplate(id);
    onPromptsChange(prompts.filter((p) => p.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <div>
            <h2 className="font-serif-display text-lg font-medium text-stone-900 dark:text-[#F5EFE6]">
              Prompt Library
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Save, tag, and reuse your best MARCO AI prompts in one click.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {!isAuthenticated ? (
            <div className="rounded-xl border border-[#E07A5F]/35 bg-[#E07A5F]/10 p-6 text-center space-y-3">
              <Lock className="w-6 h-6 text-[#E07A5F] mx-auto" />
              <div className="text-sm font-semibold text-stone-900 dark:text-[#F5EFE6]">
                Sign in to use this
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400 max-w-md mx-auto">
                Your saved Prompt Library syncs to your account. Sign in to create, save, and reuse prompt templates across sessions.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSignIn();
                }}
                className="inline-flex items-center justify-center rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Sign in
              </button>
            </div>
          ) : (
            <>
              <form
                onSubmit={handleSave}
                className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#12100E] p-4 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Prompt title"
                    required
                    className="sm:col-span-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
                  />
                  <input
                    type="text"
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    placeholder="Tag (e.g. Code)"
                    className="rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
                  />
                </div>
                <textarea
                  rows={2}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Write reusable prompt text..."
                  required
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save Prompt</span>
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {prompts.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-stone-200 dark:border-stone-800 p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-semibold text-stone-900 dark:text-[#F5EFE6]">
                          {p.title}
                        </h4>
                        <span className="rounded bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] px-1.5 py-0.5 text-[10px] font-medium">
                          {p.tag}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 dark:text-stone-400 line-clamp-2">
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
                        className="rounded-lg bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] px-2.5 py-1.5 text-xs font-medium hover:bg-[#E07A5F]/25 cursor-pointer"
                      >
                        Insert
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id)}
                        className="p-1.5 rounded-lg text-stone-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
