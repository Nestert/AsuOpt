import { expect, test } from './fixture';

test('shows document evidence and saves only fields explicitly moved to the device draft', async ({ page, state }) => {
  const base = '**/api/v2/projects/1/devices/1/documents';
  const link = {
    id: 41, projectId: 1, deviceId: 1, documentId: 11, documentName: 'Паспорт датчика',
    versionId: 23, resolvedVersionId: 23, resolvedVersionNumber: 3, role: 'passport',
    page: 2, filename: '0001.pdf', mimeType: 'application/pdf',
  };
  await page.route(base + '?**', route => route.fulfill({ json: { items: [link], total: 1, limit: 20, offset: 0 } }));
  await page.route(base + '/41/field-assistant?**', route => route.fulfill({ json: {
    source: { documentId: 11, name: 'Паспорт датчика', filename: '0001.pdf', versionId: 23, versionNumber: 3, lockedPage: 2 },
    deviceUpdatedAt: '2026-09-30T10:00:00.000Z',
    inspection: { status: 'available', pageCount: 4, firstPage: 2, nextPage: null, unreadablePages: [], truncated: false },
    suggestions: [
      { field: 'article', current: '0017', state: 'different', candidates: [
        { field: 'article', value: '00042', page: 2, evidence: 'Артикул: 00042' },
      ] },
    ],
  } }));

  await page.goto('/projects/1/devices/1');
  await page.getByRole('tab', { name: 'Документы', exact: true }).click();
  await page.getByRole('button', { name: 'Проверить поля', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Проверка полей по PDF' });
  await expect(dialog.getByText('Артикул: 00042', { exact: true })).toBeVisible();
  await expect(dialog.getByText('0017', { exact: true })).toBeVisible();
  const stage = dialog.getByRole('button', { name: 'В черновик', exact: true });
  await expect(stage).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Артикул', exact: true }).check();
  await stage.click();
  await expect(page.getByRole('textbox', { name: 'Артикул', exact: true })).toHaveValue('00042');
  expect(state.requests.filter(row => row.method === 'PUT')).toHaveLength(0);
  await page.locator('.card-actions').getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Изменения сохранены', { exact: true })).toBeVisible();
  expect(state.requests.find(row => row.method === 'PUT')?.body).toMatchObject({
    expectedUpdatedAt: '2026-09-30T10:00:00.000Z', kip: { article: '00042' },
  });
  await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, name: 'Архив', code: 'P1', status: 'archived' }] }));
  await page.reload();
  await page.getByRole('tab', { name: 'Документы', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Связать документ', exact: true })).toBeDisabled();
  const readPreview = page.getByRole('button', { name: 'Проверить поля', exact: true });
  await expect(readPreview).toBeEnabled({ timeout: 3000 });
  await readPreview.click();
  await expect(dialog.getByText('Артикул: 00042', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'В черновик', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Страница 2', exact: true })).toBeEnabled();
});
