import React from 'react';
import {act,fireEvent,render,screen} from '@testing-library/react';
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
function file(data:unknown){const f=new File([JSON.stringify(data)],'snapshot.json',{type:'application/json'});Object.defineProperty(f,'text',{value:async()=>JSON.stringify(data)});return f}

test('loads matching snapshot and previews without writing or claiming clearance',async()=>{
 const change={object:{kind:'physical_instance',id:1},field:'cabinet',before:'A01',after:'A02',scopes:['A01','A02']};
 (apiClient.post as jest.Mock).mockResolvedValue({data:{preview:{baselineId:'old',currentId:'new',identical:false,result:{changes:[change],counts:{review:0,incomplete:1,clear:0},rows:[{document:{id:1,projectId:1,title:'Тестовый Э3',versionId:2},state:'verify_incomplete',causes:[{change,links:[],state:'verify_incomplete'}]}]}}}});
 mount(1);
 const compare=screen.getByRole('button',{name:'Сравнить с текущим'});
 expect(compare).toBeDisabled();
 await act(async()=>{fireEvent.change(screen.getByLabelText('Файл исходного снимка'),{target:{files:[file(baseline)]}})});
 expect(screen.getByText('Снимок выбран:')).toBeVisible();
 expect(compare).toBeEnabled();
 expect(compare).not.toHaveClass('ant-btn-loading');
 await act(async()=>{fireEvent.click(compare)});
 expect(apiClient.post).toHaveBeenCalledTimes(1);
 expect(screen.getByText('Тестовый Э3')).toBeVisible();
 expect(screen.getAllByText('A01 → A02').length).toBeGreaterThan(0);
 expect(apiClient.post).toHaveBeenCalledWith('/projects/1/impact-preview',{baseline,links:[]});
 expect(screen.getByText('Тестовый Э3').closest('tr')).toHaveTextContent('Связи неполны');
});
test('refuses a saved snapshot belonging to a different project',async()=>{
 mount(2);
 await act(async()=>{fireEvent.change(screen.getByLabelText('Файл исходного снимка'),{target:{files:[file(baseline)]}})});
 expect(screen.getByText('Снимок не соответствует текущему проекту или формату')).toBeVisible();
 expect(screen.getByRole('button',{name:'Сравнить с текущим'})).toBeDisabled();
 expect(apiClient.post).not.toHaveBeenCalled();
});
