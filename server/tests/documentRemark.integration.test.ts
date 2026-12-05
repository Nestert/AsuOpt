import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import fs from 'fs/promises';
import path from 'path';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { User } from '../src/models/User';
import { Document, DocumentVersion } from '../src/models/Document';
import { DocumentAnnotation } from '../src/models/DocumentAnnotation';
import documentRoutes from '../src/routes/documentRoutes';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { getJwtSecret } from '../src/config/env';

const app = express();
app.use(express.json());
app.use('/api/documents',documentRoutes);
app.use(notFoundHandler);
app.use(errorHandler);
const auth = (user:User) => 'Bearer '+jwt.sign({id:user.id},getJwtSecret());

describe('Remark resolution across revisions',()=>{
  it('preserves two independent remarks and their original evidence through assignment, correction, closure and reopening',async()=>{
    const owner=await User.create({username:'remark-owner',email:'remark-owner@example.test',password:'test-password',role:'user',isActive:true});
    const reviewer=await User.create({username:'remark-reviewer',email:'remark-reviewer@example.test',password:'test-password',role:'user',isActive:true});
    const executor=await User.create({username:'remark-executor',email:'remark-executor@example.test',password:'test-password',role:'user',isActive:true});
    // Each Jest worker has its own in-memory DB but shares the upload directory.
    const doc=await Document.create({id:100001,projectId:1,name:'Synthetic revision register',createdBy:owner.id});
    const base=await DocumentVersion.create({documentId:doc.id,versionNumber:1,filename:'drawing.pdf',storagePath:'',uploadedBy:owner.id});
    const dir=path.resolve(__dirname,'../uploads/documents',String(doc.id));
    await fs.mkdir(dir,{recursive:true});
    const oldFile=path.join(dir,'synthetic-original.pdf'),newFile=path.join(dir,'synthetic-corrected.pdf');
    try{
      execFileSync('python3',['-c','import fitz,sys; d=fitz.open(); p=d.new_page(); p.insert_text((50,50),"XT-001"); d.save(sys.argv[1]); d.close(); d=fitz.open(); d.new_page(); p=d.new_page(); p.insert_text((50,50),"XT-002"); d.save(sys.argv[2])',oldFile,newFile]);
      const hash=async (file:string)=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
      const oldHash=await hash(oldFile),newHash=await hash(newFile);
      await base.update({storagePath:path.relative(path.resolve(__dirname,'..'),oldFile)});
      const api='/api/documents/'+doc.id;
      const v=api+'/versions/'+base.id;
      await request(app).put(v+'/review').set('Authorization',auth(owner)).send({revisionLabel:'A',dueDate:null,executorIds:[executor.id],reviewerIds:[reviewer.id],status:'in_review'}).expect(200);
      const draw={shape:'rectangle',points:[{x:.1,y:.2},{x:.2,y:.3}],comment:'Correct terminal label'};
      const first=await request(app).post(v+'/pages/1/annotations').set('Authorization',auth(reviewer)).send(draw).expect(201);
      const second=await request(app).post(v+'/pages/1/annotations').set('Authorization',auth(reviewer)).send({...draw,comment:'Check conductor'}).expect(201);
      const endpoint=api+'/remarks/'+first.body.id;
      const list=()=>request(app).get(api+'/remarks').set('Authorization',auth(owner)).expect(200);
      const initial=await list();
      expect(initial.body.rows).toHaveLength(2);
      expect(initial.body.rows.every(r=>r.remark===null)).toBe(true);
      await request(app).put(endpoint+'/assignee').set('Authorization',auth(reviewer)).send({assigneeId:executor.id}).expect(200);
      await request(app).put(api+'/remarks/'+second.body.id+'/assignee').set('Authorization',auth(owner)).send({assigneeId:executor.id}).expect(200);
      await request(app).post(v+'/review/decision').set('Authorization',auth(reviewer)).send({decision:'returned',comment:'Address remarks'}).expect(200);
      const next=await DocumentVersion.create({documentId:doc.id,versionNumber:2,filename:'corrected.pdf',storagePath:path.relative(path.resolve(__dirname,'..'),newFile),uploadedBy:executor.id});
      // A new revision alone does not close any existing remark.
      expect((await list()).body.rows.every(r=>r.remark.status==='open')).toBe(true);
      const proposed={versionId:next.id,page:2,comment:'Moved to sheet 2 and corrected tag'};
      const pending=await request(app).post(endpoint+'/correction').set('Authorization',auth(executor)).send(proposed).expect(200);
      expect(pending.body.status).toBe('awaiting_verification');
      expect(pending.body.correctionPage).toBe(2);
      const closed=await request(app).post(endpoint+'/verify').set('Authorization',auth(reviewer)).send({decision:'closed',comment:'Confirmed on sheet 2'}).expect(200);
      expect(closed.body.status).toBe('closed');
      const persisted=await list();
      expect(persisted.body.rows.map(r=>r.remark.status)).toEqual(['closed','open']);
      expect(persisted.body.rows[0].points).toEqual(draw.points);
      expect(persisted.body.rows[0].versionId).toBe(base.id);
      expect(persisted.body.rows[0].remark.history.map(e=>e.action)).toEqual(['assigned','correction_proposed','closed']);
      const reopened=await request(app).post(endpoint+'/verify').set('Authorization',auth(reviewer)).send({decision:'reopened',comment:'Additional discrepancy found'}).expect(200);
      expect(reopened.body.status).toBe('open');
      expect(reopened.body.history).toHaveLength(4);
      expect(reopened.body.history[1]).toMatchObject({correctionVersionId:next.id,correctionPage:2});
      const original=await DocumentAnnotation.findByPk(first.body.id);
      expect(original?.comment).toBe(draw.comment);
      expect(await hash(oldFile)).toBe(oldHash);expect(await hash(newFile)).toBe(newHash);
    }finally{await fs.rm(oldFile,{force:true});await fs.rm(newFile,{force:true});}
  });
});
