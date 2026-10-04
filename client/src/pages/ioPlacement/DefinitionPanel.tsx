import { Alert, Button, Card, Input, Modal, Space, Table, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ioListSchema, controllerCreateSchema, type DefinitionDto, type DefinitionVersionDto } from '../../../../server/src/contracts/ioPlacement';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import { DefinitionContent } from './DefinitionContent';
import { DefinitionEditor } from './DefinitionEditor';
import { ioPage } from './editorHelpers';
import type { IoGuard } from './useIoGuard';
export function DefinitionPanel({ project, readonly, url, patch, guard }: { project: number; readonly: boolean; url: URLSearchParams; patch: (changes: Record<string, string | undefined>, resetPage?: boolean) => void; guard: IoGuard }) {
  const [error, setError] = useState<string>(), client = useQueryClient(), page = ioPage(url.get('libraryPage')), id = url.get('definitionId') ?? undefined, versionPage = ioPage(url.get('versionPage')), versionId = url.get('versionId') ?? undefined;
  const parsed = ioListSchema.safeParse({ q: url.get('libraryQ') ?? '', limit: 25, offset: (page - 1) * 25 }), params = parsed.success ? parsed.data : ioListSchema.parse({});
  const validId = !id || controllerCreateSchema.shape.cabinetId.safeParse(id).success, validVersion = !versionId || controllerCreateSchema.shape.cabinetId.safeParse(versionId).success;
  const list = useQuery({ queryKey: [...projectKey(project), 'io', 'definition-list', params], queryFn: ({ signal }) => api.list(project, 'definition', params, signal), enabled: parsed.success });
  const definition = useQuery({ queryKey: [...projectKey(project), 'io', 'definition', id], queryFn: ({ signal }) => api.get(project, 'definition', id!, signal), enabled: !!id && validId });
  const versions = useQuery({ queryKey: [...projectKey(project), 'io', 'versions', id, versionPage], queryFn: ({ signal }) => api.versions(project, id!, { q: '', limit: 25, offset: (versionPage - 1) * 25 }, signal), enabled: !!id && validId });
  const selectedId = versionId ?? definition.data?.latestVersionId;
  const selected = useQuery({ queryKey: [...projectKey(project), 'io', 'version', selectedId], queryFn: ({ signal }) => api.version(project, selectedId!, signal), enabled: !!selectedId && validVersion });
  const close = () => patch({ definitionId: undefined, versionId: undefined, versionPage: undefined, editDefinition: undefined, newDefinition: undefined });
  const archive = useMutation({ mutationFn: () => api.archiveDefinition(project, id!, { expectedUpdatedAt: definition.data!.updatedAt, archived: !definition.data!.archived }), onSuccess: async () => { setError(undefined); await client.invalidateQueries({ queryKey: projectKey(project) }); guard.complete(); }, onError: value => { guard.end(); setError(workspaceError(value).message); } });
  const editing = url.get('editDefinition') === '1', creating = url.get('newDefinition') === '1';
  const [editorBase, setEditorBase] = useState<{ definition: DefinitionDto; version: DefinitionVersionDto }>();
  useEffect(() => {
    if (!editing || !id) { setEditorBase(undefined); return; }
    setEditorBase(current => current?.definition.id === id ? current : definition.data && selected.data?.definitionId === id ? { definition: definition.data, version: selected.data } : undefined);
  }, [editing, id, definition.data, selected.data]);
  return <div className="io-stack"><Space wrap><Input.Search key={params.q} aria-label="Поиск каталога модулей" defaultValue={params.q} maxLength={255} allowClear placeholder="Имя определения" onSearch={q => patch({ libraryQ: q || undefined, libraryPage: undefined })} /><Button type="primary" disabled={readonly || guard.busy || guard.dirty} onClick={() => patch({ newDefinition: '1', definitionId: undefined, editDefinition: undefined })}>Создать определение модуля</Button></Space>
    {!parsed.success || !validId || !validVersion ? <Alert type="error" message="Некорректные параметры каталога в URL" /> : list.isError ? <QueryError error={list.error} retry={list.refetch} /> : <Table<DefinitionDto> rowKey="id" loading={list.isPending || list.isFetching} dataSource={list.data?.items ?? []} pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, showSizeChanger: false, onChange: page => patch({ libraryPage: String(page) }, false) }} columns={[
      { title: 'Название', render: (_, row) => <Button type="link" onClick={() => { setError(undefined); patch({ definitionId: row.id, versionId: undefined, versionPage: undefined, newDefinition: undefined, editDefinition: undefined }); }}>{row.name}</Button> }, { title: 'Версий', dataIndex: 'versionCount' }, { title: 'Установок', dataIndex: 'installations' }, { title: 'Статус', render: (_, row) => <Tag>{row.archived ? 'Архив каталога' : 'Доступно'}</Tag> },
    ]} />}
    {creating && !readonly ? <DefinitionEditor key="new" project={project} guard={guard} close={close} /> : id && validId && <Modal open title="Определение модуля" width={1000} className="io-editor" footer={null} maskClosable={false} onCancel={() => guard.leave(close)}>
      {definition.isError ? <QueryError error={definition.error} retry={definition.refetch} /> : !definition.data ? <Loading /> : <><Space wrap><Typography.Title level={5}>{definition.data.name}</Typography.Title><Tag>{definition.data.archived ? 'Архив каталога' : 'Доступно'}</Tag><Button disabled={readonly || guard.busy || guard.dirty || definition.data.archived || !selected.data || selected.data.definitionId !== id} onClick={() => patch({ editDefinition: '1' })}>Новая версия определения</Button><Button disabled={readonly || guard.busy || guard.dirty} onClick={() => { guard.begin(); archive.mutate(); }}>{definition.data.archived ? 'Вернуть в каталог' : 'Архивировать определение'}</Button><Button disabled={guard.busy} onClick={() => guard.leave(close)}>Закрыть</Button></Space>{error && <Alert type="error" message={error} />}
        <Card title="История версий">{versions.isError ? <QueryError error={versions.error} retry={versions.refetch} /> : <Table<DefinitionVersionDto> rowKey="id" size="small" loading={versions.isPending || versions.isFetching} dataSource={versions.data?.items ?? []} pagination={{ current: versionPage, pageSize: 25, total: versions.data?.total ?? 0, showSizeChanger: false, onChange: versionPage => patch({ versionPage: String(versionPage) }, false) }} columns={[{ title: 'Версия', render: (_, row) => <Button type="link" onClick={() => patch({ versionId: row.id })}>Версия {row.version}</Button> }, { title: 'Имя', render: (_, row) => row.content.name }, { title: 'Создано', render: (_, row) => new Date(row.createdAt).toLocaleString('ru-RU') }, { title: 'Автор (ID)', dataIndex: 'createdBy' }]} />}</Card>
        {selected.isError ? <QueryError error={selected.error} retry={selected.refetch} /> : !selected.data ? <Loading /> : selected.data.definitionId !== id ? <Alert type="error" message="Выбранная версия относится к другому определению" /> : <div className="spaced"><Typography.Title level={5}>Характеристики версии {selected.data.version}</Typography.Title><DefinitionContent content={selected.data.content} /></div>}
        {editing && editorBase?.definition.id === id && !readonly && !definition.data.archived && <DefinitionEditor key={editorBase.definition.id} project={project} definition={editorBase.definition} version={editorBase.version} guard={guard} close={() => patch({ editDefinition: undefined })} />}
      </>}
    </Modal>}
  </div>;
}
