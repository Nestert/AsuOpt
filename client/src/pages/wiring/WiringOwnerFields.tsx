import { Form,Input,Select,Typography } from 'antd';
import { pointKindLabels } from '../../../../server/src/contracts/wiring';
import type { WireRow } from './api';
import { WiringReference,type ReferenceId } from './WiringReference';
export function WiringOwnerFields({project,kind,snapshot,onStatus}:{project:number;kind:'strip'|'point';snapshot?:WireRow;onStatus:(field:string,value:ReferenceId|null,ready:boolean)=>void}){
 const pointKind=Form.useWatch('kind');
 const reference=(field:string,label:string,owner:'cabinet'|'device'|'channel'|'strip',required=false)=><Form.Item name={field} label={label} preserve={false} rules={required?[{required:true,message:'Выберите владельца точки'}]:undefined} extra={!required?'Пустое поле означает, что шкаф не указан.':undefined}><WiringReference project={project} kind={owner} field={field} label={label} onStatus={onStatus}/></Form.Item>;
 return <>
 <Form.Item name="label" label={kind==='strip'?'Обозначение клеммника':'Метка точки подключения'} rules={[{required:true,whitespace:true,message:'Введите обозначение'}]}><Input aria-label={kind==='strip'?'Обозначение клеммника':'Метка точки подключения'} maxLength={kind==='strip'?255:64}/></Form.Item>
 {kind==='strip'?<>{reference('cabinetId','Шкаф клеммника','cabinet')}<Form.Item name="location" label="Расположение"><Input aria-label="Расположение клеммника" maxLength={255}/></Form.Item></>:snapshot&&'ownerLabel' in snapshot?<Typography.Paragraph>Владелец и вид точки сохраняются: {pointKindLabels[snapshot.kind]} · {snapshot.ownerLabel??'Не указан'}</Typography.Paragraph>:<>
 <Form.Item name="kind" label="Вид точки" rules={[{required:true,message:'Выберите вид точки'}]}><Select aria-label="Вид точки" placeholder="Выберите вид точки" options={Object.entries(pointKindLabels).map(([value,label])=>({value,label}))}/></Form.Item>
 {pointKind==='device'&&reference('deviceId','Устройство точки','device',true)}
 {pointKind==='channel'&&reference('channelId','Канал точки','channel',true)}
 {pointKind==='terminal'&&reference('stripId','Клеммник точки','strip',true)}
 {pointKind==='junction'&&reference('cabinetId','Шкаф точки','cabinet')}
 </>}
 </>;
}
