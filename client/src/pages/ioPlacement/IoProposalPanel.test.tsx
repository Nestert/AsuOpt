import { randomUUID } from 'node:crypto';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider, useSearchParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IoProposalPanel } from './IoProposalPanel';
import { useIoGuard } from './useIoGuard';
import { ioPlacementApi } from './api';
import { signalInstancesApi } from '../signalInstances/api';
import { ioProposalState, readProposalRequest, saveProposalRequest } from './ioProposalState';
import type { IoProposalPreview, IoProposalResult } from '../../../../server/src/contracts/ioProposal';
import type { SignalInstanceDto } from '../../../../server/src/contracts/signalInstances';
import type { ControllerDto } from '../../../../server/src/contracts/ioPlacement';
Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true });
jest.mock('./api', () => ({ ioPlacementApi: { proposalPreview: jest.fn(), proposalApply: jest.fn(), list: jest.fn(), get: jest.fn() } }));
jest.mock('../signalInstances/api', () => ({ signalInstancesApi: { list: jest.fn() } }));
const api = ioPlacementApi as jest.Mocked<typeof ioPlacementApi>, signals = signalInstancesApi as jest.Mocked<typeof signalInstancesApi>, uuid = (n: number) => '77777777-7777-4777-8777-' + String(n).padStart(12, '0');
const controller: ControllerDto = { id: uuid(800), projectId: 2, cabinetId: uuid(801), name: '00001_ПЛК', model: null, description: null, requiredReserve: null, stations: 1, createdBy: 1, createdAt: 'stamp', updatedAt: 'stamp' };
const instance = (n: number): SignalInstanceDto => ({ id: uuid(n), projectId: 2, deviceId: 101, signalId: 11, designation: String(n).padStart(5, '0'), definitionName: 'AI', ioType: 'AI', name: 'Signal ' + n, purpose: null, nature: 'physical', electricalInterface: '4–20 мА', measureUnit: null, rangeText: null, rangeMin: null, rangeMax: null, plc: 'Unrelated text', review: 'checked', reviewedBy: 1, reviewedAt: 'stamp', createdBy: 1, createdAt: 'stamp', updatedAt: 'stamp' });
const preview: IoProposalPreview = { wiringImpact:null, projectId: 2, controllerId: controller.id, controllerName: controller.name, proposed: 1, preserved: 1, unplaced: 1, allowed: false, allowPartial: false, previewToken: 'a'.repeat(64), rows: [{ instance: instance(1), previous: null, proposed: null, status: 'unplaced', reason: { code: 'INTERFACE_UNKNOWN', message: 'Интерфейсы неизвестны' } }], reserve: { required: { AI: 1, AO: 0, DI: 0, DO: 0 }, before: { canMeetAll: true, assignedReserve: { AI: 1, AO: 0, DI: 0, DO: 0 } }, after: { canMeetAll: true, assignedReserve: { AI: 1, AO: 0, DI: 0, DO: 0 } }, protectedChannels: [{ channelId: uuid(90), type: 'AI' }] }, assumptions: ['Существующие подключения сохраняются'] };
const result: IoProposalResult = { projectId: 2, controllerId: controller.id, operationId: uuid(900), assignments: [], preserved: 1, unplaced: 1 };
const search = '?ioProposal=1&ioProposalController=' + controller.id + '&ioProposalIds=' + uuid(1);
function setup(query = search, readonly = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  function Harness() { const [url, setUrl] = useSearchParams(), guard = useIoGuard(); return <IoProposalPanel project={2} readonly={readonly} url={url} guard={guard} close={() => setUrl(new URLSearchParams())} patch={changes => { const next = new URLSearchParams(url); for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); } setUrl(next); }} />; }
  const router = createMemoryRouter([{ path: '/', element: <Harness /> }], { initialEntries: ['/' + query] });
  return { ...render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router} /></AntApp></QueryClientProvider></StyleProvider>), user: userEvent.setup(), router, client };
}
beforeEach(() => { jest.clearAllMocks(); sessionStorage.clear(); localStorage.clear(); api.list.mockResolvedValue({ items: [controller], total: 1, limit: 25, offset: 0 }); api.get.mockResolvedValue(controller); signals.list.mockResolvedValue({ items: [instance(1)], total: 1, limit: 25, offset: 0 }); api.proposalPreview.mockResolvedValue(preview); api.proposalApply.mockResolvedValue(result); });
it('explains blocked rows and reserve and requires a new preview after explicit partial permission', async () => {
  const { user } = setup(); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); expect(await screen.findByText('Интерфейсы неизвестны')).toBeVisible(); expect(screen.getByText('Защита резерва')).toBeVisible(); expect(screen.getByRole('button', { name: 'Применить автоподбор' })).toBeDisabled();
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true, allowPartial: true }); await user.click(screen.getByRole('checkbox', { name: /Разрешить частичное/ })); expect(screen.queryByText('Интерфейсы неизвестны')).not.toBeInTheDocument(); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); expect(await screen.findByText('Разрешено частичное применение')).toBeVisible();
  expect(api.proposalPreview).toHaveBeenLastCalledWith(2, { controllerId: controller.id, instanceIds: [uuid(1)], allowPartial: true }, expect.any(AbortSignal));
});
it('keeps cross-page selection and short state after search while clearing obsolete preview', async () => {
  signals.list.mockImplementation(async (_project, params) => ({ items: [instance(params.offset ? 26 : 1)], total: 26, limit: 25, offset: params.offset })); const { user, router } = setup('?ioProposalController=' + controller.id);
  const first = await screen.findByText('00001', { exact: true }); await user.click(first.closest('tr')!.querySelector('input')!); await user.click(screen.getByTitle('2')); const second = await screen.findByText('00026', { exact: true }); await user.click(second.closest('tr')!.querySelector('input')!);
  expect(ioProposalState(new URLSearchParams(router.state.location.search), 2).instanceIds).toEqual([uuid(1), uuid(26)]); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); await screen.findByText('Интерфейсы неизвестны');
  await user.type(screen.getByRole('searchbox', { name: 'Поиск сигналов для подбора' }), '000'); await user.keyboard('{Enter}'); expect(screen.queryByText('Интерфейсы неизвестны')).not.toBeInTheDocument(); expect(ioProposalState(new URLSearchParams(router.state.location.search), 2).instanceIds).toEqual([uuid(1), uuid(26)]);
});
it('restores the exact request after a lost response and reload without generating another key', async () => {
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true }); api.proposalApply.mockRejectedValueOnce({ response: { status: 503, data: { error: { message: 'Ответ временно недоступен' } } } });
  const first = setup(); await first.user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); await first.user.click(await screen.findByRole('button', { name: 'Применить автоподбор' })); expect(await screen.findByText('Ответ временно недоступен')).toBeVisible(); const body = api.proposalApply.mock.calls[0][1], location = first.router.state.location.search;
  expect(readProposalRequest(2, new URLSearchParams(location).get('ioProposalRequest')).body).toEqual(body); expect(screen.getByRole('combobox', { name: 'Контроллер для подбора' })).toBeDisabled(); first.unmount();
  const reload = setup(location); expect(await screen.findByText('Запрос применения ещё не подтверждён')).toBeVisible(); await reload.user.click(screen.getByRole('button', { name: 'Восстановить результат подбора' })); expect(await screen.findByText('Применено подключений: 0. Сохранено: 1. Без подбора: 1.')).toBeVisible(); expect(api.proposalApply.mock.calls[1][1]).toEqual(body); expect(new URLSearchParams(reload.router.state.location.search).has('ioProposalRequest')).toBe(false); await waitFor(() => expect(readProposalRequest(2, body.requestKey).body).toBeUndefined());
});
it('clears a rejected stale request and requires a new server preview before applying', async () => {
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true }); api.proposalApply.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'IO_PREVIEW_STALE', message: 'Резерв изменён. Повторите проверку' } } } });
  const { user, router } = setup(); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); await user.click(await screen.findByRole('button', { name: 'Применить автоподбор' })); expect(await screen.findByText('Резерв изменён. Повторите проверку')).toBeVisible(); expect(screen.queryByRole('button', { name: 'Применить автоподбор' })).not.toBeInTheDocument(); expect(new URLSearchParams(router.state.location.search).get('ioProposalRequest')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); await user.click(await screen.findByRole('button', { name: 'Применить автоподбор' })); await screen.findByText('Применено подключений: 0. Сохранено: 1. Без подбора: 1.'); expect(api.proposalApply.mock.calls[1][1].requestKey).not.toBe(api.proposalApply.mock.calls[0][1].requestKey);
});
it('blocks pending close and duplicate apply, retains its recoverable request after unmount', async () => {
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true }); let finish!: (value: IoProposalResult) => void; api.proposalApply.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { user, router, unmount } = setup(); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); const button = await screen.findByRole('button', { name: 'Применить автоподбор' }); await user.dblClick(button); expect(api.proposalApply).toHaveBeenCalledTimes(1); expect(screen.getByRole('button', { name: 'Закрыть подбор' })).toBeDisabled(); const body = api.proposalApply.mock.calls[0][1]; expect(new URLSearchParams(router.state.location.search).get('ioProposalRequest')).toBe(body.requestKey);
  unmount(); await act(async () => finish(result)); expect(readProposalRequest(2, body.requestKey).body).toEqual(body);
});
it('aborts a preview and ignores delayed data after leaving the project component', async () => {
  let abort: AbortSignal | undefined, finish!: (value: IoProposalPreview) => void; api.proposalPreview.mockImplementation((_project, _body, signal) => { abort = signal; return new Promise(resolve => { finish = resolve; }); });
  const { user, unmount } = setup(); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); unmount(); expect(abort?.aborted).toBe(true); await act(async () => finish(preview)); expect(api.proposalApply).not.toHaveBeenCalled();
});
it('permits archive preview but only recovers an already sent exact request', async () => {
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true }); const first = setup(search, true); await first.user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); expect(await screen.findByRole('button', { name: 'Применить автоподбор' })).toBeDisabled(); first.unmount();
  const body = { controllerId: controller.id, instanceIds: [uuid(1)], allowPartial: false, previewToken: preview.previewToken, requestKey: uuid(600) }; saveProposalRequest(2, body); const second = setup(search + '&ioProposalRequest=' + body.requestKey, true); await second.user.click(screen.getByRole('button', { name: 'Восстановить результат подбора' })); await screen.findByText('Применено подключений: 0. Сохранено: 1. Без подбора: 1.'); expect(api.proposalApply).toHaveBeenCalledWith(2, body);
});
it('blocks missing recovery records and malformed selection until an explicit reset', async () => {
  const { user } = setup(search + '&ioProposalRequest=' + uuid(600)); expect(await screen.findByText(/Запрос применения недоступен/)).toBeVisible(); expect(screen.getByRole('button', { name: 'Проверить автоподбор' })).toBeDisabled(); expect(api.proposalApply).not.toHaveBeenCalled(); await user.click(screen.getByRole('button', { name: 'Сбросить параметры подбора' })); expect(await screen.findByText('Выберите контроллер и хотя бы один экземпляр сигнала')).toBeVisible();
});

