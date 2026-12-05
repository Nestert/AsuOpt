import { Request, Response } from 'express';
import { Op, QueryTypes } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../config/database';
import { Document, DocumentVersion } from '../models/Document';
import { DocumentReview } from '../models/DocumentReview';
import { Project } from '../models/Project';
import { ApiError } from '../errors/ApiError';
import { buildControlRows } from './documentControlController';

function pageQuery(req:Request){
  const projectId=Number(req.query.projectId),page=Number(req.query.page??1),pageSize=Number(req.query.pageSize??50);
  if(!Number.isSafeInteger(projectId)||projectId<1||!Number.isSafeInteger(page)||page<1||page>1_000_000||
    !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)
    throw new ApiError(400,'INVALID_PAGE_QUERY','Укажите проект, страницу и размер 1–100');
  return {projectId,page,pageSize,offset:(page-1)*pageSize};
}

export async function listDocumentPage(req:Request,res:Response):Promise<void>{
  const {projectId,page,pageSize,offset}=pageQuery(req);
  const total=await Document.count({where:{projectId}});
  const docs=await Document.findAll({where:{projectId},order:[['createdAt','DESC'],['id','DESC']],limit:pageSize,offset});
  const latestIds=docs.length?await sequelize.query<{id:number|null}>(`
    SELECT (SELECT v.id FROM document_versions v WHERE v.document_id=d.id
      ORDER BY v.version_number DESC,v.id DESC LIMIT 1) AS id
    FROM documents d WHERE d.id IN (:ids)`,{type:QueryTypes.SELECT,replacements:{ids:docs.map(d=>d.id)}}):[];
  const latest=await DocumentVersion.findAll({where:{id:{[Op.in]:latestIds.flatMap(v=>v.id===null?[]:[v.id])}},
    attributes:['id','documentId','versionNumber','filename','fileSize','mimeType','changeComment','createdAt'],
    include:[{model:DocumentReview,as:'review',attributes:['revisionLabel','status']}]});
  const byDoc=new Map(latest.map(v=>[v.documentId,v]));
  res.json({page,pageSize,total,rows:docs.map(d=>({...d.toJSON(),latestVersion:byDoc.get(d.id)??null}))});
}

const filterSchema=z.object({status:z.enum(['all','draft','in_review','returned','approved']).default('all'),
  overdue:z.enum(['0','1']).default('0'),mine:z.enum(['0','1']).default('0')});
interface Summary { total:number; ids:string; documents:number; inReview:number; correctionActive:number; approved:number; overdue:number }

export async function controlBoardPage(req:Request,res:Response):Promise<void>{
  const {projectId,page,pageSize,offset}=pageQuery(req);
  const now=new Date(),today=String(req.query.date??now.toISOString().slice(0,10));
  const filter=filterSchema.safeParse({status:req.query.status,overdue:req.query.overdue,mine:req.query.mine});
  if(!filter.success||!z.iso.date().safeParse(today).success)throw new ApiError(400,'INVALID_BOARD_QUERY','Проверьте фильтры и календарную дату');
  if(!await Project.findByPk(projectId))throw new ApiError(404,'NOT_FOUND','Проект не найден');
  const data=filter.data;
  // Compute global metrics and filtered IDs inside SQLite; only hydrate full rows for the requested page.
  const [summary]=await sequelize.query<Summary>(`
    WITH latest AS MATERIALIZED (
      SELECT d.id,d.name,d.created_by,
        (SELECT v.id FROM document_versions v WHERE v.document_id=d.id ORDER BY v.version_number DESC,v.id DESC LIMIT 1) AS version_id
      FROM documents d WHERE d.project_id=:projectId
    ), base AS MATERIALIZED (
      SELECT l.*,COALESCE(r.status,'draft') AS status,r.due_date,
        COALESCE(r.executor_ids,'[]') AS executors,COALESCE(r.reviewer_ids,'[]') AS reviewers,COALESCE(r.decisions,'[]') AS decisions,
        CASE WHEN COALESCE(r.status,'draft')='draft' THEN
          (SELECT r2.version_id FROM document_versions v2 JOIN document_reviews r2 ON r2.version_id=v2.id
           WHERE v2.document_id=l.id AND v2.id<>l.version_id AND r2.status<>'draft'
           ORDER BY v2.version_number DESC,v2.id DESC LIMIT 1)
          WHEN r.status='returned' THEN l.version_id ELSE NULL END AS correction_review_id
      FROM latest l LEFT JOIN document_reviews r ON r.version_id=l.version_id
    ), flags AS MATERIALIZED (
      SELECT b.*,CASE WHEN b.status<>'approved' AND b.due_date IS NOT NULL AND b.due_date < :today THEN 1 ELSE 0 END AS overdue,
        CASE WHEN EXISTS(SELECT 1 FROM document_reviews cr,json_each(cr.decisions) dec
          WHERE cr.version_id=b.correction_review_id AND cr.status='returned'
          AND json_extract(dec.value,'$.decision')='returned' AND julianday(json_extract(dec.value,'$.decidedAt')) IS NOT NULL)
          THEN 1 ELSE 0 END AS correction_active
      FROM base b
    ), filtered AS MATERIALIZED (
      SELECT f.id,f.name FROM flags f
      WHERE (:status = 'all' OR f.status=:status) AND (:overdue = 0 OR f.overdue=1)
      AND (:mine = 0 OR
        (f.status='in_review' AND EXISTS(SELECT 1 FROM json_each(f.reviewers) p WHERE CAST(p.value AS INTEGER)=:userId)
         AND NOT EXISTS(SELECT 1 FROM json_each(f.decisions) dec WHERE CAST(json_extract(dec.value,'$.reviewerId') AS INTEGER)=:userId))
        OR (f.status IN ('draft','returned') AND
           (EXISTS(SELECT 1 FROM json_each(f.executors) p WHERE CAST(p.value AS INTEGER)=:userId)
            OR (json_array_length(f.executors)=0 AND f.created_by=:userId)))
        OR EXISTS(SELECT 1 FROM document_versions v JOIN document_annotations a ON a.version_id=v.id
          LEFT JOIN document_remarks rr ON rr.annotation_id=a.id WHERE v.document_id=f.id AND
          ((rr.annotation_id IS NULL AND a.author_id=:userId)
            OR (rr.status='open' AND rr.assignee_id=:userId)
            OR (rr.status='awaiting_verification' AND a.author_id=:userId))))
    )
    SELECT (SELECT count(*) FROM filtered) AS total,
      (SELECT json_group_array(id) FROM (SELECT id FROM filtered ORDER BY name,id LIMIT :pageSize OFFSET :offset)) AS ids,
      count(*) AS documents,COALESCE(sum(status='in_review'),0) AS inReview,
      COALESCE(sum(correction_active),0) AS correctionActive,COALESCE(sum(status='approved'),0) AS approved,
      COALESCE(sum(overdue),0) AS overdue FROM flags
    `,{type:QueryTypes.SELECT,replacements:{projectId,today,status:data.status,overdue:Number(data.overdue),mine:Number(data.mine),
      userId:req.user!.id,pageSize,offset}});
  const ids:number[]=JSON.parse(summary.ids);
  const docs=ids.length?await Document.findAll({where:{projectId,id:{[Op.in]:ids}},order:[['name','ASC'],['id','ASC']]}):[];
  const rows=await buildControlRows(docs,now,today);
  res.json({asOf:now.toISOString(),date:today,page,pageSize,total:summary.total,rows,metrics:{
    documents:summary.documents,inReview:summary.inReview,correctionActive:summary.correctionActive,approved:summary.approved,overdue:summary.overdue}});
}
