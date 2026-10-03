import {test,expect} from './fixture';
import { existingImport } from './imports-fixture';
const route=`/projects/1/exchange/import/${existingImport}`;
test('reads CSV options, maps shared fields, explicitly excludes errors and polls the real job stages',async({page,state})=>{
  await page.goto('/projects/1/exchange');await page.locator('input[type=file]').setInputFiles({name:'0001.csv',mimeType:'text/csv',buffer:Buffer.from('Позиция;Тип\n0001;Датчик')});
  await page.getByRole('combobox',{name:'Кодировка CSV'}).press('Enter');await page.getByTitle('WINDOWS-1251',{exact:true}).click();await page.getByRole('button',{name:'Прочитать файл',exact:true}).click();await expect(page).toHaveURL(/exchange\/import\/.*stage=1/);
  await page.getByRole('button',{name:'К сопоставлению колонок'}).click();await expect(page.getByRole('combobox',{name:'Колонка: Обозначение',exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:'Колонка: Тип устройства',exact:true}).fill('2. Тип');await page.getByTitle('2. Тип',{exact:true}).click();
  await page.getByRole('combobox',{name:'Колонка: КИП · Единица измерения',exact:true}).fill('4. Единица');await page.getByTitle('4. Единица',{exact:true}).click();
  await page.getByRole('button',{name:'Проверить строки',exact:true}).click();
  await expect(page.getByText('Проверка готова. Данные ещё не изменены.')).toBeVisible();const apply=page.getByRole('button',{name:'Применить позиции (2)',exact:true});await expect(apply).toBeDisabled();await page.getByRole('checkbox',{name:/Исключить строки с ошибками \(1\)/}).check();await apply.click();
  await expect(page.getByText('Импорт выполняется',{exact:true})).toBeVisible();await expect(page.getByText('Импорт применён',{exact:true})).toBeVisible();await expect(page.getByText('Создано: 1. Обновлено: 1. Исключено ошибочных строк: 1.')).toBeVisible();
  const upload=state.requests.find(req=>req.method==='POST'&&req.path.endsWith('/imports'))!.body as Record<string,string>;expect(JSON.parse(upload.parse)).toMatchObject({encoding:'windows-1251'});
  const checked=state.requests.find(req=>req.path.endsWith('/preview')&&req.method==='POST')!.body as Record<string,unknown>;expect(checked).toMatchObject({category:'kip',clearEmpty:false,mapping:{'device.posDesignation':0,'device.deviceType':1,'kip.measureUnit':3}});
  const submitted=state.requests.find(req=>req.path.endsWith('/apply'))!.body as Record<string,unknown>;expect(submitted.excludeErrorRows).toBe(true);expect(submitted.requestKey).toMatch(/^[0-9a-f-]{36}$/);
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать полный отчёт'}).click();expect((await download).suggestedFilename()).toMatch(/^Импорт-.*\.json$/);await page.reload();await expect(page.getByText('Импорт применён',{exact:true})).toBeVisible();
});
test('restores preview pages, keeps mapping edits after errors and protects project changes',async({page,state})=>{
  await page.goto(route+'?stage=3&page=2');await expect(page.getByText('Всего строк: 27')).toBeVisible();await expect(page.getByText('00027',{exact:true})).toBeVisible();await page.reload();await expect(page.getByText('00027',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Изменить сопоставление'}).click();await page.getByRole('textbox',{name:'Тип по умолчанию'}).fill('Датчик давления 24 В');
  await page.getByRole('combobox',{name:'Текущий проект'}).fill('Независимый проект');await page.getByTitle('P2 · Независимый проект',{exact:true}).click();const dialog=page.getByRole('dialog',{name:'Есть несохранённые изменения'});await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'Остаться'}).click();await expect(page.getByRole('textbox',{name:'Тип по умолчанию'})).toHaveValue('Датчик давления 24 В');
  await page.route('**/api/v2/projects/1/imports/*/preview',r=>r.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{message:'Колонка изменилась',fieldErrors:{mapping:['Проверьте колонку']},requestId:'map-test'}})}));await page.getByRole('button',{name:'Проверить строки'}).click();await expect(page.getByText('Колонка изменилась',{exact:true})).toBeVisible();await expect(page.getByRole('textbox',{name:'Тип по умолчанию'})).toHaveValue('Датчик давления 24 В');expect(state.requests.some(req=>req.path==='/api/v2/projects/2/imports/'+existingImport)).toBe(false);
});
test('retries a lost apply response with the same key',async({page,state})=>{
  let requests=0,firstKey:string|undefined;
  await page.route('**/api/v2/projects/1/imports/*/apply',async route=>{const body=route.request().postDataJSON();if(++requests===1){firstKey=body.requestKey;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Ответ не получен'}})});}else{expect(body.requestKey).toBe(firstKey);await route.fallback();}});
  await page.goto(route+'?stage=3');await page.getByRole('checkbox',{name:/Исключить строки с ошибками \(1\)/}).check();await page.getByRole('button',{name:'Применить позиции (26)'}).click();await expect(page.getByText('Ответ не получен',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Применить позиции (26)'}).click();await expect(page.getByText('Импорт применён',{exact:true})).toBeVisible();expect(requests).toBe(2);expect(state.requests.some(req=>req.path.endsWith('/apply'))).toBe(true);
});
test('selects XLSX sheets and requires rereading changed parser settings',async({page,state})=>{
  await page.goto('/projects/1/exchange');await page.locator('input[type=file]').setInputFiles({name:'Листы.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture workbook')});await page.getByRole('spinbutton',{name:'Строка заголовков'}).fill('2');await page.getByRole('button',{name:'Прочитать файл',exact:true}).click();
  const next=page.getByRole('button',{name:'К сопоставлению колонок'});await expect(next).toBeEnabled();await page.getByRole('combobox',{name:'Лист XLSX'}).press('Enter');await page.getByTitle('КИП',{exact:true}).click();await expect(next).toBeDisabled();
  await page.getByRole('button',{name:'Перечитать с настройками'}).click();await expect(next).toBeEnabled();await next.click();await page.getByRole('textbox',{name:'Тип по умолчанию'}).fill('Датчик');await page.getByRole('button',{name:'Проверить строки'}).click();await expect(page.getByText('Проверка готова. Данные ещё не изменены.')).toBeVisible();
  const checked=state.requests.find(req=>req.path.endsWith('/preview')&&req.method==='POST')!.body as Record<string,unknown>;expect(checked).toMatchObject({parse:{sheet:'КИП',headerRow:2},defaultDeviceType:'Датчик'});
});
test('refreshes stale previews explicitly and clears the wizard when authorization expires',async({page,state})=>{
  await page.route('**/api/v2/projects/1/imports/*/apply',route=>route.fulfill({status:409,json:{error:{code:'IMPORT_PREVIEW_STALE',message:'Данные изменились после проверки'}}}));
  await page.goto(route+'?stage=3');await page.getByRole('checkbox',{name:/Исключить строки с ошибками \(1\)/}).check();await page.getByRole('button',{name:'Применить позиции (26)'}).click();await expect(page.getByText('Данные изменились после проверки',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Проверить строки заново'}).click();await expect(page.getByText('Данные изменились после проверки',{exact:true})).toHaveCount(0);expect(state.requests.some(req=>req.path.endsWith('/preview')&&req.method==='POST')).toBe(true);await expect(page.getByRole('checkbox',{name:/Исключить строки с ошибками \(1\)/})).not.toBeChecked();
  await page.route('**/api/v2/projects/1/imports/*',route=>route.fulfill({status:401,json:{error:{message:'Сессия истекла'}}}));await page.reload();await expect(page.getByRole('button',{name:'Войти',exact:true})).toBeVisible();await expect(page.getByText('Проверка готова. Данные ещё не изменены.')).toHaveCount(0);
});
test('opens archive previews as read-only and cancels file replacement',async({page})=>{
  await page.route('**/api/projects',route=>route.fulfill({json:[{id:1,name:'Архивный',code:'P1',status:'archived'}]}));
  await page.goto(route+'?stage=3');await expect(page.getByRole('button',{name:'Применить позиции (26)'})).toBeDisabled();await expect(page.getByRole('button',{name:'Изменить сопоставление'})).toBeDisabled();
  await page.getByRole('button',{name:'Другой файл'}).click();await expect(page).toHaveURL(/\/projects\/1\/exchange\?stage=0/);await expect(page.getByRole('button',{name:'Прочитать файл'})).toBeDisabled();
});
for(const width of [1440,1280,1024,768])test(`import wizard at ${width}px with long filenames`,async({page},info)=>{
  await page.setViewportSize({width,height:1000});await page.goto(route+'?stage=3');await expect(page.getByText('Всего строк: 27')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:info.outputPath(`import-${width}.png`),fullPage:true,animations:'disabled'});
});
