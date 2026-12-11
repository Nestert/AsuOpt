import { fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Navigation } from './location';
import { Loops, loopChanges } from './Loops';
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

function openPassport(readonly: boolean) {
  window.history.replaceState(null, '', '/?project=1&section=loops&ref=10&signal=1&ordinal=2');
  (apiClient.get as jest.Mock).mockImplementation(async (url: string) => ({
    data: url.endsWith('/passport') ? row : { items: [row], total: 1 },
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
