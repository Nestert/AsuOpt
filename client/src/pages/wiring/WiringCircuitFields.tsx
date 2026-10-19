import { Form,Input,Select,Typography } from 'antd';
import { circuitKindLabels } from '../../../../server/src/contracts/wiring';
import type { WireRow } from './api';
import { WiringMembers,type ReferenceStatus } from './WiringReference';
function MembershipDiff({label,before,after}:{label:string;before:string[];after:string[]}){
 const added=after.filter(id=>!before.includes(id)),removed=before.filter(id=>!after.includes(id));
 return <div><Typography.Text>Добавлено {label}: {added.length}</Typography.Text>{added.length>0&&<details><summary>Показать добавленные связи</summary><ul>{added.map(id=><li className="wire-value" key={id}>{id}</li>)}</ul></details>}<br/><Typography.Text>Удалено {label}: {removed.length}</Typography.Text>{removed.length>0&&<details><summary>Показать удалённые связи</summary><ul>{removed.map(id=><li className="wire-value" key={id}>{id}</li>)}</ul></details>}</div>;
}
export function WiringCircuitFields({project,snapshot,onStatus}:{project:number;snapshot?:WireRow;onStatus:ReferenceStatus}){
 const instances=Form.useWatch('instanceIds') as string[]|undefined,connections=Form.useWatch('connectionIds') as string[]|undefined,known=snapshot&&'instanceIds' in snapshot?snapshot:undefined;
 return <>
 <Form.Item name="label" label="Обозначение цепи" rules={[{required:true,whitespace:true,message:'Введите обозначение цепи'}]}><Input aria-label="Обозначение цепи" maxLength={255}/></Form.Item>
 <Form.Item name="kind" label="Назначение цепи" rules={[{required:true,message:'Выберите назначение цепи'}]}><Select aria-label="Назначение цепи" placeholder="Выберите назначение цепи" options={Object.entries(circuitKindLabels).map(([value,label])=>({value,label}))}/></Form.Item>
 <Form.Item name="instanceIds" label="Отдельные сигналы цепи" rules={[{type:'array',max:500,message:'Допустимо не более 500 отдельных сигналов'}]} extra="До 500 реальных экземпляров. Выбор сохраняется при поиске и смене страницы."><WiringMembers project={project} kind="instance" field="instanceIds" label="Отдельные сигналы цепи" onStatus={onStatus}/></Form.Item>
 <Form.Item name="connectionIds" label="Соединения цепи" rules={[{type:'array',max:500,message:'Допустимо не более 500 соединений'}]} extra="До 500 физических соединений. Совместное использование проверяет сервер."><WiringMembers project={project} kind="connection" field="connectionIds" label="Соединения цепи" onStatus={onStatus}/></Form.Item>
 <div aria-label="Изменения состава цепи" className="wire-stack"><MembershipDiff label="сигналов" before={known?.instanceIds??[]} after={instances??[]}/><MembershipDiff label="соединений" before={known?.connectionIds??[]} after={connections??[]}/></div>
 </>;
}
