import type { Page } from '@playwright/test';
import { test, expect } from './fixture';
import { existingImport } from './imports-fixture';
const base='/projects/1/exchange',stamp='2026-10-04T12:00:00.000Z';
async function historyFixtures(page:Page,state:{requests:Array<{path:string;method:string;body?:unknown}>},options:{ambiguous?:boolean;archived?:boolean}={}){
  let retired=false;
  const profile={id:9,projectId:1,name:'КИП · таблица 001',format:'csv',config:{parse:{delimiter:';',encoding:'utf-8',headerRow:1},category:'kip',mapping:{'device.posDesignation':1,'device.deviceType':0,'device.description':2},clearEmpty:false,reconcile:true},columns:[{field:'device.posDesignation',index:1,header:'Позиция'},{field:'device.deviceType',index:0,header:'Тип'}],createdBy:'engineer',createdAt:stamp,updatedAt:stamp};
  if(options.archived)await page.route('**/api/projects',route=>route.fulfill({json:[{id:1,name:'Архив',code:'P1',status:'archived'}]}));
  await page.route('**/api/v2/projects/*/imports**',async route=>{
    const req=route.request(),url=new URL(req.url()),part=url.pathname.split('/imports')[1],method=req.method(),body=method==='GET'?undefined:req.postDataJSON();let result:unknown,status=200;
    if(part===''&&method==='GET')result={items:[{id:existingImport,projectId:1,filename:'0001_ДЛИННЫЙ_ПЕРЕЧЕНЬ_ПРИБОРОВ_ВЕДУЩИЕ_НУЛИ.csv',format:'csv',sha256:'a'.repeat(64),createdAt:stamp,jobId:null,author:'engineer',authorId:1,sourceAvailable:!retired,sourceBytes:retired?0:152,retiredAt:retired?stamp:null,hasPreview:!retired,status:'draft',error:null}],total:26,limit:25,offset:Number(url.searchParams.get('offset')??0)};
    else if(part==='/retention')result={source:'explicit',reports:'until_project_deleted',description:'Исходник и предпросмотр хранятся до явной очистки. Результаты сохраняются до удаления проекта.'};
    else if(part==='/profiles'&&method==='GET')result={items:[profile],total:1,limit:100,offset:0};
    else if(part==='/profiles'&&method==='POST'){result={...profile,...body,id:10};status=201;}
    else if(part==='/profiles/9'&&method==='PUT')result={...profile,...body};
    else if(part==='/profiles/9/resolve'){if(options.ambiguous){status=409;result={error:{code:'IMPORT_PROFILE_COLUMNS',message:'Проверьте колонки файла: профиль не применён',fieldErrors:{'device.description':['Нет колонки: Описание']}}};}else result=profile.config;}
    else if(part.endsWith('/reconciliation'))result={added:25,changed:1,unchanged:0,errors:1,category:'kip',items:[{deviceId:400,designation:'ОТСУТСТВУЕТ-0001',deviceType:'Датчик'}],total:1,limit:25,offset:0};
    else if(part.endsWith('/retire')){retired=true;result={retiredAt:stamp};}
    else if(part.endsWith('/report.xlsx')){state.requests.push({path:url.pathname,method});await route.fulfill({body:Buffer.from('fixture XLSX bytes'),contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});return;}
    else{await route.fallback();return;}
    state.requests.push({path:url.pathname,method,body});await route.fulfill({status,json:result});
  });
}
test('history saves file, author, date and page in URL and opens the exact preview',async({page,state})=>{
  await historyFixtures(page,state);await page.goto(base+'?tab=history');await expect(page.getByText('0001_ДЛИННЫЙ_ПЕРЕЧЕНЬ_ПРИБОРОВ_ВЕДУЩИЕ_НУЛИ.csv')).toBeVisible();
  await page.getByLabel('Поиск по файлу').fill('0001_');await page.getByLabel('Автор',{exact:true}).fill('engineer');await page.getByLabel('Импорт с даты').fill('2026-10-04');
  await page.getByTitle('2',{exact:true}).click();await expect(page).toHaveURL(/page=2/);await page.reload();await expect(page.getByLabel('Поиск по файлу')).toHaveValue('0001_');expect(state.requests.some(req=>req.path==='/api/v2/projects/1/imports')).toBe(true);
  await page.getByRole('link',{name:'Предпросмотр'}).click();await expect(page).toHaveURL(new RegExp(existingImport+'\\?stage=3'));await expect(page.getByText('Проверка готова. Данные ещё не изменены.')).toBeVisible();
});
test('retiring requires the literal phrase, preserves history, and handles cancel',async({page,state})=>{
  await historyFixtures(page,state);await page.goto(base+'?tab=history');await page.getByRole('button',{name:'Очистить исходник'}).click();const dialog=page.getByRole('dialog');await expect(dialog.getByRole('button',{name:'Очистить',exact:true})).toBeDisabled();await dialog.getByRole('button',{name:'Отмена'}).click();expect(state.requests.some(req=>req.path.endsWith('/retire'))).toBe(false);
  await page.getByRole('button',{name:'Очистить исходник'}).click();await dialog.getByLabel('Введите УДАЛИТЬ ИСХОДНИК').fill('УДАЛИТЬ ИСХОДНИК');await dialog.getByRole('button',{name:'Очистить',exact:true}).click();await expect(page.getByText('Исходник очищен',{exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'Предпросмотр'})).toHaveCount(0);expect(state.requests.find(req=>req.path.endsWith('/retire'))?.body).toEqual({confirmation:'УДАЛИТЬ ИСХОДНИК'});
});
test('saved profiles restore checked parameters but do not apply devices automatically',async({page,state})=>{
  await historyFixtures(page,state);await page.goto(base+'/import/'+existingImport+'?stage=1');await page.getByRole('button',{name:'Загрузить профиль',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('combobox',{name:'Профиль импорта'}).click();await page.getByTitle('КИП · таблица 001 · CSV',{exact:true}).click();await dialog.getByRole('button',{name:'Загрузить настройки'}).click();await expect(page).toHaveURL(/stage=2/);await expect(page.getByRole('combobox',{name:'Колонка: Обозначение',exact:true})).toHaveValue('');await expect(page.getByRole('checkbox',{name:/Сверить новый перечень/})).toBeChecked();expect(state.requests.some(req=>req.path.endsWith('/apply'))).toBe(false);
  await page.getByRole('button',{name:'Проверить строки',exact:true}).click();await expect(page.getByText('ОТСУТСТВУЕТ-0001',{exact:true})).toBeVisible();expect(state.requests.find(req=>req.path.endsWith('/preview')&&req.method==='POST')?.body).toMatchObject({reconcile:true,mapping:{'device.posDesignation':1,'device.deviceType':0}});
});
test('ambiguous profile columns explain the missing field and preserve the source settings',async({page,state})=>{
  await historyFixtures(page,state,{ambiguous:true});await page.goto(base+'/import/'+existingImport+'?stage=1');await page.getByRole('button',{name:'Загрузить профиль',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('combobox',{name:'Профиль импорта'}).click();await page.getByTitle('КИП · таблица 001 · CSV',{exact:true}).click();await dialog.getByRole('button',{name:'Загрузить настройки'}).click();await expect(dialog.getByText('Описание: Нет колонки: Описание')).toBeVisible();await expect(page).toHaveURL(/stage=1/);expect(state.requests.some(req=>req.path.endsWith('/preview')&&req.method==='POST')).toBe(false);
});
test('saves new and updated profile using the displayed revision and checked session',async({page,state})=>{
  await historyFixtures(page,state);await page.goto(base+'/import/'+existingImport+'?stage=3');await page.getByRole('button',{name:'Сохранить профиль',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('textbox',{name:'Название профиля'}).fill('Новый профиль 001');await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);expect(state.requests.find(req=>req.path.endsWith('/profiles')&&req.method==='POST')?.body).toEqual({name:'Новый профиль 001',sessionId:existingImport});
  await page.getByRole('button',{name:'Сохранить профиль',exact:true}).click();await dialog.getByRole('combobox',{name:'Профиль импорта'}).click();await page.getByTitle('КИП · таблица 001 · CSV',{exact:true}).click();await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);expect(state.requests.find(req=>req.path.endsWith('/profiles/9')&&req.method==='PUT')?.body).toMatchObject({expectedUpdatedAt:stamp,sessionId:existingImport});
});
test('profile name draft protects navigation and stays after choosing remain',async({page,state})=>{
  await historyFixtures(page,state);await page.goto(base+'?tab=history');await page.getByRole('link',{name:'Предпросмотр'}).click();await page.getByRole('button',{name:'Сохранить профиль',exact:true}).click();await page.getByRole('textbox',{name:'Название профиля'}).fill('Черновик');await page.goBack();const warning=page.getByRole('dialog',{name:'Есть несохранённые изменения'});await expect(warning).toBeVisible();await warning.getByRole('button',{name:'Остаться'}).click();await expect(page.getByRole('textbox',{name:'Название профиля'})).toHaveValue('Черновик');
});
test('offers XLSX alongside JSON for a completed import',async({page,state})=>{
  await historyFixtures(page,state);await page.goto(base+'/import/'+existingImport+'?stage=3');await page.getByRole('checkbox',{name:/Исключить строки с ошибками/}).check();await page.getByRole('button',{name:'Применить позиции (26)'}).click();await expect(page.getByText('Импорт применён',{exact:true})).toBeVisible();const download=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать XLSX'}).click();expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);expect(state.requests.some(req=>req.path.endsWith('/report.xlsx'))).toBe(true);
});
test('archive history and previews disable source clearing and profile writes',async({page,state})=>{
  await historyFixtures(page,state,{archived:true});await page.goto(base+'?tab=history');await expect(page.getByRole('button',{name:'Очистить исходник'})).toBeDisabled();await page.getByRole('link',{name:'Предпросмотр'}).click();await expect(page.getByRole('button',{name:'Сохранить профиль',exact:true})).toBeDisabled();
});
for(const width of [1440,1280,1024,768])test(`import history and profile dialog at ${width}px`,async({page,state},info)=>{
  await historyFixtures(page,state);await page.setViewportSize({width,height:1000});await page.goto(base+'?tab=history');await expect(page.getByText('0001_ДЛИННЫЙ_ПЕРЕЧЕНЬ_ПРИБОРОВ_ВЕДУЩИЕ_НУЛИ.csv')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:info.outputPath(`history-${width}.png`),fullPage:true,animations:'disabled'});
  await page.getByRole('link',{name:'Предпросмотр'}).click();await page.getByRole('button',{name:'Сохранить профиль',exact:true}).click();await expect(page.getByRole('textbox',{name:'Название профиля'})).toBeVisible();await expect.poll(()=>page.locator('.ant-modal').last().evaluate(el=>getComputedStyle(el).opacity+' '+getComputedStyle(el).transform)).toBe('1 none');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.screenshot({path:info.outputPath(`profile-${width}.png`),fullPage:true});
});
