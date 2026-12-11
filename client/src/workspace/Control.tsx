import { useState } from 'react';
import { Alert, App, Button, Empty, InputNumber, Modal, Select, Spin, Table, Tag } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { useDraft, useUrl } from './location';
import { base, Props, useProjectData } from './pilot';
import { PdfAudit } from './PdfAudit';
import { Checks } from './PilotPanels';

const channels = ['AI', 'AO', 'DI', 'DO'] as const;
type Norm = { kind: string } & Record<(typeof channels)[number], number>;
type Rules = { items: Norm[]; token: string; kinds: { kind: string; devices: number }[] };
type Change = {
  field: string;
  before: string | number | null;
  after: string | number | null;
  deviceId?: number;
};
type Line = { system: string; line: string };
type Report = {
  lines: Line[];
  unclassified: number;
  compared: number;
  items: (Change & { line: string; role: string; baseId?: number })[];
};
type Impact = Change & {
  name: string;
  documentId?: number;
  versionId?: number;
  version?: number;
  document?: string;
  page?: number;
  current: boolean;
};
const labels: Record<string, string> = {
  deviceType: 'Тип устройства',
  category: 'Категория',
  plcType: 'ПЛК',
  exVersion: 'Исполнение',
  description: 'Описание',
  posDesignation: 'Обозначение',
  measuringLimits: 'Пределы измерений',
  nominalDiameter: 'Диаметр',
  systemCode: 'Система',
  manufacturer: 'Производитель',
  count: 'Количество',
};
const value = (v: unknown) => (v == null || v === '' ? '—' : String(v));
const differences = [
  {
    title: 'Параметр',
    dataIndex: 'field',
    render: (s: string) =>
      s
        .split(' / ')
        .map((k) => labels[k] || k)
        .join(' / '),
  },
  { title: 'Эталон', dataIndex: 'before', render: value },
  { title: 'Факт', dataIndex: 'after', render: value },
];
function Failed() {
  return <Alert type="error" message="Не удалось прочитать данные проекта. Обновите страницу." />;
}

