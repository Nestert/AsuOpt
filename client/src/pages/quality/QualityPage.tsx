import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, Drawer, Form, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined, SettingOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { useProject } from '../../contexts/ProjectContext';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import type { QualityIssue, QualityRule } from '../../../../server/src/contracts/quality';
import { qualityApi } from './api';
import QualityRulesEditor from './QualityRulesEditor';
import { saveDownload } from '../documents/api';
import './quality.css';

export default function QualityPage() {
  const { currentProjectId, currentProject } = useProject(), projectId = currentProjectId!;
  const archived = currentProject?.status === 'archived', readonly = archived || currentProject?.role === 'reader', client = useQueryClient(), navigate = useNavigate(), { message, modal } = App.useApp();
  const [url, setUrl] = useSearchParams(), page = Math.floor(Math.max(1, Math.min(1000000, Number(url.get('page')) || 1)));
  const severity = ['error', 'warning'].includes(url.get('severity') ?? '') ? url.get('severity')! : undefined, showExcluded = url.get('excluded') !== 'false';
  const runId = url.get('run'), params = { limit: 25, offset: (Math.floor(page) - 1) * 25, severity, showExcluded };
  const report = useQuery({ queryKey: [...projectKey(projectId), 'quality', params], queryFn: ({ signal }) => qualityApi.report(projectId, params, signal) });
  const policy = useQuery({ queryKey: [...projectKey(projectId), 'quality-policy'], queryFn: ({ signal }) => qualityApi.policy(projectId, signal) });
  const [historyPage, setHistoryPage] = useState(1);
  const history = useQuery({ queryKey: [...projectKey(projectId), 'quality-runs', historyPage], queryFn: ({ signal }) => qualityApi.runs(projectId, (historyPage - 1) * 10, signal) });
  const saved = useQuery({ queryKey: [...projectKey(projectId), 'quality-run', runId], queryFn: ({ signal }) => qualityApi.run(projectId, runId!, signal), enabled: !!runId });
  const [draftDirty,setDraftDirty]=useState(false);
  const [rulesOpen, setRulesOpen] = useState(false), [exclusion, setExclusion] = useState<QualityIssue>(), [failure, setFailure] = useState<string>(), [downloading, setDownloading] = useState(false);
  const [form] = Form.useForm<{ reason: string }>(), controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const refresh = async () => { await client.invalidateQueries({ queryKey: projectKey(projectId) }); };
  const change = (values: Record<string, string | undefined>) => { const next = new URLSearchParams(url); next.delete('page'); for (const [key, value] of Object.entries(values)) { if (value === undefined) next.delete(key); else next.set(key, value); } setUrl(next); };
  const savePolicy = useMutation({ mutationFn: (rules: QualityRule[]) => qualityApi.savePolicy(projectId, rules, policy.data!.updatedAt), onSuccess: async () => { setRulesOpen(false); setDraftDirty(false); setFailure(undefined); await refresh(); void message.success('Правила сохранены'); }, onError: error => setFailure(workspaceError(error).message) });
  const exclude = useMutation({ mutationFn: (reason: string) => qualityApi.exclude(projectId, exclusion!.deviceId, exclusion!.ruleId, reason), onSuccess: async () => { setExclusion(undefined); setDraftDirty(false); setFailure(undefined); form.resetFields(); await refresh(); }, onError: error => setFailure(workspaceError(error).message) });
  const unexclude = useMutation({ mutationFn: (issue: QualityIssue) => qualityApi.unexclude(projectId, issue.deviceId, issue.ruleId), onSuccess: refresh, onError: error => { void message.error(workspaceError(error).message); } });
  const saveRun = useMutation({ mutationFn: () => qualityApi.saveRun(projectId), onSuccess: async result => { await refresh(); change({ run: result.id }); }, onError: error => { void message.error(workspaceError(error).message); } });
  const download = async () => { controller.current = new AbortController(); setDownloading(true); try { const blob = await qualityApi.download(projectId, controller.current.signal); if (!controller.current.signal.aborted) saveDownload(blob, `quality-project-${projectId}.xlsx`); } catch (error) { if (!controller.current.signal.aborted) void message.error(workspaceError(error).message); } finally { setDownloading(false); } };
  const draftBusy=savePolicy.isPending||exclude.isPending;
  const blocker=useBlocker(({currentLocation,nextLocation})=>(draftDirty||draftBusy)&&(currentLocation.pathname!==nextLocation.pathname||currentLocation.search!==nextLocation.search));
  useEffect(()=>{
    if(blocker.state!=='blocked'||draftBusy)return;
    const dialog=modal.confirm({title:'Есть несохранённые изменения',content:'Перейти и потерять изменения проверки?',okText:'Перейти без сохранения',cancelText:'Остаться',onOk:()=>{setDraftDirty(false);blocker.proceed();},onCancel:()=>blocker.reset()});
    return()=>dialog.destroy();
  },[blocker,draftBusy,modal]);
  useEffect(()=>{const guard=(event:BeforeUnloadEvent)=>{if(draftDirty||draftBusy){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[draftDirty,draftBusy]);
  const columns = [
    { title: 'Обозначение', key: 'designation', width: 190, render: (_: unknown, issue: QualityIssue) => <Button type="link" className="position-link" onClick={() => { void navigate(`/projects/${projectId}/devices/${issue.deviceId}`); }}>{issue.designation}</Button> },
    { title: 'Проверка', dataIndex: 'ruleName', width: 240 },
    { title: 'Результат', key: 'result', width: 150, render: (_: unknown, issue: QualityIssue) => <Tag color={issue.excluded ? undefined : issue.severity === 'error' ? 'red' : 'orange'}>{issue.excluded ? 'Исключение' : issue.severity === 'error' ? 'Ошибка' : 'Предупреждение'}</Tag> },
    { title: 'Причина', key: 'message', width: 320, render: (_: unknown, issue: QualityIssue) => <><div>{issue.message}</div>{issue.exclusionReason && <Typography.Text type="secondary">Исключено: {issue.exclusionReason}</Typography.Text>}</> },
    { title: 'Действие', key: 'action', width: 180, render: (_: unknown, issue: QualityIssue) => <Button disabled={readonly || unexclude.isPending} onClick={() => { if (issue.excluded) unexclude.mutate(issue); else { form.resetFields(); setFailure(undefined); setExclusion(issue); } }}>{issue.excluded ? 'Вернуть проверку' : 'Указать исключение'}</Button> },
  ];
  return <div className="page quality-page">
    <div className="quality-heading"><div className="page-title"><Typography.Title level={3}>Качество проекта</Typography.Title><Typography.Text type="secondary">Проверки по выбранным инженерным правилам</Typography.Text></div><Space wrap><Button icon={<SettingOutlined aria-hidden />} disabled={readonly || !policy.data} onClick={() => { setFailure(undefined); setRulesOpen(true); }}>Правила</Button><Button icon={<DownloadOutlined aria-hidden />} loading={downloading} onClick={() => { void download(); }}>Отчёт XLSX</Button><Button disabled={readonly || !report.data} loading={saveRun.isPending} onClick={() => saveRun.mutate()}>Сохранить проверку</Button></Space></div>
    {archived && <Alert type="info" showIcon message="Архивный проект: проверка и выгрузка доступны без изменения данных." />}
    {policy.isError && <QueryError error={policy.error} retry={policy.refetch} />}
    {report.isError ? <QueryError error={report.error} retry={report.refetch} /> : report.isPending ? <Loading /> : <>
      <div className="quality-metrics">{[['Устройств', report.data.devices], ['Проверено устройств', report.data.checkedDevices], ['Ошибок', report.data.errors], ['Предупреждений', report.data.warnings], ['Исключений', report.data.exclusions]].map(([label, count]) => <Card key={label}><span className="eyebrow">{label}</span><strong className="metric">{count}</strong></Card>)}</div>
      <Alert type="info" showIcon message={report.data.enabledRules ? `Активных правил: ${report.data.enabledRules}. Проверено: ${new Date(report.data.checkedAt).toLocaleString('ru-RU')}` : 'Нет активных правил. Настройте проверки проекта.'} description="Отсутствие проблем относится только к включённым правилам и проверенным устройствам." />
      <Card><div className="quality-toolbar"><Select aria-label="Важность проблем" value={severity} allowClear placeholder="Ошибки и предупреждения" options={[{ value: 'error', label: 'Ошибки' }, { value: 'warning', label: 'Предупреждения' }]} onChange={value => change({ severity: value })} /><Checkbox checked={showExcluded} onChange={event => change({ excluded: event.target.checked ? undefined : 'false' })}>Показывать исключения</Checkbox><Button icon={<ReloadOutlined aria-hidden />} loading={report.isFetching} onClick={() => { void refresh(); }}>Проверить снова</Button></div>
        <Table<QualityIssue> rowKey={issue => `${issue.deviceId}:${issue.ruleId}`} columns={columns} dataSource={report.data.issues} loading={report.isFetching} scroll={{ x: 1080 }} pagination={{ current: page, pageSize: 25, total: report.data.total, showSizeChanger: false, onChange: next => change({ page: String(next) }) }} locale={{ emptyText: 'По выбранным условиям проблем нет' }} />
      </Card>
    </>}
    <Card title="Сохранённые проверки">{history.isError ? <QueryError error={history.error} retry={history.refetch} /> : <Table rowKey="id" loading={history.isPending} dataSource={history.data?.items ?? []} pagination={{ current: historyPage, pageSize: 10, total: history.data?.total ?? 0, showSizeChanger: false, onChange: setHistoryPage }} columns={[{ title: 'Дата', dataIndex: 'createdAt', render: value => new Date(value).toLocaleString('ru-RU') }, { title: 'Результат', render: (_, row) => <Button onClick={() => change({ run: row.id })}>Открыть сохранённую проверку</Button> }]} locale={{ emptyText: 'Сохранённых проверок пока нет' }} />}</Card>
    {rulesOpen && policy.data && <QualityRulesEditor policy={policy.data} busy={savePolicy.isPending} failure={failure} onDirtyChange={setDraftDirty} onSave={rules => savePolicy.mutate(rules)} onClose={() => setRulesOpen(false)} />}
    <Modal open={!!exclusion} title={`Исключение: ${exclusion?.designation ?? ''}`} okText="Сохранить исключение" cancelText="Отмена" confirmLoading={exclude.isPending} closable={!exclude.isPending} maskClosable={false} onCancel={() => { if (!exclude.isPending) { setExclusion(undefined); setDraftDirty(false); } }} onOk={() => form.submit()}>
      <Typography.Paragraph>{exclusion?.message}</Typography.Paragraph>{failure && <Alert type="error" message={failure} />}<Form form={form} layout="vertical" onValuesChange={()=>setDraftDirty(true)} onFinish={values => exclude.mutate(values.reason)}><Form.Item name="reason" label="Причина исключения" rules={[{ required: true, whitespace: true, message: 'Укажите причину' }]}><Input.TextArea aria-label="Причина исключения" maxLength={2000} disabled={exclude.isPending} /></Form.Item></Form>
    </Modal>
    <Drawer title="Сохранённая проверка" open={!!runId} width={Math.min(1000, window.innerWidth)} onClose={() => change({ run: undefined })}>
      {saved.isError ? <QueryError error={saved.error} retry={saved.refetch} /> : saved.isPending ? <Loading /> : <><Alert type={saved.data.stale ? 'warning' : 'success'} showIcon message={saved.data.stale ? 'Данные или правила изменились после этой проверки' : 'Проверка соответствует текущим данным'} /><Typography.Paragraph className="spaced">Проверено: {new Date(saved.data.report.checkedAt).toLocaleString('ru-RU')}. Ошибок: {saved.data.report.errors}, предупреждений: {saved.data.report.warnings}.</Typography.Paragraph><Table rowKey={(issue: QualityIssue) => `${issue.deviceId}:${issue.ruleId}`} dataSource={saved.data.report.issues} columns={columns.slice(0, 4)} scroll={{ x: 900 }} pagination={{ pageSize: 25 }} /></>}
    </Drawer>
  </div>;
}