it('keeps the original request after an expired-session response for later authenticated recovery', async () => {
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true }); api.proposalApply.mockRejectedValueOnce({ response: { status: 401, data: { error: { message: 'Сессия истекла' } } } });
  const { user, router } = setup(); await user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); await user.click(await screen.findByRole('button', { name: 'Применить автоподбор' })); await screen.findByText('Сессия истекла');
  const body = api.proposalApply.mock.calls[0][1]; expect(readProposalRequest(2, new URLSearchParams(router.state.location.search).get('ioProposalRequest')).body).toEqual(body); await user.click(screen.getByRole('button', { name: 'Восстановить результат подбора' })); await screen.findByText('Применено подключений: 0. Сохранено: 1. Без подбора: 1.'); expect(api.proposalApply.mock.calls[1][1]).toEqual(body);
});

it('retains a confirmed request until its URL is cleared even when cache refresh outlives the component', async () => {
  api.proposalPreview.mockResolvedValue({ ...preview, allowed: true }); const first = setup(); let finish!: () => void;
  const invalidate = jest.spyOn(first.client, 'invalidateQueries').mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  await first.user.click(screen.getByRole('button', { name: 'Проверить автоподбор' })); await first.user.click(await screen.findByRole('button', { name: 'Применить автоподбор' })); await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
  const body = api.proposalApply.mock.calls[0][1], location = first.router.state.location.search; expect(readProposalRequest(2, new URLSearchParams(location).get('ioProposalRequest')).body).toEqual(body);
  first.unmount(); await act(async () => finish()); expect(readProposalRequest(2, body.requestKey).body).toEqual(body);
  const reload = setup(location); await reload.user.click(screen.getByRole('button', { name: 'Восстановить результат подбора' })); await screen.findByText('Применено подключений: 0. Сохранено: 1. Без подбора: 1.'); expect(api.proposalApply.mock.calls[1][1]).toEqual(body);
});

