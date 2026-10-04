import { useState } from 'react';
import { Alert, Input, Table, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { projectKey, workspaceApi, type DeviceDTO } from '../../workspace/api';
import { typicalApi } from './api';
import { QueryError } from '../../workspace/QueryState';
import type { TemplateInstance } from '../../../../server/src/contracts/deviceTemplates';
export default function DeviceSelection({projectId,templateId,value,onChange,disabled}:{projectId:number;templateId?:number;value:number[];onChange:(ids:number[])=>void;disabled:boolean}){
  const [page,setPage]=useState(1),[q,setQ]=useState('');
  const list=useQuery({queryKey:[...projectKey(projectId),'engineering-selection',templateId,q,page],queryFn:async({signal})=>{
    const params={q,limit:25,offset:(page-1)*25};
    if(templateId)return typicalApi.instances(projectId,templateId,params,signal);
    const result=await workspaceApi.list(projectId,{...params,sort:'posDesignation',order:'ASC'},signal);
    return {...result,items:result.items.map((device:DeviceDTO)=>({deviceId:device.id,designation:device.posDesignation,deviceType:device.deviceType,versionId:0,versionNumber:0}))};
  }});
  return <><Input.Search aria-label="Поиск позиций для применения" placeholder="Поиск по обозначению" allowClear maxLength={255} onSearch={value=>{setQ(value);setPage(1);}} disabled={disabled}/>
    <Typography.Paragraph className="spaced">Выбрано: {value.length} из 500. Выбор сохраняется при переходе между страницами.</Typography.Paragraph>
    {list.isError?<QueryError error={list.error} retry={list.refetch}/>:<Table<TemplateInstance> size="small" rowKey="deviceId" loading={list.isPending||list.isFetching} dataSource={list.data?.items??[]} scroll={{x:560}} rowSelection={{selectedRowKeys:value,preserveSelectedRowKeys:true,onChange:keys=>onChange(keys.slice(0,500).map(Number)),getCheckboxProps:row=>({disabled:disabled||(!value.includes(row.deviceId)&&value.length>=500)})}} columns={[{title:'Обозначение',dataIndex:'designation'},{title:'Тип',dataIndex:'deviceType'},...(templateId?[{title:'Применённая версия',dataIndex:'versionNumber',render:(number:number)=>'v'+number}]:[])]} pagination={{current:page,pageSize:25,total:list.data?.total??0,showSizeChanger:false,onChange:setPage}} locale={{emptyText:templateId?'Устройства из этого шаблона не найдены':'Устройства не найдены'}}/>}
    {!value.length&&<Alert type="info" message="Выберите позиции для предпросмотра."/>}
  </>;
}
