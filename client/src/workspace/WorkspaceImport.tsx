import { useState } from 'react';
import { Alert, Button, Space } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { useDraft } from './location';
import { base, Props } from './pilot';

type Mapping = Record<string, string>;
type Report = {
  token: string;
  headers: string[];
  fields: Array<{ key: string; label: string }>;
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
  return <ImportPanel key={props.project} project={props.project} />;
}

function ImportPanel({ project }: Pick<Props, 'project'>) {
  const cache = useQueryClient();
  const [kind, setKind] = useState('kip');
  const [file, setFile] = useState<File>();
  const [mapping, setMapping] = useState<Mapping>({});
  const [report, setReport] = useState<Report>();
  const [stage, setStage] = useState<'preview' | 'apply' | 'changed'>('changed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const assign = kind === 'assign';
  useDraft(false, busy);

  function reset(next?: File) {
    setFile(next);
    setReport(undefined);
    setStage('changed');
    setMapping({});
    setError('');
  }

  async function submit(action: 'preview' | 'apply') {
    const form = new FormData();
    form.append('kind', kind);
    form.append('action', action);
    if (file) form.append('file', file);
    form.append('columnMap', JSON.stringify(mapping));
    setBusy(true);
    setError('');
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
      setError((e as { response?: { data?: { message?: string } } }).response?.data?.message ||
        'Не удалось получить результат. Повторите проверку.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface" style={{ padding: 20, minWidth: 0 }} aria-label="Импорт CSV">
      <h2>Импорт в текущий проект</h2>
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
        {!assign && (
          <input key={kind} type="file" accept=".csv" aria-label="Файл CSV" disabled={busy}
            onChange={(event) => reset(event.target.files?.[0])} />
        )}
        <Button disabled={!assign && !file} loading={busy} onClick={() => submit('preview')}>
          Проверить
        </Button>
      </Space>
      <p>
        {assign
          ? 'Категория сигнала должна совпадать со схемой подключения КИП или категорией ЗРА. Добавится по одному сигналу для каждой отсутствующей связи.'
          : 'CSV в UTF-8 до 10 МБ. Разделитель — запятая или точка с запятой. Сначала проверьте сопоставление столбцов.'}
      </p>
      {!assign && <p>
        {kind === 'signals'
          ? 'Нужны категория, вид (AI, AO, DI, DO) и описание. Повторы по названию и виду пропускаются.'
          : 'Нужны позиция и тип устройства. Для ЗРА тип по умолчанию — «Запорная арматура». Существующие позиции пропускаются.'}
      </p>}
      {error && <Alert type="error" message={error} />}
      {report && stage === 'changed' && <Alert type="info" message="Повторите проверку перед загрузкой." />}
      {report && stage !== 'changed' && (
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
          {report.notes.length > 0 && (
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
              {report.fields.map(({ key, label }) => (
                <tr key={key}>
                  <td>{label}</td>
                  <td>
                    <select aria-label={label} disabled={busy} style={{ width: '100%' }}
                      value={mapping[key] || ''} onChange={(event) => {
                        setStage('changed');
                        setMapping({ ...mapping, [key]: event.target.value });
                      }}>
                      <option value="">Пропустить</option>
                      {report.headers.map((name) => <option key={name}>{name}</option>)}
                    </select>
                  </td>
                  {report.sampleData.map((row, i) => <td key={i}>{row[mapping[key]] || '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
