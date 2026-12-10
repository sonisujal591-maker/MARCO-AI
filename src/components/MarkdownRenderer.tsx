import { useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * Lightweight, XSS-safe syntax highlighter for fenced code blocks.
 * Produces pure React spans with zero dangerouslySetInnerHTML.
 */
function highlightCodeLine(line: string, keyPrefix: string): ReactNode[] {
  const tokenRegex =
    /(\/\/.*$|#.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|export|from|default|function|const|let|var|return|async|await|if|else|for|while|switch|case|break|try|catch|finally|throw|new|class|extends|interface|type|enum|def|elif|pass|yield|with|as|SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|DELETE|CREATE|TABLE|true|false|null|undefined|None|True|False)\b|\b\d+(?:\.\d+)?\b)/gm;

  const nodes: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(line.slice(lastIdx, match.index));
    }
    const token = match[0];
    let cls = 'text-[#F4EFE6]';
    if (token.startsWith('//') || token.startsWith('#') || token.startsWith('/*')) {
      cls = 'text-[#7F766B] italic';
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      cls = 'text-[#A8C686]';
    } else if (/^\d/.test(token)) {
      cls = 'text-[#E9B872]';
    } else {
      cls = 'text-[#E07A5F] font-medium';
    }

    nodes.push(
      <span key={`${keyPrefix}-${tokenIdx++}`} className={cls}>
        {token}
      </span>
    );
    lastIdx = match.index + token.length;
  }

  if (lastIdx < line.length) {
    nodes.push(line.slice(lastIdx));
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

  const lines = code.replace(/\n$/, '').split('\n');

  return (
    <div className="my-3 rounded-xl border border-[#2E2924] bg-[#0D0C0A] text-[#F4EFE6] overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-[#24201C] bg-[#151310] text-xs text-[#A69C8E]">
        <span className="font-mono lowercase">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? 'Copied code' : 'Copy code'}
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[#D4CCC0] hover:text-white hover:bg-white/[0.06] transition-colors"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs sm:text-[13px] font-mono leading-relaxed">
        <code>
          {lines.map((line, idx) => (
            <div key={idx} className="min-h-[1.35em]">
              {highlightCodeLine(line, `l${idx}`)}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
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
        <strong key={key++} className="font-semibold text-[#1B1815] dark:text-[#F4EFE6]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 text-[0.85em] font-mono rounded bg-[#EAE3D7] dark:bg-[#282420] text-[#BA553A] dark:text-[#E07A5F]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#D2684B] dark:text-[#E07A5F] underline underline-offset-2 hover:opacity-80"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownRenderer({ content }: { content: string }) {
  const segments = content.split(/(```[\s\S]*?(?:```|$))/g);

  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-[#1B1815] dark:text-[#EAE3D9]">
      {segments.map((segment, segIdx) => {
        if (segment.startsWith('```')) {
          const closed = segment.endsWith('```') && segment.length > 6;
          const inner = closed ? segment.slice(3, -3) : segment.slice(3);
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
          const trimmed = rawLine.trim();
          if (!trimmed) {
            flushList(`${segIdx}-${lineIdx}`);
            return;
          }

          if (trimmed.startsWith('> ')) {
            flushList(`${segIdx}-${lineIdx}`);
            elements.push(
              <blockquote
                key={`${segIdx}-${lineIdx}`}
                className="pl-3.5 py-1 border-l-2 border-[#E07A5F]/60 text-[#685F55] dark:text-[#A69C8E] italic"
              >
                {renderInline(trimmed.slice(2))}
              </blockquote>
            );
            return;
          }

          if (trimmed.startsWith('### ')) {
            flushList(`${segIdx}-${lineIdx}`);
            elements.push(
              <h4
                key={`${segIdx}-${lineIdx}`}
                className="font-serif text-base font-semibold text-[#1B1815] dark:text-[#F4EFE6] pt-2"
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
                className="font-serif text-lg font-semibold text-[#1B1815] dark:text-[#F4EFE6] pt-2"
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
                className="font-serif text-xl font-semibold text-[#1B1815] dark:text-[#F4EFE6] pt-1"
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
        return (
          <div key={segIdx} className="space-y-2.5">
            {elements}
          </div>
        );
      })}
    </div>
  );
}
