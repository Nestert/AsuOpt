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

test('estimate saves one variant after an interrupted response and protects an edited draft', async ({ page }) => {
  const id = '6ae8209e-af20-4a5b-a8c2-45040a0653fa';
  const name = 'Смета шкафа управления с длинным наименованием и закупкой комплектующих';
  const receipts: unknown[] = [];
  let saved: Record<string, unknown> | undefined;
  await page.route(/\/api\/v2\/projects\/1\/bom\/variants(?:\/|\?|$)/, async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON();
      receipts.push(body);
      saved ??= { id, projectId: 1, name: body.content.name, version: 1, createdBy: 1, updatedBy: 1,
        createdAt: '2026-11-18T00:00:00Z', updatedAt: '2026-11-18T00:00:00Z', content: body.content };
      if (receipts.length === 1) await route.abort('failed');
      else await route.fulfill({ status: 201, json: saved });
    } else if (request.method() === 'PUT') {
      expect(request.postDataJSON().expectedVersion).toBe(1);
      await route.fulfill({ status: 409, json: { error: { code: 'ESTIMATE_VARIANT_STALE', message: 'Вариант сметы изменился. Загрузите актуальную версию' } } });
    } else if (new URL(request.url()).pathname.endsWith(id)) {
      await route.fulfill({ json: saved });
    } else {
      await route.fulfill({ json: { items: saved ? [saved] : [], total: saved ? 1 : 0, limit: 12, offset: 0 } });
    }
  });
  await page.goto('/projects/1/bom?view=estimate');
  await page.getByRole('button', { name: 'Создать вариант' }).click();
  await page.getByRole('textbox', { name: 'Название варианта' }).fill(name);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Сохранение не подтверждено', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Повторить запрос' }).click();
  await expect(page).toHaveURL(new RegExp('variant=' + id));
  expect(receipts).toHaveLength(2);
  expect(receipts[0]).toEqual(receipts[1]);
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название варианта' }).fill('Исправить');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Вариант сметы изменился. Загрузите актуальную версию')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Название варианта' })).toHaveValue('Исправить');
  for (const width of [1440, 1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.locator('.bom-page').evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole('button', { name: 'Спецификация', exact: true }).click();
  await expect(page.getByText('Есть несохранённые изменения', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Остаться', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Название варианта' })).toHaveValue('Исправить');
});

test('estimate reviews prices before applying and compares only the two selected versions', async ({ page }) => {
  const a = '6ae8209e-af20-4a5b-a8c2-45040a0653fa', b = '60dca757-81d9-4baf-95e2-8db52ddd7ba5';
  const key = 'a'.repeat(64);
  const price = { unitMinor: 0, currency: 'RUB', vat: 'included' as const, date: '2026-11-18', source: 'Завод', conditions: '' };
  const base = { name: 'Основной шкаф', materials: [], excludedMaterials: [], extras: [], labor: [] };
  const alt = { ...base, name: 'Стандартный шкаф' };
  const stamp = '2026-11-18T00:00:00Z';
  const variant = (id: string, content: typeof base, version = 1) => ({ id, projectId: 1, name: content.name, version,
    createdBy: 1, updatedBy: 1, createdAt: stamp, updatedAt: stamp, content });
  let saved = variant(a, base), applies = 0;
  const compared: unknown[] = [];
  const estimate = (name: string) => ({ name, complete: false, excludedMaterials: [],
    lines: [{ key, name: 'Кабель', kind: 'materials', quantity: null, exactQuantity: null, price, amountMinor: null, issue: 'unknownQuantity' }],
    subtotals: [], assumptions: ['Сумма строки равна количеству × цене.'] });
  await page.route(/\/api\/v2\/projects\/1\/bom\//, async route => {
    const request = route.request(), endpoint = new URL(request.url()).pathname.split('/bom/')[1];
    if (endpoint === 'variants') {
      await route.fulfill({ json: { items: [saved, variant(b, alt)], total: 2, limit: 12, offset: 0 } });
    } else if (endpoint === 'variants/' + a || endpoint === 'variants/' + b) {
      await route.fulfill({ json: endpoint.endsWith(a) ? saved : variant(b, alt) });
    } else if (endpoint.endsWith('/prices/preview')) {
      const valid = request.postDataJSON().csv.includes('КП');
      await route.fulfill({ json: { variantId: a, version: 1, valid, previewToken: valid ? key : null, items: [
        { row: 2, key, name: 'Кабель', execution: '2 × 1,5', before: null, price: valid ? price : null,
          issue: valid ? null : { code: 'INVALID_ROW', message: 'Укажите источник цены' } },
      ] } });
    } else if (endpoint.endsWith('/prices/apply')) {
      applies++;
      expect(request.postDataJSON()).toMatchObject({ csv: 'key;source\nКП', previewToken: key });
      saved = { ...saved, version: 2 };
      await route.fulfill({ json: saved });
    } else if (endpoint === 'estimate') {
      expect(request.postDataJSON()).toEqual(base);
      await route.fulfill({ json: estimate(base.name) });
    } else if (endpoint === 'estimate/compare') {
      compared.push(request.postDataJSON());
      await route.fulfill({ json: { before: estimate(base.name), after: estimate(alt.name),
        difference: { lines: [], subtotals: [], totalsComparable: false } } });
    } else {
      expect(endpoint).toBe('estimate/export');
      await route.fulfill({ status: 200, body: 'xlsx', headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="estimate-test.xlsx"' } });
    }
  });
  await page.goto('/projects/1/bom?view=estimate&variant=' + a);
  await page.getByRole('button', { name: 'Рассчитать' }).click();
  await expect(page.getByText('Количество неизвестно', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать смету XLSX' }).click();
  expect((await download).suggestedFilename()).toBe('estimate-test.xlsx');

  await page.getByRole('button', { name: 'Импортировать цены' }).click();
  const csv = page.getByLabel('Файл CSV');
  await csv.setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('key;source\n') });
  await page.getByRole('button', { name: 'Проверить CSV' }).click();
  await expect(page.getByText('Укажите источник цены')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Применить цены' })).toBeDisabled();
  expect(applies).toBe(0);
  await csv.setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('key;source\nКП') });
  await page.getByRole('button', { name: 'Проверить CSV' }).click();
  await expect(page.getByText('0 мин. ед. RUB', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Применить цены' }).click();
  await expect(page.getByText('Цены применены')).toBeVisible();
  expect(applies).toBe(1);

  await page.getByRole('button', { name: 'Выбрать для сравнения' }).click();
  await page.getByRole('button', { name: 'Сравнить с вариантом Стандартный шкаф' }).click();
  await expect(page).toHaveURL(new RegExp('compare=' + b));
  await expect(page.getByRole('heading', { name: 'Сравнение вариантов' })).toBeVisible();
  await expect(page.getByText('Строки без изменений', { exact: true })).toBeVisible();
  expect(compared).toEqual([{ before: base, after: alt }]);
});
