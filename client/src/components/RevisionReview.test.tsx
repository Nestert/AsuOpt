import { App } from 'antd';
import { render, screen } from '@testing-library/react';
import RevisionReview from './RevisionReview';
import { documentService } from '../services/api';

const mockUser = { id: 5, role: 'user' };
jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../services/api', () => ({
  documentService: { getReview: jest.fn(), listReviewUsers: jest.fn() },
}));

beforeEach(() => {
  mockUser.role = 'user';
  (documentService.listReviewUsers as jest.Mock).mockResolvedValue([{ id: 5, username: 'designer' }]);
  (documentService.getReview as jest.Mock).mockResolvedValue({
    revisionLabel: 'A', executorIds: [], reviewerIds: [], decisions: [], status: 'draft',
  });
});

test.each(['in_review', 'returned', 'approved'])('admin can edit a %s review without submitting it again', async status => {
  mockUser.role = 'admin';
  (documentService.getReview as jest.Mock).mockResolvedValue({
    revisionLabel: 'A', executorIds: [5], reviewerIds: [6], decisions: [], status,
  });
  render(<App><RevisionReview documentId={3} versionId={4} creatorId={7} onChanged={() => {}} /></App>);
  expect(await screen.findByRole('combobox', { name: 'Исполнители' })).toBeEnabled();
  expect(screen.getByRole('combobox', { name: 'Проверяющие' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Передать на проверку' })).not.toBeInTheDocument();
});

test.each<[string, number | null, boolean, boolean]>([
  ['admin', null, false, true],
  ['user', 5, false, true],
  ['user', 6, false, false],
  ['user', null, false, false],
  ['admin', 5, true, false],
])('draft assignment for %s with creator %s and readonly=%s', async (role, creator, readonly, editable) => {
  mockUser.role = role;
  render(<App><RevisionReview documentId={3} versionId={4} creatorId={creator}
    readonly={readonly} onChanged={() => {}} /></App>);
  const field = await screen.findByRole('combobox', { name: 'Исполнители' });
  if (editable) {
    expect(field).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  } else {
    expect(field).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(readonly ? /только для чтения/ : /администратор/);
  }
});
