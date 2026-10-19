import { useEffect,useState } from 'react';
import { Alert,Button,Select } from 'antd';
import { useInfiniteQuery,useQuery } from '@tanstack/react-query';
import { projectKey,workspaceApi,workspaceError } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { ioPlacementApi } from '../ioPlacement/api';
import { channelListSchema } from '../../../../server/src/contracts/ioPlacement';
import { conductorKindLabels,pointKindLabels } from '../../../../server/src/contracts/wiring';
import { signalInstanceListSchema } from '../../../../server/src/contracts/signalInstances';
import { signalInstancesApi } from '../signalInstances/api';
import { wiringApi,wireLabel } from './api';
export type ReferenceKind='cabinet'|'device'|'channel'|'strip'|'cable'|'core'|'point'|'connection'|'instance';
export type ReferenceId=string|number;
export type ReferenceValue=ReferenceId|ReferenceId[]|null;
export const referenceKey=(value:unknown)=>JSON.stringify(value??null);
export type ReferenceStatus=(field:string,value:ReferenceValue,ready:boolean)=>void;
type Option={id:ReferenceId;label:string;disabled?:boolean};
async function list(project:number,kind:ReferenceKind,q:string,offset:number,signal:AbortSignal,parentId?:string){
 const params={q,limit:25,offset};
 switch(kind){
  case 'cabinet':{const page=await ioPlacementApi.list(project,'cabinet',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.name}))};}
  case 'device':{const page=await workspaceApi.list(project,params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.posDesignation}))};}
  case 'channel':{const page=await ioPlacementApi.channels(project,channelListSchema.parse(params),signal);return{...page,items:page.items.map(row=>({id:row.id,label:`${row.path.cabinet} / ${row.path.controller} / ${row.path.station} / ${row.path.module} / ${row.label}`}))};}
  case 'strip':{const page=await wiringApi.list(project,'strip',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.label}))};}
  case 'cable':{const page=await wiringApi.list(project,'cable',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:row.label}))};}
  case 'core':{if(!parentId)return{items:[],total:0,...params};const page=await wiringApi.list(project,'core',params,signal,parentId);return{...page,items:page.items.map(row=>({id:row.id,label:`${row.cableLabel} / ${row.label} · ${conductorKindLabels[row.kind]}${row.connectionId?' · занят':''}`,disabled:!!row.connectionId}))};}
  case 'point':{const page=await wiringApi.list(project,'point',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:`${row.ownerLabel??pointKindLabels[row.kind]} / ${row.label} · ${row.id}`}))};}
  case 'connection':{const page=await wiringApi.list(project,'connection',params,signal);return{...page,items:page.items.map(row=>({id:row.id,label:`${wireLabel(row)} · ${row.id}`}))};}
  case 'instance':{const page=await signalInstancesApi.list(project,signalInstanceListSchema.parse(params),signal);return{...page,items:page.items.map(row=>({id:row.id,label:`${row.designation} / ${row.name??row.definitionName} · ${row.ioType} · ${row.id}`}))};}
 }
}
async function get(project:number,kind:ReferenceKind,id:ReferenceId,signal:AbortSignal,parentId?:string):Promise<Option>{
 switch(kind){
  case 'cabinet':{const row=await ioPlacementApi.get(project,'cabinet',String(id),signal);return{id:row.id,label:row.name};}
  case 'device':{const row=await workspaceApi.detail(project,Number(id),signal);return{id:row.device.id,label:row.device.posDesignation};}
  case 'channel':{const row=await ioPlacementApi.channel(project,String(id),signal);return{id:row.id,label:`${row.path.cabinet} / ${row.path.controller} / ${row.path.station} / ${row.path.module} / ${row.label}`};}
  case 'strip':{const row=await wiringApi.get(project,'strip',String(id),signal);return{id:row.id,label:row.label};}
  case 'cable':{const row=await wiringApi.get(project,'cable',String(id),signal);return{id:row.id,label:row.label};}
  case 'core':{const row=await wiringApi.get(project,'core',String(id),signal);if(parentId&&row.cableId!==parentId)throw new Error('Проводник относится к другому кабелю');return{id:row.id,label:`${row.cableLabel} / ${row.label} · ${conductorKindLabels[row.kind]}${row.connectionId?' · занят':''}`,disabled:!!row.connectionId};}
  case 'point':{const row=await wiringApi.get(project,'point',String(id),signal);return{id:row.id,label:`${row.ownerLabel??pointKindLabels[row.kind]} / ${row.label} · ${row.id}`};}
  case 'connection':{const row=await wiringApi.get(project,'connection',String(id),signal);return{id:row.id,label:`${wireLabel(row)} · ${row.id}`};}
  case 'instance':{const row=await signalInstancesApi.get(project,String(id),signal);return{id:row.id,label:`${row.designation} / ${row.name??row.definitionName} · ${row.ioType} · ${row.id}`};}
 }
}
/** Selected references are fetched independently of pages; unresolved IDs remain visible and block saving. */
export function WiringReference({project,kind,field,label,value,onChange,disabled,onStatus,id,parentId}:{project:number;kind:ReferenceKind;field:string;label:string;value?:ReferenceId|null;onChange?:(value?:ReferenceId)=>void;disabled?:boolean;onStatus:ReferenceStatus;id?:string;parentId?:string}){
 const [q,setQ]=useState(''),selected=value??null;
 const pages=useInfiniteQuery({queryKey:[...projectKey(project),'wiring','reference',kind,q,parentId],initialPageParam:0,queryFn:({signal,pageParam})=>list(project,kind,q,pageParam,signal,parentId),enabled:kind!=='core'||!!parentId,getNextPageParam:page=>page.items.length&&page.offset+page.items.length<page.total?page.offset+page.items.length:undefined});
 const detail=useQuery({queryKey:[...projectKey(project),'wiring','reference-current',kind,selected,parentId],queryFn:({signal})=>get(project,kind,selected!,signal,parentId),enabled:selected!==null,staleTime:0,refetchOnMount:'always'});
 const ready=selected===null||(!detail.isFetching&&!detail.isError&&detail.data?.id===selected&&!detail.data.disabled);
 useEffect(()=>{onStatus(field,selected,ready);},[field,selected,ready,onStatus]);
 const options=new Map<ReferenceId,Option>();for(const page of pages.data?.pages??[])for(const row of page.items)options.set(row.id,row);if(detail.data)options.set(detail.data.id,detail.data);if(selected!==null&&!options.has(selected))options.set(selected,{id:selected,label:`Ссылка ${selected} · проверяется`});
 return <><Select id={id} aria-label={label} style={{width:'100%'}} value={selected??undefined} onChange={onChange} disabled={disabled} allowClear showSearch filterOption={false} onSearch={setQ} loading={pages.isFetching||detail.isFetching} options={[...options.values()].map(row=>({value:row.id,label:row.label,disabled:row.disabled}))} dropdownRender={menu=><>{menu}{pages.hasNextPage&&<Button type="link" loading={pages.isFetchingNextPage} onMouseDown={event=>event.preventDefault()} onClick={()=>{void pages.fetchNextPage();}}>Ещё варианты</Button>}</>}/>
 {detail.data?.disabled&&!disabled&&<Alert type="error" showIcon message="Этот проводник уже используется в соединении. Выберите свободный проводник."/>}
 {pages.isError&&<QueryError error={pages.error} retry={pages.refetch}/>} {detail.isError&&<QueryError error={detail.error} retry={detail.refetch}/>}</>;
}
/** Keep all selected IDs, including unavailable ones; resolve no more than four reads at once. */
async function selectedOptions(project:number,kind:'connection'|'instance',selected:ReferenceId[],signal:AbortSignal){
 const items:Option[]=[],errors:Array<{id:ReferenceId;message:string}>=[];let cursor=0;
 await Promise.all(Array.from({length:Math.min(4,selected.length)},async()=>{while(cursor<selected.length){if(signal.aborted)throw new DOMException('Aborted','AbortError');const id=selected[cursor++];try{const row=await get(project,kind,id,signal);if(row.id!==id)throw new Error('Ответ относится к другой ссылке');items.push(row);}catch(error){if(signal.aborted)throw error;errors.push({id,message:workspaceError(error).message});}}}));
 return{items,errors};
}
export function WiringMembers({project,kind,field,label,value=[],onChange,disabled,onStatus,id}:{project:number;kind:'connection'|'instance';field:string;label:string;value?:ReferenceId[];onChange?:(value:ReferenceId[])=>void;disabled?:boolean;onStatus:ReferenceStatus;id?:string}){
 const [q,setQ]=useState(''),selected=value,key=referenceKey(selected);
 const pages=useInfiniteQuery({queryKey:[...projectKey(project),'wiring','reference',kind,q,undefined],initialPageParam:0,queryFn:({signal,pageParam})=>list(project,kind,q,pageParam,signal),getNextPageParam:page=>page.items.length&&page.offset+page.items.length<page.total?page.offset+page.items.length:undefined});
 const detail=useQuery({queryKey:[...projectKey(project),'wiring','reference-members',kind,key],queryFn:({signal})=>selectedOptions(project,kind,selected,signal),enabled:selected.length>0,staleTime:0,refetchOnMount:'always'});
 const ready=!selected.length||(!detail.isFetching&&!detail.isError&&detail.data?.errors.length===0&&detail.data.items.length===selected.length);
 useEffect(()=>{onStatus(field,selected,ready);},[field,selected,ready,onStatus]);
 const options=new Map<ReferenceId,Option>();for(const page of pages.data?.pages??[])for(const row of page.items)options.set(row.id,row);for(const row of detail.data?.items??[])options.set(row.id,row);for(const id of selected)if(!options.has(id))options.set(id,{id,label:`Ссылка ${id} · проверяется`});
 return <><Select id={id} aria-label={label} mode="multiple" maxTagCount="responsive" style={{width:'100%'}} value={selected} onChange={onChange} disabled={disabled} allowClear showSearch filterOption={false} onSearch={setQ} autoClearSearchValue={false} loading={pages.isFetching||detail.isFetching} options={[...options.values()].map(row=>({value:row.id,label:row.label}))} dropdownRender={menu=><>{menu}{pages.hasNextPage&&<Button type="link" loading={pages.isFetchingNextPage} onMouseDown={event=>event.preventDefault()} onClick={()=>{void pages.fetchNextPage();}}>Ещё варианты</Button>}</>}/>
 {pages.isError&&<QueryError error={pages.error} retry={pages.refetch}/>} {detail.isError&&<QueryError error={detail.error} retry={detail.refetch}/>} {!!detail.data?.errors.length&&<Alert type="error" showIcon message="Не все выбранные связи доступны" description={<ul>{detail.data.errors.map(error=><li key={error.id}>{error.id}: {error.message}</li>)}</ul>} action={<Button onClick={()=>{void detail.refetch();}}>Повторить проверку связей</Button>}/>}</>;
}
