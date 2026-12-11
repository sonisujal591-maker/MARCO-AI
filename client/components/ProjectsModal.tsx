import React, { useState } from 'react';
import { FolderPlus, Paperclip, Trash2, X } from 'lucide-react';
import type { Project, UploadedFilePayload } from '../../shared/types';
import { deleteServerProject, saveServerProject } from '../services/api';
import { deleteLocalProject, saveLocalProject } from '../services/localDb';
import { extractFilesInBrowser } from '../utils/clientFileParser';

interface ProjectsModalProps {
  userId: string;
  projects: Project[];
  onClose: () => void;
  onProjectsChange: (next: Project[]) => void;
  onActivateProject: (projectId: string) => void;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  userId,
  projects,
  onClose,
  onProjectsChange,
  onActivateProject,
}) => {
  const [name, setName] = useState('');
  const [instruction, setInstruction] = useState('');
  const [files, setFiles] = useState<UploadedFilePayload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFilePick = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const parsed = await extractFilesInBrowser(Array.from(fileList));
      setFiles((prev) => [...prev, ...parsed]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse file in browser.');
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setErrorMsg(null);
    const now = new Date().toISOString();
    const project: Project = {
      id: `proj-${crypto.randomUUID()}`,
      name: name.trim(),
      customInstruction: instruction.trim(),
      files,
      createdAt: now,
      updatedAt: now,
    };
    const saved = await saveLocalProject(userId, project);
    if (userId !== 'guest') {
      await saveServerProject(saved).catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Could not sync project to server.');
      });
    }
    onProjectsChange([saved, ...projects]);
    setName('');
    setInstruction('');
    setFiles([]);
  };

  const handleDelete = async (id: string) => {
    await deleteLocalProject(id);
    if (userId !== 'guest') {
      await deleteServerProject(id).catch(() => undefined);
    }
    onProjectsChange(projects.filter((p) => p.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-[22px] border border-slate-200 dark:border-white/10 bg-white dark:bg-[#090B11] shadow-2xl overflow-hidden flex flex-col max-h-[88vh] animate-marco-fade">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
              MARCO AI Projects
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#909BB3]">
              Group chats with shared instructions and reference files synced to your account.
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
            onSubmit={handleCreate}
            className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#07080C] p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <FolderPlus className="w-4 h-4 text-[#E8805A]" />
              <span>Create New Project</span>
            </div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Project name (e.g. Q4 Product Launch)"
              required
              className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-[#0D0F16] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
            />
            <textarea
              rows={2}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Shared project system instructions applied to every chat in this project..."
              className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-[#0D0F16] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/10 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:border-[#E8805A] cursor-pointer">
                <Paperclip className="w-3.5 h-3.5" />
                <span>{uploading ? 'Parsing locally...' : 'Attach reference files'}</span>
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
                className="rounded-full marco-cta-gradient disabled:opacity-50 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Create Project
              </button>
            </div>

            {errorMsg && <p className="text-xs text-red-500">{errorMsg}</p>}

            {files.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {files.map((f) => (
                  <span
                    key={f.id}
                    className="rounded-full bg-slate-200/80 dark:bg-white/[0.06] px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-300"
                  >
                    {f.name}
                  </span>
                ))}
              </div>
            )}
          </form>

          <div className="space-y-2.5">
            {projects.length === 0 ? (
              <p className="text-center text-xs text-slate-400 py-4">No projects created yet.</p>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 dark:border-white/[0.08] p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-[#F5F6FA]">
                      {p.name}
                    </h4>
                    {p.customInstruction && (
                      <p className="text-xs text-slate-500 dark:text-[#909BB3] line-clamp-2">
                        {p.customInstruction}
                      </p>
                    )}
                    <div className="text-[11px] text-slate-400">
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
                      className="rounded-full bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] px-3 py-1.5 text-xs font-medium hover:bg-[#E8805A]/25 cursor-pointer"
                    >
                      Use in Chat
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
