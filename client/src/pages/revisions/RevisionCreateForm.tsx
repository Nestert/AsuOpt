import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Form, Input, Modal, Pagination, Radio, Space, Typography } from 'antd';
import { createRevisionSchema } from '../../../../server/src/contracts/revisions';
import type { CreateRevisionInput } from './api';
import type { WorkspaceError } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { documentsApi, newRequestKey, type DocumentDto, type DocumentVersionDto } from '../documents/api';

type Scope = 'latest' | 'explicit' | 'none';
type Fields = { name: string; comment: string };
type Chosen = { documentName: string; version: DocumentVersionDto };
const limit = 12;

function VersionPicker({ project, selected, onChange }: { project: number; selected: Chosen[]; onChange: (_next: Chosen[]) => void }) {
  const [q, setQ] = useState(''), [page, setPage] = useState(1), [document, setDocument] = useState<DocumentDto>(), [versionPage, setVersionPage] = useState(1);
  const documents = useQuery({
    queryKey: ['project', project, 'revisions', 'document-picker', q, page],
    queryFn: ({ signal }) => documentsApi.list(project, { q, limit, offset: (page - 1) * limit }, signal),
  });
  const versions = useQuery({
    queryKey: ['project', project, 'revisions', 'version-picker', document?.id, versionPage],
    queryFn: ({ signal }) => documentsApi.versions(project, document!.id, { q: '', limit, offset: (versionPage - 1) * limit }, signal),
    enabled: Boolean(document),
  });
  const toggle = (version: DocumentVersionDto, checked: boolean) => {
    if (!document) return;
    onChange(checked ? [...selected, { version, documentName: document.name }] : selected.filter(item => item.version.id !== version.id));
  };
  return <div className="revision-picker">
    <div className="revision-picker-title"><Typography.Text strong>Выбрано версий: {selected.length}</Typography.Text>
      {selected.length > 0 && <details><summary>Проверить выбор</summary><ul className="revision-compact-list">{selected.map(({ documentName, version }) => <li key={version.id}><span>{documentName}, v{version.versionNumber}: {version.filename}</span><Button size="small" onClick={() => onChange(selected.filter(item => item.version.id !== version.id))}>Убрать</Button></li>)}</ul></details>}
    </div>
    <div className="revision-picker-columns">
      <section aria-label="Документы проекта">
        <Input.Search aria-label="Поиск документов для выпуска" placeholder="Название документа" enterButton="Найти" maxLength={255} onSearch={value => { setQ(value.trim()); setPage(1); setDocument(undefined); }} />
        {documents.isError ? <QueryError error={documents.error} retry={documents.refetch} /> : documents.isPending ? <Loading /> : documents.data.items.length === 0 ? <NoData description="Документы не найдены" /> : <>
          <ul className="revision-compact-list">{documents.data.items.map(doc => <li key={doc.id}><Button type={document?.id === doc.id ? 'primary' : 'default'} aria-pressed={document?.id === doc.id} aria-label={`Версии: ${doc.name}`} onClick={() => { setDocument(doc); setVersionPage(1); }}>{doc.name}</Button></li>)}</ul>
          <Pagination size="small" current={page} total={documents.data.total} pageSize={limit} showSizeChanger={false} hideOnSinglePage onChange={setPage} />
        </>}
      </section>
      <section aria-label="Версии выбранного документа">
        {!document ? <Typography.Text type="secondary">Выберите документ, чтобы увидеть его версии.</Typography.Text> : <>
          <Typography.Text strong className="revision-wrap">{document.name}</Typography.Text>
          {versions.isError ? <QueryError error={versions.error} retry={versions.refetch} /> : versions.isPending ? <Loading /> : versions.data.items.length === 0 ? <NoData description="У документа нет версий" /> : <>
            <ul className="revision-compact-list">{versions.data.items.map(version => {
              const checked = selected.some(item => item.version.id === version.id);
              return <li key={version.id}><Checkbox checked={checked} disabled={!checked && selected.length >= 1000} onChange={event => toggle(version, event.target.checked)}>Версия {version.versionNumber}: {version.filename}</Checkbox></li>;
            })}</ul>
            <Pagination size="small" current={versionPage} total={versions.data.total} pageSize={limit} showSizeChanger={false} hideOnSinglePage onChange={setVersionPage} />
          </>}
        </>}
      </section>
    </div>
  </div>;
}

