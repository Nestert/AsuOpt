import { readWiringWrite,saveWiringWrite,type WiringWriteRequest } from './wiringWriteState';
const key='b7777777-7777-4777-8777-000000000001';
const request:WiringWriteRequest={projectId:1,kind:'cable',action:'create',body:{requestKey:key,content:{label:'0001_Кабель',manufacturer:null,article:'00001',description:'  Описание  ',lengthM:0,lengthSource:null},cores:[]}};
beforeEach(()=>{sessionStorage.clear();localStorage.clear();localStorage.setItem('user',JSON.stringify({id:7}));});
it('retains canonical body, raw notes and zero, scoped to the current account and project',()=>{
 saveWiringWrite(1,request);expect(readWiringWrite(1,key).request).toEqual(request);expect(readWiringWrite(2,key).request).toBeUndefined();localStorage.setItem('user',JSON.stringify({id:8}));expect(readWiringWrite(1,key).request).toBeUndefined();
});
it('rejects a stored body whose key does not match its address',()=>{
 saveWiringWrite(1,request);const storedKey=sessionStorage.key(0)!;sessionStorage.setItem(storedKey,JSON.stringify({...request,body:{...request.body,requestKey:'b7777777-7777-4777-8777-000000000002'}}));expect(readWiringWrite(1,key)).toMatchObject({request:undefined,issue:expect.any(String)});
});
it('blocks malformed or missing storage instead of manufacturing another request',()=>{
 expect(readWiringWrite(1,null)).toEqual({request:undefined,issue:undefined});expect(readWiringWrite(1,key).issue).toBeDefined();saveWiringWrite(1,request);sessionStorage.setItem(sessionStorage.key(0)!,'{bad');expect(readWiringWrite(1,key).issue).toBeDefined();expect(readWiringWrite(1,'bad').issue).toBeDefined();
});
it('rejects copied envelopes from another project and unknown identity fields',()=>{
 expect(()=>saveWiringWrite(2,request)).toThrow();saveWiringWrite(1,request);sessionStorage.setItem(sessionStorage.key(0)!,JSON.stringify({...request,parentId:key}));expect(readWiringWrite(1,key).issue).toBeDefined();
});
it('keeps a core parent immutable in the saved create target',()=>{
 const core:WiringWriteRequest={projectId:1,kind:'core',action:'create',parentId:key,body:{requestKey:key,content:{label:'01',kind:'screen',color:null,sectionMm2:null,description:null}}};saveWiringWrite(1,core);expect(readWiringWrite(1,key).request).toEqual(core);
});
it('requires a known authenticated account before persisting a new request',()=>{
 localStorage.removeItem('user');expect(()=>saveWiringWrite(1,request)).toThrow('Изменения не отправлены');expect(sessionStorage.length).toBe(0);
});
