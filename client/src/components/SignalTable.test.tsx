import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient, deviceTypeSignalService } from '../services/api';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import SignalTable from '../components/SignalTable';

jest.mock('../services/api', () => ({
  apiClient: { get: jest.fn() },
  deviceTypeSignalService: { getSignalsSummary: jest.fn() },
}));
beforeEach(() => {
  (deviceTypeSignalService.getSignalsSummary as jest.Mock).mockResolvedValue({
    deviceTypeSignals: [
      {
        deviceType: 'PLC',
        aiCount: 10,
        aoCount: 5,
        diCount: 20,
        doCount: 15,
      },
    ],
    summary: { totalDevices: 1, totalAI: 10, totalAO: 5, totalDI: 20, totalDO: 15, totalSignals: 50 },
  });
});

describe('SignalTable', () => {
  it('shows the admin a project-specific trace of excluded assignments', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({
      data: [{ id: 77, deviceId: 1, signalId: 2, reason: 'ambiguous_device' }],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SignalTable projectId={42} admin />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText('Проверить назначения'));
    expect(await screen.findByText('Повтор обозначения устройства')).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('/signals/diagnostics', { params: { projectId: 42 } });
  });
  it('renders signal table with data', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SignalTable projectId={1} />
      </QueryClientProvider>,
    );

    // Ждем загрузки данных
    await waitFor(() => {
      expect(screen.getByText('Сводная таблица сигналов по типам устройств')).toBeInTheDocument();
    });

    expect(screen.getByText('Автоматический подсчет сигналов')).toBeInTheDocument();
  });

  it('requests the selected project and renders its values', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SignalTable projectId={42} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('PLC')).toBeInTheDocument();
    expect(deviceTypeSignalService.getSignalsSummary).toHaveBeenCalledWith(42);
    expect(screen.getAllByText('50')).toHaveLength(2);
  });
});
