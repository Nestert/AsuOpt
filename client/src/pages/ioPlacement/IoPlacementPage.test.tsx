import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import IoPlacementPage from './IoPlacementPage';
import { ChannelCard } from './ChannelCard';
import { useIoGuard } from './useIoGuard';
import { SignalConnection } from './SignalConnection';
import { ioPlacementApi } from './api';
import type { IoSummary, ChannelAssignmentDto } from '../../../../server/src/contracts/ioPlacement';
jest.mock('../../contexts/ProjectContext', () => ({ useProject: () => ({ currentProjectId: 2, currentProject: { status: 'active' } }) }));
jest.mock('./api', () => ({ ioPlacementApi: { channels: jest.fn(), list: jest.fn(), summary: jest.fn(), audit: jest.fn(), forInstance: jest.fn(), channel:jest.fn() } }));
const api = ioPlacementApi as jest.Mocked<typeof ioPlacementApi>, id = '66666666-6666-4666-8666-000000000001';
const zero = { AI: 0, AO: 0, DI: 0, DO: 0 };
const summary: IoSummary = { canonicalCounts: { ...zero, AI: 4 }, detailedCounts: { ...zero, AI: 2 }, undetailedCounts: { ...zero, AI: 2 }, physicalCounts: { ...zero, AI: 1 }, logicalCounts: { ...zero, AI: 1 }, networkCounts: zero, unclassifiedCounts: zero, unassignedPhysical: { ...zero, AI: 1 }, controllers: [] };
function setup(route: string, element = <IoPlacementPage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createMemoryRouter([{ path: '/projects/:projectId/io/:channelId?', element }], { initialEntries: [route] });
  render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router} /></AntApp></QueryClientProvider></StyleProvider>);
  return { user: userEvent.setup(), router, client };
}
beforeEach(() => { jest.clearAllMocks(); api.channels.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 }); api.list.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 }); api.summary.mockResolvedValue(summary); api.forInstance.mockResolvedValue(null); });
it('keeps project, pagination and exact channel filters in the query', async () => {
  setup('/projects/2/io?q=0001&ioType=AI&state=free&controllerId=' + id + '&page=2');
  await screen.findByText('Каналы не найдены. Установите модули в структуре I/O или измените фильтры.');
  expect(api.channels).toHaveBeenCalledWith(2, expect.objectContaining({ q: '0001', ioType: 'AI', state: 'free', controllerId: id, limit: 25, offset: 25 }), expect.any(AbortSignal));
  expect(screen.getByLabelText('Поиск каналов')).toHaveValue('0001');
});
it('rejects an invalid URL before fetching and explicitly resets filters', async () => {
  const { user, router } = setup('/projects/2/io?controllerId=invalid');
  expect(await screen.findByText('Некорректные параметры URL')).toBeVisible(); expect(api.channels).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Сбросить фильтры' })); await waitFor(() => expect(api.channels).toHaveBeenCalled()); expect(router.state.location.search).toBe('');
});
it('shows logical and unresolved demand separately from installed capacity', async () => {
  setup('/projects/2/io?tab=capacity'); await screen.findByText('Потребность в I/O');
  expect(await screen.findByText('Логические', { exact: true })).toBeVisible(); expect(screen.getByText('Остаток без детализации', { exact: true })).toBeVisible(); expect(screen.getByText('Контроллеры ещё не созданы')).toBeVisible(); expect(api.summary).toHaveBeenCalledWith(2, expect.any(AbortSignal));
});
it('reads the exact instance connection in its project and links its channel', async () => {
  const assignment: ChannelAssignmentDto = { id, projectId: 2, instanceId: id, channelId: id, controllerId: id, channelLabel: '0001', modeKey: 'AI', address: '00001', pinned: true, designation: '00001', engineeringName: '00001_AI', ioType: 'AI', createdBy: 1, createdAt: 'stamp', updatedAt: 'stamp', path: { cabinetId: id, cabinet: 'Шкаф', controllerId: id, controller: 'ПЛК', stationId: id, station: 'Станция', moduleId: id, module: 'Модуль', slotLabels: ['01'] } };
  api.forInstance.mockResolvedValue(assignment); setup('/projects/2/io', <SignalConnection project={2} instanceId={id} />);
  expect(await screen.findByRole('link', { name: 'Шкаф / ПЛК / Станция / Модуль / 0001' })).toHaveAttribute('href', '/projects/2/io/' + id); expect(screen.getByText('Закреплено', { exact: true })).toBeVisible(); expect(api.forInstance).toHaveBeenCalledWith(2, id, expect.any(AbortSignal));
});
it('retries a failed connection read and then offers channel selection', async () => {
  api.forInstance.mockRejectedValueOnce(new Error('Связь временно недоступна')); const { user } = setup('/projects/2/io', <SignalConnection project={2} instanceId={id} />);
  await screen.findByText('Связь временно недоступна'); await user.click(screen.getByRole('button', { name: 'Повторить' })); expect(await screen.findByRole('link', { name: 'Выбрать канал' })).toHaveAttribute('href', '/projects/2/io?instanceId=' + id);
});

it('links an archived channel to its actual physical points with an explicit project and channel UUID',async()=>{
 api.channel.mockResolvedValue({id,projectId:2,label:'01',ordinal:0,modes:[],unknownInterfaces:false,assignment:null,path:{cabinetId:id,cabinet:'Шкаф',controllerId:id,controller:'ПЛК',stationId:id,station:'Станция',moduleId:id,module:'Модуль',slotLabels:['01']}});
 function ReadOnlyChannel(){const guard=useIoGuard();return <ChannelCard project={2} id={id} readonly guard={guard} close={()=>{}}/>;}
 setup('/projects/2/io/'+id,<ReadOnlyChannel/>);expect(await screen.findByRole('link',{name:'Контакты канала'})).toHaveAttribute('href','/projects/2/wiring?wireTab=points&wireChannelId='+id);
});
