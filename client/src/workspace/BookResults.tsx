import { useState, type ReactNode } from 'react';
import { Button, Pagination } from 'antd';
import type { BookKind, BookOptions, BookReport, ImportChange } from './workbookTypes';

export const profileNames: Record<BookKind, string> = {
  auto: 'Определить автоматически', 'list-kip': 'Перечень КИП', 'list-zra': 'Перечень ЗРА', p7: 'П7',
  kip: 'КИП', zra: 'ЗРА', signals: 'Сигналы',
};
const statuses: Record<ImportChange['status'], string> = {
  new: 'Добавление', update: 'Обновление', conflict: 'Конфликт', missing: 'Нет в книге',
  rename: 'Переименование', removedSignal: 'Снятие сигнала',
};
const levels = { error: 'Ошибка', warning: 'Предупреждение', info: 'Сведения' };
const types = ['DI', 'DO', 'AI', 'AO'];
const pageSize = 20;

type GridProps<T> = {
  rows: T[];
  headings: string[];
  cells: (row: T) => ReactNode[];
  filter?: (row: T) => string;
  total?: (rows: T[]) => ReactNode[];
};

function Grid<T>({ rows, headings, cells, filter, total }: GridProps<T>) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  if (!rows.length) return <p>Нет записей.</p>;
  const groups = new Map<string, number>();
  if (filter) {
    for (const row of rows) {
      const name = filter(row);
      if (name) groups.set(name, (groups.get(name) || 0) + 1);
    }
  }
  const term = search.trim().toLowerCase();
  const visible = rows.filter(row => (!category || filter?.(row) === category) &&
    (!term || JSON.stringify(row).toLowerCase().includes(term)));
  const renderRow = (values: ReactNode[]) => values.map((value, i) =>
    <td key={i}>{value === '' || value == null ? '—' : value}</td>);
  const start = (page - 1) * pageSize;
  return <>
    <div className="book-controls">
      <input type="search" aria-label="Поиск в таблице" placeholder="Поиск в таблице" value={search}
        onChange={event => { setSearch(event.target.value); setPage(1); }} />
      {!!groups.size && <select aria-label="Фильтр строк" value={category}
        onChange={event => { setCategory(event.target.value); setPage(1); }}>
        <option value="">Все ({rows.length})</option>
        {Array.from(groups, ([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
      </select>}
      <span>Найдено · {visible.length}</span>
      {visible.length > pageSize && <Pagination size="small" showSizeChanger={false} pageSize={pageSize}
        current={page} total={visible.length} onChange={setPage} />}
    </div>
    {!!visible.length && <div className="eng-scroll">
      <table className="eng-table">
        <thead><tr>{headings.map((title, i) => <th key={i}>{title}</th>)}</tr></thead>
        <tbody>{visible.slice(start, start + pageSize).map((row, i) =>
          <tr key={start + i}>{renderRow(cells(row))}</tr>)}</tbody>
        {total && <tfoot><tr>{renderRow(total(visible))}</tr></tfoot>}
      </table>
    </div>}
  </>;
}

type Cabinet = BookReport['cabinets'][number];
function cabinetCells(row: Cabinet) {
  return [row.name, ...row.io, ...row.reserved, ...row.modules, row.typical];
}
function Cabinets({ report }: { report: BookReport }) {
  const sum = (rows: Cabinet[], column: 'io' | 'reserved' | 'modules') =>
    types.map((_, i) => rows.reduce((count, row) => count + row[column][i], 0));
  return <>
    <p>Резерв · {report.reserve}%. Модули по шкафам округляются вверх. Вместимость модуля DI — 20, DO — 16, AI — 8, AO — 6 каналов.
      NET и VAR не занимают физические каналы.</p>
    <Grid rows={report.cabinets} cells={cabinetCells} headings={['Шкаф', ...types,
      ...types.map(type => type + ' с резервом'), ...types.map(type => 'Мод. ' + type), 'Типовые']}
      total={rows => cabinetCells({ name: 'Итого по выборке', io: sum(rows, 'io'), reserved: sum(rows, 'reserved'),
        modules: sum(rows, 'modules'), typical: rows.reduce((count, row) => count + row.typical, 0) })} />
  </>;
}

function Equipment({ rows }: { rows: BookReport['equipment'] }) {
  const parents = new Map(rows.map(row => [row.tag, row.parent]));
  function hierarchy(tag: string) {
    const path: string[] = [];
    const seen = new Set([tag]);
    let parent = parents.get(tag);
    while (parent) {
      if (seen.has(parent)) {
        path.push('Циклическая связь');
        break;
      }
      seen.add(parent);
      path.push(parent);
      parent = parents.get(parent);
    }
    return path.reverse().join(' / ');
  }
  return <Grid rows={rows} filter={row => row.category}
    headings={['Строка', 'Участок', 'Иерархия', 'Тэг', 'Наименование', 'Категория', 'Группа', 'Статус']}
    cells={row => [row.row, row.area, hierarchy(row.tag), row.tag, row.name, row.category, row.group, row.status]} />;
}

type ResultsProps = {
  report: BookReport;
  preview: boolean;
  changed: boolean;
  busy: boolean;
  options: BookOptions[];
  edit: (index: number, next: BookOptions) => void;
  accepted: string[];
  setAccepted: (keys: string[]) => void;
};
type Match = BookReport['matches'][number];

export function BookResults({ report, preview, changed, busy, options, edit, accepted, setAccepted }: ResultsProps) {
  const [tab, setTab] = useState(report.problems.length ? 'problems' : preview ? 'changes'
    : report.matches.length ? 'matches' : report.cabinets.length ? 'cabinets' : 'history');
  const [onlyPairs, setOnlyPairs] = useState(false);
  const pairs = report.matches.filter(row => row.aliases.length);
  const tabs: Array<[string, string, number]> = [
    ['problems', 'Замечания', report.problems.length],
    ['matches', 'Сопоставление', report.matches.length],
    ['equipment', 'Оборудование', report.equipment.length],
    ['templates', 'Шаблоны П7', report.templates.length],
    ['signals', 'Сигналы', report.signals.length],
    ['cabinets', 'Шкафы и модули', report.cabinets.length],
    ['history', 'История', report.history.length],
  ];
  if (preview) tabs.splice(1, 0, ['changes', 'Изменения', report.changes.length]);

  function decision(row: ImportChange) {
    if (row.status === 'missing') return 'Сохранить в проекте';
    if (row.status === 'new') return 'Автоматически';
    return <label><input type="checkbox" aria-label={'Принять ' + row.tag} disabled={busy || changed}
      checked={accepted.includes(row.key)} onChange={event => setAccepted(event.target.checked ?
        [...accepted, row.key] : accepted.filter(key => key !== row.key))} /> Принять</label>;
  }

  function primary(row: Match) {
    const index = report.files.findIndex(info => info.kind === row.kind);
    const option = options[index];
    const info = report.files[index];
    if (!preview || !row.aliases.length || !option) return row.tag;
    const canChoose = (option.kind === 'auto' || option.kind === info.kind) &&
      (!option.sheet || option.sheet === info.sheet) && (!option.header || option.header === info.header) &&
      (option.mapping?.posDesignation ?? info.mapping?.posDesignation) === info.mapping?.posDesignation;
    return <select aria-label={'Основной тэг, строка ' + row.row} disabled={busy || !canChoose}
      value={option.primary?.[row.row] || row.tag}
      onChange={event => edit(index, { ...option, primary: { ...option.primary, [row.row]: event.target.value } })}>
      {[row.tag, ...row.aliases].map(tag => <option key={tag}>{tag}</option>)}
    </select>;
  }

  function extra(row: Match) {
    const items = Object.entries(row.extra || {});
    return items.length ? <details>
      <summary>Доп. поля ({items.length})</summary>
      <dl>{items.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    </details> : '—';
  }

  const count = (type: string) => report.signals.filter(signal => signal.type === type).length;
  return <div className="book-results">
    <div className="book-controls book-stats">
      <strong>Групп · {report.groups}</strong><span>Описаний сигналов · {report.definitions}</span>
      <strong>В П7</strong>
      {[...types, 'NET', 'VAR'].map(type => <span key={type}>{type} · {count(type)}</span>)}
    </div>
    <div className="book-controls">
      {tabs.map(([id, title, size]) => <Button key={id} aria-pressed={tab === id} size="small"
        type={tab === id ? 'primary' : 'default'} onClick={() => setTab(id)}>{title} · {size}</Button>)}
    </div>
    {tab === 'problems' && <>
      <p>Дубли тэгов и переменных попадают в список конфликтов. Значения остаются в источнике, в паспорте поля пусты до разрешения конфликта.</p>
      <Grid rows={report.problems} filter={row => levels[row.level]} headings={['Уровень', 'Лист', 'Строка', 'Замечание']}
        cells={row => [<strong className={'book-' + row.level}>{levels[row.level]}</strong>, row.sheet, row.row || '—', row.message]} />
    </>}
    {tab === 'changes' && <>
      <p>Отмечайте только те изменения, которые нужно перенести. Снятие сигнала удаляет назначение. Проверьте затронутые документы и контуры.</p>
      <Grid rows={report.changes} filter={row => statuses[row.status]} headings={['Решение', 'Позиция', 'Изменение', 'Подробности', 'Документы', 'Контуры']}
        cells={row => [decision(row), row.tag, statuses[row.status], row.details?.join(' · '), row.documents?.join(', '), row.loops]} />
    </>}
    {tab === 'matches' && <>
      {!!pairs.length && <div className="book-controls">
        <label><input type="checkbox" checked={onlyPairs} onChange={event => setOnlyPairs(event.target.checked)} />
          {' '}Только составные тэги ({pairs.length})</label>
        {preview && <small>По умолчанию основной тэг последний. После смены основного тэга повторите проверку.</small>}
      </div>}
      <Grid key={String(onlyPairs)} rows={onlyPairs ? pairs : report.matches} filter={row => row.match}
        headings={['Профиль', 'Строка', 'Основной тэг', 'Другие тэги', 'Связь с П7', 'Оборудование, строка', 'Владельцы', 'Строки сигналов', 'Данные']}
        cells={row => [profileNames[row.kind as BookKind], row.row, primary(row), row.aliases.join(', '),
          row.match, row.equipment || '—', row.owners.join(', '), row.signals.join(', '), extra(row)]} />
    </>}
    {tab === 'equipment' && <Equipment rows={report.equipment} />}
    {tab === 'templates' && <Grid rows={report.templates} filter={row => row.group}
      headings={['Строка', 'Группа', 'Сигнал', 'Тип', 'Компонент', 'Суффикс', 'Шаблон тэга', 'Ед.', 'Основание', 'Описание']}
      cells={row => [row.row, row.group, row.name, row.type, row.component, row.suffix, row.template, row.unit, row.basis, row.description]} />}
    {tab === 'signals' && <Grid rows={report.signals} filter={row => row.type}
      headings={['Строка', 'Владелец', 'Компонент', 'Электрический тэг', 'Переменная', 'Тип', 'Шкаф', 'Группа', 'Сигнал']}
      cells={row => [row.row, row.owner, row.component, row.electrical, row.variable, row.type, row.cabinet, row.group, row.name]} />}
    {tab === 'cabinets' && <Cabinets report={report} />}
    {tab === 'history' && <Grid rows={report.history} filter={row => row.actor}
      headings={['№', 'Дата', 'Автор', 'Результат']} cells={row => [row.id, row.recorded, row.actor, row.summary]} />}
  </div>;
}
