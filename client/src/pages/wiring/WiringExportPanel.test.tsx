import { scopePatch } from '../ioPlacement/scopedUrlState';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider, useSearchParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WiringExportPanel, wiringExportState,wiringExportScopeSpec } from './WiringExportPanel';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { wiringApi } from './api';
import { workspaceApi, type DeviceDTO } from '../../workspace/api';
import { saveDownload } from '../documents/api';
import type { WiringExportPreview } from '../../../../server/src/contracts/wiring';
jest.mock('./api', () => ({ wiringApi: { exportPreview: jest.fn(), download: jest.fn() } }));
jest.mock('../documents/api', () => ({ saveDownload: jest.fn() }));
jest.mock('../../workspace/api', () => ({ ...jest.requireActual('../../workspace/api'), workspaceApi: { list: jest.fn() } }));
const api = wiringApi as jest.Mocked<typeof wiringApi>, list = workspaceApi.list as jest.MockedFunction<typeof workspaceApi.list>;
const preview: WiringExportPreview = { project: { id: 2, name: 'Проект', code: 'P2' }, scope: { mode: 'all' }, devices: 1, cables:2,cores:3,strips:1,points:4,connections:1,circuits:1,incompleteConnections:1,sharedConnections:0,equipmentScope: 'project' };
const device = (id: number): DeviceDTO => ({ id, projectId: 2, posDesignation: String(id).padStart(5, '0'), deviceType: 'Датчик', dataCategory: 'kip', description: null, systemCode: null, createdAt: 'stamp', updatedAt: 'stamp', signalCounts: { AI: 1, AO: 0, DI: 0, DO: 0 } });
function setup(search = '') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  function Harness() { const [url, setUrl] = useSearchParams(), guard = useIoGuard(); return <WiringExportPanel project={2} url={url} guard={guard} close={() => {}} patch={changes => { const next = new URLSearchParams(url); for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); } setUrl(next); }} />; }
  const router = createMemoryRouter([{ path: '/', element: <Harness /> }], { initialEntries: ['/' + search] });
  return { ...render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router} /></AntApp></QueryClientProvider></StyleProvider>), user: userEvent.setup(), router };
}
beforeEach(() => { jest.clearAllMocks();sessionStorage.clear();localStorage.clear();localStorage.setItem('user',JSON.stringify({id:7})); api.exportPreview.mockResolvedValue(preview); api.download.mockResolvedValue({ blob: new Blob(['xlsx']), filename: 'wiring-P2.xlsx' }); list.mockResolvedValue({ items: [device(1)], total: 1, limit: 25, offset: 0 }); });
it('validates exact URL scope without interpreting channel filters or accepting duplicate IDs', () => {
  expect(wiringExportState(new URLSearchParams('wireQ=CABLE&wireDeviceId=99'),2).input).toMatchObject({ success: true, data: { scope: { mode: 'all' } } });
  expect(wiringExportState(new URLSearchParams('wireExportMode=selected&wireExportIds=1,1'),2).valid).toBe(false);
  expect(wiringExportState(new URLSearchParams('wireExportFilter=%7Bbroken'),2).valid).toBe(false);
  expect(wiringExportState(new URLSearchParams('wireExportMode=selected'),2).input.success).toBe(false);
});
it('uses the complete selection across pages and keeps it after a new search', async () => {
  list.mockImplementation(async (_project, params) => ({ items: [device(params.offset ? 26 : 1)], total: 26, limit: 25, offset: Number(params.offset) }));
  const { user, router } = setup('?wireExportMode=selected');
  const first = await screen.findByText('00001', { exact: true }); await user.click(first.closest('tr')!.querySelector('input')!); await user.click(screen.getByTitle('2')); const second = await screen.findByText('00026', { exact: true }); await user.click(second.closest('tr')!.querySelector('input')!);
  await waitFor(() => expect(api.exportPreview).toHaveBeenLastCalledWith(2, { scope: { mode: 'selected', deviceIds: [1, 26] } }, expect.any(AbortSignal)));
  const search = screen.getByRole('searchbox', { name: 'Поиск выбранных устройств' }); await user.type(search, '000'); await user.keyboard('{Enter}'); expect(new URLSearchParams(router.state.location.search).get('wireExportIds')).toBe('1,26');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Скачать выбранную проводку XLSX' })).toBeEnabled()); await user.click(screen.getByRole('button', { name: 'Скачать выбранную проводку XLSX' }));
  expect(api.download).toHaveBeenCalledWith(2, { scope: { mode: 'selected', deviceIds: [1, 26] } }, expect.any(AbortSignal)); await waitFor(() => expect(saveDownload).toHaveBeenCalledWith(expect.any(Blob), 'wiring-P2.xlsx'));
});
it('downloads equipment for an empty-device project but disables an empty filtered area', async () => {
  api.exportPreview.mockResolvedValue({ ...preview, devices: 0 }); const { user } = setup(); const button = screen.getByRole('button', { name: 'Скачать выбранную проводку XLSX' }); await waitFor(() => expect(button).toBeEnabled()); await user.click(button); await waitFor(() => expect(saveDownload).toHaveBeenCalled()); await user.click(screen.getByRole('radio', { name: 'Фильтр устройств' })); expect(await screen.findByText('В выбранной области нет устройств')).toBeVisible(); expect(button).toBeDisabled();
});
it('retains the exact engineering filter after a failed export and retry', async () => {
  const filter = { q: '0001', noSystem: true, conditions: [{ field: 'device.cabinetName', operator: 'equals', value: '00001' }], sort: 'posDesignation', order: 'ASC' };
  api.download.mockRejectedValueOnce(new Error('Файл временно недоступен')); const { user } = setup('?wireExportMode=filter&wireExportFilter=' + encodeURIComponent(JSON.stringify(filter))); const button = screen.getByRole('button', { name: 'Скачать выбранную проводку XLSX' }); await waitFor(() => expect(button).toBeEnabled()); await user.click(button); expect(await screen.findByText('Файл временно недоступен')).toBeVisible(); await user.click(button); await waitFor(() => expect(saveDownload).toHaveBeenCalledTimes(1)); expect(api.download.mock.calls[0][1]).toEqual({ scope: { mode: 'filter', filter } }); expect(api.download.mock.calls[1][1]).toEqual(api.download.mock.calls[0][1]);
});
it('aborts a pending download on cancellation and ignores its delayed bytes after unmount', async () => {
  let signal: AbortSignal | undefined, finish!: (value: { blob: Blob; filename: string }) => void; api.download.mockImplementation((_project, _body, abort) => { signal = abort; return new Promise(resolve => { finish = resolve; }); });
  const { user, unmount } = setup(); const button = screen.getByRole('button', { name: 'Скачать выбранную проводку XLSX' }); await waitFor(() => expect(button).toBeEnabled()); await user.click(button); await user.click(await screen.findByRole('button', { name: 'Отменить скачивание проводки' })); expect(signal?.aborted).toBe(true); await waitFor(() => expect(button).toBeEnabled()); await user.click(button); unmount(); expect(signal?.aborted).toBe(true); await act(async () => { finish({ blob: new Blob(['old']), filename: 'old.xlsx' }); }); expect(saveDownload).not.toHaveBeenCalled();
});