it('requires explicit physical preservation, clears it on recheck and retains it in the recoverable request',async()=>{
  api.proposalPreview.mockResolvedValue({...preview,allowed:true,wiringImpact:{fingerprint:'b'.repeat(64),requiresConfirmation:true,counts:{circuits:1,connections:2,points:3,cores:0,cables:0,strips:0},circuits:[{id:uuid(70),label:'0001-Цепь',kind:'signal'}],connectionIds:[uuid(71),uuid(72)],pointIds:[uuid(73),uuid(74),uuid(75)]}});
  api.proposalApply.mockRejectedValueOnce({response:{status:503,data:{error:{message:'Потерян ответ с проводкой'}}}});
  const {user,router}=setup();await user.click(screen.getByRole('button',{name:'Проверить автоподбор'}));
  const apply=await screen.findByRole('button',{name:'Применить автоподбор'});expect(apply).toBeDisabled();
  await user.click(screen.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'}));expect(apply).toBeEnabled();
  await user.click(screen.getByRole('button',{name:'Проверить автоподбор'}));expect(await screen.findByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'})).not.toBeChecked();
  await user.click(screen.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'}));await user.click(screen.getByRole('button',{name:'Применить автоподбор'}));
  await screen.findByText('Потерян ответ с проводкой');const body=api.proposalApply.mock.calls[0][1];expect(body.wiringConfirmation).toBe('СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ');
  expect(readProposalRequest(2,new URLSearchParams(router.state.location.search).get('ioProposalRequest')).body).toEqual(body);
  await user.click(screen.getByRole('button',{name:'Восстановить результат подбора'}));await screen.findByText('Применено подключений: 0. Сохранено: 1. Без подбора: 1.');expect(api.proposalApply.mock.calls[1][1]).toEqual(body);
});
