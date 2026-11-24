import { useRef, useState } from 'react';
import { Alert, App, Button, Card, Form, Input, InputNumber, Pagination, Select, Space, Tag, Typography } from 'antd';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmEngineeringParameterSchema, engineeringSubjectSchema,
  type ConfirmEngineeringParameter, type EngineeringParameterState, type EngineeringSubject,
} from '../../../../server/src/contracts/engineeringParameters';
import { supportedEngineeringUnits, type EngineeringUnit } from '../../../../server/src/contracts/engineeringQuantities';
import { useProject } from '../../contexts/ProjectContext';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { newRequestKey } from '../documents/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import ParameterComparison from './ParameterComparison';
import { engineeringParametersApi } from './api';
import { CandidateParameters, canConfirmCandidate, OriginalParameters, ParameterVersion, parameterStateLabel } from './ParameterValues';
import './engineeringParameters.css';

type Decision = ConfirmEngineeringParameter['decision'];
type Version = Pick<ConfirmEngineeringParameter, 'expectedRevision' | 'sourceToken'>;
type Fields = { min?: number; max?: number; unit?: EngineeringUnit; dn?: number | null; pn?: number | null; note?: string };
const label = { kip: 'КИП', zra: 'ЗРА', signal: 'Отдельный сигнал' };
const versionOf = (data: EngineeringParameterState): Version => ({ sourceToken: data.sourceToken, expectedRevision: data.record?.revision ?? 0 });
const historyLimit = 10;

function manualValues(data: EngineeringParameterState): Fields {
  const preview = data.preview, prior = data.state === 'stale' ? null : data.record?.value;
  if (prior?.kind === 'range') return { min: prior.min, max: prior.max, unit: prior.unit };
  if (prior?.kind === 'nominals') return { dn: prior.dn, pn: prior.pn };
  if (preview.kind === 'nominals') return {
    dn: preview.dn.status === 'candidate' ? preview.dn.value : null,
    pn: preview.pn.status === 'candidate' ? preview.pn.value : null,
  };
  return preview.status === 'candidate' ? { min: preview.value.min, max: preview.value.max, unit: preview.value.unit } : {};
}

