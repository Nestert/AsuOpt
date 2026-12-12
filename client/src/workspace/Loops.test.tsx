import { fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Navigation } from './location';
import { Loops, loopChanges } from './Loops';
import { Checks } from './PilotPanels';
import { apiClient } from '../services/api';

jest.mock('../services/api', () => ({ apiClient: { get: jest.fn(), put: jest.fn() } }));

const row = {
  referenceId: 10,
  signalId: 1,
  ordinal: 2,
  revision: 3,
  type: 'AI',
  posDesignation: 'PT1',
  name: 'Давление',
  nature: 'physical',
  variable: 'PT_P',
  links: [{ documentId: 9, versionId: 11, version: 2, page: 7, name: 'Схема' }],
};

function openPassport(readonly: boolean, item = row) {
  window.history.replaceState(null, '', '/?project=1&section=loops&ref=10&signal=1&ordinal=2');
  (apiClient.get as jest.Mock).mockImplementation(async (url: string) => ({
    data: url.endsWith('/passport') ? item : { items: [item], total: 1 },
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App>
        <Navigation>
          <Loops project={1} readonly={readonly} admin={false} />
        </Navigation>
      </App>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  window.history.replaceState(null, '', '/');
  jest.clearAllMocks();
});

test('a P7 finding opens its exact signal occurrence', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: {
    total: 1, items: [{ deviceId: 10, signalId: 7, ordinal: 2, name: 'PT · X', message: 'П7' }],
  } });
  render(<QueryClientProvider client={new QueryClient()}>
    <App><Navigation><Checks project={1} readonly={false} admin={false} tasks={false} /></Navigation></App>
  </QueryClientProvider>);
  fireEvent.click(await screen.findByText('PT · X'));
  const query = new URLSearchParams(window.location.search);
  expect([query.get('section'), query.get('ref'), query.get('signal'), query.get('ordinal')])
    .toEqual(['loops', '10', '7', '2']);
});

test('archived passports still open the exact device drawing version and sheet', async () => {
  openPassport(true);
  const link = await screen.findByText('Схема · v2 · лист 7');
  expect(screen.queryByText('Сохранить')).not.toBeInTheDocument();
  fireEvent.click(link);
  expect(window.location.search).toContain('section=documents');
  expect(window.location.search).toContain('doc=9');
  expect(window.location.search).toContain('version=11');
  expect(window.location.search).toContain('sheet=7');
});

test('a stale placement keeps the operator draft visible', async () => {
  (apiClient.put as jest.Mock).mockRejectedValue({ response: { data: { message: 'Данные изменились' } } });
  openPassport(false);
  const field = await screen.findByLabelText('Переменная ПЛК');
  fireEvent.change(field, { target: { value: 'PT_VALUE' } });
  fireEvent.click(screen.getByText('Сохранить'));
  expect(await screen.findByText('Данные изменились')).toBeInTheDocument();
  expect(field).toHaveValue('PT_VALUE');
});

test('device history names the exact occurrence and changed connection fields', () => {
  const before = { name: 'Давление', ordinal: 2, type: 'AI', cable: 'K1', terminal: 'XT:1' };
  const text = loopChanges(before, { ...before, terminal: 'XT:2' });
  expect(text).toContain('AI №2');
  expect(text).toContain('Клемма');
  expect(text).toContain('XT:1');
  expect(text).toContain('XT:2');
  expect(text).not.toContain('Кабель');
});

test.each([['NET', 'network'], ['VAR', 'logical']])('%s cannot consume a physical channel', async (type, nature) => {
  openPassport(false, { ...row, type, nature: '' });
  const field = await screen.findByLabelText('Переменная ПЛК');
  expect(screen.queryByLabelText('Канал')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Жила')).not.toBeInTheDocument();
  fireEvent.change(field, { target: { value: 'READING' } });
  fireEvent.click(screen.getByText('Сохранить'));
  expect(apiClient.put).toHaveBeenCalledWith('/v2/projects/1/loops',
    expect.objectContaining({ values: expect.objectContaining({ nature, variable: 'READING' }) }));
});
