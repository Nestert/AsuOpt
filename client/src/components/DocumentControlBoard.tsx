import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Empty, Space, Spin, Table, Tag, Typography } from 'antd';
import { documentService } from '../services/api';

type Status='draft'|'in_review'|'returned'|'approved';
type Action={kind:string;userId:number|null;userName:string|null;count:number;active:boolean|null};
type Row={documentId:number;name:string;versionNumber:number|null;revisionLabel:string|null;status:Status;dueDate:string|null;overdue:boolean;
  stageElapsedMs:number|null;reviewElapsedMs:number|null;correctionElapsedMs:number|null;correctionActive:boolean;remarks:{open:number;awaiting:number;closed:number};actions:Action[]};
type Board={asOf:string;date:string;rows:Row[];total:number;metrics:{documents:number;inReview:number;correctionActive:number;approved:number;overdue:number}};
const labels:Record<Status,string>={draft:'В разработке',in_review:'На проверке',returned:'На доработке',approved:'Согласовано'};
const colors:Record<Status,string>={draft:'default',in_review:'blue',returned:'orange',approved:'green'};
const actionLabels:Record<string,string>={review:'Решение по ревизии',develop:'Разработка / доработка',assign_revision:'Назначить исполнителя',
  assign_remark:'Назначить по замечанию',correct_remark:'Устранить замечание',verify_remark:'Проверить исправление'};