function ParameterPage({ project, subject }: { project: number; subject: EngineeringSubject }) {
  const { currentProject } = useProject(), { message } = App.useApp();
  const location = useLocation();
  const mayWrite = currentProject?.status !== 'archived' && (currentProject?.role === 'owner' || currentProject?.role === 'editor');
  const base = [...projectKey(project), 'engineering-parameters'], key = [...base, 'object', subject], store = useQueryClient();
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => engineeringParametersApi.get(project, subject, signal) });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const history = useQuery({
    queryKey: [...base, 'history', subject, historyPage], enabled: historyOpen,
    queryFn: ({ signal }) => engineeringParametersApi.history(project, subject, historyLimit, (historyPage - 1) * historyLimit, signal),
  });
  const [form] = Form.useForm<Fields>();
  const [draft, setDraft] = useState<{ version: Version; fields: Fields }>();
  const [failure, setFailure] = useState<{ message: string; code?: string; uncertain: boolean }>();
  const pending = useRef<ConfirmEngineeringParameter | undefined>(undefined);
  const guard = useIoGuard('инженерных параметров');
  const save = useMutation({
    mutationFn: (input: ConfirmEngineeringParameter) => engineeringParametersApi.confirm(project, subject, input),
    onSuccess: (record, input) => {
      store.setQueryData<EngineeringParameterState>(key, data => data && (data.record?.revision ?? 0) <= record.revision
        ? { ...data, record, state: data.sourceToken === input.sourceToken ? 'confirmed' : 'stale' } : data);
      pending.current = undefined;
      guard.complete(() => { setDraft(undefined); setFailure(undefined); });
      void store.invalidateQueries({ queryKey: base });
      void message.success('Параметры подтверждены');
    },
    onError: error => {
      guard.end();
      const details = workspaceError(error);
      const uncertain = !(error as { response?: unknown }).response;
      setFailure({ message: uncertain ? 'Ответ не получен. Можно повторить тот же запрос.' : details.message, code: details.code, uncertain });
      if (details.fieldErrors) form.setFields(Object.entries(details.fieldErrors).map(([name, errors]) => ({
        name: name.split('.').at(-1) as keyof Fields, errors,
      })));
    },
  });

  const send = (input: ConfirmEngineeringParameter) => {
    if (guard.busy || !mayWrite) return;
    pending.current = input;
    setFailure(undefined);
    guard.begin();
    save.mutate(input);
  };
  const submit = (version: Version, decision: unknown) => {
    const parsed = confirmEngineeringParameterSchema.safeParse({ ...version, decision, requestKey: newRequestKey() });
    if (!parsed.success) {
      form.setFields(parsed.error.issues.map(issue => ({ name: String(issue.path.at(-1)) as keyof Fields, errors: [issue.message] })));
      setFailure({ message: parsed.error.issues[0]?.message ?? 'Проверьте параметры', uncertain: false });
      return;
    }
    const last = pending.current;
    send(last && last.sourceToken === version.sourceToken && last.expectedRevision === version.expectedRevision &&
      JSON.stringify(last.decision) === JSON.stringify(parsed.data.decision) ? last : parsed.data);
  };
  const refresh = () => guard.leave(() => {
    pending.current = undefined; setDraft(undefined); setFailure(undefined);
    void query.refetch();
  });
  const data = query.data;
  const staleForm = !!(draft && data && (draft.version.sourceToken !== data.sourceToken ||
    draft.version.expectedRevision !== (data.record?.revision ?? 0)));
  const refreshNeeded = failure?.code === 'ENGINEERING_SOURCE_CHANGED' || failure?.code === 'ENGINEERING_REVISION_CHANGED' || staleForm;
  const backSearch = typeof location.state?.backSearch === 'string' && location.state.backSearch.startsWith('?') ? location.state.backSearch : '';
  const back = `/projects/${project}/${subject.kind === 'signal' ? 'signal-instances' : 'devices'}/${subject.id}${backSearch}`;

  return <main className="page engineering-page">
    <header className="engineering-header">
      <div className="page-title"><Typography.Title level={3}>Инженерные параметры</Typography.Title>
        <div className="engineering-object"><Tag>{label[subject.kind]}</Tag>{data?.label && <Typography.Text strong>{data.label}</Typography.Text>}</div></div>
      <Space wrap><Link to={back}>{subject.kind === 'signal' ? 'К сигналу' : 'К устройству'}</Link>
        <Button loading={query.isRefetching} disabled={guard.busy} onClick={refresh}>Обновить данные</Button></Space>
    </header>
    {query.isPending ? <Loading /> : query.isError ? <QueryError error={query.error} retry={query.refetch} /> : data && <>
      <div className="engineering-grid">
        <Card size="small" title="Исходные данные"><OriginalParameters preview={data.preview} /></Card>
        <Card size="small" title="Предпросмотр"><CandidateParameters preview={data.preview} /></Card>
      </div>
      {failure && <Alert type="error" showIcon message={failure.message} />}
      {staleForm && <Alert type="warning" showIcon message="Данные изменились. Обновите предпросмотр перед сохранением." />}
      {data.record ? <Card size="small" title="Последнее решение"><ParameterVersion record={data.record} state={data.state} /></Card>
        : <div><Tag>{parameterStateLabel[data.state]}</Tag></div>}

      {mayWrite && !draft && <Space wrap>
        {canConfirmCandidate(data.preview) && (data.state !== 'confirmed' || data.record?.method !== 'candidate') &&
          <Button type="primary" disabled={guard.busy || refreshNeeded || failure?.uncertain}
            onClick={() => submit(versionOf(data), { method: 'candidate' } satisfies Decision)}>Подтвердить распознанное</Button>}
        <Button disabled={guard.busy || refreshNeeded || failure?.uncertain} onClick={() => {
          setFailure(undefined); setDraft({ version: versionOf(data), fields: manualValues(data) });
        }}>Ввести вручную</Button>
      </Space>}
      {mayWrite && draft && <Card size="small" title="Ручное подтверждение">
        <Form clearOnDestroy form={form} initialValues={draft.fields} layout="vertical" disabled={guard.busy} onValuesChange={() => guard.setDirty(true)}
          onFinish={(values: Fields) => {
            const { note, dn, pn, min, max, unit } = values;
            submit(draft.version, subject.kind === 'zra' ? { method: 'manual_nominals', dn: dn ?? null, pn: pn ?? null, note }
              : { method: 'manual_range', min, max, unit, note });
          }}>
          {subject.kind === 'zra' ? <div className="engineering-form-row">
            <Form.Item name="dn" label="DN"><InputNumber min={1} precision={0} /></Form.Item>
            <Form.Item name="pn" label="PN"><InputNumber min={1} precision={0} /></Form.Item>
          </div> : <div className="engineering-form-row">
            <Form.Item name="min" label="Нижняя граница" rules={[{ required: true }]}><InputNumber /></Form.Item>
            <Form.Item name="max" label="Верхняя граница" rules={[{ required: true }]}><InputNumber /></Form.Item>
            <Form.Item name="unit" label="Единица" rules={[{ required: true }]}><Select options={supportedEngineeringUnits.map(unit => ({ value: unit, label: unit }))} /></Form.Item>
          </div>}
          <Form.Item name="note" label="Обоснование" rules={[{ required: true, whitespace: true }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          <Space wrap><Button type="primary" htmlType="submit" disabled={refreshNeeded || !!failure?.uncertain} loading={guard.busy}>Сохранить решение</Button>
            <Button onClick={() => guard.leave(() => { pending.current = undefined; setFailure(undefined); setDraft(undefined); })}>Отмена</Button></Space>
        </Form>
      </Card>}
      {mayWrite && failure?.uncertain && <div><Button disabled={guard.busy} onClick={() => { if (pending.current) send(pending.current); }}>Повторить подтверждение</Button></div>}
      <ParameterComparison project={project} subject={subject} />
      <div><Button type="text" aria-expanded={historyOpen} onClick={() => { setHistoryOpen(!historyOpen); setHistoryPage(1); }}>История подтверждений</Button></div>
      {historyOpen && <Card size="small" title="История подтверждений">{history.isPending ? <Loading /> : history.isError
        ? <QueryError error={history.error} retry={history.refetch} /> : <>
          {history.data.items.length === 0 ? <Typography.Text type="secondary">Решений пока нет.</Typography.Text>
            : history.data.items.map(record => <ParameterVersion key={record.id} record={record} />)}
          {history.data.total > historyLimit && <Pagination current={historyPage} pageSize={historyLimit} total={history.data.total} showSizeChanger={false} onChange={setHistoryPage} />}
        </>}</Card>}
    </>}
  </main>;
}

export default function EngineeringParametersPage() {
  const { currentProjectId } = useProject(), { kind, subjectId } = useParams();
  const result = engineeringSubjectSchema.safeParse({ kind, id: subjectId });
  if (!result.success || currentProjectId === null) return <NoData description="Не удалось определить объект проекта" />;
  return <ParameterPage key={`${currentProjectId}:${result.data.kind}:${result.data.id}`} project={currentProjectId} subject={result.data} />;
}
