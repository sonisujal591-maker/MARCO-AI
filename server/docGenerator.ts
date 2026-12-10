import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';

const EXPORT_DIR = path.resolve(os.tmpdir(), 'marco-exports');
const TEMP_MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

function ensureExportDir(): void {
  if (!fs.existsSync(EXPORT_DIR)) {
    fs.mkdirSync(EXPORT_DIR, { recursive: true });
  }
}

export function cleanupExpiredExports(): void {
  try {
    if (!fs.existsSync(EXPORT_DIR)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(EXPORT_DIR)) {
      const target = path.join(EXPORT_DIR, entry);
      const stat = fs.statSync(target);
      if (now - stat.mtimeMs > TEMP_MAX_AGE_MS) {
        fs.unlinkSync(target);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

setInterval(cleanupExpiredExports, 10 * 60_000).unref();

export function resolveSafeExportPath(fileName: string): string | null {
  ensureExportDir();
  const base = path.basename(fileName);
  if (!/^[a-zA-Z0-9._-]+$/.test(base)) return null;
  const resolved = path.resolve(EXPORT_DIR, base);
  if (!resolved.startsWith(EXPORT_DIR + path.sep)) {
    return null;
  }
  return fs.existsSync(resolved) ? resolved : null;
}

export interface ExportMessageInput {
  role: 'user' | 'assistant';
  content: string;
  modelId?: string;
  createdAt?: string;
}

function slugifyTitle(title: string): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return clean || 'marco-ai-export';
}

export async function generateExportDocument(opts: {
  format: 'md' | 'pdf' | 'docx' | 'pptx' | 'xlsx';
  title: string;
  messages: ExportMessageInput[];
}): Promise<{ fileName: string; mimeType: string }> {
  ensureExportDir();
  cleanupExpiredExports();

  const slug = slugifyTitle(opts.title);
  const unique = crypto.randomBytes(4).toString('hex');
  const fileName = `${slug}-${unique}.${opts.format}`;
  const filePath = path.join(EXPORT_DIR, fileName);

  if (opts.format === 'md') {
    const lines = [
      `# ${opts.title}`,
      `_Exported from MARCO AI on ${new Date().toISOString()}_`,
      '',
    ];
    for (const m of opts.messages) {
      const heading = m.role === 'user' ? '## You' : `## MARCO AI (${m.modelId || 'Assistant'})`;
      lines.push(heading, '', m.content, '', '---', '');
    }
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
    return { fileName, mimeType: 'text/markdown; charset=utf-8' };
  }

  if (opts.format === 'docx') {
    const children: Paragraph[] = [
      new Paragraph({
        text: opts.title,
        heading: HeadingLevel.HEADING_1,
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: `Exported from MARCO AI • ${new Date().toLocaleString()}`,
            italics: true,
            size: 20,
          }),
        ],
      }),
    ];

    for (const m of opts.messages) {
      children.push(
        new Paragraph({
          text: m.role === 'user' ? 'You' : `MARCO AI (${m.modelId || 'Assistant'})`,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 100 },
        })
      );
      for (const line of m.content.split('\n')) {
        children.push(new Paragraph({ text: line }));
      }
    }

    const doc = new Document({ sections: [{ children }] });
    const buffer = await Packer.toBuffer(doc);
    fs.writeFileSync(filePath, buffer);
    return {
      fileName,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  if (opts.format === 'pdf') {
    await new Promise<void>((resolve, reject) => {
      const pdf = new PDFDocument({ margin: 48, size: 'A4' });
      const stream = fs.createWriteStream(filePath);
      stream.on('finish', () => resolve());
      stream.on('error', reject);
      pdf.pipe(stream);

      pdf.fontSize(20).fillColor('#E07A5F').text('MARCO AI', { continued: true });
      pdf.fillColor('#222222').text(` — ${opts.title}`);
      pdf.moveDown(0.3);
      pdf.fontSize(9).fillColor('#666666').text(`Exported ${new Date().toUTCString()}`);
      pdf.moveDown(1);

      for (const m of opts.messages) {
        const speaker = m.role === 'user' ? 'You' : `MARCO AI (${m.modelId || 'Assistant'})`;
        pdf.fontSize(12).fillColor('#B85D43').text(speaker);
        pdf.moveDown(0.2);
        pdf.fontSize(10).fillColor('#1A1A1A').text(m.content, { lineGap: 3 });
        pdf.moveDown(0.9);
      }

      pdf.end();
    });
    return { fileName, mimeType: 'application/pdf' };
  }

  if (opts.format === 'pptx') {
    const pptx = new PptxGenJS();
    pptx.author = 'MARCO AI';
    pptx.title = opts.title;

    const titleSlide = pptx.addSlide();
    titleSlide.background = { color: '11100E' };
    titleSlide.addText('MARCO AI', {
      x: 0.7,
      y: 1.2,
      w: 8.6,
      h: 0.6,
      fontSize: 16,
      color: 'E07A5F',
      bold: true,
    });
    titleSlide.addText(opts.title, {
      x: 0.7,
      y: 1.9,
      w: 8.6,
      h: 1.4,
      fontSize: 32,
      color: 'F5EFE6',
      bold: true,
    });
    titleSlide.addText(`Generated ${new Date().toLocaleDateString()}`, {
      x: 0.7,
      y: 3.6,
      w: 8.6,
      h: 0.5,
      fontSize: 13,
      color: 'A3927D',
    });

    for (let i = 0; i < opts.messages.length; i++) {
      const m = opts.messages[i];
      const slide = pptx.addSlide();
      slide.background = { color: '181613' };
      slide.addText(
        m.role === 'user' ? `Prompt ${Math.floor(i / 2) + 1}` : `MARCO AI (${m.modelId || 'Reply'})`,
        {
          x: 0.6,
          y: 0.45,
          w: 8.8,
          h: 0.5,
          fontSize: 18,
          color: 'E07A5F',
          bold: true,
        }
      );
      slide.addText(m.content.slice(0, 1800), {
        x: 0.6,
        y: 1.1,
        w: 8.8,
        h: 4.1,
        fontSize: 13,
        color: 'F5EFE6',
        valign: 'top',
      });
    }

    const buffer = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
    fs.writeFileSync(filePath, buffer);
    return {
      fileName,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
  }

  // XLSX
  const rows = opts.messages.map((m, idx) => ({
    Turn: idx + 1,
    Role: m.role === 'user' ? 'You' : 'MARCO AI',
    Model: m.modelId || '',
    CreatedAt: m.createdAt || '',
    Content: m.content,
  }));
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'MARCO AI Chat');
  const xlsxBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  fs.writeFileSync(filePath, xlsxBuffer);
  return {
    fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}
