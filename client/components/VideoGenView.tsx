import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Film,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import type { MarcoCatalogModel } from '../../shared/types';
import {
  type VideoHistoryRecord,
  deleteVideoHistoryItem,
  fetchVideoHistory,
  fetchVideoModels,
  generateStudioVideo,
} from '../services/api';

export function VideoGenView({
  videoModels: propVideoModels,
  onOpenMobileMenu,
  onOpenSettings,
}: {
  videoModels?: MarcoCatalogModel[];
  onOpenMobileMenu: () => void;
  onOpenSettings: () => void;
}) {
  const [models, setModels] = useState<MarcoCatalogModel[]>(propVideoModels ?? []);
  const [loadingModels, setLoadingModels] = useState(false);
  const [mode, setMode] = useState<'t2v' | 'i2v'>('t2v');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [selectedCatalogId, setSelectedCatalogId] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [duration, setDuration] = useState<'5' | '10'>('5');
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<VideoHistoryRecord[]>([]);
  const [activeVideo, setActiveVideo] = useState<VideoHistoryRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (propVideoModels) {
      setModels(propVideoModels);
    }
  }, [propVideoModels]);

  const loadModelsAndHistory = useCallback(async () => {
    setLoadingModels(true);
    try {
      const [modelsRes, historyRes] = await Promise.all([
        fetchVideoModels().catch(() => null),
        fetchVideoHistory().catch(() => null),
      ]);
      if (modelsRes?.models) {
        setModels(modelsRes.models);
      }
      if (historyRes?.history) {
        setHistory(historyRes.history);
        setActiveVideo((prev) => prev || historyRes.history[0] || null);
      }
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    loadModelsAndHistory();
  }, [loadModelsAndHistory]);

  useEffect(() => {
    if (models.length === 0) {
      setSelectedCatalogId('');
      return;
    }
    const stillValid = models.some((m) => m.id === selectedCatalogId);
    if (!stillValid) {
      const preferred = models.find((m) => m.isDefault) || models[0];
      setSelectedCatalogId(preferred.id);
    }
  }, [models, selectedCatalogId]);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedCatalogId) || models[0] || null,
    [models, selectedCatalogId]
  );

  const readImageFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please upload a PNG, JPG, or WebP image file.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError('Source image must be 20MB or smaller.');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      setImageUrl(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    readImageFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleGenerate = async () => {
    if (!selectedModel) {
      setError('No video provider connected. Connect fal.ai or Replicate in Settings first.');
      return;
    }
    if (!prompt.trim()) {
      setError('Please enter a video prompt.');
      return;
    }
    if (mode === 'i2v' && !imageUrl) {
      setError('Please upload an input image for Image-to-Video mode.');
      return;
    }

    setError(null);
    setGenerating(true);
    setStatusMessage(`Submitting to ${selectedModel.displayName}...`);

    try {
      const json = await generateStudioVideo({
        prompt: prompt.trim(),
        negativePrompt: negativePrompt.trim() || undefined,
        modelId: selectedModel.rawModelId,
        providerId: selectedModel.providerId === 'replicate' ? 'replicate' : 'fal_ai',
        imageUrl: mode === 'i2v' && imageUrl ? imageUrl : undefined,
        aspectRatio,
        duration,
        resolution,
      });

      if (json.video) {
        setActiveVideo(json.video);
        setHistory((prev) => [json.video, ...prev]);
        setStatusMessage('Generation completed successfully.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate video.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteVideoHistoryItem(id);
      setHistory((prev) => {
        const remaining = prev.filter((v) => v.id !== id);
        if (activeVideo?.id === id) {
          setActiveVideo(remaining[0] || null);
        }
        return remaining;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete video record.');
    }
  };

  const getDisplayNameForModelId = (rawModelId: string) =>
    models.find((m) => m.rawModelId === rawModelId)?.displayName || rawModelId;

  return (
    <div className="flex-1 flex flex-col h-full bg-[#050507] text-[#F5F6FA] overflow-hidden">
      {/* Top Navbar */}
      <div className="h-16 px-4 sm:px-6 border-b border-white/10 flex items-center justify-between bg-[#050507]/80 backdrop-blur-md">
        <div className="flex items-center space-x-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="lg:hidden p-2 rounded-lg bg-white/5 hover:bg-white/10 text-white cursor-pointer"
            aria-label="Open menu"
          >
            <Film className="w-5 h-5" />
          </button>
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#FF7A4D] to-[#6CC8F5] flex items-center justify-center text-white font-bold shadow-lg">
              <Video className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-wide text-white">AI Video Studio</h1>
              <p className="text-xs text-[#909BB3] hidden sm:block">
                Cinematic text-to-video & image-to-video powered by your connected MARCO engines
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={loadModelsAndHistory}
            disabled={loadingModels}
            className="px-2.5 py-1.5 text-xs rounded-lg bg-white/5 hover:bg-white/10 text-[#909BB3] hover:text-white border border-white/10 transition inline-flex items-center gap-1.5 cursor-pointer"
            title="Refresh video models"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3 py-1.5 text-xs rounded-lg bg-white/5 hover:bg-white/10 text-[#909BB3] hover:text-white border border-white/10 transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>API Settings</span>
          </button>
        </div>
      </div>

      {/* Main Studio Body */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Controls Panel (Left) */}
        <div className="w-full lg:w-[420px] border-b lg:border-b-0 lg:border-r border-white/10 p-5 overflow-y-auto space-y-5 bg-[#050507]/40">
          {models.length === 0 && !loadingModels && (
            <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 space-y-2.5 text-xs text-amber-200">
              <div className="font-semibold text-amber-100">Video Studio is not connected yet</div>
              <p className="text-amber-200/80 leading-relaxed">
                Connect <strong>fal.ai</strong> or <strong>Replicate</strong> in Settings → Universal API Connection to activate MARCO Cinema & Motion video models.
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Connect Video Provider</span>
              </button>
            </div>
          )}

          {/* Mode Switcher */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-white/5 border border-white/10">
            <button
              type="button"
              onClick={() => setMode('t2v')}
              className={`py-2 text-xs font-medium rounded-lg transition cursor-pointer ${
                mode === 't2v' ? 'bg-[#FF7A4D] text-white shadow-md' : 'text-[#909BB3] hover:text-white'
              }`}
            >
              Text to Video
            </button>
            <button
              type="button"
              onClick={() => setMode('i2v')}
              className={`py-2 text-xs font-medium rounded-lg transition cursor-pointer ${
                mode === 'i2v' ? 'bg-[#FF7A4D] text-white shadow-md' : 'text-[#909BB3] hover:text-white'
              }`}
            >
              Image to Video
            </button>
          </div>

          {/* Model Selector */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-[#909BB3] uppercase tracking-wider">
              AI Video Model
            </label>
            <select
              value={selectedCatalogId}
              onChange={(e) => setSelectedCatalogId(e.target.value)}
              disabled={models.length === 0}
              className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-[#FF7A4D] disabled:opacity-50"
            >
              {models.length === 0 ? (
                <option value="" className="bg-[#0b0c10] text-[#909BB3]">
                  No connected video models
                </option>
              ) : (
                models.map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0b0c10] text-white">
                    {m.displayName} ({m.providerId === 'replicate' ? 'Replicate' : 'fal.ai'})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Image Upload for I2V with Drag-and-Drop */}
          {mode === 'i2v' && (
            <div className="space-y-2">
              <label className="text-xs font-medium text-[#909BB3] uppercase tracking-wider">
                Source Image
              </label>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleImageUpload}
                accept="image/*"
                className="hidden"
              />
              {imageUrl ? (
                <div className="relative rounded-xl overflow-hidden border border-white/10 bg-black/40 h-36 flex items-center justify-center">
                  <img src={imageUrl} alt="Source" className="max-h-full object-contain" />
                  <button
                    type="button"
                    onClick={() => setImageUrl(null)}
                    className="absolute top-2 right-2 px-2 py-1 rounded bg-black/70 text-xs text-red-400 hover:bg-red-500 hover:text-white transition cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingImage(true);
                  }}
                  onDragLeave={() => setIsDraggingImage(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingImage(false);
                    readImageFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition bg-white/[0.02] ${
                    isDraggingImage
                      ? 'border-[#FF7A4D] bg-[#FF7A4D]/10'
                      : 'border-white/15 hover:border-[#FF7A4D]/50'
                  }`}
                >
                  <Upload className="w-6 h-6 mx-auto mb-2 text-[#909BB3]" />
                  <p className="text-xs text-white font-medium">
                    Click or drag &amp; drop source image
                  </p>
                  <p className="text-[10px] text-[#909BB3] mt-1">PNG, JPG, WebP up to 20MB</p>
                </div>
              )}
            </div>
          )}

          {/* Prompt */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-[#909BB3] uppercase tracking-wider">Prompt</label>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Cinematic drone shot flying through a glowing futuristic cyberpunk city at sunset..."
              className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-[#909BB3]/50 focus:outline-none focus:border-[#FF7A4D] resize-none"
            />
          </div>

          {/* Negative Prompt */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-[#909BB3] uppercase tracking-wider">
              Negative Prompt (Optional)
            </label>
            <input
              type="text"
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value)}
              placeholder="blurry, low quality, distorted, jittery motion"
              className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder-[#909BB3]/50 focus:outline-none focus:border-[#FF7A4D]"
            />
          </div>

          {/* Parameters Grid */}
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="text-[10px] font-medium text-[#909BB3] uppercase">Aspect Ratio</label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16' | '1:1')}
                className="w-full px-2 py-2 rounded-lg bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF7A4D]"
              >
                <option value="16:9" className="bg-[#0b0c10]">16:9</option>
                <option value="9:16" className="bg-[#0b0c10]">9:16</option>
                <option value="1:1" className="bg-[#0b0c10]">1:1</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-medium text-[#909BB3] uppercase">Duration</label>
              <select
                value={duration}
                onChange={(e) => setDuration(e.target.value as '5' | '10')}
                className="w-full px-2 py-2 rounded-lg bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF7A4D]"
              >
                <option value="5" className="bg-[#0b0c10]">5s</option>
                <option value="10" className="bg-[#0b0c10]">10s</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-medium text-[#909BB3] uppercase">Resolution</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}
                className="w-full px-2 py-2 rounded-lg bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-[#FF7A4D]"
              >
                <option value="720p" className="bg-[#0b0c10]">720p</option>
                <option value="1080p" className="bg-[#0b0c10]">1080p</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Generate Button */}
          <button
            type="button"
            disabled={generating || models.length === 0}
            onClick={handleGenerate}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-[#FF7A4D] to-[#E8805A] hover:opacity-95 text-white font-semibold text-sm shadow-lg shadow-orange-500/20 flex items-center justify-center space-x-2 disabled:opacity-50 transition cursor-pointer"
          >
            {generating ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Generating Video...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Generate Video</span>
              </>
            )}
          </button>
        </div>

        {/* Video Preview & History Area (Right) */}
        <div className="flex-1 flex flex-col bg-[#030304] overflow-hidden">
          <div className="flex-1 p-6 flex flex-col items-center justify-center overflow-y-auto">
            {generating ? (
              <div className="flex flex-col items-center space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-[#FF7A4D] to-[#6CC8F5] p-0.5">
                  <div className="w-full h-full bg-[#050507] rounded-[14px] flex items-center justify-center">
                    <Sparkles className="w-8 h-8 text-[#FF7A4D] animate-spin" />
                  </div>
                </div>
                <div className="text-center space-y-1">
                  <h3 className="text-sm font-medium text-white">
                    {statusMessage || 'Processing video queue...'}
                  </h3>
                  <p className="text-xs text-[#909BB3]">
                    Video generation usually takes 30-90 seconds depending on the model.
                  </p>
                </div>
              </div>
            ) : activeVideo ? (
              <div className="w-full max-w-4xl space-y-4">
                <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-black shadow-2xl aspect-video flex items-center justify-center">
                  <video
                    src={activeVideo.videoUrl}
                    controls
                    autoPlay
                    loop
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white/[0.03] p-4 rounded-xl border border-white/10">
                  <div className="space-y-1 max-w-xl">
                    <p className="text-xs text-white font-medium line-clamp-2">{activeVideo.prompt}</p>
                    <div className="flex items-center space-x-3 text-[11px] text-[#909BB3]">
                      <span>Model: {getDisplayNameForModelId(activeVideo.modelId)}</span>
                      <span>•</span>
                      <span>Aspect: {activeVideo.aspectRatio || '16:9'}</span>
                      <span>•</span>
                      <span>Duration: {activeVideo.duration || '5'}s</span>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2">
                    <a
                      href={activeVideo.videoUrl}
                      download="marco-ai-video.mp4"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center space-x-1.5 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setPrompt(activeVideo.prompt);
                        if (activeVideo.negativePrompt) setNegativePrompt(activeVideo.negativePrompt);
                        if (
                          activeVideo.aspectRatio === '16:9' ||
                          activeVideo.aspectRatio === '9:16' ||
                          activeVideo.aspectRatio === '1:1'
                        ) {
                          setAspectRatio(activeVideo.aspectRatio);
                        }
                        if (activeVideo.duration === '5' || activeVideo.duration === '10') {
                          setDuration(activeVideo.duration);
                        }
                      }}
                      className="px-3 py-2 rounded-lg bg-[#FF7A4D]/20 hover:bg-[#FF7A4D]/30 text-[#FF7A4D] text-xs font-medium flex items-center space-x-1.5 transition cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reuse Prompt</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-center space-y-3 max-w-sm">
                <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-[#909BB3]">
                  <Film className="w-8 h-8" />
                </div>
                <h3 className="text-sm font-medium text-white">No Video Generated Yet</h3>
                <p className="text-xs text-[#909BB3]">
                  Configure your prompt on the left panel and click Generate Video to create cinematic AI videos.
                </p>
              </div>
            )}
          </div>

          {/* History Thumbnails Bottom Bar */}
          {history.length > 0 && (
            <div className="h-32 border-t border-white/10 bg-[#050507]/60 p-4 overflow-x-auto flex items-center space-x-4">
              {history.map((item) => (
                <div
                  key={item.id}
                  onClick={() => setActiveVideo(item)}
                  className={`relative flex-shrink-0 w-36 h-20 rounded-xl overflow-hidden border cursor-pointer transition group ${
                    activeVideo?.id === item.id
                      ? 'border-[#FF7A4D] ring-2 ring-[#FF7A4D]/30'
                      : 'border-white/10 hover:border-white/30'
                  }`}
                >
                  <video src={item.videoUrl} className="w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                    <Play className="w-6 h-6 text-white fill-white" />
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleDelete(item.id, e)}
                    aria-label="Delete video"
                    className="absolute top-1 right-1 p-1 rounded bg-black/70 text-red-400 opacity-0 group-hover:opacity-100 transition hover:bg-red-500 hover:text-white cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
