import { Request, Response } from 'express';
import { z } from 'zod';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { DocumentVersion } from '../models/Document';
import { DocumentReview } from '../models/DocumentReview';
import { DocumentAnnotation } from '../models/DocumentAnnotation';
import { documentReviewTransaction } from '../config/documentReviewTransaction';
import { User } from '../models/User';
import { ApiError } from '../errors/ApiError';

const exec = promisify(execFile);
const worker = path.resolve(__dirname, '../../src/workers/render_pdf_page.py');
const storageRoot = path.resolve(__dirname, '../../uploads/documents');
const point = z.object({ x: z.number().finite().min(0).max(1), y: z.number().finite().min(0).max(1) }).strict();
const schema = z.object({
  shape: z.enum(['rectangle', 'stroke']), points: z.array(point).min(2).max(500),
  comment: z.string().trim().min(1).max(2000),
}).strict().refine(a => a.shape !== 'rectangle' || a.points.length === 2);

async function context(req: Request) {
  const page = Number(req.params.page);
  if (!Number.isSafeInteger(page) || page < 1) throw new ApiError(400, 'INVALID_PAGE', 'Укажите номер страницы');
  const version = await DocumentVersion.findOne({ where: { documentId: req.params.id, id: req.params.versionId } });
  if (!version) throw new ApiError(404, 'NOT_FOUND', 'Версия не найдена');
  if (!version.filename.toLowerCase().endsWith('.pdf')) throw new ApiError(400, 'NOT_PDF', 'Документ не является PDF');
  return { page, version };
}
export async function render(version: DocumentVersion, page: number, zoom = 100) {
  const file = path.resolve(__dirname, '../..', version.storagePath);
  if (!file.startsWith(storageRoot + path.sep)) throw new ApiError(404, 'FILE_NOT_FOUND', 'Файл не найден');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-preview-'));
  const png = path.join(dir, 'page.png');
  try {
    const { stdout } = await exec('python3', [worker, file, String(page), png, String(zoom)], { timeout: 30_000, maxBuffer: 32_000 });
    const pages = Number(stdout.trim());
    if (!Number.isInteger(pages) || pages < page) throw new Error('invalid page count');
    return { pages, image: await fs.readFile(png) };
  } catch {
    throw new ApiError(422, 'PDF_PREVIEW_FAILED', 'Не удалось открыть страницу PDF. Проверьте файл и PyMuPDF на сервере.');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
export async function previewPage(req: Request, res: Response): Promise<void> {
  const { page, version } = await context(req);
  const zoom = Number(req.query.zoom ?? 100);
  if (![100, 150, 200, 250, 300].includes(zoom))
    throw new ApiError(400, 'INVALID_ZOOM', 'Недопустимый масштаб PDF');
  const { pages, image } = await render(version, page, zoom);
  res.setHeader('X-PDF-Pages', String(pages));
  res.setHeader('Access-Control-Expose-Headers', 'X-PDF-Pages');
  res.setHeader('Cache-Control', 'no-store');
  res.type('png').send(image);
}
export async function listAnnotations(req: Request, res: Response): Promise<void> {
  const { page, version } = await context(req);
  res.json(await DocumentAnnotation.findAll({ where: { versionId: version.id, page },
    include: [{ model: User, as: 'author', attributes: ['id', 'username'] }], order: [['id', 'ASC']] }));
}
export async function createAnnotation(req: Request, res: Response): Promise<void> {
  const { page, version } = await context(req);
  const data = schema.safeParse(req.body);
  if (!data.success) throw new ApiError(400, 'INVALID_ANNOTATION', 'Проверьте координаты и комментарий');
  const actorId = req.user!.id;
  const allowed = await DocumentReview.findByPk(version.id);
  if (!allowed || allowed.status !== 'in_review' || !allowed.reviewerIds.includes(actorId) ||
      allowed.decisions.some(d => d.reviewerId === actorId))
    throw new ApiError(403, 'FORBIDDEN', 'Пометки доступны назначенному проверяющему до решения');
  await render(version, page);
  const annotation = await documentReviewTransaction(async transaction => {
    const review = await DocumentReview.findByPk(version.id, { transaction });
    if (!review || review.status !== 'in_review' || !review.reviewerIds.includes(actorId) ||
        review.decisions.some(d => d.reviewerId === actorId))
      throw new ApiError(409, 'REVIEW_CLOSED', 'Проверка закрыта');
    return DocumentAnnotation.create({ versionId: version.id, page, authorId: actorId, ...data.data }, { transaction });
  });
  res.status(201).json(annotation);
}
