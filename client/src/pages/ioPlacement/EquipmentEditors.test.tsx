import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ReserveEditor } from './ReserveEditor';
import { DefinitionEditor } from './DefinitionEditor';
import { DefinitionPanel } from './DefinitionPanel';
import { projectKey } from '../../workspace/api';
import { FamiliesField } from './FamiliesField';
import { ioPlacementApi } from './api';
import type { IoGuard } from './useIoGuard';
import type { ControllerDto, DefinitionDto, DefinitionVersionDto, ModuleDefinition } from '../../../../server/src/contracts/ioPlacement';
jest.mock('./api', () => ({ ioPlacementApi: { reserve: jest.fn(), publishDefinition: jest.fn(), createDefinition: jest.fn(), list: jest.fn(), get: jest.fn(), versions: jest.fn(), version: jest.fn(), archiveDefinition: jest.fn() } }));
const api = ioPlacementApi as jest.Mocked<typeof ioPlacementApi>, uuid = (n: number) => '77777777-7777-4777-8777-' + String(n).padStart(12, '0');
const guard: IoGuard = { dirty: true, busy: false, setDirty: jest.fn(), begin: jest.fn(), end: jest.fn(), leave: jest.fn(), complete: jest.fn() };
const controller: ControllerDto = { id: uuid(1), projectId: 2, cabinetId: uuid(2), name: '00001_ПЛК', model: null, description: null, requiredReserve: { AI: 1, AO: 0, DI: 1, DO: 0 }, stations: 1, createdBy: 1, createdAt: 'stamp', updatedAt: 'stamp' };
const content: ModuleDefinition = { name: '00001_Модуль', manufacturer: null, article: '0000123', family: 'FAMILY', occupiedSlots: 2, source: '  Синтетический паспорт\n00001 · 4–20 мА  ', channels: [{ label: '00', modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'one_of', values: ['4–20 мА'] } }] }, { label: '01', modes: [{ key: 'DI', ioType: 'DI', interfaces: { kind: 'unknown' } }] }] };
const definition: DefinitionDto = { id: uuid(3), projectId: 2, name: content.name, latestVersionId: uuid(4), versionCount: 1, installations: 1, archived: false, createdBy: 1, createdAt: 'stamp', updatedAt: 'stamp' };
const version: DefinitionVersionDto = { id: uuid(4), projectId: 2, definitionId: uuid(3), version: 1, content, createdBy: 1, createdAt: 'stamp' };
function setup(element: ReactNode, onClient?: (client: QueryClient) => void) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); onClient?.(client); render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp>{element}</AntApp></QueryClientProvider></StyleProvider>); return userEvent.setup(); }
beforeEach(() => jest.clearAllMocks());
it('keeps explicit reserve values and renders a server conflict beside AI', async () => {
  api.reserve.mockRejectedValue({ response: { data: { error: { message: 'Контроллер изменён', fieldErrors: { 'requiredReserve.AI': ['Резерв AI изменён другим инженером'] } } } } });
  const user = setup(<ReserveEditor project={2} controller={controller} guard={guard} close={jest.fn()} />); const input = await screen.findByLabelText('Резерв AI', { exact: true }); await user.clear(input); await user.type(input, '2'); await user.click(screen.getByRole('button', { name: 'Сохранить резерв' }));
  expect(await screen.findByText('Резерв AI изменён другим инженером')).toBeVisible(); expect(input).toHaveValue('2'); expect(api.reserve).toHaveBeenCalledWith(2, controller.id, { expectedUpdatedAt: 'stamp', requiredReserve: { AI: 2, AO: 0, DI: 1, DO: 0 } }); expect(guard.complete).not.toHaveBeenCalled();
});
it('removes a reserve setting explicitly without turning missing values into zero', async () => {
  api.reserve.mockResolvedValue({ ...controller, requiredReserve: null }); const user = setup(<ReserveEditor project={2} controller={controller} guard={guard} close={jest.fn()} />);
  await user.click(screen.getByRole('radio', { name: 'Не задан' })); await user.click(screen.getByRole('button', { name: 'Сохранить резерв' })); await waitFor(() => expect(api.reserve).toHaveBeenCalledWith(2, controller.id, { expectedUpdatedAt: 'stamp', requiredReserve: null }));
});
it('rejects duplicate nested channel labels before publishing any version', async () => {
  const user = setup(<DefinitionEditor project={2} definition={definition} version={version} guard={guard} close={jest.fn()} />); const field = screen.getByLabelText('Метка канала 2', { exact: true }); await user.clear(field); await user.type(field, '00'); await user.click(screen.getByRole('button', { name: 'Сохранить определение' }));
  expect(await screen.findByText('Метки каналов не должны повторяться')).toBeVisible(); expect(field).toHaveValue('00'); expect(api.publishDefinition).not.toHaveBeenCalled();
});
it('preserves an article with leading zeros and maps a nested publication error', async () => {
  api.publishDefinition.mockRejectedValue({ response: { data: { error: { message: 'Версия изменилась', fieldErrors: { 'content.channels.1.label': ['Метка канала уже занята'] } } } } });
  const user = setup(<DefinitionEditor project={2} definition={definition} version={version} guard={guard} close={jest.fn()} />); const article = screen.getByLabelText('Артикул', { exact: true }); await user.clear(article); await user.type(article, '0000124'); await user.click(screen.getByRole('button', { name: 'Сохранить определение' }));
  expect(await screen.findByText('Метка канала уже занята')).toBeVisible(); expect(article).toHaveValue('0000124'); expect(api.publishDefinition).toHaveBeenCalledWith(2, definition.id, { expectedLatestVersionId: version.id, content: { ...content, article: '0000124' } }); expect(guard.complete).not.toHaveBeenCalled();
});
it('distinguishes unknown slot families from an explicitly empty accepted list', async () => {
  const change = jest.fn(); function Controlled() { const [value, setValue] = useState<string[] | null>(null); return <FamiliesField value={value} onChange={next => { change(next); setValue(next); }} />; } const user = setup(<Controlled />); await user.click(screen.getByRole('radio', { name: 'Задать перечень' })); expect(change).toHaveBeenCalledWith([]); expect(screen.getByRole('combobox', { name: 'Перечень допустимых семейств' })).toBeVisible(); await user.click(screen.getByRole('radio', { name: 'Характеристики неизвестны' })); expect(change).toHaveBeenLastCalledWith(null); expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});

