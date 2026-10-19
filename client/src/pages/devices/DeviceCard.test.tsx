import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DeviceCard from './DeviceCard';
import { workspaceApi } from '../../workspace/api';
import type { DeviceDetail } from '../../workspace/api';
jest.mock('../../workspace/api', () => ({
  ...jest.requireActual('../../workspace/api'),
  workspaceApi: { list: jest.fn().mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 }), detail: jest.fn(), create: jest.fn(), update: jest.fn(), signals: jest.fn().mockResolvedValue([]) },
}));
const api = workspaceApi as jest.Mocked<typeof workspaceApi>;
const detail: DeviceDetail = { device: { id: 101, projectId: 1, posDesignation: '0001', deviceType: 'Датчик', description: 'Давление', dataCategory: 'kip', createdAt: null, updatedAt: '2026-09-30T10:00:00.000Z', signalCounts: { AI: 1, AO: 0, DI: 0, DO: 0 } }, kip: { manufacturer: 'Завод' }, zra: null, signals: [] };
function setup(id: number | 'new' = 101, readonly = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const onCreated = jest.fn();
  const router = createMemoryRouter([{ path: '/', element: <DeviceCard projectId={1} deviceId={id} readonly={readonly} onClose={jest.fn()} onCreated={onCreated} /> }]);
  // Keep modern Ant Design CSS out of jsdom's older selector parser; browser tests verify layout.
  const rendered = render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router} /></AntApp></QueryClientProvider></StyleProvider>);
  return { ...rendered, client, onCreated, user: userEvent.setup() };
}
beforeEach(() => { jest.clearAllMocks(); api.detail.mockResolvedValue(detail); });
it('keeps required-field errors beside the field and does not send an invalid create', async () => {
  const { user } = setup('new');
  await user.click(screen.getByRole('button', { name: /Сохранить/ }));
  expect(await screen.findAllByText('Обязательное поле')).toHaveLength(2);
  expect(api.create).not.toHaveBeenCalled();
});
it('maps a project designation conflict onto the designation input', async () => {
  api.update.mockRejectedValue({ response: { data: { error: { code: 'DEVICE_DUPLICATE', message: 'Обозначение занято', fieldErrors: { 'device.posDesignation': ['Обозначение должно быть уникальным в проекте'] } } } } });
  const { user } = setup();
  await user.click(await screen.findByRole('button', { name: /Редактировать/ }));
  const input = screen.getByRole('textbox', { name: 'Обозначение' });
  await user.clear(input); await user.type(input, '0002');
  await user.click(screen.getByRole('button', { name: /Сохранить/ }));
  expect(await screen.findByText('Обозначение должно быть уникальным в проекте')).toBeVisible();
  await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
  expect(api.update).toHaveBeenCalledWith(1, 101, expect.objectContaining({ expectedUpdatedAt: detail.device.updatedAt, device: expect.objectContaining({ posDesignation: '0002' }), kip: expect.objectContaining({ manufacturer: 'Завод' }) }));
});
it('creates a position with leading zeros and opens the canonical ID returned by the server', async () => {
  api.create.mockResolvedValue(detail);
  const { user, onCreated } = setup('new');
  await user.type(screen.getByRole('textbox', { name: 'Обозначение' }), '0001');
  await user.type(screen.getByRole('textbox', { name: 'Тип устройства' }), 'Датчик');
  await user.click(screen.getByRole('button', { name: /Сохранить/ }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(101));
  expect(api.create).toHaveBeenCalledWith(1, expect.objectContaining({ device: expect.objectContaining({ posDesignation: '0001', dataCategory: 'kip' }) }));
});
it('shows archived device values without edit and delete controls', async () => {
  setup(101, true);
  expect(await screen.findByRole('heading', { name: '0001' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Редактировать/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Удалить устройство/ })).not.toBeInTheDocument();
});

it('links the canonical device to its project-scoped physical contacts in an archive',async()=>{setup(101,true);expect(await screen.findByRole('link',{name:'Проводка устройства'})).toHaveAttribute('href','/projects/1/wiring?wireTab=points&wireDeviceId=101');});
