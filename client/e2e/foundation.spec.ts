import type { Page } from '@playwright/test';
import { test, expect } from './fixture';
import type { QualityIssue, QualityReport, QualityRule } from '../../server/src/contracts/quality';
import type { DeviceDocumentLink } from '../../server/src/contracts/deviceDocuments';

const stamp = '2026-10-03T10:00:00.000Z', operationId = '11111111-1111-4111-8111-111111111111';
function pdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>', '<< /Length 0 >>\nstream\n\nendstream'];
  let file = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(file)); file += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const start = Buffer.byteLength(file); file += `xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`; return file;
}
async function foundation(page: Page, state?: { requests: Array<{ path: string; method: string; body?: unknown }> }) {
  const links: DeviceDocumentLink[] = [], exclusions = new Map<number, string>();
  let rules: QualityRule[] = [{ id: 'article', name: 'Артикул заполнен', enabled: true, severity: 'error', kind: 'required_field', field: 'kip.article', categories: ['kip'], deviceTypes: [] }], policyStamp: string | null = null;
  const reports = new Map<string, QualityReport>(); let inverseApplied = false;
  const report = (projectId: number): QualityReport => {
    const issues: QualityIssue[] = Array.from({ length: projectId === 1 ? 10000 : 2 }, (_, index) => ({ deviceId: index + 1, designation: String(index + 1).padStart(5, '0'), ruleId: 'article', ruleName: rules[0]?.name ?? '', severity: 'error', message: 'Не заполнено: КИП · Артикул', excluded: exclusions.has(index + 1), exclusionReason: exclusions.get(index + 1) ?? null }));
    return { projectId, checkedAt: stamp, fingerprint: 'a'.repeat(64), policyUpdatedAt: policyStamp, devices: issues.length, checkedDevices: issues.length, enabledRules: rules.length, devicesWithIssues: issues.length - exclusions.size, errors: issues.length - exclusions.size, warnings: 0, exclusions: exclusions.size, issues, total: issues.length, limit: issues.length, offset: 0 };
  };
  await page.route('**/api/v2/projects/**', async route => {
    const req = route.request(), url = new URL(req.url()), match = url.pathname.match(/^\/api\/v2\/projects\/(\d+)\/(.*)$/); if (!match) { await route.fallback(); return; }
    const projectId = Number(match[1]), part = match[2], body = req.postData() ? req.postDataJSON() : undefined, offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 25);
    let result: unknown;
    if (part === 'quality') { const full = report(projectId), visible = full.issues.filter(issue => url.searchParams.get('showExcluded') !== 'false' || !issue.excluded); result = { ...full, issues: visible.slice(offset, offset + limit), limit, offset, total: visible.length }; }
    else if (part === 'quality/policy') { if (req.method() === 'PUT') { rules = body.rules; policyStamp = stamp; } result = { rules, updatedAt: policyStamp }; }
    else if (/^quality\/devices\/\d+\/exclusions/.test(part)) { const id = Number(part.split('/')[2]); if (req.method() === 'PUT') exclusions.set(id, body.reason); else exclusions.delete(id); result = { saved: true }; }
    else if (part === 'quality/runs') {
      if (req.method() === 'POST') { const full = report(projectId); reports.set(operationId, full); result = { id: operationId, report: full }; }
      else result = { items: [...reports.keys()].map(id => ({ id, createdAt: stamp, fingerprint: 'a'.repeat(64), createdBy: 1 })), total: reports.size, limit: 10, offset };
    } else if (part.startsWith('quality/runs/')) result = { id: operationId, report: reports.get(operationId), stale: true };
    else if (/^devices\/\d+\/history$/.test(part)) {
      const snapshot = { device: { posDesignation: '00001', description: 'Датчик давления 1' }, kip: {}, zra: null, signals: [], overrides: [], updatedAt: stamp };
      result = { items: [{ id: 1, projectId, deviceId: 1, operationId, actorId: 1, source: 'api', action: inverseApplied ? `inverse:${operationId}` : 'batch', before: { ...snapshot, device: { ...snapshot.device, description: 'Исходное описание' } }, after: snapshot, createdAt: stamp }], total: 1, limit, offset };
    } else if (part === `operations/${operationId}/inverse/preview`) result = { operationId, previewToken: 'b'.repeat(64), total: 1, items: [{ deviceId: 1, designation: '00001', fields: [{ scope: 'device', field: 'description', current: 'Датчик давления 1', restore: 'Исходное описание' }] }] };
    else if (part === `operations/${operationId}/inverse/apply`) { inverseApplied = true; result = { updated: 1, operationId }; }
    else if (/^devices\/\d+\/documents(?:\/\d+)?$/.test(part)) {
      if (req.method() === 'POST') { const id = links.length + 1; links.push({ ...body, id, projectId, deviceId: Number(part.split('/')[1]), documentName: 'PDF 0001', resolvedVersionId: body.versionId ?? 9, resolvedVersionNumber: body.versionId === 7 ? 1 : 2, filename: '0001 Чертёж.pdf', mimeType: 'application/pdf', createdAt: stamp, updatedAt: stamp }); result = { id }; }
      else if (req.method() === 'DELETE') { links.splice(links.findIndex(link => link.id === Number(part.split('/')[3])), 1); result = { removed: true }; }
      else result = { items: links.slice(offset, offset + limit), total: links.length, offset, limit };
    } else if (/^documents\/\d+\/versions\/\d+\/download$/.test(part)) { await route.fulfill({ contentType: 'application/pdf', body: pdf() }); return; }
    else if (part === 'documents/5/versions/7/preview/1') {
      await route.fulfill({ contentType: 'image/png', body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=', 'base64',
      ) });
      return;
    }
    else if (part === 'documents/5/devices') result = { items: links.map(link => ({ id: link.id, deviceId: link.deviceId, designation: '00001', role: link.role, versionId: link.versionId, page: link.page })), total: links.length, limit, offset };
    else if (part === 'devices/facets') result = [{ field: url.searchParams.get('field'), value: 'Ш-01', count: 10000 }];
    else { await route.fallback(); return; }
    state?.requests.push({ path: url.pathname, method: req.method(), body });
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(result) });
  });
}

