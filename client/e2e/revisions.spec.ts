import type { Page } from '@playwright/test';
import { test, expect } from './fixture';

const first = 'caaaaaaa-1111-4111-8111-000000000001';
const second = 'caaaaaaa-1111-4111-8111-000000000002';
const created = 'caaaaaaa-1111-4111-8111-000000000003';
const createdAt = '2026-11-18T06:00:00Z';
const filename = '00001-ИСПОЛНИТЕЛЬНАЯ-СХЕМА-ШКАФА-УПРАВЛЕНИЯ.pdf';
const version = { id: 9, documentId: 5, documentName: 'Схема шкафа', filename, versionNumber: 2, fileSize: 9, sha256: 'b'.repeat(64) };
const summary = (id: string, number: number, name: string) => ({ id, projectId: 1, number, name, comment: 'Согласовано к выдаче', author: { id: 1, name: 'Инженер' }, createdAt, snapshotSha256: 'a'.repeat(64), fileCount: 1 });
const old = summary(first, 1, 'На согласование');
const latest = summary(second, 2, 'В монтаж');

async function mockRevisions(page: Page) {
  const bodies: unknown[] = [];
  let stored: ReturnType<typeof summary> | undefined;
  await page.route(/\/api\/v2\/projects\/\d+\/revisions(?:\/|\?|$)/, async route => {
    const url = new URL(route.request().url()), [, , , , projectId, , id, action, target] = url.pathname.split('/');
    if (projectId !== '1') return route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 25 } });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      bodies.push(body);
      stored ??= summary(created, 3, body.name);
      if (bodies.length === 1) return route.fulfill({ status: 502, json: { error: { message: 'Ответ прерван' } } });
      return route.fulfill({ status: 201, json: { ...stored, files: [version] } });
    }
    if (action === 'files') return route.fulfill({ contentType: 'application/octet-stream', body: 'issued-v2' });
    if (action === 'compare' && target === second) return route.fulfill({ json: { beforeId: first, afterId: second, devices: [
      { deviceId: 8, kind: 'renamed', beforeDesignation: '00001', afterDesignation: '00001-ПЕРЕИМЕНОВАННОЕ-ОБОЗНАЧЕНИЕ-НА-ЯЧЕЙКЕ-НАПОРНОЙ-СТАНЦИИ-001', fields: [{ field: 'description', before: '24 В', after: '25 В' }] },
    ] } });
    if (id) return route.fulfill({ json: { ...(id === first ? old : id === second ? latest : stored), files: [version] } });
    const items = [...(stored ? [stored] : []), latest, old];
    return route.fulfill({ json: { items, total: items.length, offset: 0, limit: 25 } });
  });
  return bodies;
}

