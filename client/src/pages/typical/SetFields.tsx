import { Button, Form, InputNumber } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { SignalPicker, DocumentPicker, DocumentVersionPicker } from './Pickers';
import { documentRoleLabels } from '../../../../server/src/contracts/deviceDocuments';
import { Select } from 'antd';
type Name=(string|number)[];
export function SignalSetFields({name,disabled=false}:{name:Name;disabled?:boolean}){
  return <Form.List name={name}>{(fields,{add,remove},meta)=><div className="typical-set">{fields.map((field,index)=><div key={field.key} className="typical-signal-row">
    <Form.Item name={[field.name,'signalId']} label={'Сигнал '+(index+1)} rules={[{required:true,message:'Выберите определение'}]}><SignalPicker aria-label={'Сигнал '+(index+1)} disabled={disabled}/></Form.Item>
    <Form.Item name={[field.name,'count']} label="Количество" rules={[{required:true,message:'Укажите количество'}]}><InputNumber aria-label={'Количество сигнала '+(index+1)} min={1} max={1000000} precision={0} disabled={disabled}/></Form.Item>
    <Button aria-label={'Удалить сигнал '+(index+1)} icon={<DeleteOutlined/>} disabled={disabled} onClick={()=>remove(field.name)}/>
  </div>)}<Form.ErrorList errors={meta.errors}/><Button disabled={disabled||fields.length>=100} onClick={()=>add({count:1})}>Добавить сигнал в набор</Button></div>}</Form.List>;
}
function DocumentRow({name,index,projectId,disabled}:{name:Name;index:number;projectId:number;disabled:boolean}){
  const form=Form.useFormInstance(),documentId=Form.useWatch([...name,'documentId'],form) as number|undefined;
  // Form.List supplies relative field names to its children, useWatch needs the absolute path.
  return <div className="typical-document-fields">
    <Form.Item name={[index,'documentId']} label="Документ" rules={[{required:true,message:'Выберите документ'}]}><DocumentPicker projectId={projectId} aria-label={'Документ набора '+(index+1)} disabled={disabled} onChange={()=>form.setFieldValue([...name,'versionId'],null)}/></Form.Item>
    <Form.Item name={[index,'versionId']} label="Версия"><DocumentVersionPicker projectId={projectId} documentId={documentId} label={'Версия документа '+(index+1)} disabled={disabled}/></Form.Item>
    <Form.Item name={[index,'role']} label="Роль"><Select aria-label={'Роль документа '+(index+1)} disabled={disabled} options={Object.entries(documentRoleLabels).map(([value,label])=>({value,label}))}/></Form.Item>
    <Form.Item name={[index,'page']} label="Страница PDF"><InputNumber aria-label={'Страница документа '+(index+1)} disabled={disabled} min={1} max={1000000} precision={0}/></Form.Item>
  </div>;
}
export function DocumentSetFields({name,projectId,disabled=false}:{name:Name;projectId:number;disabled?:boolean}){
  return <Form.List name={name}>{(fields,{add,remove},meta)=><div className="typical-set">{fields.map(field=><div className="typical-document-row" key={field.key}><DocumentRow name={[...name,field.name]} index={field.name} projectId={projectId} disabled={disabled}/><Button aria-label={'Удалить документ '+(field.name+1)} disabled={disabled} icon={<DeleteOutlined/>} onClick={()=>remove(field.name)}/></div>)}<Form.ErrorList errors={meta.errors}/><Button disabled={disabled||fields.length>=100} onClick={()=>add({versionId:null,role:'passport',page:null})}>Добавить документ в набор</Button></div>}</Form.List>;
}
