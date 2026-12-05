import { Request, Response } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { Document, DocumentVersion } from '../models/Document';
import { DocumentReview } from '../models/DocumentReview';
import { DocumentReviewTiming } from '../models/DocumentReviewTiming';
import { DocumentAnnotation } from '../models/DocumentAnnotation';
import { DocumentRemark } from '../models/DocumentRemark';
import { Project } from '../models/Project';
import { User } from '../models/User';
import { ApiError } from '../errors/ApiError';

type Action = { kind:'review'|'develop'|'assign_revision'|'assign_remark'|'correct_remark'|'verify_remark'; userId:number|null; count:number };
function toTime(value:Date|string|undefined|null):number|null {
  if(!value) return null;
  const timestamp=new Date(value).getTime();
  return Number.isFinite(timestamp)?timestamp:null;
}
function elapsed(start:number|null,end:number|null):number|null {
  return start!==null&&end!==null&&end>=start?end-start:null;
}
function finalDecision(review?:DocumentReview):number|null {
  if(!review||!['approved','returned'].includes(review.status)) return null;
  const dates=review.decisions.filter(d=>d.decision===review.status).map(d=>toTime(d.decidedAt)).filter((d):d is number=>d!==null);
  return dates.length?Math.max(...dates):null;
}

export async function controlBoard(req:Request,res:Response):Promise<void>{
  const projectId=Number(req.query.projectId);
  const now=new Date();
  const today=String(req.query.date??now.toISOString().slice(0,10));
  if(!Number.isSafeInteger(projectId)||projectId<=0||!z.iso.date().safeParse(today).success)
    throw new ApiError(400,'INVALID_BOARD_QUERY','Укажите проект и календарную дату');
  if(!await Project.findByPk(projectId)) throw new ApiError(404,'NOT_FOUND','Проект не найден');
  const docs=await Document.findAll({where:{projectId},order:[['name','ASC'],['id','ASC']]});
  const rows=await buildControlRows(docs,now,today);
  res.json({asOf:now.toISOString(),date:today,rows});
}

export async function buildControlRows(docs:Document[],now:Date,today:string){
  const versions=await DocumentVersion.findAll({where:{documentId:{[Op.in]:docs.map(d=>d.id)}},attributes:['id','documentId','versionNumber','createdAt'],order:[['versionNumber','DESC'],['id','DESC']]});
  const versionIds=versions.map(v=>v.id);
  const reviews=await DocumentReview.findAll({where:{versionId:{[Op.in]:versionIds}}});
  const timings=await DocumentReviewTiming.findAll({where:{versionId:{[Op.in]:versionIds}}});
  const marks=await DocumentAnnotation.findAll({where:{versionId:{[Op.in]:versionIds}},attributes:['id','versionId','authorId']});
  const remarks=await DocumentRemark.findAll({where:{annotationId:{[Op.in]:marks.map(m=>m.id)}},attributes:['annotationId','assigneeId','status']});
  const users=await User.findAll({attributes:['id','username','isActive']});
  const reviewBy=new Map(reviews.map(r=>[r.versionId,r]));
  const timingBy=new Map(timings.map(t=>[t.versionId,toTime(t.startedAt)]));
  const remarkBy=new Map(remarks.map(r=>[r.annotationId,r]));
  const userBy=new Map(users.map(u=>[u.id,u]));
  const versionsBy=new Map<number,DocumentVersion[]>();
  for(const version of versions){
    const list=versionsBy.get(version.documentId)||[];
    list.push(version);versionsBy.set(version.documentId,list);
  }
  const marksBy=new Map<number,DocumentAnnotation[]>();
  for(const mark of marks){
    const list=marksBy.get(mark.versionId)||[];
    list.push(mark);marksBy.set(mark.versionId,list);
  }
  const rows=docs.map(doc=>{
    const docVersions=versionsBy.get(doc.id)||[];
    const latest=docVersions[0];
    const review=latest?reviewBy.get(latest.id):undefined;
    const status=review?.status??'draft';
    const dueDate=review?.dueDate??null;
    const executorIds=review?.executorIds??[];
    const reviewers=review?.reviewerIds??[];
    const decided=new Set(review?.decisions.map(d=>d.reviewerId)??[]);
    const pendingReviewers=status==='in_review'?reviewers.filter(id=>!decided.has(id)):[];
    const reviewStart=latest?timingBy.get(latest.id)??null:null;
    const reviewEnd=finalDecision(review);
    const reviewElapsed=status==='draft'?null:elapsed(reviewStart,status==='in_review'?now.getTime():reviewEnd);
    // A return remains in effect through subsequent draft uploads until the next actual review begins.
    const previousReview=docVersions.slice(1).map(v=>reviewBy.get(v.id)).find(r=>r&&r.status!=='draft');
    const returnStart=status==='returned'?reviewEnd:previousReview?.status==='returned'?finalDecision(previousReview):null;
    const correctionEnd=status==='returned'||status==='draft'?now.getTime():reviewStart;
    const correctionElapsed=elapsed(returnStart,correctionEnd);
    const stageStart=status==='in_review'?reviewStart:status==='returned'||status==='approved'?reviewEnd:
      toTime(latest?.createdAt??doc.createdAt);
    const actions:Action[]=[];
    function add(kind:Action['kind'],userId:number|null){
      const action=actions.find(a=>a.kind===kind&&a.userId===userId);
      if(action)action.count++;
      else actions.push({kind,userId,count:1});
    }
    if(status==='in_review') pendingReviewers.forEach(id=>add('review',id));
    else if(status==='draft'||status==='returned'){
      if(executorIds.length)executorIds.forEach(id=>add('develop',id));
      else add('assign_revision',doc.createdBy??null);
    }
    let open=0,awaiting=0,closed=0;
    for(const v of docVersions)for(const mark of marksBy.get(v.id)||[]){
      const remark=remarkBy.get(mark.id);
      if(remark?.status==='closed'){closed++;continue;}
      if(remark?.status==='awaiting_verification'){awaiting++;add('verify_remark',mark.authorId);continue;}
      open++;
      if(remark)add('correct_remark',remark.assigneeId);
      else add('assign_remark',mark.authorId);
    }
    return {documentId:doc.id,name:doc.name,versionId:latest?.id??null,versionNumber:latest?.versionNumber??null,
      revisionLabel:review?.revisionLabel??null,status,dueDate,overdue:status!=='approved'&&dueDate!==null&&dueDate<today,
      stageStartedAt:stageStart===null?null:new Date(stageStart).toISOString(),
      stageElapsedMs:elapsed(stageStart,now.getTime()),reviewElapsedMs:reviewElapsed,correctionElapsedMs:correctionElapsed,
      correctionActive:returnStart!==null&&(status==='returned'||status==='draft'),
      executorIds,reviewerIds:reviewers,pendingReviewerIds:pendingReviewers,remarks:{open,awaiting,closed},
      actions:actions.map(a=>({...a,userName:a.userId===null?null:userBy.get(a.userId)?.username??null,
        active:a.userId===null?null:userBy.get(a.userId)?.isActive??false}))};
  });
  return rows;
}
