import { useState } from 'react';
import { Alert, Button } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { base, download, useProjectData } from './pilot';
import { BookResults, profileNames } from './BookResults';
import type { BookInfo, BookKind, BookOptions, BookReport } from './workbookTypes';
import './engineeringImport.css';

const path = 'import/books';

function Columns({ info, options, edit }: {
  info: BookInfo;
  options: BookOptions;
  edit: (options: BookOptions) => void;
}) {
  const { sheets, columns, fields, examples, hidden } = info;
  if (info.kind === 'p7') {
    return <small>П7 · {sheets.join(', ')}. Скрытых строк на листе «{info.sheet}» — {hidden}.</small>;
  }
  const sheet = options.sheet ?? info.sheet;
  const header = options.header ?? info.header;
  const mapping = { ...info.mapping, ...options.mapping };
  const valid = sheet === info.sheet && header === info.header;
  const selected = Object.values(mapping);
  const missing = fields?.some(field => field.required && !mapping[field.key]);
  return <>
    <div className="book-controls">
      <label>Лист{' '}
        <select value={sheet} onChange={event => edit({ kind: info.kind, sheet: event.target.value })}>
          {sheets.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>Строка заголовков{' '}
        <input type="number" min="1" max="1048576" value={header || ''}
          onChange={event => edit({ kind: info.kind, sheet, header: Number(event.target.value) })} />
      </label>
      {valid && <small>Скрытых строк — {hidden}</small>}
    </div>
    {valid && fields && columns && (
      <details open={missing || undefined}>
        <summary>Столбцы и первые строки · {columns.length}</summary>
        <div className="eng-scroll">
          <table className="eng-table">
            <thead><tr><th>Поле проекта</th><th>Столбец Excel</th>
              {examples?.map((_, i) => <th key={i}>Пример {i + 1}</th>)}
            </tr></thead>
            <tbody>{fields.map(field => {
              const index = mapping[field.key] || 0;
              const invalid = !index ? field.required : selected.indexOf(index) !== selected.lastIndexOf(index);
              return <tr key={field.key} className={invalid ? 'csv-invalid' : ''}>
                <td>{field.label}{field.required && <strong> · обязательно</strong>}</td>
                <td><select aria-label={field.label} value={index} aria-invalid={invalid} onChange={event => edit({
                  ...options, mapping: { ...options.mapping, [field.key]: Number(event.target.value) },
                  primary: field.key === 'posDesignation' ? undefined : options.primary,
                })}>
                  <option value={0}>{field.required ? 'Выберите столбец' : 'Пропустить'}</option>
                  {columns.map((column, i) => <option key={i} value={i + 1}>{column}</option>)}
                </select></td>
                {examples?.map((row, i) => <td key={i}>{row[index - 1] || '—'}</td>)}
              </tr>;
            })}</tbody>
          </table>
        </div>
      </details>
    )}
  </>;
}

function Sources({ project, report }: { project: number; report: BookReport }) {
  const [pending, setPending] = useState('');
  const [failed, setFailed] = useState(false);
  async function exportBook(kind: BookKind | 'registry') {
    setPending(kind);
    setFailed(false);
    try {
      if (kind === 'registry') {
        await download(project, 'signals/export', 'Сигналы_' + project + '.xlsx', { format: 'xlsx' });
      } else {
        await download(project, path + '/export', kind + '-project-' + project + '.xlsx', { kind });
      }
    } catch {
      setFailed(true);
    } finally {
      setPending('');
    }
  }
  return <>
    {report.sources.map(source => (
      <div className="book-controls" key={source.kind}>
        <strong>{profileNames[source.kind]}</strong>
        <span>{source.name}</span>
        <span>Строк · {source.rows}</span>
        <Button size="small" disabled={!!pending} loading={pending === source.kind}
          onClick={() => exportBook(source.kind)}>Скачать с данными проекта</Button>
      </div>
    ))}
    {!!report.sources.length && <div className="book-controls">
      <small>Excel пересчитает формулы при открытии. Индивидуальные изменения сигналов вне групп П7 смотрите в реестре.</small>
      <Button size="small" disabled={!!pending} loading={pending === 'registry'}
        onClick={() => exportBook('registry')}>Реестр сигналов XLSX</Button>
    </div>}
    {failed && <Alert type="error" message="Не удалось выгрузить книгу. Повторите попытку." />}
  </>;
}

type Props = { project: number; busy: boolean; setBusy: (value: boolean) => void };

export default function EngineeringImport({ project, busy, setBusy }: Props) {
  const cache = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [options, setOptions] = useState<BookOptions[]>([]);
  const [review, setReview] = useState<BookReport>();
  const [changed, setChanged] = useState(false);
  const [acknowledge, setAcknowledge] = useState(false);
  const [accepted, setAccepted] = useState<string[]>([]);
  const [reserve, setReserve] = useState('');
  const [savedReserve, setSavedReserve] = useState<number>();
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const saved = useProjectData<BookReport>(project, path, savedReserve === undefined ? {} : { reserve: savedReserve });
  const report = files.length ? review : saved.data;
  const errors = review?.problems.filter(item => item.level === 'error').length || 0;
  const warnings = review?.problems.filter(item => item.level === 'warning').length || 0;
  const validReserve = reserve === '' || (Number.isInteger(+reserve) && +reserve >= 0 && +reserve <= 100);
  const validOptions = options.every(item => item.header === undefined ||
    (Number.isInteger(item.header) && item.header >= 1 && item.header <= 1048576));
  const ready = !busy && !changed && !!review?.token && !errors && (!warnings || acknowledge);

  function resetDecisions() {
    setAccepted([]);
    setAcknowledge(false);
    setError('');
    setSummary('');
  }
  function choose(next: File[]) {
    resetDecisions();
    setReview(undefined);
    setChanged(false);
    if (next.length > 6 || next.some(file => !/\.xlsx$/i.test(file.name))) {
      setError('Выберите до шести файлов с расширением .xlsx.');
      next = [];
    } else if (next.some(file => file.size > 32 * 1024 ** 2) || next.reduce((sum, file) => sum + file.size, 0) > 64 * 1024 ** 2) {
      setError('Превышен лимит. Допускается 32 МиБ на файл и 64 МиБ на все книги.');
      next = [];
    }
    setFiles(next);
    setOptions(next.map(() => ({ kind: 'auto' })));
  }
  function edit(index: number, next: BookOptions) {
    resetDecisions();
    setChanged(true);
    setOptions(prev => prev.map((item, i) => i === index ? next : item));
  }
  async function submit(action: 'preview' | 'apply') {
    if (!files.length || !validReserve || !validOptions || busy || (action === 'apply' && !ready)) return;
    const form = new FormData();
    for (const file of files) form.append('file', file);
    form.append('action', action);
    form.append('options', JSON.stringify(options));
    if (reserve !== '') form.append('reserve', String(Number(reserve)));
    if (action === 'apply') {
      form.append('accept', JSON.stringify(accepted));
      if (acknowledge) form.append('acknowledge', 'yes');
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.post<BookReport | { applied: true; summary: string }>(base(project) + path, form, {
        headers: {
          'Content-Type': 'multipart/form-data',
          ...(action === 'apply' && review ? { 'If-Match': review.token } : {}),
        },
      });
      if (action === 'preview' && 'files' in data) {
        resetDecisions();
        setReview(data);
        setChanged(false);
      } else if (action === 'apply' && data.applied) {
        choose([]);
        setSummary('summary' in data ? data.summary : 'Данные проекта сохранены.');
        setSavedReserve(undefined);
        setReserve('');
        await cache.invalidateQueries({ queryKey: ['project', project] });
      } else {
        setChanged(true);
        setError('Сервер не подтвердил операцию. Повторите проверку.');
      }
    } catch (e) {
      setChanged(true);
      setError((e as { response?: { data?: { message?: string } } }).response?.data?.message ||
        'Не удалось получить результат. Проверьте книги ещё раз.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="book-import" aria-label="Импорт книг Excel">
      <p>Выберите до шести книг XLSX, по одной на профиль. Лимит — 32 МиБ на книгу и 64 МиБ суммарно. Запись начнётся только после проверки и применения.</p>
      <details className="book-guide">
        <summary>Профили и требования к книгам</summary>
        <p>КИП и ЗРА — листы «Перечень КИП» и «Перечень ЗРА». Заголовки во второй строке, служебная строка нумерации пропускается. Включены и скрытые фильтром строки.</p>
        <p>П7 — листы «Оборудование» и «Группы сигналов». Сигналы и потребность в модулях рассчитываются по данным книги.</p>
        <p>Для обычных таблиц выберите профиль вручную. КИП требует позицию и тип прибора, ЗРА — позицию, сигналы — категорию, вид и описание.
          Виды сигналов — DI, DO, AI, AO, NET и VAR. После проверки можно выбрать лист, строку заголовков и столбцы. Тэги в одной ячейке разделите переносами строк.</p>
        <p>Автоопределение ищет листы перечней КИП, ЗРА и П7, затем сравнивает заголовки с полями проекта. Перед загрузкой пересчитайте и сохраните формулы в Excel.</p>
      </details>
      <fieldset disabled={busy}>
        <div className="book-controls">
          <input type="file" multiple accept=".xlsx" aria-label="Файлы Excel"
            onChange={event => { choose(Array.from(event.target.files || [])); event.target.value = ''; }} />
          <label>Резерв, %{' '}
            <input type="number" min="0" max="100" placeholder="Из книги" value={reserve} aria-invalid={!validReserve}
              onChange={event => {
                setReserve(event.target.value);
                if (review) { setChanged(true); resetDecisions(); }
              }} />
          </label>
          {!files.length && <Button disabled={busy || !validReserve} onClick={() => setSavedReserve(reserve === '' ? undefined : +reserve)}>
            Пересчитать
          </Button>}
        </div>
        {!validReserve && <p role="alert">Введите целое число от 0 до 100 или оставьте резерв из книги.</p>}
        {files.map((file, i) => {
          const option = options[i];
          const info = review?.files[i];
          return <div key={i} className="book-file">
            <div className="book-controls">
              <strong>{file.name}</strong>
              <label>Профиль{' '}
                <select aria-label={'Профиль ' + file.name} value={option.kind}
                  onChange={event => edit(i, { kind: event.target.value as BookKind })}>
                  {Object.entries(profileNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              {info && option.kind === 'auto' && <span>Определён профиль · {profileNames[info.kind]}</span>}
            </div>
            {info && (option.kind === 'auto' || option.kind === info.kind) &&
              <Columns options={option} info={info} edit={next => edit(i, next)} />}
          </div>;
        })}
        {!validOptions && <p role="alert">Укажите номер строки заголовков от 1 до 1 048 576.</p>}
        {!!files.length && <div className="book-controls">
          <Button type="primary" disabled={busy || !validReserve || !validOptions} onClick={() => submit('preview')}>Проверить книги</Button>
          <Button disabled={busy} onClick={() => choose([])}>Вернуться к проекту</Button>
        </div>}
      </fieldset>
      {error && <Alert type="error" message={error} />}
      {busy && <p role="status">Обрабатываем книги…</p>}
      {summary && <Alert type="success" message="Импорт выполнен" description={summary} />}
      {review && changed && <Alert type="info" message="Данные проверки устарели. Проверьте книги ещё раз." />}
      {!files.length && <>
        <h3>Сохранённые данные проекта</h3>
        {saved.isError ? <Alert type="error" message="Не удалось загрузить данные проекта."
          action={<Button onClick={() => saved.refetch()}>Повторить</Button>} /> :
          !saved.data ? <p>Загружаем данные…</p> : <Sources project={project} report={saved.data} />}
      </>}
      {review && !changed && <Alert type={errors ? 'error' : warnings ? 'warning' : 'info'}
        message={'Предпросмотр · ошибок ' + errors + ' · предупреждений ' + warnings + ' · изменений ' + review.changes.length}
        description={errors ? 'Исправьте ошибки и повторите проверку.' :
          'Новые позиции добавятся автоматически. Для других изменений отметьте нужные строки во вкладке «Изменения». Отсутствующие позиции сохранятся.'} />}
      {report && <BookResults key={review ? 'review-' + review.token : 'saved'} report={report} preview={!!review}
        busy={busy} changed={changed} options={options} edit={edit} accepted={accepted} setAccepted={setAccepted} />}
      {review && !changed && <div className="book-controls book-confirm">
        <small>Для каждого выбранного профиля сохраняется вся новая книга. Ранее загруженный шаблон этого профиля будет заменён.</small>
        {!!warnings && <label><input type="checkbox" disabled={busy} checked={acknowledge}
          onChange={event => setAcknowledge(event.target.checked)} /> Предупреждения проверены ({warnings})</label>}
        <span>Выбрано изменений · {accepted.length}</span>
        <Button type="primary" disabled={!ready} onClick={() => submit('apply')}>Применить импорт</Button>
      </div>}
    </section>
  );
}
