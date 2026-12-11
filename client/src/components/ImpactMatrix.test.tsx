import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import ImpactMatrix from './ImpactMatrix';
import {apiClient} from '../services/api';

jest.mock('../services/api',()=>({apiClient:{get:jest.fn(),post:jest.fn()},documentService:{listVersions:jest.fn()}}));
beforeEach(()=>{
 Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,onchange:null,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()}))});
});
beforeEach(()=>jest.clearAllMocks());

const baseline={schema:1,scope:'registry-v1',partial:true,capturedAt:'2026-12-11',snapshot:{id:'sha256:fixture',projectId:1,objects:[]},limitations:[]};
function file(data:unknown){const f=new File([JSON.stringify(data)],'snapshot.json',{type:'application/json'});Object.defineProperty(f,'text',{value:async()=>JSON.stringify(data)});return f}

test('loads matching snapshot and previews without writing or claiming clearance',async()=>{
 const change={object:{kind:'physical_instance',id:1},field:'cabinet',before:'A01',after:'A02',scopes:['A01','A02']};
 (apiClient.post as jest.Mock).mockResolvedValue({data:{preview:{baselineId:'old',currentId:'new',identical:false,result:{changes:[change],counts:{review:0,incomplete:1,clear:0},rows:[{document:{id:1,projectId:1,title:'Тестовый Э3',versionId:2},state:'verify_incomplete',causes:[{change,links:[],state:'verify_incomplete'}]}]}}}});
 render(<ImpactMatrix projectId={1} openDocument={jest.fn()}/>);
 const compare=screen.getByRole('button',{name:'Сравнить с текущим'});
 expect(compare).toBeDisabled();
 fireEvent.change(screen.getByLabelText('Файл исходного снимка'),{target:{files:[file(baseline)]}});
 await screen.findByText('Снимок выбран:');
 await waitFor(()=>expect(screen.getByRole('button',{name:'Сравнить с текущим'})).toBeEnabled());
 await waitFor(()=>expect(screen.getByRole('button',{name:'Сравнить с текущим'})).not.toHaveClass('ant-btn-loading'));
 fireEvent.click(screen.getByRole('button',{name:'Сравнить с текущим'}));
 await waitFor(()=>expect(apiClient.post).toHaveBeenCalled());
 expect(await screen.findByText('Тестовый Э3')).toBeVisible();
 expect((await screen.findAllByText('A01 → A02')).length).toBeGreaterThan(0);
 expect(apiClient.post).toHaveBeenCalledWith('/projects/1/impact-preview',{baseline,links:[]});
 expect(screen.getByRole('row',{name:/Тестовый Э3/})).toHaveTextContent('Связи неполны');
});
test('refuses a saved snapshot belonging to a different project',async()=>{
 render(<ImpactMatrix projectId={2} openDocument={jest.fn()}/>);
 fireEvent.change(screen.getByLabelText('Файл исходного снимка'),{target:{files:[file(baseline)]}});
 expect(await screen.findByText('Снимок не соответствует текущему проекту или формату')).toBeVisible();
 expect(screen.getByRole('button',{name:'Сравнить с текущим'})).toBeDisabled();
 expect(apiClient.post).not.toHaveBeenCalled();
});
