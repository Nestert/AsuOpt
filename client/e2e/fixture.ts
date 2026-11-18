import { documentsFixture, multipartFields } from './documents-fixture';
import { importsFixture } from './imports-fixture';
import { test as base, expect } from '@playwright/test';
import type { DeviceDTO, DeviceDetail, BatchInput, SignalDefinitionDTO } from '../../server/src/contracts/devices';
const timestamp = '2026-09-30T10:00:00.000Z';
const user = { id: 1, username: 'Инженер', email: 'engineer@example.test', role: 'user', isActive: true, createdAt: timestamp, updatedAt: timestamp };
const defaultProjects = [{ id: 1, name: 'Контрольный набор 10 000', code: 'P1', status: 'active' }, { id: 2, name: 'Независимый проект', code: 'P2', status: 'active' }];
interface State { role: 'user' | 'admin'; requests: Array<{ path: string; method: string; body?: unknown }>; delay: boolean; delayed: boolean; release?: () => void; errors: string[] }
export const test = base.extend<{ state: State }>({
  state: [async ({ page }, use) => {
    const projects = defaultProjects.map((project) => ({ ...project, role: 'owner' as const, description: 'Проект с настройками и документами', settings: '{"units":"мА"}', createdBy: 1, createdAt: timestamp, updatedAt: timestamp, deviceCount: project.id === 1 ? 10000 : 2, documentCount: 1 }));
    const documentResponse=documentsFixture();
    const importResponse=importsFixture();
    const state: State = { role: 'user', requests: [], delay: false, delayed: false, errors: [] };
    const catalog: SignalDefinitionDTO[] = Array.from({ length: 201 }, (_, index) => ({ id: index + 1, name: index === 0 ? 'Давление' : index === 1 ? 'Готовность' : `Сигнал ${index + 1}`, type: index === 1 ? 'DI' : 'AI', category: 'Датчик', description: 'Контрольный справочник сигналов', connectionType: null, voltage: null, totalCount: index === 0 ? 10002 : 0 }));
    const signalList = (url: URL, projectId?: number) => {
      const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 50), q = url.searchParams.get('q'), type = url.searchParams.get('type');
      const rows = catalog.filter((item) => (projectId === undefined || item.id === 1) && (!q || item.name.includes(q) || item.category?.includes(q)) && (!type || item.type === type)).map((item) => ({ ...item, totalCount: projectId === undefined ? item.totalCount : projectId === 1 ? 10000 : 2 }));
      if (url.searchParams.get('order') === 'DESC') rows.reverse();
      return { items: rows.slice(offset, offset + limit), total: rows.length, offset, limit };
    };
    const edited = new Map<string, DeviceDetail>();
    const record = (projectId: number, id: number): DeviceDetail => {
      const key = `${projectId}:${id}`;
      if (edited.has(key)) return edited.get(key)!;
      const device: DeviceDTO = { id, projectId, posDesignation: id === 2 ? '00002-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-УСТРОЙСТВА-ЯЧЕЙКА-001' : String(id).padStart(5, '0'), deviceType: 'Датчик', description: projectId === 1 ? `Датчик давления ${id}` : `Второй проект · ${id}`, dataCategory: 'kip', systemCode: null, createdAt: timestamp, updatedAt: timestamp, signalCounts: { AI: 1, AO: 0, DI: 0, DO: 0 } };
      return { device, kip: { unitArea: 'Участок 1', manufacturer: 'Завод', scale: '0–100', measureUnit: 'кПа', connectionScheme: 'Датчик' }, zra: null, signals: [{ id, deviceId: id, signalId: 1, type: 'AI', name: 'Давление', count: 1 }] };
    };
    const store = (detail: DeviceDetail) => { edited.set(`${detail.device.projectId}:${detail.device.id}`, detail); };
    await page.addInitScript(({ user }) => { localStorage.setItem('token', 'test-token'); localStorage.setItem('user', JSON.stringify(user)); }, { user });
    page.on('pageerror', (error) => state.errors.push(error.message));
    await page.route('**/api/**', async (route) => {
      const req = route.request(); const url = new URL(req.url()); const path = url.pathname; const method = req.method();
      const contentType=req.headers()['content-type']??''; const body = req.postData() ? contentType.includes('multipart/form-data')?multipartFields(req.postData()!,contentType):req.postDataJSON() : undefined; state.requests.push({ path, method, body });
      let result: unknown; let status = 200;
      if (path === '/api/auth/me') result = { ...user, role: state.role };
      else if (path === '/api/auth/logout' && method === 'POST') result = { message: 'Выход выполнен успешно' };
      else if (path === '/api/v2/account') result = { user: { ...user, role: state.role }, preferences: { startSection: 'devices', devicePageSize: 50, updatedAt: null } };
      else if (path === '/api/v2/account/sessions') result = { items: [], total: 0, limit: Number(url.searchParams.get('limit') ?? 10), offset: 0 };
      else if (path === '/api/auth/config') result = { publicRegistration: false };
      else if (path === '/api/documents') result = [{id:5,projectId:1,name:'PDF 0001',description:'Документ с частичным извлечением',createdAt:timestamp,updatedAt:timestamp,latestVersion:{id:9,versionNumber:2,filename:'чертёж.pdf',fileSize:100,createdAt:timestamp}}];
      else if (path === '/api/documents/5/versions') result = [{id:9,documentId:5,versionNumber:2,filename:'чертёж.pdf',fileSize:100,createdAt:timestamp,comparisonId:5,comparisonStatus:'PARTIAL'}];
      else if (path === '/api/documents/5/comparisons/5' || path === '/api/documents/5/versions/9/comparison') result = {id:5,status:'PARTIAL',baseVersion:{versionNumber:1},targetVersion:{versionNumber:2},warnings:['Страница 2: возможно скан. OCR не выполнялся.'],reportText:'Сравнение частичное',reportJson:{pageCount:2,comparedPages:1,partialPages:0,unavailablePages:1,changedPages:1,diffs:[{page:1,status:'compared',changed:true,baseText:'30.09.2026\n24 В\n0001',targetText:'01.10.2026\n25 В\n0001',added:['25 В'],removed:['24 В'],reordered:false},{page:2,status:'unavailable',changed:null,baseText:'Штамп 24 В',targetText:'',added:[],removed:[],reordered:false}]}};
      else if (path === '/api/projects') result = projects;
      else if (path === '/api/v2/projects' && method === 'GET') {
        const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 25), q = url.searchParams.get('q'), status = url.searchParams.get('status');
        const rows = projects.filter((p) => (!q || p.name.includes(q) || p.code.includes(q)) && (!status || p.status === status)); result = {items:rows.slice(offset,offset+limit),total:rows.length,limit,offset};
      } else if (path === '/api/v2/projects' && method === 'POST') {
        result = { id: projects.length + 1, ...body, status:'active',settings:body.settings ? JSON.stringify(body.settings):null, createdBy:1,createdAt:timestamp,updatedAt:timestamp,deviceCount:0,documentCount:0 }; projects.push(result as typeof projects[number]); status=201;
      } else if (/^\/api\/v2\/projects\/\d+$/.test(path)) {
        const project = projects.find((p)=>p.id===Number(path.split('/').pop()))!;
        if (method==='PUT') Object.assign(project,body,{settings:body.settings===undefined?project.settings:JSON.stringify(body.settings),updatedAt:'2026-09-30T10:01:00.000Z'}); result=project;
      } else if (/^\/api\/v2\/projects\/(?:from-template\/\d+|\d+\/copy)$/.test(path)) {
        const sourceId=Number(path.split('/')[4] === 'from-template' ? path.split('/')[5] : path.split('/')[4]); const source=projects.find((p)=>p.id===sourceId)!;
        const project={...source,...body,id:projects.length+1,status:'active',createdAt:timestamp,updatedAt:timestamp}; projects.push(project);
        result={projectId:project.id,operationId:'mock-copy',devices:source.deviceCount,documents:1,versions:2,project}; status=201;
      }
      else if (path === '/api/signals') result = [{ id: 1, name: 'Давление', type: 'AI', category: 'Датчик' }, { id: 2, name: 'Готовность', type: 'DI', category: 'Датчик' }];
      else if (path === '/api/v2/signals' && method === 'GET') result = signalList(url);
      else if (path === '/api/v2/signals' && method === 'POST') { result = { id: 202, ...body, totalCount: 0 }; catalog.push(result as SignalDefinitionDTO); status = 201; }
      else if (/^\/api\/v2\/signals\/\d+$/.test(path)) { const id = Number(path.split('/').pop()); const index = catalog.findIndex((item) => item.id === id);
        if (method === 'GET') result = catalog[index];
        else if (method === 'PUT') { catalog[index] = { ...catalog[index], ...body }; result = catalog[index]; }
        else { catalog.splice(index, 1); status = 204; }
      }
      else {
        const match = path.match(/^\/api\/v2\/projects\/(\d+)\/(.*)$/);
        if (!match) { status = 404; result = { error: { message: 'Unknown fixture path' } }; }
        else {
          const projectId = Number(match[1]); const part = match[2];
          const documents=documentResponse(projectId,part,url,method,body);
          const imported=importResponse(projectId,part,url,method,body);
          if(part==='exports/preview') { const count=body.scope.mode==='selected'?body.scope.deviceIds.length:body.scope.mode==='filter'&&body.scope.filter.q==='absent'?0:projectId===1?10000:2;result={project:{id:projectId,code:`P${projectId}`,name:projects.find(p=>p.id===projectId)?.name},scope:body.scope,devices:count,assignments:count,signalCounts:{AI:count,AO:0,DI:0,DO:0}}; }
          else if(/^io\/instances\/[^/]+\/assignment$/.test(part)) result=null;
          else if(part==='job-notifications') result={items:[],total:0,limit:Number(url.searchParams.get('limit')??25),offset:0,unread:0};
          else if(part==='exports') { await route.fulfill({status:200,headers:{'content-disposition':`attachment; filename="${body.kind}-P${projectId}.${body.format}"`},contentType:body.format==='pdf'?'application/pdf':'application/octet-stream',body:'fixture export bytes'});return; }
          else if(imported){if(imported.contentType){await route.fulfill({status:imported.status,contentType:imported.contentType,body:String(imported.result)});return;}result=imported.result;status=imported.status;}
          else if(documents){if(documents.contentType){await route.fulfill({status:documents.status,contentType:documents.contentType,body:String(documents.result)});return;}result=documents.result;status=documents.status;}
          else if (part === 'signals') result = signalList(url, projectId);
          else if (/^devices\/\d+\/template$/.test(part)) result=null;
          else if (part === 'devices/groups') result = [{ systemCode: null, deviceType: 'Датчик', count: projectId === 1 ? 10000 : 2 }];
          else if (part === 'signals/summary') result = { AI: projectId === 1 ? 10000 : 2, AO: 0, DI: 0, DO: 0 };
          else if (part === 'signals/auto-assign') result = { created: 0, preserved: body.deviceIds.length };
          else if (part === 'devices/batch/preview') {
            const input = body as BatchInput;
            const items = input.deviceIds.map((id) => { const before = structuredClone(record(projectId, id)); const after = structuredClone(before);
              for (const [section, fields] of Object.entries(input.changes)) for (const [field, operation] of Object.entries(fields)) { const op = operation as { operation: string; value?: unknown }; if (op.operation !== 'keep') (after[section as 'device'] as unknown as Record<string, unknown>)[field] = op.operation === 'clear' ? null : op.value; }
              return { before, after, changed: true };
            }); result = { items, total: items.length, affected: items.length, previewToken: 'a'.repeat(64) };
          } else if (part === 'devices/batch/apply') { for (const id of body.deviceIds) { const detail = structuredClone(record(projectId, id)); for (const [field, raw] of Object.entries(body.changes.device ?? {})) { const op = raw as { operation: string; value?: string }; if (op.operation !== 'keep') (detail.device as unknown as Record<string, unknown>)[field] = op.operation === 'clear' ? null : op.value; } store(detail); } result = { updated: body.deviceIds.length }; }
          else if (part === 'devices' && method === 'GET') {
            if (state.delay) { state.delay = false; state.delayed = true; await new Promise<void>((resolve) => { state.release = resolve; }); }
            const total = projectId === 1 ? 10000 : 2; const q = url.searchParams.get('q'); const offset = Number(url.searchParams.get('offset') ?? 0); const limit = Number(url.searchParams.get('limit') ?? 50);
            const ids = Array.from({ length: total }, (_, index) => index + 1).filter((id) => !q || record(projectId, id).device.posDesignation.includes(q) || record(projectId, id).device.description?.includes(q));
            result = { items: ids.slice(offset, offset + limit).map((id) => record(projectId, id).device), total: ids.length, offset, limit };
          } else if (part === 'devices' && method === 'POST') { const id = 10001; const detail = { ...record(projectId, id), device: { ...record(projectId, id).device, ...body.device }, kip: body.kip ?? null, zra: body.zra ?? null }; store(detail); result = detail; status = 201; }
          else if (/^devices\/\d+\/signals\/\d+$/.test(part)) { const [, idString, , signalString] = part.split('/'); const id = Number(idString), signalId = Number(signalString); const detail = structuredClone(record(projectId, id));
            if (method === 'DELETE') { detail.signals = detail.signals.filter((item) => item.signalId !== signalId); status = 204; }
            else { const existing = detail.signals.find((item) => item.signalId === signalId); if (existing) existing.count = body.count; else detail.signals.push({ id: 50000, deviceId: id, signalId, name: 'Готовность', type: 'DI', count: body.count }); }
            detail.device.signalCounts = { AI: 0, AO: 0, DI: 0, DO: 0 }; for (const item of detail.signals) detail.device.signalCounts[item.type as 'AI'] += item.count;
            store(detail); result = detail;
          } else if (/^devices\/\d+$/.test(part)) { const id = Number(part.split('/')[1]); let detail = record(projectId, id);
            if (method === 'PUT') { detail = { ...detail, device: { ...detail.device, ...body.device, updatedAt: '2026-09-30T10:01:00.000Z' }, kip: body.kip ?? detail.kip, zra: body.zra ?? detail.zra }; store(detail); }
            result = detail;
          } else { status = 404; result = { error: { message: 'Unknown fixture operation' } }; }
        }
      }
      try { await route.fulfill({ status, contentType: 'application/json', body: status === 204 ? undefined : JSON.stringify(result) }); } catch (error) { if (!String(error).includes('closed') && !String(error).includes('Invalid InterceptionId')) throw error; }
    });
    await use(state);
    state.release?.();
    expect(state.errors).toEqual([]);
  }, { auto: true }],
});
export { expect };
