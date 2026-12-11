import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { Navigation } from './location';
import { PdfAudit } from './PdfAudit';

jest.mock('../services/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }));

async function openAudit(readonly = false) {
  const documents = [5, 4].map((versionId) => ({
    documentId: 3,
    name: 'Подача воды',
    versionId,
    version: versionId - 3,
  }));
  (apiClient.get as jest.Mock).mockImplementation(async (path: string) => ({
    data: path.endsWith('/catalog')
      ? { documents }
      : {
          current: path.endsWith('/5'),
          token: 'snapshot',
          warnings: [],
          rows: [10, 11].map((referenceId) => ({
            referenceId,
            tag: 'PT-' + referenceId,
            page: 2,
            status: 'match',
            selectable: true,
          })),
        },
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Navigation>
        <PdfAudit project={1} readonly={readonly} admin={false} />
      </Navigation>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText('Сверить PDF'));
  await screen.findByText('PT-10');
}
afterEach(() => {
  window.history.replaceState(null, '', '/');
  jest.clearAllMocks();
});

test('PDF confirmation sends only checked links and keeps stale changes out of the registry', async () => {
  (apiClient.post as jest.Mock).mockRejectedValue({ response: { data: { message: 'Повторите сверку' } } });
  await openAudit();
  expect(apiClient.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Выбрать PT-10 · лист 2'));
  fireEvent.click(screen.getByText('Подтвердить связи (1)'));
  await waitFor(() =>
    expect(apiClient.post).toHaveBeenCalledWith('/v2/projects/1/pdf-audit/5/confirm', {
      token: 'snapshot',
      links: [{ referenceId: 10, page: 2 }],
    }),
  );
  expect(await screen.findByText('Повторите сверку')).toBeInTheDocument();
  expect(screen.queryByText('Подтвердить связи (1)')).not.toBeInTheDocument();
});

test('read-only audit opens the selected PDF sheet and cannot create links', async () => {
  await openAudit(true);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByText('Лист 2')[0]);
  expect(window.location.search).toContain('doc=3');
  expect(window.location.search).toContain('version=5');
  expect(window.location.search).toContain('sheet=2');
});
