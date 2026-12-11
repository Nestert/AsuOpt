import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Empty,
  Pagination,
  Popover,
  Select,
  Spin,
  Tree,
} from 'antd';
import {
  ApartmentOutlined,
  CloseOutlined,
  DownOutlined,
  DownloadOutlined,
  FileTextOutlined,
  FilterOutlined,
  FolderOutlined,
  MoreOutlined,
  PlusOutlined,
  SearchOutlined,
  SettingOutlined,
  UpOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deviceService } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import {
  type Branch,
  buildTree,
  category,
  categories,
  compare,
  DeviceRow,
  filterRows,
  readFilters,
} from './registry';
import { positive, useCompact, useUrl } from './location';
import Filters from './Filters';
import DeviceDetails from '../components/DeviceDetails';
import AddDeviceForm from '../components/AddDeviceForm';
import BatchEditModal from '../components/BatchEditModal';
import QuestionnaireModal from '../components/QuestionnaireModal';

const headers = {
  posDesignation: 'Обозначение',
  deviceType: 'Тип устройства',
  description: 'Описание',
  systemCode: 'Система',
  dataType: 'Категория',
  plcType: 'ПЛК',
  exVersion: 'Ex-версия',
  parentSystem: 'Родительская система',
  manufacturer: 'Производитель',
  unitArea: 'Участок',
};
type Field = keyof typeof headers;
const fields = Object.keys(headers) as Field[];
const initial = fields.slice(0, 6);
function value(d: DeviceRow, key: Field) {
  switch (key) {
    case 'dataType':
      return categories[category(d)];
    case 'systemCode':
      return d.systemCode || 'Без системы';
    case 'manufacturer':
      return d.kip?.manufacturer;
    case 'unitArea':
      return d.kip?.unitArea || d.zra?.unitArea;
    case 'exVersion':
      return d.exVersion || d.kip?.exVersion || d.zra?.exVersion;
    case 'plcType':
      return d.plcType || d.kip?.plc || d.zra?.plc;
    default:
      return d[key];
  }
}
function savedColumns(key: string) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(list)) return fields.filter((f) => f === 'posDesignation' || list.includes(f));
  } catch {
    /* Ignore corrupt preferences. */
  }
  return initial;
}
export default function Devices({
  projectId,
  admin,
  readonly,
}: {
  projectId: number;
  admin: boolean;
  readonly: boolean;
}) {
  const { params, change } = useUrl();
  const { user } = useAuth();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const compact = useCompact(1199);
  const phone = useCompact(639);
  const [treeHeight, setTreeHeight] = useState(400);
  const measureTree = useCallback((element: HTMLDivElement | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height > 0) setTreeHeight(Math.floor(entry.contentRect.height));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [treeOpen, setTreeOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [dialog, setDialog] = useState('');
  const [selection, setSelection] = useState<number[]>([]);
  const [expanded, setExpanded] = useState<React.Key[]>();
  const inspector = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const storageKey = 'asuopt:columns:' + user?.id + ':' + projectId;
  const [columns, setColumns] = useState(() => savedColumns(storageKey));
  const q = params.get('q') || '';
  const filter = params.get('filters');
  const filters = useMemo(() => readFilters(filter), [filter]);
  const branch = params.get('branch');
  const byName = params.get('group') === 'tag';
  const id = positive(params.get('device'), 0);
  const sort = fields.find((f) => f === params.get('sort')) || 'posDesignation';
  const desc = params.get('order') === 'desc';
  const query = useQuery({
    queryKey: ['project', projectId, 'devices'],
    queryFn: ({ signal }) => deviceService.getAllDevices(projectId, signal),
  });
  const rows = useMemo(
    () => query.data?.filter((row) => row.projectId === projectId) || [],
    [query.data, projectId],
  );
  const found = useMemo(() => filterRows(rows, q, filters), [rows, q, filters]);
  const tree = useMemo(() => buildTree(found, byName), [found, byName]);
  const result = useMemo(() => {
    const ids = branch ? new Set(tree.groups.get(branch)) : null;
    return found
      .filter((row) => !ids || ids.has(row.id))
      .sort((a, b) => (desc ? -1 : 1) * compare(value(a, sort) || '', value(b, sort) || '') || a.id - b.id);
  }, [found, tree, branch, desc, sort]);
  const size = [20, 50, 100, 200].find((n) => n === Number(params.get('size'))) || 50;
  const page = Math.min(positive(params.get('page')), Math.max(1, Math.ceil(result.length / size)));
  const visible = result.slice((page - 1) * size, page * size);
  const active = rows.find((row) => row.id === id);
  useEffect(() => {
    if (!compact || !active) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = inspector.current;
    panel?.focus();
    const outside = Array.from(
      document.querySelectorAll<HTMLElement>('.mast,.registry > :not(.panes),.table-pane'),
    );
    outside.forEach((el) => (el.inert = true));
    return () => {
      outside.forEach((el) => (el.inert = false));
      previous?.focus({ preventScroll: true });
    };
  }, [compact, active]);
  useEffect(() => {
    setSelection([]);
  }, [q, filter, branch, byName]);
  useEffect(() => {
    setExpanded(undefined);
  }, [q, filter, byName]);
  useEffect(() => {
    if (table.current) table.current.scrollTop = 0;
  }, [page, q, filter, branch, size, sort, desc]);
  useEffect(() => {
    if (!id || !table.current) return;
    const item = table.current.querySelector<HTMLTableRowElement>('tr.opened');
    if (!item) return;
    const viewport = table.current.getBoundingClientRect(),
      bounds = item.getBoundingClientRect();
    if (bounds.top < viewport.top + 44 || bounds.bottom > viewport.bottom)
      item.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [id, page, query.data, branch]);
  const selected = new Set(selection);
  const checked = visible.filter((d) => selected.has(d.id)).length;
  const select = (ids: number[], check: boolean) => {
    const next = new Set(selection);
    ids.forEach((i) => (check ? next.add(i) : next.delete(i)));
    setSelection(Array.from(next));
  };
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['project', projectId] });
    void client.invalidateQueries({ queryKey: ['projects'] });
  };
  const open = (device: number) => {
    change({ device });
    setTreeOpen(false);
  };
  const close = () => change({ device: null });
  const clear = () => change({ filters: null, q: null, page: null, branch: null });
  const actions = (
    <>
      <Button
        icon={<DownloadOutlined />}
        aria-label="Экспорт"
        onClick={() => change({ section: 'export', report: 'devices' })}
      >
        {!phone && 'Экспорт'}
      </Button>
      {!readonly && (
        <Button icon={<PlusOutlined />} type="primary" onClick={() => setDialog('add')}>
          Добавить
        </Button>
      )}
      {admin && !readonly && (
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              {
                key: 'dedupe',
                label: 'Удалить дубликаты',
                danger: true,
                onClick: () =>
                  modal.confirm({
                    title: 'Удалить дубликаты устройств?',
                    content: 'Повторяющиеся записи текущего проекта будут удалены безвозвратно.',
                    okText: 'Удалить',
                    okType: 'danger',
                    onOk: async () => {
                      try {
                        const res = await deviceService.removeDuplicates(projectId);
                        message.success('Удалено записей: ' + res.count);
                        refresh();
                        setSelection([]);
                      } catch {
                        message.error('Дубликаты не удалены');
                      }
                    },
                  }),
              },
            ],
          }}
        >
          <Button aria-label="Обслуживание устройств" icon={<MoreOutlined />} />
        </Dropdown>
      )}
    </>
  );
  const structure = (
    <div className="structure">
      <div className="bar">
        <strong>Структура проекта</strong>
        <Button size="small" type="link" onClick={() => change({ branch: null, page: null })}>
          Все
        </Button>
      </div>
      <Select
        aria-label="Группировать устройства"
        value={byName ? 'tag' : 'system'}
        options={[
          { value: 'system', label: 'Системы и типы' },
          { value: 'tag', label: 'По обозначению' },
        ]}
        onChange={(v) => change({ group: v, branch: null, page: null })}
      />
      <div className="tree-scroll" ref={measureTree}>
        <Tree<Branch>
          blockNode
          height={treeHeight}
          treeData={tree.nodes}
          expandedKeys={
            expanded ?? (tree.nodes.length < 12 ? tree.nodes.filter((x) => !x.isLeaf).map((x) => x.key) : [])
          }
          onExpand={(keys) => setExpanded(keys)}
          selectedKeys={id ? ['d' + id] : branch ? [branch] : []}
          onSelect={(_, info) => {
            const key = String(info.node.key);
            if (info.node.isLeaf) {
              const device = Number(key.slice(1));
              const index = result.findIndex((d) => d.id === device);
              const destination =
                index < 0
                  ? found
                      .slice()
                      .sort(
                        (a, b) =>
                          (desc ? -1 : 1) * compare(value(a, sort) || '', value(b, sort) || '') ||
                          a.id - b.id,
                      )
                      .findIndex((d) => d.id === device)
                  : index;
              change({ device, branch: index < 0 ? null : branch, page: Math.floor(destination / size) + 1 });
            } else change({ branch: branch === key ? null : key, page: null });
            setTreeOpen(false);
          }}
          titleRender={(node) => (
            <span
              className="node"
              title={node.title}
              style={{ maxWidth: `max(78px, calc(100cqw - ${44 + 24 * node.depth}px))` }}
            >
              {node.isLeaf ? <ToolOutlined /> : <FolderOutlined />}
              <span>{node.title}</span>
              {!node.isLeaf && <small>{tree.groups.get(node.key)?.length}</small>}
            </span>
          )}
        />
      </div>
    </div>
  );
  const controls = (
    <div className="columns">
      {fields.map((f) => (
        <Checkbox
          key={f}
          disabled={f === 'posDesignation'}
          checked={columns.includes(f)}
          onChange={(e) => {
            const next = fields.filter((k) => (k === f ? e.target.checked : columns.includes(k)));
            setColumns(next);
            localStorage.setItem(storageKey, JSON.stringify(next));
          }}
        >
          {headers[f]}
        </Checkbox>
      ))}
    </div>
  );
  const card = active ? (
    <DeviceDetails
      key={id}
      projectId={projectId}
      deviceId={id}
      readonly={readonly}
      onClose={close}
      onAddInSystem={() => setDialog('sameSystem')}
      onDeviceDeleted={() => {
        setSelection((s) => s.filter((i) => i !== id));
        change({ device: null }, true, true);
        refresh();
      }}
      onDeviceUpdated={refresh}
    />
  ) : null;
  const count = Object.keys(filters).length;
  return (
    <section className="registry">
      <div className="page-heading">
        <h1>
          Устройства <small>{query.isSuccess ? rows.length.toLocaleString('ru-RU') : ''}</small>
        </h1>
        <div className="tools">{actions}</div>
      </div>
      <div className="toolbar">
        <Button
          icon={<ApartmentOutlined />}
          aria-label="Структура"
          aria-pressed={compact ? treeOpen : !collapsed}
          onClick={() => (compact ? setTreeOpen(true) : setCollapsed(!collapsed))}
        >
          {!phone && 'Структура'}
        </Button>
        <label className="search">
          <SearchOutlined />
          <input
            type="search"
            aria-label="Поиск устройств"
            placeholder={phone ? 'Поиск устройств' : 'Обозначение, тип, описание…'}
            value={q}
            onChange={(e) => change({ q: e.target.value, page: null, branch: null }, true, true)}
          />
        </label>
        <Button icon={<FilterOutlined />} aria-label="Фильтры" onClick={() => setDialog('filters')}>
          {!phone && 'Фильтры'}
          {count ? ' (' + count + ')' : ''}
        </Button>
        {q || count || branch ? (
          <Button aria-label="Сбросить фильтры" icon={<CloseOutlined />} onClick={clear}>
            {!phone && 'Сбросить'}
          </Button>
        ) : null}
        <Popover trigger="click" placement="bottomRight" content={controls}>
          <Button aria-label="Колонки" icon={<SettingOutlined />}>
            {!phone && 'Колонки'}
          </Button>
        </Popover>
      </div>
      {!!selection.length && (
        <div className="selection">
          <b>Выбрано {selection.length}</b>
          {admin && !readonly && (
            <Button size="small" onClick={() => setDialog('batch')}>
              Изменить выбранные
            </Button>
          )}
          <Button size="small" icon={<FileTextOutlined />} onClick={() => setDialog('sheets')}>
            Опросный лист
          </Button>
          <Button size="small" type="text" onClick={() => setSelection([])}>
            Снять выбор
          </Button>
        </div>
      )}
      <div className="panes">
        {!compact && !collapsed && <aside className="tree-pane">{structure}</aside>}
        <div className="table-pane">
          {query.isError ? (
            <Alert
              type="error"
              message="Устройства не загружены"
              action={<Button onClick={() => query.refetch()}>Повторить</Button>}
            />
          ) : query.isPending ? (
            <div className="loading">
              <Spin />
            </div>
          ) : (
            <>
              {id && !active ? (
                <Alert
                  type="warning"
                  message="Устройство не найдено в проекте"
                  action={<Button onClick={close}>Закрыть</Button>}
                />
              ) : null}
              <div className="grid-scroll" ref={table} tabIndex={0} aria-label="Реестр устройств">
                <table className="device-grid">
                  <thead>
                    <tr>
                      <th>
                        <Checkbox
                          aria-label="Выбрать страницу"
                          checked={checked > 0 && checked === visible.length}
                          indeterminate={checked > 0 && checked < visible.length}
                          onChange={(e) =>
                            select(
                              visible.map((d) => d.id),
                              e.target.checked,
                            )
                          }
                        />
                      </th>
                      {columns.map((f) => (
                        <th
                          key={f}
                          className={'col-' + f}
                          aria-sort={sort === f ? (desc ? 'descending' : 'ascending') : 'none'}
                        >
                          <button
                            onClick={() =>
                              change({ sort: f, order: sort === f && !desc ? 'desc' : null, page: null })
                            }
                          >
                            {headers[f]} {sort === f && (desc ? <DownOutlined /> : <UpOutlined />)}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((d) => (
                      <tr
                        key={d.id}
                        className={id === d.id ? 'opened' : selected.has(d.id) ? 'marked' : ''}
                        onClick={() => open(d.id)}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            aria-label={'Выбрать ' + d.posDesignation}
                            checked={selected.has(d.id)}
                            onChange={(e) => select([d.id], e.target.checked)}
                          />
                        </td>
                        {columns.map((f) => (
                          <td key={f} className={'col-' + f} title={value(d, f)}>
                            {f === 'posDesignation' ? (
                              <button className="designation">{d.posDesignation}</button>
                            ) : f === 'dataType' ? (
                              <span className={'category ' + category(d)}>{value(d, f)}</span>
                            ) : (
                              value(d, f) || <span className="muted">—</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visible.length && (
                  <Empty description={rows.length ? 'Устройства не найдены' : 'В проекте пока нет устройств'}>
                    {rows.length > 0 && <Button onClick={clear}>Сбросить фильтры</Button>}
                  </Empty>
                )}
              </div>
              <div className="grid-footer">
                <span>
                  Найдено <b>{result.length.toLocaleString('ru-RU')}</b>
                </span>
                <Pagination
                  current={page}
                  total={result.length}
                  pageSize={size}
                  size="small"
                  simple={phone || !!card}
                  showSizeChanger={!phone && !card}
                  pageSizeOptions={[20, 50, 100, 200]}
                  onChange={(p, s) => change({ page: size === s ? p : 1, size: s })}
                />
              </div>
            </>
          )}
        </div>
        {compact && card && <div className="inspector-mask" onClick={close} />}
        {card && (
          <div
            className="inspector-host"
            key={'inspector' + id}
            ref={inspector}
            tabIndex={-1}
            role={compact ? 'dialog' : undefined}
            aria-label={compact ? 'Карточка устройства' : undefined}
            aria-modal={compact || undefined}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.defaultPrevented) close();
            }}
          >
            {card}
          </div>
        )}
      </div>
      {compact && (
        <Drawer
          title="Структура"
          placement="left"
          open={treeOpen}
          onClose={() => setTreeOpen(false)}
          width="min(350px,100vw)"
        >
          {structure}
        </Drawer>
      )}
      {dialog === 'filters' && (
        <Filters
          rows={rows}
          initial={filters}
          close={() => setDialog('')}
          apply={(v) => {
            change({ filters: Object.keys(v).length ? JSON.stringify(v) : null, page: null, branch: null });
            setDialog('');
          }}
        />
      )}
      {(dialog === 'add' || dialog === 'sameSystem') && !readonly && (
        <AddDeviceForm
          visible
          projectId={projectId}
          systemCode={dialog === 'sameSystem' ? active?.systemCode : undefined}
          onCancel={() => setDialog('')}
          onSuccess={() => {
            setDialog('');
            refresh();
          }}
        />
      )}
      {dialog === 'batch' && admin && !readonly && (
        <BatchEditModal
          projectId={projectId}
          visible
          deviceIds={selection}
          onClose={() => setDialog('')}
          onSuccess={() => {
            setSelection([]);
            refresh();
          }}
        />
      )}
      {dialog === 'sheets' && (
        <QuestionnaireModal
          projectId={projectId}
          visible
          deviceIds={selection}
          onClose={() => setDialog('')}
        />
      )}
    </section>
  );
}
