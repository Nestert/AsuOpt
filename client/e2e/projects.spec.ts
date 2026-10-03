import { test, expect } from './fixture';
test('validates project fields and settings, preserves values after server errors, and guards navigation', async ({ page, state }) => {
  await page.goto('/projects/1/devices'); await page.getByRole('menuitem', { name: /Настройки/ }).click(); await expect(page.getByText('Текущий проект', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Создать проект', exact: true });
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(dialog.getByText('Обязательное поле')).toHaveCount(2);
  expect(state.requests.filter((item) => item.path === '/api/v2/projects' && item.method === 'POST')).toHaveLength(0);
  await dialog.getByRole('textbox', { name: 'Название проекта', exact: true }).fill('Новый инженерный проект'); await dialog.getByRole('textbox', { name: 'Код проекта', exact: true }).fill('0003');
  const settings = dialog.getByRole('textbox', { name: 'Дополнительные настройки', exact: true }); await settings.fill('{broken'); await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(dialog.getByText('Введите корректный JSON объект или null')).toBeVisible();
  await settings.fill('{"units":"мА","position":"0001"}');
  await page.evaluate(() => history.back()); await expect(page.getByText('Есть несохранённые изменения')).toBeVisible(); await page.getByRole('button', { name: 'Остаться', exact: true }).click();
  await page.route('**/api/v2/projects', async (route) => { if (route.request().method() === 'POST') await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PROJECT_CODE_DUPLICATE', message: 'Код проекта уже используется', fieldErrors: { code: ['Код должен быть уникальным'] } } }) }); else await route.fallback(); });
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(dialog.getByText('Код должен быть уникальным', { exact: true })).toBeVisible(); await expect(dialog.getByRole('textbox', { name: 'Название проекта', exact: true })).toHaveValue('Новый инженерный проект');
  await page.unroute('**/api/v2/projects'); await dialog.getByRole('textbox', { name: 'Код проекта', exact: true }).fill('0004'); await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(dialog).toHaveCount(0);
  await expect(page.locator('.projects-table').getByText('0004', { exact: true })).toBeVisible(); expect(state.requests.find((item) => item.path === '/api/v2/projects' && item.method === 'POST')?.body).toMatchObject({ code: '0004', settings: { units: 'мА', position: '0001' } });
});
test('edits settings with a version and creates independent copies and projects from templates', async ({ page, state }) => {
  await page.goto('/projects/1/settings'); await page.locator('.project-details').getByRole('button', { name: 'Настроить P1', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Настройки проекта', exact: true }); await dialog.getByRole('textbox', { name: 'Описание проекта', exact: true }).fill('Изменено описание'); await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(state.requests.find((item) => item.path === '/api/v2/projects/1' && item.method === 'PUT')?.body).toMatchObject({ expectedUpdatedAt: '2026-09-30T10:00:00.000Z', description: 'Изменено описание' });
  expect(state.requests.find((item) => item.path === '/api/v2/projects/1' && item.method === 'PUT')?.body).not.toHaveProperty('settings');
  await page.locator('.project-details').getByRole('button', { name: 'Копировать P1', exact: true }).click(); dialog = page.getByRole('dialog', { name: 'Копировать проект', exact: true });
  await dialog.getByRole('textbox', { name: 'Код проекта', exact: true }).fill('COPY'); await dialog.getByRole('button', { name: 'Создать копию', exact: true }).click(); await expect(dialog).toHaveCount(0); await expect(page.locator('.projects-table').getByText('COPY', { exact: true })).toBeVisible();
  await page.locator('.project-details').getByRole('button', { name: 'В шаблоны', exact: true }).click(); await page.getByRole('button', { name: 'Сделать шаблоном', exact: true }).click();
  await expect(page.locator('.project-details').getByText('Шаблон', { exact: true })).toBeVisible();
  await page.locator('.project-details').getByRole('button', { name: 'Из шаблона', exact: true }).click(); dialog = page.getByRole('dialog', { name: 'Создать из шаблона', exact: true });
  await dialog.getByRole('textbox', { name: 'Название проекта', exact: true }).fill('Из шаблона'); await dialog.getByRole('textbox', { name: 'Код проекта', exact: true }).fill('TPL'); await dialog.getByRole('button', { name: 'Создать копию', exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(state.requests.some((item) => item.path === '/api/v2/projects/from-template/1' && item.method === 'POST')).toBe(true);
  await page.locator('.project-details').getByRole('button', { name: 'В архив', exact: true }).click(); await page.getByRole('button', { name: 'Подтвердить', exact: true }).click(); await expect(page.getByText('Архивный проект доступен для чтения. Для редактирования восстановите его.')).toBeVisible();
  await expect(page.locator('.project-details').getByRole('button', { name: 'Настроить P1', exact: true })).toHaveCount(0); await page.locator('.project-details').getByRole('button', { name: 'Восстановить', exact: true }).click(); await page.getByRole('button', { name: 'Подтвердить', exact: true }).click(); await expect(page.locator('.project-details').getByText('Активный', { exact: true })).toBeVisible();
});
test('allows the first project to be created without an existing project context', async ({ page }) => {
  await page.route('**/api/projects', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.goto('/'); await expect(page).toHaveURL(/\/projects$/); await page.getByRole('button', { name: 'Создать проект', exact: true }).click(); await expect(page.getByRole('dialog', { name: 'Создать проект', exact: true })).toBeVisible();
});
for (const width of [1440,1280,1024,768]) test(`projects layout at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 1000 }); await page.goto('/projects/1/settings'); await expect(page.locator('.projects-table tbody .ant-table-row')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: testInfo.outputPath(`projects-${width}.png`), animations:'disabled', fullPage:true });
});
