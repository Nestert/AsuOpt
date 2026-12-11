import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Navigation } from './location';
import { ProjectProvider } from '../contexts/ProjectContext';
import { apiClient } from '../services/api';
import WorkspaceProjects from './WorkspaceProjects';

jest.mock('../services/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));
jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 3 } }) }));

const row = { id: 7, code: 'P1', name: 'Plant', createdBy: 3, status: 'active', deviceCount: 0 };

function openProjects(projects: typeof row[], writable = true, admin = false) {
  window.history.replaceState(null, '', '/?section=projects');
  (apiClient.get as jest.Mock).mockResolvedValue({ data: projects });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App>
        <Navigation>
          <ProjectProvider>
            <WorkspaceProjects writable={writable} admin={admin} />
          </ProjectProvider>
        </Navigation>
      </App>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  jest.clearAllMocks();
});

test('create the first project and refresh the project selector', async () => {
  const projects: typeof row[] = [];
  (apiClient.post as jest.Mock).mockImplementation(async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({ data: [row] });
    return { data: row };
  });
  openProjects(projects);
  fireEvent.click(await screen.findByText('Создать проект'));
  fireEvent.change(screen.getByLabelText('Наименование'), { target: { value: 'Plant' } });
  fireEvent.change(screen.getByLabelText('Код'), { target: { value: 'P1' } });
  fireEvent.click(screen.getByText('Создать'));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/projects', { name: 'Plant', code: 'P1' }));
  expect(await screen.findByText('P1 · Plant')).toBeVisible();
});

test('archived owner can only restore', async () => {
  (apiClient.put as jest.Mock).mockResolvedValue({ data: row });
  openProjects([{ ...row, status: 'archived' }]);
  fireEvent.click(await screen.findByText('Восстановить'));
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/projects/7', { status: 'active' }));
  expect(screen.queryByText('Изменить')).toBeNull();
});

test('the owner can edit metadata without changing the project code', async () => {
  (apiClient.put as jest.Mock).mockResolvedValue({ data: row });
  openProjects([row]);
  fireEvent.click(await screen.findByText('Изменить'));
  expect(screen.queryByLabelText('Код')).toBeNull();
  fireEvent.change(screen.getByLabelText('Наименование'), { target: { value: 'Plant 1' } });
  fireEvent.click(screen.getByText('Сохранить'));
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/projects/7', { name: 'Plant 1', description: '' }));
});

test('a non-owner can open an existing project without managing it', async () => {
  openProjects([{ ...row, createdBy: 55 }]);
  fireEvent.click(await screen.findByText('P1 · Plant'));
  expect(window.location.search).toContain('section=devices');
  expect(screen.queryByText('В архив')).toBeNull();
  expect(screen.queryByText('Изменить')).toBeNull();
});

test('administrators copy through the engineering endpoint', async () => {
  (apiClient.post as jest.Mock).mockResolvedValue({ data: { id: 8 } });
  openProjects([row], true, true);
  fireEvent.click(await screen.findByText('Скопировать текущий проект'));
  fireEvent.change(screen.getByLabelText('Наименование'), { target: { value: 'Plant 2' } });
  fireEvent.change(screen.getByLabelText('Код'), { target: { value: 'P2' } });
  fireEvent.click(screen.getByText('Создать копию'));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/v2/projects/7/copy', { name: 'Plant 2', code: 'P2' }));
});

test('read-only mode hides all writes even for administrators', async () => {
  openProjects([row], false, true);
  expect(await screen.findByText('P1 · Plant')).toBeVisible();
  expect(screen.queryByText('Создать проект')).toBeNull();
  expect(screen.queryByText('Изменить')).toBeNull();
  expect(screen.queryByText('В архив')).toBeNull();
  expect(screen.queryByText('Скопировать текущий проект')).toBeNull();
});
