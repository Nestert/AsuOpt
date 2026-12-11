import React, { useCallback, useEffect, useState } from 'react';
import { Alert, App, Button, Card, Form, Input, InputNumber, Modal, Select, Space, Spin, Tag, Typography } from 'antd';
import { useAuth } from '../contexts/AuthContext';
import { documentService } from '../services/api';

type Status = 'open' | 'awaiting_verification' | 'closed';
type Version = { id:number; versionNumber:number; filename:string; revisionLabel?:string|null };
type Person = { id:number; username:string };
type Event = { action:string; actorId:number; at:string; assigneeId?:number; correctionVersionId?:number; correctionPage?:number; comment?:string };
type Row = { id:number; versionId:number; page:number; comment:string; authorId:number; author?:Person; executorIds:number[];
  remark?: { assigneeId:number; status:Status; correctionVersionId:number|null; correctionPage:number|null; correctionComment:string|null; history:Event[] } | null };
type Register = { creatorId:number; versions:Version[]; rows:Row[] };
type Action = 'assign' | 'correction' | 'closed' | 'reopened';
const labels: Record<Status,string> = {open:'Открыто',awaiting_verification:'Ожидает проверки',closed:'Закрыто'};
const nativeSelectStyle:React.CSSProperties={width:'100%',padding:'6px 10px',border:'1px solid #d9d9d9',borderRadius:4,background:'white',color:'inherit'};
const eventLabels:Record<string,string> = {assigned:'Назначен ответственный',correction_proposed:'Предложено исправление',closed:'Устранено',reopened:'Открыто повторно'};

