import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import Chart from 'chart.js/auto';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { marked } from 'marked';
import mermaid from 'mermaid';
import { Check, Copy, Download, Eye, Play } from 'lucide-react';
import type { ArtifactPayload } from '../../shared/types';

interface MarkdownRendererProps {
  content: string;
  enableCodePreview?: boolean;
  onOpenArtifact?: (artifact: ArtifactPayload) => void;
}

type Segment =
  | { type: 'markdown'; text: string }
  | { type: 'code'; language: string; code: string };

let mermaidInitialized = false;

function ensureMermaidInit() {
  if (mermaidInitialized) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'default',
  });
  mermaidInitialized = true;
}

function splitFencedSegments(markdown: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(markdown)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ type: 'markdown', text: markdown.slice(lastIdx, match.index) });
    }
    segments.push({
      type: 'code',
      language: (match[1] || 'text').toLowerCase(),
      code: match[2].replace(/\n$/, ''),
    });
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < markdown.length) {
    segments.push({ type: 'markdown', text: markdown.slice(lastIdx) });
  }
  return segments;
}

function renderMarkdownWithKatex(mdText: string): string {
  // Preserve math blocks around markdown parsing using placeholders
  const mathPlaceholders: string[] = [];
  const withDisplayMath = mdText.replace(/\$\$([\s\S]+?)\$\$/g, (_full, expr: string) => {
    const idx = mathPlaceholders.length;
    try {
      mathPlaceholders.push(
        `<div class="my-2 overflow-x-auto">${katex.renderToString(expr.trim(), {
          displayMode: true,
          throwOnError: false,
        })}</div>`
      );
    } catch {
      mathPlaceholders.push(`<code>${expr}</code>`);
    }
    return `MARCOMATHBLOCK${idx}END`;
  });

  const withInlineMath = withDisplayMath.replace(
    /(^|[^\\$])\$([^\n$]{1,220}?)\$(?!\$)/g,
    (_full, prefix: string, expr: string) => {
      const idx = mathPlaceholders.length;
      try {
        mathPlaceholders.push(
          katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false })
        );
      } catch {
        mathPlaceholders.push(`<code>${expr}</code>`);
      }
      return `${prefix}MARCOMATHBLOCK${idx}END`;
    }
  );

  let html = marked.parse(withInlineMath, { async: false, gfm: true, breaks: true }) as string;
  html = html.replace(/MARCOMATHBLOCK(\d+)END/g, (_m, idxStr: string) => {
    return mathPlaceholders[Number(idxStr)] || '';
  });

  return DOMPurify.sanitize(html, {
    ADD_TAGS: [
      'math',
      'semantics',
      'mrow',
      'mi',
      'mo',
      'mn',
      'msup',
      'msub',
      'mfrac',
      'annotation',
      'svg',
      'path',
      'line',
    ],
    ADD_ATTR: ['class', 'style', 'xmlns', 'viewBox', 'd', 'aria-hidden'],
  });
}

const MermaidDiagramBlock: React.FC<{ code: string }> = ({ code }) => {
  const uniqueId = useId().replace(/:/g, '');
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    ensureMermaidInit();
    mermaid
      .render(`marco-mermaid-${uniqueId}`, code)
      .then((res) => {
        if (active) {
          setSvgMarkup(DOMPurify.sanitize(res.svg, { USE_PROFILES: { svg: true, svgFilters: true } }));
          setErr(null);
        }
      })
      .catch(() => {
        if (active) setErr('Could not render Mermaid diagram.');
      });
    return () => {
      active = false;
    };
  }, [code, uniqueId]);

  if (err) {
    return (
      <pre className="my-2 rounded-xl bg-stone-900 text-stone-200 p-3 text-xs overflow-x-auto">
        {code}
      </pre>
    );
  }

  return (
    <div
      className="my-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#141210] p-4 overflow-x-auto flex justify-center"
      // Sanitized strictly via DOMPurify SVG profile
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
};

