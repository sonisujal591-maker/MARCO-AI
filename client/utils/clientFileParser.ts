import { ALLOWED_FILE_EXTENSIONS, MAX_FILE_SIZE_BYTES } from '../../shared/schemas';
import type { UploadedFilePayload } from '../../shared/types';

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'json',
  'csv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'html',
  'css',
  'yml',
  'yaml',
  'xml',
  'sql',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Unable to read image ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function extractPdfTextInBrowser(file: File): Promise<string> {
  const [pdfjsLib, workerUrlMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrlMod.default;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter(Boolean);
    if (strings.length > 0) {
      pageTexts.push(`[Page ${pageNum}]\n${strings.join(' ')}`);
    }
  }
  await loadingTask.destroy();
  return pageTexts.join('\n\n');
}

async function extractDocxTextInBrowser(file: File): Promise<string> {
  const mammothMod = await import('mammoth');
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammothMod.extractRawText({ arrayBuffer });
  return result.value || '';
}

async function extractSpreadsheetTextInBrowser(file: File): Promise<string> {
  const xlsx = await import('xlsx');
  const buf = await file.arrayBuffer();
  const workbook = xlsx.read(buf, { type: 'array' });
  const sheets = workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    return `### Sheet: ${name}\n${xlsx.utils.sheet_to_csv(sheet)}`;
  });
  return sheets.join('\n\n');
}

/**
 * Parses PDF, DOCX, XLSX, CSV, TXT/code, and image files completely inside the browser.
 * Files never touch the MARCO AI server.
 */
export async function extractFilesInBrowser(
  files: File[],
  maxBytes: number = MAX_FILE_SIZE_BYTES
): Promise<UploadedFilePayload[]> {
  const results: UploadedFilePayload[] = [];

  for (const file of files) {
    if (file.size > maxBytes) {
      const limitMb = Math.round(maxBytes / (1024 * 1024));
      throw new Error(`"${file.name}" exceeds the ${limitMb} MB local attachment limit.`);
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_FILE_EXTENSIONS.has(ext) && !TEXT_EXTENSIONS.has(ext)) {
      throw new Error(`Unsupported file type ".${ext}".`);
    }

    if (IMAGE_EXTENSIONS.has(ext) || file.type.startsWith('image/')) {
      const imageDataUrl = await readAsDataUrl(file);
      results.push({
        id: crypto.randomUUID(),
        name: file.name,
        mimeType: file.type || `image/${ext}`,
        sizeBytes: file.size,
        kind: 'image',
        imageDataUrl,
      });
      continue;
    }

    let extractedText = '';
    if (ext === 'pdf') {
      extractedText = await extractPdfTextInBrowser(file);
    } else if (ext === 'docx') {
      extractedText = await extractDocxTextInBrowser(file);
    } else if (ext === 'xlsx' || ext === 'xls') {
      extractedText = await extractSpreadsheetTextInBrowser(file);
    } else {
      extractedText = await file.text();
    }

    results.push({
      id: crypto.randomUUID(),
      name: file.name,
      mimeType: file.type || 'text/plain',
      sizeBytes: file.size,
      kind: 'text',
      extractedText: extractedText.slice(0, 140_000),
    });
  }

  return results;
}
