import { render, screen, fireEvent } from '@testing-library/react';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { deviceService, kipService } from '../services/api';
import DeviceDetails from './DeviceDetails';

jest.mock('../services/api', () => ({
  deviceService: { getDeviceById: jest.fn(), updateDeviceById: jest.fn() },
  kipService: { updateKip: jest.fn() },
}));
jest.mock('./DeviceSignals', () => () => null);

function show(projectId: number) {
  (deviceService.getDeviceById as jest.Mock).mockResolvedValue({
    reference: {
      id: 11,
      projectId: 3,
      posDesignation: '001-ПТ',
      deviceType: 'Давление',
      description: 'Описание',
    },
    dataType: 'kip',
    kip: { id: 19, deviceReferenceId: 11, manufacturer: 'Завод' },
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <App>
        <DeviceDetails
          projectId={projectId}
          deviceId={11}
          readonly={false}
          onClose={jest.fn()}
          onAddInSystem={jest.fn()}
          onDeviceUpdated={jest.fn()}
          onDeviceDeleted={jest.fn()}
        />
      </App>
    </QueryClientProvider>,
  );
}
test('rejects details returned from another project', async () => {
  show(5);
  expect(await screen.findByText('Не удалось открыть устройство')).toBeVisible();
  expect(screen.queryByText('001-ПТ')).toBeNull();
});
test('only touched fields are submitted and partial failure keeps draft open', async () => {
  (deviceService.updateDeviceById as jest.Mock).mockResolvedValue({});
  (kipService.updateKip as jest.Mock).mockRejectedValue(new Error('test'));
  show(3);
  fireEvent.click(await screen.findByLabelText('Редактировать'));
  fireEvent.change(screen.getByLabelText('Описание'), { target: { value: 'Новое описание' } });
  fireEvent.click(screen.getByRole('tab', { name: 'КИП' }));
  fireEvent.change(screen.getByLabelText('Производитель'), { target: { value: 'Завод 2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText(/Часть данных сохранена/)).toBeVisible();
  expect(deviceService.updateDeviceById).toHaveBeenCalledWith(11, { description: 'Новое описание' });
  expect(kipService.updateKip).toHaveBeenCalledWith(19, { manufacturer: 'Завод 2' });
  expect(screen.getByLabelText('Производитель')).toHaveValue('Завод 2');
});
