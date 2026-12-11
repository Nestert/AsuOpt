import React from 'react';
import {act,fireEvent,render,screen,within} from '@testing-library/react';
import {ConfigProvider} from 'antd';
import ImpactMatrix from './ImpactMatrix';
import {apiClient} from '../services/api';

jest.mock('../services/api',()=>({apiClient:{get:jest.fn(),post:jest.fn()},documentService:{listVersions:jest.fn()}}));
beforeEach(()=>{
 Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,onchange:null,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()}))});
});
beforeEach(()=>jest.clearAllMocks());

// No CSS animation timers in the jsdom logic test; browser smoke covers real UI.
function mount(projectId:number){return render(<ConfigProvider theme={{token:{motion:false}}}><ImpactMatrix projectId={projectId} openDocument={jest.fn()}/></ConfigProvider>)}

const baseline={schema:1,scope:'registry-v1',partial:true,capturedAt:'2026-12-11',snapshot:{id:'sha256:fixture',projectId:1,objects:[]},limitations:[]};
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
function file(data:unknown,text:Promise<string>){const f=new File([JSON.stringify(data)],'snapshot.json',{type:'application/json'});Object.defineProperty(f,'text',{value:()=>text});return f}

test('loads matching snapshot and previews without writing or claiming clearance',async()=>{
 const change={object:{kind:'physical_instance',id:1},field:'cabinet',before:'A01',after:'A02',scopes:['A01','A02']};
 const reply=deferred<unknown>();
 (apiClient.post as jest.Mock).mockReturnValue(reply.promise);
 const previewReply={data:{preview:{baselineId:'old',currentId:'new',identical:false,result:{changes:[change],counts:{review:0,incomplete:1,clear:0},rows:[{document:{id:1,projectId:1,title:'Тестовый Э3',versionId:2},state:'verify_incomplete',causes:[{change,links:[],state:'verify_incomplete'}]}]}}}};
 mount(1);
 const compare=screen.getByRole('button',{name:'Сравнить с текущим'});
 expect(compare).toBeDisabled();
 const contents=deferred<string>();
 fireEvent.change(screen.getByLabelText('Файл исходного снимка'),{target:{files:[file(baseline,contents.promise)]}});
 await act(async()=>{contents.resolve(JSON.stringify(baseline));await contents.promise});
 expect(screen.getByText('Снимок выбран:')).toBeVisible();
 expect(compare).toBeEnabled();
 expect(compare).not.toHaveClass('ant-btn-loading');
 fireEvent.click(compare);
 expect(compare).toBeDisabled();
 expect(apiClient.post).toHaveBeenCalledWith('/projects/1/impact-preview',{baseline,links:[]});
 await act(async()=>{reply.resolve(previewReply);await reply.promise});
 expect(apiClient.post).toHaveBeenCalledTimes(1);
 expect(screen.getByText('Тестовый Э3')).toBeVisible();
 expect(screen.getAllByText('A01 → A02').length).toBeGreaterThan(0);
 // Avoid computing every Ant Design table row's accessible name in jsdom.
 const row=screen.getAllByRole('row',{hidden:true}).find(r=>within(r).queryByText('Тестовый Э3'));
 expect(row).toBeDefined();
 expect(within(row!).getByText('Связи неполны')).toBeVisible();
});
test('refuses a saved snapshot belonging to a different project',async()=>{
 mount(2);
 const contents=deferred<string>();
 fireEvent.change(screen.getByLabelText('Файл исходного снимка'),{target:{files:[file(baseline,contents.promise)]}});
 await act(async()=>{contents.resolve(JSON.stringify(baseline));await contents.promise});
 expect(screen.getByText('Снимок не соответствует текущему проекту или формату')).toBeVisible();
 expect(screen.getByRole('button',{name:'Сравнить с текущим'})).toBeDisabled();
 expect(apiClient.post).not.toHaveBeenCalled();
});
