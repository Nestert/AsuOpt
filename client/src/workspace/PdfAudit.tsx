import { useState } from 'react';
import { Alert, Button, Spin, Tag } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { useDraft, useUrl } from './location';
import { base, Catalog, Props, useProjectData } from './pilot';
import './PdfAudit.css';

const statuses = {
  match: 'Совпадает',
  different: 'Расхождение',
  unknown: 'Нет в реестре',
  ambiguous: 'Неоднозначно',
  incomplete: 'Недостаточно данных',
};
type Row = {
  page: number;
  tag: string;
  referenceId: number;
  linked: boolean;
  selectable: boolean;
  status: keyof typeof statuses;
  differences?: Array<{ field: string; pdf: string; registry: string }> | null;
};
type Report = { current: boolean; token: string; rows: Row[]; warnings: string[] };
type Version = Catalog['documents'][number];

function problem(error: unknown) {
  return (
    (error as { response?: { data?: { message?: string } } }).response?.data?.message ||
    'Сверка недоступна. Повторите попытку.'
  );
}

export function PdfAudit(props: Props) {
  return <AuditPanel key={props.project} {...props} />;
}

function AuditPanel({ project, readonly }: Props) {
  const catalog = useProjectData<Catalog>(project, 'catalog');
  const [versionId, setVersionId] = useState(0);
  const [busy, setBusy] = useState(false);
  useDraft(false, busy);
  const versions = catalog.data?.documents || [];
  const selected = versions.find((v) => v.versionId === versionId) || versions[0];
  // Catalog is ordered by document name, latest version first.
  const documents = new Map<number, Version>();
  for (const version of versions) {
    if (!documents.has(version.documentId)) documents.set(version.documentId, version);
  }
  return (
    <section className="surface pdf-audit" aria-label="Сверка PDF с реестром">
      <strong>Сверка PDF с реестром</strong>
      <p>Выберите ведомость с колонками «Позиция», «Устройство», «Диапазон / DN» и «ПЛК».</p>
      {catalog.isError ? (
        <Alert
          type="error"
          message="Не удалось загрузить список PDF"
          action={<Button onClick={() => catalog.refetch()}>Повторить</Button>}
        />
      ) : catalog.isLoading ? (
        <Spin />
      ) : !selected ? (
        <span>В проекте нет PDF для сверки.</span>
      ) : (
        <>
          <div className="pdf-controls">
            <label>
              Документ PDF
              <select
                aria-label="Документ PDF"
                disabled={busy}
                value={selected.documentId}
                onChange={(e) => setVersionId(documents.get(Number(e.target.value))?.versionId || 0)}
              >
                {Array.from(documents.values()).map((d) => (
                  <option key={d.documentId} value={d.documentId}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Версия PDF
              <select
                aria-label="Версия PDF"
                disabled={busy}
                value={selected.versionId}
                onChange={(e) => setVersionId(Number(e.target.value))}
              >
                {versions
                  .filter((v) => v.documentId === selected.documentId)
                  .map((v) => (
                    <option key={v.versionId} value={v.versionId}>
                      Версия {v.version}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <Results
            key={selected.versionId}
            project={project}
            readonly={readonly}
            selected={selected}
            busy={busy}
            setBusy={setBusy}
          />
        </>
      )}
    </section>
  );
}

function Results({
  project,
  readonly,
  selected,
  busy,
  setBusy,
}: {
  project: number;
  readonly: boolean;
  selected: Version;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const client = useQueryClient();
  const { change } = useUrl();
  const [data, setData] = useState<Report>();
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [selection, setSelection] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const path = base(project) + 'pdf-audit/' + selected.versionId;
  const load = async (confirm: boolean) => {
    if (busy || (confirm && (!data?.current || readonly || !selection.length))) return;
    setBusy(true);
    setError('');
    setSuccess('');
    setSelection([]);
    setData(undefined);
    setPage(0);
    try {
      if (confirm && data) {
        const links = selection.map(({ referenceId, page }) => ({ referenceId, page }));
        const response = await apiClient.post<{ added: number }>(path + '/confirm', {
          token: data.token,
          links,
        });
        setSuccess('Добавлено связей · ' + response.data.added);
        void client.invalidateQueries({ queryKey: ['project', project] });
      }
      setData((await apiClient.get<Report>(path)).data);
    } catch (e) {
      setError(problem(e));
      if (confirm) void client.invalidateQueries({ queryKey: ['project', project] });
    } finally {
      setBusy(false);
    }
  };
  const pages = Array.from(new Set(data?.rows.map((row) => row.page)));
  const matches = data?.rows.filter((r) => r.status === 'match').length || 0;
  const editable = data?.current && !readonly;
  return (
    <>
      <div className="pdf-controls">
        <Button loading={busy} onClick={() => load(false)}>
          Сверить PDF
        </Button>
        {data && (
          <span>
            Совпадения · {matches} &nbsp; Требуют проверки · {data.rows.length - matches}
          </span>
        )}
        {pages.length > 1 && (
          <select aria-label="Лист PDF" value={page} onChange={(e) => setPage(Number(e.target.value))}>
            <option value={0}>Все листы</option>
            {pages.map((p) => (
              <option key={p} value={p}>
                Лист {p}
              </option>
            ))}
          </select>
        )}
        {editable && (
          <Button type="primary" disabled={!selection.length || busy} onClick={() => load(true)}>
            Подтвердить связи ({selection.length})
          </Button>
        )}
      </div>
      {error && <Alert type="error" message={error} />}
      {success && <Alert type="success" message={success} />}
      {data && (
        <>
          {!data.current && (
            <Alert type="info" message="Архивная версия. Связи доступны только для актуальной версии." />
          )}
          {data.warnings.map((message) => (
            <Alert type="warning" key={message} message={message} />
          ))}
          {editable && (
            <p>Отметьте совпадения. Подтверждение добавит связи с листами и сохранит значения карточек.</p>
          )}
          {!data.rows.length ? (
            <p>Обозначения не найдены. Проверьте текстовый слой и порядок колонок.</p>
          ) : (
            <div className="pdf-rows">
              {data.rows
                .filter((row) => !page || row.page === page)
                .map((row) => (
                  <div className="pdf-row" key={row.page + ':' + row.tag}>
                    <div>
                      {editable && row.selectable && (
                        <input
                          type="checkbox"
                          aria-label={`Выбрать ${row.tag} · лист ${row.page}`}
                          checked={selection.includes(row)}
                          onChange={(e) =>
                            setSelection(
                              e.target.checked ? [...selection, row] : selection.filter((r) => r !== row),
                            )
                          }
                        />
                      )}
                      {row.referenceId ? (
                        <button
                          className="record-name"
                          onClick={() => change({ section: 'devices', device: row.referenceId })}
                        >
                          {row.tag}
                        </button>
                      ) : (
                        <strong>{row.tag}</strong>
                      )}
                    </div>
                    <button
                      className="record-name"
                      onClick={() =>
                        change({
                          section: 'documents',
                          doc: selected.documentId,
                          version: selected.versionId,
                          sheet: row.page,
                          remarks: null,
                        })
                      }
                    >
                      Лист {row.page}
                    </button>
                    <div>
                      <Tag color={row.status === 'match' ? 'success' : 'warning'}>{statuses[row.status]}</Tag>
                      {row.linked && <Tag>Связь есть</Tag>}
                      {row.differences?.map((d) => (
                        <div key={d.field}>
                          {d.field} · в PDF <b>{d.pdf}</b> · в реестре <b>{d.registry || 'не задано'}</b>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
