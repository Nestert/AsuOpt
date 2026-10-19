import { Descriptions } from 'antd';
import { circuitKindLabels,conductorKindLabels,pointKindLabels,type WiringEntityKind } from '../../../../server/src/contracts/wiring';
import { connectionKindLabels } from './WiringConnectionFields';
const labels:Record<string,string>={label:'Обозначение',manufacturer:'Производитель',article:'Артикул',description:'Описание',lengthM:'Длина, м',lengthSource:'Источник длины',kind:'Вид / назначение',color:'Цвет',sectionMm2:'Сечение, мм²',cabinetId:'Шкаф',location:'Расположение',deviceId:'Устройство',channelId:'Канал',stripId:'Клеммник',coreId:'Проводник',fromPointId:'Начальная точка',toPointId:'Конечная точка',sharing:'Использование соединения',instanceIds:'Отдельные сигналы цепи',connectionIds:'Соединения цепи'};
function content(kind:WiringEntityKind,key:string,value:unknown){
 if(value===null)return 'Не задано';
 if(Array.isArray(value))return value.length?<details><summary>Всего связей: {value.length}</summary><ul>{value.map(id=><li key={String(id)} className="wire-value">{String(id)}</li>)}</ul></details>:'Нет связей';
 if(key==='kind'){const choices:Record<string,string>=kind==='point'?pointKindLabels:kind==='circuit'?circuitKindLabels:kind==='connection'?connectionKindLabels:conductorKindLabels;return choices[String(value)]??String(value);}
 if(key==='sharing'&&value&&typeof value==='object'&&'kind' in value)return value.kind==='exclusive'?'Одна цепь':'reason' in value?String(value.reason):'Причина не указана';
 return String(value);
}
export function WiringRequestSummary({kind,summary}:{kind:WiringEntityKind;summary:object}){
 return <Descriptions column={1} size="small" items={Object.entries(summary).map(([key,value])=>({key,label:labels[key]??key,children:<div className="wire-value">{content(kind,key,value)}</div>}))}/>;
}
