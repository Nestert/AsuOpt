import { Request, Response } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { Document, DocumentVersion } from '../models/Document';
import { DocumentAnnotation } from '../models/DocumentAnnotation';
import { DocumentRemark, RemarkEvent } from '../models/DocumentRemark';
import { DocumentReview } from '../models/DocumentReview';
import { User } from '../models/User';
import { ApiError } from '../errors/ApiError';
import { documentReviewTransaction } from '../config/documentReviewTransaction';
import { render } from './documentAnnotationController';

const assignment = z.object({ assigneeId: z.number().int().positive() }).strict();
const correction = z.object({
  versionId: z.number().int().positive(),
  page: z.number().int().positive(),
  comment: z.string().trim().min(1).max(2000),
}).strict();
const verification = z.object({
  decision: z.enum(['closed','reopened']),
  comment: z.string().trim().min(1).max(2000),
}).strict();

async function getContext(req: Request) {
  const doc = await Document.findByPk(req.params.id);
  if (!doc) throw new ApiError(404,'NOT_FOUND','Документ не найден');
  const annotation = await DocumentAnnotation.findByPk(req.params.annotationId);
  if (!annotation) throw new ApiError(404,'NOT_FOUND','Замечание не найдено');
  const version = await DocumentVersion.findOne({where:{id:annotation.versionId,documentId:doc.id}});
  if (!version) throw new ApiError(404,'NOT_FOUND','Замечание не найдено');
  return {doc,annotation,version};
}

export async function listRemarks(req: Request, res: Response): Promise<void> {
  const doc = await Document.findByPk(req.params.id);
  if (!doc) throw new ApiError(404,'NOT_FOUND','Документ не найден');
  const versions = await DocumentVersion.findAll({where:{documentId:doc.id},attributes:['id','versionNumber','filename'],order:[['versionNumber','ASC']]});
  const annotations = await DocumentAnnotation.findAll({where:{versionId:{[Op.in]:versions.map(v=>v.id)}},
    include:[{model:DocumentRemark,as:'remark'},{model:User,as:'author',attributes:['id','username']}],order:[['id','ASC']]});
  const reviews = await DocumentReview.findAll({where:{versionId:{[Op.in]:versions.map(v=>v.id)}}});
  const reviewByVersion = new Map(reviews.map(r=>[r.versionId,r]));
  res.json({creatorId:doc.createdBy,versions:versions.map(v=>({...v.toJSON(),revisionLabel:reviewByVersion.get(v.id)?.revisionLabel??null})),rows:annotations.map(a=>({
    ...a.toJSON(), executorIds: reviewByVersion.get(a.versionId)?.executorIds ?? [],
  }))});
}

export async function assignRemark(req: Request, res: Response): Promise<void> {
  const {doc,annotation,version} = await getContext(req);
  const parsed = assignment.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400,'INVALID_ASSIGNMENT','Выберите исполнителя');
  const actor = req.user!;
  if (actor.id!==annotation.authorId && actor.id!==doc.createdBy && actor.role!=='admin')
    throw new ApiError(403,'FORBIDDEN','Назначить ответственного может автор замечания или владелец документа');
  const result = await documentReviewTransaction(async transaction => {
    const review = await DocumentReview.findByPk(version.id,{transaction});
    const assignee = await User.findByPk(parsed.data.assigneeId,{transaction});
    if (!review?.executorIds.includes(parsed.data.assigneeId) || !assignee?.isActive)
      throw new ApiError(400,'INVALID_ASSIGNEE','Выберите активного исполнителя исходной ревизии');
    const old = await DocumentRemark.findByPk(annotation.id,{transaction});
    if (old && old.status!=='open') throw new ApiError(409,'REMARK_STATE','Сначала верните замечание на доработку');
    if (old?.assigneeId===assignee.id) return old;
    const event: RemarkEvent = {action:'assigned',actorId:actor.id,assigneeId:assignee.id,at:new Date().toISOString()};
    if (old) return old.update({assigneeId:assignee.id,history:[...old.history,event]},{transaction});
    return DocumentRemark.create({annotationId:annotation.id,assigneeId:assignee.id,status:'open',history:[event]},{transaction});
  });
  res.json(result);
}

export async function proposeCorrection(req: Request, res: Response): Promise<void> {
  const {doc,annotation,version} = await getContext(req);
  const parsed = correction.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400,'INVALID_CORRECTION','Укажите новую версию, лист и описание исправления');
  const actorId = req.user!.id;
  const data = parsed.data;
  const remark = await DocumentRemark.findByPk(annotation.id);
  if (!remark || remark.assigneeId!==actorId) throw new ApiError(403,'FORBIDDEN','Исправление передаёт ответственный исполнитель');
  if (remark.status!=='open') throw new ApiError(409,'REMARK_STATE','Замечание не открыто');
  const target = await DocumentVersion.findOne({where:{id:data.versionId,documentId:doc.id}});
  if (!target || target.versionNumber<=version.versionNumber || !target.filename.toLowerCase().endsWith('.pdf'))
    throw new ApiError(400,'INVALID_CORRECTION_VERSION','Выберите более новую PDF-версию этого документа');
  // The explicit sheet is checked against the actual immutable PDF.
  await render(target,data.page);
  const result = await documentReviewTransaction(async transaction => {
    const current = await DocumentRemark.findByPk(annotation.id,{transaction});
    if (!current || current.assigneeId!==actorId || current.status!=='open')
      throw new ApiError(409,'REMARK_STATE','Состояние замечания изменилось');
    const event: RemarkEvent = {action:'correction_proposed',actorId,at:new Date().toISOString(),
      correctionVersionId:target.id,correctionPage:data.page,comment:data.comment};
    return current.update({status:'awaiting_verification',correctionVersionId:target.id,
      correctionPage:data.page,correctionComment:data.comment,history:[...current.history,event]},{transaction});
  });
  res.json(result);
}

export async function verifyRemark(req: Request, res: Response): Promise<void> {
  const {annotation} = await getContext(req);
  const parsed = verification.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400,'INVALID_VERIFICATION','Укажите решение и комментарий');
  const actorId = req.user!.id;
  if (actorId!==annotation.authorId) throw new ApiError(403,'FORBIDDEN','Устранение подтверждает автор замечания');
  const data = parsed.data;
  const result = await documentReviewTransaction(async transaction => {
    const current = await DocumentRemark.findByPk(annotation.id,{transaction});
    if (!current || (data.decision==='closed' && current.status!=='awaiting_verification') ||
      (data.decision==='reopened' && current.status!=='awaiting_verification' && current.status!=='closed'))
      throw new ApiError(409,'REMARK_STATE','Недопустимый переход состояния замечания');
    const event: RemarkEvent = {action:data.decision,actorId,at:new Date().toISOString(),comment:data.comment};
    return current.update({status:data.decision==='closed'?'closed':'open',history:[...current.history,event]},{transaction});
  });
  res.json(result);
}
