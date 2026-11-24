import type { ReactNode } from 'react';
import { Tag } from 'antd';
import type { EngineeringParameterPreview, EngineeringParameterRevision, EngineeringParameterState, EngineeringParameterValue } from '../../../../server/src/contracts/engineeringParameters';

export const parameterStateLabel = {
  not_confirmed: 'Не подтверждено', confirmed: 'Подтверждено', stale: 'Источник изменился', needs_review: 'Требует проверки в копии',
};
const failures = {
  missing_range: 'Диапазон отсутствует',
  ambiguous_range: 'Диапазон неоднозначен',
  incomplete_range: 'Заполнена одна граница',
  source_conflict: 'Текст и числовые границы расходятся',
  invalid_range: 'Границы вне допустимых значений',
  unknown_unit: 'Единица требует проверки',
};
const nominalFailures = { missing: 'Поле пустое', unqualified: 'Одиночное число в исходном поле', ambiguous: 'Обозначение неоднозначно' };
const methodLabel = { candidate: 'Подтверждено из предпросмотра', manual: 'Введено инженером', copied: 'Перенесено из копии' };
const numbers = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 12 });
const numberText = (number: number) => numbers.format(number);
const original = (text: string | null) => text === null || text === '' ? '—' : text;

export function ParameterRows({ entries }: { entries: Array<[string, ReactNode]> }) {
  return <dl className="engineering-rows">{entries.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ParameterValue({ value }: { value: EngineeringParameterValue }) {
  if (value.kind === 'nominals') return <ParameterRows entries={[
    ['DN', value.dn === null ? '—' : `DN ${value.dn}`],
    ['PN', value.pn === null ? '—' : `PN ${value.pn}`],
  ]} />;
  return <ParameterRows entries={[
    ['Диапазон', `${numberText(value.min)} … ${numberText(value.max)} ${value.unit}`],
    ['В СИ', `${numberText(value.siMin)} … ${numberText(value.siMax)} ${value.siUnit}`],
  ]} />;
}

export function OriginalParameters({ preview }: { preview: EngineeringParameterPreview }) {
  if (preview.kind === 'nominals') return <ParameterRows entries={[
    ['Поле диаметра', original(preview.source.dnText)], ['Поле давления', original(preview.source.pnText)],
  ]} />;
  const { rangeText, unitText, numericMin, numericMax } = preview.source;
  const entries: Array<[string, ReactNode]> = [['Текст диапазона', original(rangeText)], ['Исходная единица', original(unitText)]];
  if (numericMin !== null || numericMax !== null) entries.push(['Введённые границы', `${numericMin ?? '—'} … ${numericMax ?? '—'}`]);
  return <ParameterRows entries={entries} />;
}

export function CandidateParameters({ preview }: { preview: EngineeringParameterPreview }) {
  if (preview.kind === 'nominals') return <ParameterRows entries={[
    ['Обозначение DN', preview.dn.status === 'candidate' ? `DN ${preview.dn.value}` : nominalFailures[preview.dn.status]],
    ['Обозначение PN', preview.pn.status === 'candidate' ? `PN ${preview.pn.value}` : nominalFailures[preview.pn.status]],
  ]} />;
  return preview.status === 'candidate' ? <ParameterValue value={{ ...preview.value, kind: 'range' }} />
    : <p className="engineering-source-warning">{failures[preview.status]}</p>;
}

export function ParameterVersion({ record, state }: { record: EngineeringParameterRevision; state?: EngineeringParameterState['state'] }) {
  const date = new Date(record.recordedAt);
  const dateLabel = Number.isFinite(date.getTime()) ? date.toLocaleString('ru-RU') : record.recordedAt;
  return <div className="engineering-version">
    <div className="engineering-heading"><strong>Версия {record.revision}</strong>{state && <Tag color={state === 'confirmed' ? 'success' : 'warning'}>{parameterStateLabel[state]}</Tag>}</div>
    <ParameterValue value={record.value} />
    {(!state || state === 'stale') && (record.source.kind === 'nominals'
      ? <ParameterRows entries={[[ 'Исходный DN', original(record.source.dnText) ], [ 'Исходный PN', original(record.source.pnText) ]]} />
      : <ParameterRows entries={[
        ['Исходный диапазон', original(record.source.rangeText)], ['Исходная единица', original(record.source.unitText)],
        ...(record.source.numericMin !== null || record.source.numericMax !== null
          ? [['Исходные границы', `${record.source.numericMin ?? '—'} … ${record.source.numericMax ?? '—'}`] as [string, string]] : []),
      ]} />)}
    <ParameterRows entries={[
      ['Источник решения', methodLabel[record.method]], ['Пользователь', `№ ${record.actorId}`], ['Дата', dateLabel],
      ...(record.note ? [['Обоснование', record.note] as [string, string]] : []),
    ]} />
  </div>;
}

export function canConfirmCandidate(preview: EngineeringParameterPreview) {
  if (preview.kind === 'range') return preview.status === 'candidate';
  const fields = [preview.dn.status, preview.pn.status];
  return fields.includes('candidate') && fields.every(status => status === 'candidate' || status === 'missing');
}
