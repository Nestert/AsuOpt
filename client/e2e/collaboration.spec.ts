import { test, expect } from './fixture';

test('creates a project task while preserving the form across an attempted navigation', async ({ page }) => {
  const person = { id: 1, username: 'Инженер' };
  let submitted: { title: string; details: string | null; assigneeId: number; dueDate: string; status: string } | undefined;
  await page.route('**/api/v2/projects/1/members**', route => route.fulfill({ json: {
    items: [{ userId: 1, username: person.username, role: 'owner', isActive: true }], total: 1, limit: 25, offset: 0,
  } }));
  await page.route('**/api/v2/projects/1/tasks**', route => {
    if (route.request().method() === 'POST') {
      submitted = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: submitted });
    }
    const stamp = '2026-11-18T10:00:00.000Z';
    return route.fulfill({ json: { items: submitted ? [{ ...submitted, id: 'task', projectId: 1,
      assignee: { ...person, canEdit: true }, createdBy: person, updatedBy: person, completedAt: null, createdAt: stamp, updatedAt: stamp }] : [],
      total: Number(Boolean(submitted)), limit: 25, offset: 0 } });
  });
  await page.goto('/projects/1/team');
  await page.getByRole('button', { name: 'Новая задача' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая задача' });
  await dialog.getByLabel('Название').fill('Проверить паспорт датчика');
  await dialog.getByLabel('Срок').fill('2027-02-28');
  await dialog.getByLabel('Ответственный').click();
  await expect(page.getByRole('option', { name: 'Инженер' })).toBeAttached();
  await dialog.getByLabel('Ответственный').press('ArrowDown');
  await dialog.getByLabel('Ответственный').press('Enter');
  await dialog.getByLabel('Название').press('Escape');
  await expect(page.getByText('Несохранённые поля будут потеряны.')).toBeVisible();
  await page.getByRole('button', { name: 'Продолжить редактирование' }).click();
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Проверить паспорт датчика')).toBeVisible();
  expect(submitted).toMatchObject({ title: 'Проверить паспорт датчика', assigneeId: 1, dueDate: '2027-02-28', status: 'open' });
});

test('shows a reader only the available collaboration actions', async ({ page }) => {
  await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, role: 'reader', status: 'active', name: 'Чтение проекта', code: 'P1' }] }));
  await page.route('**/api/v2/projects/1/tasks**', route => route.fulfill({ json: { items: [], total: 0, limit: 25, offset: 0 } }));
  await page.route('**/api/v2/projects/1/remarks**', route => route.fulfill({ json: { items: [], total: 0, limit: 25, offset: 0 } }));
  await page.route('**/api/v2/projects/1/members**', route => route.fulfill({ json: { items: [], total: 0, limit: 25, offset: 0 } }));
  await page.goto('/projects/1/team?view=remarks&targetKind=device&targetId=2');
  await expect(page.getByRole('heading', { name: 'Команда проекта' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Новое замечание' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Состав' }).click();
  await expect(page).toHaveURL(/view=members/);
  await expect(page.getByRole('button', { name: 'Добавить участника' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Задачи' }).click();
  await expect(page.getByRole('button', { name: 'Новая задача' })).toHaveCount(0);
});
