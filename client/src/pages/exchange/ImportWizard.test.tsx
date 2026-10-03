import { render,screen,waitFor,act,within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter,RouterProvider,useParams } from 'react-router-dom';
import ImportWizard from './ImportWizard';
import { importsApi } from './api';
import { useProject } from '../../contexts/ProjectContext';
import { importPreviewSchema, type ImportAnalysis, type ImportPreview, type ImportReport } from '../../../../server/src/contracts/imports';
jest.mock('../../contexts/ProjectContext',()=>({useProject:jest.fn()}));
jest.mock('./api',()=>({importsApi:{upload:jest.fn(),info:jest.fn(),analyze:jest.fn(),preview:jest.fn(),page:jest.fn(),apply:jest.fn(),report:jest.fn(),download:jest.fn()}}));
const api=importsApi as jest.Mocked<typeof importsApi>,id='11111111-1111-4111-8111-111111111111';
const session={id,projectId:1,filename:'0001 Приборы.csv',format:'csv' as const,sha256:'a'.repeat(64),createdAt:'2026-09-30T10:00:00Z',jobId:null};
const config=importPreviewSchema.parse({parse:{},category:'kip',mapping:{'device.posDesignation':0,'device.deviceType':1}});
const analysis:ImportAnalysis={session,sheets:[],totalRows:2,table:{sheet:null,headers:['Позиция','Тип'],warnings:[],rows:[{rowNumber:2,values:['0001','Датчик'],errors:[]},{rowNumber:3,values:['0002',''],errors:[]}]}};
const preview:ImportPreview={previewToken:'a'.repeat(64),counts:{total:2,create:1,update:0,error:1,skip:0},items:[{rowNumber:2,designation:'0001',status:'create',deviceId:null,changes:[],errors:[],reason:null},{rowNumber:3,designation:'0002',status:'error',deviceId:null,changes:[],errors:[{field:'device.deviceType',message:'Укажите тип'}],reason:null}],total:2,limit:25,offset:0,warnings:[]};
const report:ImportReport={session:{...session,jobId:id},job:{id,status:'completed',stage:'completed',completed:2,total:2,attempts:1,error:null},preview,result:{sessionId:id,filename:session.filename,previewToken:preview.previewToken,counts:preview.counts,appliedCounts:{created:1,updated:0},excludedErrorRows:true,rows:preview.items.map(row=>({...row,applied:row.status==='create'})),finishedAt:session.createdAt,totalRows:2,limit:25,offset:0}};
function Route(){const {sessionId}=useParams();return <ImportWizard key={sessionId??'new'} sessionId={sessionId}/>;}
function setup(url='/projects/1/exchange'){
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}}),router=createMemoryRouter([{path:'/projects/1/exchange',element:<Route/>},{path:'/projects/1/exchange/import/:sessionId',element:<Route/>},{path:'/elsewhere',element:<div>Другая страница</div>}],{initialEntries:[url]});
  const view=render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router}/></AntApp></QueryClientProvider></StyleProvider>);return{...view,user:userEvent.setup(),router};
}
beforeEach(()=>{jest.clearAllMocks();(useProject as jest.Mock).mockReturnValue({currentProjectId:1,currentProject:{status:'active'}});api.info.mockResolvedValue({session,config,previewToken:preview.previewToken});api.upload.mockResolvedValue(analysis);api.analyze.mockResolvedValue(analysis);api.preview.mockResolvedValue(preview);api.page.mockResolvedValue(preview);api.apply.mockResolvedValue({jobId:id,sessionId:id});api.report.mockResolvedValue(report);});
it('retains the selected file after upload failure and navigates after success without a false dirty prompt',async()=>{
  api.upload.mockRejectedValueOnce(new Error('Нет ответа сервера')).mockResolvedValueOnce(analysis);api.info.mockResolvedValue({session,config:null,previewToken:null});
  const {user,router}=setup(),file=new File(['Позиция;Тип\n0001;Датчик'],'0001.csv',{type:'text/csv'});
  await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!,file);await user.click(screen.getByRole('button',{name:'Прочитать файл'}));expect(await screen.findByText('Нет ответа сервера')).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Прочитать файл'}));await waitFor(()=>expect(router.state.location.pathname).toContain(id));expect(api.upload.mock.calls[1][1]).toBe(file);expect(api.upload.mock.calls[1][0]).toBe(1);expect(screen.queryByText('Есть несохранённые изменения')).not.toBeInTheDocument();await screen.findByText('0001');
});
it('requires explicit error exclusion and retries apply with the same key and checked token',async()=>{
  api.apply.mockRejectedValueOnce(new Error('Не получен ответ')).mockResolvedValueOnce({jobId:id,sessionId:id});const {user,router}=setup(`/projects/1/exchange/import/${id}?stage=3`);
  const button=await screen.findByRole('button',{name:'Применить позиции (1)'});expect(button).toBeDisabled();await user.click(screen.getByRole('checkbox',{name:/Исключить строки с ошибками \(1\)/}));await user.click(button);expect(await screen.findByText('Не получен ответ')).toBeVisible();
  const first=api.apply.mock.calls[0][2];expect(first.excludeErrorRows).toBe(true);expect(first.previewToken).toBe(preview.previewToken);await user.click(button);await screen.findByText('Импорт применён');expect(api.apply.mock.calls[1][2]).toEqual(first);expect(router.state.location.search).toContain('stage=4');
});
it('guards unsaved mapping edits and preserves them after server validation errors',async()=>{
  api.preview.mockRejectedValueOnce({response:{data:{error:{message:'Проверьте сопоставление',fieldErrors:{mapping:['Ошибка колонок']},requestId:'map-1'}}}});const {user,router}=setup(`/projects/1/exchange/import/${id}?stage=2`);
  await user.type(await screen.findByRole('textbox',{name:'Тип по умолчанию'}),'Датчик 24 В');await act(async()=>{void router.navigate('/elsewhere');});const dialog=within(await screen.findByRole('dialog',{name:'Есть несохранённые изменения'}));await user.click(dialog.getByRole('button',{name:'Остаться'}));
  await user.click(screen.getByRole('button',{name:'Проверить строки'}));expect(await screen.findByText('Проверьте сопоставление')).toBeVisible();expect(screen.getByRole('textbox',{name:'Тип по умолчанию'})).toHaveValue('Датчик 24 В');expect(api.preview.mock.calls[0][2]).toMatchObject({defaultDeviceType:'Датчик 24 В',mapping:config.mapping,clearEmpty:false});
});
it('reads archived reports, disables new writes and aborts an outstanding source request on leaving',async()=>{
  (useProject as jest.Mock).mockReturnValue({currentProjectId:1,currentProject:{status:'archived'}});let signal:AbortSignal|undefined;api.analyze.mockImplementation((_project,_id,_parse,abort)=>{signal=abort;return new Promise(()=>{});});const {router}=setup(`/projects/1/exchange/import/${id}?stage=1`);
  expect(await screen.findByRole('button',{name:'Перечитать с настройками'})).toBeDisabled();await waitFor(()=>expect(signal).toBeInstanceOf(AbortSignal));await act(async()=>{await router.navigate('/elsewhere');});expect(signal?.aborted).toBe(true);expect(api.upload).not.toHaveBeenCalled();
});
