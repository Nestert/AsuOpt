import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import AdminPage from './AdminPage';
import { maintenanceApi } from './api';
import { useProject } from '../../contexts/ProjectContext';
import { useAuth } from '../../contexts/AuthContext';
import type { MaintenancePreview, MaintenanceResult } from '../../../../server/src/contracts/maintenance';
jest.mock('./api',()=>({maintenanceApi:{overview:jest.fn(),preview:jest.fn(),apply:jest.fn(),recover:jest.fn()}}));
jest.mock('../../contexts/ProjectContext',()=>({useProject:jest.fn()}));jest.mock('../../contexts/AuthContext',()=>({useAuth:jest.fn()}));
const api=maintenanceApi as jest.Mocked<typeof maintenanceApi>;
const preview:MaintenancePreview={scope:{action:'project_delete',projectId:1},project:{id:1,name:'Первый проект',code:'P1',status:'active'},confirmation:'P1',previewToken:'a'.repeat(64),counts:{devices:1917,versions:2,files:2}};
const result:MaintenanceResult={operationId:'id',scope:preview.scope,counts:preview.counts,cleanupPending:false};
function setup(){const client=new QueryClient({defaultOptions:{queries:{retry:false}}}),router=createMemoryRouter([{path:'/projects/1',children:[{path:'admin',element:<AdminPage/>},{path:'devices',element:<div>Устройства</div>}]},{path:'/projects',element:<div>Выбор проекта</div>},{path:'/elsewhere',element:<div>Другая страница</div>}],{initialEntries:['/projects/1/admin']});return{...render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router}/></AntApp></QueryClientProvider></StyleProvider>),router,user:userEvent.setup()};}
beforeEach(()=>{jest.clearAllMocks();(useAuth as jest.Mock).mockReturnValue({user:{role:'admin'}});(useProject as jest.Mock).mockReturnValue({currentProjectId:1,currentProject:{id:1,code:'P1',name:'Первый',status:'active'}});api.overview.mockResolvedValue({tables:[{name:'projects',count:2}],integrity:['ok'],foreignKeyViolations:0,pendingFileDeletions:0,runningJobs:0,queuedJobs:0,failedJobs:0});api.preview.mockResolvedValue(preview);api.apply.mockResolvedValue(result);});
it('requires the displayed confirmation, retries lost responses with the same key, and leaves a deleted project',async()=>{
  api.apply.mockRejectedValueOnce({response:{data:{error:{message:'Ответ не получен',requestId:'maint-1'}}}});const {user,router}=setup();
  await user.click(await screen.findByRole('button',{name:'Окончательно удалить проект'}));const dialog=within(await screen.findByRole('dialog',{name:'Окончательно удалить проект'}));await dialog.findByText('1917');
  expect(dialog.getByRole('button',{name:'Выполнить операцию'})).toBeDisabled();await user.type(dialog.getByRole('textbox',{name:'Код подтверждения операции'}),'P1');await user.click(dialog.getByRole('button',{name:'Выполнить операцию'}));expect(await dialog.findByText('Запрос: maint-1')).toBeVisible();
  expect(dialog.getByRole('textbox',{name:'Код подтверждения операции'})).toHaveValue('P1');const first=api.apply.mock.calls[0][0];expect(first).toMatchObject({scope:preview.scope,previewToken:preview.previewToken,confirmation:'P1',requestKey:expect.any(String)});
  await user.click(dialog.getByRole('button',{name:'Выполнить операцию'}));await waitFor(()=>expect(router.state.location.pathname).toBe('/projects'));expect(api.apply.mock.calls[1][0]).toEqual(first);
});
it('protects an in-flight operation from navigation and permits navigation after acknowledgement',async()=>{
  let finish!:(_value:MaintenanceResult)=>void;api.apply.mockImplementation(()=>new Promise(resolve=>finish=resolve));const {user,router}=setup();await user.click(await screen.findByRole('button',{name:'Окончательно удалить проект'}));await screen.findByText('1917');await user.type(screen.getByRole('textbox',{name:'Код подтверждения операции'}),'P1');await user.click(screen.getByRole('button',{name:'Выполнить операцию'}));
  await act(async()=>{void router.navigate('/elsewhere');});expect(router.state.location.pathname).toBe('/projects/1/admin');expect(screen.getByText('Операция выполняется. Дождитесь ответа перед переходом.')).toBeVisible();expect(screen.getByRole('button',{name:'Отмена'})).toBeDisabled();
  await act(async()=>finish(result));await waitFor(()=>expect(router.state.location.pathname).toBe('/projects'));
});
it('aborts a dismissed preview, ignores late results, and protects archived and DEFAULT projects',async()=>{
  (useProject as jest.Mock).mockReturnValue({currentProjectId:1,currentProject:{id:1,code:'DEFAULT',name:'Первый',status:'archived'}});
  let signal:AbortSignal|undefined,finish!:(_value:MaintenancePreview)=>void;api.preview.mockImplementation((_scope,abort)=>{signal=abort;return new Promise(resolve=>finish=resolve);});const {user}=setup();
  expect(await screen.findByRole('button',{name:'Удалить устройства проекта'})).toBeDisabled();expect(screen.getByRole('button',{name:'Снять назначения проекта'})).toBeDisabled();expect(screen.getByRole('button',{name:'Окончательно удалить проект'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Удалить неиспользуемые сигналы'}));await waitFor(()=>expect(api.preview).toHaveBeenCalled());await user.click(screen.getByRole('button',{name:'Отмена'}));expect(signal?.aborted).toBe(true);await act(async()=>finish(preview));expect(screen.queryByText('1917')).not.toBeInTheDocument();expect(api.apply).not.toHaveBeenCalled();
});
it('denies ordinary users without loading administrative data',async()=>{
  (useAuth as jest.Mock).mockReturnValue({user:{role:'user'}});const {router}=setup();await waitFor(()=>expect(router.state.location.pathname).toBe('/projects/1/devices'));expect(api.overview).not.toHaveBeenCalled();
});
it('previews wiring counts in human labels, confirms cleanup, retries the same operation and retains the current project',async()=>{
  const wiring:MaintenancePreview={...preview,scope:{action:'project_wiring',projectId:1},counts:{wire_cables:1,wire_cores:2,wire_strips:3,wire_points:4,wire_connections:5,wire_circuits:6,wire_circuit_connections:7,wire_circuit_instances:8}};
  api.preview.mockResolvedValue(wiring);api.apply.mockRejectedValueOnce({response:{data:{error:{message:'Ответ не получен',requestId:'wire-retry'}}}}).mockResolvedValueOnce({...result,scope:wiring.scope,counts:wiring.counts});
  const {user,router}=setup();await screen.findByText('Проводка проекта');await user.click(screen.getByRole('button',{name:'Удалить проводку проекта'}));
  const dialog=within(await screen.findByRole('dialog',{name:'Удалить проводку проекта'}));
  for(const label of ['Кабели','Жилы','Клеммные полосы','Точки подключения','Соединения','Цепи','Соединения в цепях','Экземпляры сигналов в цепях'])expect(await dialog.findByText(label)).toBeVisible();
  expect(api.preview).toHaveBeenCalledWith({action:'project_wiring',projectId:1},expect.any(AbortSignal));
  const submit=dialog.getByRole('button',{name:'Выполнить операцию'});expect(submit).toBeDisabled();await user.type(dialog.getByRole('textbox',{name:'Код подтверждения операции'}),'P1');await user.click(submit);await dialog.findByText('Запрос: wire-retry');const first=api.apply.mock.calls[0][0];await user.click(submit);
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());expect(api.apply.mock.calls[1][0]).toEqual(first);expect(router.state.location.pathname).toBe('/projects/1/admin');expect(await screen.findByText('Операция завершена')).toBeVisible();
});
it('disables wiring cleanup in an archived project',async()=>{
  (useProject as jest.Mock).mockReturnValue({currentProjectId:1,currentProject:{id:1,code:'P1',name:'Первый',status:'archived'}});setup();expect(await screen.findByRole('button',{name:'Удалить проводку проекта'})).toBeDisabled();
});
it('cancels a pending project preview if the selected project changes before its response arrives',async()=>{
  let finish!:(_value:MaintenancePreview)=>void,signal:AbortSignal|undefined;api.preview.mockImplementation((_scope,abort)=>{signal=abort;return new Promise(resolve=>finish=resolve);});const {user}=setup();await user.click(await screen.findByRole('button',{name:'Удалить проводку проекта'}));await waitFor(()=>expect(api.preview).toHaveBeenCalled());
  (useProject as jest.Mock).mockReturnValue({currentProjectId:2,currentProject:{id:2,code:'P2',name:'Второй',status:'active'}});
  await act(async()=>finish({...preview,scope:{action:'project_wiring',projectId:1}}));await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());expect(signal?.aborted).toBe(true);expect(api.apply).not.toHaveBeenCalled();
});
