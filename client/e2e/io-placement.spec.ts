import type { Page } from '@playwright/test';
import { test, expect } from './fixture';
import type { ChannelDto, ChannelAssignmentDto, IoSummary } from '../../server/src/contracts/ioPlacement';
import type { SignalInstanceDto } from '../../server/src/contracts/signalInstances';
const uuid = (n: number) => '66666666-6666-4666-8666-' + String(n).padStart(12, '0');
const stamp = '2026-10-04T19:00:00.000Z', channelId = uuid(1), instanceId = uuid(2);
const instance: SignalInstanceDto = { id: instanceId, projectId: 1, deviceId: 1, signalId: 1, designation: '00001_ДЛИННОЕ_ОБОЗНАЧЕНИЕ_ДАТЧИКА_ДАВЛЕНИЯ', definitionName: 'Давление', ioType: 'AI', name: '00001_AI', purpose: 'Контроль давления', nature: 'physical', electricalInterface: '4–20 мА', measureUnit: 'бар', rangeText: '0…10', rangeMin: 0, rangeMax: 10, plc: null, review: 'unchecked', reviewedBy: null, reviewedAt: null, createdBy: 1, createdAt: stamp, updatedAt: stamp };
const initialChannel: ChannelDto = { id: channelId, projectId: 1, label: '0001', ordinal: 0, path: { cabinetId: uuid(3), cabinet: 'ШКАФ_УДАЛЁННОЙ_СТАНЦИИ_ДЛИННОЕ_ИМЯ_0001', controllerId: uuid(4), controller: 'ПЛК_0001', stationId: uuid(5), station: 'Станция_0001', moduleId: uuid(6), module: 'Модуль_0001', slotLabels: ['01', '02'] }, modes: [{ key: 'AI_4–20', ioType: 'AI', interfaces: { kind: 'one_of', values: ['4–20 мА'] } }], assignment: null, unknownInterfaces: false };
const physicalImpact={fingerprint:'c'.repeat(64),requiresConfirmation:true,counts:{circuits:1,connections:2,points:3,cores:0,cables:0,strips:0},circuits:[{id:uuid(80),label:'0001-ЦЕПЬ-ДЛИННОЕ-ОБОЗНАЧЕНИЕ',kind:'signal' as const}],connectionIds:[uuid(81),uuid(82)],pointIds:[uuid(83),uuid(84),uuid(85)]};
const zero = { AI: 0, AO: 0, DI: 0, DO: 0 };
const summary: IoSummary = { canonicalCounts: { ...zero, AI: 3 }, detailedCounts: { ...zero, AI: 2 }, undetailedCounts: { ...zero, AI: 1 }, physicalCounts: { ...zero, AI: 1 }, logicalCounts: { ...zero, AI: 1 }, networkCounts: zero, unclassifiedCounts: zero, unassignedPhysical: { ...zero, AI: 1 }, controllers: [{ controllerId: uuid(4), name: 'ПЛК_0001', channels: 1, occupied: 0, free: 1, unknownInterfaces: 0, freeByType: { ...zero, AI: 1, DI: 1 }, sharedFree: 1, freeSlots: 1, requiredReserve: { ...zero, AI: 1, DI: 1 }, reserve: { configured: true, canMeetAll: false, assignedReserve: null }, assumptions: ['Один универсальный канал используется один раз.'] }] };
async function install(page: Page, state: { requests: Array<{ path: string; method: string; body?: unknown }> }, options: { archive?: boolean; lost?: boolean; stale?: boolean; unknown?: boolean; delay?: boolean; listError?: boolean; occupied?: boolean; candidatePages?: boolean; treePages?: boolean; unassignLost?: boolean; wired?:boolean } = {}) {
  const channel = structuredClone(initialChannel); let unassignLost = !!options.unassignLost, lost = !!options.lost, errors = options.listError ? 2 : 0, release: () => void = () => {};
  const receipts = new Map<string, ChannelAssignmentDto>();
  if (options.occupied) channel.assignment = { id: uuid(7), projectId: 1, instanceId, channelId, path: channel.path, channelLabel: channel.label, controllerId: uuid(4), modeKey: 'AI_4–20', address: '00001', pinned: true, designation: instance.designation, engineeringName: instance.name, ioType: 'AI', createdBy: 1, createdAt: stamp, updatedAt: stamp };
  if (options.unknown) { channel.modes[0].interfaces = { kind: 'unknown' }; channel.unknownInterfaces = true; }
  if (options.archive) await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 1, name: 'Архив I/O', code: 'P1', status: 'archived' }] }));
  await page.route('**/api/v2/projects/*/signal-instances**', async route => {
    const part = new URL(route.request().url()).pathname.split('/signal-instances')[1];
    const url = new URL(route.request().url()), offset = Number(url.searchParams.get('offset') ?? 0), rows = options.candidatePages ? Array.from({ length: 30 }, (_, index) => ({ ...instance, id: index ? uuid(100 + index) : instanceId, name: 'Экземпляр_' + String(index + 1).padStart(4, '0') })) : [instance];
    await route.fulfill({ json: part === '/' + instanceId ? instance : { items: rows.slice(offset, offset + 25), total: rows.length, limit: 25, offset } });
  });
  await page.route('**/api/v2/projects/*/io**', async route => {
    const req = route.request(), url = new URL(req.url()), part = url.pathname.split('/io')[1], method = req.method(), body = method === 'GET' ? undefined : req.postDataJSON(); state.requests.push({ path: url.pathname, method, body });
    let result: unknown;
    if (part === '/channels') {
      if (errors-- > 0) { await route.fulfill({ status: 503, json: { error: { message: 'Каналы временно недоступны' } } }); return; }
      const rows = url.pathname.includes('/projects/2/') || url.searchParams.get('q') === 'absent' ? [] : [channel]; result = { items: rows, total: rows.length, limit: 25, offset: Number(url.searchParams.get('offset') ?? 0) };
    } else if (part === '/channels/' + channelId) result = channel;
    else if (part === '/cabinets') { const offset = Number(url.searchParams.get('offset') ?? 0), rows = options.treePages ? Array.from({ length: 101 }, (_, index) => ({ id: uuid(300 + index), name: 'Шкаф_' + String(index + 1).padStart(4, '0') })) : [{ id: uuid(3), name: channel.path.cabinet }]; result = { items: rows.slice(offset, offset + 100), total: rows.length, limit: 100, offset }; }
    else if (part === '/controllers') result = { items: [{ id: uuid(4), name: channel.path.controller }], total: 1, limit: 100, offset: 0 };
    else if (part === '/stations') result = { items: [{ id: uuid(5), name: channel.path.station }], total: 1, limit: 100, offset: 0 };
    else if (part === '/modules') result = { items: [{ id: uuid(6), name: channel.path.module }], total: 1, limit: 100, offset: 0 };
    else if (part === '/summary') result = summary;
    else if (part === '/audit') result = { items: [], total: 0, limit: 25, offset: 0 };
    else if (part === '/assignments/preview') result = { wiringImpact:options.wired?physicalImpact:null,projectId: 1, instance, channel, mode: channel.modes[0], compatibility: options.unknown ? { status: 'unknown', code: 'INTERFACE_UNKNOWN', message: 'Допустимые электрические интерфейсы канала не заданы' } : { status: 'compatible', code: 'OK', message: 'Совпадают тип I/O и явно заданный электрический интерфейс' }, previous: null, occupiedBy: channel.assignment, addressConflict: null, allowed: !options.unknown, previewToken: 'a'.repeat(64) };
    else if (part === '/assignments/apply') {
      if (options.stale) { await route.fulfill({ status: 409, json: { error: { code: 'IO_PREVIEW_CHANGED', message: 'Размещение изменилось. Повторите предпросмотр', fieldErrors: { address: ['Адрес изменён другим запросом'] } } } }); return; }
      if (options.delay) await new Promise<void>(resolve => { release = resolve; });
      result = receipts.get(body.requestKey) ?? { id: uuid(7), projectId: 1, path: channel.path, channelLabel: channel.label, instanceId, channelId, controllerId: uuid(4), modeKey: body.modeKey, address: body.address, pinned: body.pinned, designation: instance.designation, engineeringName: instance.name, ioType: 'AI', createdBy: 1, createdAt: stamp, updatedAt: stamp };
      channel.assignment = result as ChannelAssignmentDto; receipts.set(body.requestKey, channel.assignment);
      if (lost) { lost = false; await route.fulfill({ status: 503, json: { error: { message: 'Ответ потерян после принятия запроса' } } }); return; }
    } else if (part === '/assignments/' + uuid(7) + '/pin') { channel.assignment!.pinned = body.pinned; result = channel.assignment; }
    else if (part === '/assignments/' + uuid(7) + '/unassign/preview') result={assignment:channel.assignment,wiringImpact:options.wired?physicalImpact:null,previewToken:'c'.repeat(64)};
    else if (part === '/assignments/' + uuid(7) + '/unassign') { channel.assignment = null; result = { removedId: uuid(7), instanceId, channelId }; if (unassignLost) { unassignLost = false; await route.fulfill({ status: 503, json: { error: { message: 'Ответ освобождения потерян' } } }); return; } }
    else if (part === '/export') { await route.fulfill({ headers: { 'content-disposition': 'attachment; filename="io-P1.xlsx"' }, contentType: 'application/octet-stream', body: 'fixture io export' }); return; }
    else if (part === '/instances/' + instanceId + '/assignment') result = channel.assignment;
    else { await route.fulfill({ status: 404, json: { error: { message: 'Unknown I/O fixture' } } }); return; }
    await route.fulfill({ json: result });
  }); return { release: () => release() };
}
async function openAssignment(page: Page) {
  await page.goto('/projects/1/io?instanceId=' + instanceId);
  await page.getByRole('link', { name: '0001', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Карточка канала I/O' });
  await expect(dialog.getByText('00001_AI', { exact: false })).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Режим канала' }).focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
  await dialog.getByLabel('Адрес', { exact: true }).fill('00001');
  return dialog;
}
test('manual I/O assignment repeats an acknowledged write without another receipt', async ({ page, state }) => {
  await install(page, state, { lost: true }); const dialog = await openAssignment(page);
  await dialog.getByRole('button', { name: 'Проверить назначение' }).click(); await dialog.getByRole('button', { name: 'Применить назначение' }).click();
  await expect(dialog.getByText('Ответ потерян после принятия запроса')).toBeVisible(); await dialog.getByRole('button', { name: 'Применить назначение' }).click();
  await expect(dialog.getByRole('link', { name: /00001_AI/ })).toBeVisible();
  const applies = state.requests.filter(req => req.path.endsWith('/assignments/apply')); expect(applies).toHaveLength(2); expect(applies[0].body).toEqual(applies[1].body); expect((applies[0].body as { address: string }).address).toBe('00001');
});
test('unknown electrical interfaces prevent assignment before apply', async ({ page, state }) => {
  await install(page, state, { unknown: true }); const dialog = await openAssignment(page); await dialog.getByRole('button', { name: 'Проверить назначение' }).click();
  await expect(dialog.getByText('Допустимые электрические интерфейсы канала не заданы')).toBeVisible(); await expect(dialog.getByRole('button', { name: 'Применить назначение' })).toBeDisabled(); expect(state.requests.filter(req => req.path.endsWith('/assignments/apply'))).toHaveLength(0);
});
test('stale I/O preview preserves editable address and reports field conflict', async ({ page, state }) => {
  await install(page, state, { stale: true }); const dialog = await openAssignment(page); await dialog.getByRole('button', { name: 'Проверить назначение' }).click(); await dialog.getByRole('button', { name: 'Применить назначение' }).click();
  await expect(dialog.getByText('Адрес изменён другим запросом')).toBeVisible(); await expect(dialog.getByLabel('Адрес', { exact: true })).toHaveValue('00001');
  await dialog.getByLabel('Адрес', { exact: true }).fill('00002'); await expect(dialog.getByRole('button', { name: 'Применить назначение' })).toHaveCount(0);
});
test('dirty channel protects back navigation and explicit cancellation discards changes', async ({ page, state }) => {
  await install(page, state); await page.goto('/projects/1/io'); await page.getByRole('link', { name: '0001', exact: true }).click(); await page.getByLabel('Адрес', { exact: true }).fill('Черновик'); await page.goBack();
  await expect(page.getByText('Есть несохранённые изменения')).toBeVisible(); await page.getByRole('button', { name: 'Остаться', exact: true }).click(); await expect(page.getByLabel('Адрес', { exact: true })).toHaveValue('Черновик');
  await page.getByRole('dialog', { name: 'Карточка канала I/O' }).getByRole('button', { name: 'Отмена', exact: true }).click(); await page.getByRole('button', { name: 'Отменить изменения', exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('pending channel assignment blocks back until completion', async ({ page, state }) => {
  const fixture = await install(page, state, { delay: true }); const dialog = await openAssignment(page); await dialog.getByRole('button', { name: 'Проверить назначение' }).click(); await dialog.getByRole('button', { name: 'Применить назначение' }).click();
  await expect.poll(() => state.requests.filter(req => req.path.endsWith('/assignments/apply')).length).toBe(1); await page.goBack(); await expect(page).toHaveURL(new RegExp(channelId)); fixture.release(); await expect(dialog.getByRole('link', { name: /00001_AI/ })).toBeVisible();
});
test('archive reads occupied channel and exports without assignment actions', async ({ page, state }) => {
  await install(page, state, { archive: true, occupied: true }); await page.goto('/projects/1/io/' + channelId); const dialog = page.getByRole('dialog', { name: 'Карточка канала I/O' }); await expect(dialog.getByText('Закреплено', { exact: true })).toBeVisible(); await expect(dialog.getByRole('button', { name: 'Проверить назначение' })).toHaveCount(0); await expect(dialog.getByRole('button', { name: 'Освободить канал' })).toHaveCount(0); await dialog.getByRole('button', { name: 'Закрыть' }).click();
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: 'Скачать распределение XLSX' }).click(); expect((await downloaded).suggestedFilename()).toBe('io-P1.xlsx'); expect(state.requests.filter(req => req.method === 'POST' && !req.path.endsWith('/export'))).toHaveLength(0);
});
test('URL search, retry and project change retain their correct scope', async ({ page, state }) => {
  await install(page, state, { listError: true }); await page.goto('/projects/1/io'); await expect(page.getByText('Каналы временно недоступны')).toBeVisible(); await page.getByRole('button', { name: 'Повторить', exact: true }).click(); await expect(page.getByRole('link', { name: '0001', exact: true })).toBeVisible();
  await page.getByLabel('Поиск каналов').fill('absent'); await page.getByLabel('Поиск каналов').press('Enter'); await expect(page).toHaveURL(/q=absent/); await page.reload(); await expect(page.getByLabel('Поиск каналов')).toHaveValue('absent'); const projects = page.getByRole('combobox', { name: 'Текущий проект' }); await projects.focus(); await projects.press('ArrowDown'); const popup = page.locator('.ant-select-dropdown:visible'); await expect(popup).toBeVisible(); await popup.getByTitle('P2 · Независимый проект', { exact: true }).click(); await expect(page).toHaveURL(/projects\/2\/io$/); await expect(page.getByRole('link', { name: '0001', exact: true })).toHaveCount(0); await expect(page.getByText('Каналы не найдены.', { exact: false })).toBeVisible();
});
test('capacity distinguishes unknown demand and shared multimode reserve', async ({ page, state }) => {
  await install(page, state); await page.goto('/projects/1/io?tab=capacity'); await expect(page.getByText('Остаток без детализации', { exact: true })).toBeVisible(); await expect(page.getByText('Логические', { exact: true })).toBeVisible(); await expect(page.getByText('Общие режимы: 1', { exact: true })).toBeVisible(); await expect(page.getByText('Недостаточно совместно', { exact: true })).toBeVisible();
});
test('explicit unpin and unassign preserve the confirmation key after a lost response', async ({ page, state }) => {
  await install(page, state, { occupied: true, unassignLost: true }); await page.goto('/projects/1/io/' + channelId); const dialog = page.getByRole('dialog', { name: 'Карточка канала I/O' });
  await dialog.getByRole('button', { name: 'Снять закрепление', exact: true }).click(); await expect(dialog.getByRole('button', { name: 'Закрепить подключение', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Освободить канал', exact: true }).click(); const confirmation = page.getByRole('dialog', { name: 'Освободить канал?' });
  await confirmation.getByRole('button', { name: 'Подтвердить освобождение', exact: true }).click(); await expect(confirmation.getByText('Ответ освобождения потерян', { exact: true })).toBeVisible();
  await confirmation.getByRole('button', { name: 'Подтвердить освобождение', exact: true }).click(); await expect(confirmation).toHaveCount(0); await expect(dialog.getByText('Свободен', { exact: true })).toBeVisible();
  const requests = state.requests.filter(req => req.path.endsWith('/unassign')); expect(requests).toHaveLength(2); expect(requests[0].body).toEqual(requests[1].body); expect((requests[0].body as { confirmation: string }).confirmation).toBe('ОСВОБОДИТЬ КАНАЛ');
});
test('physical signal options load beyond the first page', async ({ page, state }) => {
  await install(page, state, { candidatePages: true }); await page.goto('/projects/1/io/' + channelId); const dialog = page.getByRole('dialog', { name: 'Карточка канала I/O' });
  await dialog.getByRole('combobox', { name: 'Физический сигнал' }).click(); await page.getByRole('button', { name: 'Ещё физические сигналы' }).click();
  await page.locator('.ant-select-dropdown:visible .rc-virtual-list-holder').evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(page.locator('.ant-select-dropdown:visible').getByTitle(/Экземпляр_0030/)).toBeVisible(); await expect(page.getByRole('button', { name: 'Ещё физические сигналы' })).toHaveCount(0);
});
test('structure tree loads the next hundred-cabinet page without truncation', async ({ page, state }) => {
  await install(page, state, { treePages: true }); await page.goto('/projects/1/io'); await expect(page.getByText('Шкаф · Шкаф_0100', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ещё шкафы' }).click(); await expect(page.getByText('Шкаф · Шкаф_0101', { exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Ещё шкафы' })).toHaveCount(0);
});
for (const width of [1440, 1280, 1024, 768]) test('I/O channel layout ' + width, async ({ page, state }, testInfo) => {
  await install(page, state); await page.setViewportSize({ width, height: 1000 }); await openAssignment(page);
  await page.locator('.ant-modal').evaluate(element => element.getAnimations({ subtree: true }).forEach(animation => animation.finish())); await page.locator('.io-editor .ant-modal-body').evaluate(element => { element.scrollTop = 0; }); await page.screenshot({ path: testInfo.outputPath('io-channel-' + width + '.png'), fullPage: true }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('wired manual assignment requires acknowledgement, resets it on recheck and retries the exact body',async({page,state})=>{
  await install(page,state,{wired:true,lost:true});const dialog=await openAssignment(page);
  await dialog.getByRole('button',{name:'Проверить назначение'}).click();const apply=dialog.getByRole('button',{name:'Применить назначение'}),ack=dialog.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'});
  await expect(apply).toBeDisabled();await expect(dialog.getByText('Соединений: 2',{exact:true})).toBeVisible();await ack.focus();await page.keyboard.press('Space');await expect(apply).toBeEnabled();
  await dialog.getByRole('button',{name:'Проверить назначение'}).click();await expect(ack).not.toBeChecked();await expect(apply).toBeDisabled();await ack.check();await apply.click();await expect(dialog.getByText('Ответ потерян после принятия запроса')).toBeVisible();await apply.click();await expect(dialog.getByRole('link',{name:/00001_AI/})).toBeVisible();
  const calls=state.requests.filter(row=>row.path.endsWith('/assignments/apply'));expect(calls).toHaveLength(2);expect(calls[0].body).toEqual(calls[1].body);expect(calls[0].body).toMatchObject({wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ'});
});
test('wired release requires its preview and retains confirmed physical preservation after a lost response',async({page,state})=>{
  await install(page,state,{wired:true,occupied:true,unassignLost:true});await page.goto('/projects/1/io/'+channelId);const card=page.getByRole('dialog',{name:'Карточка канала I/O'});await card.getByRole('button',{name:'Освободить канал',exact:true}).click();const modal=page.getByRole('dialog',{name:'Освободить канал?'}),submit=modal.getByRole('button',{name:'Подтвердить освобождение'}),ack=modal.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'});
  await expect(ack).toBeVisible();await expect(submit).toBeDisabled();await ack.check();await submit.click();await expect(modal.getByText('Ответ освобождения потерян')).toBeVisible();await expect(ack).toBeDisabled();await expect(modal.getByRole('button',{name:'Обновить проверку освобождения'})).toBeDisabled();await submit.click();await expect(modal).toHaveCount(0);
  const calls=state.requests.filter(row=>row.path.endsWith('/unassign'));expect(calls).toHaveLength(2);expect(calls[0].body).toEqual(calls[1].body);expect(calls[0].body).toMatchObject({wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ',previewToken:'c'.repeat(64)});
});
for(const width of [1440,1280,1024,768])test(`wired channel acknowledgement at ${width}px`,async({page,state},testInfo)=>{
  await install(page,state,{wired:true});await page.setViewportSize({width,height:1000});const modal=await openAssignment(page);await modal.getByRole('button',{name:'Проверить назначение'}).click();await expect(modal.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'})).toBeVisible();await expect(modal).toHaveCSS('opacity','1');await expect(modal).toHaveCSS('transform','none');await modal.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'}).scrollIntoViewIfNeeded();await expect(modal.getByRole('checkbox',{name:'Подтверждаю сохранение физических соединений'})).toBeInViewport();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath(`wire-channel-${width}.png`),fullPage:true});
});
