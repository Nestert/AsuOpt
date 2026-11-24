import { test, expect } from './fixture';
import { selectOpenAntOption } from './selectAntOption';
import type { CreateCommissioning, RecordCommissioningAttempt, CommissioningAttemptDto } from '../../server/src/contracts/commissioning';

const release = { id: '20bb02c8-7592-448c-81c2-e91052038424', name: 'Монтаж 01', number: 1 };
const sheetId = '4c84baab-2a00-48df-a4de-44cff2722426';
const signalId = '7dac8235-d302-41fa-8440-1c4036767ceb';
const createdAt = '2026-11-24T05:20:00.000Z';
const list = (items: unknown[]) => ({ items, limit: 25, offset: 0, total: items.length });

test('creates a FAT sheet from a released signal and records a result exactly once after retry', async ({ page }) => {
  let create: CreateCommissioning | undefined;
  let saved: CommissioningAttemptDto | null = null;
  const writes: RecordCommissioningAttempt[] = [];
  const signal = { id: signalId, designation: 'PT-001', name: 'Давление из выпуска', definitionName: 'Давление', ioType: 'AI' };
  await page.route('**/api/v2/projects/1/revisions?**', route => route.fulfill({ json: list([release]) }));
  await page.route('**/api/v2/projects/1/members?**', route => route.fulfill({ json: list([{ userId: 1, username: 'Инженер', role: 'owner', isActive: true }]) }));
  await page.route('**/api/v2/projects/1/commissioning-sheets**', async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/signals')) return route.fulfill({ json: list([signal]) });
    const header = () => ({ id: create!.requestKey, sheetId, projectId: 1, name: create!.content.name, stage: 'fat', release, version: 1, createdAt, actorId: 1 });
    if (pathname.endsWith('/attempts')) {
      if (request.method() === 'GET') return route.fulfill({ json: list(saved ? [saved] : []) });
      const input: RecordCommissioningAttempt = request.postDataJSON();
      writes.push(input);
      saved = { id: input.requestKey, sheetId, sheetVersion: 1, caseId: create!.content.cases[0].id,
        outcome: input.outcome, actual: input.actual, sequence: 1, performedAt: input.performedAt,
        performer: { id: 1, name: 'Инженер' }, evidence: null, note: input.note, actorId: 1, recordedAt: createdAt };
      if (writes.length === 1) return route.abort();
      return route.fulfill({ status: 201, json: saved });
    }
    if (pathname.endsWith('/export')) return route.fulfill({ body: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    if (pathname.endsWith(sheetId)) {
      return route.fulfill({ json: { ...header(), cases: create!.content.cases.map(item => ({
        id: item.id, basis: { item, signal, circuit: null, requirement: null }, status: saved?.outcome ?? 'not_tested', attempt: saved,
      })) } });
    }
    if (request.method() === 'POST') {
      create = request.postDataJSON();
      return route.fulfill({ status: 201, json: header() });
    }
    return route.fulfill({ json: list(create ? [header()] : []) });
  });

  await page.goto('/projects/1/commissioning-sheets');
  await page.getByRole('button', { name: 'Новый лист' }).click();
  await page.getByLabel('Название листа').fill('Испытания шкафа');
  await page.getByRole('combobox', { name: 'Выпуск проекта' }).press('ArrowDown');
  await selectOpenAntOption(page, 'Монтаж 01');
  await page.getByLabel('Наименование пункта').fill('Контроль входа');
  await page.getByLabel('Ожидаемый результат').fill('Показание совпадает');
  await page.getByRole('combobox', { name: 'Сигнал выпуска' }).press('ArrowDown');
  await selectOpenAntOption(page, 'Давление из выпуска');
  await page.getByRole('button', { name: 'Сохранить лист' }).click();
  await expect(page.getByRole('heading', { name: 'Испытания шкафа' })).toBeVisible();
  expect(create?.content.cases[0].signalId).toBe(signalId);

  await page.getByRole('link', { name: 'Контроль входа' }).click();
  await page.getByRole('button', { name: 'Записать результат' }).click();
  await page.getByLabel('Фактический результат').fill('Показание в допуске');
  await page.getByRole('button', { name: 'Сохранить результат' }).click();
  await page.getByRole('button', { name: 'Повторить сохранение' }).click();
  await expect(page.getByRole('dialog').getByText('Показание в допуске')).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[1].expectedAttemptId).toBeNull();
  await expect(page.getByRole('button', { name: 'Записать результат' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Протокол XLSX' }).click()]);
  expect(file.suggestedFilename()).toBe(`commissioning-${sheetId}-v1.xlsx`);
});
