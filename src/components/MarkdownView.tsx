import { useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-semibold text-slate-900 dark:text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 text-[0.85em] font-mono rounded bg-slate-100 dark:bg-slate-800 text-[#6558E8] dark:text-indigo-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="my-3 rounded-lg border border-[#E8EAF0] dark:border-[#25293A] bg-slate-950 text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800 text-xs text-slate-400">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs sm:text-[13px] font-mono leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({ content }: { content: string }) {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-3 text-sm leading-relaxed text-[#171923] dark:text-slate-200">
      {segments.map((segment, segIdx) => {
        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : '';
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner;
          return <CodeBlock key={segIdx} language={lang} code={code} />;
        }

        const lines = segment.split('\n');
        const elements: ReactNode[] = [];
        let listItems: string[] = [];
        let listOrdered = false;

        const flushList = (keyPrefix: string) => {
          if (listItems.length === 0) return;
          const Tag = listOrdered ? 'ol' : 'ul';
          elements.push(
            <Tag
              key={`${keyPrefix}-list`}
              className={`space-y-1.5 pl-5 ${listOrdered ? 'list-decimal' : 'list-disc'}`}
            >
              {listItems.map((item, i) => (
                <li key={i}>{renderInline(item)}</li>
              ))}
            </Tag>
          );
          listItems = [];
        };

        lines.forEach((rawLine, lineIdx) => {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();

          if (!trimmed) {
            flushList(`${segIdx}-${lineIdx}`);
            return;
          }

          if (trimmed.startsWith('### ')) {
            flushList(`${segIdx}-${lineIdx}`);
            elements.push(
              <h4
                key={`${segIdx}-${lineIdx}`}
                className="font-display text-base font-semibold text-[#171923] dark:text-slate-100 pt-2"
              >
                {renderInline(trimmed.slice(4))}
              </h4>
            );
            return;
          }

          if (trimmed.startsWith('## ')) {
            flushList(`${segIdx}-${lineIdx}`);
            elements.push(
              <h3
                key={`${segIdx}-${lineIdx}`}
                className="font-display text-lg font-semibold text-[#171923] dark:text-slate-50 pt-2"
              >
                {renderInline(trimmed.slice(3))}
              </h3>
            );
            return;
          }

          if (trimmed.startsWith('# ')) {
            flushList(`${segIdx}-${lineIdx}`);
            elements.push(
              <h2
                key={`${segIdx}-${lineIdx}`}
                className="font-display text-xl font-bold text-[#171923] dark:text-slate-50 pt-1"
              >
                {renderInline(trimmed.slice(2))}
              </h2>
            );
            return;
          }

          if (/^[-*]\s+/.test(trimmed)) {
            if (listOrdered && listItems.length > 0) flushList(`${segIdx}-${lineIdx}`);
            listOrdered = false;
            listItems.push(trimmed.replace(/^[-*]\s+/, ''));
            return;
          }

          if (/^\d+\.\s+/.test(trimmed)) {
            if (!listOrdered && listItems.length > 0) flushList(`${segIdx}-${lineIdx}`);
            listOrdered = true;
            listItems.push(trimmed.replace(/^\d+\.\s+/, ''));
            return;
          }

          flushList(`${segIdx}-${lineIdx}`);
          elements.push(
            <p key={`${segIdx}-${lineIdx}`} className="leading-relaxed">
              {renderInline(trimmed)}
            </p>
          );
        });

        flushList(`${segIdx}-end`);
        return <div key={segIdx} className="space-y-2.5">{elements}</div>;
      })}
    </div>
  );
}
