import { useState } from 'react';
import { Alert, App, Button, Checkbox, Form, Input, InputNumber, Modal, Space, Table, Tag, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { designationRange, templateDesignationsSchema, type DeviceTemplateVersion, type TemplateCreatePreview, type TemplateUpdatePreview } from '../../../../server/src/contracts/deviceTemplates';
import type { SignalRulePreview } from '../../../../server/src/contracts/signalRules';
import { deviceLabels, kipLabels, zraLabels } from '../../../../server/src/contracts/devices';
import { documentRoleLabels } from '../../../../server/src/contracts/deviceDocuments';
import { projectKey, workspaceError } from '../../workspace/api';
import { typicalApi } from './api';
import { newRequestKey } from '../documents/api';
import DeviceSelection from './DeviceSelection';
type Mode='create'|'update'|'rules';
type Review={kind:'create';data:TemplateCreatePreview;input:{versionId:number;designations:string[]}}|{kind:'update';data:TemplateUpdatePreview;input:{versionId:number;deviceIds:number[];preserveEditedParameters:boolean;clearPreviousParameters:boolean}}|{kind:'rules';data:SignalRulePreview;input:{deviceIds:number[]}};
const dispositions={create:'Создать',update:'Изменить',remove:'Удалить',unchanged:'Без изменения',manual:'Ручное назначение',excluded:'Ручное исключение',protected:'Изменено вручную',conflict:'Конфликт'};
const shown=(value:unknown)=>value==null||value===''?'—':String(value);
export default function ApplicationReview({projectId,mode,version:initialVersion,onClose,onDirty,onBusy}:{projectId:number;mode:Mode;version?:DeviceTemplateVersion;onClose:()=>void;onDirty:(dirty:boolean)=>void;onBusy:(busy:boolean)=>void}){
  const [version]=useState(initialVersion);
  const [ids,setIds]=useState<number[]>([]),[designations,setDesignations]=useState(''),[preserve,setPreserve]=useState(true),[clear,setClear]=useState(false),[review,setReview]=useState<Review>(),[error,setError]=useState<string>(),[key,setKey]=useState<string>(),[range]=Form.useForm(),[selectionPage,setSelectionPage]=useState(1);
  const client=useQueryClient(),{message,modal}=App.useApp();
  const change=()=>{setReview(undefined);setKey(undefined);setError(undefined);onDirty(true);};
  const preview=useMutation({mutationFn:async():Promise<Review>=>{
    if(mode==='create'){const positions=templateDesignationsSchema.parse(designations.split(/\r?\n/).map(value=>value.trim()).filter(Boolean)),input={versionId:version!.id,designations:positions};return {kind:'create',input,data:await typicalApi.previewCreate(projectId,input)};}
    if(mode==='update'){const input={versionId:version!.id,deviceIds:ids,preserveEditedParameters:preserve,clearPreviousParameters:clear};return {kind:'update',input,data:await typicalApi.previewUpdate(projectId,input)};}
    const input={deviceIds:ids};return {kind:'rules',input,data:await typicalApi.previewRules(projectId,ids)};
  },onMutate:()=>{onBusy(true);setError(undefined);},onSuccess:result=>{setSelectionPage(1);setReview(result);setKey(newRequestKey());onDirty(true);},onError:failure=>setError(workspaceError(failure).message),onSettled:()=>onBusy(false)});
  const apply=useMutation({mutationFn:async()=>{
    if(!review||!key)throw new Error('Повторите предпросмотр');
    const body={...review.input,previewToken:review.data.previewToken,requestKey:key};
    if(review.kind==='create')return typicalApi.applyCreate(projectId,body as Parameters<typeof typicalApi.applyCreate>[1]);
    if(review.kind==='update')return typicalApi.applyUpdate(projectId,body as Parameters<typeof typicalApi.applyUpdate>[1]);
    return typicalApi.applyRules(projectId,body as Parameters<typeof typicalApi.applyRules>[1]);
  },onMutate:()=>{onBusy(true);setError(undefined);},onSuccess:async result=>{onDirty(false);await client.invalidateQueries({queryKey:projectKey(projectId)});void message.success('Применено: '+('created' in result?result.created+result.updated:result.updated)+' позиций');onClose();},onError:failure=>setError(workspaceError(failure).message),onSettled:()=>onBusy(false)});
  const busy=preview.isPending||apply.isPending;
  const close=()=>{if(busy)return;if(review||designations||ids.length)modal.confirm({title:'Закрыть предпросмотр?',content:'Выбор и черновик будут отменены.',okText:'Закрыть',cancelText:'Продолжить',onOk:()=>{onDirty(false);onClose();}});else onClose();};
  const generate=async()=>{try{const values=await range.validateFields(),positions=designationRange(values);change();setDesignations(positions.join('\n'));}catch(failure){if(failure instanceof Error)setError(failure.message);}};
  const blocked=review?.kind==='create'?review.data.items.some(item=>item.conflict):review?.kind==='rules'?review.data.conflicts>0:review?.kind==='update'?review.data.items.some(item=>item.categoryCleanupRequired)&&!clear:true;
  return <Modal open width={1100} className="typical-editor" title={mode==='create'?'Создать устройства из версии v'+version!.number:mode==='update'?'Обновить выбранные устройства до v'+version!.number:'Применить профиль сигналов'} maskClosable={false} closable={!busy} onCancel={close} footer={<Space wrap><Button disabled={busy} onClick={close}>Отмена</Button><Button loading={preview.isPending} disabled={apply.isPending||(mode==='create'?!designations.trim():!ids.length)} onClick={()=>preview.mutate()}>Проверить изменения</Button><Button type="primary" loading={apply.isPending} disabled={busy||!review||blocked} onClick={()=>apply.mutate()}>Применить проверенное</Button></Space>}>
    <Typography.Paragraph>Применяются только показанные позиции. Изменения данных после проверки требуют нового предпросмотра.</Typography.Paragraph>
    {error&&<Alert type="error" showIcon message={error}/>}
    {mode==='create'?<>
      <Form form={range} layout="vertical" disabled={busy} initialValues={{prefix:'',suffix:'',start:'001',end:'001'}}><div className="typical-fields">
        <Form.Item name="prefix" label="Префикс"><Input aria-label="Префикс ряда" maxLength={200}/></Form.Item><Form.Item name="suffix" label="Суффикс"><Input aria-label="Суффикс ряда" maxLength={200}/></Form.Item>
        <Form.Item name="start" label="Начало" rules={[{required:true,message:'Введите начало'}]}><Input aria-label="Начало ряда" maxLength={12}/></Form.Item><Form.Item name="end" label="Конец" rules={[{required:true,message:'Введите конец'}]}><Input aria-label="Конец ряда" maxLength={12}/></Form.Item>
        <Form.Item name="padding" label="Количество разрядов (необязательно)"><InputNumber aria-label="Разрядность ряда" min={1} max={12} precision={0}/></Form.Item>
      </div><Button onClick={()=>void generate()} disabled={busy}>Сформировать ряд</Button></Form>
      <Typography.Paragraph className="spaced">Обозначения: одно в строке, до 500. Ведущие нули сохраняются.</Typography.Paragraph><Input.TextArea aria-label="Обозначения создаваемых устройств" value={designations} disabled={busy} onChange={event=>{change();setDesignations(event.target.value);}} rows={5}/>
    </>:<><DeviceSelection projectId={projectId} templateId={mode==='update'?version!.templateId:undefined} value={ids} onChange={value=>{change();setIds(value);}} disabled={busy}/>{mode==='update'&&<Space wrap className="spaced"><Checkbox disabled={busy} checked={preserve} onChange={event=>{change();setPreserve(event.target.checked);}}>Сохранить изменённые инженером параметры</Checkbox><Checkbox disabled={busy} checked={clear} onChange={event=>{change();setClear(event.target.checked);}}>Разрешить очистку специальных параметров при смене категории</Checkbox></Space>}</>}
    {review&&<div className="spaced">
      <Alert type={blocked?'warning':'info'} showIcon message={'Проверено: '+review.data.total+'. '+(review.kind==='create'?'Конфликтов: '+review.data.items.filter(item=>item.conflict).length:'Изменится позиций: '+review.data.affected+(review.kind==='rules'?'. Конфликтов: '+review.data.conflicts:''))}/>
      {review.kind==='create'?<Table size="small" rowKey="designation" dataSource={review.data.items} pagination={{current:selectionPage,pageSize:25,onChange:setSelectionPage}} columns={[{title:'Обозначение',dataIndex:'designation'},{title:'Проверка',render:(_,row)=><Tag color={row.conflict?'red':'green'}>{row.conflict?'Уже существует':'Можно создать'}</Tag>}]}/>:
      review.kind==='update'?<Table size="small" rowKey="deviceId" dataSource={review.data.items} scroll={{x:500}} pagination={{pageSize:10}} columns={[{title:'Обозначение',dataIndex:'designation'},{title:'Предыдущая версия',dataIndex:'previousVersionNumber',render:(number:number)=>'v'+number},{title:'Изменения',render:(_,row)=>row.fields.length+' полей · '+row.signals.length+' сигналов'}]} expandable={{defaultExpandAllRows:true,expandedRowRender:row=><div>
        {row.categoryCleanupRequired&&<Alert type="warning" message="Смена категории требует разрешения очистки предыдущих специальных параметров."/>}
        <Table size="small" rowKey={field=>field.scope+'.'+field.field} dataSource={row.fields} pagination={false} scroll={{x:550}} columns={[{title:'Поле',render:(_,field)=>(field.scope==='device'?deviceLabels:field.scope==='kip'?kipLabels:zraLabels)[field.field as never]??field.field},{title:'Было',dataIndex:'before',render:shown},{title:'Будет',render:(_,field)=>field.preserved?shown(field.before):shown(field.after)},{title:'Решение',render:(_,field)=><Tag color={field.preserved?'gold':'blue'}>{field.preserved?'Сохранено вручную':'Изменить'}</Tag>}]} />
        <Table size="small" rowKey="signalId" dataSource={row.signals} pagination={false} columns={[{title:'Сигнал',dataIndex:'name'},{title:'Было',dataIndex:'before',render:shown},{title:'Будет',render:(_,signal)=>signal.preserved?shown(signal.before):shown(signal.after)},{title:'Причина',dataIndex:'reason'}]}/>
        {row.documents.map((link,index)=><div key={index}>{link.action==='add'?'Добавить':link.action==='remove'?'Удалить связь':'Сохранить связь'}: {link.documentName} · {documentRoleLabels[link.role]} · {link.versionId===null?'Последняя версия':('v'+link.versionNumber)}{link.page?' · стр. '+link.page:''}</div>)}
      </div>}}/>:
      <Table size="small" rowKey="deviceId" dataSource={review.data.items} scroll={{x:600}} pagination={{pageSize:10}} columns={[{title:'Обозначение',dataIndex:'designation'},{title:'Сработавшие правила',render:(_,row)=>row.matchedRules.map(rule=>rule.name).join(', ')||'Нет совпадений'}]} expandable={{defaultExpandAllRows:true,expandedRowRender:row=><Table size="small" rowKey="signalId" dataSource={row.signals} pagination={false} scroll={{x:700}} columns={[{title:'Сигнал',render:(_,signal)=>signal.type+' · '+signal.name},{title:'Было',dataIndex:'before',render:shown},{title:'Профиль',dataIndex:'after',render:shown},{title:'Решение',render:(_,signal)=><Tag color={signal.disposition==='conflict'?'red':undefined}>{dispositions[signal.disposition]}</Tag>},{title:'Пояснение',dataIndex:'reason'}]}/>}}/>}
      <Typography.Paragraph type="secondary" className="spaced">При сетевой ошибке повтор кнопки использует тот же ключ операции. Для нового набора нажмите «Проверить изменения».</Typography.Paragraph>
    </div>}
  </Modal>;
}
