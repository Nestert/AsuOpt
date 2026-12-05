import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User';
import { Project } from '../src/models/Project';
import { Document, DocumentVersion } from '../src/models/Document';
import { DocumentReview } from '../src/models/DocumentReview';
import { DocumentReviewTiming } from '../src/models/DocumentReviewTiming';
import { DocumentAnnotation } from '../src/models/DocumentAnnotation';
import { DocumentRemark } from '../src/models/DocumentRemark';
import documentRoutes from '../src/routes/documentRoutes';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { getJwtSecret } from '../src/config/env';

const app=express();
app.use(express.json());
app.use('/api/documents',documentRoutes);
app.use(notFoundHandler);
app.use(errorHandler);
const auth=(user:User)=>'Bearer '+jwt.sign({id:user.id},getJwtSecret());

describe('Document control board',()=>{
  it('shows current revisions, actual pending decisions, overdue dates, remark owners and known/unknown timing without counting work hours',async()=>{
    const owner=await User.create({username:'board-owner',email:'board-owner@example.test',password:'test-password',role:'user',isActive:true});
    const first=await User.create({username:'board-first',email:'board-first@example.test',password:'test-password',role:'user',isActive:true});
    const second=await User.create({username:'board-second',email:'board-second@example.test',password:'test-password',role:'user',isActive:true});
    const other=await Project.create({name:'Other synthetic project',code:'BOARD-OTHER',status:'active'});
    const make=async(name:string,projectId=1)=>{
      const doc=await Document.create({projectId,name,createdBy:owner.id});
      const version=await DocumentVersion.create({documentId:doc.id,versionNumber:1,filename:'synthetic.pdf',storagePath:'',uploadedBy:owner.id});
      return {doc,version};
    };
    const a=await make('Review in progress');
    const rev='/api/documents/'+a.doc.id+'/versions/'+a.version.id+'/review';
    const payload={revisionLabel:'A',dueDate:'2000-01-01',executorIds:[owner.id],reviewerIds:[first.id,second.id],status:'in_review'};
    await request(app).put(rev).set('Authorization',auth(owner)).send(payload).expect(200);
    const timing=await DocumentReviewTiming.findByPk(a.version.id);
    expect(timing?.startedAt).toBeInstanceOf(Date);
    const start=new Date(Date.now()-3_600_000);
    await timing!.update({startedAt:start});
    await request(app).post(rev+'/decision').set('Authorization',auth(first)).send({decision:'approved',comment:'Checked'}).expect(200);
    expect((await DocumentReviewTiming.findByPk(a.version.id))?.startedAt.getTime()).toBe(start.getTime());
    const mark=await DocumentAnnotation.create({versionId:a.version.id,page:1,shape:'rectangle',points:[{x:.1,y:.1},{x:.2,y:.2}],comment:'Synthetic correction',authorId:first.id});
    await DocumentRemark.create({annotationId:mark.id,assigneeId:owner.id,status:'open',history:[]});
    const otherMark=await DocumentAnnotation.create({versionId:a.version.id,page:1,shape:'stroke',points:[{x:.2,y:.2},{x:.3,y:.3}],comment:'Synthetic unassigned',authorId:second.id});
    expect(otherMark.id).toBeGreaterThan(0);
    const b=await make('Returned then replaced');
    const returnedAt=new Date(Date.now()-7_200_000).toISOString();
    await DocumentReview.create({versionId:b.version.id,revisionLabel:'A',dueDate:'2000-01-01',executorIds:[owner.id],reviewerIds:[first.id],status:'returned',
      decisions:[{reviewerId:first.id,decision:'returned',comment:'Repair',decidedAt:returnedAt}]});
    const next=await DocumentVersion.create({documentId:b.doc.id,versionNumber:2,filename:'synthetic-new.pdf',storagePath:'',uploadedBy:owner.id});
    const legacy=await make('Legacy review');
    await DocumentReview.create({versionId:legacy.version.id,revisionLabel:'X',dueDate:'2099-01-01',executorIds:[owner.id],reviewerIds:[first.id],status:'in_review',decisions:[]});
    const done=await make('Approved');
    await DocumentReview.create({versionId:done.version.id,revisionLabel:'A',dueDate:'2000-01-01',executorIds:[owner.id],reviewerIds:[first.id],status:'approved',
      decisions:[{reviewerId:first.id,decision:'approved',comment:'OK',decidedAt:returnedAt}]});
    await make('Other project only',other.id);
    const board=await request(app).get('/api/documents/control-board?projectId=1&date=2026-12-05').set('Authorization',auth(owner)).expect(200);
    const rows=board.body.rows;
    expect(rows).toHaveLength(4);
    const current=rows.find(r=>r.documentId===a.doc.id);
    expect(current.overdue).toBe(true);
    expect(current.pendingReviewerIds).toEqual([second.id]);
    expect(current.actions).toEqual(expect.arrayContaining([
      expect.objectContaining({kind:'review',userId:second.id}),
      expect.objectContaining({kind:'correct_remark',userId:owner.id}),
      expect.objectContaining({kind:'assign_remark',userId:second.id})
    ]));
    expect(current.actions.some(a=>a.kind==='review'&&a.userId===first.id)).toBe(false);
    expect(current.remarks).toEqual({open:2,awaiting:0,closed:0});
    expect(current.reviewElapsedMs).toBeGreaterThanOrEqual(3_600_000);
    expect(current.reviewElapsedMs).toBeLessThan(3_700_000);
    const draft=rows.find(r=>r.documentId===b.doc.id);
    expect(draft.versionId).toBe(next.id);
    expect(draft.status).toBe('draft');
    expect(draft.correctionElapsedMs).toBeGreaterThanOrEqual(7_200_000);
    expect(draft.correctionActive).toBe(true);
    expect(draft.overdue).toBe(false);
    expect(draft.actions).toEqual([expect.objectContaining({kind:'assign_revision',userId:owner.id})]);
    const unknown=rows.find(r=>r.documentId===legacy.doc.id);
    expect(unknown.reviewElapsedMs).toBeNull();
    expect(unknown.stageElapsedMs).toBeNull();
    const approved=rows.find(r=>r.documentId===done.doc.id);
    expect(approved.overdue).toBe(false);
    expect(approved.actions).toEqual([]);
    // Compare page/filter semantics against the legacy complete result.
    const paged=(query:string,actor=owner)=>request(app).get('/api/documents/control-board-page?projectId=1&date=2026-12-05&pageSize=2'+query).set('Authorization',auth(actor)).expect(200);
    const firstPage=await paged('&page=1');const secondPage=await paged('&page=2');
    expect(firstPage.body.total).toBe(rows.length);
    expect([...firstPage.body.rows,...secondPage.body.rows].map(r=>r.documentId)).toEqual(rows.map(r=>r.documentId));
    for(const row of [...firstPage.body.rows,...secondPage.body.rows]){
      const old=rows.find(r=>r.documentId===row.documentId);
      expect(row).toMatchObject({status:old.status,dueDate:old.dueDate,overdue:old.overdue,actions:old.actions,
        remarks:old.remarks,correctionActive:old.correctionActive,pendingReviewerIds:old.pendingReviewerIds});
    }
    expect(firstPage.body.metrics).toEqual({documents:rows.length,inReview:rows.filter(r=>r.status==='in_review').length,
      correctionActive:rows.filter(r=>r.correctionActive).length,approved:rows.filter(r=>r.status==='approved').length,overdue:rows.filter(r=>r.overdue).length});
    const onlyLate=await paged('&overdue=1');
    expect(onlyLate.body.rows.map(r=>r.documentId)).toEqual(rows.filter(r=>r.overdue).map(r=>r.documentId));
    expect(onlyLate.body.metrics).toEqual(firstPage.body.metrics);
    const mine=await paged('&mine=1',second);
    expect(mine.body.rows.map(r=>r.documentId)).toEqual(rows.filter(r=>r.actions.some(a=>a.userId===second.id)).map(r=>r.documentId));
    const filtered=await paged('&status=draft');
    expect(filtered.body.rows.map(r=>r.documentId)).toEqual(rows.filter(r=>r.status==='draft').map(r=>r.documentId));
    const legacyRegistry=await request(app).get('/api/documents?projectId=1').set('Authorization',auth(owner)).expect(200);
    const registry=(page:number)=>request(app).get('/api/documents/page?projectId=1&pageSize=2&page='+page).set('Authorization',auth(owner)).expect(200);
    const reg1=await registry(1),reg2=await registry(2);
    expect(reg1.body.total).toBe(4);
    const latest=[...reg1.body.rows,...reg2.body.rows];
    expect(new Set(latest.map(r=>r.id))).toEqual(new Set(legacyRegistry.body.map(r=>r.id)));
    for(const row of latest){
      const old=legacyRegistry.body.find(r=>r.id===row.id);
      expect(row.latestVersion.id).toBe(old.latestVersion.id);
      expect(row.versions).toBeUndefined();
      if(old.latestVersion.review)expect(row.latestVersion.review.status).toBe(old.latestVersion.review.status);
    }

  });
});
