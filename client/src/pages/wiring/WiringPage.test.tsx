import { act,render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter,RouterProvider } from 'react-router-dom';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import type { CableDto,WireConnectionDto } from '../../../../server/src/contracts/wiring';
import WiringPage from './WiringPage';
import { wiringApi } from './api';
let mockProject=1,mockStatus='active';
jest.mock('../../contexts/ProjectContext',()=>({useProject:()=>({currentProjectId:mockProject,currentProject:{status:mockStatus}})}));
jest.mock('./api',()=>{const actual=jest.requireActual('./api');return{...actual,wiringApi:{list:jest.fn(),get:jest.fn(),circuit:jest.fn(),instance:jest.fn(),history:jest.fn(),issues:jest.fn()}};});
const api=wiringApi as jest.Mocked<typeof wiringApi>,id='b7777777-7777-4777-8777-000000000001',stamp='2026-10-13T00:00:00.000Z';
const cable:CableDto={id,projectId:1,createdBy:1,createdAt:stamp,updatedAt:stamp,label:'0001_Кабель',manufacturer:null,article:null,description:null,lengthM:0,lengthSource:null,cores:0,connections:0,incompleteConnections:0};
const empty={items:[] as CableDto[],total:0,limit:25,offset:0};
function setup(route:string){const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}}),router=createMemoryRouter([{path:'/projects/:projectId/wiring/:kind?/:entityId?',element:<WiringPage/>}],{initialEntries:[route]}),node=<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router}/></AntApp></QueryClientProvider></StyleProvider>,view=render(node);return{user:userEvent.setup(),router,client,view,node};}
const computedStyle=window.getComputedStyle;
beforeAll(()=>{jest.spyOn(window,'getComputedStyle').mockImplementation(element=>computedStyle(element));});
afterAll(()=>{jest.restoreAllMocks();});
beforeEach(()=>{jest.clearAllMocks();mockProject=1;mockStatus='active';api.list.mockResolvedValue(empty);api.history.mockResolvedValue({...empty,items:[]});api.issues.mockResolvedValue({...empty,items:[],context:{circuits:0,instances:0},fingerprint:'a'.repeat(64),generatedAt:stamp});});
it('applies exact URL search/page/project to the canonical list without mixing tree pages',async()=>{
 setup('/projects/1/wiring?wireQ=0001&wirePage=2');await screen.findByText('Объекты проводки не найдены');expect(api.list).toHaveBeenCalledWith(1,'cable',{q:'0001',limit:25,offset:25},expect.any(AbortSignal),undefined);expect(screen.getByRole('searchbox',{name:'Поиск проводки'})).toHaveValue('0001');
});
it('invalid scope blocks a broader issues request until explicit reset',async()=>{
 const{user,router}=setup('/projects/1/wiring?wireTab=issues&wireInstanceId=bad');expect(await screen.findByText('Некорректные параметры проводки в адресе')).toBeVisible();expect(api.issues).not.toHaveBeenCalled();expect(api.list).not.toHaveBeenCalled();await user.click(screen.getByRole('button',{name:'Сбросить фильтры'}));await screen.findByText('Объекты проводки не найдены');expect(router.state.location.search).toBe('');
});
it('project change aborts late queries and never shows the previous project cable',async()=>{
 let release:(value:typeof empty)=>void=()=>{};let oldSignal:AbortSignal|undefined;
 api.list.mockImplementation(async(project,_kind,params,signal)=>{if(project===1&&(params as{limit:number}).limit===25){oldSignal=signal;return new Promise(resolve=>{release=resolve;});}return empty;});
 const{router}=setup('/projects/1/wiring');await waitFor(()=>expect(oldSignal).toBeDefined());await act(async()=>{mockProject=2;await router.navigate('/projects/2/wiring');});await screen.findByText('Объекты проводки не найдены');expect(oldSignal?.aborted).toBe(true);await act(async()=>{release({...empty,items:[cable]});});expect(screen.queryByRole('link',{name:cable.label})).not.toBeInTheDocument();
});
it('archive reads an actual connection with distinct unknown endpoints and a preserved sharing reason',async()=>{
 mockStatus='archived';const connection:WireConnectionDto={id,projectId:1,createdBy:1,createdAt:stamp,updatedAt:stamp,kind:'jumper',label:'0001-Перемычка',article:null,sectionMm2:null,description:null,fromPointId:null,toPointId:null,from:null,to:null,sharing:{kind:'shared',reason:'  Общий провод\nпо схеме  '},cableId:null,cableLabel:null,coreLabel:null,circuits:2};api.get.mockResolvedValue(connection);setup('/projects/1/wiring/connection/'+id);await screen.findByText('0001-Перемычка');expect(screen.getByText('Архивный проект доступен только для чтения.')).toBeVisible();expect(screen.getAllByText('Неизвестно',{exact:true})).toHaveLength(2);expect(screen.getByText(/Общий провод/)).toHaveTextContent('Общий провод по схеме');expect(api.get).toHaveBeenCalledWith(1,'connection',id,expect.any(AbortSignal));
});
