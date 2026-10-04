import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Form, Input, Progress, Radio, Select, Space, Spin, Tag, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { defaultSignalExportColumns, exportFilterSchema, projectExportSchema, signalExportColumns, signalExportLabels, type ExportFilter, type ExportScope, type ProjectExportInput, type SignalExportColumn } from '../../../../server/src/contracts/exports';
import { projectKey, workspaceApi, workspaceError, type DeviceFilters } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { saveDownload } from '../documents/api';
import { exportsApi } from './exportsApi';
import './exchange.css';
import EngineeringFilters from '../devices/EngineeringFilters';

export function exportFilter(filters:DeviceFilters):ExportFilter {
  const fields=['q','deviceType','dataCategory','systemCode','noSystem','conditions','facet','hasSignals','hasDocuments','sort','order'];
  return exportFilterSchema.parse(Object.fromEntries(Object.entries(filters).filter(([key])=>fields.includes(key))));
}
interface Props {projectId:number;initialFilter?:ExportFilter;initialSelection?:number[];initialMode?:ExportScope['mode'];readonly?:boolean}
export default function ExportPanel({projectId,initialFilter,initialSelection=[],initialMode='all',readonly=false}:Props){
  const [kind,setKind]=useState<ProjectExportInput['kind']>('devices'),[format,setFormat]=useState<'xlsx'|'pdf'|'docx'>('xlsx');
  const [mode,setMode]=useState(initialMode),[filter,setFilter]=useState<ExportFilter>(()=>initialFilter??exportFilterSchema.parse({}));
  const [engineeringOpen,setEngineeringOpen]=useState(false);
  const [selected,setSelected]=useState(initialSelection),[search,setSearch]=useState('');
  const [labels,setLabels]=useState<Record<number,string>>({});
  const [columns,setColumns]=useState<SignalExportColumn[]>([...defaultSignalExportColumns]);
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState<unknown>(),[done,setDone]=useState<string>(),[bytes,setBytes]=useState<{received:number;total?:number}>();
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>{controller.current?.abort();},[]);
  const scope:ExportScope=mode==='all'?{mode}:mode==='filter'?{mode,filter}:{mode,deviceIds:selected};
  const input=projectExportSchema.safeParse({kind,format,scope, ...(kind==='signals'?{columns}:{})});
  const requestKey=JSON.stringify(input.success?input.data:null),[readyKey,setReadyKey]=useState(requestKey);
  useEffect(()=>{const timer=setTimeout(()=>setReadyKey(requestKey),250);return()=>clearTimeout(timer);},[requestKey]);
  const preview=useQuery({queryKey:[...projectKey(projectId),'export-preview',input.success?input.data:null],queryFn:({signal})=>{if(!input.success)throw new Error('Выберите область экспорта');return exportsApi.preview(projectId,input.data,signal);},enabled:input.success&&requestKey===readyKey});
  const picker=useQuery({queryKey:[...projectKey(projectId),'export-picker',search],queryFn:({signal})=>workspaceApi.list(projectId,{q:search,limit:50,offset:0},signal),enabled:mode==='selected'});
  useEffect(()=>{if(picker.data)setLabels(current=>({...current,...Object.fromEntries(picker.data.items.map(row=>[row.id,`${row.posDesignation} · ${row.deviceType}`]))}));},[picker.data]);
  const changeKind=(value:ProjectExportInput['kind'])=>{setKind(value);setFormat(value==='questionnaire'?'pdf':'xlsx');setDone(undefined);};
  const patch=(values:Partial<ExportFilter>)=>{setFilter(current=>({...current,...values}));setDone(undefined);};
  const download=async()=>{
    if(!input.success||busy)return;
    const abort=new AbortController();controller.current=abort;setBusy(true);setFailure(undefined);setDone(undefined);setBytes(undefined);
    try{const result=await exportsApi.download(projectId,input.data,abort.signal,(received,total)=>{if(!abort.signal.aborted)setBytes({received,total});});if(!abort.signal.aborted){saveDownload(result.blob,result.filename);setDone(result.filename);}}
    catch(error){if(!abort.signal.aborted)setFailure(error);}
    finally{if(!abort.signal.aborted){setBusy(false);controller.current=null;}}
  };
  const options=[...new Map<number,{value:number;label:string}>([...(picker.data?.items??[]).map(row=>[row.id,{value:row.id,label:`${row.posDesignation} · ${row.deviceType}`} ] as const),...selected.filter(id=>!picker.data?.items.some(row=>row.id===id)).map(id=>[id,{value:id,label:labels[id]??`ID ${id}`} ] as const)]).values()];
  return <div className="export-panel">
    {engineeringOpen&&<EngineeringFilters initial={{conditions:filter.conditions??[],hasSignals:filter.hasSignals,hasDocuments:filter.hasDocuments}} onClose={()=>setEngineeringOpen(false)} onApply={values=>{patch(values);setEngineeringOpen(false);}}/>}
    {readonly&&<Alert type="info" showIcon message="Архивный проект доступен для экспорта"/>}
    <Card title="Файл и область экспорта">
      <Form layout="vertical" disabled={busy}>
        <div className="export-form-grid"><Form.Item label="Содержимое"><Select aria-label="Содержимое экспорта" value={kind} onChange={changeKind} options={[{value:'devices',label:'Устройства и параметры'},{value:'signals',label:'Назначения сигналов'},{value:'questionnaire',label:'Опросные листы'}]}/></Form.Item>
          <Form.Item label="Формат"><Select aria-label="Формат экспорта" value={format} onChange={value=>{setFormat(value);setDone(undefined);}} options={(kind==='devices'?['xlsx']:kind==='signals'?['xlsx','pdf']:['pdf','docx']).map(value=>({value,label:value.toUpperCase()}))}/></Form.Item></div>
        <Form.Item label="Область"><Radio.Group aria-label="Область экспорта" value={mode} onChange={event=>{setMode(event.target.value);setDone(undefined);}} options={[{value:'all',label:'Весь проект'},{value:'filter',label:'Результат фильтра'},{value:'selected',label:'Выбранные позиции'}]}/></Form.Item>
        {mode==='filter'&&filter.facet&&<Tag closable onClose={()=>patch({facet:undefined})}>Группа {filter.facet.field}: {filter.facet.value??'Не заполнено'}</Tag>}
        {mode==='filter'&&<div className="export-form-grid">
          <Form.Item label="Поиск"><Input aria-label="Поиск для экспорта" maxLength={255} value={filter.q??''} onChange={event=>patch({q:event.target.value||undefined})} allowClear/></Form.Item>
          <Form.Item label="Категория"><Select aria-label="Категория для экспорта" allowClear value={filter.dataCategory} onChange={dataCategory=>patch({dataCategory})} options={[{value:'kip',label:'КИП'},{value:'zra',label:'ЗРА'},{value:'unknown',label:'Не определена'}]}/></Form.Item>
          <Form.Item label="Тип устройства"><Input aria-label="Тип для экспорта" maxLength={255} value={filter.deviceType??''} onChange={event=>patch({deviceType:event.target.value||undefined})} allowClear/></Form.Item>
          <Form.Item label="Код системы"><Input aria-label="Система для экспорта" maxLength={255} disabled={busy||filter.noSystem} value={filter.systemCode??''} onChange={event=>patch({systemCode:event.target.value||undefined})} allowClear/></Form.Item>
          <Form.Item label="Без кода системы"><Checkbox checked={filter.noSystem} onChange={event=>patch({noSystem:event.target.checked,systemCode:undefined})}>Без системы</Checkbox></Form.Item>
          <Form.Item label="Дополнительные условия"><Button disabled={busy} onClick={()=>setEngineeringOpen(true)}>Инженерные фильтры · {(filter.conditions?.length??0)+Number(filter.hasSignals!==undefined)+Number(filter.hasDocuments!==undefined)}</Button></Form.Item>
        </div>}
        {mode==='selected'&&<Form.Item label={`Выбранные позиции (${selected.length})`} help="Поиск показывает первые 50 совпадений. Выбор сохраняется при новом поиске." validateStatus={!selected.length?'warning':undefined}><Select aria-label="Позиции для экспорта" mode="multiple" showSearch filterOption={false} searchValue={search} onSearch={setSearch} value={selected} onChange={ids=>{setSelected(ids);setDone(undefined);}} maxCount={10000} maxTagCount="responsive" options={options} loading={picker.isFetching} notFoundContent={picker.isPending?<Spin size="small"/>:'Устройства не найдены'}/></Form.Item>}
        {kind==='signals'&&<Form.Item label="Столбцы сигналов" validateStatus={!columns.length?'error':undefined} help={!columns.length?'Выберите хотя бы один столбец':undefined}><Checkbox.Group className="export-columns" value={columns} onChange={value=>{setColumns(signalExportColumns.filter(column=>value.includes(column)));setDone(undefined);}} options={signalExportColumns.map(value=>({value,label:signalExportLabels[value]}))}/></Form.Item>}
      </Form>
      {mode==='selected'&&picker.isError&&<QueryError error={picker.error} retry={picker.refetch}/>}
    </Card>
    <Card title="Сводка выбранной области" extra={<Button disabled={!input.success||busy} loading={preview.isFetching} onClick={()=>{void preview.refetch();}}>Обновить сводку</Button>}>
      {!input.success?<Typography.Text type="secondary">Выберите позиции и столбцы для экспорта.</Typography.Text>:preview.isPending?<Spin aria-label="Подготовка сводки"/>:preview.isError?<QueryError error={preview.error} retry={preview.refetch}/>:<>
        <Typography.Text>{preview.data.project.code} · {preview.data.project.name}</Typography.Text><div className="export-counts"><Tag>Устройств: {preview.data.devices}</Tag><Tag>Назначений: {preview.data.assignments}</Tag>{(['AI','AO','DI','DO'] as const).map(type=><Tag key={type}>{type}: {preview.data.signalCounts[type]}</Tag>)}</div>
        {!preview.data.devices&&<Alert showIcon type="info" message="В выбранной области нет устройств"/>}
      </>}
      <Typography.Paragraph type="secondary" className="export-note">Файл будет сформирован по актуальным данным проекта на момент скачивания.</Typography.Paragraph>
      {failure!==undefined&&<Alert showIcon type="error" message={workspaceError(failure).message} description={workspaceError(failure).requestId&&`Запрос: ${workspaceError(failure).requestId}`}/>}
      {done&&<Alert showIcon type="success" message={`Файл подготовлен: ${done}`}/>}
      {busy&&<div role="status" className="export-transfer"><Spin size="small"/> {bytes?`Получено: ${bytes.received.toLocaleString('ru-RU')} байт${bytes.total?` из ${bytes.total.toLocaleString('ru-RU')}`:''}`:'Сервер формирует файл…'}{bytes?.total&&<Progress percent={Math.min(100,Math.floor(bytes.received/bytes.total*100))}/>}</div>}
      <Space className="export-actions"><Button aria-label={`Скачать ${format.toUpperCase()}`} type="primary" icon={<DownloadOutlined/>} loading={busy} disabled={!input.success||preview.isPending||preview.isError||preview.isFetching||!preview.data?.devices} onClick={()=>{void download();}}>Скачать {format.toUpperCase()}</Button>{busy&&<Button onClick={()=>{controller.current?.abort();controller.current=null;setBusy(false);setBytes(undefined);}}>Отменить</Button>}</Space>
    </Card>
  </div>;
}
