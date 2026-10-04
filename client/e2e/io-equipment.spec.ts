import type { Page } from '@playwright/test';
import { test, expect } from './fixture';
import type { CabinetDto, ControllerDto, StationDto, DefinitionDto, DefinitionVersionDto, SlotDto, ModuleDefinition } from '../../server/src/contracts/ioPlacement';
const id = (n: number) => '77777777-7777-4777-8777-' + String(n).padStart(12, '0'), stamp = '2026-10-04T19:00:00.000Z';
const entity = { projectId: 1, createdBy: 1, createdAt: stamp, updatedAt: stamp };
const cabinet: CabinetDto = { ...entity, id: id(1), name: '00001_ШКАФ_ДЛИННОЕ_ОБОЗНАЧЕНИЕ_УДАЛЁННОЙ_СТАНЦИИ', location: 'Участок', description: null, controllers: 1, stations: 1 };
const controller: ControllerDto = { ...entity, id: id(2), name: '00001_ПЛК', cabinetId: cabinet.id, model: null, description: null, requiredReserve: null, stations: 1 };
const station: StationDto = { ...entity, id: id(3), name: '00001_Станция', cabinetId: cabinet.id, controllerId: controller.id, model: null, slots: 2, modules: 0 };
const content: ModuleDefinition = { name: '00001_Определение_длинное_имя_модуля_ввода_вывода', manufacturer: 'Завод', article: '0000123', family: 'TEST_IO', occupiedSlots: 2, source: 'Синтетический проверочный паспорт', channels: [{ label: '00', modes: [{ key: 'Analog', ioType: 'AI', interfaces: { kind: 'one_of', values: ['4–20 мА'] } }] }, { label: '01', modes: [{ key: 'Digital', ioType: 'DI', interfaces: { kind: 'unknown' } }] }] };
const definition: DefinitionDto = { ...entity, id: id(4), name: content.name, archived: false, latestVersionId: id(5), versionCount: 1, installations: 0 };
const version: DefinitionVersionDto = { id: id(5), projectId: 1, definitionId: id(4), version: 1, content, createdBy: 1, createdAt: stamp };
const slots: SlotDto[] = [0, 1].map(index => ({ id: id(6 + index), projectId: 1, stationId: station.id, label: index ? '02' : '01', ordinal: index, acceptedFamilies: ['TEST_IO'], moduleId: null, updatedAt: stamp }));
async function install(page: Page, state: { requests: Array<{ path: string; method: string; body?: unknown }> }, options: { archive?: boolean; stale?: boolean; lost?: boolean } = {}) {
  let lost = !!options.lost; const receipts = new Map<string, unknown>();
  if (options.archive) await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, name: 'Архив I/O', code: 'P1', status: 'archived' }] }));
  await page.route('**/api/v2/projects/*/io**', async route => {
    const req = route.request(), url = new URL(req.url()), part = url.pathname.split('/io')[1], method = req.method(), body = method === 'GET' ? undefined : req.postDataJSON(); state.requests.push({ path: url.pathname, method, body });
    let result: unknown, status = 200;
    if (options.stale && method !== 'GET') { await route.fulfill({ status: 409, json: { error: { code: 'IO_ENTITY_CHANGED', message: 'Объект изменён другим инженером', fieldErrors: { 'changes.name': ['Сначала обновите версию объекта'] } } } }); return; }
    if (part === '/cabinets') result = { items: [cabinet], total: 1, limit: 25, offset: 0 };
    else if (part === '/cabinets/' + cabinet.id) result = method === 'PUT' ? { ...cabinet, ...body.changes } : cabinet;
    else if (part === '/controllers') result = { items: [controller], total: 1, limit: 25, offset: 0 };
    else if (part === '/controllers/' + controller.id) result = controller;
    else if (part === '/controllers/' + controller.id + '/reserve') result = { ...controller, requiredReserve: body.requiredReserve };
    else if (part === '/stations') result = { items: [station], total: 1, limit: 25, offset: 0 };
    else if (part === '/stations/' + station.id) result = station;
    else if (part === '/stations/' + station.id + '/slots') result = { items: slots, total: slots.length, limit: 500, offset: 0 };
    else if (part === '/modules') result = { items: [], total: 0, limit: 25, offset: 0 };
    else if (part === '/module-definitions') result = { items: [definition], total: 1, limit: 25, offset: 0 };
    else if (part === '/module-definitions/' + definition.id) result = definition;
    else if (part === '/module-definitions/' + definition.id + '/versions') {
      if (method === 'POST') result = { definition: { ...definition, latestVersionId: id(9), versionCount: 2 }, version: { ...version, id: id(9), version: 2, content: body.content } };
      else result = { items: [version], total: 1, limit: 25, offset: 0 };
    } else if (part === '/module-versions/' + version.id) result = version;
    else if (part === '/modules/install/preview') result = { projectId: 1, stationId: station.id, definitionVersionId: version.id, configuration: content, slotIds: body.slotIds, slotLabels: ['01', '02'], name: body.name, channels: 2, previewToken: 'a'.repeat(64) };
    else if (part === '/modules/install/apply') {
      result = receipts.get(body.requestKey) ?? { ...entity, id: id(8), name: body.name, stationId: station.id, definitionVersionId: version.id, configuration: content, slotIds: body.slotIds, slotLabels: ['01', '02'], channels: 2, occupiedChannels: 0 }; receipts.set(body.requestKey, result);
      if (lost) { lost = false; await route.fulfill({ status: 503, json: { error: { message: 'Ответ установки потерян после принятия запроса' } } }); return; }
    } else { status = 404; result = { error: { message: 'Unknown equipment fixture' } }; }
    await route.fulfill({ status, json: result });
  });
}
async function choose(page: Page, name: string, title: string) {
  const combo = page.getByRole('combobox', { name, exact: true }); await combo.focus(); await combo.press('ArrowDown'); const controls = await combo.getAttribute('aria-controls'), popup = page.locator('.ant-select-dropdown:visible').filter({ has: page.locator('[id="' + controls + '"]') }); await expect(popup.getByTitle(title, { exact: true })).toBeAttached();
  for (let count = 0; count < 10; count++) { if (await popup.locator('.ant-select-item-option-active').getAttribute('title') === title) break; await combo.press('ArrowDown'); } await expect(popup.locator('.ant-select-item-option-active')).toHaveAttribute('title', title); await combo.press('Enter'); await expect(popup).toHaveCount(0);
}
test('equipment edit retains a stale name and the original expected version', async ({ page, state }) => {
  await install(page, state, { stale: true }); await page.goto('/projects/1/io?tab=structure&kind=cabinet&entityId=' + cabinet.id); const dialog = page.getByRole('dialog', { name: 'Карточка · Шкаф', exact: true }); await dialog.getByLabel('Имя объекта', { exact: true }).fill('00001_Черновик'); await dialog.getByRole('button', { name: 'Сохранить объект', exact: true }).click(); await expect(dialog.getByText('Сначала обновите версию объекта', { exact: true })).toBeVisible(); await expect(dialog.getByLabel('Имя объекта', { exact: true })).toHaveValue('00001_Черновик'); const request = state.requests.find(req => req.method === 'PUT'); expect(request?.body).toEqual({ expectedUpdatedAt: stamp, changes: { name: '00001_Черновик', location: 'Участок', description: null } });
});
test('catalogue refuses duplicate nested labels before any publication', async ({ page, state }) => {
  await install(page, state); await page.goto('/projects/1/io?tab=catalog&definitionId=' + definition.id); await page.getByRole('button', { name: 'Новая версия определения', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Новая версия определения модуля', exact: true }); await dialog.getByLabel('Метка канала 2', { exact: true }).fill('00'); await dialog.getByRole('button', { name: 'Сохранить определение', exact: true }).click(); await expect(dialog.getByText('Метки каналов не должны повторяться', { exact: true })).toBeVisible(); expect(state.requests.filter(req => req.method === 'POST')).toHaveLength(0);
});
test('catalogue draft protects tab navigation and preserves a leading-zero article', async ({ page, state }) => {
  await install(page, state); await page.goto('/projects/1/io?tab=catalog&definitionId=' + definition.id); await page.getByRole('button', { name: 'Новая версия определения', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'Новая версия определения модуля', exact: true }); await dialog.getByLabel('Артикул', { exact: true }).fill('0000124'); await page.goBack(); await expect(page.getByText('Есть несохранённые изменения', { exact: true })).toBeVisible(); await page.getByRole('button', { name: 'Остаться', exact: true }).click(); await expect(dialog.getByLabel('Артикул', { exact: true })).toHaveValue('0000124'); await dialog.getByRole('button', { name: 'Сохранить определение', exact: true }).click(); await expect(dialog).toHaveCount(0); const publication = state.requests.find(req => req.method === 'POST'); expect(publication?.body).toEqual({ expectedLatestVersionId: version.id, content: { ...content, article: '0000124' } });
});
test('installation preview repeats a lost acknowledgement with the same version and slots', async ({ page, state }) => {
  await install(page, state, { lost: true }); await page.goto('/projects/1/io?tab=structure&kind=module&stationId=' + station.id + '&create=1'); const dialog = page.getByRole('dialog', { name: 'Установить модуль', exact: true }); await dialog.getByLabel('Имя установки', { exact: true }).fill('00001_Установка'); await choose(page, 'Определение из каталога', definition.name); await choose(page, 'Версия для установки', 'Версия 1 · ' + definition.name);
  const combo = dialog.getByRole('combobox', { name: 'Явные слоты установки', exact: true }); for (const slot of slots) { await combo.click(); await page.locator('.ant-select-dropdown:visible').getByTitle(slot.label + ' · порядок ' + slot.ordinal + ' · TEST_IO', { exact: true }).click(); } await combo.press('Escape'); await dialog.getByRole('button', { name: 'Проверить установку', exact: true }).click(); await dialog.getByRole('button', { name: 'Установить по предпросмотру', exact: true }).click(); await expect(dialog.getByText('Ответ установки потерян после принятия запроса', { exact: true })).toBeVisible(); await dialog.getByRole('button', { name: 'Установить по предпросмотру', exact: true }).click(); await expect(dialog).toHaveCount(0); const applies = state.requests.filter(req => req.path.endsWith('/install/apply')); expect(applies).toHaveLength(2); expect(applies[0].body).toEqual(applies[1].body); expect((applies[0].body as { definitionVersionId: string; slotIds: string[] }).definitionVersionId).toBe(version.id); expect((applies[0].body as { slotIds: string[] }).slotIds).toEqual(slots.map(slot => slot.id));
});
test('archive reads structured hardware and catalogue without creating or publishing', async ({ page, state }) => {
  await install(page, state, { archive: true }); await page.goto('/projects/1/io?tab=structure&kind=station&entityId=' + station.id); const dialog = page.getByRole('dialog', { name: 'Карточка · Станция', exact: true }); await expect(dialog.getByLabel('Имя объекта', { exact: true })).toBeDisabled(); await expect(dialog.getByRole('button', { name: 'Сохранить объект', exact: true })).toBeDisabled(); await expect(dialog.getByRole('button', { name: 'Добавить слот', exact: true })).toHaveCount(0); await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click(); await page.goto('/projects/1/io?tab=catalog&definitionId=' + definition.id); await expect(page.getByRole('button', { name: 'Новая версия определения', exact: true })).toBeDisabled(); await expect(page.getByRole('button', { name: 'Архивировать определение', exact: true })).toBeDisabled(); expect(state.requests.filter(req => req.method !== 'GET')).toHaveLength(0);
});
for (const width of [1440, 1280, 1024, 768]) test('equipment catalogue layout ' + width, async ({ page, state }, testInfo) => {
  await install(page, state); await page.setViewportSize({ width, height: 1000 }); await page.goto('/projects/1/io?tab=catalog&definitionId=' + definition.id); await expect(page.getByText('Характеристики версии 1', { exact: true })).toBeVisible(); await page.locator('.ant-modal').evaluate(element => element.getAnimations({ subtree: true }).forEach(animation => animation.finish())); await page.screenshot({ path: testInfo.outputPath('io-equipment-' + width + '.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
