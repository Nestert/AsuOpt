import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExportPanel, { exportFilter } from './ExportPanel';
import { exportsApi } from './exportsApi';
import { workspaceApi } from '../../workspace/api';
import { saveDownload } from '../documents/api';
import type { ExportPreview } from '../../../../server/src/contracts/exports';
jest.mock('./exportsApi',()=>({exportsApi:{preview:jest.fn(),download:jest.fn()}}));
jest.mock('../documents/api',()=>({saveDownload:jest.fn()}));
jest.mock('../../workspace/api',()=>({
  ...jest.requireActual('../../workspace/api'),workspaceApi:{list:jest.fn()},
}));
const api=exportsApi as jest.Mocked<typeof exportsApi>,list=workspaceApi.list as jest.MockedFunction<typeof workspaceApi.list>;
const preview:ExportPreview={project:{id:1,name:'Проект 0001',code:'P1'},devices:2,assignments:1,signalCounts:{AI:3,AO:0,DI:0,DO:0},scope:{mode:'all'}};
function setup(props:Partial<React.ComponentProps<typeof ExportPanel>>={}){
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  return{...render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><ExportPanel projectId={1} {...props}/></AntApp></QueryClientProvider></StyleProvider>),user:userEvent.setup()};
}
beforeEach(()=>{jest.clearAllMocks();api.preview.mockResolvedValue(preview);api.download.mockResolvedValue({blob:new Blob(['file']),filename:'devices-P1.xlsx'});list.mockResolvedValue({items:[],total:0,limit:50,offset:0});});
it('uses all selected IDs, strips paging from a table filter, and downloads actual server bytes',async()=>{
  const filter=exportFilter({q:'0001',noSystem:true,sort:'updatedAt',order:'DESC',limit:50,offset:100});
  expect(filter).not.toHaveProperty('limit');expect(filter).not.toHaveProperty('offset');
  const {user}=setup({initialMode:'selected',initialSelection:[101,102],initialFilter:filter});
  await waitFor(()=>expect(screen.getByRole('button',{name:'Скачать XLSX'})).toBeEnabled());await user.click(screen.getByRole('button',{name:'Скачать XLSX'}));
  expect(api.download.mock.calls[0].slice(0,2)).toEqual([1,{kind:'devices',format:'xlsx',scope:{mode:'selected',deviceIds:[101,102]}}]);
  await waitFor(()=>expect(saveDownload).toHaveBeenCalledWith(expect.any(Blob),'devices-P1.xlsx'));
  await user.click(screen.getByRole('radio',{name:'Результат фильтра'}));
  await waitFor(()=>expect(api.preview).toHaveBeenLastCalledWith(1,{kind:'devices',format:'xlsx',scope:{mode:'filter',filter}},expect.any(AbortSignal)));
  await user.click(screen.getByRole('radio',{name:'Весь проект'}));
  await waitFor(()=>expect(api.preview).toHaveBeenLastCalledWith(1,{kind:'devices',format:'xlsx',scope:{mode:'all'}},expect.any(AbortSignal)));
});
it('keeps export settings after errors, validates signal columns, and allows archived downloads',async()=>{
  api.download.mockRejectedValueOnce({response:{data:{error:{message:'Не удалось сформировать PDF',requestId:'export-1'}}}});
  const {user}=setup({readonly:true});expect(screen.getByText('Архивный проект доступен для экспорта')).toBeVisible();
  await user.click(screen.getByRole('combobox',{name:'Содержимое экспорта'}));await user.click(screen.getByText('Назначения сигналов'));
  await user.click(screen.getByRole('combobox',{name:'Формат экспорта'}));await user.click(screen.getByText('PDF',{exact:true}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Скачать PDF'})).toBeEnabled());await user.click(screen.getByRole('button',{name:'Скачать PDF'}));expect(await screen.findByText('Запрос: export-1')).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Скачать PDF'}));await waitFor(()=>expect(saveDownload).toHaveBeenCalledTimes(1));
  expect(api.download.mock.calls[1][1]).toEqual(api.download.mock.calls[0][1]);
  for(const name of ['Обозначение','Тип устройства','Название сигнала','Тип сигнала','Количество','ПЛК'])await user.click(screen.getByRole('checkbox',{name}));
  expect(screen.getByRole('button',{name:'Скачать PDF'})).toBeDisabled();expect(screen.getByText('Выберите хотя бы один столбец')).toBeVisible();
});
it('aborts download on leaving and does not save an outdated project response',async()=>{
  let signal:AbortSignal|undefined,finish:((result:{blob:Blob;filename:string})=>void)|undefined;
  api.download.mockImplementation((_project,_input,abort)=>{signal=abort;return new Promise(resolve=>{finish=resolve;});});
  const {user,unmount}=setup();await waitFor(()=>expect(screen.getByRole('button',{name:'Скачать XLSX'})).toBeEnabled());await user.click(screen.getByRole('button',{name:'Скачать XLSX'}));
  expect(await screen.findByText('Сервер формирует файл…')).toBeVisible();unmount();expect(signal?.aborted).toBe(true);
  await act(async()=>{finish?.({blob:new Blob(['old']),filename:'old.xlsx'});});expect(saveDownload).not.toHaveBeenCalled();
});
it('disables empty areas and requires explicit device selection',async()=>{
  api.preview.mockResolvedValue({...preview,devices:0,assignments:0});const {user}=setup();
  expect(await screen.findByText('В выбранной области нет устройств')).toBeVisible();expect(screen.getByRole('button',{name:'Скачать XLSX'})).toBeDisabled();
  await user.click(screen.getByRole('radio',{name:'Выбранные позиции'}));expect(screen.getByRole('button',{name:'Скачать XLSX'})).toBeDisabled();
  expect(api.preview.mock.calls.every(call=>call[1].scope.mode!=='selected')).toBe(true);expect(api.download).not.toHaveBeenCalled();
});
