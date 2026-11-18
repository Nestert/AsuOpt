import { useState } from 'react';
import { Button, Modal, Pagination, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { revisionsApi } from './api';

export default function RelatedReleasePicker({ project, onChoose, onClose }: {
  project: number; onChoose: (_projectId: number, _releaseId: string) => void; onClose: () => void;
}) {
  const [target, setTarget] = useState<number>(), [page, setPage] = useState(1), limit = 12;
  const related = useQuery({
    queryKey: ['project', project, 'revisions', 'related'],
    queryFn: ({ signal }) => revisionsApi.related(project, signal),
  });
  const releases = useQuery({
    queryKey: ['project', target, 'revisions', 'related-picker', page],
    queryFn: ({ signal }) => revisionsApi.list(target!, limit, (page - 1) * limit, signal),
    enabled: Boolean(target),
  });
  return <Modal title="Выпуск связанного проекта" open onCancel={onClose} footer={<Button onClick={onClose}>Отмена</Button>}>
    <p>Можно сравнить выпуски проектов, связь которых сервис сохранил при копировании.</p>
    {related.isError ? <QueryError error={related.error} retry={related.refetch} /> : related.isPending ? <Loading />
      : !related.data.length ? <NoData description="Нет связанных проектов с подтверждённым происхождением" /> :
        <Select aria-label="Связанный проект" className="full-width" placeholder="Выберите проект" showSearch optionFilterProp="label"
          value={target} onChange={value => { setTarget(value); setPage(1); }}
          options={related.data.map(item => ({ value: item.id, label: `${item.code} · ${item.name}` }))} />}
    {target && (releases.isError ? <QueryError error={releases.error} retry={releases.refetch} /> : releases.isPending ? <Loading />
      : releases.data.total === 0 ? <NoData description="В выбранном проекте нет выпусков" /> : <>
        <ul className="revision-compact-list">{releases.data.items.map(item => <li key={item.id}>
          <Button aria-label={`Сравнить с выпуском №${item.number}`} onClick={() => onChoose(target, item.id)}>№{item.number} · {item.name}</Button>
          <Typography.Text className="revision-meta">{item.author.name}</Typography.Text>
        </li>)}</ul>
        <Pagination current={page} total={releases.data.total} pageSize={limit} showSizeChanger={false} hideOnSinglePage onChange={setPage} />
      </>)}
  </Modal>;
}