function localDate(){
  const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function duration(ms:number|null){
  if(ms===null)return 'Нет данных';
  const minutes=Math.floor(ms/60000);
  if(minutes<1)return '< 1 мин';
  const days=Math.floor(minutes/1440),hours=Math.floor((minutes%1440)/60);
  return days?`${days} дн ${hours} ч`:hours?`${hours} ч ${minutes%60} мин`:`${minutes} мин`;
}
export default function DocumentControlBoard({projectId,openVersions,openRemarks}:{projectId:number;openVersions:(id:number)=>void;openRemarks:(id:number)=>void}){
  const [board,setBoard]=useState<Board|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const [mine,setMine]=useState(false);
  const [overdueOnly,setOverdueOnly]=useState(false);
  const [filter,setFilter]=useState<Status|'all'>('all');
  const [page,setPage]=useState(1);const [pageSize,setPageSize]=useState(50);
  const requestRef=useRef(0);
  const reload=useCallback(async()=>{
    const request=++requestRef.current;
    setLoading(true);
    try{
      const next=await documentService.getControlBoardPage(projectId,localDate(),page,pageSize,filter,overdueOnly,mine);
      if(request!==requestRef.current)return;
      setBoard(next);setError(false);
      if(page>1&&next.rows.length===0)setPage(Math.max(1,Math.ceil(next.total/pageSize)));
    }catch{if(request===requestRef.current)setError(true);}
    finally{if(request===requestRef.current)setLoading(false);}
  },[projectId,page,pageSize,filter,overdueOnly,mine]);
  useEffect(()=>{void reload();},[reload]);
  if(error)return <Alert type="error" message="Не удалось загрузить доску" action={<Button onClick={reload}>Повторить</Button>}/>;
  if(!board)return <Spin/>;
  const metrics=[
    {title:'Документов',value:board.metrics.documents,color:'#283247'},
    {title:'На проверке',value:board.metrics.inReview,color:'#1677ff'},
    {title:'Доработка после возврата',value:board.metrics.correctionActive,color:'#d46b08'},
    {title:'Согласовано',value:board.metrics.approved,color:'#389e0d'},
    {title:'Просрочено',value:board.metrics.overdue,color:'#cf1322'},
  ];
  const rows=board.rows;
  const columns=[
    {title:'Документ / ревизия',key:'document',width:230,render:(_:unknown,r:Row)=><Space direction="vertical" size={2}>
      <Button type="link" style={{padding:0,textAlign:'left',whiteSpace:'normal',height:'auto'}} onClick={()=>openVersions(r.documentId)}>{r.name}</Button>
      <Typography.Text type="secondary">{r.revisionLabel?`Рев. ${r.revisionLabel} / `:''}{r.versionNumber?`v${r.versionNumber}`:'Без файла'}</Typography.Text>
    </Space>},
    {title:'Текущий этап',key:'status',width:140,render:(_:unknown,r:Row)=><Space direction="vertical" size={1}><Tag color={colors[r.status]}>{labels[r.status]}</Tag>{r.status==='draft'&&r.correctionActive&&<Tag color="orange">После возврата</Tag>}</Space>},
    {title:'Ожидается действие',key:'actions',width:300,render:(_:unknown,r:Row)=><Space direction="vertical" size={4}>
      {!r.actions.length?<Typography.Text type="secondary">Нет ожидаемых действий</Typography.Text>:r.actions.map(a=><div key={`${a.kind}-${a.userId}`}>
        <Typography.Text strong>{a.userName||'Не назначен'}{a.active===false?' (неактивен)':''}</Typography.Text>
        <Typography.Text type="secondary"> · {actionLabels[a.kind]}{a.count>1?` ×${a.count}`:''}</Typography.Text>
      </div>)}</Space>},
    {title:'Срок',key:'due',width:120,render:(_:unknown,r:Row)=><Space direction="vertical" size={2}>
      <Typography.Text>{r.dueDate||'Не задан'}</Typography.Text>
      {r.overdue&&<Tag color="red">Просрочено</Tag>}</Space>},
    {title:'Длительность (календарная)',key:'duration',width:210,render:(_:unknown,r:Row)=><Space direction="vertical" size={1}>
      {r.status!=='approved'&&<Typography.Text>Текущий этап: {duration(r.stageElapsedMs)}</Typography.Text>}
      {r.status!=='draft'&&<Typography.Text>Проверка: {duration(r.reviewElapsedMs)}</Typography.Text>}
      {(r.correctionElapsedMs!==null||r.status==='returned')&&<Typography.Text>Доработка: {duration(r.correctionElapsedMs)}</Typography.Text>}
    </Space>},
    {title:'Замечания',key:'remarks',width:190,render:(_:unknown,r:Row)=><Space direction="vertical" size={1}>
      <Button type="link" style={{padding:0,height:'auto'}} onClick={()=>openRemarks(r.documentId)}>Открыто: {r.remarks.open} · Проверка: {r.remarks.awaiting}</Button>
      <Typography.Text type="secondary">Закрыто: {r.remarks.closed}</Typography.Text></Space>},
  ];
  return <Space direction="vertical" size="middle" style={{width:'100%'}}>
    <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
      {metrics.map(m=><Card size="small" key={m.title} style={{flex:'1 1 130px',minWidth:130}}>
        <Typography.Text type="secondary">{m.title}</Typography.Text>
        <div style={{fontSize:29,fontWeight:600,color:m.color,fontVariantNumeric:'tabular-nums'}}>{m.value}</div>
      </Card>)}
    </div>
    <Space wrap>
      <select aria-label="Этап документа" value={filter} onChange={e=>{setPage(1);setFilter(e.target.value as Status|'all');}}
        style={{padding:'6px 10px',border:'1px solid #d9d9d9',borderRadius:4}}>
        <option value="all">Все этапы</option>
        {Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <Checkbox checked={mine} onChange={e=>{setPage(1);setMine(e.target.checked);}}>Мои задачи</Checkbox>
      <Checkbox checked={overdueOnly} onChange={e=>{setPage(1);setOverdueOnly(e.target.checked);}}>Только просроченные</Checkbox>
      <Button onClick={reload} loading={loading}>Обновить</Button>
      <Typography.Text type="secondary">Снимок: {new Date(board.asOf).toLocaleString('ru-RU')}</Typography.Text>
    </Space>
    <Table size="small" rowKey="documentId" columns={columns} dataSource={rows} loading={loading} scroll={{x:1190}}
      pagination={{current:page,pageSize,total:board.total,showSizeChanger:true,pageSizeOptions:[20,50,100],onChange:(p,size)=>{if(size!==pageSize){setPageSize(size);setPage(1);}else setPage(p);}}} locale={{emptyText:<Empty description="Нет документов по выбранным условиям"/>}}/>
    <Typography.Text type="secondary">Показано время календарного ожидания, не трудозатраты. Для старых ревизий без записи начала проверки длительность неизвестна. Замечания учитываются по всем ревизиям документа.</Typography.Text>
  </Space>;
}