const ChartJsBlock: React.FC<{ code: string }> = ({ code }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let chart: Chart | null = null;
    try {
      const config = JSON.parse(code);
      chart = new Chart(canvas, config);
      setErr(null);
    } catch {
      setErr('Invalid Chart.js specification.');
    }
    return () => {
      chart?.destroy();
    };
  }, [code]);

  if (err) {
    return (
      <pre className="my-2 rounded-xl bg-stone-900 text-stone-200 p-3 text-xs overflow-x-auto">
        {code}
      </pre>
    );
  }

  return (
    <div className="my-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#141210] p-4">
      <canvas ref={canvasRef} className="max-h-72 w-full" />
    </div>
  );
};

const CodeBlockView: React.FC<{
  language: string;
  code: string;
  enableCodePreview?: boolean;
  onOpenArtifact?: (artifact: ArtifactPayload) => void;
}> = ({ language, code, enableCodePreview, onOpenArtifact }) => {
  const [copied, setCopied] = useState(false);

  const isPreviewable =
    enableCodePreview &&
    Boolean(onOpenArtifact) &&
    ['html', 'svg', 'jsx', 'tsx', 'react', 'javascript', 'js', 'python', 'py'].includes(language);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownload = () => {
    const extMap: Record<string, string> = {
      javascript: 'js',
      typescript: 'ts',
      python: 'py',
      html: 'html',
      svg: 'svg',
      json: 'json',
      css: 'css',
      tsx: 'tsx',
      jsx: 'jsx',
    };
    const ext = extMap[language] || 'txt';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marco-ai-snippet.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="my-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-[#171412] text-stone-100 overflow-hidden shadow-sm">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-stone-800 bg-[#1E1A16] text-xs">
        <span className="font-mono-code uppercase tracking-wider text-[11px] text-stone-400">
          {language || 'code'}
        </span>
        <div className="flex items-center gap-1.5">
          {isPreviewable && onOpenArtifact && (
            <button
              type="button"
              onClick={() =>
                onOpenArtifact({
                  title: `${language.toUpperCase()} Artifact`,
                  language,
                  code,
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[#E07A5F]/20 text-[#f3a48d] hover:bg-[#E07A5F]/30 px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
            >
              {['python', 'py', 'javascript', 'js'].includes(language) ? (
                <Play className="w-3 h-3" />
              ) : (
                <Eye className="w-3 h-3" />
              )}
              <span>
                {['python', 'py', 'javascript', 'js'].includes(language) ? 'Run / Preview' : 'Preview'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownload}
            title="Download file"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-300 hover:bg-stone-800 transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-300 hover:bg-stone-800 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono-code">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  enableCodePreview = true,
  onOpenArtifact,
}) => {
  const segments = useMemo(() => splitFencedSegments(content), [content]);

  return (
    <div className="marco-prose text-sm sm:text-[15px] leading-relaxed space-y-2 break-words">
      {segments.map((seg, idx) => {
        if (seg.type === 'code') {
          if (seg.language === 'mermaid') {
            return <MermaidDiagramBlock key={idx} code={seg.code} />;
          }
          if (seg.language === 'chart' || seg.language === 'chartjs') {
            return <ChartJsBlock key={idx} code={seg.code} />;
          }
          return (
            <CodeBlockView
              key={idx}
              language={seg.language}
              code={seg.code}
              enableCodePreview={enableCodePreview}
              onOpenArtifact={onOpenArtifact}
            />
          );
        }

        const sanitizedHtml = renderMarkdownWithKatex(seg.text);
        return (
          <div
            key={idx}
            className="space-y-2 [&>p]:my-1.5 [&>ul]:list-disc [&>ul]:pl-5 [&>ol]:list-decimal [&>ol]:pl-5 [&>h1]:text-xl [&>h1]:font-semibold [&>h2]:text-lg [&>h2]:font-semibold [&>h3]:text-base [&>h3]:font-semibold [&_code]:font-mono-code [&_code]:text-[0.86em] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-stone-200/70 dark:[&_code]:bg-stone-800"
            // Sanitized via DOMPurify before rendering
            dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
          />
        );
      })}
    </div>
  );
};
