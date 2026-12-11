import { useState } from 'react';
import { App, Alert, Button, Drawer, Dropdown, Empty, Input, Pagination, Select, Spin, Tag } from 'antd';
import {
  ApartmentOutlined,
  DownloadOutlined,
  PlusOutlined,
  SearchOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
} from '@ant-design/icons';
import { useUrl, positive, useCompact } from './location';
import { categories } from './registry';
import { download, Props, Catalog, Summary, useProjectData } from './pilot';
import { SelectionTools } from './SelectionTools';
import { CardEditor } from './CardEditor';
import { Checks, Issues } from './PilotPanels';
import { Control, ReleaseImpact } from './Control';
import { Loops } from './Loops';
import './engineering.css';

type Page = { items: Summary[]; groups: { name: string; total: number }[]; total: number; totals: Summary };
const counts = ['AI', 'AO', 'DI', 'DO'] as const;
const columns = [
  ['posDesignation', 'Обозначение'],
  ['deviceType', 'Тип устройства'],
  ['description', 'Описание'],
  ['systemCode', 'Система'],
  ['category', 'Категория'],
  ...counts.map((k) => [k, k]),
] as const;
export default function Engineering(props: Props) {
  const { params } = useUrl();
  const section = params.get('section');
  if (section === 'issues') return <Issues {...props} />;
  if (section === 'quality') return <Control {...props} />;
  if (section === 'tasks') return <Checks {...props} tasks />;
  if (section === 'impact') return <ReleaseImpact {...props} />;
  if (section === 'loops') return <Loops {...props} />;
  return <Register {...props} />;
}
function Register(props: Props) {
  const { project, readonly } = props;
  const { message } = App.useApp();
  const { params, change } = useUrl();
  const compact = useCompact(1023);
  const [tree, setTree] = useState(false);
  const [selection, setSelection] = useState<Array<{ id: number; revision: number }>>([]);
  const selected = selection.map((r) => r.id);
  const setSelected = (ids: number[]) => {
    const revisions = new Map([...visible, ...selection].map((r) => [r.id, r.revision]));
    setSelection(ids.map((id) => ({ id, revision: revisions.get(id)! })));
  };
  const page = positive(params.get('page')),
    size = [20, 50, 100, 200].find((n) => n === Number(params.get('size'))) || 50;
  const id = positive(params.get('device'), 0);
  const creating = params.get('device') === 'new';
  const filters = {
    q: params.get('q') || undefined,
    category: params.get('category') || undefined,
    deviceType: params.get('deviceType') || undefined,
    system: params.get('system') || undefined,
    sort: params.get('sort') || 'posDesignation',
    order: params.get('order') || 'asc',
  };
  const query = useProjectData<Page>(project, 'devices', {
    ...filters,
    limit: size,
    offset: (page - 1) * size,
  });
  const catalog = useProjectData<Catalog>(project, 'catalog');
  const data = query.data;
  const visible = data?.items || [];
  const apply = (patch: Record<string, string | number | null>) => {
    setSelected([]);
    change({ ...patch, page: null }, true);
  };
  const systems = (
    <nav aria-label="Дерево проекта" className="eng-tree">
      <strong>Структура проекта</strong>
      {[{ name: '', total: data?.groups.reduce((n, v) => n + v.total, 0) ?? 0 }, ...(data?.groups || [])].map(
        (g) => (
          <button
            key={g.name}
            aria-current={(filters.system || '') === g.name || undefined}
            onClick={() => {
              apply({ system: g.name });
              setTree(false);
            }}
          >
            <span>{g.name || 'Все системы'}</span>
            <small>{g.total}</small>
          </button>
        ),
      )}
    </nav>
  );
  return (
    <div className="engineering eng-reg">
      <div className="page-heading">
        <h1>
          Устройства <small>{data?.total}</small>
        </h1>
        <div className="tools">
          <Button onClick={() => change({ section: 'quality' })}>Проверить проект</Button>
          <SelectionTools project={project} editable={props.admin && !readonly} rows={selection} clear={() => setSelection([])} />
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'all', label: 'Весь проект' },
                { key: 'filter', label: 'По текущему фильтру' },
                {
                  key: 'selected',
                  label: 'Выбранные строки (' + selected.length + ')',
                  disabled: !selected.length,
                },
              ],
              onClick: ({ key }) =>
                download(project, 'export', 'Реестр.xlsx', {
                  ...filters,
                  scope: key,
                  ids: key === 'selected' ? selected.join(',') : undefined,
                }).catch(() => message.error('Не удалось выгрузить реестр')),
            }}
          >
            <Button icon={<DownloadOutlined />}>Excel</Button>
          </Dropdown>
          {!readonly && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => change({ device: 'new' })}>
              Добавить
            </Button>
          )}
        </div>
      </div>
      <div className="toolbar">
        {compact && (
          <Button aria-label="Структура проекта" icon={<ApartmentOutlined />} onClick={() => setTree(true)} />
        )}
        <Input
          prefix={<SearchOutlined />}
          aria-label="Поиск устройств"
          placeholder="Обозначение, тип, параметр"
          allowClear
          value={filters.q}
          onChange={(e) => apply({ q: e.target.value })}
          style={{ flex: '1 1 200px', minWidth: 120 }}
        />
        <Select
          allowClear
          placeholder="Категория"
          aria-label="Категория"
          style={{ minWidth: 125 }}
          value={filters.category}
          options={Object.entries(categories).map(([value, label]) => ({ label, value }))}
          onChange={(v) => apply({ category: v || null })}
        />
        <Select
          showSearch
          allowClear
          placeholder="Тип устройства"
          aria-label="Тип устройства"
          style={{ width: 175, maxWidth: '100%' }}
          value={filters.deviceType}
          options={catalog.data?.kinds.map((k) => ({ label: k.name, value: k.name }))}
          onChange={(v) => apply({ deviceType: v || null })}
        />
        {filters.system && (
          <Tag closable onClose={() => apply({ system: null })}>
            {filters.system}
          </Tag>
        )}
        <Button
          type="text"
          onClick={() => apply({ q: null, category: null, deviceType: null, system: null })}
        >
          Сбросить
        </Button>
      </div>
      <div className="eng-grid">
        {compact ? (
          <Drawer title="Системы" open={tree} placement="left" onClose={() => setTree(false)}>
            {systems}
          </Drawer>
        ) : (
          systems
        )}
        <div className="eng-data">
          <div className="eng-scroll">
            {query.isError ? (
              <Alert
                type="error"
                message="Не удалось загрузить устройства"
                action={<Button onClick={() => query.refetch()}>Повторить</Button>}
              />
            ) : query.isPending ? (
              <Spin />
            ) : (
              <table className="eng-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Выбрать страницу"
                        checked={!!visible.length && visible.every((v) => selected.includes(v.id))}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? Array.from(new Set([...selected, ...visible.map((r) => r.id)]))
                              : selected.filter((id) => !visible.some((r) => r.id === id)),
                          )
                        }
                      />
                    </th>
                    {columns.map(([key, label]) => (
                      <th
                        key={key}
                        aria-sort={
                          filters.sort !== key
                            ? 'none'
                            : filters.order === 'desc'
                              ? 'descending'
                              : 'ascending'
                        }
                      >
                        <button
                          onClick={() =>
                            change({
                              sort: key,
                              order: filters.sort === key && filters.order === 'asc' ? 'desc' : 'asc',
                              page: null,
                            })
                          }
                        >
                          {label}
                          {filters.sort === key &&
                            (filters.order === 'desc' ? <ArrowDownOutlined /> : <ArrowUpOutlined />)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id} aria-selected={selected.includes(row.id)}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={'Выбрать ' + row.posDesignation}
                          checked={selected.includes(row.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? [...selected, row.id] : selected.filter((v) => v !== row.id),
                            )
                          }
                        />
                      </td>
                      <td>
                        <button className="record-name" onClick={() => change({ device: row.id })}>
                          {row.posDesignation || 'Без обозначения'}
                        </button>
                      </td>
                      <td>{row.deviceType}</td>
                      <td>{row.description}</td>
                      <td>{row.systemCode || 'Без системы'}</td>
                      <td>{categories[row.category]}</td>
                      {counts.map((k) => (
                        <td key={k}>{row[k] || '–'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!query.isPending && !query.isError && !visible.length && (
              <Empty description="Устройства не найдены" />
            )}
          </div>
          {data && (
            <div className="eng-counts">
              <strong>{selected.length ? 'Выбрано ' + selected.length : 'Итого по фильтру'}</strong>
              {counts.map((k) => (
                <span key={k}>
                  {k} <b>{data.totals[k]}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="grid-footer">
        <span>Позиций в реестре · {data?.total ?? '…'}</span>
        <Pagination
          responsive
          current={page}
          pageSize={size}
          total={data?.total}
          pageSizeOptions={[20, 50, 100, 200]}
          showSizeChanger
          onChange={(p, n) => change({ page: n === size ? p : 1, size: n })}
        />
      </div>
      {(id > 0 || creating) && <CardEditor key={id} {...props} id={id} />}
    </div>
  );
}
