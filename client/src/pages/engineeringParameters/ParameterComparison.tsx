import { useDeferredValue, useState } from 'react';
import { Alert, Button, Card, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { engineeringSubjectSchema, type EngineeringParameterComparison, type EngineeringSubject } from '../../../../server/src/contracts/engineeringParameters';
import { projectKey, workspaceApi } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { signalInstancesApi } from '../signalInstances/api';
import { engineeringParametersApi } from './api';
import { parameterStateLabel } from './ParameterValues';

const kindOptions = [
  { value: 'kip', label: 'Устройство КИП' }, { value: 'zra', label: 'Арматура' }, { value: 'signal', label: 'Отдельный сигнал' },
] as const;
const rangeLabels = {
  equal: 'Диапазоны совпадают', contains: 'Текущий диапазон включает второй', within: 'Текущий диапазон входит во второй',
  overlap: 'Диапазоны пересекаются', disjoint: 'Диапазоны не пересекаются',
};
const nominalLabels = { same: 'совпадает', different: 'различается', unknown: 'не задан' };

function ComparisonResult({ value }: { value: EngineeringParameterComparison }) {
  switch (value.status) {
    case 'unconfirmed':
      return <Alert type="info" showIcon message="Для сравнения подтвердите актуальные параметры обоих объектов"
        description={`Текущий объект — ${parameterStateLabel[value.leftState]}. Второй объект — ${parameterStateLabel[value.rightState]}.`} />;
    case 'incompatible': return <Alert type="warning" showIcon message="Величины несовместимы для численного сравнения" />;
    case 'nominals': return <Alert type="info" showIcon message={`DN ${nominalLabels[value.dn]}, PN ${nominalLabels[value.pn]}`} description="Сверены обозначения." />;
    case 'range': return <Alert type={value.relation === 'disjoint' ? 'warning' : 'info'} showIcon message={rangeLabels[value.relation]}
      description={`Числовая сверка в СИ, ${value.siUnit}.`} />;
  }
}

export default function ParameterComparison({ project, subject }: { project: number; subject: EngineeringSubject }) {
  const [params, setParams] = useSearchParams();
  const withKind = params.get('withKind');
  const kind = kindOptions.find(option => option.value === withKind)?.value ?? subject.kind;
  const open = withKind !== null;
  const parsed = engineeringSubjectSchema.safeParse({ kind, id: params.get('withId') });
  const right = parsed.success ? parsed.data : null;
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search.trim());
  const base = [...projectKey(project), 'engineering-parameters'];
  const targets = useQuery({
    queryKey: [...base, 'targets', kind, q], enabled: open,
    queryFn: async ({ signal }) => kind === 'signal'
      ? (await signalInstancesApi.list(project, { q, limit: 25, offset: 0 }, signal)).items.map(row => ({ value: row.id, label: row.name || `${row.designation} · ${row.definitionName}` }))
      : (await workspaceApi.list(project, { q, limit: 25, offset: 0, dataCategory: kind }, signal)).items.map(row => ({ value: String(row.id), label: row.posDesignation })),
  });
  const selected = useQuery({
    queryKey: [...base, 'object', right], enabled: open && !!right, queryFn: ({ signal }) => engineeringParametersApi.get(project, right!, signal),
  });
  const comparison = useQuery({
    queryKey: [...base, 'compare', subject, right], enabled: open && !!right, queryFn: ({ signal }) => engineeringParametersApi.compare(project, subject, right!, signal),
  });
  const selectTarget = (nextKind: EngineeringSubject['kind'] | null, nextId?: string) => {
    const next = new URLSearchParams(params);
    if (nextKind) next.set('withKind', nextKind); else next.delete('withKind');
    if (nextId) next.set('withId', nextId); else next.delete('withId');
    setParams(next, { replace: true });
  };
  const value = right ? String(right.id) : undefined;
  const options = targets.data ?? [];
  const selectedOption = value && selected.data && !options.some(option => option.value === value) ? [{ value, label: selected.data.label }] : [];

  if (!open) return <div><Button onClick={() => selectTarget(subject.kind)}>Сравнить с другим объектом</Button></div>;
  return <Card title="Сравнение параметров" extra={<Button type="text" onClick={() => { setSearch(''); selectTarget(null); }}>Закрыть</Button>}>
    <div className="engineering-picker">
      <div><Typography.Text>Тип второго объекта</Typography.Text><Select aria-label="Тип второго объекта" value={kind}
        options={[...kindOptions]} onChange={next => { setSearch(''); selectTarget(next); }} /></div>
      <div><Typography.Text>Второй объект</Typography.Text><Select aria-label="Второй объект" showSearch filterOption={false} allowClear
        placeholder="Поиск по обозначению" onSearch={setSearch} value={value} loading={targets.isFetching}
        options={[...options.filter(option => kind !== subject.kind || option.value !== String(subject.id)), ...selectedOption]}
        onChange={next => selectTarget(kind, next)} /></div>
    </div>
    {targets.isError && <QueryError error={targets.error} retry={targets.refetch} />}
    {right && <div className="engineering-comparison-result">{comparison.isPending ? <Loading /> : comparison.isError
      ? <QueryError error={comparison.error} retry={comparison.refetch} /> : <ComparisonResult value={comparison.data} />}</div>}
  </Card>;
}
