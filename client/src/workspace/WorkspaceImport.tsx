import { useState } from 'react';
import { Alert, Button, Space } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { useDraft } from './location';
import { base, download, Props, useProjectData } from './pilot';
import EngineeringImport from './EngineeringImport';
import './csvImport.css';

type Mapping = Record<string, string>;
type Field = {
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
  example: string;
  format: string;
  default: string;
  values: string[];
};
type Schema = { fields: Field[]; format: string; duplicates: string };
type Report = {
  missing: string[];
  shared: string[];
  unused: string[];
  rowErrors: Array<{ line: number; key: string; column: string; problem: string; action: string }>;
  token: string;
  headers: string[];
  fields: Field[];
  sampleData: Mapping[];
  mapping: Mapping;
  notes: string[];
  total: number;
  added: number;
  invalid: number;
  duplicates: number;
};

export default function WorkspaceImport(props: Props) {
  if (!props.admin || props.readonly) {
    return <Alert type="info" message="Импорт доступен администратору в режиме редактирования." />;
  }
  return <ImportModes key={props.project} project={props.project} />;
}

function ImportModes({ project }: Pick<Props, 'project'>) {
  const [excel, setExcel] = useState(false);
  const [busy, setBusy] = useState(false);
  useDraft(false, busy);
  const Panel = excel ? EngineeringImport : ImportPanel;
  return (
    <section className="surface csv-import" aria-label="Импорт в текущий проект">
      <div className="csv-actions">
        <h2>Импорт в текущий проект</h2>
        <Button disabled={busy} aria-pressed={!excel} type={!excel ? 'primary' : 'default'} onClick={() => setExcel(false)}>CSV</Button>
        <Button disabled={busy} aria-pressed={excel} type={excel ? 'primary' : 'default'} onClick={() => setExcel(true)}>Книги Excel</Button>
      </div>
      <Panel project={project} busy={busy} setBusy={setBusy} />
    </section>
  );
}

