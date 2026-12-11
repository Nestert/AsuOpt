import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { Navigation } from './location';
import WorkspaceImport from './WorkspaceImport';

jest.mock('../services/api', () => ({ apiClient: { post: jest.fn() } }));

test('remapping CSV requires a fresh preview before writing into the active project', async () => {
  const data = { headers: ['Tag', 'Code'], mapping: { posDesignation: 'Tag' }, fields: [
    { key: 'posDesignation', label: 'Позиция' },
  ], sampleData: [{ Tag: 'TT1', Code: 'PT1' }], total: 1, added: 1, invalid: 0, duplicates: 0, notes: [] };
  (apiClient.post as jest.Mock).mockResolvedValue({ data });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Navigation><WorkspaceImport admin project={5} readonly={false} /></Navigation>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('Файл CSV'), {
    target: { files: [new File(['Tag,Code\nTT1,PT1'], 'data.csv')] },
  });
  fireEvent.click(screen.getByText('Проверить'));
  expect(await screen.findByText('Применить (1)')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Позиция'), { target: { value: 'Code' } });
  expect(screen.queryByText('Применить (1)')).toBeNull();
  fireEvent.click(screen.getByText('Проверить'));
  fireEvent.click(await screen.findByText('Применить (1)'));
  await screen.findByText(/Добавлено/);
  const calls = (apiClient.post as jest.Mock).mock.calls;
  expect(calls.map(([, form]) => form.get('action'))).toEqual(['preview', 'preview', 'apply']);
  expect(calls[2][0]).toBe('/v2/projects/5/import');
  expect(JSON.parse(calls[2][1].get('columnMap')).posDesignation).toBe('Code');
});
