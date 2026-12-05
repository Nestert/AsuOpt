import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { User } from '../src/models/User';
import { Document, DocumentVersion } from '../src/models/Document';
import documentRoutes from '../src/routes/documentRoutes';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { getJwtSecret } from '../src/config/env';

const app = express();
app.use(express.json());
app.use('/api/documents', documentRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

describe('Document revision workflow', () => {
  let owner: User, first: User, second: User, doc: Document, version: DocumentVersion;
  const auth = (user: User) => 'Bearer ' + jwt.sign({id: user.id}, getJwtSecret());
  const endpoint = () => `/api/documents/${doc.id}/versions/${version.id}`;
  beforeAll(async () => {
    owner = await User.create({username:'review-owner', email:'review-owner@example.test',password:'test-password',role:'user',isActive:true});
    first = await User.create({username:'review-one',email:'review-one@example.test',password:'test-password',role:'user',isActive:true});
    second = await User.create({username:'review-two',email:'review-two@example.test',password:'test-password',role:'user',isActive:true});
  });
  beforeEach(async () => {
    doc = await Document.create({projectId:1,name:'Synthetic drawing',createdBy:owner.id});
    version = await DocumentVersion.create({documentId:doc.id,versionNumber:1,filename:'drawing.pdf',storagePath:'',uploadedBy:owner.id});
  });
  it('assigns multiple reviewers and preserves decisions until everyone approves', async () => {
    const data = {revisionLabel:'A',dueDate:'2027-01-01',executorIds:[owner.id],reviewerIds:[first.id,second.id],status:'in_review'};
    const created = await request(app).put(endpoint()+'/review').set('Authorization',auth(owner)).send(data);
    expect(created.status).toBe(200);
    const one = await request(app).post(endpoint()+'/review/decision').set('Authorization',auth(first)).send({decision:'approved',comment:''});
    expect(one.status).toBe(200);
    expect(one.body.status).toBe('in_review');
    const two = await request(app).post(endpoint()+'/review/decision').set('Authorization',auth(second)).send({decision:'approved',comment:'Checked'});
    expect(two.status).toBe(200);
    expect(two.body.status).toBe('approved');
    expect(two.body.decisions.map(d=>d.reviewerId)).toEqual([first.id,second.id]);
    const persisted = await request(app).get(endpoint()+'/review').set('Authorization',auth(owner));
    expect(persisted.body.decisions).toHaveLength(2);
  });
  it('preserves simultaneous approval decisions from two reviewers', async () => {
    await request(app).put(endpoint()+'/review').set('Authorization',auth(owner)).send({revisionLabel:'A',dueDate:null,executorIds:[owner.id],reviewerIds:[first.id,second.id],status:'in_review'}).expect(200);
    const responses = await Promise.all([first, second].map(user => request(app).post(endpoint()+'/review/decision').set('Authorization',auth(user)).send({decision:'approved',comment:'Checked'})));
    expect(responses.map(r=>r.status)).toEqual([200,200]);
    const persisted = await request(app).get(endpoint()+'/review').set('Authorization',auth(owner)).expect(200);
    expect(persisted.body.status).toBe('approved');
    expect(persisted.body.decisions.map(d=>d.reviewerId).sort()).toEqual([first.id,second.id].sort());
  });
  it('keeps returned revision linked to its original version and starts next revision separately', async () => {
    await request(app).put(endpoint()+'/review').set('Authorization',auth(owner)).send({revisionLabel:'A',dueDate:null,executorIds:[owner.id],reviewerIds:[first.id],status:'in_review'}).expect(200);
    const returned = await request(app).post(endpoint()+'/review/decision').set('Authorization',auth(first)).send({decision:'returned',comment:'Correct label'});
    expect(returned.body.status).toBe('returned');
    const next = await DocumentVersion.create({documentId:doc.id,versionNumber:2,filename:'drawing.pdf',storagePath:'',uploadedBy:owner.id});
    const fresh = await request(app).get(`/api/documents/${doc.id}/versions/${next.id}/review`).set('Authorization',auth(owner));
    expect(fresh.body.status).toBe('draft');
    expect(fresh.body.decisions).toEqual([]);
  });
  it('renders larger bounded previews of synthetic engineering sheets while preserving source bytes', async () => {
    const directory = path.resolve(__dirname,'../uploads/documents',String(doc.id));
    await fs.mkdir(directory,{recursive:true});
    const file = path.join(directory,'synthetic-large.pdf');
    try {
      execFileSync('python3',['-c','import fitz,sys; d=fitz.open(); p=d.new_page(width=3370,height=2384); p.insert_text((100,100),"XT-001",fontsize=7.1); p=d.new_page(width=3370,height=2384); p.set_rotation(90); d.save(sys.argv[1])',file]);
      await version.update({storagePath:path.relative(path.resolve(__dirname,'..'),file)});
      const before = createHash('sha256').update(await fs.readFile(file)).digest('hex');
      const get = (page: number, zoom: number) => request(app).get(endpoint()+'/pages/'+page+'?zoom='+zoom).set('Authorization',auth(first));
      const normal = await get(1,100).expect(200);
      const zoomed = await get(1,300).expect(200);
      const rotated = await get(2,300).expect(200);
      const dimensions = (b: Buffer) => [b.readUInt32BE(16),b.readUInt32BE(20)];
      expect(dimensions(normal.body)[0]).toBe(2200);
      const [w,h] = dimensions(zoomed.body);
      expect(w).toBeGreaterThan(4400);
      expect(w*h).toBeLessThanOrEqual(24_020_000);
      expect(dimensions(rotated.body)).toEqual([h,w]);
      expect(zoomed.headers['x-pdf-pages']).toBe('2');
      await get(1,999).expect(400);
      expect(createHash('sha256').update(await fs.readFile(file)).digest('hex')).toBe(before);
    } finally { await fs.rm(directory,{recursive:true,force:true}); }
  });
  it('stores page graphics without changing the original synthetic PDF', async () => {
    const directory = path.resolve(__dirname,'../uploads/documents',String(doc.id));
    await fs.mkdir(directory,{recursive:true});
    const file = path.join(directory,'synthetic.pdf');
    try {
      execFileSync('python3',['-c','import fitz,sys; d=fitz.open(); p=d.new_page(width=300,height=500); p.insert_text((40,40),"Synthetic A"); d.new_page(width=500,height=300); d.save(sys.argv[1])',file]);
      await version.update({storagePath:path.relative(path.resolve(__dirname,'..'),file)});
      const before = createHash('sha256').update(await fs.readFile(file)).digest('hex');
      await request(app).put(endpoint()+'/review').set('Authorization',auth(owner)).send({revisionLabel:'B',dueDate:null,executorIds:[owner.id],reviewerIds:[first.id],status:'in_review'}).expect(200);
      const preview = await request(app).get(endpoint()+'/pages/1').set('Authorization',auth(first)).expect(200);
      expect(preview.headers['content-type']).toContain('image/png');
      expect(preview.headers['x-pdf-pages']).toBe('2');
      const body = {shape:'rectangle',points:[{x:0.1,y:0.2},{x:0.4,y:0.5}],comment:'Check terminal tag'};
      const annotation = await request(app).post(endpoint()+'/pages/1/annotations').set('Authorization',auth(first)).send(body).expect(201);
      expect(annotation.body.authorId).toBe(first.id);
      const list = await request(app).get(endpoint()+'/pages/1/annotations').set('Authorization',auth(owner)).expect(200);
      expect(list.body[0].points).toEqual(body.points);
      const other = await request(app).get(endpoint()+'/pages/2/annotations').set('Authorization',auth(owner)).expect(200);
      expect(other.body).toEqual([]);
      expect(createHash('sha256').update(await fs.readFile(file)).digest('hex')).toBe(before);
    } finally { await fs.rm(directory,{recursive:true,force:true}); }
  });
});
