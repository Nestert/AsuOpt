import { useDeferredValue, useState } from 'react';
import { Form, Select } from 'antd';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { ControlLoopReferences } from '../../../../server/src/contracts/controlLoops';
import { projectKey, workspaceApi } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { documentsApi } from '../documents/api';
import { signalInstancesApi } from '../signalInstances/api';

export type SignalOption = { value: string; label: string; io?: 'AI' | 'AO' | 'DI' | 'DO' };
type Option<T> = { value: T; label: string };

function options<T, O extends Option<T>>(original: O[], found: O[]): O[] {
  return [...new Map([...original, ...found].map(option => [option.value, option])).values()];
}

export function LoopPickers({ project, references, signals, setSignals, onDirty }: {
  project: number; references?: ControlLoopReferences; signals: SignalOption[]; setSignals: (options: SignalOption[]) => void; onDirty: () => void;
}) {
  const form = Form.useFormInstance();
  const [deviceSearch, setDeviceSearch] = useState('');
  const [signalSearch, setSignalSearch] = useState('');
  const [documentSearch, setDocumentSearch] = useState('');
  const [deviceOptions, setDeviceOptions] = useState(references?.devices.map(({ id, label }) => ({ value: id, label })) ?? []);
  const [doc, setDoc] = useState<Option<number> | undefined>(references?.source ? { value: references.source.documentId, label: references.source.label } : undefined);
  const deviceQ = useDeferredValue(deviceSearch.trim()), signalQ = useDeferredValue(signalSearch.trim());
  const documentQ = useDeferredValue(documentSearch.trim());
  const base = [...projectKey(project), 'control-loop-choices'];
  const devices = useQuery({ queryKey: [...base, 'device', deviceQ], queryFn: ({ signal }) => workspaceApi.list(project, { q: deviceQ, limit: 25, offset: 0 }, signal) });
  const instances = useQuery({ queryKey: [...base, 'signal', signalQ], queryFn: ({ signal }) => signalInstancesApi.list(project, { q: signalQ, limit: 25, offset: 0 }, signal) });
  const docs = useQuery({ queryKey: [...base, 'document', documentQ], queryFn: ({ signal }) => documentsApi.list(project, { q: documentQ, limit: 25, offset: 0 }, signal) });
  const versions = useInfiniteQuery({
    queryKey: [...base, 'versions', doc?.value], enabled: !!doc, initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => documentsApi.versions(project, doc!.value, { q: '', limit: 50, offset: pageParam }, signal),
    getNextPageParam: page => page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined,
  });
  const docOptions = options(doc ? [doc] : [], docs.data?.items.map(item => ({ value: item.id, label: item.name })) ?? []);
  const versionOptions = options(references?.source?.documentId === doc?.value && references?.source
    ? [{ value: references.source.id, label: 'Версия ' + references.source.number }] : [],
  versions.data?.pages.flatMap(page => page.items.map(item => ({
    value: item.id, label: `Версия ${item.versionNumber} · ${item.filename}`,
  }))) ?? []);

  return <>
    <div className="loop-edit-grid">
      <Form.Item name="deviceIds" label="Устройства контура"><Select mode="multiple" showSearch filterOption={false} allowClear
        placeholder="Поиск по обозначению" onSearch={setDeviceSearch} loading={devices.isFetching}
        options={options(deviceOptions, devices.data?.items.map(row => ({ value: row.id, label: row.posDesignation })) ?? [])}
        onChange={(_, chosen) => { if (Array.isArray(chosen)) setDeviceOptions(chosen); }} /></Form.Item>
      <Form.Item name="signalIds" label="Отдельные сигналы"><Select mode="multiple" showSearch filterOption={false} allowClear
        placeholder="Поиск отдельного сигнала" onSearch={setSignalSearch} loading={instances.isFetching}
        options={options(signals, instances.data?.items.map(row => ({
          value: row.id, label: row.name || `${row.designation} · ${row.definitionName}`, io: row.ioType,
        })) ?? [])}
        onChange={(_, chosen) => { if (Array.isArray(chosen)) setSignals(chosen); }} /></Form.Item>
      <Form.Item label="Документ проекта" htmlFor="loop-source-document">
        <Select id="loop-source-document" showSearch filterOption={false} allowClear options={docOptions}
          placeholder="При наличии" onSearch={setDocumentSearch} loading={docs.isFetching} value={doc?.value}
          onChange={value => {
            setDoc(docOptions.find(option => option.value === value));
            form.setFieldValue('documentVersionId', null);
            onDirty();
          }} />
      </Form.Item>
      <Form.Item name="documentVersionId" label="Версия документа">
        <Select allowClear disabled={!doc} loading={versions.isFetching} placeholder="Выберите версию"
          options={versionOptions}
          onPopupScroll={event => {
            const node = event.currentTarget;
            if (versions.hasNextPage && !versions.isFetching && node.scrollHeight - node.scrollTop - node.clientHeight < 60) void versions.fetchNextPage();
          }} />
      </Form.Item>
    </div>
    {[devices, instances, docs, versions].filter(query => query.isError).map((query, index) =>
      <QueryError key={index} error={query.error} retry={query.refetch} />)}
  </>;
}
