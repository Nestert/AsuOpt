import { expect, test } from './fixture';
import { selectOpenAntOption } from './selectAntOption';

test('opens the selected graphical page and jumps from partial PDF search to its source version', async ({ page }) => {
  const layers: string[] = [];
  const queries: string[] = [];
  await page.route('**/api/v2/projects/1/documents/5/comparisons/5/graphics**', async route => {
    const request = new URL(route.request().url());
    if (request.pathname.endsWith('/graphics')) return route.fulfill({ json: {
      status: 'available', pageCount: 2, firstPage: 1, nextPage: null,
      pages: [
        { page: 1, status: 'unchanged', baseSize: { width: 500, height: 700 }, targetSize: { width: 500, height: 700 },
          changedPixels: 0, comparedPixels: 5000, regions: [], regionCount: 0 },
        { page: 2, status: 'changed', baseSize: { width: 500, height: 700 }, targetSize: { width: 500, height: 700 },
          changedPixels: 50, comparedPixels: 5000, regions: [{ x: 0.2, y: 0.3, width: 0.05, height: 0.04 }], regionCount: 1 },
      ],
    } });
    layers.push(request.pathname.split('/').at(-1) + ':' + request.searchParams.get('layer'));
    return route.fulfill({ body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=', 'base64'), contentType: 'image/png' });
  });
  await page.route('**/api/v2/projects/1/documents/5/versions/9/text-search?**', async route => {
    const request = new URL(route.request().url());
    queries.push(request.searchParams.get('q')!);
    await route.fulfill({ json: { status: 'partial', pageCount: 2, firstPage: 1, nextPage: null,
      unreadablePages: [2], hits: [{ page: 1, occurrences: 1, snippet: 'Насос 00123. Подача 24 м³/ч.' }],
    } });
  });
  const previews: number[] = [];
  await page.route('**/api/v2/projects/1/documents/5/versions/9/preview/*', async route => {
    previews.push(Number(new URL(route.request().url()).pathname.split('/').at(-1)));
    await route.fulfill({ body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=', 'base64'), contentType: 'image/png' });
  });
  await page.route('**/api/v2/projects/1/documents/5/versions/9/download', route => route.fulfill({ body: '%PDF-1.5\n', contentType: 'application/pdf' }));

  await page.goto('/projects/1/documents/5?comparison=5');
  const report = page.getByRole('dialog', { name: 'Сравнение: v1 → v2', exact: true });
  await report.getByRole('tab', { name: 'Графика' }).click();
  await report.getByRole('combobox', { name: 'Графическая страница' }).press('ArrowDown');
  await selectOpenAntOption(page, 'Страница 2');
  await expect(report.getByRole('img', { name: 'Графика страницы 2 · Наложение' })).toBeVisible();
  expect(layers).toContain('2:overlay');
  const opener = report.getByRole('button', { name: 'Открыть новую версию на странице 2' });
  await opener.click();
  const viewer = page.getByRole('dialog', { name: '0001 Чертёж.pdf', exact: true });
  await expect(viewer.getByRole('img', { name: 'Страница 2 · 0001 Чертёж.pdf' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Поиск по тексту' }).click();
  const search = viewer.getByRole('searchbox', { name: 'Текст для поиска в PDF' });
  await search.fill('НАСОС 00123');
  await search.press('Enter');
  await expect(viewer.getByText('Насос 00123. Подача 24 м³/ч.')).toBeVisible();
  await expect(viewer.getByText(/Страницы с неполным текстом/)).toBeVisible();
  await viewer.getByRole('button', { name: 'Страница 1', exact: true }).click();
  await expect(viewer.getByRole('img', { name: 'Страница 1 · 0001 Чертёж.pdf' })).toBeVisible();
  expect(previews).toEqual([2, 1]);
  await viewer.getByRole('radio', { name: 'PDF целиком' }).check();
  await expect(viewer.locator('iframe')).toHaveAttribute('src', /#page=1$/);
  expect(queries).toEqual(['НАСОС 00123']);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(report).toHaveCount(0);
});