export default function RevisionCreateForm({ project, locked, busy, error, onChange, onSave, onRetry, onCancel }: {
  project: number; locked: boolean; busy: boolean; error?: WorkspaceError; onChange: () => void;
  onSave: (_request: CreateRevisionInput) => void; onRetry: () => void; onCancel: () => void;
}) {
  const [form] = Form.useForm<Fields>();
  const [scope, setScope] = useState<Scope>('latest'), [chosen, setChosen] = useState<Chosen[]>([]), [scopeError, setScopeError] = useState(false);
  const finish = ({ name, comment }: Fields) => {
    if (locked || busy) return;
    if (scope === 'explicit' && chosen.length === 0) { setScopeError(true); return; }
    const result = createRevisionSchema.safeParse({ name, comment, requestKey: newRequestKey(), ...(scope === 'latest' ? {} : { versionIds: scope === 'none' ? [] : chosen.map(item => item.version.id) }) });
    if (!result.success) {
      const issues = result.error.issues.filter(issue => issue.path[0] === 'name' || issue.path[0] === 'comment');
      form.setFields(issues.map(issue => ({ name: issue.path[0] as keyof Fields, errors: [issue.message] })));
      return;
    }
    onSave(result.data);
  };
  return <Modal title="Создать выпуск" className="revision-create-modal" open width={840} onCancel={onCancel} maskClosable={false} closable={!busy} keyboard={!busy}
    footer={<Space><Button onClick={onCancel} disabled={busy}>Отмена</Button><Button type="primary" loading={busy} onClick={locked ? onRetry : form.submit}>{locked ? 'Проверить сохранение' : 'Сохранить выпуск'}</Button></Space>}>
    <p>Выпуск фиксирует устройства, сигналы и выбранные версии файлов. После сохранения изменить его нельзя.</p>
    {error && <Alert showIcon type="error" message={error.message} description={error.requestId && `Запрос: ${error.requestId}`} />}
    {locked && !busy && <Alert showIcon type="warning" message="Сохранение не подтверждено" description="Проверка отправит прежний запрос с тем же ключом." />}
    <Form form={form} layout="vertical" initialValues={{ name: '', comment: '' }} disabled={locked || busy} onFinish={finish} onValuesChange={onChange}>
      <Form.Item name="name" label="Название выпуска" rules={[{ required: true, whitespace: true, message: 'Укажите название выпуска' }]} validateStatus={error?.fieldErrors?.name ? 'error' : undefined} help={error?.fieldErrors?.name?.join(' ')}><Input maxLength={255} /></Form.Item>
      <Form.Item name="comment" label="Комментарий" validateStatus={error?.fieldErrors?.comment ? 'error' : undefined} help={error?.fieldErrors?.comment?.join(' ')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={10000} /></Form.Item>
    </Form>
    <fieldset className="revision-scope" disabled={locked || busy}>
      <legend>Документы выпуска</legend>
      <Radio.Group value={scope} onChange={event => { setScope(event.target.value); setScopeError(false); onChange(); }}>
        <Radio value="latest">Последние версии</Radio><Radio value="explicit">Выбрать версии</Radio><Radio value="none">Без документов</Radio>
      </Radio.Group>
      {scope === 'latest' && <Typography.Paragraph type="secondary">В выпуск попадёт последняя версия каждого документа на момент сохранения.</Typography.Paragraph>}
    </fieldset>
    {scope === 'explicit' && !locked && !busy && <VersionPicker project={project} selected={chosen} onChange={next => { setChosen(next); setScopeError(false); onChange(); }}/>}
    {scopeError && <Alert type="error" showIcon message="Выберите хотя бы одну версию или режим «Без документов»" />}
    {error?.fieldErrors?.versionIds && <Alert type="error" showIcon message={error.fieldErrors.versionIds.join(' ')} />}
  </Modal>;
}
