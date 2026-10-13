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
const additional=[
 {kind:'strip',content:{label:'0001-XT',cabinetId:null,location:null,description:'  По схеме  '}},
 {kind:'point',content:{kind:'device',deviceId:1917,label:'01',description:null}},
 {kind:'connection',content:{kind:'jumper',label:'00001',article:'000001',sectionMm2:null,fromPointId:null,toPointId:null,sharing:{kind:'shared',reason:'  Общая цепь\nпо схеме  '},description:null}},
 {kind:'circuit',content:{label:'00001_Питание',kind:'power',instanceIds:[key],connectionIds:[key],description:null}},
];
it.each(additional)('retains the exact canonical $kind create request',({kind,content})=>{
 const input={projectId:1,kind,action:'create',body:{requestKey:key,content}} as unknown as WiringWriteRequest;
 expect(()=>saveWiringWrite(1,input)).not.toThrow();expect(readWiringWrite(1,key).request).toEqual(input);
});
it.each(additional)('retains the version, target and exact $kind partial patch',({kind})=>{
 const input={projectId:1,kind,action:'patch',id:key,body:{requestKey:key,expectedUpdatedAt:'2026-10-13T00:00:00.000Z',changes:{description:'  По исходной схеме  '},...(kind==='connection'?{kind:'core'}:{})}} as unknown as WiringWriteRequest;saveWiringWrite(1,input);expect(readWiringWrite(1,key).request).toEqual(input);
});
it('rejects a restored point patch that attempts to change its canonical owner',()=>{
 const input={projectId:1,kind:'point',action:'patch',id:key,body:{requestKey:key,expectedUpdatedAt:'2026-10-13T00:00:00.000Z',changes:{deviceId:1,label:'01'}}} as unknown as WiringWriteRequest;expect(()=>saveWiringWrite(1,input)).toThrow();expect(sessionStorage.length).toBe(0);
});
it('rejects duplicate circuit membership instead of silently pruning its full association array',()=>{
 const input={projectId:1,kind:'circuit',action:'create',body:{requestKey:key,content:{label:'0001',kind:'signal',description:null,connectionIds:[key,key],instanceIds:[]}}} as unknown as WiringWriteRequest;expect(()=>saveWiringWrite(1,input)).toThrow();expect(sessionStorage.length).toBe(0);
});