it('rejects conflicting scope keys and wire UUIDs without falling back to the whole project',()=>{
 for(const raw of ['wireExportMode=selected&wireExportIds=b7777777-7777-4777-8777-000000000001','wireExportMode=all&wireExportMode=selected','wireExportMode=filter&wireExportFilter={bad','wireExportMode=selected&wireExportIds=1,0','wireExportMode=typo'])expect(wiringExportState(new URLSearchParams(raw),2).valid).toBe(false);
});
it('retains all 10000 canonical devices through scoped URL storage and rejects another account or project',()=>{
 const ids=Array.from({length:10000},(_,i)=>i+1),raw=new URLSearchParams({wireExportMode:'selected',wireExportIds:ids.join(',')}),changes=scopePatch(raw,2,wiringExportScopeSpec,{}),url=new URLSearchParams();for(const [key,value]of Object.entries(changes))if(value)url.set(key,value);expect(url.has('wireExportScope')).toBe(true);expect(wiringExportState(url,2).input).toMatchObject({success:true,data:{scope:{mode:'selected',deviceIds:ids}}});expect(wiringExportState(url,3).valid).toBe(false);localStorage.setItem('user',JSON.stringify({id:8}));expect(wiringExportState(url,2).valid).toBe(false);
});
it('does not request or download a broader scope from a broken address until explicit reset',async()=>{
 const {user,router}=setup('?wireExportMode=selected&wireExportIds=1,1');await screen.findByText('Некорректные параметры экспорта в URL');expect(api.exportPreview).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Скачать выбранную проводку XLSX'})).toBeDisabled();await user.click(screen.getByRole('button',{name:'Сбросить область экспорта'}));await waitFor(()=>expect(api.exportPreview).toHaveBeenCalledWith(2,{scope:{mode:'all'}},expect.any(AbortSignal)));expect(router.state.location.search).toBe('');
});
it('shows actual physical counts without treating incomplete connections as the count of missing ends',async()=>{
 setup();expect(await screen.findByText('Кабелей: 2')).toBeVisible();expect(screen.getByText('Проводников: 3')).toBeVisible();expect(screen.getByText('Незавершённых соединений: 1')).toBeVisible();expect(screen.queryByText(/Без физического канала:/)).not.toBeInTheDocument();
});
