import { useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Space, Typography } from 'antd';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { moduleInstallPreviewSchema, type ModuleInstallInput, type ModuleInstallPreview } from '../../../../server/src/contracts/ioPlacement';
import { projectKey } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import { EntitySelect } from './EntitySelect';
import { DefinitionContent } from './DefinitionContent';
import { schemaErrors, serverFormErrors } from './editorHelpers';
import type { IoGuard } from './useIoGuard';
export function ModuleInstallEditor({ project, stationId, guard, close }: { project: number; stationId?: string; guard: IoGuard; close: () => void }) {
  const [form] = Form.useForm(), [error, setError] = useState<string>(), [plan, setPlan] = useState<{ input: ModuleInstallInput; preview: ModuleInstallPreview; key: string }>(), client = useQueryClient();
  const station = Form.useWatch('stationId', form) as string | undefined, definition = Form.useWatch('definitionId', form) as string | undefined, versionId = Form.useWatch('definitionVersionId', form) as string | undefined;
  const slots = useQuery({ queryKey: [...projectKey(project), 'io', 'slots', station], queryFn: ({ signal }) => api.slots(project, station!, signal), enabled: !!station });
  const versions = useInfiniteQuery({ queryKey: [...projectKey(project), 'io', 'install-versions', definition], initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => api.versions(project, definition!, { q: '', limit: 25, offset: pageParam }, signal), enabled: !!definition,
    getNextPageParam: page => page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined });
  const version = useQuery({ queryKey: [...projectKey(project), 'io', 'version', versionId], queryFn: ({ signal }) => api.version(project, versionId!, signal), enabled: !!versionId });
  const failure = (value: unknown) => { guard.end(); setError(serverFormErrors(form, value)); };
  const preview = useMutation({ mutationFn: (input: ModuleInstallInput) => api.installPreview(project, input), onSuccess: (result, input) => { setPlan({ input, preview: result, key: crypto.randomUUID() }); setError(undefined); guard.end(); }, onError: failure });
  const apply = useMutation({ mutationFn: () => api.install(project, { ...plan!.input, previewToken: plan!.preview.previewToken, requestKey: plan!.key }), onSuccess: async () => { await client.invalidateQueries({ queryKey: projectKey(project) }); guard.complete(close); }, onError: failure });
  return <Modal open title="Установить модуль" width={900} className="io-editor" footer={null} maskClosable={false} onCancel={() => guard.leave(close)}><Typography.Paragraph>Выберите станцию, версию каталога и явно отмеченные последовательные слоты. Сервер повторно проверит занятость и семейства при применении.</Typography.Paragraph>{error && <Alert type="error" showIcon message={error} />}
    <Form form={form} layout="vertical" disabled={guard.busy} initialValues={{ stationId, name: '', slotIds: [] }} onValuesChange={changes => {
      guard.setDirty(true); setPlan(undefined); setError(undefined); if ('stationId' in changes) form.setFieldValue('slotIds', []); if ('definitionId' in changes) form.setFieldValue('definitionVersionId', undefined);
    }} onFinish={values => {
      const result = moduleInstallPreviewSchema.safeParse({ name: values.name, definitionVersionId: values.definitionVersionId, slotIds: values.slotIds });
      if (!result.success) { schemaErrors(form, result.error); setError(result.error.issues[0]?.message ?? 'Проверьте параметры установки'); return; }
      if (version.data?.definitionId !== definition) { setError('Выбранная версия не относится к этому определению'); return; }
      guard.begin(); preview.mutate(result.data);
    }}><Form.Item name="name" label="Имя установки" rules={[{ required: true }]}><Input maxLength={255} /></Form.Item><div className="io-fields"><Form.Item name="stationId" label="Станция установки" rules={[{ required: true }]}><EntitySelect project={project} kind="station" label="Станция установки" disabled={guard.busy} /></Form.Item><Form.Item name="definitionId" label="Определение из каталога" rules={[{ required: true }]}><EntitySelect project={project} kind="definition" label="Определение из каталога" disabled={guard.busy} /></Form.Item></div>
      <Form.Item name="definitionVersionId" label="Версия для установки" rules={[{ required: true }]}><Select aria-label="Версия для установки" disabled={!definition || guard.busy} loading={versions.isFetching} options={versions.data?.pages.flatMap(page => page.items).map(row => ({ value: row.id, label: 'Версия ' + row.version + ' · ' + row.content.name }))} dropdownRender={menu => <>{menu}{versions.hasNextPage && <Button type="link" loading={versions.isFetchingNextPage} onMouseDown={event => event.preventDefault()} onClick={() => { void versions.fetchNextPage(); }}>Ещё версии</Button>}</>} /></Form.Item>{versions.isError && <QueryError error={versions.error} retry={versions.refetch} />}
      <Form.Item name="slotIds" label="Явные слоты установки" rules={[{ required: true, message: 'Выберите слоты' }]}><Select aria-label="Явные слоты установки" mode="multiple" disabled={!station || guard.busy} loading={slots.isFetching} options={slots.data?.items.map(row => ({ value: row.id, disabled: !!row.moduleId, label: row.label + ' · порядок ' + row.ordinal + (row.moduleId ? ' · Занят' : '') + (row.acceptedFamilies === null ? ' · Семейства неизвестны' : ' · ' + (row.acceptedFamilies.join(', ') || 'Ни одно семейство')) }))} /></Form.Item>{slots.isError && <QueryError error={slots.error} retry={slots.refetch} />}
      <Space><Button aria-label="Проверить установку" htmlType="submit" loading={preview.isPending} disabled={guard.busy || version.isPending || version.isError}>Проверить установку</Button><Button disabled={guard.busy} onClick={() => guard.leave(close)}>Отмена</Button></Space>
    </Form>
    {version.isError && <QueryError error={version.error} retry={version.refetch} />}{version.data && version.data.definitionId === definition && <div className="spaced"><Typography.Title level={5}>Выбранная версия {version.data.version}</Typography.Title><DefinitionContent content={version.data.content} /></div>}
    {plan && <div className="io-preview"><Alert type="info" showIcon message={'Установка «' + plan.preview.name + '»'} description={'Слоты: ' + plan.preview.slotLabels.join(', ') + '. Каналов: ' + plan.preview.channels + '. Состав версии сохранится независимо от каталога.'} /><Button className="spaced" aria-label="Установить по предпросмотру" type="primary" disabled={guard.busy} loading={apply.isPending} onClick={() => { guard.begin(); apply.mutate(); }}>Установить по предпросмотру</Button></div>}
  </Modal>;
}
