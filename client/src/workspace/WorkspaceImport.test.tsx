import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { Navigation } from './location';
import WorkspaceImport from './WorkspaceImport';

jest.mock('../services/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));

const fields = [
  { key: 'posDesignation', label: 'Позиция', required: true, example: 'PT-101', aliases: ['Позиция', 'Тег'], format: 'Текст' },
  { key: 'deviceType', label: 'Тип прибора', required: true, example: 'Датчик давления', aliases: ['Тип прибора'], format: 'Текст' },
];
const data = {
  headers: ['Tag', 'Code', 'Type'], mapping: { posDesignation: 'Tag', deviceType: 'Type' }, fields,
  sampleData: [{ Tag: 'TT1', Code: 'PT1', Type: 'Датчик' }], total: 1, added: 1, invalid: 0, duplicates: 0,
  notes: [], missing: [], unused: ['Code'], shared: [], rowErrors: [], token: 'preview-hash',
};

function openImport() {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { fields, format: 'CSV в UTF-8', duplicates: 'Повторы пропускаются.' } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Navigation><WorkspaceImport admin project={5} readonly={false} /></Navigation>
    </QueryClientProvider>,
  );
}

function checkFile() {
  fireEvent.change(screen.getByLabelText('Файл CSV'), {
    target: { files: [new File(['Tag,Code,Type\nTT1,PT1,Датчик'], 'data.csv')] },
  });
  fireEvent.click(screen.getByText('Проверить'));
}

afterEach(() => jest.clearAllMocks());

test('shows field requirements and downloads both CSV templates before upload', async () => {
  openImport();
  expect(await screen.findByText(/CSV в UTF-8/)).toBeVisible();
  expect(screen.getByText('PT-101;Датчик давления')).toBeVisible();
  fireEvent.click(screen.getByText(/Все поля/));
  expect(screen.getByText(/Тег/)).toBeVisible();
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const create = URL.createObjectURL;
  URL.createObjectURL = () => 'blob:template';
  try {
    for (const [name, variant] of [[/Только обязательные/, 'minimal'], [/Все столбцы/, 'full']] as const) {
      (apiClient.get as jest.Mock).mockResolvedValueOnce({ data: new Blob() });
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(apiClient.get).toHaveBeenCalledWith('/v2/projects/5/import/template', {
        responseType: 'blob', params: { kind: 'kip', variant },
      });
      click.mockClear();
    }
  } finally {
    click.mockRestore();
    URL.createObjectURL = create;
  }
});

test('keeps shared and unused columns visible while fixing missing required fields', async () => {
  openImport();
  (apiClient.post as jest.Mock).mockResolvedValue({
    data: { ...data, mapping: { deviceType: 'Type' }, missing: ['posDesignation'], unused: ['Tag', 'Code'], invalid: 1, added: 0 },
  });
  checkFile();
  expect(await screen.findByText(/Не сопоставлены обязательные поля/)).toBeInTheDocument();
  expect(screen.getByLabelText('Позиция')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText(/Не используются/)).toHaveTextContent('Tag');
  fireEvent.change(screen.getByLabelText('Позиция'), { target: { value: 'Type' } });
  expect(screen.getByText(/Несколько полей/)).toHaveTextContent('Type');
  expect(screen.queryByText(/Не сопоставлены обязательные поля/)).toBeNull();
  expect(screen.queryByText(/Применить/)).toBeNull();
});

test('reports row number, problem and correction separately from file errors', async () => {
  openImport();
  (apiClient.post as jest.Mock).mockRejectedValueOnce({ response: { data: { message: 'Не закрыты кавычки', error: { code: 'CSV_FORMAT' } } } })
    .mockResolvedValueOnce({ data: { ...data, invalid: 1, added: 0,
      rowErrors: [{ key: 'deviceType', line: 4, column: 'Type', problem: 'Нет типа', action: 'Заполните тип.' }] } });
  checkFile();
  expect(await screen.findByText(/Структура CSV/)).toBeInTheDocument();
  expect(screen.getByText(/Не закрыты кавычки/)).toBeInTheDocument();
  checkFile();
  expect(await screen.findByText('Нет типа')).toBeInTheDocument();
  expect(screen.getByText('4')).toBeInTheDocument();
  expect(screen.getByText('Заполните тип.')).toBeInTheDocument();
  expect(screen.getByLabelText('Тип прибора')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByText(/Применить/)).toBeNull();
});

test('category assignment stays available without CSV', async () => {
  openImport();
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { ...data, fields: null, headers: null, sampleData: null, mapping: {} } });
  fireEvent.change(screen.getByLabelText(/Данные/), { target: { value: 'assign' } });
  expect(screen.queryByLabelText('Файл CSV')).toBeNull();
  fireEvent.click(screen.getByText('Проверить'));
  expect(await screen.findByText('Применить (1)')).toBeInTheDocument();
});

test('remapping CSV requires a fresh preview before writing into the active project', async () => {
  openImport();
  (apiClient.post as jest.Mock).mockResolvedValue({ data });
  checkFile();
  expect(await screen.findByText('Применить (1)')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Позиция'), { target: { value: 'Code' } });
  expect(screen.queryByText('Применить (1)')).toBeNull();
  fireEvent.click(screen.getByText('Проверить'));
  fireEvent.click(await screen.findByText('Применить (1)'));
  await screen.findByText(/Добавлено/);
  const calls = (apiClient.post as jest.Mock).mock.calls;
  expect(calls.map(([, form]) => form.get('action'))).toEqual(['preview', 'preview', 'apply']);
  expect(calls[2][2].headers['If-Match']).toBe('preview-hash');
  expect(calls[2][0]).toBe('/v2/projects/5/import');
  expect(JSON.parse(calls[2][1].get('columnMap')).posDesignation).toBe('Code');
});
