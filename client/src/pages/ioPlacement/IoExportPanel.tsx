import { Tag } from 'antd';
import { ioExportSchema,type IoExportPreview } from '../../../../server/src/contracts/ioPlacement';
import { DeviceScopeExport,deviceExportState,type DeviceScopeExportConfig,type DeviceScopeExportProps } from '../../components/DeviceScopeExport';
import { ioPlacementApi as api } from './api';
import { exportScopeSpec } from './scopedUrlState';
const config:DeviceScopeExportConfig<IoExportPreview>={
 prefix:'ioExport',namespace:'io',scopeSpec:exportScopeSpec,schema:ioExportSchema,
 title:'Экспорт распределения XLSX',noun:'распределения',fileLabel:'распределение',downloadLabel:'Скачать выбранное распределение XLSX',
 intro:'Область задаётся по устройствам. Фильтры таблицы каналов не меняют область файла. XLSX читает актуальные данные сервера при скачивании.',
 preview:(...args)=>api.exportPreview(...args),download:(...args)=>api.download(...args),
 summary:preview=><><Tag>Устройств: {preview.devices}</Tag><Tag>Подключений: {preview.connections}</Tag><Tag>Без физического канала: {preview.unassignedPhysical}</Tag><Tag>Без детализации: {preview.undetailed}</Tag></>,
 notice:mode=>({message:mode==='all'?'Весь проект: подключения, свободные каналы, слоты и резерв.':'Ограниченная область: сигналы выбранных устройств и характеристики их подключённых модулей.',description:mode==='all'?'Оборудование можно выгрузить и до добавления устройств.':'Общие свободные каналы, слоты и резерв доступны при экспорте всего проекта.'}),
};
export const ioExportState=(raw:URLSearchParams,project=0)=>deviceExportState(raw,project,config);
export function IoExportPanel(props:DeviceScopeExportProps){return <DeviceScopeExport {...props} config={config}/>;}
