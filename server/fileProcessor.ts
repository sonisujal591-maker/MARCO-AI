import crypto from 'node:crypto';
import path from 'node:path';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import * as XLSX from 'xlsx';
import { ALLOWED_FILE_EXTENSIONS, MAX_FILE_SIZE_BYTES } from '../shared/schemas';
import type { UploadedFilePayload } from '../shared/types';

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const MAX_EXTRACTED_CHARS = 120_000;

function getSafeExtension(filename: string): string {
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  return ext;
}

export async function processUploadedFile(file: Express.Multer.File): Promise<UploadedFilePayload> {
  if (!file || !file.originalname) {
    throw new Error('Missing uploaded file.');
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('File exceeds the 20 MB maximum limit.');
  }

  const ext = getSafeExtension(file.originalname);
  if (!ALLOWED_FILE_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file format (.${ext || 'unknown'}). Allowed: PDF, DOCX, XLSX, CSV, TXT, MD, JSON, PNG, JPG, WEBP, GIF.`
    );
  }

  const cleanName = path.basename(file.originalname).slice(0, 180);
  const id = crypto.randomUUID();

  if (IMAGE_EXTENSIONS.has(ext)) {
    const mime =
      file.mimetype && file.mimetype.startsWith('image/')
        ? file.mimetype
        : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
    const b64 = file.buffer.toString('base64');
    return {
      id,
      name: cleanName,
      mimeType: mime,
      sizeBytes: file.size,
      kind: 'image',
      imageDataUrl: `data:${mime};base64,${b64}`,
    };
  }

  let extractedText = '';

  if (ext === 'pdf') {
    const parser = new PDFParse({ data: file.buffer });
    try {
      const result = await parser.getText();
      extractedText = result.text || '';
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  } else if (ext === 'docx') {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    extractedText = result.value || '';
  } else if (ext === 'xlsx') {
    const workbook = XLSX.read(file.buffer, { type: 'buffer' });
    const sheets: string[] = [];
    for (const sheetName of workbook.SheetNames.slice(0, 10)) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const csv = XLSX.utils.sheet_to_csv(sheet);
      sheets.push(`### Sheet: ${sheetName}\n${csv}`);
    }
    extractedText = sheets.join('\n\n');
  } else {
    extractedText = file.buffer.toString('utf8');
  }

  const normalized = extractedText.trim();
  const truncated =
    normalized.length > MAX_EXTRACTED_CHARS
      ? `${normalized.slice(0, MAX_EXTRACTED_CHARS)}\n\n[Truncated after 120,000 characters]`
      : normalized;

  return {
    id,
    name: cleanName,
    mimeType: file.mimetype || 'text/plain',
    sizeBytes: file.size,
    kind: 'text',
    extractedText: truncated || '(No readable text extracted from file)',
  };
}
