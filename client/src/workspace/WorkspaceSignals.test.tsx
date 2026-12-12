import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Navigation } from './location';
import WorkspaceSignals from './WorkspaceSignals';
import { apiClient } from '../services/api';

jest.mock('../services/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));

function openSignals(admin: boolean, readonly: boolean, items: unknown[] = [], extra = {}) {
  (apiClient.get as jest.Mock).mockResolvedValue({
    data: { items, total: items.length, totals: { AI: items.length ? 5 : 0, AO: 0, DI: 0, DO: 0, ...extra } },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App>
        <Navigation>
          <WorkspaceSignals project={3} readonly={readonly} admin={admin} />
        </Navigation>
      </App>
    </QueryClientProvider>,
  );
}
afterEach(() => jest.clearAllMocks());

test('network and calculated signals filter separately from physical channels', async () => {
  openSignals(false, false, [
    { id: 1, type: 'AI', name: 'Давление', devices: 1, quantity: 5 },
    { id: 2, type: 'NET', name: 'Протокол', devices: 1, quantity: 2 },
    { id: 3, type: 'VAR', name: 'Сумма', devices: 1, quantity: 1 },
  ], { NET: 2, VAR: 1 });
  expect(await screen.findByText('Назначено в проекте · 8')).toBeInTheDocument();
  expect(screen.getByText('Физические I/O · 5')).toBeInTheDocument();
  fireEvent.click(screen.getByText('NET · 2'));
  expect(screen.getByText('Протокол')).toBeInTheDocument();
  expect(screen.queryByText('Давление')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('VAR · 1'));
  expect(screen.queryByText('Протокол')).not.toBeInTheDocument();
  expect(screen.getByText('Сумма')).toBeInTheDocument();
});

test('an administrator can seed an empty project with a signal', async () => {
  openSignals(true, false);
  fireEvent.click(await screen.findByText('Добавить сигнал'));
  fireEvent.change(screen.getByLabelText('Название сигнала'), { target: { value: 'Давление' } });
  fireEvent.click(screen.getByText('Сохранить'));
  await waitFor(() =>
    expect(apiClient.post).toHaveBeenCalledWith(
      '/v2/projects/3/signals',
      expect.objectContaining({ name: 'Давление', type: 'AI' }),
    ),
  );
});

test.each([[true, true], [false, false]])('readonly and non-admin users can only view and export', async (admin, readonly) => {
  openSignals(admin, readonly, [{ id: 1, name: 'Температура', type: 'AI', quantity: 5, devices: 2 }]);
  expect(await screen.findByText('Температура')).toBeInTheDocument();
  expect(screen.getByText('AI · 5')).toBeInTheDocument();
  expect(screen.queryByText('Добавить сигнал')).not.toBeInTheDocument();
  expect(screen.queryByText('Изменить')).not.toBeInTheDocument();
  expect(screen.getByText('Реестр XLSX')).toBeInTheDocument();
});