test('compares immutable releases, keeps the URL and downloads the exact released file', async ({ page, state }) => {
  await mockRevisions(page);
  await page.goto('/projects/1/revisions');
  await expect(page.getByRole('heading', { name: 'Выпуски' })).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: 'Выбрать исходный выпуск №1' }).press('Enter');
  await page.getByRole('button', { name: 'Сравнить с выпуском №2' }).click();
  await expect(page).toHaveURL(new RegExp(first + '.*compare=' + second));
  await expect(page.getByRole('heading', { name: 'Сравнение выпусков', exact: true })).toBeFocused();
  await expect(page.getByText('Переименовано', { exact: true })).toBeVisible();
  await page.getByText('Изменения полей (1)', { exact: true }).click();
  await expect(page.getByText('24 В', { exact: true })).toBeVisible();
  await expect(page.getByText('25 В', { exact: true })).toBeVisible();

  for (const width of [1440, 1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('heading', { name: 'Сравнение выпусков' })).toBeVisible();
    await expect.poll(() => page.locator('.revisions-page').evaluate(el =>
      el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth &&
      document.documentElement.scrollWidth <= window.innerWidth,
    )).toBe(true);
  }

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Сравнение выпусков' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать ' + filename }).click();
  expect((await download).suggestedFilename()).toBe(filename);
  const project = page.getByRole('combobox', { name: 'Текущий проект' });
  await project.fill('Независимый проект');
  await page.getByTitle('P2 · Независимый проект', { exact: true }).click();
  await expect(page).toHaveURL('/projects/2/revisions');
  await expect(page.getByText('В этом проекте ещё нет выпусков')).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('keeps selected exact versions and repeats the same request after reload when confirmation is lost', async ({ page, state }) => {
  const requests = await mockRevisions(page);
  await page.goto('/projects/1/revisions');
  await page.getByRole('button', { name: 'Создать выпуск', exact: true }).click({ timeout: 5000 });
  const form = page.getByRole('dialog', { name: 'Создать выпуск' });
  await form.getByRole('textbox', { name: 'Название выпуска' }).fill('0003 · Исполнительная');
  await form.getByRole('textbox', { name: 'Комментарий' }).fill('Схема v2');
  await form.getByText('Выбрать версии', { exact: true }).click();
  await form.getByRole('button', { name: /Версии: PDF 0001/ }).click();
  await form.getByRole('checkbox', { name: /Версия 2/ }).check();
  await expect(form.getByText('Выбрано версий: 1')).toBeVisible();
  await form.getByRole('button', { name: 'Сохранить выпуск', exact: true }).click();
  await expect(form.getByText('Ответ прерван')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Проверить сохранение' }).click();
  await expect(page.getByRole('heading', { name: /0003 · Исполнительная/ })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({ name: '0003 · Исполнительная', comment: 'Схема v2', versionIds: [9] });
  expect(state.errors).toEqual([]);
});

test('guards unsaved changes and keeps an archived release readable', async ({ page, state }) => {
  const requests = await mockRevisions(page);
  let archived = false;
  await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, code: 'P1', name: 'Контрольный проект', status: archived ? 'archived' : 'active' }] }));
  await page.goto('/projects/1/revisions');
  await page.getByRole('button', { name: 'Создать выпуск', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Создать выпуск' });
  await form.getByRole('button', { name: 'Сохранить выпуск', exact: true }).click();
  await expect(form.getByText('Укажите название выпуска', { exact: true })).toBeVisible();
  await form.getByRole('textbox', { name: 'Название выпуска' }).fill('Черновик');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Отменить изменения?' });
  await confirmation.getByRole('button', { name: 'Остаться', exact: true }).click();
  await expect(form.getByRole('textbox', { name: 'Название выпуска' })).toHaveValue('Черновик');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Отменить изменения', exact: true }).click();
  await expect(form).toBeHidden();
  expect(requests).toHaveLength(0);

  archived = true;
  await page.goto('/projects/1/revisions/' + first);
  await expect(page.getByRole('button', { name: 'Создать выпуск', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Скачать ' + filename })).toBeEnabled();
  expect(state.errors).toEqual([]);
});

test('selects a recorded copy and opens its release comparison by URL', async ({ page, state }) => {
  await mockRevisions(page);
  await page.route('**/api/v2/projects/1/revisions/related-projects', route => route.fulfill({ json: [{ id: 2, code: 'P2', name: 'Копия' }] }));
  await page.route('**/api/v2/projects/2/revisions?**', route => route.fulfill({ json: { items: [{ ...latest, projectId: 2 }], total: 1, offset: 0, limit: 25 } }));
  await page.route('**/api/v2/projects/2/revisions/' + second, route => route.fulfill({ json: { ...latest, projectId: 2, files: [] } }));
  const compared: string[] = [];
  await page.route('**/api/v2/projects/1/revisions/' + first + '/compare/' + second + '?targetProjectId=2', route => {
    compared.push(route.request().url());
    return route.fulfill({ json: { beforeId: first, afterId: second, match: 'copyOrigin', devices: [] } });
  });
  await page.goto('/projects/1/revisions');
  await page.getByRole('button', { name: 'Выбрать исходный выпуск №1' }).click();
  await page.getByRole('button', { name: 'Выбрать выпуск в другом проекте' }).click({ timeout: 5000 });
  const modal = page.getByRole('dialog', { name: 'Выпуск связанного проекта' });
  await modal.getByRole('combobox', { name: 'Связанный проект' }).click();
  await page.getByText('P2 · Копия', { exact: true }).click();
  await modal.getByRole('button', { name: 'Сравнить с выпуском №2' }).click();
  await expect(page).toHaveURL(/targetProject=2/);
  await expect(page.getByText('Устройства сопоставлены по происхождению при копировании.')).toBeVisible();
  await expect(page.getByText('P2 · №2 · В монтаж')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Устройства в выпусках совпадают')).toBeVisible();
  expect(compared.length).toBeGreaterThanOrEqual(2);
  expect(state.errors).toEqual([]);
});

test('reviews and downloads a release package with a snapshot selection in archive', async ({ page, state }) => {
  await mockRevisions(page);
  await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, code: 'P1', name: 'Контрольный проект', status: 'archived' }] }));
  const template = { id: 'engineering-v1', name: 'Инженерный комплект', version: 1, questionnaireFormat: 'docx' };
  const selected = '0001-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-ДАТЧИКА-В-ВЫПУСКЕ';
  const calls: Array<{ activity: string; input: unknown }> = [];
  await page.route(/\/api\/v2\/projects\/1\/revisions\/[^/]+\/package(?:\/preview|\?|$)/, async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      await route.fulfill({ json: { templates: [template],
        devices: { items: q ? [{ id: 101, designation: selected, deviceType: 'Датчик', category: 'kip', systemCode: '00' }] : [],
          total: q ? 1 : 0, limit: 10, offset: 0 },
      } });
    } else if (url.pathname.endsWith('/preview')) {
      const input = request.postDataJSON();
      calls.push({ activity: 'preview', input });
      await route.fulfill({ json: { template, scope: input.scope, devices: 1, assignments: 2, signalCounts: { AI: 2, AO: 0, DI: 0, DO: 0 }, files: [] } });
    } else {
      calls.push({ activity: 'download', input: request.postDataJSON() });
      await route.fulfill({ body: 'zip', headers: { 'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="release-P1-rev1-engineering-v1.zip"', 'X-Revision-Package-Sha256': 'c'.repeat(64) } });
    }
  });
  await page.goto('/projects/1/revisions/' + first);
  await expect(page.getByRole('button', { name: 'Создать выпуск', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Пакет выдачи', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Пакет выдачи' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Выбранные позиции' }).check();
  const query = dialog.getByLabel('Поиск позиций выпуска');
  await query.fill('0001');
  await query.press('Enter');
  await dialog.getByRole('checkbox', { name: selected }).check();
  await dialog.getByRole('radio', { name: 'Выбрать документы' }).check();
  await expect(dialog.getByRole('button', { name: 'Скачать ZIP' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Проверить комплект' }).click();
  await expect(dialog.getByText('Позиций: 1', { exact: true })).toBeVisible();
  await dialog.getByRole('checkbox', { name: new RegExp(filename) }).check();
  await expect(dialog.getByRole('button', { name: 'Скачать ZIP' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: new RegExp(filename) }).uncheck();
  await dialog.getByRole('button', { name: 'Проверить комплект' }).click();
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Скачать ZIP' }).click();
  expect((await pending).suggestedFilename()).toBe('release-P1-rev1-engineering-v1.zip');
  await expect(dialog.getByText('ZIP передан браузеру', { exact: true })).toBeVisible();
  const input = { template: template.id, scope: { mode: 'selected', deviceIds: [101] }, documentVersionIds: [] };
  expect(calls).toEqual([{ activity: 'preview', input }, { activity: 'preview', input }, { activity: 'download', input }]);
  for (const width of [1440, 1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(state.errors).toEqual([]);
});
