import { useState } from 'react';
import { Alert, App, Button, Drawer, Empty, Input, Pagination, Popconfirm, Select, Spin, Tag } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { useDraft, useUrl, positive } from './location';
import { base, Props, signalTypes, useProjectData } from './pilot';
import { Exchange } from './Exchange';
import './Loops.css';

const natures = {
  physical: 'Физический',
  network: 'Сетевой',
  logical: 'Логический',
  unclassified: 'Не определено',
};
const fixedNature = (type: string) => type === 'NET' ? 'network' : type === 'VAR' ? 'logical' : '';
const physicalFields = ['module', 'slot', 'channel', 'terminal', 'cable', 'core'];
const dataTypes = ['BOOL', 'INT', 'UINT', 'WORD', 'REAL', 'DINT', 'UDINT', 'DWORD'];
const options = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
const natureOptions = Object.entries(natures).map(([value, label]) => ({ value, label }));
const groups = [
  ['Сигнал', { nature: 'Природа сигнала', tag: 'Обозначение сигнала', interface: 'Интерфейс' }],
  [
    'Размещение',
    {
      cabinet: 'Шкаф',
      plc: 'ПЛК',
      station: 'Станция',
      module: 'Модуль',
      slot: 'Слот',
      channel: 'Канал',
      address: 'Адрес ПЛК',
    },
  ],
  ['Подключение', { cable: 'Кабель', core: 'Жила', terminal: 'Клемма' }],
  [
    'Автоматизация',
    { variable: 'Переменная ПЛК', dataType: 'Тип данных', scada: 'Тег SCADA', note: 'Примечание' },
  ],
] as const;

type AuditLoop = Record<string, string | number>;

export function loopChanges(before: AuditLoop, after: AuditLoop) {
  const lines = ['Паспорт · ' + after.name + ' · ' + after.type + ' №' + after.ordinal];
  for (const [, fields] of groups) {
    for (const [field, title] of Object.entries(fields)) {
      const display = (value: string | number) =>
        (field === 'nature' ? natures[value as keyof typeof natures] : value) || '—';
      if (before[field] !== after[field]) {
        lines.push(title + ' · ' + display(before[field]) + ' → ' + display(after[field]));
      }
    }
  }
  return lines.join('\n');
}

type Drawing = { versionId: number; page: number; documentId: number; name: string; version: number };
type Loop = {
  referenceId: number;
  signalId: number;
  ordinal: number;
  revision: number;
  posDesignation: string;
  name: string;
  type: string;
  description: string;
  systemCode: string;
  nature: keyof typeof natures | '';
  tag: string;
  cabinet: string;
  plc: string;
  station: string;
  module: string;
  slot: string;
  channel: string;
  address: string;
  cable: string;
  core: string;
  terminal: string;
  variable: string;
  scada: string;
};
type Passport = Loop & { links: Drawing[] };
type Key = { ref: number; signal: number; ordinal: number };
const clearKey = { ref: null, signal: null, ordinal: null };

