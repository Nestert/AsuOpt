import { test, expect } from './fixture';
import type { CreateSavedDeviceView, SavedDeviceView } from '../../server/src/contracts/savedDeviceViews';

test('imports a browser view explicitly, repeats a lost save and applies the server configuration', async ({ page }) => {
  const search = new URLSearchParams({ q: '00002', limit: '100', hasDocuments: 'false' });
  const legacy = JSON.stringify([{ name: 'Рабочее представление', search: search.toString(), columns: ['posDesignation', 'deviceType'] }]);
  await page.addInitScript(value => localStorage.setItem('asuopt:views:1:1', value), legacy);
  const writes: CreateSavedDeviceView[] = [];
  let saved: SavedDeviceView | undefined;
  await page.route('**/api/v2/projects/1/device-views**', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      const input: CreateSavedDeviceView = request.postDataJSON();
      writes.push(input);
      saved = { id: input.requestKey, name: input.name, scope: input.scope, configuration: input.configuration,
        version: 1, updatedAt: '2026-11-24T09:00:00Z', canManage: true };
      if (writes.length === 1) return route.abort();
      return route.fulfill({ status: 201, json: saved });
    }
    const scope = new URL(request.url()).searchParams.get('scope');
    const items = saved && saved.scope === scope ? [saved] : [];
    return route.fulfill({ json: { items, total: items.length, limit: 15, offset: 0 } });
  });

  await page.goto('/projects/1/devices');
  const trigger = page.getByRole('button', { name: 'Представления', exact: true });
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: 'Представления устройств' });
  await drawer.getByRole('tab', { name: 'В браузере' }).click();
  await drawer.getByRole('button', { name: 'Перенести', exact: true }).click();
  await expect(drawer.getByLabel('Название представления')).toHaveValue('Рабочее представление');
  const submit = drawer.getByRole('button', { name: 'Перенести представление' });
  await submit.click();
  await expect(drawer.getByRole('alert')).toContainText('Network Error');
  await submit.click();
  await drawer.getByRole('button', { name: 'Рабочее представление', exact: true }).click();

  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('searchbox', { name: 'Поиск устройств' })).toHaveValue('00002');
  const applied = new URL(page.url()).searchParams;
  expect(applied.get('limit')).toBe('100');
  expect(applied.get('hasDocuments')).toBe('false');
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toMatchObject({ scope: 'personal', configuration: {
    filter: { q: '00002', hasDocuments: false }, columns: ['posDesignation', 'deviceType'], pageSize: 100,
  } });
  expect(await page.evaluate(() => localStorage.getItem('asuopt:views:1:1'))).toBe(legacy);

  await trigger.click();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
