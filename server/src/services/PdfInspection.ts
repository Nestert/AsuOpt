import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ZodType } from 'zod';
import {
  pdfGraphicsImageSchema, pdfGraphicsResultSchema, pdfTextSearchResultSchema,
  type PdfGraphicsLayer, type PdfGraphicsQuery, type PdfTextSearchQuery,
} from '../contracts/pdfInspection';
import { ApiError } from '../errors/ApiError';
import { documentFieldInspectionSchema } from '../contracts/documentFieldAssistant';

const outputLimit = 15 * 1024 * 1024;
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let running = 0;

async function inspect<T>(
  mode: 'search' | 'assistant' | 'graphics' | 'image' | 'preview', files: string[], input: object, schema: ZodType<T>, signal: globalThis.AbortSignal,
): Promise<T> {
  if (running >= 2) throw new ApiError(429, 'PDF_INSPECTION_BUSY', 'Обработка PDF занята. Повторите через несколько секунд');
  running += 1;
  let directory: string | undefined;
  try {
    signal.throwIfAborted();
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-pdf-inspection-'));
    const output = path.join(directory, 'result.json');
    await new Promise<void>((resolve, reject) => {
      const worker = spawn(process.env.PYTHON_EXECUTABLE || 'python3',
        [path.join(__dirname, '../workers/pdf_inspection.py'), mode, output, ...files],
        { signal, timeout: 25_000, killSignal: 'SIGKILL', stdio: ['pipe', 'ignore', 'ignore'] });
      worker.once('error', () => { /* close also follows spawn or abort errors. */ });
      worker.once('close', code => code === 0 ? resolve() : reject(new Error('PDF inspection worker failed')));
      worker.stdin.on('error', () => { /* The process close event handles worker failure. */ });
      worker.stdin.end(JSON.stringify(input));
    });
    if ((await fs.stat(output)).size > outputLimit) throw new Error('PDF inspection output is too large');
    return schema.parse(JSON.parse(await fs.readFile(output, 'utf8')));
  } catch {
    throw new ApiError(503, 'PDF_INSPECTION_UNAVAILABLE', 'Не удалось обработать PDF. Повторите запрос');
  } finally {
    running -= 1;
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  }
}

export function searchPdf(file: string, options: PdfTextSearchQuery, signal: globalThis.AbortSignal) {
  return inspect('search', [file], options, pdfTextSearchResultSchema, signal);
}

export function inspectDocumentFields(file: string, first: number, limit: number, signal: globalThis.AbortSignal) {
  return inspect('assistant', [file], { first, limit }, documentFieldInspectionSchema, signal);
}

export function comparePdfGraphics(base: string, target: string, options: PdfGraphicsQuery, signal: globalThis.AbortSignal) {
  return inspect('graphics', [base, target], options, pdfGraphicsResultSchema, signal);
}

async function pngFor(mode: 'image' | 'preview', files: string[], options: object, signal: globalThis.AbortSignal) {
  const image = await inspect(mode, files, options, pdfGraphicsImageSchema, signal);
  if (image.status === 'page_missing') throw new ApiError(404, 'PDF_PAGE_NOT_FOUND', 'Страница PDF не найдена');
  if (image.status !== 'available') throw new ApiError(409, 'PDF_LAYER_UNAVAILABLE', 'Этот слой страницы недоступен');
  const png = Buffer.from(image.png, 'base64');
  if (!png.subarray(0, pngHeader.length).equals(pngHeader)) {
    throw new ApiError(503, 'PDF_INSPECTION_UNAVAILABLE', 'Не удалось подготовить изображение страницы');
  }
  return png;
}

export function renderPdfGraphics(base: string, target: string, page: number, layer: PdfGraphicsLayer, signal: globalThis.AbortSignal) {
  return pngFor('image', [base, target], { page, layer }, signal);
}

export function renderPdfPage(file: string, page: number, signal: globalThis.AbortSignal) {
  return pngFor('preview', [file], { page }, signal);
}