it('keeps the reserve draft and its original version after a background controller refresh', async () => {
  api.reserve.mockRejectedValue({ response: { data: { error: { message: 'Контроллер изменён' } } } });
  function Refreshed() { const [value, setValue] = useState(controller); return <><button onClick={() => setValue({ ...controller, updatedAt: 'new-stamp', requiredReserve: { AI: 9, AO: 9, DI: 9, DO: 9 } })}>Фоновое обновление</button><ReserveEditor project={2} controller={value} guard={guard} close={jest.fn()} /></>; }
  const user = setup(<Refreshed />), input = await screen.findByLabelText('Резерв AI', { exact: true }); await user.clear(input); await user.type(input, '2'); await user.click(screen.getByRole('button', { name: 'Фоновое обновление' })); expect(input).toHaveValue('2'); await user.click(screen.getByRole('button', { name: 'Сохранить резерв' }));
  await waitFor(() => expect(api.reserve).toHaveBeenCalledWith(2, controller.id, { expectedUpdatedAt: 'stamp', requiredReserve: { AI: 2, AO: 0, DI: 1, DO: 0 } })); expect(await screen.findByText('Контроллер изменён')).toBeVisible(); expect(input).toHaveValue('2');
});

it('keeps the catalogue draft and original publication version when its project cache updates', async () => {
  api.list.mockResolvedValue({ items: [definition], total: 1, limit: 25, offset: 0 }); api.get.mockResolvedValue(definition); api.versions.mockResolvedValue({ items: [version], total: 1, limit: 25, offset: 0 }); api.version.mockResolvedValue(version); api.publishDefinition.mockRejectedValue({ response: { data: { error: { message: 'Версия изменилась' } } } });
  let client!: QueryClient; const user = setup(<DefinitionPanel project={2} readonly={false} url={new URLSearchParams({ definitionId: definition.id, editDefinition: '1' })} patch={jest.fn()} guard={guard} />, value => { client = value; }); const article = await screen.findByLabelText('Артикул', { exact: true }); await user.clear(article); await user.type(article, '0000124');
  const nextVersion = { ...version, id: uuid(8), version: 2, content: { ...content, article: 'EXTERNAL' } }; api.version.mockResolvedValue(nextVersion);
  await act(async () => { client.setQueryData([...projectKey(2), 'io', 'version', nextVersion.id], nextVersion); client.setQueryData([...projectKey(2), 'io', 'definition', definition.id], { ...definition, latestVersionId: nextVersion.id, versionCount: 2 }); });
  expect(await screen.findByText('Характеристики версии 2')).toBeVisible(); expect(article).toHaveValue('0000124'); expect(screen.getByText('Основа: версия 1. Новая версия будет добавлена после текущей последней.')).toBeVisible(); await user.click(screen.getByRole('button', { name: 'Сохранить определение' }));
  await waitFor(() => expect(api.publishDefinition).toHaveBeenCalledWith(2, definition.id, { expectedLatestVersionId: version.id, content: { ...content, article: '0000124' } })); expect(await screen.findByText('Версия изменилась')).toBeVisible(); expect(article).toHaveValue('0000124');
});
