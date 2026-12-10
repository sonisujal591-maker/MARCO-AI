import React, { useState } from 'react';
import { FolderPlus, Lock, Paperclip, Trash2, X } from 'lucide-react';
import type { Project, UploadedFilePayload } from '../../shared/types';
import { deleteProject, saveProject, uploadAndExtractFiles } from '../services/api';

interface ProjectsModalProps {
  isAuthenticated: boolean;
  projects: Project[];
  onClose: () => void;
  onOpenSignIn: () => void;
  onProjectsChange: (next: Project[]) => void;
  onActivateProject: (projectId: string) => void;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  isAuthenticated,
  projects,
  onClose,
  onOpenSignIn,
  onProjectsChange,
  onActivateProject,
}) => {
  const [name, setName] = useState('');
  const [instruction, setInstruction] = useState('');
  const [files, setFiles] = useState<UploadedFilePayload[]>([]);
  const [uploading, setUploading] = useState(false);

  const handleFilePick = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      const parsed = await uploadAndExtractFiles(Array.from(fileList));
      setFiles((prev) => [...prev, ...parsed]);
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated || !name.trim()) return;
    const now = new Date().toISOString();
    const project: Project = {
      id: `proj-${crypto.randomUUID()}`,
      name: name.trim(),
      customInstruction: instruction.trim(),
      files,
      createdAt: now,
      updatedAt: now,
    };
    const res = await saveProject(project);
    onProjectsChange([res.project, ...projects]);
    setName('');
    setInstruction('');
    setFiles([]);
  };

  const handleDelete = async (id: string) => {
    if (!isAuthenticated) return;
    await deleteProject(id);
    onProjectsChange(projects.filter((p) => p.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <div>
            <h2 className="font-serif-display text-lg font-medium text-stone-900 dark:text-[#F5EFE6]">
              MARCO AI Projects
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Group chats with shared custom instructions and reference files.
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
                Projects and shared reference files are saved per user account. Sign in to create and sync projects across devices.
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
                onSubmit={handleCreate}
                className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#12100E] p-4 space-y-3"
              >
                <div className="text-xs font-semibold text-stone-700 dark:text-stone-200 flex items-center gap-1.5">
                  <FolderPlus className="w-4 h-4 text-[#E07A5F]" />
                  <span>Create New Project</span>
                </div>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Project name (e.g. Q4 Product Launch)"
                  required
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
                />
                <textarea
                  rows={2}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="Shared project system instructions applied to every chat in this project..."
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-1.5 text-xs text-stone-700 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>{uploading ? 'Extracting...' : 'Attach reference files'}</span>
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => handleFilePick(e.target.files)}
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={!name.trim()}
                    className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] disabled:opacity-50 px-4 py-1.5 text-xs font-medium text-white cursor-pointer"
                  >
                    Create Project
                  </button>
                </div>

                {files.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {files.map((f) => (
                      <span
                        key={f.id}
                        className="rounded-lg bg-stone-200/80 dark:bg-stone-800 px-2 py-1 text-[11px] text-stone-700 dark:text-stone-300"
                      >
                        {f.name}
                      </span>
                    ))}
                  </div>
                )}
              </form>

              <div className="space-y-2.5">
                {projects.length === 0 ? (
                  <p className="text-center text-xs text-stone-400 py-4">
                    No projects created yet.
                  </p>
                ) : (
                  projects.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-stone-200 dark:border-stone-800 p-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <h4 className="text-sm font-semibold text-stone-900 dark:text-[#F5EFE6]">
                          {p.name}
                        </h4>
                        {p.customInstruction && (
                          <p className="text-xs text-stone-500 dark:text-stone-400 line-clamp-2">
                            {p.customInstruction}
                          </p>
                        )}
                        <div className="text-[11px] text-stone-400">
                          {p.files.length} shared file{p.files.length === 1 ? '' : 's'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onActivateProject(p.id);
                            onClose();
                          }}
                          className="rounded-lg bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] px-2.5 py-1.5 text-xs font-medium hover:bg-[#E07A5F]/25 cursor-pointer"
                        >
                          Use in Chat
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
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
