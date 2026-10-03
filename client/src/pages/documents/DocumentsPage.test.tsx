import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DocumentsPage from './DocumentsPage';
import { documentsApi } from './api';
import { useProject } from '../../contexts/ProjectContext';
import type { DocumentDto,DocumentUploadResult } from '../../../../server/src/contracts/documents';
jest.mock('../../contexts/ProjectContext',()=>({useProject:jest.fn()}));
jest.mock('./api',()=>({...jest.requireActual('./api'),documentsApi:{list:jest.fn(),detail:jest.fn(),versions:jest.fn(),comparison:jest.fn(),create:jest.fn(),addVersion:jest.fn(),update:jest.fn(),remove:jest.fn(),download:jest.fn(),downloadReport:jest.fn(),compare:jest.fn()}}));
const api=documentsApi as jest.Mocked<typeof documentsApi>;
const doc:DocumentDto={id:5,projectId:2,name:'0001 Чертёж',description:'Описание',createdBy:1,createdAt:'2026-09-30T10:00:00.000Z',updatedAt:'original',versionCount:1,latestVersion:{id:7,documentId:5,versionNumber:1,filename:'0001.pdf',mimeType:'application/pdf',fileSize:100,changeComment:null,uploadedBy:1,createdAt:'2026-09-30T10:00:00.000Z',comparisonId:null,comparisonStatus:null}};
const result:DocumentUploadResult={document:{...doc,updatedAt:'new'},version:doc.latestVersion!,comparisonId:null,operationId:'operation'};
function setup(url='/projects/2/documents') {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
  const router=createMemoryRouter([{path:'/projects/:projectId/documents/:documentId?',element:<DocumentsPage/>},{path:'/elsewhere',element:<div>Другая страница</div>}],{initialEntries:[url]});
  render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router}/></AntApp></QueryClientProvider></StyleProvider>);
  return {user:userEvent.setup(),router,client};
}
beforeEach(()=>{
  jest.clearAllMocks();(useProject as jest.Mock).mockReturnValue({currentProjectId:2,currentProject:{status:'active'}});
  api.list.mockResolvedValue({items:[doc],total:1,limit:25,offset:0});api.detail.mockResolvedValue(doc);
  api.versions.mockResolvedValue({items:[doc.latestVersion!],total:1,limit:10,offset:0});api.create.mockResolvedValue(result);api.update.mockResolvedValue(doc);
});
it('validates name and file, retains values after a network failure, and retries with the same upload key',async()=>{
  api.create.mockRejectedValueOnce(new Error('Нет ответа сервера')).mockResolvedValueOnce(result);
  const {user,router}=setup();await user.click(await screen.findByRole('button',{name:'Загрузить документ'}));const dialog=within(screen.getByRole('dialog'));
  await user.click(dialog.getByRole('button',{name:'Сохранить'}));expect(await dialog.findByText('Укажите название')).toBeVisible();expect(await dialog.findByText('Выберите файл')).toBeVisible();expect(api.create).not.toHaveBeenCalled();
  await user.type(dialog.getByRole('textbox',{name:'Название документа'}),'0001 Схема');
  const input=screen.getByRole('dialog').querySelector<HTMLInputElement>('input[type=file]')!;await user.upload(input,new File(['PDF 24 В'],'0001 Чертёж.pdf',{type:'application/pdf'}));
  await user.click(dialog.getByRole('button',{name:'Сохранить'}));expect(await dialog.findByText('Нет ответа сервера')).toBeVisible();expect(dialog.getByRole('textbox',{name:'Название документа'})).toHaveValue('0001 Схема');
  const firstKey=api.create.mock.calls[0][1].requestKey;expect(firstKey).toMatch(/^[0-9a-f-]{36}$/);
  await user.click(dialog.getByRole('button',{name:'Сохранить'}));await waitFor(()=>expect(api.create).toHaveBeenCalledTimes(2));expect(api.create.mock.calls[1][1].requestKey).toBe(firstKey);
  expect(api.create.mock.calls[1][0]).toBe(2);await waitFor(()=>expect(router.state.location.pathname).toBe('/projects/2/documents/5'));
  expect(screen.queryByText('Есть несохранённые изменения')).not.toBeInTheDocument();
});
it('reads server pages from the URL and guards dirty metadata without losing fields after conflicts',async()=>{
  api.update.mockRejectedValueOnce({response:{data:{error:{code:'DOCUMENT_VERSION_CONFLICT',message:'Документ изменился',requestId:'r1'}}}}).mockResolvedValueOnce({...doc,description:'Новая документация',updatedAt:'newer'});
  const {user,router}=setup('/projects/2/documents/5?q=0001&page=2&versionPage=2');await user.click(await screen.findByRole('button',{name:'Изменить документ'}));const dialog=within(screen.getByRole('dialog'));
  expect(api.list).toHaveBeenCalledWith(2,{q:'0001',limit:25,offset:25},expect.any(AbortSignal));expect(api.versions).toHaveBeenCalledWith(2,5,{q:'',limit:10,offset:10},expect.any(AbortSignal));
  await user.clear(dialog.getByRole('textbox',{name:'Описание документа'}));await user.type(dialog.getByRole('textbox',{name:'Описание документа'}),'Новая документация');
  await act(async()=>{void router.navigate('/elsewhere');});expect(await screen.findByText('Есть несохранённые изменения')).toBeVisible();await user.click(screen.getByRole('button',{name:'Остаться'}));
  await user.click(dialog.getByRole('button',{name:'Сохранить'}));expect(await dialog.findByText('Документ изменился')).toBeVisible();expect(dialog.getByRole('textbox',{name:'Описание документа'})).toHaveValue('Новая документация');
  api.detail.mockResolvedValueOnce({...doc,updatedAt:'fresh'});await user.click(dialog.getByRole('button',{name:'Обновить данные документа'}));await waitFor(()=>expect(dialog.queryByText('Документ изменился')).not.toBeInTheDocument());
  await user.click(dialog.getByRole('button',{name:'Сохранить'}));await waitFor(()=>expect(api.update).toHaveBeenLastCalledWith(2,5,{name:doc.name,description:'Новая документация',expectedUpdatedAt:'fresh'},expect.any(AbortSignal)));
});
it('prevents uploads and metadata writes in archives while retaining history and downloads',async()=>{
  (useProject as jest.Mock).mockReturnValue({currentProjectId:2,currentProject:{status:'archived'}});setup('/projects/2/documents/5');await screen.findByText('История версий · 1');
  expect(screen.getByRole('button',{name:'Загрузить документ'})).toBeDisabled();expect(screen.getByRole('button',{name:'Изменить документ'})).toBeDisabled();expect(screen.getByRole('button',{name:'Удалить документ'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Скачать версию 1'})).toBeEnabled();expect(api.create).not.toHaveBeenCalled();
});
it('aborts an outstanding document request when leaving the project page',async()=>{
  let signal:AbortSignal|undefined;api.detail.mockImplementation((_project,_id,abort)=>{signal=abort;return new Promise(()=>{});});
  const {router}=setup('/projects/2/documents/5');await waitFor(()=>expect(signal).toBeInstanceOf(AbortSignal));
  await act(async()=>{await router.navigate('/elsewhere');});expect(signal?.aborted).toBe(true);expect(screen.getByText('Другая страница')).toBeVisible();
});
