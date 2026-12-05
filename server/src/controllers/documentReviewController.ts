import { Request, Response } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { Document, DocumentVersion } from '../models/Document';
import { DocumentReviewTiming } from '../models/DocumentReviewTiming';
import { DocumentReview, ReviewStatus } from '../models/DocumentReview';
import { User } from '../models/User';
import { ApiError } from '../errors/ApiError';
import { documentReviewTransaction } from '../config/documentReviewTransaction';

const ids = z.array(z.number().int().positive()).max(100).refine(a => new Set(a).size === a.length);
const reviewSchema = z.object({
  revisionLabel: z.string().trim().min(1).max(50),
  dueDate: z.iso.date().nullable(),
  executorIds: ids,
  reviewerIds: ids,
  status: z.enum(['draft', 'in_review']),
}).strict().refine(v => !v.executorIds.some(id => v.reviewerIds.includes(id)), {
  message: 'Исполнитель не может проверять свою ревизию',
});
const transitions: Record<ReviewStatus, ReviewStatus[]> = {
  draft: ['draft', 'in_review'],
  in_review: [],
  returned: [],
  approved: [],
};

async function findVersion(req: Request) {
  const doc = await Document.findByPk(req.params.id);
  if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Документ не найден');
  const version = await DocumentVersion.findOne({ where: { id: req.params.versionId, documentId: doc.id } });
  if (!version) throw new ApiError(404, 'NOT_FOUND', 'Версия не найдена');
  return { doc, version };
}

export async function listReviewUsers(_req: Request, res: Response): Promise<void> {
  const users = await User.findAll({ where: { isActive: true }, attributes: ['id', 'username'], order: [['username', 'ASC']] });
  res.json(users);
}

export async function getReview(req: Request, res: Response): Promise<void> {
  const { version } = await findVersion(req);
  const review = await DocumentReview.findByPk(version.id);
  res.json(review || { versionId: version.id, revisionLabel: String(version.versionNumber),
    dueDate: null, executorIds: [], reviewerIds: [], status: 'draft', decisions: [] });
}

export async function saveReview(req: Request, res: Response): Promise<void> {
  const { doc, version } = await findVersion(req);
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, 'INVALID_REVIEW', 'Проверьте ревизию, дату и состав участников');
  const data = parsed.data;
  const actor = req.user!;
  const result = await documentReviewTransaction(async transaction => {
    const previous = await DocumentReview.findByPk(version.id, { transaction });
    const oldStatus = previous?.status ?? 'draft';
    const canManage = actor.role === 'admin' || doc.createdBy === actor.id;
    if (!canManage) throw new ApiError(403, 'FORBIDDEN', 'Нет прав на изменение ревизии');
    if (!transitions[oldStatus].includes(data.status))
      throw new ApiError(409, 'INVALID_STATUS', 'Недопустимый переход статуса ревизии');
    if (data.status !== 'draft' && (!data.executorIds.length || !data.reviewerIds.length))
      throw new ApiError(400, 'MISSING_PARTICIPANTS', 'Назначьте исполнителей и проверяющих');
    const metadataChanged = !previous || previous.revisionLabel !== data.revisionLabel ||
      previous.dueDate !== data.dueDate || JSON.stringify(previous.executorIds) !== JSON.stringify(data.executorIds) ||
      JSON.stringify(previous.reviewerIds) !== JSON.stringify(data.reviewerIds);
    if (metadataChanged && (!canManage || oldStatus === 'in_review'))
      throw new ApiError(409, 'REVIEW_LOCKED', 'Состав и реквизиты ревизии на проверке зафиксированы');
    const activeIds = [...data.executorIds, ...data.reviewerIds];
    if (activeIds.length && (metadataChanged || data.status === 'in_review')) {
      const count = await User.count({ where: { id: { [Op.in]: activeIds }, isActive: true }, transaction });
      if (count !== activeIds.length) throw new ApiError(400, 'INVALID_PARTICIPANTS', 'Выберите активных пользователей');
    }
    const saved = previous ? await previous.update({ ...data, decisions: [] }, { transaction }) :
      await DocumentReview.create({ versionId: version.id, ...data }, { transaction });
    if (data.status === 'in_review')
      await DocumentReviewTiming.create({versionId:version.id,startedAt:new Date()},{transaction});
    return saved;
  });
  res.json(result);
}

const decisionSchema = z.object({
  decision: z.enum(['approved', 'returned']),
  comment: z.string().trim().max(2000),
}).strict().refine(v => v.decision !== 'returned' || v.comment.length > 0);

export async function decideReview(req: Request, res: Response): Promise<void> {
  const { version } = await findVersion(req);
  const parsed = decisionSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, 'INVALID_DECISION', 'Укажите решение и причину возврата');
  const actorId = req.user!.id;
  const result = await documentReviewTransaction(async transaction => {
    const review = await DocumentReview.findByPk(version.id, { transaction });
    if (!review || review.status !== 'in_review')
      throw new ApiError(409, 'REVIEW_NOT_OPEN', 'Ревизия не на проверке');
    if (!review.reviewerIds.includes(actorId))
      throw new ApiError(403, 'FORBIDDEN', 'Решение принимает назначенный проверяющий');
    const decisions = [...review.decisions];
    if (decisions.some(d => d.reviewerId === actorId))
      throw new ApiError(409, 'ALREADY_DECIDED', 'Решение уже принято');
    decisions.push({ reviewerId: actorId, ...parsed.data, decidedAt: new Date().toISOString() });
    const status = parsed.data.decision === 'returned' ? 'returned' :
      review.reviewerIds.every(id => decisions.some(d => d.reviewerId === id && d.decision === 'approved'))
        ? 'approved' : 'in_review';
    return review.update({ decisions, status }, { transaction });
  });
  res.json(result);
}
