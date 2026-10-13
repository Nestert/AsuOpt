import { useEffect,useState } from 'react';
import { Button,Select } from 'antd';
import { useInfiniteQuery,useQuery } from '@tanstack/react-query';
import { projectKey,workspaceApi } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { ioPlacementApi } from '../ioPlacement/api';
import { channelListSchema } from '../../../../server/src/contracts/ioPlacement';
import { wiringApi } from './api';
export type ReferenceKind='cabinet'|'device'|'channel'|'strip';
export type ReferenceId=string|number;
type Option={id:ReferenceId;label:string};
async function list(project:number,kind:ReferenceKind,q:string,offset:number,signal:AbortSignal){
 const params={q,limit:25,offset};
 switch(kind){
  case 'cabinet':{const page=await ioPlacementApi.list(project,'cabinet',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.name}))};}
  case 'device':{const page=await workspaceApi.list(project,params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.posDesignation}))};}
  case 'channel':{const page=await ioPlacementApi.channels(project,channelListSchema.parse(params),signal);return{...page,items:page.items.map(row=>({id:row.id,label:`${row.path.cabinet} / ${row.path.controller} / ${row.path.station} / ${row.path.module} / ${row.label}`}))};}
  case 'strip':{const page=await wiringApi.list(project,'strip',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.label}))};}
 }
}
async function get(project:number,kind:ReferenceKind,id:ReferenceId,signal:AbortSignal):Promise<Option>{
 switch(kind){
  case 'cabinet':{const row=await ioPlacementApi.get(project,'cabinet',String(id),signal);return{id:row.id,label:row.name};}
  case 'device':{const row=await workspaceApi.detail(project,Number(id),signal);return{id:row.device.id,label:row.device.posDesignation};}
  case 'channel':{const row=await ioPlacementApi.channel(project,String(id),signal);return{id:row.id,label:`${row.path.cabinet} / ${row.path.controller} / ${row.path.station} / ${row.path.module} / ${row.label}`};}
  case 'strip':{const row=await wiringApi.get(project,'strip',String(id),signal);return{id:row.id,label:row.label};}
 }
}
/** Selected references are fetched independently of pages; unresolved IDs remain visible and block saving. */
export function WiringReference({project,kind,field,label,value,onChange,disabled,onStatus,id}:{project:number;kind:ReferenceKind;field:string;label:string;value?:ReferenceId|null;onChange?:(value?:ReferenceId)=>void;disabled?:boolean;onStatus:(field:string,value:ReferenceId|null,ready:boolean)=>void;id?:string}){
 const [q,setQ]=useState(''),selected=value??null;
 const pages=useInfiniteQuery({queryKey:[...projectKey(project),'wiring','reference',kind,q],initialPageParam:0,queryFn:({signal,pageParam})=>list(project,kind,q,pageParam,signal),getNextPageParam:page=>page.items.length&&page.offset+page.items.length<page.total?page.offset+page.items.length:undefined});
 const detail=useQuery({queryKey:[...projectKey(project),'wiring','reference-current',kind,selected],queryFn:({signal})=>get(project,kind,selected!,signal),enabled:selected!==null,staleTime:0,refetchOnMount:'always'});
 const ready=selected===null||(!detail.isFetching&&!detail.isError&&detail.data?.id===selected);
 useEffect(()=>{onStatus(field,selected,ready);},[field,selected,ready,onStatus]);
 const options=new Map<ReferenceId,Option>();for(const page of pages.data?.pages??[])for(const row of page.items)options.set(row.id,row);if(detail.data)options.set(detail.data.id,detail.data);if(selected!==null&&!options.has(selected))options.set(selected,{id:selected,label:`Ссылка ${selected} · проверяется`});
 return <><Select id={id} aria-label={label} style={{width:'100%'}} value={selected??undefined} onChange={onChange} disabled={disabled} allowClear showSearch filterOption={false} onSearch={setQ} loading={pages.isFetching||detail.isFetching} options={[...options.values()].map(row=>({value:row.id,label:row.label}))} dropdownRender={menu=><>{menu}{pages.hasNextPage&&<Button type="link" loading={pages.isFetchingNextPage} onMouseDown={event=>event.preventDefault()} onClick={()=>{void pages.fetchNextPage();}}>Ещё варианты</Button>}</>}/>
 {pages.isError&&<QueryError error={pages.error} retry={pages.refetch}/>} {detail.isError&&<QueryError error={detail.error} retry={detail.refetch}/>}</>;
}
