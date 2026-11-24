import { expect, test } from './fixture';
import { selectOpenAntOption } from './selectAntOption';

test('previews address problems and requires explicit partial download', async ({ page }) => {
  const controller = { id: '5573db0f-2347-404a-b7e1-a2262ace869e', name: 'ПЛК 001', model: null, cabinet: 'Шкаф 001' };
  const project = { id: 1, code: 'P1', name: 'Стенд' };
  const fingerprint = 'a'.repeat(64);
  const queries: URL[] = [];
  await page.route('**/api/v2/projects/1/engineering-exchange**', async route => {
    const request = new URL(route.request().url());
    if (request.pathname.endsWith('/download')) {
      queries.push(request);
      return route.fulfill({ body: '<project/>', contentType: 'application/xml',
        headers: { 'content-disposition': 'attachment; filename="masterscada-P1.xml"' } });
    }
    if (request.pathname.endsWith('/preview')) return route.fulfill({ json: {
      project, revision: null, controller, projectUnassigned: 0, fingerprint, limit: 25, offset: 0,
      total: 2, exportable: 1, excluded: 1, unreviewed: 1,
      items: [
        { instanceId: 'a', designation: '0001', signalName: 'Расход', type: 'AI', address: '%IW0008',
          logicalAddress: '%IW8', dataType: 'INT', tag: 'S_0001_AI_A', issue: null, review: 'checked' },
        { instanceId: 'b', designation: '0002', signalName: 'Расход', type: 'AI', address: null,
          logicalAddress: null, dataType: null, tag: 'S_0002_AI_B', issue: 'missing_address', review: 'unchecked' },
      ],
    } });
    return route.fulfill({ json: { items: [controller], project, revision: null, projectUnassigned: 0, total: 1, limit: 25, offset: 0 } });
  });
  await page.goto('/projects/1/exchange?tab=engineering');
  await page.getByRole('combobox', { name: 'Контроллер' }).press('ArrowDown');
  await selectOpenAntOption(page, 'ПЛК 001');
  await page.getByRole('combobox', { name: 'Серия CPU' }).press('ArrowDown');
  await selectOpenAntOption(page, 'S7-1200');
  await page.getByRole('combobox', { name: 'Формат файла' }).press('ArrowDown');
  await selectOpenAntOption(page, 'MasterSCADA 4D');
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click();
  await expect(page.getByText('Адрес не задан', { exact: true })).toBeVisible();
  await expect(page.getByText('%IW0008', { exact: true })).toBeVisible();
  const download = page.getByRole('button', { name: 'Скачать файл', exact: true });
  await expect(download).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Выгрузить только подходящие строки' }).check();
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  expect(file.suggestedFilename()).toBe('masterscada-P1.xml');
  expect(queries[0].searchParams.get('fingerprint')).toBe(fingerprint);
  expect(queries[0].searchParams.get('allowPartial')).toBe('true');
  await page.setViewportSize({ width: 390, height: 900 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await expect.poll(() => page.locator('.workspace-content').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});
