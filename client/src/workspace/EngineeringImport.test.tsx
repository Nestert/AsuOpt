import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { Navigation } from './location';
import WorkspaceImport from './WorkspaceImport';
import type { BookReport } from './workbookTypes';

jest.mock('../services/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));
const saved: BookReport = {
  token: '', files: [], sources: [{ kind: 'p7', name: 'Стенд.xlsx', rows: 1 }],
  problems: [], matches: [], equipment: [], signals: [], definitions: 1, groups: 1,
  templates: [{ row: 8, group: 'TEST-A', name: 'Состояние', type: 'DI', component: 'S1', suffix: 'Run',
    template: '<отд>_<обор>_Run', unit: '', basis: 'Проверка', description: 'Включено' }],
  reserve: 20, cabinets: [{ name: 'Шкаф-01', io: [21, 0, 0, 0], reserved: [26, 0, 0, 0], modules: [2, 0, 0, 0], typical: 1 }],
  changes: [], history: [{ id: 1, recorded: '2026-01-01', actor: 'Тест', summary: 'Пробный импорт' }], applied: false,
};
const preview: BookReport = {
  ...saved, token: 'check-1',
  files: [{ kind: 'list-kip', sheets: ['Перечень КИП', 'Лист 2'], sheet: 'Перечень КИП', header: 2, hidden: 1,
    columns: ['A · Позиция', 'B · Код'], mapping: { posDesignation: 1 }, examples: [['PT-1', 'PT-2']],
    fields: [{ key: 'posDesignation', label: 'Позиция', required: true }, { key: 'description', label: 'Описание', required: false }] }],
  matches: [{ kind: 'list-kip', row: 4, tag: 'PT-2', aliases: ['PT-1'], match: 'Только компонент',
    owners: ['P-1'], equipment: 1, signals: [2], extra: { Зона: 'Линия 5' } }],
  problems: [{ level: 'warning', sheet: 'Перечень КИП', row: 4, code: 'pair', message: 'Проверьте пару' }],
  changes: [
    { status: 'conflict', key: 'patch', tag: 'PT-2', details: ['Описание изменено'], documents: ['Схема 1'], loops: 2 },
    { status: 'missing', key: 'keep', tag: 'PT-3', details: [], documents: [], loops: 0 },
    { status: 'new', key: 'add', tag: 'PT-4', details: [], documents: [], loops: 0 },
  ],
};

async function openBooks() {
  (apiClient.get as jest.Mock).mockImplementation(async (url: string) => ({
    data: url.endsWith('/books') ? saved : { fields: [], format: '', duplicates: '' },
  }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Navigation><WorkspaceImport admin project={5} readonly={false} /></Navigation>
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Книги Excel' }));
  await screen.findByText('Стенд.xlsx');
}
function upload() {
  fireEvent.change(screen.getByLabelText('Файлы Excel'), {
    target: { files: [new File(['sample'], 'Приборы.xlsx')] },
  });
  fireEvent.click(screen.getByText('Проверить книги'));
}
afterEach(() => jest.clearAllMocks());

test('group rows expose the P7 template before generating assignments', async () => {
  await openBooks();
  fireEvent.click(screen.getByRole('button', { name: 'Шаблоны П7 · 1' }));
  expect(screen.getByText('<отд>_<обор>_Run')).toBeVisible();
  expect(screen.getByText('S1')).toBeVisible();
});

test('saved cabinet totals and history are available before uploading; reserve is project scoped', async () => {
  await openBooks();
  fireEvent.click(screen.getByText(/Шкафы и модули/));
  const row = screen.getByRole('row', { name: /Шкаф-01/ });
  expect(within(row).getByText('21')).toBeVisible();
  expect(within(row).getByText('26')).toBeVisible();
  expect(within(row).getByText('2')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Резерв, %'), { target: { value: '35' } });
  fireEvent.click(screen.getByText('Пересчитать'));
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/v2/projects/5/import/books',
    expect.objectContaining({ params: { reserve: 35 } })));
  fireEvent.click(await screen.findByText(/История/));
  expect(await screen.findByText('Пробный импорт')).toBeVisible();
});

test('only checked changes apply with reviewed options, warnings and latest preview hash', async () => {
  await openBooks();
  (apiClient.post as jest.Mock).mockResolvedValueOnce({ data: preview })
    .mockResolvedValueOnce({ data: { ...preview, token: 'check-2' } })
    .mockResolvedValueOnce({ data: { applied: true, summary: 'Подтверждено изменений 1' } });
  upload();
  expect(await screen.findByText('Проверьте пару')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Применить импорт' })).toBeDisabled();
  fireEvent.click(screen.getByText(/Сопоставление ·/));
  fireEvent.click(screen.getByText(/Доп. поля/));
  expect(screen.getByText('Линия 5')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Основной тэг, строка 4'), { target: { value: 'PT-1' } });
  expect(screen.queryByText('Применить импорт')).toBeNull();
  fireEvent.change(screen.getByLabelText('Описание'), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Проверить книги'));
  await screen.findByText('Применить импорт');
  fireEvent.click(screen.getByText(/Изменения ·/));
  expect(screen.getByText('Схема 1')).toBeVisible();
  expect(screen.queryByLabelText('Принять PT-3')).toBeNull();
  expect(screen.queryByLabelText('Принять PT-4')).toBeNull();
  fireEvent.click(screen.getByLabelText('Принять PT-2'));
  fireEvent.click(screen.getByLabelText(/Предупреждения проверены/));
  fireEvent.click(screen.getByText('Применить импорт'));
  await screen.findByText(/Импорт выполнен/);
  expect(screen.getByText('Подтверждено изменений 1')).toBeVisible();
  const calls = (apiClient.post as jest.Mock).mock.calls;
  expect(calls.map(([, form]) => form.get('action'))).toEqual(['preview', 'preview', 'apply']);
  const [url, form, config] = calls[2];
  expect(url).toBe('/v2/projects/5/import/books');
  expect(config.headers['If-Match']).toBe('check-2');
  expect(form.get('options')).toBe(calls[1][1].get('options'));
  expect(JSON.parse(form.get('options'))[0]).toMatchObject({ primary: { 4: 'PT-1' }, mapping: { description: 2 } });
  expect(form.get('acknowledge')).toBe('yes');
  expect(JSON.parse(form.get('accept'))).toEqual(['patch']);
  expect(form.get('file').name).toBe('Приборы.xlsx');
  expect(screen.getByText('Стенд.xlsx')).toBeVisible();
});

test('invalid rows block applying, changing profile clears sheet and column overrides', async () => {
  await openBooks();
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { ...preview, problems: [{ ...preview.problems[0], level: 'error' }] } });
  upload();
  expect(await screen.findByText('Проверьте пару')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Применить импорт' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Строка заголовков'), { target: { value: '4' } });
  fireEvent.change(screen.getByLabelText('Профиль Приборы.xlsx'), { target: { value: 'zra' } });
  fireEvent.click(screen.getByText('Проверить книги'));
  await screen.findByText('Применить импорт');
  expect(JSON.parse((apiClient.post as jest.Mock).mock.calls[1][1].get('options'))).toEqual([{ kind: 'zra' }]);
});

test('two profiles keep file order, paired tags can be isolated and hierarchy follows parent tags', async () => {
  await openBooks();
  const item = { tag: 'P-1', parent: 'UNIT', row: 2, name: 'Насос', area: 'Вода', status: '', category: 'Насосы', group: 'N' };
  (apiClient.post as jest.Mock).mockResolvedValue({ data: {
    ...preview, files: [...preview.files, { kind: 'p7', sheets: ['Оборудование'], fields: null, columns: null, examples: null, hidden: 0 }],
    matches: [...Array.from({ length: 25 }, (_, i) => ({ ...preview.matches[0], row: i + 5, tag: 'Single-' + i, aliases: [] })), ...preview.matches],
    equipment: [item, { ...item, row: 3, tag: 'PT-1', parent: 'P-1', name: 'Датчик' }],
  } });
  fireEvent.change(screen.getByLabelText('Файлы Excel'), {
    target: { files: [new File(['one'], 'Один.xlsx'), new File(['two'], 'Два.xlsx')] },
  });
  fireEvent.change(screen.getByLabelText('Профиль Два.xlsx'), { target: { value: 'p7' } });
  fireEvent.click(screen.getByText('Проверить книги'));
  fireEvent.click(await screen.findByText(/Сопоставление ·/));
  expect(screen.queryByLabelText('Основной тэг, строка 4')).toBeNull();
  fireEvent.click(screen.getByLabelText(/Только составные тэги/));
  expect(screen.getByLabelText('Основной тэг, строка 4')).toHaveValue('PT-2');
  fireEvent.click(screen.getByText(/Оборудование ·/));
  expect(screen.getByText('UNIT / P-1')).toBeVisible();
  const form = (apiClient.post as jest.Mock).mock.calls[0][1];
  expect(form.getAll('file').map((file: File) => file.name)).toEqual(['Один.xlsx', 'Два.xlsx']);
  expect(JSON.parse(form.get('options'))).toEqual([{ kind: 'auto' }, { kind: 'p7' }]);
});
