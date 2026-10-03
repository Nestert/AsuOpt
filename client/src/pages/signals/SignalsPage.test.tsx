import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SignalsPage from './SignalsPage';
import { workspaceApi } from '../../workspace/api';
import { useAuth } from '../../contexts/AuthContext';
jest.mock('../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../contexts/ProjectContext', () => ({ useProject: () => ({ currentProjectId: 2 }) }));
jest.mock('../../workspace/api', () => ({
  ...jest.requireActual('../../workspace/api'),
  workspaceApi: { projectSignals: jest.fn(), signalCatalog: jest.fn(), summary: jest.fn(), createSignal: jest.fn(), updateSignal: jest.fn(), removeSignal: jest.fn() },
}));
const api = workspaceApi as jest.Mocked<typeof workspaceApi>;
const signal = { id: 11, name: 'Давление', type: 'AI', category: 'Датчик', description: null, voltage: null, connectionType: null, totalCount: 3 };
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createMemoryRouter([{ path: '/', element: <SignalsPage /> }]);
  render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router} /></AntApp></QueryClientProvider></StyleProvider>);
  return { user: userEvent.setup(), router };
}
beforeEach(() => {
  jest.clearAllMocks(); (useAuth as jest.Mock).mockReturnValue({ user: { role: 'user' } });
  api.projectSignals.mockResolvedValue({ items: [signal], total: 1, limit: 50, offset: 0 });
  api.signalCatalog.mockResolvedValue({ items: [signal], total: 1, limit: 50, offset: 0 });
  api.summary.mockResolvedValue({ AI: 3, AO: 0, DI: 0, DO: 0 });
});
it('uses a mandatory project for assignments and shows catalog editing only to administrators', async () => {
  const { user } = setup();
  expect(await screen.findByText('Давление')).toBeVisible();
  expect(api.projectSignals).toHaveBeenCalledWith(2, expect.objectContaining({ limit: 50, offset: 0 }), expect.any(AbortSignal));
  await user.click(screen.getByRole('tab', { name: 'Общий справочник' }));
  await waitFor(() => expect(api.signalCatalog).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 }), expect.any(AbortSignal)));
  expect(await screen.findByText('Определения общие для всех проектов. Их изменяет администратор.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Создать сигнал' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Удалить' })).not.toBeInTheDocument();
});
it('keeps validation and backend errors beside the signal name, retaining entered values', async () => {
  (useAuth as jest.Mock).mockReturnValue({ user: { role: 'admin' } });
  api.createSignal.mockRejectedValue({ response: { data: { error: { code: 'VALIDATION_ERROR', message: 'Проверьте имя', fieldErrors: { name: ['Имя отклонено'] } } } } });
  const { user } = setup(); await screen.findByText('Давление'); await user.click(screen.getByRole('tab', { name: 'Общий справочник' }));
  await user.click(await screen.findByRole('button', { name: 'Создать сигнал' }));
  const dialog = within(screen.getByRole('dialog'));
  await user.click(dialog.getByRole('button', { name: 'Сохранить' }));
  expect(await dialog.findByText('Обязательное поле')).toBeVisible(); expect(api.createSignal).not.toHaveBeenCalled();
  const input = dialog.getByRole('textbox', { name: 'Название сигнала' });
  await user.type(input, '00024'); await user.type(dialog.getByRole('textbox', { name: 'Описание сигнала' }), '4–20 мА, 24 В');
  await user.click(dialog.getByRole('button', { name: 'Сохранить' }));
  expect(await dialog.findByText('Имя отклонено')).toBeVisible();
  await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
  expect(input).toHaveValue('00024');
  expect(api.createSignal).toHaveBeenCalledWith(expect.objectContaining({ name: '00024', type: 'AI', description: '4–20 мА, 24 В' }));
});