export function Loops(props: Props) {
  const { params, change } = useUrl();
  const page = positive(params.get('loopPage'));
  const size = 50;
  const filters = {
    q: params.get('loopQ') || undefined,
    type: params.get('loopType') || undefined,
    state: params.get('loopState') || undefined,
  };
  const key = {
    ref: positive(params.get('ref'), 0),
    signal: positive(params.get('signal'), 0),
    ordinal: positive(params.get('ordinal'), 0),
  };
  const query = useProjectData<{ items: Loop[]; total: number }>(props.project, 'loops', {
    ...filters,
    offset: (page - 1) * size,
    limit: size,
  });
  const apply = (patch: Record<string, string | null>) => change({ ...patch, loopPage: null }, true);
  const reset = () => apply({ loopQ: null, loopType: null, loopState: null });
  const data = query.data;
  return (
    <div className="engineering eng-reg loop-screen">
      <div className="page-heading">
        <h1>
          Сигналы и контуры <small>{data?.total}</small>
        </h1>
        <Exchange {...props} />
        <Button onClick={() => change({ section: 'devices', device: null })}>Назначения устройств</Button>
      </div>
      <div className="toolbar">
        <Input
          aria-label="Поиск по контурам"
          prefix={<SearchOutlined />}
          placeholder="Прибор, кабель, адрес, тег"
          allowClear
          maxLength={255}
          value={filters.q || ''}
          onChange={(e) => apply({ loopQ: e.target.value })}
        />
        <Select
          placeholder="Тип сигнала"
          aria-label="Тип сигнала"
          allowClear
          options={options(signalTypes)}
          value={filters.type}
          onChange={(v) => apply({ loopType: v || null })}
        />
        <Select
          aria-label="Состояние контура"
          placeholder="Все состояния"
          allowClear
          options={[
            { value: 'empty', label: 'Без паспорта' },
            { value: 'placed', label: 'С каналом' },
            ...natureOptions,
          ]}
          value={filters.state}
          onChange={(v) => apply({ loopState: v || null })}
        />
        <Button type="text" onClick={reset}>
          Сбросить
        </Button>
      </div>
      <div className="eng-grid">
        <div className="eng-scroll">
          {query.isError ? (
            <Alert
              type="error"
              message="Не удалось загрузить контуры"
              action={<Button onClick={() => query.refetch()}>Повторить</Button>}
            />
          ) : !data ? (
            <Spin />
          ) : !data.items.length ? (
            <Empty
              description={
                filters.q || filters.state || filters.type || page > 1
                  ? 'Нет подходящих сигналов'
                  : 'Для начала назначьте сигналы в карточке устройства'
              }
            >
              {page > 1 && <Button onClick={reset}>К началу</Button>}
            </Empty>
          ) : (
            <table className="eng-table loop-table">
              <thead>
                <tr>
                  {[
                    'Паспорт',
                    'Сигнал',
                    'Шкаф · ПЛК',
                    'Станция · Модуль',
                    'Слот · Канал',
                    'Адрес',
                    'Кабель · Жила',
                    'Клемма',
                    'Переменная · SCADA',
                  ].map((title) => (
                    <th key={title}>{title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={[row.referenceId, row.signalId, row.ordinal].join('-')}>
                    <td>
                      <button
                        className="record-name"
                        onClick={() =>
                          change({ ref: row.referenceId, signal: row.signalId, ordinal: row.ordinal })
                        }
                      >
                        {row.posDesignation} · {row.type} №{row.ordinal}
                      </button>
                      <small>{row.tag}</small>
                    </td>
                    <td>
                      {row.name}
                      <small>{row.nature ? natures[row.nature] : 'Без паспорта'}</small>
                    </td>
                    <td>
                      {row.cabinet}
                      <small>{row.plc}</small>
                    </td>
                    <td>
                      {row.station}
                      <small>{row.module}</small>
                    </td>
                    <td>
                      {row.slot || row.channel ? (row.slot || '—') + ' · ' + (row.channel || '—') : '—'}
                    </td>
                    <td>{row.address}</td>
                    <td>
                      {row.cable}
                      <small>{row.core && 'Жила ' + row.core}</small>
                    </td>
                    <td>{row.terminal}</td>
                    <td>
                      {row.variable}
                      <small>{row.scada}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="grid-footer">
        <span>Экземпляров по назначениям · {data?.total ?? '…'}</span>
        <Pagination
          responsive
          current={page}
          total={data?.total}
          pageSize={size}
          showSizeChanger={false}
          onChange={(n) => change({ loopPage: n })}
        />
      </div>
      {key.ref > 0 && key.signal > 0 && key.ordinal > 0 && (
        <LoopDrawer
          {...props}
          selection={key}
          key={[props.project, key.ref, key.signal, key.ordinal].join('-')}
        />
      )}
    </div>
  );
}

const formValues = (row: Passport): Record<string, string> => {
  const values = Object.fromEntries(
    groups.flatMap(([, fields]) => Object.keys(fields).map((key) => [key, Reflect.get(row, key) || ''])),
  );
  values.nature = fixedNature(row.type) || row.nature;
  return values;
};

function LoopDrawer({ project, readonly, selection }: Props & { selection: Key }) {
  const { message } = App.useApp();
  const { change } = useUrl();
  const client = useQueryClient();
  const query = useProjectData<Passport>(project, 'loops/passport', selection);
  const [draft, setDraft] = useState<{ values: Record<string, string>; revision: number }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useDraft(!!draft, saving);
  const row = query.data;
  const fixed = row && fixedNature(row.type);
  const values = draft?.values || (row && formValues(row));
  const close = () => change(clearKey);
  const save = async (clear: boolean) => {
    if (!row || saving || readonly || (!clear && !draft)) return;
    setError('');
    setSaving(true);
    try {
      await apiClient.put(base(project) + 'loops', {
        referenceId: selection.ref,
        signalId: selection.signal,
        ordinal: selection.ordinal,
        revision: draft?.revision ?? row.revision,
        ...(clear ? { clear: true } : { values }),
      });
      void client.invalidateQueries({ queryKey: ['project', project] });
      change(clearKey, false, true);
      message.success(clear ? 'Детализация снята. Количество сохранено' : 'Паспорт сохранён');
    } catch (e) {
      setError(
        (e as { response?: { data?: { message: string } } }).response?.data?.message ||
          'Не удалось сохранить паспорт',
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <Drawer
      open
      width="min(670px,100vw)"
      title={
        row ? 'Паспорт · ' + row.posDesignation + ' · ' + row.type + ' №' + row.ordinal : 'Паспорт контура'
      }
      onClose={close}
      footer={
        <div className="tools">
          {!readonly && row?.nature && (
            <Popconfirm
              title="Очистить паспорт?"
              description="Размещение, подключение и теги будут удалены. Количество сигналов сохранится."
              okText="Очистить"
              cancelText="Отмена"
              onConfirm={() => save(true)}
            >
              <Button danger disabled={saving}>
                Очистить паспорт
              </Button>
            </Popconfirm>
          )}
          <Button disabled={saving} onClick={close}>
            {readonly ? 'Закрыть' : 'Отмена'}
          </Button>
          {!readonly && (
            <Button type="primary" loading={saving} disabled={!draft} onClick={() => save(false)}>
              Сохранить
            </Button>
          )}
        </div>
      }
    >
      {query.isError && (
        <Alert
          type="error"
          message="Не удалось обновить паспорт"
          action={<Button onClick={() => query.refetch()}>Повторить</Button>}
        />
      )}
      {!row && query.isPending && <Spin />}
      {row && values && (
        <div className="loop-passport">
          <div className="loop-summary">
            <Tag color="blue">{row.type}</Tag>
            <strong>{row.name}</strong>
            <p>
              <button
                className="record-name"
                onClick={() => change({ ...clearKey, section: 'devices', device: row.referenceId })}
              >
                {row.posDesignation}
              </button>
              {row.description && ' · ' + row.description}
            </p>
            {row.links.map((l) => (
              <button
                key={l.versionId + '-' + l.page}
                className="record-name eng-link"
                onClick={() =>
                  change({
                    ...clearKey,
                    section: 'documents',
                    doc: l.documentId,
                    version: l.versionId,
                    sheet: l.page,
                    device: null,
                  })
                }
              >
                {l.name} · v{l.version} · лист {l.page}
              </button>
            ))}
            {!row.links.length && <small>К устройству не привязаны листы</small>}
          </div>
          {draft && draft.revision !== row.revision && (
            <Alert type="warning" message="Данные на сервере изменились. На экране сохранён ваш черновик." />
          )}
          {groups.map(([group, fields]) => fixed && 'cable' in fields ? null : (
            <section key={group}>
              <h3>{group}</h3>
              <div className="loop-fields">
                {Object.entries(fields).map(([field, label]) => {
                  if (fixed && physicalFields.includes(field)) return null;
                  const set = (value: string) =>
                    setDraft({
                      values: { ...values, [field]: value || '' },
                      revision: draft?.revision ?? row.revision,
                    });
                  const value = values[field];
                  return (
                    <div key={field}>
                      <label htmlFor={'loop-' + field}>{label}</label>
                      {readonly || (field === 'nature' && fixed) ? (
                        <strong>
                          {field === 'nature' && value ? natures[value as keyof typeof natures] : value || '—'}
                        </strong>
                      ) : field === 'nature' || field === 'dataType' ? (
                        <Select
                          id={'loop-' + field}
                          disabled={saving}
                          placeholder="Выберите"
                          allowClear={field === 'dataType'}
                          options={field === 'nature' ? natureOptions : options(dataTypes)}
                          value={value || undefined}
                          onChange={set}
                        />
                      ) : (
                        <Input
                          id={'loop-' + field}
                          maxLength={255}
                          disabled={saving}
                          value={value}
                          onChange={(e) => set(e.target.value)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {error && <Alert className="loop-error" showIcon type="error" message={error} />}
        </div>
      )}
    </Drawer>
  );
}