function Norms({ project, admin, readonly }: Props) {
  const query = useProjectData<Rules>(project, 'requirements');
  const { message } = App.useApp();
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ row: Norm; token: string; exists: boolean }>();
  const [saving, busy] = useState(false);
  useDraft(!!draft, saving);
  if (query.isError) return <Failed />;
  if (!query.data) return <Spin />;
  const { kinds, items, token } = query.data;
  const byKind = new Map(items.map((r) => [r.kind, r]));
  const rows = [
    ...kinds,
    ...items.filter((r) => !kinds.some((k) => k.kind === r.kind)).map((r) => ({ kind: r.kind, devices: 0 })),
  ];
  async function save(remove: boolean) {
    if (!draft || saving) return;
    busy(true);
    try {
      await apiClient.put(base(project) + 'requirements', { ...draft.row, token: draft.token, remove });
      setDraft(undefined);
      await client.invalidateQueries({ queryKey: ['project', project, 'engineering'] });
      message.success(remove ? 'Норма удалена' : 'Норма сохранена');
    } catch (e) {
      message.error(
        (e as { response?: { data?: { message?: string } } }).response?.data?.message ||
          'Не удалось сохранить норму',
      );
      void query.refetch();
    } finally {
      busy(false);
    }
  }
  return (
    <div className="surface">
      <p>
        Минимум сигналов на одну позицию. Недостача блокирует выпуск. Без нормы количество не проверяется.
      </p>
      <Table
        size="small"
        dataSource={rows}
        rowKey="kind"
        scroll={{ x: 660 }}
        columns={[
          { title: 'Тип устройства', dataIndex: 'kind' },
          { title: 'Позиций', dataIndex: 'devices' },
          ...channels.map((ch) => ({
            title: ch,
            render: (_: unknown, r: (typeof rows)[number]) => value(byKind.get(r.kind)?.[ch]),
          })),
          {
            title: 'Норма',
            render: (_, r) => (
              <>
                {!byKind.has(r.kind) && <Tag color="gold">Не задана</Tag>}
                {admin && !readonly && (
                  <Button
                    size="small"
                    onClick={() =>
                      setDraft({
                        token,
                        exists: byKind.has(r.kind),
                        row: byKind.get(r.kind) || { kind: r.kind, AI: 0, AO: 0, DI: 0, DO: 0 },
                      })
                    }
                  >
                    {byKind.has(r.kind) ? 'Изменить' : 'Задать'}
                  </Button>
                )}
              </>
            ),
          },
        ]}
      />
      <Modal
        open={!!draft}
        title={draft?.row.kind}
        onCancel={() => !saving && setDraft(undefined)}
        footer={
          <div className="eng-options">
            {draft?.exists && (
              <Button danger disabled={saving} onClick={() => save(true)}>
                Удалить норму
              </Button>
            )}
            <Button disabled={saving} onClick={() => setDraft(undefined)}>
              Отмена
            </Button>
            <Button type="primary" loading={saving} onClick={() => save(false)}>
              Сохранить
            </Button>
          </div>
        }
      >
        {draft && (
          <div className="eng-fields">
            {channels.map((ch) => (
              <label key={ch}>
                {ch}{' '}
                <InputNumber
                  min={0}
                  max={1000000}
                  precision={0}
                  value={draft.row[ch]}
                  onChange={(n) => n != null && setDraft({ ...draft, row: { ...draft.row, [ch]: n } })}
                />
              </label>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}

function Lines({ project }: Props) {
  const { change } = useUrl();
  const [choice, setChoice] = useState<Line>();
  const q = useProjectData<Report>(
    project,
    'lines',
    choice ? { system: choice.system, base: choice.line } : {},
  );
  if (q.isError) return <Failed />;
  const data = q.data;
  return (
    <div className="surface">
      <p>
        Сравниваются линии одной системы с общим префиксом. В обозначении IN-01-PT номер линии — 01, позиция —
        PT. Отличия требуют проверки и не блокируют выпуск.
      </p>
      <div className="eng-options">
        <Select
          showSearch
          aria-label="Эталонная линия"
          placeholder="Эталонная линия"
          optionFilterProp="label"
          style={{ width: 260 }}
          loading={q.isFetching}
          value={choice ? JSON.stringify(choice) : undefined}
          onChange={(v) => setChoice(JSON.parse(v))}
          options={data?.lines.map((l) => ({
            value: JSON.stringify(l),
            label: (l.system || 'Без системы') + ' · ' + l.line,
          }))}
        />
        {data && <span>Вне шаблона · {data.unclassified}</span>}
        {choice && data && (
          <>
            <span>Сопоставлено линий · {data.compared}</span>
            <Tag color={data.items.length ? 'gold' : 'default'}>Отличия · {data.items.length}</Tag>
          </>
        )}
      </div>
      {choice && data && (
        <Table
          size="small"
          rowKey={(r) => JSON.stringify([r.line, r.role, r.field])}
          dataSource={data.items}
          scroll={{ x: 620 }}
          locale={{
            emptyText: data.compared ? 'Отличий по проверенным полям нет' : 'В группе нет других линий',
          }}
          columns={[
            { title: 'Линия', dataIndex: 'line' },
            {
              title: 'Позиция',
              render: (_, r) => (
                <button
                  className="record-name"
                  onClick={() => change({ section: 'devices', device: r.deviceId || r.baseId })}
                >
                  {r.role}
                  {!r.deviceId ? ' (эталон)' : ''}
                </button>
              ),
            },
            ...differences,
          ]}
        />
      )}
    </div>
  );
}

export function Control(props: Props) {
  const { params, change } = useUrl();
  const tab = ['norms', 'lines', 'pdf'].includes(params.get('check') || '') ? params.get('check') : 'release';
  const options = [
    ['release', 'Готовность к выпуску'],
    ['norms', 'Нормы сигналов'],
    ['lines', 'Сравнение линий'],
    ['pdf', 'Сверка PDF'],
  ];
  const nav = (
    <div className="eng-options check-tabs">
      {options.map(([k, label]) => (
        <Button key={k} type={tab === k ? 'primary' : 'default'} onClick={() => change({ check: k })}>
          {label}
        </Button>
      ))}
    </div>
  );
  if (tab === 'release') return <Checks {...props} tasks={false} navigation={nav} />;
  return (
    <section className="engineering">
      <div className="page-heading">
        <h1>Проверка проекта</h1>
      </div>
      {nav}
      {tab === 'norms' ? (
        <Norms {...props} />
      ) : tab === 'lines' ? (
        <Lines {...props} />
      ) : (
        <PdfAudit {...props} />
      )}
    </section>
  );
}

export function ReleaseImpact({ project }: Props) {
  const { change } = useUrl();
  const issues = useProjectData<{ items: { number: number; comment: string }[] }>(project, 'issues');
  const [number, select] = useState<number>();
  const from = number || issues.data?.items[0]?.number;
  const result = useProjectData<{ items: Impact[] }>(project, 'impact', { base: from }, !!from);
  return (
    <section className="engineering">
      <div className="page-heading">
        <h1>Влияние изменений</h1>
        <Button onClick={() => change({ section: 'issues' })}>Выпуски</Button>
      </div>
      <div className="surface">
        <div className="eng-options">
          <Select
            aria-label="Исходный выпуск"
            style={{ width: 260 }}
            value={from}
            onChange={select}
            options={issues.data?.items.map((i) => ({
              value: i.number,
              label: 'Выпуск №' + i.number + ' · ' + i.comment,
            }))}
          />
          <span>Сравнение с текущим реестром</span>
          <Button disabled={!from} onClick={() => result.refetch()}>
            Обновить
          </Button>
        </div>
        <p>
          Проверьте листы, связанные с изменёнными позициями в выпуске и сейчас. Связь с листом сама по себе
          не подтверждает корректность документа.
        </p>
        {issues.isError || result.isError ? (
          <Failed />
        ) : issues.isPending ? (
          <Spin />
        ) : !from ? (
          <Empty description="Сначала зафиксируйте первый выпуск" />
        ) : (
          <Table<Impact>
            size="small"
            scroll={{ x: 820 }}
            loading={result.isFetching}
            rowKey={(r) => JSON.stringify([r.name, r.deviceId, r.field, r.versionId, r.page])}
            dataSource={result.data?.items}
            locale={{ emptyText: 'Нет изменений позиций относительно выпуска' }}
            columns={[
              {
                title: 'Позиция',
                render: (_, r) =>
                  r.deviceId ? (
                    <button
                      className="record-name"
                      onClick={() => change({ section: 'devices', device: r.deviceId })}
                    >
                      {r.name}
                    </button>
                  ) : (
                    r.name + ' (удалена)'
                  ),
              },
              ...differences.map((col, i) => ({ ...col, title: ['Параметр', 'В выпуске', 'Сейчас'][i] })),
              {
                title: 'Проверить документацию',
                render: (_, r) =>
                  r.documentId ? (
                    <>
                      <button
                        className="record-name"
                        onClick={() =>
                          change({
                            section: 'documents',
                            doc: r.documentId,
                            version: r.versionId,
                            sheet: r.page,
                            remarks: null,
                          })
                        }
                      >
                        {r.document} · v{r.version} · л. {r.page}
                      </button>
                      {!r.current && <Tag color="gold">Прежняя связь</Tag>}
                    </>
                  ) : (
                    <Tag color="gold">Нет подтверждённой связи</Tag>
                  ),
              },
            ]}
          />
        )}
      </div>
    </section>
  );
}
