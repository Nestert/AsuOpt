import { test, expect } from './fixture';
test('exports cross-page device selection and complete table filters without client records',async({page,state})=>{
  await page.goto('/projects/1/devices?page=2&limit=50&q=000&dataCategory=kip&noSystem=true&sort=updatedAt&order=DESC');
  await expect(page.locator('.devices-table tbody .position-link')).toHaveCount(50);
  await page.locator('.devices-table tbody input[type=checkbox]').first().check();
  await page.getByTitle('3',{exact:true}).click();await expect(page.locator('.devices-table tbody .position-link').first()).toHaveText('02000');await page.locator('.devices-table tbody input[type=checkbox]').first().check();
  await page.getByRole('button',{name:'Экспорт',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Экспорт проекта'});
  await expect(dialog.getByText('Устройств: 2',{exact:true})).toBeVisible();
  const downloaded=page.waitForEvent('download');await dialog.getByRole('button',{name:'Скачать XLSX'}).click();expect((await downloaded).suggestedFilename()).toBe('devices-P1.xlsx');
  const request=state.requests.find(row=>row.path==='/api/v2/projects/1/exports')!;
  expect(request.body).toEqual({kind:'devices',format:'xlsx',scope:{mode:'selected',deviceIds:[51,2000]}});
  await dialog.getByRole('radio',{name:'Результат фильтра'}).check();
  await expect(dialog.getByRole('textbox',{name:'Поиск для экспорта'})).toHaveValue('000');
  await dialog.getByRole('button',{name:'Скачать XLSX'}).click();
  await expect.poll(()=>state.requests.filter(row=>row.path==='/api/v2/projects/1/exports').length).toBe(2);
  expect(state.requests.filter(row=>row.path==='/api/v2/projects/1/exports')[1].body).toEqual({kind:'devices',format:'xlsx',scope:{mode:'filter',filter:{q:'000',dataCategory:'kip',noSystem:true,sort:'updatedAt',order:'DESC'}}});
});
test('cancels a pending download on project change and keeps archived exports readable',async({page})=>{
  let started=false,release:(()=>void)|undefined;const aborted:string[]=[],downloads:string[]=[];
  page.on('requestfailed',request=>aborted.push(request.url()));page.on('download',download=>downloads.push(download.suggestedFilename()));
  await page.route('**/api/v2/projects/1/exports',async route=>{started=true;await new Promise<void>(resolve=>{release=resolve;});try{await route.fulfill({status:200,contentType:'application/octet-stream',body:'outdated export'});}catch{}});
  await page.goto('/projects/1/exchange?tab=export');await page.getByRole('button',{name:'Скачать XLSX',exact:true}).click();await expect.poll(()=>started).toBe(true);await expect(page.getByRole('status')).toContainText('Сервер формирует файл');
  await page.getByRole('combobox',{name:'Текущий проект'}).focus();await page.getByRole('combobox',{name:'Текущий проект'}).press('ArrowDown');await page.getByTitle('P2 · Независимый проект',{exact:true}).click();
  await expect.poll(()=>aborted.some(url=>url.endsWith('/projects/1/exports'))).toBe(true);release?.();await page.getByRole('tab',{name:'Экспорт',exact:true}).click();await expect(page.getByRole('button',{name:'Скачать XLSX',exact:true})).toBeEnabled();expect(downloads).toEqual([]);
  await page.evaluate(async()=>{const response=await fetch('/api/v2/projects/2',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'archived'})});if(!response.ok)throw new Error('Archive fixture update failed');});await page.reload();await expect(page.getByText('Архивный проект доступен для экспорта')).toBeVisible();const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать XLSX',exact:true}).click();expect((await downloaded).suggestedFilename()).toBe('devices-P2.xlsx');
});
test('offers all five formats and sends selected signal columns',async({page,state})=>{
  await page.goto('/projects/1/exchange?tab=export');
  const select=async(name:string,label:string)=>{const combo=page.getByRole('combobox',{name}),popup=page.locator('.ant-select-dropdown:visible');await combo.focus();await combo.press('ArrowDown');await expect(popup).toBeVisible();for(let step=0;step<4;step++){if(await popup.locator('.ant-select-item-option-active').getAttribute('title')===label)break;await combo.press('ArrowDown');}await expect(popup.locator('.ant-select-item-option-active')).toHaveAttribute('title',label);await combo.press('Enter');await expect(popup).toHaveCount(0);};
  const formats=[['Устройства и параметры','XLSX','devices'],['Назначения сигналов','XLSX','signals'],['Назначения сигналов','PDF','signals'],['Опросные листы','PDF','questionnaire'],['Опросные листы','DOCX','questionnaire']];
  for(const [kind,format,key] of formats){
    await select('Содержимое экспорта',kind);
    await select('Формат экспорта',format);
    const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:`Скачать ${format}`}).click();expect((await downloaded).suggestedFilename()).toBe(`${key}-P1.${format.toLowerCase()}`);
    await expect(page.getByText(/Файл подготовлен:/)).toBeVisible();
  }
  const calls=state.requests.filter(row=>row.path==='/api/v2/projects/1/exports');expect(calls).toHaveLength(5);
  expect(calls[2].body).toMatchObject({kind:'signals',format:'pdf',columns:['device','deviceType','name','type','count','plc'],scope:{mode:'all'}});
});
test('retains settings after a blob error, and clears selection on project change',async({page,state})=>{
  await page.goto('/projects/1/exchange?tab=export');await page.getByRole('radio',{name:'Выбранные позиции'}).check();
  await page.getByRole('combobox',{name:'Позиции для экспорта'}).focus();await page.getByRole('combobox',{name:'Позиции для экспорта'}).press('ArrowDown');await page.getByRole('combobox',{name:'Позиции для экспорта'}).fill('00001');await page.getByTitle('00001 · Датчик',{exact:true}).click();await page.keyboard.press('Escape');
  await page.route('**/api/v2/projects/1/exports',route=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:{code:'EXPORT_EMPTY',message:'Обновите выбранную область',requestId:'export-fail'}})}));
  await page.getByRole('button',{name:'Скачать XLSX'}).click();await expect(page.getByText('Обновите выбранную область')).toBeVisible();await expect(page.getByText('Запрос: export-fail')).toBeVisible();
  expect(state.requests.filter(row=>row.path==='/api/v2/projects/1/exports/preview').at(-1)?.body).toMatchObject({scope:{mode:'selected',deviceIds:[1]}});
  await page.getByRole('combobox',{name:'Текущий проект'}).focus();await page.getByRole('combobox',{name:'Текущий проект'}).press('ArrowDown');await page.getByTitle('P2 · Независимый проект',{exact:true}).click();
  await expect(page).toHaveURL(/projects\/2\/exchange$/);await page.getByRole('tab',{name:'Экспорт',exact:true}).click();
  await expect(page.getByRole('radio',{name:'Весь проект'})).toBeChecked();await expect(page.getByText('Устройств: 2',{exact:true})).toBeVisible();
});
test('prevents downloads for an empty filter and empty signal columns',async({page,state})=>{
  await page.goto('/projects/1/exchange?tab=export');await page.getByRole('radio',{name:'Результат фильтра'}).check();await page.getByRole('textbox',{name:'Поиск для экспорта'}).fill('absent');
  await expect(page.getByText('В выбранной области нет устройств')).toBeVisible();await expect(page.getByRole('button',{name:'Скачать XLSX'})).toBeDisabled();
  await page.getByRole('radio',{name:'Весь проект'}).check();await page.getByRole('combobox',{name:'Содержимое экспорта'}).focus();await page.getByRole('combobox',{name:'Содержимое экспорта'}).press('ArrowDown');await page.locator('.ant-select-dropdown:visible').getByTitle('Назначения сигналов',{exact:true}).click();
  for(const label of ['Обозначение','Тип устройства','Название сигнала','Тип сигнала','Количество','ПЛК']){const box=page.getByRole('checkbox',{name:label,exact:true});await box.press('Space');await expect(box).not.toBeChecked();}
  await expect(page.getByRole('button',{name:'Скачать XLSX'})).toBeDisabled();expect(state.requests.filter(row=>row.path.endsWith('/exports'))).toHaveLength(0);
});
for(const width of [1440,1280,1024,768])test(`export form has no document overflow at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:1000});await page.goto('/projects/1/exchange?tab=export');
  await page.getByRole('combobox',{name:'Содержимое экспорта'}).focus();await page.getByRole('combobox',{name:'Содержимое экспорта'}).press('ArrowDown');await page.locator('.ant-select-dropdown:visible').getByTitle('Назначения сигналов',{exact:true}).click();await page.getByRole('radio',{name:'Результат фильтра'}).check();
  await expect(page.getByText('Устройств: 10000',{exact:true})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
