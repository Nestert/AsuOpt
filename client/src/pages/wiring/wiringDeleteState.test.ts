import { readWiringDelete,saveWiringDelete,type WiringDeleteRequest } from './wiringDeleteState';
import { saveWiringWrite,readWiringWrite } from './wiringWriteState';
const id='b7777777-7777-4777-8777-000000000001',key='b7777777-7777-4777-8777-000000000002';
const input:WiringDeleteRequest={projectId:1,kind:'circuit',id,action:'remove',body:{expectedUpdatedAt:'2026-10-19T00:00:00.000Z',previewToken:'a'.repeat(64),confirmation:'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ',requestKey:key}};
beforeEach(()=>{sessionStorage.clear();localStorage.clear();localStorage.setItem('user',JSON.stringify({id:7}));});
it('retains the exact deletion target, version and reviewed dependencies in this account/project',()=>{
 expect(saveWiringDelete(1,input)).toEqual(input);expect(readWiringDelete(1,key).request).toEqual(input);expect(readWiringDelete(2,key).issue).toBeDefined();localStorage.setItem('user',JSON.stringify({id:8}));expect(readWiringDelete(1,key).issue).toBeDefined();
});
it('keeps deletion separate from a write receipt with the same key',()=>{
 const write={projectId:1,kind:'cable' as const,action:'create' as const,body:{requestKey:key,content:{label:'0001',manufacturer:null,article:null,lengthM:null,lengthSource:null,description:null},cores:[]}};saveWiringWrite(1,write);expect(readWiringDelete(1,key).issue).toBeDefined();saveWiringDelete(1,input);expect(readWiringWrite(1,key).request).toEqual(write);expect(readWiringDelete(1,key).request).toEqual(input);
});
it('blocks copied, corrupt or incorrectly keyed deletion bodies',()=>{
 expect(readWiringDelete(1,null).issue).toBeUndefined();expect(readWiringDelete(1,key).issue).toBeDefined();saveWiringDelete(1,input);const storage=sessionStorage.key(0)!;for(const bad of ['{bad',JSON.stringify({...input,projectId:2}),JSON.stringify({...input,action:'patch'}),JSON.stringify({...input,body:{...input.body,requestKey:id}}),JSON.stringify({...input,parentId:id})]){sessionStorage.setItem(storage,bad);expect(readWiringDelete(1,key)).toMatchObject({request:undefined,issue:expect.any(String)});}
});
it('does not persist a removal with an invalid preview or missing exact confirmation',()=>{
 expect(()=>saveWiringDelete(1,{...input,body:{...input.body,previewToken:'bad'}})).toThrow();expect(()=>saveWiringDelete(1,{...input,body:{...input.body,confirmation:'УДАЛИТЬ'} as unknown as WiringDeleteRequest['body']})).toThrow();expect(sessionStorage.length).toBe(0);
});
it('does not send a new removal if the account or session storage cannot be confirmed',()=>{
 localStorage.removeItem('user');expect(()=>saveWiringDelete(1,input)).toThrow('Удаление не отправлено');localStorage.setItem('user',JSON.stringify({id:7}));const fail=jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('Quota exceeded');});expect(()=>saveWiringDelete(1,input)).toThrow('Удаление не отправлено');fail.mockRestore();
});
