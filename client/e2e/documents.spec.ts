import {test,expect} from './fixture';

test('opens document history by URL, pages/searches on the server and resets it on project switch',async({page,state})=>{
  await page.goto('/projects/1/documents/5');await expect(page.getByText('История версий · 2')).toBeVisible();
  await page.getByRole('button',{name:'Закрыть историю версий'}).click();await expect(page).toHaveURL('/projects/1/documents');
  await page.getByTitle('2',{exact:true}).click();await expect(page).toHaveURL(/page=2/);await expect(page.getByText('Документ 0031',{exact:true})).toBeVisible();
  const search=page.getByRole('searchbox',{name:'Поиск документов'});await search.fill('0002');await search.press('Enter');
  await expect(page).toHaveURL(/q=0002/);await expect(page).not.toHaveURL(/page=2/);await expect(page.getByText('Всего документов: 1')).toBeVisible();
  await page.getByRole('button',{name:/История версий: 0002/}).click();await expect(page).toHaveURL(/documents\/101/);await page.reload();await expect(page.getByText('История версий · 1')).toBeVisible();
  const project=page.getByRole('combobox',{name:'Текущий проект'});await project.fill('Независимый проект');await page.getByTitle('P2 · Независимый проект',{exact:true}).click();
  await expect(page).toHaveURL('/projects/2/documents');await expect(page.getByRole('button',{name:'История версий: Независимый документ'})).toBeVisible();await expect(page.getByText('История версий · 1')).toHaveCount(0);
  expect(state.requests.some(req=>req.path==='/api/v2/projects/2/documents')).toBe(true);
});

test('validates file uploads, guards unsaved forms and polls a new comparison until the real result arrives',async({page,state})=>{
  await page.goto('/projects/1/documents');await page.getByRole('button',{name:'Загрузить документ',exact:true}).click();const editor=page.getByRole('dialog',{name:'Загрузить документ',exact:true});
  await editor.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(editor.getByText('Укажите название',{exact:true})).toBeVisible();await expect(editor.getByText('Выберите файл',{exact:true})).toBeVisible();
  await editor.getByRole('textbox',{name:'Название документа'}).fill('00024 Схема шкафа');await editor.locator('input[type=file]').setInputFiles({name:'00024 Чертёж.pdf',mimeType:'application/pdf',buffer:Buffer.from('PDF 24 В')});
  await editor.getByRole('button',{name:'Отмена',exact:true}).click();const cancel=page.getByRole('dialog',{name:'Отменить изменения?',exact:true});await cancel.getByRole('button',{name:'Продолжить редактирование'}).click();await expect(editor.getByRole('textbox',{name:'Название документа'})).toHaveValue('00024 Схема шкафа');
  await editor.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(editor).not.toBeVisible();await expect(page).toHaveURL(/documents\/1000/);await expect(page.getByText('История версий · 1')).toBeVisible();
  const upload=state.requests.find(req=>req.path==='/api/v2/projects/1/documents'&&req.method==='POST')!;expect(upload.body).toMatchObject({name:'00024 Схема шкафа',requestKey:expect.stringMatching(/^[0-9a-f-]{36}$/),file:{filename:'00024 Чертёж.pdf'}});
  await page.getByRole('button',{name:'Новая версия',exact:true}).click();const version=page.getByRole('dialog',{name:'Загрузить новую версию',exact:true});await version.locator('input[type=file]').setInputFiles({name:'00024 Чертёж.pdf',mimeType:'application/pdf',buffer:Buffer.from('PDF 25 В')});
  await version.getByRole('textbox',{name:'Комментарий к версии'}).fill('01.10.2026 · ревизия 02');await version.getByRole('button',{name:'Сохранить',exact:true}).click();
  await expect(page).toHaveURL(/comparison=100/);const report=page.getByRole('dialog',{name:'Сравнение: v1 → v2',exact:true});
  await expect(report.getByText('Полное сравнение текста',{exact:true})).toBeVisible();await expect(report.locator('pre').filter({hasText:'30.09.2026'})).toBeVisible();
  const versionUpload=state.requests.find(req=>req.path==='/api/v2/projects/1/documents/1000/versions'&&req.method==='POST')!;expect(versionUpload.body).toMatchObject({expectedUpdatedAt:expect.any(String),compareWithPrevious:'true',changeComment:'01.10.2026 · ревизия 02'});
  await report.getByRole('button',{name:'Close',exact:true}).click();await expect(page).not.toHaveURL(/comparison=/);await expect(page.getByText('История версий · 2')).toBeVisible();
});

