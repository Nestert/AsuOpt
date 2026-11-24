import { test, expect } from './fixture';
import type { ConfirmEngineeringParameter, EngineeringParameterRevision, EngineeringParameterState } from '../../server/src/contracts/engineeringParameters';

const source = { kind: 'range' as const, rangeText: '−0,5 – 1,25', unitText: 'МПа', numericMin: null, numericMax: null };
const value = { kind: 'range' as const, min: -0.5, max: 1.25, unit: 'MPa' as const, quantity: 'pressure' as const, siUnit: 'Pa' as const, siMin: -500000, siMax: 1250000 };
const path = '**/api/v2/projects/1/engineering/parameters?*';

test('opens from a device, confirms a reviewed range and retries a lost response with the same key', async ({ page }) => {
  let record: EngineeringParameterRevision | null = null;
  const attempts: ConfirmEngineeringParameter[] = [];
  await page.route(path, async route => {
    if (route.request().method() === 'POST') {
      const body: ConfirmEngineeringParameter = route.request().postDataJSON();
      attempts.push(body);
      record = { id: body.requestKey, revision: 1, source, value, method: 'candidate', note: null, actorId: 1, recordedAt: '2026-11-18T10:00:00.000Z' };
      if (attempts.length === 1) return route.abort();
      return route.fulfill({ json: record });
    }
    const state: EngineeringParameterState = {
      subject: { kind: 'kip', id: 2 }, label: '00002-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-УСТРОЙСТВА',
      sourceToken: 'a'.repeat(64), preview: { kind: 'range', status: 'candidate', source, value },
      state: record ? 'confirmed' : 'not_confirmed', record,
    };
    await route.fulfill({ json: state });
  });
  await page.goto('/projects/1/devices/2');
  await page.getByRole('link', { name: 'Инженерные параметры' }).click();
  await expect(page.getByRole('heading', { name: 'Инженерные параметры' })).toBeVisible();
  await expect(page.getByText('−0,5 – 1,25', {exact:true})).toBeVisible();
  await page.getByRole('button', { name: 'Подтвердить распознанное' }).click();
  await expect(page.getByRole('button', { name: 'Повторить подтверждение' })).toBeVisible();
  await page.getByRole('button', { name: 'Повторить подтверждение' }).click();
  await expect(page.getByText('Версия 1', {exact:true})).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});

test('protects a manual valve draft and shows explicit legacy values to a reader', async ({ page }) => {
  const valveSource = { kind: 'nominals' as const, dnText: 'DN 50', pnText: '10' };
  const initial: EngineeringParameterState = {
    subject: { kind: 'zra', id: 4 }, label: 'Клапан 04', sourceToken: 'b'.repeat(64), record: null, state: 'not_confirmed',
    preview: { kind: 'nominals', source: valveSource, dn: { status: 'candidate', original: 'DN 50', value: 50 },
      pn: { status: 'unqualified', original: '10' } },
  };
  await page.route(path, route => route.fulfill({ json: initial }));
  await page.goto('/projects/1/engineering/zra/4');
  await expect(page.getByText('Одиночное число в исходном поле')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить распознанное' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ввести вручную' }).click();
  await page.getByRole('textbox',{name:'Обоснование'}).fill('Паспорт КЛ-04');
  await page.getByRole('link',{name:'К устройству'}).click();
  await expect(page.getByText('Есть несохранённые изменения')).toBeVisible();
  await page.getByRole('button',{name:'Остаться'}).click();
  await expect(page.getByRole('textbox',{name:'Обоснование'})).toHaveValue('Паспорт КЛ-04');
  await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, role: 'reader', status: 'active', name: 'Чтение проекта', code: 'P1' }] }));
  await page.goto('/projects/1/engineering/zra/4');
  await expect(page.getByRole('heading',{name:'Инженерные параметры'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ввести вручную'})).toHaveCount(0);
});
