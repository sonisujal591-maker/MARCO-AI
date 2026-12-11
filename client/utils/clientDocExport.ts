export interface ExportMessageInput {
  role: 'user' | 'assistant';
  content: string;
  modelId?: string;
  createdAt?: string;
}

export type ExportFormat = 'md' | 'pdf' | 'docx' | 'pptx' | 'xlsx';

function sanitizeFileSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'marco-ai-chat'
  );
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function escapePdfString(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLines(text: string, maxChars = 88): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length <= maxChars) {
      out.push(rawLine);
      continue;
    }
    let remaining = rawLine;
    while (remaining.length > maxChars) {
      let cut = remaining.lastIndexOf(' ', maxChars);
      if (cut < 20) cut = maxChars;
      out.push(remaining.slice(0, cut));
      remaining = remaining.slice(cut).trimStart();
    }
    if (remaining) out.push(remaining);
  }
  return out;
}

/**
 * Generates a valid multi-page PDF-1.4 document completely in memory on the client.
 */
function buildMinimalPdfBlob(title: string, messages: ExportMessageInput[]): Blob {
  const lines: string[] = [title, `Exported from MARCO AI (${new Date().toLocaleString()})`, ''];
  for (const m of messages) {
    lines.push(m.role === 'user' ? 'USER:' : `MARCO AI (${m.modelId || 'assistant'}):`);
    lines.push(...wrapLines(m.content, 86));
    lines.push('');
  }

  const linesPerPage = 46;
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push(['MARCO AI Conversation']);

  // Build PDF objects: 1=Catalog, 2=Pages, 3=Font, then pairs (Page, Content)
  const objects: string[] = [];
  const pageObjNumbers: number[] = [];

  for (let p = 0; p < pages.length; p++) {
    const pageObjNum = 4 + p * 2;
    pageObjNumbers.push(pageObjNum);
  }

  objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNumbers
    .map((n) => `${n} 0 R`)
    .join(' ')}] /Count ${pages.length} >>\nendobj\n`;
  objects[3] = `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;

  for (let p = 0; p < pages.length; p++) {
    const pageObjNum = 4 + p * 2;
    const contentObjNum = pageObjNum + 1;
    const pageLines = pages[p];

    const streamOps: string[] = ['BT', '/F1 10 Tf', '50 750 Td', '14 TL'];
    for (let i = 0; i < pageLines.length; i++) {
      const escaped = escapePdfString(pageLines[i]);
      if (i === 0) {
        streamOps.push(`(${escaped}) Tj`);
      } else {
        streamOps.push(`T* (${escaped}) Tj`);
      }
    }
    streamOps.push('ET');
    const streamBody = streamOps.join('\n');

    objects[pageObjNum] = `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`;
    objects[contentObjNum] = `${contentObjNum} 0 obj\n<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += objects[i];
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

/**
 * Generates .md, .pdf, .docx, .xlsx, or .pptx downloads entirely in the browser.
 */
export async function exportChatDocumentInBrowser(opts: {
  format: ExportFormat;
  title: string;
  messages: ExportMessageInput[];
}): Promise<void> {
  const slug = sanitizeFileSlug(opts.title || 'marco-ai-chat');
  const title = opts.title || 'MARCO AI Conversation';

  if (opts.format === 'md') {
    const md = [
      `# ${title}`,
      '',
      ...opts.messages.flatMap((m) => [
        `## ${m.role === 'user' ? 'User' : `MARCO AI${m.modelId ? ` (${m.modelId})` : ''}`}`,
        '',
        m.content,
        '',
      ]),
    ].join('\n');
    triggerBlobDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${slug}.md`);
    return;
  }

  if (opts.format === 'pdf') {
    triggerBlobDownload(buildMinimalPdfBlob(title, opts.messages), `${slug}.pdf`);
    return;
  }

  if (opts.format === 'docx') {
    const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx');
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
            ...opts.messages.flatMap((m) => [
              new Paragraph({
                heading: HeadingLevel.HEADING_2,
                children: [
                  new TextRun({
                    text: m.role === 'user' ? 'User' : `MARCO AI (${m.modelId || 'assistant'})`,
                    bold: true,
                  }),
                ],
              }),
              ...m.content.split(/\r?\n/).map((line) => new Paragraph({ text: line })),
            ]),
          ],
        },
      ],
    });
    const blob = await Packer.toBlob(doc);
    triggerBlobDownload(blob, `${slug}.docx`);
    return;
  }

  if (opts.format === 'xlsx') {
    const xlsx = await import('xlsx');
    const rows = opts.messages.map((m, idx) => ({
      Index: idx + 1,
      Role: m.role,
      Model: m.modelId || '',
      CreatedAt: m.createdAt || '',
      Content: m.content,
    }));
    const sheet = xlsx.utils.json_to_sheet(rows);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, sheet, 'Conversation');
    const arrayOut = xlsx.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    triggerBlobDownload(
      new Blob([arrayOut], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      `${slug}.xlsx`
    );
    return;
  }

  if (opts.format === 'pptx') {
    const PptxGenJS = (await import('pptxgenjs')).default;
    const pptx = new PptxGenJS();
    pptx.title = title;

    const cover = pptx.addSlide();
    cover.background = { color: '050507' };
    cover.addText(title, {
      x: 0.7,
      y: 2.2,
      w: 8.6,
      h: 1.2,
      fontSize: 28,
      bold: true,
      color: 'F5F6FA',
    });
    cover.addText('Exported from MARCO AI', {
      x: 0.7,
      y: 3.4,
      w: 8.6,
      h: 0.5,
      fontSize: 13,
      color: 'E8805A',
    });

    for (const m of opts.messages) {
      const slide = pptx.addSlide();
      slide.background = { color: '0D0F16' };
      slide.addText(m.role === 'user' ? 'User' : `MARCO AI (${m.modelId || 'assistant'})`, {
        x: 0.6,
        y: 0.4,
        w: 8.8,
        h: 0.5,
        fontSize: 16,
        bold: true,
        color: 'E8805A',
      });
      slide.addText(m.content.slice(0, 1800), {
        x: 0.6,
        y: 1.1,
        w: 8.8,
        h: 4.1,
        fontSize: 12,
        color: 'F5F6FA',
        valign: 'top',
      });
    }

    const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
    triggerBlobDownload(blob, `${slug}.pptx`);
  }
}