test('quality exclusions require a reason and preserved checks show stale evidence', async ({ page, state }) => {
  await foundation(page, state); await page.goto('/projects/1/quality');
  await expect(page.getByRole('heading', { name: 'Качество проекта' })).toBeVisible();
  await page.getByRole('button', { name: 'Указать исключение' }).first().click();
  await page.getByRole('button', { name: 'Сохранить исключение' }).click(); await expect(page.getByText('Укажите причину')).toBeVisible();
  await page.getByRole('textbox', { name: 'Причина исключения' }).fill('Согласовано до выбора производителя'); await page.getByRole('button', { name: 'Сохранить исключение' }).click();
  await expect(page.getByText('Исключено: Согласовано до выбора производителя')).toBeVisible();
  await page.getByRole('button', { name: 'Сохранить проверку', exact: true }).click(); await expect(page.getByText('Данные или правила изменились после этой проверки')).toBeVisible();
  expect(state.requests.some(request => request.path.includes('/quality/devices/1/exclusions') && request.method === 'PUT')).toBe(true);
});
test('quality rule drafts survive validation errors and save corrected values', async ({ page, state }) => {
  await foundation(page, state); await page.goto('/projects/1/quality'); await page.getByRole('button', { name: 'Правила', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название правила 1' }).fill(''); await page.getByRole('button', { name: 'Сохранить правила', exact: true }).click();
  await expect(page.getByRole('dialog').getByText(/Too small|слишком|>=1/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Название правила 1' }).fill('Артикул перед выдачей'); await page.getByRole('button', { name: 'Сохранить правила', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByText('Артикул перед выдачей').first()).toBeVisible();
});
test('device history previews the original values before applying an inverse', async ({ page, state }) => {
  await foundation(page, state); await page.goto('/projects/1/devices/1'); await page.getByRole('tab', { name: 'История', exact: true }).click();
  await expect(page.getByText('Пользователь №1', { exact: false })).toBeVisible(); await page.getByText('Массовое изменение', { exact: true }).click();
  await page.getByRole('button', { name: 'Проверить обратное применение' }).click(); await expect(page.getByRole('dialog').getByText('Исходное описание')).toBeVisible();
  await page.getByRole('button', { name: 'Восстановить поля', exact: true }).click(); await expect(page.getByText('Поля исходной операции восстановлены')).toBeVisible();
  expect(state.requests.find(request => request.path.endsWith('/inverse/apply'))?.body).toEqual({ previewToken: 'b'.repeat(64) });
});
test('a device links an explicit version and previews its authorized PDF', async ({ page, state }) => {
  await foundation(page, state); await page.goto('/projects/1/devices/1'); await page.getByRole('tab', { name: 'Документы', exact: true }).click(); await page.getByRole('button', { name: 'Связать документ' }).click();
  await page.getByRole('combobox', { name: 'Документ проекта' }).click(); await page.getByText('PDF 0001', { exact: true }).last().click();
  await page.getByRole('combobox', { name: 'Версия связи' }).focus(); await page.getByRole('combobox', { name: 'Версия связи' }).press('ArrowDown'); await page.getByText('v1 · 0001 Чертёж.pdf', { exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Страница PDF' }).fill('1'); await page.getByRole('button', { name: 'Сохранить связь', exact: true }).click();
  await expect(page.getByText('v1', { exact: true }).last()).toBeVisible(); await page.getByRole('button', { name: 'Просмотр PDF' }).click();
  await expect(page.getByRole('img', { name: 'Страница 1 · 0001 Чертёж.pdf' })).toBeVisible();
  await page.getByRole('radio', { name: 'PDF целиком', exact: true }).check();
  await expect(page.locator('iframe[title="PDF 0001 Чертёж.pdf"]')).toHaveAttribute('src', /blob:.*#page=1/);
  expect(state.requests.find(request => request.path.endsWith('/devices/1/documents') && request.method === 'POST')?.body).toMatchObject({ documentId: 5, versionId: 7, page: 1 });
});
test('engineering conditions persist in URL and are passed unchanged to export', async ({ page, state }) => {
  await foundation(page, state); await page.goto('/projects/1/devices'); await page.getByRole('button', { name: 'Инженерные фильтры', exact: true }).click(); await page.getByRole('button', { name: 'Добавить условие' }).click();
  await page.getByRole('textbox', { name: 'Значение условия 1' }).fill('Ш-01'); await page.getByRole('combobox', { name: 'Наличие сигналов' }).click(); await page.getByText('Нет', { exact: true }).last().click(); await page.getByRole('button', { name: 'Применить фильтры' }).click();
  await expect(page).toHaveURL(/conditions=/); const conditions = JSON.parse(new URL(page.url()).searchParams.get('conditions')!); expect(conditions).toEqual([{ field: 'device.cabinetName', operator: 'equals', value: 'Ш-01' }]);
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click(); await expect.poll(() => state.requests.filter(request => request.path.endsWith('/exports/preview')).length).toBeGreaterThan(0);
  expect(state.requests.filter(request => request.path.endsWith('/exports/preview')).at(-1)?.body).toMatchObject({ scope: { mode: 'filter', filter: { conditions, hasSignals: false } } });
});
for (const width of [1440, 1280, 1024, 768]) test(`quality and engineering dialogs fit ${width}px`, async ({ page }) => {
  await foundation(page); await page.setViewportSize({ width, height: 1000 }); await page.goto('/projects/1/quality'); await expect(page.getByRole('heading', { name: 'Качество проекта' })).toBeVisible();
  await page.getByRole('button', { name: 'Правила', exact: true }).click(); const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible(); await expect(dialog).toHaveCSS('transform', 'none'); await expect(dialog).toHaveCSS('opacity', '1'); const bounds = await dialog.boundingBox(); expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
  await page.screenshot({ path: test.info().outputPath(`quality-${width}.png`), fullPage: true });
});


test('overview links the current quality counts to the selected checks', async ({ page }) => {
  await foundation(page); await page.goto('/projects/1/overview'); const quality = page.getByRole('region', { name: 'Сводка качества' });
  await expect(quality.getByRole('link', { name: 'Ошибки 10000' })).toBeVisible();
  await quality.getByRole('link', { name: 'Ошибки 10000' }).click(); await expect(page).toHaveURL(/quality\?severity=error/);
});
test('parent selection searches designations and saves the canonical parent ID', async ({ page, state }) => {
  await foundation(page, state); await page.goto('/projects/1/devices/1'); await page.getByRole('button', { name: /Редактировать/ }).click();
  const parent = page.getByRole('combobox', { name: 'Родительское устройство' }); await parent.fill('00002');
  const designation = '00002-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-УСТРОЙСТВА-ЯЧЕЙКА-001 · Датчик';
  await expect(page.locator('.ant-select-dropdown:visible .ant-select-item-option')).toHaveCount(1); await expect(page.getByText(designation, { exact: true }).last()).toBeVisible(); await parent.press('Enter');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => state.requests.filter(request => request.method === 'PUT' && request.path.endsWith('/devices/1')).length).toBe(1);
  expect(state.requests.find(request => request.method === 'PUT' && request.path.endsWith('/devices/1'))?.body).toMatchObject({ device: { parentDeviceReferenceId: 2 } });
});
