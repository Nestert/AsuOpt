import {useDraft} from '../workspace/location';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { apiClient, documentService } from '../services/api';

type ObjectKey={kind:string;id:number};
type Change={object:ObjectKey;field:string;before:string|null;after:string|null;scopes:string[]};
type Link={id:string;projectId:number;documentId:number;versionId:number;object:ObjectKey;field:string;scope:string;evidence:string;confirmed:boolean};
type State='review_required'|'verify_incomplete'|'not_affected_within_reviewed_scope';
type Cause={change:Change;links:Link[];state:State};
type Row={document:{id:number;versionId:number;title:string;projectId:number};state:State;causes:Cause[]};
type Baseline={schema:number;scope:string;partial:boolean;capturedAt:string;snapshot:{id:string;projectId:number;objects:unknown[]};limitations:string[]};
type Preview={baselineId:string;currentId:string;identical:boolean;result:{changes:Change[];rows:Row[];counts:{review:number;incomplete:number;clear:number}}};
type Version={id:number;versionNumber:number};
const states:Record<State,string>={review_required:'Требуется проверка',verify_incomplete:'Связи неполны',not_affected_within_reviewed_scope:'Не затронут в проверенном охвате'};
const colors:Record<State,string>={review_required:'orange',verify_incomplete:'default',not_affected_within_reviewed_scope:'green'};
const fields:Record<string,string>={cabinet:'Шкаф',range:'Пределы измерений',scale:'Шкала',tag:'Обозначение',quantity:'Количество',presence:'Наличие',signal:'Сигнал',reference:'Справочник',type:'Тип',unit:'Единица',name:'Название',system:'Система',voltage:'Напряжение',connection:'Подключение',manufacturer:'Производитель',article:'Артикул'};
const kinds:Record<string,string>={physical_instance:'Устройство',device_reference:'Справочник',signal:'Сигнал',signal_assignment:'Назначение'};
const label=(c:Change)=>`${kinds[c.object.kind]||c.object.kind} №${c.object.id} · ${fields[c.field]||c.field}`;
const value=(s:string|null)=>s===null?'—':s===''?'(пусто)':s;
const delta=(c:Change)=>`${value(c.before)} → ${value(c.after)}`;
function validBaseline(v:unknown,p:number):v is Baseline{
 if(!v||typeof v!=='object')return false;
 const x=v as Baseline;
 return x.schema===1&&x.scope==='registry-v1'&&x.partial===true&&x.snapshot?.projectId===p&&typeof x.snapshot.id==='string'&&Array.isArray(x.snapshot.objects);
}
function downloadBaseline(data:Baseline){
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=`asuopt-project-${data.snapshot.projectId}-snapshot.json`;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function errorMessage(e:unknown){
 const x=e as {response?:{data?:{message?:string}}};
 return x?.response?.data?.message||'Не удалось выполнить сравнение. Проверьте снимок и подключение к серверу.';
}
export default function ImpactMatrix({projectId,openDocument}:{projectId:number;openDocument:(id:number)=>void}){
 const [baseline,setBaseline]=useState<Baseline|null>(null);
 const [preview,setPreview]=useState<Preview|null>(null);
 const [links,setLinks]=useState<Link[]>([]);
 const [dirty,setDirty]=useState(false);
 const [busy,setBusy]=useState(false);
 useDraft(links.length>0||dirty,busy);
 const [error,setError]=useState('');
 const [filter,setFilter]=useState<State|'all'>('all');
 const [search,setSearch]=useState('');
 const [selectedDoc,setSelectedDoc]=useState<number|undefined>();
 const [selectedChange,setSelectedChange]=useState<number|undefined>();
 const [selectedScope,setSelectedScope]=useState<string|undefined>();
 const [versionId,setVersionId]=useState<number|undefined>();
 const [versions,setVersions]=useState<Version[]>([]);
 const [versionLoading,setVersionLoading]=useState(false);
 const [evidence,setEvidence]=useState('');
 const [confirmed,setConfirmed]=useState(false);
 const counter=useRef(0);
 const path='/projects/'+projectId;
 function reset(data:Baseline){setBaseline(data);setPreview(null);setLinks([]);setDirty(false);setError('');setFilter('all');setSearch('');setSelectedDoc(undefined);setSelectedChange(undefined);setSelectedScope(undefined);setEvidence('');setConfirmed(false)}
 async function capture(){
  setBusy(true);setError('');
  try{const r=await apiClient.get(path+'/impact-snapshot');if(!validBaseline(r.data,projectId))throw Error('invalid snapshot');reset(r.data);downloadBaseline(r.data)}
  catch(e){setError(errorMessage(e))}finally{setBusy(false)}
 }
 async function loadFile(file:File){
  setError('');
  if(file.size>2.5*1024*1024){setError('Файл превышает допустимый размер снимка');return}
  setBusy(true);
  try{const data:unknown=JSON.parse(await file.text());if(!validBaseline(data,projectId)){setError('Снимок не соответствует текущему проекту или формату');return}reset(data)}
  catch{setError('Не удалось прочитать JSON-снимок')}finally{setBusy(false)}
 }
 async function compare(){
  if(!baseline)return;setBusy(true);setError('');
  try{const r=await apiClient.post(path+'/impact-preview',{baseline,links});const next:Preview=r.data.preview;
   setPreview(next);setDirty(false);setFilter('all');setSearch('');setSelectedDoc(undefined);setSelectedChange(undefined);setSelectedScope(undefined);setEvidence('');setConfirmed(false)
  }catch(e){setError(errorMessage(e))}finally{setBusy(false)}
 }
 useEffect(()=>{
  let cancelled=false;setVersions([]);setVersionId(undefined);
  if(!selectedDoc){setVersionLoading(false);return}
  setVersionLoading(true);
  documentService.listVersions(selectedDoc).then((rows:Version[])=>{
   if(cancelled)return;setVersions(rows);setVersionId(rows[0]?.id);setVersionLoading(false)
  }).catch(()=>{if(!cancelled){setVersionLoading(false);setError('Не удалось получить версии документа')}});
  return()=>{cancelled=true}
 },[selectedDoc]);
 const changes=preview?.result.changes||[];
 const allRows=preview?.result.rows||[];
 const rows=allRows.filter(r=>(filter==='all'||r.state===filter)&&r.document.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
 const objectNames=new Map<string,string>();
 for(const raw of baseline?.snapshot.objects||[]){
  if(!raw||typeof raw!=='object')continue;
  const obj=raw as {key?:ObjectKey;fields?:Record<string,unknown>};
  const name=obj.fields?.tag||obj.fields?.name;
  if(obj.key&&typeof name==='string'&&name.trim())objectNames.set(obj.key.kind+':'+obj.key.id,name);
 }
 const changeLabel=(c:Change)=>{
  const name=objectNames.get(c.object.kind+':'+c.object.id);
  return name?`${name} · ${label(c)}`:label(c)
 };
 const change=selectedChange===undefined?undefined:changes[selectedChange];
 function addLink(){
  if(!change||!selectedDoc||!versionId||!selectedScope||!evidence.trim())return;
  setLinks(old=>[...old,{id:'manual-'+(++counter.current),projectId,documentId:selectedDoc,versionId,object:change.object,field:change.field,scope:selectedScope,evidence:evidence.trim(),confirmed}]);setDirty(true);setEvidence('');setConfirmed(false)
 }
 return <Space direction="vertical" size="large" style={{width:'100%'}} data-testid="impact-matrix">
  <Alert type="info" showIcon message="Изменения реестра → проверка документации" description="Сохраните снимок до изменений или откройте прежний JSON. Сравнение только читает данные. Связи указаны вручную, не сохраняются и не заменяют согласование; ЗРА и другие поля пока вне охвата."/>
  <Card size="small" title="Исходный снимок">
   <Space wrap>
    <Button onClick={capture} loading={busy}>Сохранить текущий снимок</Button>
    <label style={{display:'inline-flex',gap:8,alignItems:'center'}}>Открыть JSON <input aria-label="Файл исходного снимка" type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void loadFile(f)}}/></label>
    <Button type="primary" onClick={compare} loading={busy} disabled={!baseline||busy}>Сравнить с текущим</Button>
   </Space>
   {baseline&&<Typography.Paragraph style={{marginTop:12,marginBottom:0}}><Typography.Text strong>Снимок выбран:</Typography.Text> {baseline.capturedAt||'дата не указана'} · {baseline.snapshot.objects.length} объектов <Typography.Text code>{baseline.snapshot.id.slice(0,16)}…</Typography.Text></Typography.Paragraph>}
  </Card>
  {error&&<Alert type="error" showIcon message={error}/>}
  {dirty&&<Alert type="warning" showIcon message="Связи изменены. Нажмите «Сравнить с текущим», чтобы пересчитать результат."/>}
  {preview&&(preview.identical?<Alert type="success" message="Снимки совпадают в проверяемых полях" description="Это не означает, что вся документация соответствует проекту."/>:<>
   <Space wrap>
    <Card size="small" title="Требуется проверка"><Typography.Title level={3} style={{margin:0,fontVariantNumeric:'tabular-nums'}}>{preview.result.counts.review}</Typography.Title></Card>
    <Card size="small" title="Связи неполны"><Typography.Title level={3} style={{margin:0,fontVariantNumeric:'tabular-nums'}}>{preview.result.counts.incomplete}</Typography.Title></Card>
    <Card size="small" title="Изменения"><Typography.Title level={3} style={{margin:0,fontVariantNumeric:'tabular-nums'}}>{changes.length}</Typography.Title></Card>
   </Space>
   <Table size="small" rowKey={c=>c.object.kind+':'+c.object.id+':'+c.field} dataSource={changes} pagination={{pageSize:10}} columns={[{title:'Объект / поле',render:(_:unknown,c:Change)=>changeLabel(c)},{title:'Было → стало',render:(_:unknown,c:Change)=>delta(c)}]}/>
   <Card size="small" title="Временная связь с документом">
    <Space wrap>
     <Select aria-label="Изменение" style={{minWidth:230}} placeholder="Изменение" value={selectedChange} options={changes.map((c,i)=>({value:i,label:changeLabel(c)+' · '+delta(c)}))} onChange={i=>{setSelectedChange(i);setSelectedScope(changes[i]?.scopes[0])}}/>
     <Select aria-label="Документ" style={{minWidth:200}} placeholder="Документ" value={selectedDoc} options={allRows.map(r=>({value:r.document.id,label:r.document.title}))} onChange={setSelectedDoc}/>
     <Select aria-label="Версия документа" style={{minWidth:150}} placeholder="Версия" value={versionId} loading={versionLoading} options={versions.map(v=>({value:v.id,label:'v'+v.versionNumber+' · ID '+v.id}))} onChange={setVersionId}/>
     <Select aria-label="Область связи" style={{minWidth:130}} placeholder="Область" value={selectedScope} options={(change?.scopes||[]).map(s=>({value:s,label:s}))} onChange={setSelectedScope}/>
     <Input aria-label="Основание связи" placeholder="Лист, строка, поле…" maxLength={512} value={evidence} onChange={e=>setEvidence(e.target.value)} style={{width:220}}/>
     <Checkbox checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}>Связь проверена вручную</Checkbox>
     <Button onClick={addLink} disabled={busy||links.length>=200||!change||!selectedDoc||!versionId||!selectedScope||!evidence.trim()}>Добавить связь</Button>
    </Space>
    {links.map(l=><div key={l.id} style={{marginTop:8}}><Tag>{allRows.find(r=>r.document.id===l.documentId)?.document.title||l.documentId} · ID версии {l.versionId} · {l.scope}: {l.evidence}</Tag><Button type="link" danger disabled={busy} onClick={()=>{setLinks(xs=>xs.filter(x=>x.id!==l.id));setDirty(true)}}>Убрать</Button></div>)}
   </Card>
   <Space wrap><Input.Search aria-label="Поиск документов" placeholder="Поиск документов" allowClear value={search} onChange={e=>setSearch(e.target.value)}/><Select aria-label="Статус влияния" value={filter} style={{minWidth:220}} options={[{value:'all',label:'Все документы'},...Object.entries(states).map(([value,label])=>({value,label}))]} onChange={setFilter}/></Space>
   {allRows.length===0&&<Alert type="warning" message="Документы отсутствуют или не сопоставлены; влияние неизвестно."/>}
   <Table size="small" rowKey={r=>r.document.id} dataSource={rows} pagination={{pageSize:20}} columns={[
    {title:'Документ',render:(_:unknown,r:Row)=><><Typography.Text strong>{r.document.title}</Typography.Text><br/><Typography.Text type="secondary">{r.document.versionId?'ID версии '+r.document.versionId:'Нет версии'}</Typography.Text></>},
    {title:'Состояние',render:(_:unknown,r:Row)=><Tag color={colors[r.state]}>{states[r.state]}</Tag>},
    {title:'Причины',render:(_:unknown,r:Row)=>r.causes.filter(c=>c.links.length).length+' / '+r.causes.length},
    {title:'Действие',render:(_:unknown,r:Row)=><Button onClick={()=>openDocument(r.document.id)}>Открыть документ</Button>}
   ]} expandable={{expandedRowRender:r=><Space direction="vertical" style={{width:'100%'}}>{r.causes.map((c,i)=><Card size="small" key={i} title={changeLabel(c.change)+' · '+delta(c.change)}><Tag color={colors[c.state]}>{states[c.state]}</Tag>{c.links.length?c.links.map(l=><div key={l.id}>{l.versionId===r.document.versionId?'Текущая':'Историческая'} связь · {l.scope} · ID версии {l.versionId} · {l.evidence} {l.confirmed?'(проверено вручную)':'(не подтверждено)'}</div>):<Typography.Text type="secondary">Нет подтверждённой связи.</Typography.Text>}</Card>)}</Space>}}/>
  </>)}
 </Space>
}
