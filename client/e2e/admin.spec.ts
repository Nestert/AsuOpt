import { test, expect } from './fixture';
import type { Page } from '@playwright/test';
const wiringCounts={wire_cables:1,wire_cores:2,wire_strips:3,wire_points:4,wire_connections:5,wire_circuits:6,wire_circuit_connections:7,wire_circuit_instances:8};
const overview={tables:[{name:'device_references',count:10002},{name:'projects',count:2}],integrity:['ok'],foreignKeyViolations:0,pendingFileDeletions:0,runningJobs:0,queuedJobs:0,failedJobs:0};
async function maintenance(page:Page){
  const applied:Array<Record<string,unknown>>=[];
  await page.route('**/api/v2/admin/**',async route=>{
    const part=new URL(route.request().url()).pathname.split('/').pop(),body=route.request().postDataJSON();
    if(part==='overview'){await route.fulfill({json:overview});return;}
    if(part==='preview'){await route.fulfill({json:{scope:body,project:body.action==='unused_signals'?null:{id:body.projectId,code:`P${body.projectId}`,name:'Контрольный набор 10 000',status:'active'},counts:body.action==='unused_signals'?{signals:0}:body.action==='project_wiring'?wiringCounts:{devices:body.projectId===1?10000:2,assignments:body.projectId===1?10000:2,documents:1,versions:2,files:2},confirmation:body.action==='unused_signals'?'СПРАВОЧНИК':`P${body.projectId}`,previewToken:'a'.repeat(64)}});return;}
    applied.push(body);await route.fulfill({json:{operationId:body.requestKey,scope:body.scope,counts:body.scope.action==='project_wiring'?wiringCounts:{devices:10000},cleanupPending:false}});
  });return applied;
}
test('restricts the administrative page to administrators',async({page,state})=>{
  await page.goto('/projects/1/admin');await expect(page).toHaveURL(/\/projects\/1\/devices$/);expect(state.requests.some(r=>r.path.startsWith('/api/v2/admin'))).toBe(false);await expect(page.getByRole('menuitem',{name:/Обслуживание/})).toHaveCount(0);
});
test('requires exact confirmation, refreshes stale previews and reuses the request key after a lost response',async({page,state})=>{
  state.role='admin';const applied=await maintenance(page);let lost=true;
  await page.route('**/api/v2/admin/apply',async route=>{const body=route.request().postDataJSON();applied.push(body);if(lost){lost=false;await route.fulfill({status:503,json:{error:{message:'Ответ не получен',requestId:'admin-retry'}}});}else await route.fulfill({json:{operationId:body.requestKey,scope:body.scope,counts:{devices:10000},cleanupPending:false}});});
  await page.goto('/projects/1/admin');await page.getByRole('button',{name:'Окончательно удалить проект',exact:true}).click();const dialog=page.getByRole('dialog');await expect(dialog.getByText('10000',{exact:true}).first()).toBeVisible();const submit=dialog.getByRole('button',{name:'Выполнить операцию',exact:true}),input=dialog.getByRole('textbox');await expect(submit).toBeDisabled();await input.fill('p1');await expect(submit).toBeDisabled();await input.fill('P1');await dialog.getByRole('button',{name:'Обновить предпросмотр'}).click();await expect(input).toHaveValue('');await input.fill('P1');await submit.click();await expect(dialog.getByText('Запрос: admin-retry')).toBeVisible();await expect(input).toHaveValue('P1');await submit.click();await expect(page).toHaveURL(/\/projects$/);expect(applied).toHaveLength(2);expect(applied[1]).toEqual(applied[0]);expect(applied[0]).toMatchObject({scope:{action:'project_delete',projectId:1},confirmation:'P1'});expect(await page.evaluate(()=>localStorage.getItem('currentProjectId'))).toBeNull();
});
test('prevents navigation while applying and keeps the project context for maintenance',async({page,state})=>{
  state.role='admin';await maintenance(page);let release!:()=>void;await page.route('**/api/v2/admin/apply',async route=>{await new Promise<void>(resolve=>release=resolve);const body=route.request().postDataJSON();await route.fulfill({json:{operationId:body.requestKey,scope:body.scope,counts:{assignments:10000},cleanupPending:false}});});
  await page.goto('/projects/1/devices');await page.getByRole('menuitem',{name:/Обслуживание базы/}).click();await page.getByRole('button',{name:'Снять назначения проекта',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('textbox').fill('P1');await dialog.getByRole('button',{name:'Выполнить операцию'}).click();await expect(dialog.getByText('Операция выполняется. Дождитесь ответа перед переходом.')).toBeVisible();await expect(dialog.getByRole('button',{name:'Отмена',exact:true})).toBeDisabled();await page.evaluate(()=>history.back());await expect(page).toHaveURL(/\/projects\/1\/admin$/);release();await expect(dialog).toHaveCount(0);await page.getByRole('menuitem',{name:/Устройства/}).click();await expect(page).toHaveURL(/\/projects\/1\/devices$/);
});
test('allows a zero-record global preview to be cancelled and reloads the chosen project',async({page,state})=>{
  state.role='admin';const applied=await maintenance(page);await page.goto('/projects/2/admin');await page.getByRole('button',{name:'Удалить устройства проекта',exact:true}).click();await expect(page.getByRole('dialog').getByText('2',{exact:true}).first()).toBeVisible();await page.getByRole('dialog').getByRole('button',{name:'Отмена',exact:true}).click();await page.getByRole('button',{name:'Удалить неиспользуемые сигналы',exact:true}).click();await expect(page.getByRole('dialog').getByText('Общий справочник всех проектов')).toBeVisible();await expect(page.getByRole('dialog').getByText('0',{exact:true})).toBeVisible();await page.getByRole('dialog').getByRole('button',{name:'Отмена',exact:true}).click();expect(applied).toHaveLength(0);await page.reload();await expect(page.getByRole('heading',{name:'Обслуживание базы'})).toBeVisible();await expect(page).toHaveURL(/\/projects\/2\/admin$/);
});
test('confirms wiring cleanup by keyboard, retries a lost response and retains the project',async({page,state})=>{
  state.role='admin';const applied=await maintenance(page);let lost=true;
  await page.route('**/api/v2/admin/apply',async route=>{const body=route.request().postDataJSON();applied.push(body);if(lost){lost=false;await route.fulfill({status:503,json:{error:{message:'Ответ не получен',requestId:'wire-retry'}}});}else await route.fulfill({json:{operationId:body.requestKey,scope:body.scope,counts:wiringCounts,cleanupPending:false}});});
  await page.goto('/projects/1/admin');await page.getByRole('button',{name:'Удалить проводку проекта',exact:true}).click();const dialog=page.getByRole('dialog'),input=dialog.getByRole('textbox'),submit=dialog.getByRole('button',{name:'Выполнить операцию'});
  for(const label of ['Кабели','Жилы','Клеммные полосы','Точки подключения','Соединения','Цепи','Соединения в цепях','Экземпляры сигналов в цепях'])await expect(dialog.getByText(label,{exact:true})).toBeVisible();
  await expect(submit).toBeDisabled();await input.fill('P1');await input.press('Tab');await expect(dialog.getByRole('button',{name:'Обновить предпросмотр'})).toBeFocused();await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'Отмена',exact:true})).toBeFocused();await page.keyboard.press('Tab');await expect(submit).toBeFocused();await page.keyboard.press('Enter');await expect(dialog.getByText('Запрос: wire-retry')).toBeVisible();await submit.click();await expect(dialog).toHaveCount(0);await expect(page.getByText('Операция завершена',{exact:true})).toBeVisible();await expect(page).toHaveURL(/\/projects\/1\/admin$/);expect(applied).toHaveLength(2);expect(applied[1]).toEqual(applied[0]);expect(applied[0]).toMatchObject({scope:{action:'project_wiring',projectId:1},confirmation:'P1'});
});
for(const width of [1440,1280,1024,768])test(`maintenance layout and confirmation at ${width}px`,async({page,state},testInfo)=>{
  state.role='admin';await maintenance(page);await page.setViewportSize({width,height:1000});
  await page.goto('/projects/1/admin');await expect(page.getByText('SQLite: ok')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath(`admin-${width}.png`),fullPage:true,animations:'disabled'});
  const dialog=page.getByRole('dialog');
  await page.getByRole('button',{name:'Окончательно удалить проект',exact:true}).click();
  await expect(dialog.getByRole('textbox')).toBeVisible();
  // Playwright visibility permits opacity zero; wait for Ant Design's appearance motion before capturing it.
  await expect(dialog).toHaveCSS('opacity','1');await expect(dialog).toHaveCSS('transform','none');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath(`admin-confirm-${width}.png`)});
  await dialog.getByRole('button',{name:'Отмена',exact:true}).click();await expect(dialog).toHaveCount(0);
  await page.getByRole('button',{name:'Удалить проводку проекта',exact:true}).click();
  await expect(dialog.getByText('Экземпляры сигналов в цепях',{exact:true})).toBeVisible();
  await expect(dialog).toHaveCSS('opacity','1');await expect(dialog).toHaveCSS('transform','none');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath(`admin-wire-${width}.png`)});
});
