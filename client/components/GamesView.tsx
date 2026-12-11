import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Cpu,
  Download,
  FolderOpen,
  Gamepad2,
  Globe,
  Maximize2,
  Menu,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteGameSave,
  listGameSaves,
  listRecentGames,
  recordRecentGame,
  removeRecentGame,
  saveGameSlot,
  type GameSaveRecord,
  type RecentGameRecord,
} from '../services/localDb';

interface GamesViewProps {
  onOpenMobileMenu?: () => void;
  onBackToChat: () => void;
}

interface ActiveGameSession {
  id: string;
  name: string;
  sourceType: 'device' | 'url';
  srcDoc?: string;
  url?: string;
  allowSameOrigin: boolean;
  fileCount?: number;
}

const GAME_CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' blob: data:; script-src \'unsafe-inline\' \'unsafe-eval\' blob: data:; style-src \'unsafe-inline\' blob: data:; img-src blob: data:; media-src blob: data:; font-src blob: data:; connect-src \'none\'; object-src \'none\'; frame-ancestors \'none\';">';

const MIME_BY_EXT: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  js: 'application/javascript',
  mjs: 'application/javascript',
  cjs: 'application/javascript',
  css: 'text/css',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  wasm: 'application/wasm',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  txt: 'text/plain',
};

function getMimeType(filename: string, fallback = 'application/octet-stream'): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] || fallback;
}

function normalizeAssetPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '');
}

function resolveRelativePath(baseDir: string, ref: string): string {
  const clean = ref.split('#')[0].split('?')[0].trim();
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const parts = clean.startsWith('/')
    ? clean.slice(1).split('/')
    : [...baseParts, ...clean.split('/')];
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

function isSpecialScheme(ref: string): boolean {
  const lower = ref.trim().toLowerCase();
  return (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('blob:') ||
    lower.startsWith('data:') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('#')
  );
}

function rewriteCssAssetUrls(
  cssText: string,
  cssDir: string,
  blobMap: Map<string, string>
): string {
  return cssText.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, quote, ref: string) => {
    if (isSpecialScheme(ref)) return full;
    const resolved = resolveRelativePath(cssDir, ref);
    const blobUrl = blobMap.get(resolved) || blobMap.get(normalizeAssetPath(ref));
    if (!blobUrl) return full;
    return `url(${quote || '"'}${blobUrl}${quote || '"'})`;
  });
}

