import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Empty, Input, Space, Table, Tag, Typography } from 'antd';
import { useAuth } from '../contexts/AuthContext';
import { useProject } from '../contexts/ProjectContext';
import { documentService } from '../services/api';
import PdfReview from './PdfReview';
import RemarkRegister from './RemarkRegister';
import RevisionReview from './RevisionReview';

type Kind = 'review'|'develop'|'assign_revision'|'assign_remark'|'correct_remark'|'verify_remark';
type Role = 'all'|'reviewer'|'executor';
type Version = {id:number; versionNumber:number; filename:string; revisionLabel?:string|null};
type Doc = {id:number; projectId:number; name:string; description?:string|null; createdBy?:number|null; latestVersion:Version|null};
type Row = {documentId:number; name:string; versionId:number|null; revisionLabel:string|null; dueDate:string|null; overdue:boolean;
  actions:{kind:Kind;userId:number|null;active:boolean|null;count:number}[]};
type Board = {rows:Row[];total:number};
type Mark = {id:number;versionId:number;page:number;comment:string;authorId:number;
  remark?: {assigneeId:number; status:'open'|'awaiting_verification'|'closed';correctionVersionId:number|null;correctionPage:number|null}|null};
type Register = {versions:Version[];rows:Mark[]};
type Target = {row:Row;kind:Kind;doc:Doc;version?:Version;register?:Register;marks:Mark[];mark?:Mark};
type Task = {key:string;row:Row;kind:Kind;count:number};
const action:Record<Kind,{label:string;role:Exclude<Role,'all'>;remark:boolean}> = {
  review:{label:'Проверить ревизию',role:'reviewer',remark:false},
  develop:{label:'Доработать ревизию',role:'executor',remark:false},
  assign_revision:{label:'Назначить исполнителя',role:'executor',remark:false},
  assign_remark:{label:'Назначить по замечанию',role:'reviewer',remark:true},
  correct_remark:{label:'Устранить замечание',role:'executor',remark:true},
  verify_remark:{label:'Проверить исправление',role:'reviewer',remark:true},
};
const date = () => {const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const isPdf = (v?:Version) => v?.filename.toLowerCase().endsWith('.pdf')===true;
const validPage = (p:number|null|undefined):p is number => Number.isInteger(p) && (p??0)>0;
const label = (v:Version) => v.revisionLabel ? 'Рев. '+v.revisionLabel+' / v'+v.versionNumber : 'v'+v.versionNumber;
const matchingMarks=(register:Register,kind:Kind,id:number)=>register.rows.filter(m=>{
  if(kind==='verify_remark') return m.authorId===id && m.remark?.status==='awaiting_verification';
  if(kind==='correct_remark') return m.remark?.assigneeId===id && m.remark.status==='open';
  return kind==='assign_remark' && m.authorId===id && !m.remark;
});

export default function MyWork() {
  const {currentProjectId}=useProject();const {user}=useAuth();
  if(!currentProjectId||!user) return <Empty description="Выберите проект"/>;
  return <ProjectWork key={currentProjectId+':'+user.id} projectId={currentProjectId} userId={user.id}/>;
}
function ProjectWork({projectId,userId}:{projectId:number;userId:number}){
  const [board,setBoard]=useState<Board|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(false);
  const [role,setRole]=useState<Role>('all'),[overdue,setOverdue]=useState(false),[page,setPage]=useState(1),[search,setSearch]=useState('');
  const [selected,setSelected]=useState<Target|null>(null),[source,setSource]=useState(false),[status,setStatus]=useState('');
  const [opening,setOpening]=useState<string|null>(null),[ready,setReady]=useState(false);
  const origin=useRef<HTMLElement|null>(null),heading=useRef<HTMLHeadingElement>(null),detail=useRef<HTMLHeadingElement>(null);
  const request=useRef(0),openRequest=useRef(0);
  const load=useCallback(async()=>{
    const id=++request.current;setLoading(true);setError(false);
    try{
      const result:Board=await documentService.getControlBoardPage(projectId,date(),page,50,'all',overdue,true);
      if(id!==request.current)return;
      setBoard(result);
      if(page>1 && !result.rows.length) setPage(Math.max(1,Math.ceil(result.total/50)));
    }catch{if(id===request.current)setError(true);}
    finally{if(id===request.current)setLoading(false);}
  },[projectId,page,overdue]);
  useEffect(()=>{void load();return()=>{request.current+=1;};},[load]);
  useEffect(()=>()=>{openRequest.current+=1;},[]);
  useEffect(()=>{if(selected) detail.current?.focus();},[selected]);
  const cancelOpen=()=>{++openRequest.current;setOpening(null);};
  const open=async(t:Task,b:HTMLElement)=>{
    const id=++openRequest.current;
    origin.current=b;setOpening(t.key);setStatus('');
    try{
      const doc:Doc=await documentService.getDocument(t.row.documentId);
      if(id!==openRequest.current)return;
      if(doc.id!==t.row.documentId || doc.projectId!==projectId) throw Error('scope');
      if(action[t.kind].remark){
        const register:Register=await documentService.listRemarks(doc.id);
        if(id!==openRequest.current)return;
        const marks=matchingMarks(register,t.kind,userId);
        if(!marks.length)throw Error('stale');
        setSelected({row:t.row,kind:t.kind,doc,register,marks,mark:marks.length===1?marks[0]:undefined});
      }else{
        const version=doc.latestVersion;
        if(!version||version.id!==t.row.versionId)throw Error('stale');
        const review=await documentService.getReview(doc.id,version.id);
        if(id!==openRequest.current)return;
        const eligible=t.kind==='review'?review.status==='in_review'&&review.reviewerIds.includes(userId)&&!review.decisions.some((x:{reviewerId:number})=>x.reviewerId===userId):
          (review.status==='draft'||review.status==='returned')&&(t.kind==='develop'?review.executorIds.includes(userId):review.executorIds.length===0&&doc.createdBy===userId);
        if(!eligible)throw Error('stale');
        setSelected({row:t.row,kind:t.kind,doc,version:{...version,revisionLabel:review.revisionLabel},marks:[]});
      }
      setSource(false);
    }catch{if(id===openRequest.current)setStatus('Задача изменилась или недоступна. Обновите список и выберите её снова.');}
    finally{if(id===openRequest.current)setOpening(null);}
  };
  const side=(next:boolean)=>{if(next!==source){setReady(false);setSource(next);}};
  const back=()=>{
    setSelected(null);setSource(false);setReady(false);
    requestAnimationFrame(()=>{const b=origin.current;b?.isConnected&&!b.hasAttribute('disabled')?b.focus():heading.current?.focus();});
  };
  const entries:Task[]=(board?.rows??[]).flatMap(row=>row.actions.filter(a=>!!action[a.kind]&&a.userId===userId&&a.active!==false)
    .map(a=>({row,kind:a.kind,count:a.count,key:row.documentId+':'+a.kind})));
  const query=search.trim().toLocaleLowerCase('ru');
  const visible=entries.filter(t=>(role==='all'||role===action[t.kind].role)&&(!query||t.row.name.toLocaleLowerCase('ru').includes(query)));
  const columns=[
    {title:'Документ',key:'doc',render:(_:unknown,t:Task)=><Typography.Text strong>{t.row.name}</Typography.Text>},
    {title:'Следующее действие',key:'kind',render:(_:unknown,t:Task)=><Space wrap><Tag color={action[t.kind].role==='reviewer'?'blue':'gold'}>{action[t.kind].role==='reviewer'?'Проверяю':'Исполняю'}</Tag>
      {action[t.kind].remark?t.count+' в реестре':t.row.revisionLabel?'Рев. '+t.row.revisionLabel:'Ревизия'}</Space>},
    {title:'Срок ревизии',key:'due',render:(_:unknown,t:Task)=><Space>{t.row.dueDate||'Не задан'}{t.row.overdue&&<Tag color="error">Просрочено</Tag>}</Space>},
    {title:'',key:'open',render:(_:unknown,t:Task)=><Button aria-label={action[t.kind].label} loading={opening===t.key} disabled={loading} type={t.row.overdue?'primary':'default'} onClick={e=>void open(t,e.currentTarget)}>{action[t.kind].label}</Button>},
  ];
  const m=selected?.mark;
  const version=selected?.version??selected?.register?.versions.find(v=>v.id===(source||selected.kind!=='verify_remark'?m?.versionId:m?.remark?.correctionVersionId));
  const targetPage=selected?.version?1:source||selected?.kind!=='verify_remark'?m?.page:m?.remark?.correctionPage;
  const describe=version?label(version)+(validPage(targetPage)?' · страница PDF '+targetPage:''):'';
  return <>
    <div hidden={!!selected}>
      <Space direction="vertical" size="middle" style={{width:'100%'}}>
        <h2 ref={heading} tabIndex={-1} style={{margin:0}}>Моя работа</h2>
        <Typography.Text type="secondary">Назначенные вам действия по документации текущего проекта.</Typography.Text>
        <Space wrap>
          {([['all','Все'],['reviewer','Я проверяю'],['executor','Я исполняю']] as const).map(([r,l])=><Button key={r} aria-pressed={role===r} type={role===r?'primary':'default'} onClick={()=>{cancelOpen();setRole(r);}}>{l}</Button>)}
          <Checkbox checked={overdue} onChange={e=>{cancelOpen();setPage(1);setOverdue(e.target.checked);}}>Только просроченные ревизии</Checkbox>
          <Input allowClear aria-label="Поиск на странице" placeholder="Поиск на странице" value={search} onChange={e=>{cancelOpen();setSearch(e.target.value);}}/>
          <Button onClick={()=>{cancelOpen();void load();}}>Обновить</Button>
        </Space>
        {status&&<Alert showIcon type="warning" message={status}/>}
        {error?<Alert showIcon type="error" message="Не удалось загрузить задачи" action={<Button onClick={load}>Повторить</Button>}/>:
          <Table<Task> size="small" rowKey="key" columns={columns} dataSource={visible} loading={loading} scroll={{x:620}}
            locale={{emptyText:<Empty description="Нет задач на этой странице по выбранным условиям"/>}}
            pagination={{current:page,pageSize:50,total:board?.total??0,showSizeChanger:false,onChange:p=>{cancelOpen();setPage(p);}}}/>}
      </Space>
    </div>
    {selected&&<Space direction="vertical" size="middle" style={{width:'100%'}}>
      <Button onClick={back}>К моей работе</Button>
      <h2 ref={detail} tabIndex={-1} style={{margin:0}}>{selected.doc.name}</h2>
      {!m&&selected.marks.length>1?<Card title="Выберите замечание">
        <Space direction="vertical">{selected.marks.map(mark=><Button key={mark.id} onClick={()=>{setSource(false);setReady(false);setSelected({...selected,mark});}}>R-{mark.id} · {mark.comment}</Button>)}</Space>
      </Card>:<>
        {m&&selected.marks.length>1&&<Button onClick={()=>setSelected({...selected,mark:undefined})}>К списку замечаний</Button>}
        {m&&selected.kind==='verify_remark'&&<Space wrap>
          <Button aria-pressed={source} type={source?'primary':'default'} onClick={()=>side(true)}>Исходный лист</Button>
          <Button aria-pressed={!source} type={!source?'primary':'default'} onClick={()=>side(false)}>Исправленный лист</Button>
        </Space>}
        {describe&&<Typography.Text strong>{describe}</Typography.Text>}
        {isPdf(version)&&validPage(targetPage)?<PdfReview key={version!.id+':'+targetPage} documentId={selected.doc.id} versionId={version!.id} initialPage={targetPage} pinned={selected.kind==='verify_remark'} onPageReady={()=>setReady(true)}/>:
          <Alert showIcon type="info" message="PDF или страница недоступны для предпросмотра"/>}
        {selected.version&&<Card title="Карточка ревизии"><RevisionReview documentId={selected.doc.id} versionId={selected.version.id} creatorId={selected.doc.createdBy} onChanged={()=>void load()}/></Card>}
        {m&&!(source&&selected.kind==='verify_remark')&&<Card title={'Замечание R-'+m.id}><RemarkRegister key={m.id} documentId={selected.doc.id} onlyRemarkId={m.id} evidence={selected.kind==='verify_remark'?{versionId:m.remark?.correctionVersionId??null,page:m.remark?.correctionPage??null,ready}:undefined} onChanged={()=>void load()} openPdf={v=>setSource(v.id===m.versionId)}/></Card>}
      </>}
    </Space>}
  </>;
}
