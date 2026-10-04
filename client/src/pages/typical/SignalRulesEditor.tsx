import { useState } from 'react';
import { Alert, App, Button, Checkbox, Collapse, Form, Input, Modal, Select, Typography } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { signalRulesSchema, type SignalRulePolicy, type SignalRule } from '../../../../server/src/contracts/signalRules';
import { engineeringFilterLabels } from '../../../../server/src/contracts/deviceFilters';
import { newRequestKey } from '../documents/api';
import { SignalSetFields } from './SetFields';
function Condition({ruleIndex,index}:{ruleIndex:number;index:number}){
  const form=Form.useFormInstance(),operator=Form.useWatch(['rules',ruleIndex,'conditions',index,'operator'],form)??'equals';
  return <>
    <Form.Item name={[index,'field']} label="Поле"><Select aria-label={'Поле правила '+(ruleIndex+1)+' условия '+(index+1)} showSearch optionFilterProp="label" options={Object.entries(engineeringFilterLabels).map(([value,label])=>({value,label}))}/></Form.Item>
    <Form.Item name={[index,'operator']} label="Условие"><Select aria-label={'Условие правила '+(ruleIndex+1)+' '+(index+1)} options={[{value:'equals',label:'Равно'},{value:'contains',label:'Содержит'},{value:'empty',label:'Не заполнено'}]} onChange={value=>{if(value==='empty')form.setFieldValue(['rules',ruleIndex,'conditions',index,'value'],undefined);}}/></Form.Item>
    <Form.Item name={[index,'value']} label="Значение" rules={operator==='empty'?undefined:[{required:true,whitespace:true,message:'Введите значение'}]}><Input aria-label={'Значение правила '+(ruleIndex+1)+' условия '+(index+1)} maxLength={255} disabled={operator==='empty'}/></Form.Item>
  </>;
}
export default function SignalRulesEditor({policy,busy,error,onSave,onClose,onDirty}:{policy:SignalRulePolicy;busy:boolean;error?:string;onSave:(rules:SignalRule[])=>void;onClose:()=>void;onDirty:(dirty:boolean)=>void}){
  const [form]=Form.useForm(),[dirty,setDirty]=useState(false),[validation,setValidation]=useState<string>(),{modal}=App.useApp();
  const close=()=>{if(busy)return;if(dirty)modal.confirm({title:'Отменить изменения правил?',okText:'Отменить изменения',cancelText:'Продолжить редактирование',onOk:()=>{onDirty(false);onClose();}});else onClose();};
  const submit=({rules}:{rules:SignalRule[]})=>{
    const normalized=rules.map(rule=>({...rule,conditions:rule.conditions.map(condition=>condition.operator==='empty'?{field:condition.field,operator:condition.operator}:condition)}));
    const parsed=signalRulesSchema.safeParse(normalized);
    if(!parsed.success){setValidation(parsed.error.issues.map(issue=>'Правило '+(Number(issue.path[0])+1)+': '+issue.message).join('; '));form.setFields(parsed.error.issues.map(issue=>({name:['rules',...issue.path.map(String)],errors:[issue.message]})));return;}
    setValidation(undefined);onSave(parsed.data);
  };
  return <Modal open width={1000} title="Правила назначения сигналов" okText="Сохранить профиль" cancelText="Отмена" confirmLoading={busy} closable={!busy} maskClosable={false} className="typical-editor" onCancel={close} onOk={()=>form.submit()}>
    <Typography.Paragraph>Все условия одного правила выполняются одновременно. Одинаковые количества объединяются; разные количества одного сигнала создают конфликт. Сохранение профиля не меняет назначения.</Typography.Paragraph>
    {(error||validation)&&<Alert type="error" showIcon message={error??validation}/>}
    <Form form={form} layout="vertical" disabled={busy} initialValues={{rules:policy.rules}} onValuesChange={()=>{setDirty(true);onDirty(true);}} onFinish={submit}>
      <Form.List name="rules">{(fields,{add,remove})=><>
        <Collapse defaultActiveKey={policy.rules.map((_,index)=>String(index))} items={fields.map((field,index)=>({key:String(field.key),label:'Правило '+(index+1),forceRender:true,children:<>
          <Form.Item name={[field.name,'id']} hidden><Input/></Form.Item>
          <Form.Item name={[field.name,'name']} label="Название правила" rules={[{required:true,whitespace:true,message:'Введите название'}]}><Input aria-label={'Название правила '+(index+1)} maxLength={255}/></Form.Item>
          <Form.Item name={[field.name,'enabled']} valuePropName="checked"><Checkbox>Правило включено</Checkbox></Form.Item>
          <Form.Item name={[field.name,'categories']} label="Категории устройств" rules={[{required:true,message:'Выберите категории'}]}><Select aria-label={'Категории правила '+(index+1)} mode="multiple" options={[{value:'kip',label:'КИП'},{value:'zra',label:'ЗРА'},{value:'unknown',label:'Без категории'}]}/></Form.Item>
          <Form.Item name={[field.name,'deviceTypes']} label="Типы устройств" extra="Пустой список означает любой тип выбранной категории."><Select aria-label={'Типы правила '+(index+1)} mode="tags" tokenSeparators={[';']}/></Form.Item>
          <Form.List name={[field.name,'conditions']}>{(conditions,operations)=><>{conditions.map(condition=><div className="typical-rule-condition" key={condition.key}><Condition ruleIndex={field.name} index={condition.name}/><Button aria-label={'Удалить условие правила '+(index+1)+' '+(condition.name+1)} icon={<DeleteOutlined/>} disabled={busy} onClick={()=>operations.remove(condition.name)}/></div>)}<Button disabled={busy||conditions.length>=20} onClick={()=>operations.add({field:'device.cabinetName',operator:'equals',value:''})}>Добавить условие правила</Button></>}</Form.List>
          <Typography.Title level={5}>Назначения</Typography.Title><SignalSetFields name={[field.name,'signals']} disabled={busy}/>
          <Button className="spaced" danger disabled={busy} onClick={()=>remove(field.name)}>Удалить правило {index+1}</Button>
        </>}))}/>
        <Button className="spaced" disabled={busy||fields.length>=100} onClick={()=>add({id:'rule_'+newRequestKey().replaceAll('-',''),name:'',enabled:true,categories:['kip'],deviceTypes:[],conditions:[],signals:[]})}>Добавить правило</Button>
      </>}</Form.List>
    </Form>
  </Modal>;
}
