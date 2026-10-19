import { Form,Input,InputNumber,Select,Typography } from 'antd';
import type { WireRow } from './api';
import { wireLabel } from './api';
import { WiringReference,type ReferenceStatus } from './WiringReference';
export const connectionKindLabels={core:'Проводник кабеля',jumper:'Перемычка'} as const;
export function WiringConnectionFields({project,snapshot,recovering,onStatus}:{project:number;snapshot?:WireRow;recovering:boolean;onStatus:ReferenceStatus}){
 const form=Form.useFormInstance(),kind=Form.useWatch('kind'),sharing=Form.useWatch(['sharing','kind']),cableId=Form.useWatch('cableId');
 const known=snapshot&&'sharing' in snapshot?snapshot:undefined;
 return <>
 {known?<Typography.Paragraph>Тип и проводник сохраняются: {connectionKindLabels[known.kind]} · {wireLabel(known)}</Typography.Paragraph>:<Form.Item name="kind" label="Вид соединения" rules={[{required:true,message:'Выберите вид соединения'}]}><Select aria-label="Вид соединения" placeholder="Выберите вид соединения" options={Object.entries(connectionKindLabels).map(([value,label])=>({value,label}))}/></Form.Item>}
 {!known&&kind==='core'&&<>
 {!recovering&&<Form.Item name="cableId" label="Кабель соединения" preserve={false} rules={[{required:true,message:'Выберите кабель'}]}><WiringReference project={project} kind="cable" field="cableId" label="Кабель соединения" onStatus={onStatus} onChange={()=>form.setFieldValue('coreId',undefined)}/></Form.Item>}
 <Form.Item name="coreId" label="Проводник соединения" preserve={false} rules={[{required:true,message:'Выберите свободный проводник'}]} extra="Каждый проводник используется одним физическим соединением. Общее использование задаётся ниже для самого соединения."><WiringReference project={project} kind="core" field="coreId" label="Проводник соединения" parentId={cableId} disabled={recovering||!cableId?true:undefined} onStatus={onStatus}/></Form.Item>
 </>}
 {(known?.kind??kind)==='jumper'&&<>
 <Form.Item name="label" label="Обозначение перемычки" preserve={false}><Input aria-label="Обозначение перемычки" maxLength={255}/></Form.Item>
 <Form.Item name="article" label="Артикул перемычки" preserve={false}><Input aria-label="Артикул перемычки" maxLength={255}/></Form.Item>
 <Form.Item name="sectionMm2" label="Сечение перемычки, мм²" preserve={false} extra="Пустое поле означает неизвестное сечение. Известное значение должно быть положительным."><InputNumber aria-label="Сечение перемычки" style={{width:'100%'}}/></Form.Item>
 </>}
 {(['fromPointId','toPointId'] as const).map((field,index)=><Form.Item key={field} name={field} label={index?'Конечная точка':'Начальная точка'} extra="Пустое поле означает неизвестный конец соединения."><WiringReference project={project} kind="point" field={field} label={index?'Конечная точка':'Начальная точка'} onStatus={onStatus}/></Form.Item>)}
 <Form.Item name={['sharing','kind']} label="Использование соединения" rules={[{required:true,message:'Выберите использование соединения'}]}><Select aria-label="Использование соединения" options={[{value:'exclusive',label:'Одна цепь'},{value:'shared',label:'Общее использование'}]}/></Form.Item>
 {sharing==='shared'&&<Form.Item name={['sharing','reason']} label="Причина общего использования" preserve={false}><Input.TextArea aria-label="Причина общего использования" maxLength={10000} rows={3}/></Form.Item>}
 </>;
}
