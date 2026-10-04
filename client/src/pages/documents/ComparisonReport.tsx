import { useState } from 'react';
import { Alert, Card, Select, Space, Tag, Typography } from 'antd';
import { comparisonReportSchema } from '../../../../server/src/contracts/documents';
import './documents.css';
interface Report { status: string; reportJson?: unknown; reportText?: string|null; warnings?: unknown; job?: {id:string;status:string}|null }
const statuses:Record<string,{label:string;color:string}>={CANCELLED:{label:'Отменено',color:'default'},DONE:{label:'Полное сравнение текста',color:'success'},PARTIAL:{label:'Частичное сравнение',color:'warning'},UNAVAILABLE:{label:'Сравнение недоступно',color:'default'},FAILED:{label:'Ошибка сравнения',color:'error'},PENDING:{label:'В очереди',color:'default'},RUNNING:{label:'Выполняется',color:'processing'}};
export default function ComparisonReport({report}:{report:Report}) {
  const [selected,setSelected]=useState(1),parsed=comparisonReportSchema.safeParse(report.reportJson);
  const detail=parsed.success?parsed.data:undefined;
  const page=detail?.diffs.find(item=>item.page===selected)??detail?.diffs[0];
  const warnings=Array.isArray(report.warnings)?report.warnings.filter((value):value is string=>typeof value==='string'):typeof report.warnings==='string'?[report.warnings]:[];
  const status=report.status==='DONE'&&!detail?{label:'Сохранённый отчёт',color:'default'}:statuses[report.status]??{label:report.status,color:'default'},terminal=['DONE','PARTIAL','UNAVAILABLE'].includes(report.status);
  return <Space direction="vertical" className="comparison-report">
    <Tag color={status.color}>{status.label}</Tag>
    {warnings.length>0&&<Alert type="warning" showIcon message="Предупреждения" description={<ul>{warnings.map((value,index)=><li key={index}>{value}</li>)}</ul>}/>}
    {['PENDING','RUNNING'].includes(report.status)&&<Alert type="info" message="Сравнение выполняется. Результат появится после обработки файлов."/>}
    {report.status==='CANCELLED'&&<Alert type="info" message="Сравнение отменено. Результат этой попытки не опубликован."/>}
    {report.job?.status==='cancel_requested'&&<Alert type="warning" message="Отмена запрошена. Текущий этап ещё может выполняться."/>}
    {report.status==='FAILED'&&<Alert type="error" message="Отчёт не удалось сформировать. Проверьте причину ошибки."/>}
    {report.status==='UNAVAILABLE'&&<Alert type="warning" message="Изменения текста нельзя достоверно определить. OCR не выполнялся."/>}
    {terminal&&detail&&<>
      <Typography.Text type="secondary">Полностью сравнено страниц: {detail.comparedPages} из {detail.pageCount}. Частично извлечено: {detail.partialPages}. Изменения среди полностью сравнимых: {detail.changedPages}.</Typography.Text>
      {page&&<><Space wrap><Typography.Text>Страница</Typography.Text><Select aria-label="Страница сравнения" value={page.page} onChange={setSelected} options={detail.diffs.map(item=>({value:item.page,label:`${item.page} · ${item.changed===null?'неполное извлечение':item.changed?'изменена':'без изменений текста'}`}))}/></Space>
        {page.changed===null&&<Alert type="warning" message="Текст этой страницы извлечён не полностью. Ниже показана только доступная часть."/>}
        {page.reordered&&<Alert type="info" message="Изменён порядок строк."/>}
        <div className="comparison-pages"><Card size="small" title="Базовая версия"><pre>{page.baseText||'Нет извлечённого текста'}</pre></Card><Card size="small" title="Новая версия"><pre>{page.targetText||'Нет извлечённого текста'}</pre></Card></div>
        {page.changed!==null&&(page.added.length>0||page.removed.length>0)&&<div className="comparison-pages"><Card size="small" title="Удалённые строки"><pre>{page.removed.join('\n')||'—'}</pre></Card><Card size="small" title="Добавленные строки"><pre>{page.added.join('\n')||'—'}</pre></Card></div>}
      </>}
    </>}
    {terminal&&!detail&&<><Alert type="warning" message="Сохранённый отчёт создан до проверки полноты извлечения. Статус не подтверждает, что весь текст PDF был сравнен."/>{report.reportText&&<pre className="legacy-comparison-text">{report.reportText}</pre>}</>}
  </Space>;
}
