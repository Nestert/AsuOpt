import type { Page } from '@playwright/test';
import { test, expect } from './fixture';
import { selectOpenAntOption } from './selectAntOption';
import type { DeviceTemplate, DeviceTemplateVersion } from '../../server/src/contracts/deviceTemplates';
import type { SignalRule } from '../../server/src/contracts/signalRules';
const stamp='2026-10-04T10:00:00.000Z';
async function typical(page:Page,state:{requests:Array<{path:string;method:string;body?:unknown}>},options:{loseFirstResponse?:boolean;conflict?:boolean;archived?:boolean}={}){
  let template:DeviceTemplate={id:20,projectId:1,name:'Давление · типовой датчик с длинным названием',description:'Образец',archived:false,latestVersionId:30,versionCount:1,instances:35,createdBy:1,createdAt:stamp,updatedAt:stamp};
  const version:DeviceTemplateVersion={id:30,templateId:20,projectId:1,number:1,content:{device:{deviceType:'Датчик',dataCategory:'kip',systemCode:null},kip:{article:'00123',manufacturer:'Завод'},signals:[{signalId:1,count:3}],documents:[{documentId:5,versionId:7,role:'passport',page:1}]},changeComment:'Исходная',createdBy:1,createdAt:stamp,references:{signals:[{id:1,name:'Давление',type:'AI'}],documents:[{id:5,name:'PDF 0001',resolvedVersionId:7,versionNumber:1,input:{documentId:5,versionId:7,role:'passport',page:1}}]}};
  const versions=[version];
  let rules:SignalRule[]=[{id:'pressure',name:'Датчики давления',enabled:true,categories:['kip'],deviceTypes:['Датчик'],conditions:[{field:'device.cabinetName',operator:'equals',value:'Ш-01'}],signals:[{signalId:1,count:3}]}],policyAt:string|null=null,applyAttempts=0;
  if(options.archived)await page.route('**/api/projects',route=>route.fulfill({contentType:'application/json',body:JSON.stringify([{id:1,name:'Архивный проект',code:'P1',status:'archived'}])}));
  await page.route('**/api/v2/projects/**',async route=>{
    const req=route.request(),url=new URL(req.url()),match=url.pathname.match(/^\/api\/v2\/projects\/(\d+)\/(.*)$/);
    if(!match){await route.fallback();return;}
    const projectId=Number(match[1]),part=match[2],method=req.method(),body=req.postData()?req.postDataJSON():undefined,limit=Number(url.searchParams.get('limit')??25),offset=Number(url.searchParams.get('offset')??0);
    let result:unknown,status=200;
    if(part==='device-templates'&&method==='GET'){const items=projectId===1&&(!url.searchParams.get('q')||template.name.includes(url.searchParams.get('q')!))?[template]:[];result={items,total:items.length,limit,offset};}
    else if(part==='device-templates'&&method==='POST'){template={...template,id:21,name:body.name,instances:0,latestVersionId:31};result={template,version:{...version,id:31,templateId:21,content:body.content}};status=201;}
    else if(part==='device-templates/20')result={template,version:versions.at(-1)};
    else if(part==='device-templates/20/archive'){template={...template,archived:body.archived,updatedAt:stamp};result=template;}
    else if(part==='device-templates/20/versions'){
      if(method==='POST'){versions.push({...version,id:31,number:2,content:body.content,changeComment:body.changeComment});template={...template,latestVersionId:31,versionCount:2};result={template,version:versions.at(-1)};status=201;}
      else result={items:[...versions].reverse().slice(offset,offset+limit),total:versions.length,limit,offset};
    }else if(/^device-template-versions\/\d+$/.test(part))result=versions.find(version=>version.id===Number(part.split('/')[1]));
    else if(part==='device-templates/20/instances'){
      const items=Array.from({length:35},(_,index)=>({deviceId:index+1,designation:String(index+1).padStart(5,'0'),deviceType:'Датчик',versionId:30,versionNumber:1}));result={items:items.slice(offset,offset+limit),total:items.length,limit,offset};
    }else if(part==='device-templates/create/preview')result={version:versions.find(version=>version.id===body.versionId),total:body.designations.length,items:body.designations.map((designation:string)=>({designation,conflict:designation==='00001'})),previewToken:'a'.repeat(64)};
    else if(part==='device-templates/create/apply'){
      applyAttempts++;result={operationId:'created-series',deviceIds:[10001,10002],created:body.designations.length,updated:0};
      if(options.loseFirstResponse&&applyAttempts===1){status=503;result={error:{code:'TEMPORARY_UNAVAILABLE',message:'Ответ операции временно недоступен. Повторите запрос.'}};}
    }else if(part==='device-templates/update/preview')result={previewToken:'b'.repeat(64),total:body.deviceIds.length,affected:body.deviceIds.length,items:body.deviceIds.map((deviceId:number)=>({deviceId,designation:String(deviceId).padStart(5,'0'),previousVersionId:30,previousVersionNumber:1,fields:[{scope:'kip',field:'manufacturer',before:'Ручной производитель',after:'Завод',preserved:body.preserveEditedParameters}],signals:[{signalId:1,name:'Давление',before:8,after:3,preserved:true,reason:'Ручное назначение сохранено'}],documents:[{documentId:5,documentName:'PDF 0001',versionNumber:1,versionId:7,role:'passport',page:1,action:'keep'}],categoryCleanupRequired:false}))};
    else if(part==='device-templates/update/apply')result={operationId:'updated-series',deviceIds:body.deviceIds,created:0,updated:body.deviceIds.length};
    else if(part==='signal-rules'){if(method==='PUT'){rules=body.rules;policyAt=stamp;}result={rules,updatedAt:policyAt};}
    else if(part==='signal-rules/preview')result={previewToken:'c'.repeat(64),policyUpdatedAt:policyAt,total:body.deviceIds.length,affected:body.deviceIds.length,conflicts:options.conflict?1:0,items:body.deviceIds.map((deviceId:number)=>({deviceId,designation:String(deviceId).padStart(5,'0'),matchedRules:rules.map(rule=>({id:rule.id,name:rule.name})),signals:[{signalId:1,name:'Давление',type:'AI',before:1,after:3,ruleIds:['pressure'],disposition:options.conflict?'conflict':'update',reason:options.conflict?'Разные количества: 3, 5':null}]}))};
    else if(part==='signal-rules/apply')result={operationId:'profile-applied',updated:body.deviceIds.length,devices:body.deviceIds.length};
    else {await route.fallback();return;}
    state.requests.push({path:url.pathname,method,body});await route.fulfill({status,contentType:'application/json',body:JSON.stringify(result)});
  });
}
test('template form validates and saves real definitions, parameters and a pinned project document',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical');await page.getByRole('button',{name:'Новый шаблон',exact:true}).click();
  const dialog=page.getByRole('dialog');await expect(dialog).toHaveCSS('opacity','1');await expect(dialog).toHaveCSS('transform','none');await dialog.getByRole('button',{name:'Сохранить шаблон',exact:true}).click();await expect(dialog.getByText('Введите название')).toBeVisible();
  await dialog.getByRole('textbox',{name:'Название шаблона',exact:true}).fill('Датчик 00123');await dialog.getByRole('textbox',{name:'Тип устройства',exact:true}).fill('Датчик');await dialog.getByRole('textbox',{name:'Артикул',exact:true}).fill('00123');
  await dialog.getByRole('button',{name:'Добавить сигнал в набор'}).click();await dialog.getByRole('combobox',{name:'Сигнал 1',exact:true}).focus();await dialog.getByRole('combobox',{name:'Сигнал 1',exact:true}).press('ArrowDown');await selectOpenAntOption(page,'AI · Давление');await dialog.getByRole('spinbutton',{name:'Количество сигнала 1'}).fill('3');
  await dialog.getByText('Документы набора',{exact:true}).click();await dialog.getByRole('button',{name:'Добавить документ в набор'}).click();await dialog.getByRole('combobox',{name:'Документ набора 1'}).focus();await dialog.getByRole('combobox',{name:'Документ набора 1'}).press('ArrowDown');await selectOpenAntOption(page,'PDF 0001');
  await dialog.getByRole('combobox',{name:'Версия документа 1'}).focus();await dialog.getByRole('combobox',{name:'Версия документа 1'}).press('ArrowDown');await selectOpenAntOption(page,'v1 · 0001 Чертёж.pdf');await dialog.getByRole('button',{name:'Сохранить шаблон',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const body=state.requests.find(request=>request.path.endsWith('/device-templates')&&request.method==='POST')?.body;
  expect(body).toMatchObject({name:'Датчик 00123',content:{device:{deviceType:'Датчик',dataCategory:'kip'},kip:{article:'00123'},signals:[{signalId:1,count:3}],documents:[{documentId:5,versionId:7,role:'passport',page:null}]}});
  expect((body as {content:{device:{systemCode?:string}}}).content.device.systemCode).toBeUndefined();
});
test('reviewed leading-zero series retries a lost response with the same request key',async({page,state})=>{
  await typical(page,state,{loseFirstResponse:true});await page.goto('/projects/1/typical/20');await page.getByRole('button',{name:'Создать устройства',exact:true}).click();
  const dialog=page.getByRole('dialog');await dialog.getByRole('textbox',{name:'Префикс ряда'}).fill('КИП-');await dialog.getByRole('textbox',{name:'Начало ряда'}).fill('010');await dialog.getByRole('textbox',{name:'Конец ряда'}).fill('011');await dialog.getByRole('button',{name:'Сформировать ряд'}).click();
  await expect(dialog.getByRole('textbox',{name:'Обозначения создаваемых устройств'})).toHaveValue('КИП-010\nКИП-011');
  await dialog.getByRole('button',{name:'Проверить изменения'}).click();await expect(dialog.getByText('КИП-010',{exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Применить проверенное'}).click();await expect(dialog.getByText('Ответ операции временно недоступен. Повторите запрос.')).toBeVisible();
  await dialog.getByRole('button',{name:'Применить проверенное'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  const bodies=state.requests.filter(request=>request.path.endsWith('/create/apply')).map(request=>request.body);expect(bodies).toHaveLength(2);expect(bodies[0]).toEqual(bodies[1]);expect(bodies[0]).toMatchObject({versionId:30,designations:['КИП-010','КИП-011'],previewToken:'a'.repeat(64)});
});
test('duplicate signals explain the form error and never send a partial template',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical/20');await page.getByRole('button',{name:'Новая версия',exact:true}).click();const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Добавить сигнал в набор'}).click();await dialog.getByRole('combobox',{name:'Сигнал 2',exact:true}).click();await page.getByText('AI · Давление',{exact:true}).last().click();await dialog.getByRole('button',{name:'Сохранить новую версию'}).click();
  await expect(dialog.getByText('Сигнал не должен повторяться в наборе').first()).toBeVisible();expect(state.requests.some(request=>request.path.endsWith('/20/versions')&&request.method==='POST')).toBe(false);
  await dialog.getByRole('button',{name:'Удалить сигнал 2',exact:true}).click();await dialog.getByRole('button',{name:'Сохранить новую версию'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('template draft prevents browser back until the engineer decides',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical');await page.getByRole('button',{name:'Давление · типовой датчик с длинным названием',exact:true}).click();await page.getByRole('button',{name:'Новая версия',exact:true}).click();await page.getByRole('textbox',{name:'Артикул',exact:true}).fill('00999');
  await page.goBack();await expect(page.getByText('Есть несохранённые изменения',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Остаться',exact:true}).click();await expect(page.getByRole('textbox',{name:'Артикул',exact:true})).toHaveValue('00999');await expect(page).toHaveURL(/typical\/20$/);
});
test('occupied positions block apply and an edited series clears the preview',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical/20');await page.getByRole('button',{name:'Создать устройства',exact:true}).click();
  const dialog=page.getByRole('dialog'),positions=dialog.getByRole('textbox',{name:'Обозначения создаваемых устройств'});
  await positions.fill('00001\n0100');await dialog.getByRole('button',{name:'Проверить изменения'}).click();await expect(dialog.getByText('Уже существует',{exact:true})).toBeVisible();await expect(dialog.getByRole('button',{name:'Применить проверенное'})).toBeDisabled();
  await positions.fill('0100');await expect(dialog.getByText('Уже существует',{exact:true})).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Применить проверенное'})).toBeDisabled();expect(state.requests.some(request=>request.path.endsWith('/create/apply'))).toBe(false);
});
test('update selection persists across pages and shows preserved manual values before atomic apply',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical/20');await page.getByRole('button',{name:'Обновить устройства',exact:true}).click();const dialog=page.getByRole('dialog');
  await dialog.getByRole('row').filter({hasText:'00001'}).getByRole('checkbox').check();await dialog.getByTitle('2',{exact:true}).click();await dialog.getByRole('row').filter({hasText:'00026'}).getByRole('checkbox').check();
  await dialog.getByRole('button',{name:'Проверить изменения'}).click();await expect(dialog.getByText('Ручной производитель',{exact:true}).first()).toBeVisible();await expect(dialog.getByText('Ручное назначение сохранено').first()).toBeVisible();
  await dialog.getByRole('button',{name:'Применить проверенное'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);expect(state.requests.find(request=>request.path.endsWith('/update/apply'))?.body).toMatchObject({versionId:30,deviceIds:[1,26],preserveEditedParameters:true,clearPreviousParameters:false});
});
test('publishing a new version leaves devices alone and history keeps the old content addressable',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical/20');await page.getByRole('button',{name:'Новая версия',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('textbox',{name:'Артикул',exact:true}).fill('00456');await dialog.getByRole('button',{name:'Сохранить новую версию'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.requests.some(request=>request.path.endsWith('/update/apply'))).toBe(false);expect(state.requests.find(request=>request.path.endsWith('/20/versions')&&request.method==='POST')?.body).toMatchObject({expectedLatestVersionId:30,content:{kip:{article:'00456'}}});
  await page.getByRole('button',{name:'Открыть v1',exact:true}).click();await expect(page).toHaveURL(/version=30/);await expect(page.getByText('00123',{exact:true})).toBeVisible();await page.reload();await expect(page.getByText('00123',{exact:true})).toBeVisible();
});
test('typed rule editor preserves quantities and removes the value of an empty condition',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical?tab=rules');await page.getByRole('button',{name:'Редактировать правила',exact:true}).click();const dialog=page.getByRole('dialog');await expect(dialog).toHaveCSS('opacity','1');await expect(dialog).toHaveCSS('transform','none');
  await dialog.getByRole('textbox',{name:'Название правила 1'}).fill('Давление без шкафа');await dialog.getByRole('combobox',{name:'Условие правила 1 1',exact:true}).focus();await dialog.getByRole('combobox',{name:'Условие правила 1 1',exact:true}).press('ArrowDown');await page.getByText('Не заполнено',{exact:true}).last().click();await dialog.getByRole('spinbutton',{name:'Количество сигнала 1'}).fill('5');await dialog.getByRole('button',{name:'Сохранить профиль',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.requests.find(request=>request.path.endsWith('/signal-rules')&&request.method==='PUT')?.body).toMatchObject({expectedUpdatedAt:null,rules:[{name:'Давление без шкафа',conditions:[{field:'device.cabinetName',operator:'empty'}],signals:[{signalId:1,count:5}]}]});expect(state.requests.some(request=>request.path.endsWith('/signal-rules/apply'))).toBe(false);
});
test('conflicting rules explain why the whole reviewed profile cannot be applied',async({page,state})=>{
  await typical(page,state,{conflict:true});await page.goto('/projects/1/typical?tab=rules');await page.getByRole('button',{name:'Применить профиль',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('row').filter({hasText:'00001'}).getByRole('checkbox').check();await dialog.getByRole('button',{name:'Проверить изменения'}).click();
  await expect(dialog.getByText('Конфликт',{exact:true})).toBeVisible();await expect(dialog.getByText('Разные количества: 3, 5')).toBeVisible();await expect(dialog.getByRole('button',{name:'Применить проверенное'})).toBeDisabled();expect(state.requests.some(request=>request.path.endsWith('/signal-rules/apply'))).toBe(false);
});
test('archive permits version reading and disables all project/library writes',async({page,state})=>{
  await typical(page,state,{archived:true});await page.goto('/projects/1/typical/20');await expect(page.getByText('00123',{exact:true})).toBeVisible();for(const name of ['Новый шаблон','Новая версия','Создать устройства','Обновить устройства','Архивировать шаблон'])await expect(page.getByRole('button',{name,exact:true})).toBeDisabled();
  await page.getByRole('tab',{name:'Правила сигналов',exact:true}).click();await expect(page.getByRole('button',{name:'Редактировать правила'})).toBeDisabled();await expect(page.getByRole('button',{name:'Применить профиль'})).toBeDisabled();
});
test('draft cancellation asks before discarding a changed template',async({page,state})=>{
  await typical(page,state);await page.goto('/projects/1/typical');await page.getByRole('button',{name:'Новый шаблон',exact:true}).click();const editor=page.getByRole('dialog');await editor.getByRole('textbox',{name:'Название шаблона',exact:true}).fill('Черновик');await editor.getByRole('button',{name:'Отмена',exact:true}).click();await expect(page.getByText('Отменить изменения шаблона?',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Продолжить редактирование'}).click();await expect(page.getByRole('textbox',{name:'Название шаблона',exact:true})).toHaveValue('Черновик');expect(state.requests.some(request=>request.method==='POST'&&request.path.endsWith('/device-templates'))).toBe(false);
});
for(const width of [1440,1280,1024,768])test('typical editors fit '+width+'px',async({page,state})=>{
  await typical(page,state);await page.setViewportSize({width,height:1000});await page.goto('/projects/1/typical/20');await page.getByRole('button',{name:'Новая версия',exact:true}).click();const dialog=page.getByRole('dialog');await expect(dialog).toHaveCSS('transform','none');await expect(dialog).toHaveCSS('opacity','1');const bounds=await dialog.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width+1);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:test.info().outputPath('templates-'+width+'.png'),fullPage:true});
  await dialog.getByRole('button',{name:'Отмена',exact:true}).click();await page.getByRole('tab',{name:'Правила сигналов'}).click();await page.getByRole('button',{name:'Редактировать правила'}).click();await expect(dialog).toHaveCSS('transform','none');await expect(dialog).toHaveCSS('opacity','1');const ruleBounds=await dialog.boundingBox();expect(ruleBounds!.x+ruleBounds!.width).toBeLessThanOrEqual(width+1);await page.screenshot({path:test.info().outputPath('rules-'+width+'.png'),fullPage:true});
});