export default function RemarkRegister({documentId,openPdf,onlyRemarkId,onChanged,evidence}:{documentId:number;openPdf:(version:Version,page:number)=>void;onlyRemarkId?:number;onChanged?:()=>void;evidence?:{versionId:number|null;page:number|null;ready:boolean}}) {
  const {user}=useAuth(); const {message}=App.useApp();
  const [register,setRegister]=useState<Register|null>(null);
  const [people,setPeople]=useState<Person[]>([]);
  const [error,setError]=useState(false);
  const [filter,setFilter]=useState<Status|'all'>('all');
  const [selected,setSelected]=useState<{row:Row;action:Action}|null>(null);
  const [busy,setBusy]=useState(false);
  const [form]=Form.useForm();
  const reload=useCallback(async ()=>{
    try {
      const [r,p]=await Promise.all([documentService.listRemarks(documentId),documentService.listReviewUsers()]);
      setRegister(r);setPeople(p);setError(false);
    } catch {setError(true);}
  },[documentId]);
  useEffect(()=>{void reload();},[reload]);
  const name=(id?:number|null)=>id?people.find(p=>p.id===id)?.username||`Пользователь ${id}`:'Не назначен';
  const version=(id?:number|null)=>register?.versions.find(v=>v.id===id);
  const versionLabel=(v:Version)=>v.revisionLabel? `Рев. ${v.revisionLabel} / v${v.versionNumber}`:`v${v.versionNumber}`;
  const status=(row:Row)=>row.remark?.status||'open';
  const begin=(row:Row,action:Action)=>{
    form.resetFields();setSelected({row,action});
    if(action==='assign') form.setFieldsValue({assigneeId:row.remark?.assigneeId});
  };
  const submit=async()=>{
    if(!selected||busy)return;
    try {
      const v=await form.validateFields();setBusy(true);
      const {row,action}=selected;
      if(action==='assign') await documentService.assignRemark(documentId,row.id,Number(v.assigneeId));
      else if(action==='correction') await documentService.proposeCorrection(documentId,row.id,{versionId:Number(v.versionId),page:v.page,comment:v.comment});
      else {
        if(evidence){
          const latest:Register=await documentService.listRemarks(documentId);
          const current=latest.rows.find(x=>x.id===row.id)?.remark;
          if(!evidence.ready||!current||current.status!=='awaiting_verification'||current.correctionVersionId!==evidence.versionId||current.correctionPage!==evidence.page){
            setSelected(null);await reload();message.warning('Исправление изменилось. Откройте задачу заново.');return;
          }
        }
        await documentService.verifyRemark(documentId,row.id,{decision:action,comment:v.comment});
      }
      setSelected(null);await reload();onChanged?.();message.success('Реестр обновлён');
    } catch(e:any) {
      if(!e?.errorFields)message.error(e?.response?.data?.message||'Не удалось обновить замечание');
    } finally{setBusy(false);}
  };
  if(error)return <Alert type="error" message="Не удалось загрузить реестр" action={<Button onClick={reload}>Повторить</Button>}/>;
  if(!register)return <Spin/>;
  const counts=register.rows.reduce((a,r)=>{a[status(r)]++;return a;},{open:0,awaiting_verification:0,closed:0});
  const rows=register.rows.filter(row=>(onlyRemarkId===undefined||row.id===onlyRemarkId)&&(filter==='all'||status(row)===filter));
  return <Space direction="vertical" size="middle" style={{width:'100%'}}>
    {onlyRemarkId===undefined&&<Space wrap>
      <Tag color="red">Открыто: {counts.open}</Tag><Tag color="gold">Ожидает проверки: {counts.awaiting_verification}</Tag><Tag color="green">Закрыто: {counts.closed}</Tag>
      <Select getPopupContainer={trigger=>trigger.parentElement || document.body} aria-label="Статус замечания" value={filter} onChange={setFilter} style={{minWidth:190}} options={[
        {value:'all',label:'Все замечания'},...Object.entries(labels).map(([value,label])=>({value,label}))]} />
      <Button onClick={reload}>Обновить</Button>
    </Space>}
    {!rows.length&&<Typography.Text type="secondary">Нет замечаний с выбранным статусом.</Typography.Text>}
    {rows.map(row=>{
      const source=version(row.versionId);const current=row.remark;const target=version(current?.correctionVersionId);
      const canAssign=!!user&&(user.id===row.authorId||user.id===register.creatorId||user.role==='admin');
      const canCorrect=!!user&&!!current&&user.id===current.assigneeId&&status(row)==='open';
      const evidenceMatches=!evidence||(evidence.ready&&current?.correctionVersionId===evidence.versionId&&current?.correctionPage===evidence.page);
      const canVerify=evidenceMatches&&user?.id===row.authorId&&current?.status==='awaiting_verification';
      return <Card key={row.id} size="small" title={<Space wrap><span>R-{row.id}</span><Tag color={status(row)==='closed'?'green':status(row)==='awaiting_verification'?'gold':'red'}>{labels[status(row)]}</Tag></Space>}>
        <Space direction="vertical" style={{width:'100%'}}>
          <Typography.Text strong>{row.comment}</Typography.Text>
          <Space wrap>
            <Typography.Text>Автор: {row.author?.username||name(row.authorId)}</Typography.Text>
            {onlyRemarkId===undefined&&source&&<Button type="link" onClick={()=>openPdf(source,row.page)}>Исходная версия {versionLabel(source)}, лист {row.page}</Button>}
            <Typography.Text>Ответственный: {name(current?.assigneeId)}</Typography.Text>
          </Space>
          {target&&current?.correctionPage&&<Space wrap>
            {onlyRemarkId===undefined&&<Button type="link" onClick={()=>openPdf(target,current.correctionPage!)}>Последнее исправление: {versionLabel(target)}, лист {current.correctionPage}</Button>}
            <Typography.Text>{current.correctionComment}</Typography.Text>
          </Space>}
          <Space wrap>
            {canAssign&&status(row)==='open'&&<Button onClick={()=>begin(row,'assign')}>{current?'Переназначить':'Назначить ответственного'}</Button>}
            {canCorrect&&<Button type="primary" onClick={()=>begin(row,'correction')}>Передать исправление</Button>}
            {evidence&&!evidenceMatches&&<Typography.Text type="secondary">Для решения нужен актуальный лист исправления.</Typography.Text>}
            {canVerify&&<Button type="primary" onClick={()=>begin(row,'closed')}>Подтвердить устранение</Button>}
            {(canVerify||(user?.id===row.authorId&&current?.status==='closed'))&&<Button danger onClick={()=>begin(row,'reopened')}>Открыть повторно</Button>}
          </Space>
          {!!current?.history.length&&<details><summary>История ({current.history.length})</summary>
            {current.history.map((e,i)=><Typography.Paragraph key={i} style={{margin:'4px 0'}}>
              {new Date(e.at).toLocaleString('ru-RU')} · {name(e.actorId)} · {eventLabels[e.action]}
              {e.assigneeId? ` · ${name(e.assigneeId)}`:''}
              {e.correctionVersionId?` · v${version(e.correctionVersionId)?.versionNumber||e.correctionVersionId}, лист ${e.correctionPage}`:''}
              {e.comment?` · ${e.comment}`:''}
            </Typography.Paragraph>)}
          </details>}
        </Space>
      </Card>;
    })}
    <Modal title={selected?.action==='assign'?'Назначение ответственного':selected?.action==='correction'?'Передача исправления':'Решение по замечанию'}
      open={!!selected} onCancel={()=>setSelected(null)} onOk={submit} confirmLoading={busy} okText="Сохранить" cancelText="Отмена" destroyOnClose>
      <Form form={form} layout="vertical" preserve={false}>
        {selected?.action==='assign'?<Form.Item name="assigneeId" label="Исполнитель исходной ревизии" rules={[{required:true}]}>
          <select style={nativeSelectStyle}>
            <option value="">Выберите исполнителя</option>
            {people.filter(p=>selected.row.executorIds.includes(p.id)).map(p=><option key={p.id} value={p.id}>{p.username}</option>)}
          </select>
        </Form.Item>:<>
          {selected?.action==='correction'&&<>
            <Form.Item name="versionId" label="Новая PDF-версия" rules={[{required:true}]}>
              <select style={nativeSelectStyle}>
                <option value="">Выберите новую версию</option>
                {register.versions.filter(v=>v.versionNumber>(version(selected.row.versionId)?.versionNumber||0)&&v.filename.toLowerCase().endsWith('.pdf')).map(v=>
                  <option key={v.id} value={v.id}>{versionLabel(v)} · {v.filename}</option>)}
              </select>
            </Form.Item>
            <Form.Item name="page" label="Лист новой версии" rules={[{required:true}]}><InputNumber min={1} precision={0}/></Form.Item>
          </>}
          <Form.Item name="comment" label={selected?.action==='correction'?'Что исправлено и где':'Комментарий к решению'} rules={[{required:true,whitespace:true}]}>
            <Input.TextArea maxLength={2000} rows={4}/>
          </Form.Item>
        </>}
      </Form>
    </Modal>
  </Space>;
}