function injectGameCspAndRewriteHtml(
  html: string,
  htmlDir: string,
  blobMap: Map<string, string>
): string {
  const replaceRef = (ref: string): string => {
    if (isSpecialScheme(ref)) return ref;
    const resolved = resolveRelativePath(htmlDir, ref);
    return blobMap.get(resolved) || blobMap.get(normalizeAssetPath(ref)) || ref;
  };

  let rewritten = html.replace(
    /\b(src|href|poster|data)\s*=\s*(['"])([^'"]+)\2/gi,
    (_match, attr: string, quote: string, val: string) => {
      return `${attr}=${quote}${replaceRef(val)}${quote}`;
    }
  );

  rewritten = rewriteCssAssetUrls(rewritten, htmlDir, blobMap);

  if (/<head[^>]*>/i.test(rewritten)) {
    rewritten = rewritten.replace(/<head([^>]*)>/i, `<head$1>\n${GAME_CSP_META}`);
  } else {
    rewritten = `${GAME_CSP_META}\n${rewritten}`;
  }

  return rewritten;
}

export const GamesView: React.FC<GamesViewProps> = ({ onOpenMobileMenu, onBackToChat }) => {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const saveImportInputRef = useRef<HTMLInputElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);

  const [activeGame, setActiveGame] = useState<ActiveGameSession | null>(null);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [runKey, setRunKey] = useState(1);
  const [allowSameOriginCompat, setAllowSameOriginCompat] = useState(false);

  const [webUrlInput, setWebUrlInput] = useState('');
  const [webNameInput, setWebNameInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingLocal, setLoadingLocal] = useState(false);

  const [recentGames, setRecentGames] = useState<RecentGameRecord[]>([]);
  const [saveSlots, setSaveSlots] = useState<GameSaveRecord[]>([]);
  const [slotNameInput, setSlotNameInput] = useState('slot-1');
  const [slotDataInput, setSlotDataInput] = useState('{\n  "level": 1,\n  "score": 0\n}');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const revokeActiveBlobUrls = useCallback(() => {
    for (const url of blobUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke error
      }
    }
    blobUrlsRef.current = [];
  }, []);

  const refreshRecents = useCallback(async () => {
    const items = await listRecentGames().catch(() => []);
    setRecentGames(items);
  }, []);

  const refreshSaves = useCallback(async (gameName: string) => {
    const items = await listGameSaves(gameName).catch(() => []);
    setSaveSlots(items);
  }, []);

  useEffect(() => {
    refreshRecents();
    return () => {
      revokeActiveBlobUrls();
    };
  }, [refreshRecents, revokeActiveBlobUrls]);

  useEffect(() => {
    if (activeGame) {
      refreshSaves(activeGame.name);
    } else {
      setSaveSlots([]);
    }
  }, [activeGame, refreshSaves]);

  // Receive optional save-state postMessages only from the currently active sandboxed iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!activeGame || event.source !== iframeRef.current?.contentWindow) return;
      const payload = event.data as { type?: string; slotName?: string; data?: unknown } | null;
      if (payload && payload.type === 'MARCO_SAVE_STATE' && payload.data !== undefined) {
        const slot = (payload.slotName || 'autosave').trim() || 'autosave';
        saveGameSlot(activeGame.name, slot, payload.data)
          .then(() => {
            refreshSaves(activeGame.name);
            setSaveFeedback(`Saved "${slot}" from game`);
          })
          .catch(() => undefined);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeGame, refreshSaves]);

  const buildLocalBundle = async (
    entries: Array<{ path: string; bytes: Uint8Array; mime?: string }>,
    gameName: string
  ) => {
    if (entries.length === 0) {
      throw new Error('No readable files were found in the selected folder or archive.');
    }

    // Find root-most index.html (or fallback to any .html file)
    const htmlCandidates = entries
      .filter((e) => /\.html?$/i.test(e.path))
      .sort((a, b) => {
        const aIsIndex = /(^|\/)index\.html?$/i.test(a.path) ? 0 : 1;
        const bIsIndex = /(^|\/)index\.html?$/i.test(b.path) ? 0 : 1;
        if (aIsIndex !== bIsIndex) return aIsIndex - bIsIndex;
        return a.path.split('/').length - b.path.split('/').length;
      });

    const entryHtml = htmlCandidates[0];
    if (!entryHtml) {
      throw new Error('Could not find index.html inside the selected game folder or .zip.');
    }

    const htmlDir = entryHtml.path.includes('/')
      ? entryHtml.path.slice(0, entryHtml.path.lastIndexOf('/'))
      : '';

    revokeActiveBlobUrls();
    const createdUrls: string[] = [];
    const blobMap = new Map<string, string>();

    // First pass for non-CSS/non-HTML binary & JS assets
    const cssEntries: Array<{ path: string; bytes: Uint8Array; mime?: string }> = [];
    for (const item of entries) {
      if (item.path === entryHtml.path) continue;
      if (/\.css$/i.test(item.path)) {
        cssEntries.push(item);
        continue;
      }
      const mime = getMimeType(item.path, item.mime);
      const copy = new Uint8Array(item.bytes);
      const blob = new Blob([copy], { type: mime });
      const url = URL.createObjectURL(blob);
      createdUrls.push(url);
      blobMap.set(item.path, url);
    }

    // Second pass for CSS so url(...) references inside CSS resolve to asset Blob URLs
    for (const cssItem of cssEntries) {
      const cssDir = cssItem.path.includes('/')
        ? cssItem.path.slice(0, cssItem.path.lastIndexOf('/'))
        : '';
      const rawCss = new TextDecoder().decode(cssItem.bytes);
      const rewrittenCss = rewriteCssAssetUrls(rawCss, cssDir, blobMap);
      const blob = new Blob([rewrittenCss], { type: 'text/css' });
      const url = URL.createObjectURL(blob);
      createdUrls.push(url);
      blobMap.set(cssItem.path, url);
    }

    blobUrlsRef.current = createdUrls;

    const rawHtml = new TextDecoder().decode(entryHtml.bytes);
    const preparedHtml = injectGameCspAndRewriteHtml(rawHtml, htmlDir, blobMap);

    const session: ActiveGameSession = {
      id: `local-${crypto.randomUUID()}`,
      name: gameName,
      sourceType: 'device',
      srcDoc: preparedHtml,
      allowSameOrigin: allowSameOriginCompat,
      fileCount: entries.length,
    };

    setActiveGame(session);
    setStarted(true);
    setPaused(false);
    setRunKey((k) => k + 1);
    setErrorMsg(null);

    await recordRecentGame({
      id: `device:${gameName}`,
      name: gameName,
      sourceType: 'device',
      allowSameOrigin: allowSameOriginCompat,
      lastPlayedAt: new Date().toISOString(),
    });
    await refreshRecents();
  };

  const handleFolderSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLoadingLocal(true);
    setErrorMsg(null);
    try {
      const list = Array.from(files);
      const firstRel = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rootFolder = firstRel.includes('/') ? firstRel.split('/')[0] : 'Local Game';
      const entries = await Promise.all(
        list.map(async (f) => {
          const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
          const buf = await f.arrayBuffer();
          return {
            path: normalizeAssetPath(rel),
            bytes: new Uint8Array(buf),
            mime: f.type || undefined,
          };
        })
      );
      await buildLocalBundle(entries, rootFolder);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load local game folder.');
    } finally {
      setLoadingLocal(false);
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleZipOrHtmlSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setLoadingLocal(true);
    setErrorMsg(null);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await buildLocalBundle(
          [{ path: 'index.html', bytes, mime: 'text/html' }],
          file.name.replace(/\.html?$/i, '')
        );
      } else if (lower.endsWith('.zip')) {
        const { unzipSync } = await import('fflate');
        const zipBytes = new Uint8Array(await file.arrayBuffer());
        const unpacked = unzipSync(zipBytes);
        const entries = Object.entries(unpacked)
          .filter(([path, data]) => !path.endsWith('/') && data.byteLength >= 0 && !path.startsWith('__MACOSX/'))
          .map(([path, bytes]) => ({
            path: normalizeAssetPath(path),
            bytes,
          }));
        await buildLocalBundle(entries, file.name.replace(/\.zip$/i, ''));
      } else {
        throw new Error('Choose a .zip game archive, .html game file, or game folder.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract game package.');
    } finally {
      setLoadingLocal(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const launchWebUrl = async (rawUrl: string, customName?: string) => {
    setErrorMsg(null);
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      setErrorMsg('Enter a valid https:// game URL.');
      return;
    }

    if (parsed.protocol !== 'https:') {
      setErrorMsg('Only secure https:// URLs are allowed for external web games.');
      return;
    }

    revokeActiveBlobUrls();
    const derivedName = customName?.trim() || parsed.hostname.replace(/^www\./, '');
    const cleanUrl = parsed.toString();

    setActiveGame({
      id: `url-${crypto.randomUUID()}`,
      name: derivedName,
      sourceType: 'url',
      url: cleanUrl,
      allowSameOrigin: false,
    });
    setStarted(true);
    setPaused(false);
    setRunKey((k) => k + 1);

    await recordRecentGame({
      id: `url:${cleanUrl}`,
      name: derivedName,
      sourceType: 'url',
      url: cleanUrl,
      lastPlayedAt: new Date().toISOString(),
    });
    await refreshRecents();
  };

  const handleTogglePause = () => {
    const nextPaused = !paused;
    setPaused(nextPaused);
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'MARCO_GAME_PAUSE', paused: nextPaused },
      '*'
    );
  };

  const handleFullscreen = () => {
    stageRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  const handleRestart = () => {
    setPaused(false);
    setStarted(true);
    setRunKey((k) => k + 1);
  };

  const handleCloseGame = () => {
    revokeActiveBlobUrls();
    setActiveGame(null);
    setStarted(false);
    setPaused(false);
  };

  const handleSaveSlot = async () => {
    if (!activeGame) return;
    const slotName = slotNameInput.trim() || 'slot-1';
    let parsedData: unknown = slotDataInput;
    try {
      parsedData = JSON.parse(slotDataInput);
    } catch {
      parsedData = slotDataInput;
    }
    await saveGameSlot(activeGame.name, slotName, parsedData);
    await refreshSaves(activeGame.name);
    setSaveFeedback(`Saved slot "${slotName}" in browser IndexedDB.`);
  };

  const handleLoadSlot = (slot: GameSaveRecord) => {
    const formatted =
      typeof slot.data === 'string' ? slot.data : JSON.stringify(slot.data, null, 2);
    setSlotNameInput(slot.slotName);
    setSlotDataInput(formatted);
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'MARCO_LOAD_SAVE', slotName: slot.slotName, data: slot.data },
      '*'
    );
    setSaveFeedback(`Sent "${slot.slotName}" to game & loaded into editor.`);
  };

  const handleExportSlot = (slot: GameSaveRecord) => {
    const blob = new Blob([JSON.stringify(slot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slot.gameName.replace(/[^a-z0-9_-]+/gi, '_')}-${slot.slotName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSlotFile = async (files: FileList | null) => {
    if (!files || !files[0] || !activeGame) return;
    try {
      const text = await files[0].text();
      const parsed = JSON.parse(text) as { slotName?: string; data?: unknown };
      const slotName =
        typeof parsed.slotName === 'string' && parsed.slotName.trim()
          ? parsed.slotName.trim()
          : files[0].name.replace(/\.json$/i, '') || 'imported';
      const data = parsed.data !== undefined ? parsed.data : parsed;
      await saveGameSlot(activeGame.name, slotName, data);
      await refreshSaves(activeGame.name);
      setSaveFeedback(`Imported save slot "${slotName}".`);
    } catch {
      setErrorMsg('Invalid save slot JSON file.');
    } finally {
      if (saveImportInputRef.current) saveImportInputRef.current.value = '';
    }
  };

  const sandboxFlags =
    activeGame?.sourceType === 'device' && activeGame.allowSameOrigin
      ? 'allow-scripts allow-pointer-lock allow-same-origin'
      : 'allow-scripts allow-pointer-lock';

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#F6F7FB] dark:bg-[#050507]">
      {/* Header */}
      <header className="shrink-0 h-14 border-b border-slate-200 dark:border-white/[0.07] bg-white/80 dark:bg-[#08090E]/90 backdrop-blur-md px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <Gamepad2 className="w-5 h-5 text-[#E8805A] shrink-0" />
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-slate-900 dark:text-[#F5F6FA] truncate">
              Sandboxed Browser Games
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={onBackToChat}
          className="rounded-xl border border-slate-200 dark:border-white/10 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 cursor-pointer"
        >
          Back to chat
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
        {/* Local Hardware Notice */}
        <div className="max-w-6xl mx-auto rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-slate-700 dark:text-[#C8D0E0]">
            <Cpu className="w-4 h-4 text-[#E8805A] shrink-0" />
            <span>
              This game runs on your device&apos;s CPU and graphics. Performance depends on your device.
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            Isolated sandbox iframe • Zero server uploads
          </span>
        </div>

        {errorMsg && (
          <div className="max-w-6xl mx-auto rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-1 hover:opacity-75 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Active Game Stage */}
        {activeGame ? (
          <div className="max-w-6xl mx-auto grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5">
            <div className="space-y-3">
              {/* Controls Bar */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-[#F5F6FA] truncate">
                    {activeGame.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#8E99B2]">
                    {activeGame.sourceType === 'device'
                      ? `Local bundle (${activeGame.fileCount ?? 1} files) • sandbox="${sandboxFlags}"`
                      : `HTTPS external frame • sandbox="${sandboxFlags}"`}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!started && (
                    <button
                      type="button"
                      onClick={() => setStarted(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl marco-cta-gradient px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Start</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 cursor-pointer"
                  >
                    {paused ? <Play className="w-3.5 h-3.5 text-[#E8805A]" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{paused ? 'Resume' : 'Pause'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleFullscreen}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Fullscreen</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRestart}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/10 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restart</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCloseGame}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/40 text-red-600 dark:text-red-400 px-3 py-1.5 text-xs font-medium hover:bg-red-500/10 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Close</span>
                  </button>
                </div>
              </div>

              {activeGame.sourceType === 'url' && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    External HTTPS game from {activeGame.url}. Third-party sites follow their own content policies.
                  </span>
                </div>
              )}

              {/* Sandboxed Stage */}
              <div
                ref={stageRef}
                className="relative w-full aspect-[16/10] min-h-[380px] rounded-2xl overflow-hidden border border-slate-300 dark:border-white/10 bg-black shadow-2xl"
              >
                {started && (
                  <iframe
                    key={`${activeGame.id}-${runKey}`}
                    ref={iframeRef}
                    title={activeGame.name}
                    src={activeGame.sourceType === 'url' ? activeGame.url : undefined}
                    srcDoc={activeGame.sourceType === 'device' ? activeGame.srcDoc : undefined}
                    sandbox={sandboxFlags}
                    allow="gamepad; fullscreen; autoplay"
                    referrerPolicy="no-referrer"
                    className="w-full h-full border-0 bg-black"
                  />
                )}

                {paused && (
                  <div className="absolute inset-0 bg-black/75 backdrop-blur-xs flex flex-col items-center justify-center gap-3 text-white">
                    <div className="text-lg font-semibold">Game Paused</div>
                    <button
                      type="button"
                      onClick={handleTogglePause}
                      className="inline-flex items-center gap-2 rounded-full marco-cta-gradient px-5 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Play className="w-4 h-4" />
                      <span>Resume</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* IndexedDB Save Slots Sidebar */}
            <aside className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] p-4 space-y-3 h-fit">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-[#F5F6FA]">
                  <Save className="w-4 h-4 text-[#E8805A]" />
                  <span>Save Slots (IndexedDB)</span>
                </div>
                <button
                  type="button"
                  onClick={() => saveImportInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#E8805A] cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>Import</span>
                </button>
                <input
                  ref={saveImportInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => handleImportSlotFile(e.target.files)}
                />
              </div>

              <div className="space-y-2">
                <input
                  type="text"
                  value={slotNameInput}
                  onChange={(e) => setSlotNameInput(e.target.value)}
                  placeholder="Slot name (e.g. slot-1)"
                  className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#E8805A]"
                />
                <textarea
                  rows={4}
                  value={slotDataInput}
                  onChange={(e) => setSlotDataInput(e.target.value)}
                  placeholder='{"level": 1}'
                  className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-[11px] font-mono-code text-slate-900 dark:text-slate-200 focus:outline-none focus:border-[#E8805A]"
                />
                <button
                  type="button"
                  onClick={handleSaveSlot}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl marco-cta-gradient py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Save Slot Locally</span>
                </button>
              </div>

              {saveFeedback && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/30 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                  {saveFeedback}
                </div>
              )}

              <div className="space-y-2 pt-1 max-h-64 overflow-y-auto">
                {saveSlots.length === 0 ? (
                  <p className="text-[11px] text-slate-400 dark:text-[#6A758E]">
                    No saved slots yet for {activeGame.name}.
                  </p>
                ) : (
                  saveSlots.map((slot) => (
                    <div
                      key={slot.compositeKey}
                      className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-white/[0.02] p-2.5 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 dark:text-white truncate">
                          {slot.slotName}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {new Date(slot.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleLoadSlot(slot)}
                          className="flex-1 rounded-lg border border-slate-200 dark:border-white/10 py-1 text-[11px] hover:border-[#E8805A] cursor-pointer"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportSlot(slot)}
                          title="Export JSON"
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:border-[#E8805A] cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteGameSave(slot.compositeKey);
                            await refreshSaves(activeGame.name);
                          }}
                          title="Delete save"
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-red-500 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </aside>
          </div>
        ) : (
          /* Launcher Modes */
          <div className="max-w-5xl mx-auto space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Mode 1: Play from my device */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] p-5 space-y-4 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E8805A]">
                    <FolderOpen className="w-4 h-4" />
                    <span>Play from my device</span>
                  </div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-[#F5F6FA]">
                    Choose game folder or .zip
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#8E99B2] leading-relaxed">
                    Runs HTML5/WebGL games locally from your computer using in-memory Blob URLs. Nothing is uploaded to any server.
                  </p>
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-[#A3AFC7] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowSameOriginCompat}
                      onChange={(e) => setAllowSameOriginCompat(e.target.checked)}
                      className="mt-0.5 accent-[#E8805A]"
                    />
                    <span>
                      Allow <code className="font-mono-code">allow-same-origin</code> compatibility mode (for local engines fetching relative assets)
                    </span>
                  </label>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={loadingLocal}
                      onClick={() => zipInputRef.current?.click()}
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl marco-cta-gradient px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{loadingLocal ? 'Loading...' : 'Choose .zip or .html'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={loadingLocal}
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/15 px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A] disabled:opacity-60 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#E8805A]" />
                      <span>Choose folder</span>
                    </button>
                  </div>

                  <input
                    ref={zipInputRef}
                    type="file"
                    accept=".zip,.html,.htm"
                    className="hidden"
                    onChange={(e) => handleZipOrHtmlSelect(e.target.files)}
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                    className="hidden"
                    onChange={(e) => handleFolderSelect(e.target.files)}
                  />
                </div>
              </div>

              {/* Mode 2: Play from the web */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] p-5 space-y-4 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E8805A]">
                    <Globe className="w-4 h-4" />
                    <span>Play from the web</span>
                  </div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-[#F5F6FA]">
                    Launch external HTTPS game
                  </h2>
                  <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      External HTTPS games load content from third-party sites. Use only trusted sources.
                    </span>
                  </div>
                </div>

                <form
                  className="space-y-2.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    launchWebUrl(webUrlInput, webNameInput);
                  }}
                >
                  <input
                    type="text"
                    value={webNameInput}
                    onChange={(e) => setWebNameInput(e.target.value)}
                    placeholder="Game title (optional)"
                    className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#E8805A]"
                  />
                  <div className="flex gap-2">
                    <input
                      type="url"
                      required
                      value={webUrlInput}
                      onChange={(e) => setWebUrlInput(e.target.value)}
                      placeholder="https://example.com/game"
                      className="flex-1 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#E8805A]"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-xl marco-cta-gradient px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Launch</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>

            {/* Recently Played */}
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0F16] p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-[#F5F6FA]">
                <Clock className="w-4 h-4 text-[#E8805A]" />
                <span>Recently Played</span>
              </div>

              {recentGames.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-[#6A758E]">
                  Games you launch appear here for quick access. Save slots remain stored locally in IndexedDB by game name.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {recentGames.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-white/[0.02] p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 dark:text-white truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {item.sourceType === 'url' ? item.url : 'Local device game'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (item.sourceType === 'url' && item.url) {
                              launchWebUrl(item.url, item.name);
                            } else {
                              zipInputRef.current?.click();
                            }
                          }}
                          className="rounded-lg border border-slate-200 dark:border-white/10 px-2.5 py-1 text-[11px] font-medium hover:border-[#E8805A] cursor-pointer"
                        >
                          {item.sourceType === 'url' ? 'Play' : 'Pick file'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await removeRecentGame(item.id);
                            await refreshRecents();
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 cursor-pointer"
                          title="Remove from list"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
