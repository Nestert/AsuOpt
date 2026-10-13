import type { Page } from '@playwright/test';
import { test,expect } from './fixture';
import type { TerminalStripDto,WiringPointDto,TerminalStripCreate,TerminalStripPatch,WiringPointCreate,WiringPointPatch } from '../../server/src/contracts/wiring';
import type { CabinetDto,ChannelDto } from '../../server/src/contracts/ioPlacement';
const stamp='2026-10-13T00:00:00.000Z',id=(n:number)=>'b9999999-9999-4999-8999-'+String(n).padStart(12,'0');
const cabinets:CabinetDto[]=Array.from({length:30},(_,n)=>({id:id(n+1),projectId:1,name:'0001-Шкаф-'+String(n+1).padStart(2,'0'),createdBy:1,createdAt:stamp,updatedAt:stamp,description:null,location:null,controllers:0,stations:0}));
const strips:TerminalStripDto[]=Array.from({length:30},(_,n)=>({id:id(n+101),projectId:1,label:'0001-XT-'+String(n+1).padStart(2,'0'),createdBy:1,createdAt:stamp,updatedAt:stamp,description:null,location:null,cabinetId:null,cabinetName:null,points:0}));
const channel:ChannelDto={id:id(201),projectId:1,label:'01',ordinal:1,path:{cabinetId:id(1),cabinet:'0001-Шкаф-01',controllerId:id(202),controller:'PLC1',stationId:id(203),station:'ST1',moduleId:id(204),module:'DI1',slotLabels:['01']},modes:[],assignment:null,unknownInterfaces:true};
async function install(page:Page,state:{requests:Array<{path:string;method:string;body?:unknown}>},options:{lostStrip?:boolean;missingCabinet?:boolean;lostPoint?:boolean}={}){
 const rows=[...strips],points:WiringPointDto[]=[],receipts=new Map<string,{body:string;row:TerminalStripDto|WiringPointDto}>();let stripLost=false,pointLost=false;
 if(options.missingCabinet)rows[0]={...rows[0],cabinetId:id(999),cabinetName:'Недоступный шкаф'};
 const paginated=(items:unknown[],url:URL)=>{const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??25);return{items:items.slice(offset,offset+limit),total:items.length,limit,offset};};
 await page.route('**/api/v2/projects/*/io/**',async route=>{
  const url=new URL(route.request().url()),part=url.pathname.split('/io/')[1];state.requests.push({path:url.pathname+url.search,method:route.request().method()});let result:unknown,status=200;
  if(part==='cabinets')result=paginated(cabinets.filter(row=>row.name.includes(url.searchParams.get('q')??'')),url);
  else if(part.startsWith('cabinets/')){result=cabinets.find(row=>row.id===part.split('/')[1]);if(!result){status=404;result={error:{code:'NOT_FOUND',message:'Выбранный шкаф недоступен'}};}}
  else if(part==='channels')result=paginated([channel],url);
  else if(part==='channels/'+channel.id)result=channel;
  else{status=404;result={error:{message:'Unknown owner fixture'}};}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(result)});
 });
 await page.route('**/api/v2/projects/*/wiring/**',async route=>{
  const req=route.request(),url=new URL(req.url()),part=url.pathname.split('/wiring/')[1],method=req.method(),body=req.postData()?req.postDataJSON():undefined;
  state.requests.push({path:url.pathname+url.search,method,body});let result:unknown,status=200;
  if(method==='GET'){
   if(part==='strips')result=paginated(rows.filter(row=>row.label.includes(url.searchParams.get('q')??'')),url);
   else if(part.startsWith('strips/'))result=rows.find(row=>row.id===part.split('/')[1]);
   else if(part==='points')result=paginated(points,url);
   else if(part.startsWith('points/'))result=points.find(row=>row.id===part.split('/')[1]);
   else result=paginated([],url);
  }else{
   const input=body as TerminalStripCreate|TerminalStripPatch|WiringPointCreate|WiringPointPatch,previous=receipts.get(input.requestKey);
   if(previous){if(previous.body!==JSON.stringify(body)){status=409;result={error:{message:'Другой запрос с этим ключом'}};}else result=previous.row;}
   else if(part==='strips'&&method==='POST'){const content=(input as TerminalStripCreate).content,row:TerminalStripDto={id:id(301),projectId:1,createdBy:1,createdAt:stamp,updatedAt:stamp,...content,cabinetName:cabinets.find(row=>row.id===content.cabinetId)?.name??null,points:0};rows.push(row);result=row;status=201;}
   else if(part.startsWith('strips/')&&method==='PUT'){const index=rows.findIndex(row=>row.id===part.split('/')[1]);rows[index]={...rows[index],...(input as TerminalStripPatch).changes};result=rows[index];}
   else if(part==='points'&&method==='POST'){const content=(input as WiringPointCreate).content,row:WiringPointDto={id:id(401),projectId:1,createdBy:1,createdAt:stamp,updatedAt:stamp,...content,ownerLabel:content.kind==='terminal'?rows.find(row=>row.id===content.stripId)?.label??null:content.kind==='device'?'00002-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-УСТРОЙСТВА-ЯЧЕЙКА-001':content.kind==='channel'?'DI1 / 01':null,connectionEnds:0};points.push(row);result=row;status=201;}
   else if(part.startsWith('points/')&&method==='PUT'){const index=points.findIndex(row=>row.id===part.split('/')[1]);points[index]={...points[index],...(input as WiringPointPatch).changes};result=points[index];}
   else{status=404;result={error:{message:'Unknown wiring owner write'}};}
   if(status<400&&!previous){receipts.set(input.requestKey,{body:JSON.stringify(body),row:result as TerminalStripDto|WiringPointDto});if((part==='strips'&&options.lostStrip&&!stripLost)||(part==='points'&&options.lostPoint&&!pointLost)){if(part==='strips')stripLost=true;else pointLost=true;await route.abort('failed');return;}}
  }
  if(result===undefined){status=404;result={error:{message:'Объект не найден'}};}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(result)});
 });
}
async function open(page:Page,button:string,title:string){await page.goto('/projects/1/wiring');await page.getByRole('button',{name:button,exact:true}).click();const dialog=page.getByRole('dialog',{name:title});await expect(dialog).toHaveCSS('opacity','1');await expect(dialog).toHaveCSS('transform','none');return dialog;}
async function nextPage(page:Page,text:string){await page.getByRole('button',{name:'Ещё варианты',exact:true}).click();await expect(page.getByRole('button',{name:'Ещё варианты',exact:true})).toHaveCount(0);await page.locator('.ant-select-dropdown:visible .rc-virtual-list-holder').hover();await page.mouse.wheel(0,1000);await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:text}).click();}
async function choose(page:Page,label:string,text:string){const input=page.getByRole('combobox',{name:label,exact:true});await input.focus();await input.press('ArrowDown');await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:text}).last().click();await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);}
test('strip cabinet pages and selected lookup preserve exact owner and raw text through reload replay',async({page,state})=>{
 await install(page,state,{lostStrip:true});const dialog=await open(page,'Новый клеммник','Создать · Клеммник');await dialog.getByRole('textbox',{name:'Обозначение клеммника',exact:true}).fill('00001-XT');await dialog.getByRole('textbox',{name:'Описание проводки',exact:true}).fill('  Исходное описание\nпо схеме  ');
 const owner=dialog.getByRole('combobox',{name:'Шкаф клеммника',exact:true});await owner.focus();await owner.press('ArrowDown');await nextPage(page,cabinets[26].name);await expect.poll(()=>state.requests.some(row=>row.path==='/api/v2/projects/1/io/cabinets/'+id(27))).toBe(true);await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(dialog.getByRole('button',{name:'Восстановить результат проводки'})).toBeEnabled();const body=state.requests.find(row=>row.method==='POST')!.body;expect(body).toMatchObject({content:{label:'00001-XT',cabinetId:id(27),location:null,description:'  Исходное описание\nпо схеме  '}});await page.reload();await expect(page.getByRole('textbox',{name:'Обозначение клеммника',exact:true})).toHaveValue('00001-XT');await expect(page.getByRole('combobox',{name:'Шкаф клеммника',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Восстановить результат проводки'}).click();await expect(page).toHaveURL(new RegExp('/strip/'+id(301)));expect(state.requests.filter(row=>row.method==='POST').map(row=>row.body)).toEqual([body,body]);
});
test('a failed current cabinet lookup blocks a strip patch without removing its saved association',async({page,state})=>{
 await install(page,state,{missingCabinet:true});await page.goto('/projects/1/wiring/strip/'+id(101));await page.getByRole('button',{name:'Изменить клеммник'}).click();const dialog=page.getByRole('dialog',{name:'Изменить · Клеммник'});await expect(dialog.getByText('Выбранный шкаф недоступен',{exact:true})).toBeVisible();await dialog.getByRole('textbox',{name:'Расположение клеммника'}).fill('Ряд 01');await expect(dialog.getByRole('button',{name:'Сохранить',exact:true})).toBeDisabled();await expect(dialog.getByText('Выбранный владелец ещё не подтверждён. Дождитесь загрузки или повторите проверку ссылки.',{exact:true})).toBeVisible();expect(state.requests.filter(row=>row.method!=='GET')).toEqual([]);await expect(dialog.getByRole('combobox',{name:'Шкаф клеммника'})).toHaveValue('');await expect(dialog.getByText('Ссылка '+id(999)+' · проверяется',{exact:true})).toBeVisible();
});
for(const [kind,kindLabel,ownerLabel,ownerText,ownerValue] of [
 ['device','Контакт устройства','Устройство точки','00002-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-УСТРОЙСТВА-ЯЧЕЙКА-001',2],
 ['channel','Контакт канала','Канал точки','0001-Шкаф-01 / PLC1 / ST1 / DI1 / 01',id(201)],
 ['terminal','Клемма','Клеммник точки','0001-XT-27',id(127)],
 ['junction','Соединительная точка',null,null,null],
] as const)test('explicit '+kind+' point creation and immutable owner patch',async({page,state})=>{
 await install(page,state);const dialog=await open(page,'Новая точка подключения','Создать · Точка подключения');await dialog.getByRole('textbox',{name:'Метка точки подключения',exact:true}).fill('001');await choose(page,'Вид точки',kindLabel);
 if(ownerLabel){if(kind==='terminal'){const selector=dialog.getByRole('combobox',{name:ownerLabel});await selector.focus();await selector.press('ArrowDown');await nextPage(page,ownerText!);}else await choose(page,ownerLabel,ownerText!);await expect.poll(()=>state.requests.some(row=>row.path.endsWith('/'+ownerValue))).toBe(true);}
 await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(page).toHaveURL(new RegExp('/point/'+id(401)));const ownerField=kind==='device'?'deviceId':kind==='channel'?'channelId':kind==='terminal'?'stripId':'cabinetId';expect(state.requests.find(row=>row.method==='POST')?.body).toMatchObject({content:{kind,label:'001',[ownerField]:ownerValue,description:null}});
 await page.getByRole('button',{name:'Изменить точку подключения'}).click();const edit=page.getByRole('dialog',{name:'Изменить · Точка подключения'});await expect(edit.getByRole('textbox',{name:'Метка точки подключения',exact:true})).toHaveValue('001');await expect(edit.getByRole('combobox')).toHaveCount(0);await edit.getByRole('textbox',{name:'Метка точки подключения',exact:true}).fill('002');await edit.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(edit).toHaveCount(0);expect(state.requests.find(row=>row.method==='PUT')?.body).toEqual({requestKey:expect.any(String),expectedUpdatedAt:stamp,changes:{label:'002',description:null}});
});
test('point type is an explicit choice and cannot be inferred from a label',async({page,state})=>{
 await install(page,state);const dialog=await open(page,'Новая точка подключения','Создать · Точка подключения');await dialog.getByRole('textbox',{name:'Метка точки подключения',exact:true}).fill('001');await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(dialog.getByText('Выберите вид точки',{exact:true}).last()).toBeVisible();expect(state.requests.filter(row=>row.method!=='GET')).toEqual([]);
});
test('point receipt reload retains an explicitly unknown junction cabinet and raw note',async({page,state})=>{
 await install(page,state,{lostPoint:true});const dialog=await open(page,'Новая точка подключения','Создать · Точка подключения');await dialog.getByRole('textbox',{name:'Метка точки подключения',exact:true}).fill('001');await choose(page,'Вид точки','Соединительная точка');await dialog.getByRole('textbox',{name:'Описание проводки',exact:true}).fill('  Неизвестный шкаф  ');await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(dialog.getByRole('button',{name:'Восстановить результат проводки'})).toBeEnabled();const body=state.requests.find(row=>row.method==='POST')!.body;await page.reload();await expect(page.getByRole('textbox',{name:'Метка точки подключения',exact:true})).toHaveValue('001');await expect(page.getByRole('textbox',{name:'Описание проводки',exact:true})).toHaveValue('  Неизвестный шкаф  ');await page.getByRole('button',{name:'Восстановить результат проводки'}).click();await expect(page).toHaveURL(new RegExp('/point/'+id(401)));expect(state.requests.filter(row=>row.method==='POST').map(row=>row.body)).toEqual([body,body]);
});
for(const width of [1440,1280,1024,768])test('point owner editor layout '+width,async({page,state},info)=>{
 await install(page,state);await page.setViewportSize({width,height:1000});const dialog=await open(page,'Новая точка подключения','Создать · Точка подключения');await dialog.getByRole('textbox',{name:'Метка точки подключения',exact:true}).fill('00001_ДЛИННАЯ_МЕТКА_КОНТАКТА_КЛЕММНИКА');await choose(page,'Вид точки','Контакт канала');await choose(page,'Канал точки','0001-Шкаф-01 / PLC1 / ST1 / DI1 / 01');const bounds=await dialog.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width+1);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await dialog.getByRole('button',{name:'Сохранить',exact:true}).focus();await expect(dialog.getByRole('button',{name:'Сохранить',exact:true})).toBeInViewport();await page.screenshot({path:info.outputPath('wire-point-editor-'+width+'.png'),fullPage:true});
});
