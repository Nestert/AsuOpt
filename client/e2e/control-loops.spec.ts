import { test, expect } from './fixture';
import type { ControlLoopVersion, CreateControlLoop } from '../../server/src/contracts/controlLoops';

test('creates a draft, retries its original request, and opens the saved version', async ({ page }) => {
  const loopId = 'a6235cdb-81d2-4a7d-9946-eedcf80f5d79';
  const attempts: CreateControlLoop[] = [];
  let version: ControlLoopVersion | undefined;
  await page.route('**/api/v2/projects/1/control-loops**', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      const input: CreateControlLoop = request.postDataJSON();
      attempts.push(input);
      version = { id: input.requestKey, loopId, projectId: 1, code: input.code, version: 1, content: input.content,
        references: { devices: [], signals: [], source: null }, actorId: 1, createdAt: '2026-11-24T07:00:00.000Z' };
      if (attempts.length === 1) return route.abort();
      return route.fulfill({ status: 201, json: version });
    }
    if (new URL(request.url()).pathname.endsWith(loopId)) {
      return route.fulfill({ json: { revision: version, issues: [{ code: 'no_rules' }, { code: 'no_signals' }], checkToken: '1'.repeat(64), review: null } });
    }
    return route.fulfill({ json: { items: [], total: 0, limit: 25, offset: 0 } });
  });
  await page.goto('/projects/1/control-loops');
  await page.getByRole('button', { name: 'Новый контур' }).click();
  await page.getByRole('textbox', { name: 'Обозначение' }).fill('001-PT');
  await page.getByRole('textbox', { name: 'Наименование контура' }).fill('Контур давления');
  await page.getByRole('textbox', { name: 'Источник требования' }).fill('Лист требований');
  await page.getByRole('textbox', { name: 'Ревизия источника' }).fill('01');
  await page.getByRole('button', { name: 'Сохранить версию' }).click();
  await page.getByRole('button', { name: 'Повторить сохранение' }).click();
  await expect(page.getByRole('heading', { name: '001-PT' })).toBeVisible();
  await expect(page.getByText('Добавьте отдельные сигналы')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить проверку' })).toBeDisabled();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});
