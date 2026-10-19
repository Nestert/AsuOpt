import { Tag } from 'antd';
import { wiringExportSchema,type WiringExportPreview } from '../../../../server/src/contracts/wiring';
import { DeviceScopeExport,deviceExportState,type DeviceScopeExportConfig,type DeviceScopeExportProps } from '../../components/DeviceScopeExport';
import type { ScopeSpec } from '../ioPlacement/scopedUrlState';
import { wiringApi as api } from './api';
export const wiringExportScopeSpec:ScopeSpec={token:'wireExportScope',kind:'wiring-export',keys:['wireExportMode','wireExportFilter','wireExportIds']};
const config:DeviceScopeExportConfig<WiringExportPreview>={
 prefix:'wireExport',namespace:'wiring',scopeSpec:wiringExportScopeSpec,schema:wiringExportSchema,strictAddress:true,
 title:'Экспорт проводки XLSX',noun:'проводки',fileLabel:'проводку',downloadLabel:'Скачать выбранную проводку XLSX',
 intro:'Область задаётся по устройствам. Поиск и фильтры реестра проводки не меняют область файла. XLSX читает актуальные данные сервера при скачивании.',
 preview:(...args)=>api.exportPreview(...args),download:(...args)=>api.download(...args),
 summary:preview=><><Tag>Устройств: {preview.devices}</Tag><Tag>Кабелей: {preview.cables}</Tag><Tag>Проводников: {preview.cores}</Tag><Tag>Клеммников: {preview.strips}</Tag><Tag>Точек: {preview.points}</Tag><Tag>Соединений: {preview.connections}</Tag><Tag>Цепей: {preview.circuits}</Tag><Tag>Незавершённых соединений: {preview.incompleteConnections}</Tag><Tag>Общих соединений: {preview.sharedConnections}</Tag></>,
 notice:mode=>({message:mode==='all'?'Весь проект: физическая проводка, свободные объекты и все цепи.':'Ограниченная область: выбранные устройства, связанные цепи и их физическая проводка.',description:mode==='all'?'Проводку можно выгрузить и до добавления устройств.':'Цепи включаются целиком с общими соединениями, контекстом других устройств и неизвестными концами. Длина общего кабеля учитывается один раз.'}),
};
export const wiringExportState=(raw:URLSearchParams,project:number)=>deviceExportState(raw,project,config);
export function WiringExportPanel(props:DeviceScopeExportProps){return <DeviceScopeExport {...props} config={config}/>;}
