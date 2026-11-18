import { test, expect } from './fixture';
import type { BomLine } from '../../server/src/contracts/bom';

test('BOM shows missing lengths, keeps source positions and exports the URL filter', async ({ page, state }) => {
  const result: BomLine = { key: 'a'.repeat(64), kind: 'cable', name: 'Кабель', manufacturer: 'Завод',
    article: '00041', model: null, execution: '2 × жила 1,5 мм²', unit: 'm', identified: true,
    quantity: null, knownQuantity: 12.25, incompleteSources: 1, sources: [
      { id: 'source-A', designation: 'К-00001-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-КАБЕЛЯ-ДЛЯ-ШКАФА', quantity: 12.25, quantityBasis: 'Обмер' },
      { id: 'source-B', designation: 'К-00002', quantity: null, quantityBasis: null },
    ] };
  const scopes: string[] = [];
  await page.route(/\/api\/v2\/projects\/\d+\/bom(?:\/|\?|$)/, async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bom/export')) {
      scopes.push(url.search);
      await route.fulfill({ status: 200, body: 'xlsx', headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="bom-test.xlsx"' } });
      return;
    }
    await route.fulfill({ json: { project: { id: 1, code: 'P1', name: 'Контрольный проект' }, items: [result], total: 1, limit: 25, offset: 0, assumptions: ['Длина указана только по обмеру.'] } });
  });
  await page.goto('/projects/1/bom?kind=cable&q=К-00002');
  const heading = page.getByRole('heading', { name: 'Спецификация и смета' });
  await expect(heading).toBeVisible({ timeout: 6000 });
  await expect(page.getByRole('searchbox', { name: 'Поиск по спецификации' })).toHaveValue('К-00002');
  await expect(page.getByText('00041', { exact: true })).toBeVisible();
  await expect(page.getByText('Длина неизвестна', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Исходные позиции: Кабель 00041' }).press('Enter');
  await expect(page.getByText(result.sources[0].designation, { exact: true })).toBeVisible();
  for (const width of [1440, 1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.locator('.bom-page').evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать спецификацию XLSX' }).click();
  expect((await event).suggestedFilename()).toBe('bom-test.xlsx');
  expect(scopes.map(scope => Object.fromEntries(new URLSearchParams(scope)))).toEqual([{ q: 'К-00002', kind: 'cable' }]);
  expect(state.errors).toEqual([]);
});
