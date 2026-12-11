import { useState } from 'react';
import { Alert, App, Button, Drawer, Empty, Form, Input, Modal, Select, Spin, Table, Tag } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useProject } from '../contexts/ProjectContext';
import { apiClient } from '../services/api';
import { useUrl, useDraft } from './location';
import { base, download, Props, useProjectData } from './pilot';

type Finding = {
  name?: string;
  documentId?: number;
  versionId?: number;
  deviceId?: number;
  page?: number;
  action?: string;
  due?: string;
  message?: string;
  overdue?: boolean;
};
type Check = {
  items: Finding[];
  total: number;
  token: string;
  number: number;
  devices: number;
  documents: number;
  signals: number;
  withoutNorm?: number;
};
type Issue = {
  number: number;
  author: string;
  created: string;
  sha256: string;
  comment: string;
  bytes: number;
};
type Difference = { action: string; field: string; before: string; after: string };
function problem(e: unknown) {
  return (
    (e as { response?: { data?: { message: string } } }).response?.data?.message ||
    'Не удалось выполнить операцию'
  );
}
function Retry({ retry }: { retry: () => void }) {
  return (
    <Alert
      type="error"
      message="Не удалось загрузить данные"
      action={<Button onClick={retry}>Повторить</Button>}
    />
  );
}
export function Checks({ project, tasks, navigation }: { tasks: boolean; navigation?: React.ReactNode } & Props) {
  const { change } = useUrl();
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const query = useProjectData<Check>(project, tasks ? 'tasks' : 'quality', tasks ? { today } : {});
  const [filter, setFilter] = useState('all');
  const [text, setText] = useState('');
  const data = query.data;
  const rows = data?.items.filter(
    (r) =>
      (filter === 'all' ||
        (filter === 'overdue' && r.overdue) ||
        (filter === 'devices' && r.deviceId) ||
        (filter === 'docs' && r.documentId) ||
        r.action === filter) &&
      [r.name, r.message, r.action].join(' ').toLowerCase().includes(text.toLowerCase()),
  );
  const open = (r: Finding) =>
    r.deviceId
      ? change({ section: 'devices', device: r.deviceId })
      : r.documentId
        ? change({
            section: 'documents',
            doc: r.documentId,
            version: r.versionId || null,
            sheet: r.page || null,
            remarks: null,
          })
        : change({ section: r.message?.includes('реестр') ? 'devices' : 'documents' });
  return (
    <section className="engineering">
      <div className="page-heading">
        <h1>
          {tasks ? 'Моя работа' : 'Проверка проекта'} <small>{data?.total}</small>
        </h1>
        <div className="tools">
          <Button loading={query.isFetching} icon={<ReloadOutlined />} onClick={() => query.refetch()}>
            Обновить
          </Button>
          {!tasks && (
            <Button type="primary" onClick={() => change({ section: 'issues' })}>
              Выпуски
            </Button>
          )}
        </div>
      </div>
      {navigation}
      {query.isError ? (
        <Retry retry={query.refetch} />
      ) : !data ? (
        <Spin />
      ) : (
        <>
          <div className="eng-stamp">
            {tasks ? (
              <>
                <strong>Мои задания</strong>
                <span>Просрочено · {data.items.filter((r) => r.overdue).length}</span>
              </>
            ) : (
              <>
                <strong>
                  {data.total ? 'Требуется исправить · ' + data.total : 'Проект готов к выпуску'}
                </strong>
                <span>Устройства · {data.devices}</span>
                <span>Назначения · {data.signals}</span>
                <span>Документы · {data.documents}</span>
              </>
            )}
          </div>
          {!tasks && !!data.withoutNorm && (
            <Alert type="warning" showIcon message={'Без нормы сигналов · ' + data.withoutNorm + ' поз.'}
              description="Для этих позиций минимум сигналов не проверен. Это не блокирует выпуск."
              action={<Button onClick={()=>change({check:'norms'})}>Открыть нормы</Button>}/>
          )}
          <div className="surface">
            <div className="eng-options">
              <Input.Search
                allowClear
                placeholder="Поиск по списку"
                value={text}
                onChange={(e) => setText(e.target.value)}
                style={{ maxWidth: 360 }}
              />
              <Select
                aria-label="Показать"
                value={filter}
                onChange={setFilter}
                style={{ minWidth: 190 }}
                options={[
                  { label: 'Все записи', value: 'all' },
                  ...(tasks
                    ? [
                        { label: 'Просроченные', value: 'overdue' },
                        ...Array.from(new Set(data.items.map((r) => r.action || ''))).map((value) => ({
                          label: value,
                          value,
                        })),
                      ]
                    : [
                        { label: 'Оборудование', value: 'devices' },
                        { label: 'Документы', value: 'docs' },
                      ]),
                ]}
              />
            </div>
            <Table<Finding>
              size="small"
              rowKey={(r) => String(data.items.indexOf(r))}
              dataSource={rows}
              pagination={{ defaultPageSize: 20, showSizeChanger: true }}
              locale={{
                emptyText: (
                  <Empty
                    description={
                      data.total ? 'Нет совпадений' : tasks ? 'Нет текущих заданий' : 'Ошибок не найдено'
                    }
                  />
                ),
              }}
              columns={[
                {
                  title: tasks ? 'Документ' : 'Объект',
                  width: '32%',
                  render: (_, r) => (
                    <button className="record-name" onClick={() => open(r)}>
                      {r.name || 'Проект'}
                      {r.page ? ' · л. ' + r.page : ''}
                    </button>
                  ),
                },
                { title: tasks ? 'Задание' : 'Что исправить', render: (_, r) => r.action || r.message },
                ...(tasks
                  ? [
                      {
                        title: 'Срок',
                        width: '24%',
                        render: (_: unknown, r: Finding) =>
                          r.due ? (
                            <span className={r.overdue ? 'eng-late' : ''}>
                              {String(r.due).slice(0, 10)}
                              {r.overdue ? ' · просрочено' : ''}
                            </span>
                          ) : (
                            '—'
                          ),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        </>
      )}
    </section>
  );
}

export function Issues({ project, readonly, admin }: Props) {
  const { message } = App.useApp(),
    { change } = useUrl();
  const preview = useProjectData<Check>(project, 'quality');
  const list = useProjectData<{ items: Issue[] }>(project, 'issues');
  const [comment, setComment] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [selected, setSelected] = useState(0);
  const [prior, setPrior] = useState(0);
  const [draft, setDraft] = useState<Check>();
  const compare = useProjectData<{ items: Difference[] }>(
    project,
    'issues/' + selected + '/compare',
    { base: prior },
    selected > prior && prior > 0,
  );
  useDraft(!!draft && !!comment, waiting);
  const issue = async () => {
    if (!draft || waiting) return;
    setWaiting(true);
    try {
      const { data } = await apiClient.post(base(project) + 'issues', { token: draft.token, comment });
      message.success('Выпуск №' + data.number + ' зафиксирован');
      setDraft(undefined);
      setComment('');
    } catch (e) {
      message.error(problem(e));
      setDraft(undefined);
    } finally {
      await Promise.all([preview.refetch(), list.refetch()]);
      setWaiting(false);
    }
  };
  const data = preview.data;
  return (
    <section className="engineering">
      <div className="page-heading">
        <h1>Выпуски</h1>
        <Button
          icon={<ReloadOutlined />}
          loading={preview.isFetching || list.isFetching}
          onClick={() => {
            void preview.refetch();
            void list.refetch();
          }}
        >
          Обновить
        </Button>
      </div>
      {preview.isError ? (
        <Retry retry={preview.refetch} />
      ) : !data ? (
        <Spin />
      ) : (
        <div className="eng-stamp">
          <div>
            <strong>Черновик</strong>
            <p>
              {data.devices} поз. · {data.documents} док. · {data.signals} назначений
            </p>
          </div>
          <Tag color={data.total ? 'warning' : 'success'}>
            {data.total ? 'Замечания · ' + data.total : 'Готов к выпуску'}
          </Tag>
          <Button onClick={() => change({ section: 'quality' })}>Проверка проекта</Button>
          {admin && !readonly && (
            <Button
              type="primary"
              disabled={!!data.total || preview.isFetching || waiting}
              onClick={() => setDraft(data)}
            >
              Выпустить комплект
            </Button>
          )}
        </div>
      )}
      <div className="surface">
        <h2>Журнал выпусков</h2>
        {list.isError ? (
          <Retry retry={list.refetch} />
        ) : !list.data ? (
          <Spin />
        ) : list.data.items.length === 0 ? (
          <Empty description="Выпущенных комплектов пока нет" />
        ) : (
          list.data.items.map((item) => (
            <article key={item.number} className="eng-issue">
              <strong>№ {String(item.number).padStart(3, '0')}</strong>
              <div>
                <b>{item.comment || 'Комплект документации'}</b>
                <p>
                  {new Date(item.created).toLocaleString('ru-RU')} · {item.author}
                </p>
                <small title={item.sha256}>SHA-256 · {item.sha256}</small>
              </div>
              <div className="tools">
                {item.number > 1 && (
                  <Button
                    onClick={() => {
                      setSelected(item.number);
                      setPrior(item.number - 1);
                    }}
                  >
                    Сравнить
                  </Button>
                )}
                <Button
                  icon={<DownloadOutlined />}
                  onClick={() =>
                    download(
                      project,
                      'issues/' + item.number,
                      'Проект_' + project + '_Ревизия_' + String(item.number).padStart(3, '0') + '.zip',
                    ).catch(() => message.error('Не удалось получить комплект'))
                  }
                >
                  ZIP · {(item.bytes / 1048576).toFixed(2)} МБ
                </Button>
              </div>
            </article>
          ))
        )}
      </div>
      <Modal
        open={!!draft}
        confirmLoading={waiting}
        title={'Зафиксировать выпуск №' + (draft?.number || '')}
        okText="Выпустить"
        onOk={issue}
        onCancel={() => {
          if (!waiting) setDraft(undefined);
        }}
      >
        <p>Состав, согласованные файлы и ведомость изменений будут сохранены в неизменяемом архиве.</p>
        <Input.TextArea
          aria-label="Комментарий к выпуску"
          maxLength={2000}
          placeholder="Комментарий к выпуску"
          rows={3}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </Modal>
      <Drawer
        width="min(900px,100vw)"
        open={!!selected}
        onClose={() => setSelected(0)}
        title={'Изменения в выпуске №' + selected}
      >
        <div className="eng-options">
          Сравнить с{' '}
          <Select
            value={prior}
            onChange={setPrior}
            options={list.data?.items
              .filter((i) => i.number < selected)
              .map((i) => ({ label: '№ ' + i.number, value: i.number }))}
          />
        </div>
        {compare.isError ? (
          <Retry retry={compare.refetch} />
        ) : (
          <Table<Difference>
            size="small"
            rowKey="field"
            loading={compare.isPending}
            dataSource={compare.data?.items}
            columns={[
              { title: 'Параметр', dataIndex: 'field' },
              { title: 'Действие', dataIndex: 'action' },
              { title: 'Было', dataIndex: 'before' },
              { title: 'Стало', dataIndex: 'after' },
            ]}
          />
        )}
      </Drawer>
    </section>
  );
}

export function Projects({ project, admin, readonly }: Props) {
  const { projects, setCurrentProjectId, refreshProjects, currentProject } = useProject();
  const { message } = App.useApp(),
    client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [copy, setCopy] = useState(false);
  useDraft(copy, saving);
  const save = async (values: { name: string; code: string }) => {
    setSaving(true);
    try {
      await apiClient.post(base(project) + 'copy', values);
      await refreshProjects();
      void client.invalidateQueries({ queryKey: ['project', project] });
      message.success('Создана независимая копия проекта');
      setCopy(false);
    } catch (e) {
      message.error(problem(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="engineering">
      <div className="page-heading">
        <h1>Проекты</h1>
        {admin && !readonly && (
          <Button type="primary" onClick={() => setCopy(true)}>
            Скопировать текущий проект
          </Button>
        )}
      </div>
      <div className="surface">
        {projects.map((p) => (
          <div className="eng-project" key={p.id}>
            <button className="record-name" onClick={() => setCurrentProjectId(p.id)}>
              {p.code} · {p.name}
            </button>
            {p.status === 'archived' && <Tag>Архив</Tag>}
            <span>{p.deviceCount} поз.</span>
          </div>
        ))}
      </div>
      <Modal
        title={'Копия проекта «' + currentProject?.name + '»'}
        open={copy}
        footer={null}
        onCancel={() => {
          if (!saving) setCopy(false);
        }}
        destroyOnClose
      >
        <Form layout="vertical" onFinish={save}>
          <Form.Item label="Наименование" name="name" rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={255} />
          </Form.Item>
          <Form.Item label="Код" name="code" rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={50} />
          </Form.Item>
          <p>
            Будут скопированы устройства, назначения, все версии документов и замечания. Журнал выпусков и
            отчёты сравнения останутся в исходном проекте.
          </p>
          <Button htmlType="submit" type="primary" loading={saving}>
            Создать копию
          </Button>
        </Form>
      </Modal>
    </section>
  );
}
