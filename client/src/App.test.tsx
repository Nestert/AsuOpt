import { render, screen, waitFor } from '@testing-library/react';
import App from './App';
jest.mock('./contexts/AuthContext', () => ({ AuthProvider: ({ children }: { children: React.ReactNode }) => children, useAuth: () => ({ isAuthenticated: true, isLoading: false, user: { id: 1, username: 'Инженер', email: 'engineer@example.test', role: 'user' }, logout: jest.fn() }) }));
jest.mock('./workspace/api', () => ({ workspaceApi: { projects: jest.fn().mockResolvedValue([{ id: 1, name: 'Первый проект', code: 'DEFAULT', status: 'active' }]) } }));
jest.mock('./pages/devices/DevicesPage', () => () => <div>Рабочая таблица устройств</div>);
test('opens the saved project URL and hides administrative navigation for an engineer', async () => {
  window.history.replaceState(null, '', '/');
  render(<App />);
  expect(await screen.findByText('Рабочая таблица устройств')).toBeInTheDocument();
  expect(screen.getByText('АСУ-Оптимизация')).toBeInTheDocument();
  expect(screen.getByText('Документы')).toBeInTheDocument();
  expect(screen.queryByText('Обслуживание базы')).not.toBeInTheDocument();
  await waitFor(() => expect(window.location.pathname).toBe('/projects/1/devices'));
});