function CSVGuide({ project, kind }: { project: number; kind: string }) {
  const schema = useProjectData<Schema>(project, 'import/schema', { kind });
  const [downloading, setDownloading] = useState('');
  const [failed, setFailed] = useState(false);
  async function template(variant: 'minimal' | 'full') {
    setFailed(false);
    setDownloading(variant);
    try {
      await download(project, 'import/template', kind + '-' + variant + '.csv', { kind, variant });
    } catch {
      setFailed(true);
    } finally {
      setDownloading('');
    }
  }
  if (schema.isError) {
    return <Alert type="warning" message="Не удалось получить требования к CSV."
      action={<Button onClick={() => schema.refetch()}>Повторить</Button>} />;
  }
  if (!schema.data) return <p>Загружаем требования к CSV…</p>;
  const { fields, format, duplicates } = schema.data;
  const required = fields.filter(field => field.required);
  const defaults = fields.filter(field => field.default);
  return (
    <div className="csv-guide">
      <div className="csv-actions">
        <strong>Скачать шаблон CSV</strong>
        <Button disabled={!!downloading} loading={downloading === 'minimal'} onClick={() => template('minimal')}>
          Только обязательные ({required.length})
        </Button>
        <Button disabled={!!downloading} loading={downloading === 'full'} onClick={() => template('full')}>
          Все столбцы ({fields.length})
        </Button>
      </div>
      {failed && <Alert type="error" message="Не удалось скачать шаблон. Повторите попытку." />}
      <p>{format} {duplicates}</p>
      <div className="csv-actions">
        <strong>Обязательные поля</strong>
        {required.map(field => (
          <span key={field.key}>{field.label}{field.values?.length ? ' (' + field.format + ')' : ''}</span>
        ))}
      </div>
      <p>Пример строки <code>{required.map(field => field.example).join(';')}</code></p>
      {!!defaults.length && <p>Если поле пустое, подставим {defaults.map(field =>
        '«' + field.default + '» для поля «' + field.label + '»').join(', ')}.</p>}
      <details>
        <summary>Все поля, варианты заголовков и примеры ({fields.length})</summary>
        <div className="eng-scroll">
          <table className="eng-table">
            <thead><tr><th>Заголовок</th><th>Другие варианты</th><th>Формат</th><th>Пример</th><th>По умолчанию</th></tr></thead>
            <tbody>{fields.map(field => (
              <tr key={field.key}>
                <td>{field.label}{field.required && <strong> · обязательно</strong>}</td>
                <td>{field.aliases.filter(name => name !== field.label).join(', ') || '—'}</td>
                <td>{field.format}</td><td>{field.example}</td><td>{field.default || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function ColumnWarnings({ report, mapping, changed }: { report: Report; mapping: Mapping; changed: boolean }) {
  const columns = Object.values(mapping);
  const unused = changed ? report.headers.filter(name => !columns.includes(name)) : report.unused;
  const shared = changed ? report.headers.filter(name => columns.indexOf(name) !== columns.lastIndexOf(name)) : report.shared;
  const missing = report.fields.filter(field => field.required && !mapping[field.key]);
  return <>
    {!!missing.length && <Alert type="error" message="Не сопоставлены обязательные поля"
      description={'Выберите столбцы в таблице или добавьте их в CSV. Нужны ' + missing.map(field => '«' + field.label + '»').join(', ') + '.'} />}
    {!!unused.length && <Alert type="warning" message={'Не используются · ' + unused.join(', ')}
      description="Значения этих столбцов не попадут в проект. При необходимости выберите их в таблице." />}
    {!!shared.length && <Alert type="warning" message={'Несколько полей используют один столбец · ' + shared.join(', ')}
      description="Проверьте выделенные поля. В них попадут одинаковые данные." />}
  </>;
}

function ImportPanel({ project, busy, setBusy }: { project: number; busy: boolean; setBusy: (value: boolean) => void }) {
  const cache = useQueryClient();
  const [kind, setKind] = useState('kip');
  const [file, setFile] = useState<File>();
  const [mapping, setMapping] = useState<Mapping>({});
  const [report, setReport] = useState<Report>();
  const [stage, setStage] = useState<'preview' | 'apply' | 'changed'>('changed');
  const [error, setError] = useState<{ title: string; message: string }>();
  const assign = kind === 'assign';

  function reset(next?: File) {
    setFile(next);
    setReport(undefined);
    setStage('changed');
    setMapping({});
    setError(undefined);
  }

  async function submit(action: 'preview' | 'apply') {
    const form = new FormData();
    form.append('kind', kind);
    form.append('action', action);
    if (file) form.append('file', file);
    form.append('columnMap', JSON.stringify(mapping));
    setBusy(true);
    setError(undefined);
    try {
      const { data } = await apiClient.post<Report>(base(project) + 'import', form, {
        headers: {
          'Content-Type': 'multipart/form-data',
          ...(action === 'apply' && report ? { 'If-Match': report.token } : {}),
        },
      });
      setReport(data);
      setMapping({ ...data.mapping, ...mapping });
      setStage(action);
      if (action === 'apply') {
        await cache.invalidateQueries({ queryKey: ['project', project] });
      }
    } catch (e) {
      setStage('changed');
      const failure = (e as { response?: { data?: { message?: string; error?: { code?: string } } } }).response?.data;
      const code = failure?.error?.code || '';
      const title = code === 'CSV_MAPPING' ? 'Сопоставление полей'
        : code === 'CSV_ROW' ? 'Ошибка в строке'
        : code.startsWith('CSV_') ? 'Структура CSV' : 'Не удалось завершить импорт';
      setError({ title, message: failure?.message || 'Повторите проверку.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Space wrap>
        <label>
          Данные{' '}
          <select disabled={busy} value={kind} onChange={(event) => {
            reset();
            setKind(event.target.value);
          }}>
            <option value="kip">Приборы КИП</option>
            <option value="zra">Арматура ЗРА</option>
            <option value="signals">Каталог сигналов</option>
            <option value="assign">Назначение по категориям</option>
          </select>
        </label>
      </Space>
      {assign
        ? <p>Категория сигнала должна совпадать со схемой подключения КИП или категорией ЗРА. Добавится по одному сигналу для каждой отсутствующей связи.</p>
        : <CSVGuide key={kind} project={project} kind={kind} />}
      <div className="csv-actions">
        {!assign && <input key={kind} type="file" accept=".csv" aria-label="Файл CSV" disabled={busy}
          onChange={(event) => reset(event.target.files?.[0])} />}
        <Button disabled={!assign && !file} loading={busy} onClick={() => submit('preview')}>
          Проверить
        </Button>
      </div>
      {error && <Alert type="error" message={error.title} description={error.message} />}
      {report && !assign && <ColumnWarnings mapping={mapping} report={report} changed={stage === 'changed'} />}
      {report && stage === 'changed' && <Alert type="info" message="Повторите проверку перед загрузкой." />}
      {report && stage !== 'changed' && !report.missing.length && (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Alert type={report.invalid ? 'error' : stage === 'apply' ? 'success' : 'info'}
            message={`Всего ${report.total} · ${stage === 'apply' ? 'Добавлено' : 'К добавлению'} ${report.added} · Повторов ${report.duplicates} · Ошибок ${report.invalid}`}
            description={report.invalid ? 'Исправьте ошибки и повторите проверку. Изменения не внесены.' : undefined}
            action={stage === 'preview' && !report.invalid && report.added > 0 && (
              <Button type="primary" disabled={busy} onClick={() => submit('apply')}>
                {`Применить (${report.added})`}
              </Button>
            )}
          />
          {!!report.rowErrors.length && (
            <div className="eng-scroll">
              <table className="eng-table">
                <caption style={{ captionSide: 'top' }}>Ошибки в строках · первые 30</caption>
                <thead><tr><th>Строка</th><th>Столбец</th><th>Проблема</th><th>Как исправить</th></tr></thead>
                <tbody>{report.rowErrors.map(issue => (
                  <tr key={issue.line}>
                    <td>{issue.line}</td><td>{issue.column || '—'}</td><td>{issue.problem}</td><td>{issue.action}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {!report.rowErrors.length && report.notes.length > 0 && (
            <details open>
              <summary>Подробности · первые 30 сообщений</summary>
              <ul>{report.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
            </details>
          )}
        </Space>
      )}
      {report && !assign && (
        <div className="eng-scroll">
          <table className="eng-table">
            <caption style={{ captionSide: 'top' }}>Сопоставление столбцов и первые строки CSV</caption>
            <thead>
              <tr>
                <th>Поле проекта</th>
                <th>Столбец CSV</th>
                {report.sampleData.map((_, i) => <th key={i}>Пример {i + 1}</th>)}
              </tr>
            </thead>
            <tbody>
              {report.fields.map(({ key, label, required }) => {
                const column = mapping[key];
                const missing = required && !column;
                const invalid = missing || (stage !== 'changed' && report.rowErrors.some(issue => issue.key === key));
                const shared = !!column && Object.values(mapping).filter(name => name === column).length > 1;
                return <tr key={key} className={invalid ? 'csv-invalid' : shared ? 'csv-shared' : ''}>
                  <td>{label}{required && <strong> · обязательно</strong>}{shared && <small> · общий столбец</small>}</td>
                  <td>
                    <select aria-label={label} aria-invalid={invalid} disabled={busy} style={{ width: '100%' }}
                      value={mapping[key] || ''} onChange={(event) => {
                        setStage('changed');
                        setError(undefined);
                        setMapping({ ...mapping, [key]: event.target.value });
                      }}>
                      <option value="">{required ? 'Выберите столбец' : 'Пропустить'}</option>
                      {report.headers.map((name) => <option key={name}>{name}</option>)}
                    </select>
                  </td>
                  {report.sampleData.map((row, i) => <td key={i}>{column ? row[column] || '—' : '—'}</td>)}
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
