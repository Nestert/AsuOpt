import { useEffect, useRef, useState } from 'react';
import { Button, Card, Pagination, Tag, Typography } from 'antd';
import type { RevisionComparisonDto, RevisionSummaryDto } from './api';
import type { RevisionDeviceChange, RevisionValue } from '../../../../server/src/contracts/revisions';
import { NoData } from '../../workspace/QueryState';

const labels: Record<RevisionDeviceChange['kind'], { text: string; color: string }> = {
  added: { text: 'Добавлено', color: 'green' },
  removed: { text: 'Удалено', color: 'red' },
  renamed: { text: 'Переименовано', color: 'blue' },
  modified: { text: 'Изменено', color: 'gold' },
};
const fields: Record<string, string> = {
  deviceType: 'Тип устройства', description: 'Описание', parentSystem: 'Родительская система',
  systemCode: 'Система', plcType: 'Тип ПЛК', exVersion: 'Взрывозащита', equipmentCode: 'Код оборудования',
  lineNumber: 'Номер линии', cabinetName: 'Шкаф', parentDeviceReferenceId: 'Родительское устройство',
  dataCategory: 'Категория', signalCounts: 'Количество сигналов', kip: 'Параметры КИП', zra: 'Параметры ЗРА',
  assignments: 'Назначения сигналов', instances: 'Экземпляры сигналов',
};
const text = (value: RevisionValue | undefined) => value === undefined ? 'Поле отсутствует' : value === null ? 'Не задано'
  : value === '' ? 'Пустая строка' : typeof value === 'boolean' ? value ? 'Да' : 'Нет'
  : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);

export default function RevisionCompare({ comparison, base, target, baseCode, targetCode, onClose }: {
  comparison: RevisionComparisonDto; base: RevisionSummaryDto; target: RevisionSummaryDto; baseCode?: string; targetCode?: string; onClose: () => void;
}) {
  const [page, setPage] = useState(1), limit = 20;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <Card className="revision-section" title={<h4 className="revision-compare-title" tabIndex={-1} ref={heading}>Сравнение выпусков</h4>}
    extra={<Button onClick={onClose}>Закрыть сравнение</Button>}>
    <dl className="revision-compare-head">
      <div><dt>Было</dt><dd>{baseCode && `${baseCode} · `}№{base.number} · {base.name}</dd></div>
      <div><dt>Стало</dt><dd>{targetCode && `${targetCode} · `}№{target.number} · {target.name}</dd></div>
    </dl>
    {comparison.match === 'copyOrigin' && <p className="revision-meta">Устройства сопоставлены по происхождению при копировании.</p>}
    {comparison.devices.length === 0 ? <NoData description="Устройства в выпусках совпадают" /> : <>
      <Typography.Text type="secondary">Изменений устройств: {comparison.devices.length}</Typography.Text>
      <ul className="revision-changes">
        {comparison.devices.slice((page - 1) * limit, page * limit).map(item => <li key={`${item.kind}:${item.deviceId}`}>
          <div className="revision-change-line">
            <Tag color={labels[item.kind].color}>{labels[item.kind].text}</Tag>
            <span className="revision-wrap">{item.kind === 'renamed' ? <><del>{item.beforeDesignation}</del> → <strong>{item.afterDesignation}</strong></> : <strong>{item.afterDesignation ?? item.beforeDesignation}</strong>}</span>
          </div>
          {item.fields.length > 0 && <details>
            <summary>Изменения полей ({item.fields.length})</summary>
            <ul className="revision-field-list">{item.fields.map(field => <li key={field.field}>
              <strong>{fields[field.field] ?? field.field}</strong>
              <dl className="revision-field-values"><div><dt>Было</dt><dd>{text(field.before)}</dd></div><div><dt>Стало</dt><dd>{text(field.after)}</dd></div></dl>
            </li>)}</ul>
          </details>}
        </li>)}
      </ul>
      {comparison.devices.length > limit && <Pagination current={page} pageSize={limit} total={comparison.devices.length} showSizeChanger={false} onChange={setPage} />}
    </>}
  </Card>;
}
