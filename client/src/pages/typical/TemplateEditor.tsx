import { useState } from 'react';
import { Alert, App, Collapse, Form, Input, InputNumber, Modal, Select, Typography } from 'antd';
import { createTemplateSchema, type CreateTemplateInput, type DeviceTemplate, type DeviceTemplateVersion } from '../../../../server/src/contracts/deviceTemplates';
import { deviceLabels, kipLabels, zraLabels } from '../../../../server/src/contracts/devices';
import { SignalSetFields, DocumentSetFields } from './SetFields';
export default function TemplateEditor({projectId,template,version,busy,error,onSave,onClose,onDirty}:{projectId:number;template?:DeviceTemplate;version?:DeviceTemplateVersion;busy:boolean;error?:string;onSave:(input:CreateTemplateInput)=>void;onClose:()=>void;onDirty:(dirty:boolean)=>void}){
  const [form]=Form.useForm(),[dirty,setDirty]=useState(false),[validation,setValidation]=useState<string>(),{modal}=App.useApp();
  const category=Form.useWatch(['content','device','dataCategory'],form)??version?.content.device.dataCategory??'kip';
  const close=()=>{if(busy)return;if(dirty)modal.confirm({title:'Отменить изменения шаблона?',okText:'Отменить изменения',cancelText:'Продолжить редактирование',onOk:()=>{onDirty(false);onClose();}});else onClose();};
  const submit=(values:CreateTemplateInput)=>{
    const content={device:values.content.device,signals:values.content.signals,documents:values.content.documents,...(category==='kip'?{kip:values.content.kip}:category==='zra'?{zra:values.content.zra}:{})};
    const parsed=createTemplateSchema.safeParse({...values,content});
    if(!parsed.success){setValidation(parsed.error.issues.map(issue=>issue.message).join('; '));form.setFields(parsed.error.issues.map(issue=>({name:issue.path.map(String),errors:[issue.message]})));return;}
    setValidation(undefined);
    onSave(parsed.data);
  };
  const labels=Object.fromEntries(Object.entries(deviceLabels).filter(([key])=>!['posDesignation','parentDeviceReferenceId'].includes(key)));
  const fields=(scope:string,entries:Record<string,string>)=><div className="typical-fields">{Object.entries(entries).map(([key,label])=><Form.Item key={key} name={['content',scope,key]} label={label} rules={scope==='device'&&['deviceType','dataCategory'].includes(key)?[{required:true,message:'Обязательное поле'}]:undefined}>
    {key==='dataCategory'?<Select aria-label={label} options={[{value:'kip',label:'КИП'},{value:'zra',label:'ЗРА'},{value:'unknown',label:'Без категории'}]}/>:['controlPoints','fittingsCount'].includes(key)?<InputNumber aria-label={label} min={0} max={1000000} precision={0}/>:<Input aria-label={label} allowClear maxLength={['description','note','operation','deviceDescription','completeness','environmentCharacteristics','signalPurpose','docLink'].includes(key)?5000:255}/>}
  </Form.Item>)}</div>;
  return <Modal open width={940} title={template?'Новая версия шаблона':'Новый шаблон устройства'} okText={template?'Сохранить новую версию':'Сохранить шаблон'} cancelText="Отмена" confirmLoading={busy} closable={!busy} maskClosable={false} onCancel={close} onOk={()=>form.submit()} className="typical-editor">
    <Typography.Paragraph type="secondary">Обозначения задаются при создании позиций. Новая версия применяется к устройствам отдельным действием после предпросмотра.</Typography.Paragraph>
    {(error||validation)&&<Alert type="error" showIcon message={error??validation}/>}
    <Form form={form} layout="vertical" disabled={busy} initialValues={{name:template?.name,description:template?.description,changeComment:null,content:version?.content??{device:{dataCategory:'kip'},signals:[],documents:[]}}} onValuesChange={()=>{setDirty(true);onDirty(true);}} onFinish={submit}>
      <Form.Item name="name" label="Название шаблона" rules={[{required:true,whitespace:true,message:'Введите название'}]}><Input aria-label="Название шаблона" maxLength={255}/></Form.Item>
      <Form.Item name="description" label="Описание шаблона"><Input.TextArea aria-label="Описание шаблона" maxLength={5000}/></Form.Item>
      <Form.Item name="changeComment" label="Комментарий версии"><Input aria-label="Комментарий версии" maxLength={2000}/></Form.Item>
      <Collapse defaultActiveKey={['general','parameters','signals']} items={[{key:'general',label:'Общие параметры',forceRender:true,children:fields('device',labels)},{key:'parameters',label:category==='kip'?'Параметры КИП':category==='zra'?'Параметры ЗРА':'Параметры',forceRender:true,children:category==='unknown'?<Typography.Text>Специальные параметры не применяются.</Typography.Text>:fields(category,category==='kip'?kipLabels:zraLabels)},{key:'signals',label:'Сигналы и количества',forceRender:true,children:<SignalSetFields name={['content','signals']} disabled={busy}/>},{key:'documents',label:'Документы набора',forceRender:true,children:<DocumentSetFields name={['content','documents']} projectId={projectId} disabled={busy}/>} ]}/>
    </Form>
  </Modal>;
}