test('keeps form fields after server errors and protects navigation; downloads and deletes use project routes',async({page,state})=>{
  await page.goto('/projects/1/documents');await page.getByRole('button',{name:'История версий: PDF 0001',exact:true}).click();await page.getByRole('button',{name:'Изменить документ',exact:true}).click();const editor=page.getByRole('dialog',{name:'Изменить документ',exact:true});
  const description=editor.getByRole('textbox',{name:'Описание документа'});await description.fill('Новая документация 24 В');
  await page.goBack();const navigation=page.getByRole('dialog',{name:'Есть несохранённые изменения',exact:true});await expect(navigation).toBeVisible();await navigation.getByRole('button',{name:'Остаться',exact:true}).click();await expect(page).toHaveURL('/projects/1/documents/5');
  await editor.getByRole('button',{name:'Отмена',exact:true}).click();const cancel=page.getByRole('dialog',{name:'Отменить изменения?',exact:true});await cancel.getByRole('button',{name:'Продолжить редактирование'}).click();
  await page.route('**/api/v2/projects/1/documents/5',async route=>{if(route.request().method()==='PUT')await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{code:'VALIDATION_ERROR',message:'Проверьте название',fieldErrors:{name:['Название отклонено']},requestId:'docs-error'}})});else await route.fallback();});
  await editor.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(editor.getByText('Название отклонено',{exact:true})).toBeVisible();await expect(description).toHaveValue('Новая документация 24 В');
  await editor.getByRole('button',{name:'Отмена',exact:true}).click();await page.getByRole('dialog',{name:'Отменить изменения?',exact:true}).getByRole('button',{name:'Отменить изменения',exact:true}).click();
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать версию 2',exact:true}).click();expect((await download).suggestedFilename()).toBe('0001 Чертёж.pdf');
  await page.getByRole('button',{name:'Удалить документ',exact:true}).click();await page.getByRole('button',{name:'Удалить',exact:true}).click();await expect(page).toHaveURL('/projects/1/documents');
  expect(state.requests.find(req=>req.path==='/api/v2/projects/1/documents/5'&&req.method==='DELETE')?.body).toEqual({expectedUpdatedAt:'2026-09-30T10:00:00.000Z'});
});

test('allows archive reads and comparison reports while disabling writes',async({page})=>{
  await page.route('**/api/projects',route=>route.fulfill({contentType:'application/json',body:JSON.stringify([{id:1,name:'Архивный',code:'P1',status:'archived'}])}));
  await page.goto('/projects/1/documents/5');await expect(page.getByRole('button',{name:'Загрузить документ',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Изменить документ',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Сравнить версии',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Скачать версию 2',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Отчёт сравнения версии 2',exact:true}).click();await expect(page.getByRole('dialog',{name:'Сравнение: v1 → v2',exact:true})).toBeVisible();
});

test('loads older comparison choices in pages without truncating long version histories',async({page})=>{
  const history=Array.from({length:120},(_,index)=>({id:5000+index,documentId:5,versionNumber:120-index,filename:'Чертёж.pdf',mimeType:'application/pdf',fileSize:100,createdAt:'2026-09-30T10:00:00.000Z',changeComment:null,uploadedBy:1,comparisonId:null,comparisonStatus:null}));
  const offsets:number[]=[];
  await page.route('**/api/v2/projects/1/documents/5/versions?*',async route=>{const url=new URL(route.request().url()),limit=Number(url.searchParams.get('limit')),offset=Number(url.searchParams.get('offset'));offsets.push(offset);await route.fulfill({contentType:'application/json',body:JSON.stringify({items:history.slice(offset,offset+limit),total:120,limit,offset})});});
  let body:Record<string,unknown>|undefined;
  await page.route('**/api/v2/projects/1/documents/5/comparisons',async route=>{body=route.request().postDataJSON();await route.fulfill({status:202,contentType:'application/json',body:JSON.stringify({id:5,jobId:'comparison-job'})});});
  await page.goto('/projects/1/documents/5');await page.getByRole('button',{name:'Сравнить версии',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Сравнить версии',exact:true});
  await dialog.getByRole('button',{name:'Загрузить ещё версии',exact:true}).click();await expect(dialog.getByRole('button',{name:'Загрузить ещё версии',exact:true})).toHaveCount(0);
  const base=dialog.getByRole('combobox',{name:'Базовая версия'});await base.fill('v1 ·');await page.getByTitle('v1 · Чертёж.pdf',{exact:true}).click();
  const target=dialog.getByRole('combobox',{name:'Новая версия'});await target.fill('v120 ·');await page.getByTitle('v120 · Чертёж.pdf',{exact:true}).click();
  await dialog.getByRole('button',{name:'Начать сравнение',exact:true}).click();await expect(dialog).not.toBeVisible();expect(body).toMatchObject({baseVersionId:5119,targetVersionId:5000,requestKey:expect.stringMatching(/^[0-9a-f-]{36}$/)});expect(offsets).toContain(100);
});

test('shows retryable list errors and clears documents when the session expires',async({page})=>{
  let failures=0;
  await page.route('**/api/v2/projects/1/documents?*',async route=>{if(++failures<=2){await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Документы временно недоступны',requestId:'retry-docs'}})});}else await route.fallback();});
  await page.goto('/projects/1/documents');await expect(page.getByText('Документы временно недоступны',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Повторить',exact:true}).click();await page.getByRole('button',{name:'История версий: PDF 0001',exact:true}).click();await expect(page.getByText('История версий · 2')).toBeVisible();
  await page.route('**/api/v2/projects/1/documents/5',route=>route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:{message:'Сессия истекла'}})}));
  await page.getByRole('button',{name:'Обновить документы',exact:true}).click();await expect(page.getByRole('button',{name:'Войти',exact:true})).toBeVisible();await expect(page.getByText('История версий · 2')).toHaveCount(0);
});

for(const width of [1440,1280,1024,768])test(`documents layout and long names at ${width}px`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:1000});await page.goto('/projects/1/documents/101');await expect(page.getByText('История версий · 1')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath(`documents-${width}.png`),fullPage:true,animations:'disabled'});
});
