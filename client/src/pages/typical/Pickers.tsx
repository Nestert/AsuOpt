import { useEffect, useState } from 'react';
import { Button, Select, Space, Typography } from 'antd';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { workspaceApi, projectKey } from '../../workspace/api';
import { documentsApi } from '../documents/api';
import { typicalApi } from './api';
import { QueryError } from '../../workspace/QueryState';

function useSearch(){
  const [search,setSearch]=useState(''),[query,setQuery]=useState('');
  useEffect(()=>{const timer=setTimeout(()=>setQuery(search.trim()),250);return()=>clearTimeout(timer);},[search]);
  return {search,query,setSearch,waiting:search.trim()!==query};
}
type Props={value?:number;onChange?:(value:number|undefined)=>void;disabled?:boolean;'aria-label'?:string};
export function SignalPicker(props:Props){
  const {query,setSearch,waiting}=useSearch();
  const list=useQuery({queryKey:['signal-picker',query],queryFn:({signal})=>workspaceApi.signalCatalog({q:query,limit:50,offset:0,sort:'name',order:'ASC'},signal)});
  const current=useQuery({queryKey:['signal-definition',props.value],queryFn:({signal})=>typicalApi.signal(props.value!,signal),enabled:!!props.value});
  const items=waiting?[]:[...(list.data?.items??[])];
  if(current.data&&!items.some(item=>item.id===current.data.id))items.unshift(current.data);
  return <Select {...props} showSearch allowClear filterOption={false} onSearch={setSearch} loading={waiting||list.isFetching||current.isFetching} placeholder="Найти сигнал по названию" options={items.map(item=>({value:item.id,label:item.type+' · '+item.name}))}
    notFoundContent={list.isError?<Space direction="vertical"><Typography.Text type="danger">Справочник недоступен</Typography.Text><Button onClick={()=>void list.refetch()}>Повторить</Button></Space>:waiting?'Загрузка…':'Сигналы не найдены'}
    dropdownRender={menu=><>{menu}{(list.data?.total??0)>50&&<Typography.Paragraph style={{margin:8}}>Первые 50. Уточните поиск.</Typography.Paragraph>}{current.isError&&<QueryError error={current.error} retry={current.refetch}/>}</>}/>;
}
export function DocumentPicker({projectId,...props}:Props&{projectId:number}){
  const {query,setSearch,waiting}=useSearch();
  const list=useQuery({queryKey:[...projectKey(projectId),'template-document-picker',query],queryFn:({signal})=>documentsApi.list(projectId,{q:query,limit:50,offset:0},signal)});
  const current=useQuery({queryKey:[...projectKey(projectId),'document',props.value],queryFn:({signal})=>documentsApi.detail(projectId,props.value!,signal),enabled:!!props.value});
  const items=waiting?[]:[...(list.data?.items??[])];
  if(current.data&&!items.some(item=>item.id===current.data.id))items.unshift(current.data);
  return <Select {...props} showSearch allowClear filterOption={false} onSearch={setSearch} loading={waiting||list.isFetching||current.isFetching} placeholder="Найти документ" options={items.map(item=>({value:item.id,label:item.name}))}
    notFoundContent={list.isError?<QueryError error={list.error} retry={list.refetch}/>:waiting?'Загрузка…':'Документы не найдены'}
    dropdownRender={menu=><>{menu}{(list.data?.total??0)>50&&<Typography.Paragraph style={{margin:8}}>Первые 50. Уточните поиск.</Typography.Paragraph>}{current.isError&&<QueryError error={current.error} retry={current.refetch}/>}</>}/>;
}
export function DocumentVersionPicker({projectId,documentId,value,onChange,disabled,label}:{projectId:number;documentId?:number;value?:number|null;onChange?:(value:number|null)=>void;disabled?:boolean;label:string}){
  const versions=useInfiniteQuery({queryKey:[...projectKey(projectId),'template-document-versions',documentId],queryFn:({pageParam,signal})=>documentsApi.versions(projectId,documentId!,{limit:50,offset:pageParam,q:''},signal),initialPageParam:0,getNextPageParam:result=>result.offset+result.items.length<result.total?result.offset+result.items.length:undefined,enabled:!!documentId});
  const items=versions.data?.pages.flatMap(page=>page.items)??[];
  // A pinned historical version remains explicit until its page has been fetched.
  const selected=value!=null&&!items.some(item=>item.id===value)?[{value:String(value),label:'Закреплённая версия · загрузите историю'}]:[];
  return <><Select aria-label={label} disabled={disabled||!documentId} value={value==null?'latest':String(value)} onChange={next=>onChange?.(next==='latest'?null:Number(next))} options={[{value:'latest',label:'Последняя версия'},...selected,...items.map(item=>({value:String(item.id),label:'v'+item.versionNumber+' · '+item.filename}))]}/>{versions.isError&&<QueryError error={versions.error} retry={versions.refetch}/>} {versions.hasNextPage&&<Button disabled={disabled} loading={versions.isFetchingNextPage} onClick={()=>void versions.fetchNextPage()}>Ещё версии</Button>}</>;
}
