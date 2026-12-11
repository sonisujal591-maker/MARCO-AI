import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, Play, Terminal, X } from 'lucide-react';
import type { ArtifactPayload } from '../../shared/types';

interface ArtifactPanelProps {
  artifact: ArtifactPayload;
  onClose: () => void;
}

declare global {
  interface Window {
    loadPyodide?: (opts?: { indexURL?: string }) => Promise<{
      runPythonAsync: (code: string) => Promise<unknown>;
      loadPackagesFromImports?: (code: string) => Promise<void>;
    }>;
  }
}

let pyodideInstancePromise: Promise<{
  runPythonAsync: (code: string) => Promise<unknown>;
  loadPackagesFromImports?: (code: string) => Promise<void>;
}> | null = null;

async function getPyodideRuntime() {
  if (!pyodideInstancePromise) {
    pyodideInstancePromise = (async () => {
      if (!window.loadPyodide) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.js';
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Failed to load Pyodide runtime.'));
          document.head.appendChild(script);
        });
      }
      return window.loadPyodide!({
        indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/',
      });
    })();
  }
  return pyodideInstancePromise;
}

function buildSandboxedSrcDoc(language: string, code: string): string {
  if (language === 'svg') {
    return `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#11100E;">${code}</body></html>`;
  }
  if (language === 'html') {
    return code;
  }
  if (language === 'jsx' || language === 'tsx' || language === 'react') {
    const cleaned = code
      .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
      .replace(/export\s+default\s+/g, 'const __MarcoComponent = ');
    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <script src="https://unpkg.com/react@18/umd/react.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js" crossorigin></script>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-stone-950 text-stone-100 p-4">
  <div id="root"></div>
  <script type="text/babel">
    try {
      const { useState, useEffect, useMemo, useRef } = React;
      ${cleaned}
      const Target = typeof __MarcoComponent !== 'undefined' ? __MarcoComponent : (typeof App !== 'undefined' ? App : null);
      if (Target) {
        ReactDOM.createRoot(document.getElementById('root')).render(<Target />);
      } else {
        document.getElementById('root').innerText = 'Export a default React component or name it App to preview.';
      }
    } catch (e) {
      document.getElementById('root').innerText = 'Render error: ' + e.message;
    }
  </script>
</body>
</html>`;
  }
  if (language === 'javascript' || language === 'js') {
    return `<!doctype html>
<html>
<body style="margin:0;padding:12px;font-family:monospace;background:#11100E;color:#F5EFE6;font-size:13px;">
  <pre id="out" style="white-space:pre-wrap;margin:0;"></pre>
  <script>
    const out = document.getElementById('out');
    const append = (prefix, args) => {
      out.textContent += prefix + args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 2) : String(a)).join(' ') + '\\n';
    };
    console.log = (...a) => append('', a);
    console.error = (...a) => append('[Error] ', a);
    try {
      const result = (function() { ${code} })();
      if (result !== undefined) append('=> ', [result]);
    } catch (err) {
      append('[Runtime Error] ', [err && err.message ? err.message : err]);
    }
  </script>
</body>
</html>`;
  }
  return `<!doctype html><html><body style="padding:16px;font-family:sans-serif;background:#11100E;color:#F5EFE6;"><pre>${code
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')}</pre></body></html>`;
}

export const ArtifactPanel: React.FC<ArtifactPanelProps> = ({ artifact, onClose }) => {
  const isPython = artifact.language === 'python' || artifact.language === 'py';
  const [tab, setTab] = useState<'preview' | 'code'>(isPython ? 'code' : 'preview');
  const [copied, setCopied] = useState(false);
  const [pyOutput, setPyOutput] = useState<string>('');
  const [pyRunning, setPyRunning] = useState(false);
  const [runCounter, setRunCounter] = useState(0);

  const srcDoc = useMemo(
    () => buildSandboxedSrcDoc(artifact.language, artifact.code),
    [artifact.language, artifact.code]
  );

  const handleCopy = async () => {
    await navigator.clipboard.writeText(artifact.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const ext =
      artifact.language === 'python' || artifact.language === 'py'
        ? 'py'
        : artifact.language === 'javascript' || artifact.language === 'js'
        ? 'js'
        : artifact.language === 'svg'
        ? 'svg'
        : artifact.language === 'html'
        ? 'html'
        : 'txt';
    const blob = new Blob([artifact.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marco-artifact.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunPython = async () => {
    setTab('preview');
    setPyRunning(true);
    setPyOutput('Loading Pyodide Python runtime...\n');
    try {
      const pyodide = await getPyodideRuntime();
      if (pyodide.loadPackagesFromImports) {
        await pyodide.loadPackagesFromImports(artifact.code).catch(() => undefined);
      }
      const wrapped = `
import sys, io, traceback
_buf = io.StringIO()
_old_out, _old_err = sys.stdout, sys.stderr
sys.stdout = _buf
sys.stderr = _buf
try:
${artifact.code
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n')}
except Exception:
    traceback.print_exc()
finally:
    sys.stdout = _old_out
    sys.stderr = _old_err
_buf.getvalue()
`;
      const result = await pyodide.runPythonAsync(wrapped);
      setPyOutput(String(result || '(Finished with no stdout)'));
    } catch (err) {
      setPyOutput(`Python execution failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setPyRunning(false);
    }
  };

  return (
    <aside className="w-full lg:w-[46%] xl:w-[44%] border-l border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#08090E] flex flex-col h-full shrink-0">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F5F6FA] truncate">
            {artifact.title}
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-[#909BB3]">
            Sandboxed preview • {artifact.language.toUpperCase()}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {isPython ? (
            <button
              type="button"
              onClick={handleRunPython}
              disabled={pyRunning}
              className="inline-flex items-center gap-1 rounded-full marco-cta-gradient px-3 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{pyRunning ? 'Running...' : 'Run Python'}</span>
            </button>
          ) : (artifact.language === 'js' || artifact.language === 'javascript') ? (
            <button
              type="button"
              onClick={() => {
                setTab('preview');
                setRunCounter((c) => c + 1);
              }}
              className="inline-flex items-center gap-1 rounded-full marco-cta-gradient px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Re-run JS</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleCopy}
            className="p-1.5 rounded-full border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-[#E8805A] cursor-pointer"
            title="Copy code"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="p-1.5 rounded-full border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-[#E8805A] cursor-pointer"
            title="Download artifact"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            aria-label="Close artifact panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="px-4 py-2 border-b border-slate-200 dark:border-white/[0.08] flex items-center gap-2 bg-slate-50 dark:bg-[#0D0F16]">
        <button
          type="button"
          onClick={() => setTab('preview')}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
            tab === 'preview'
              ? 'marco-cta-gradient text-white'
              : 'text-slate-600 dark:text-[#909BB3] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {isPython ? <Terminal className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{isPython ? 'Output' : 'Preview'}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('code')}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
            tab === 'code'
              ? 'marco-cta-gradient text-white'
              : 'text-slate-600 dark:text-[#909BB3] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Source</span>
        </button>
      </div>

      <div className="flex-1 overflow-auto">
        {tab === 'code' ? (
          <pre className="p-4 text-xs font-mono-code leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
            {artifact.code}
          </pre>
        ) : isPython ? (
          <div className="p-4 font-mono-code text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
            {pyOutput || 'Click "Run Python" above to execute this script in-browser via Pyodide.'}
          </div>
        ) : (
          <iframe
            key={runCounter}
            title={artifact.title}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className="w-full h-full border-0 bg-[#050507]"
          />
        )}
      </div>
    </aside>
  );
};
