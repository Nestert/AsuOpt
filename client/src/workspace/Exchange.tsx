import { useState } from 'react';
import { Alert, App, Button, Drawer, Empty, Select, Spin, Table } from 'antd';
import { useUrl } from './location';
import { download, Props, useProjectData } from './pilot';

type Problem = {
  referenceId: number;
  signalId: number;
  ordinal: number;
  tag: string;
  name: string;
  reason: string;
};
type Preview = {
  token: string;
  count: number;
  issues: Problem[];
  tags: { Name: string; Address: string; Type: string; Comment: string }[];
};

export function Exchange({ project }: Props) {
  const { message } = App.useApp();
  const { change } = useUrl();
  const [open, show] = useState(false);
  const [family, setFamily] = useState('1500');
  const [selected, select] = useState('');
  const list = useProjectData<{ controllers: string[]; unassigned: number }>(project, 'exchange', {}, open);
  const controllers = list.data?.controllers || [];
  const plc = controllers.includes(selected) ? selected : controllers[0];
  const preview = useProjectData<Preview>(project, 'exchange', { plc, family }, !!plc && open);
  const data = preview.data;
  const [busy, setBusy] = useState(false);
  async function save(format: string) {
    if (!data || busy) return;
    setBusy(true);
    try {
      await download(project, 'exchange', format + '-' + plc + '.xlsx', {
        plc,
        family,
        format,
        token: data.token,
      });
    } catch {
      message.error('Выгрузка не состоялась. Проверьте актуальность назначений.');
      void preview.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button onClick={() => show(true)}>Обмен с EPLAN и TIA Portal</Button>
      <Drawer
        title="Выгрузка переменных ПЛК"
        width="min(850px, 100vw)"
        open={open}
        onClose={() => show(false)}
      >
        <p>
          Выгрузка физических каналов одного ПЛК. Используются переменные и адреса из паспортов. Проверьте
          книгу на тестовом проекте перед применением.
        </p>
        {list.isError ? (
          <Alert type="error" message="Не удалось получить список ПЛК" />
        ) : !list.data ? (
          <Spin />
        ) : (
          <>
            <div className="eng-options">
              <Select
                aria-label="Контроллер"
                value={plc}
                onChange={select}
                style={{ width: 200 }}
                options={controllers.map((value) => ({ value, label: value }))}
              />
              <Select
                aria-label="Серия"
                value={family}
                onChange={setFamily}
                options={['1200', '1500'].map((value) => ({ value, label: 'S7-' + value }))}
              />
              <span>Без ПЛК в проекте · {list.data.unassigned}</span>
            </div>
            {!plc ? (
              <Empty description="Назначьте ПЛК и канал в паспорте сигнала" />
            ) : preview.isError ? (
              <Alert type="error" message="Не удалось проверить назначения" />
            ) : !data ? (
              <Spin />
            ) : (
              <>
                <div className="eng-options">
                  <strong>Готово · {data.count}</strong>
                  <span>Проверить · {data.issues.length}</span>
                  {['eplan', 'tia'].map((format) => (
                    <Button
                      key={format}
                      disabled={busy || preview.isFetching || !data.count || !!data.issues.length}
                      onClick={() => save(format)}
                    >
                      {format === 'tia' ? 'TIA Portal' : 'EPLAN'} · XLSX
                    </Button>
                  ))}
                </div>
                {!!data.issues.length && (
                  <Table
                    size="small"
                    rowKey={(r) => [r.referenceId, r.signalId, r.ordinal].join('-')}
                    dataSource={data.issues}
                    columns={[
                      {
                        title: 'Сигнал',
                        render: (_, r) => (
                          <Button
                            type="link"
                            onClick={() => {
                              show(false);
                              change({
                                section: 'loops',
                                ref: r.referenceId,
                                signal: r.signalId,
                                ordinal: r.ordinal,
                              });
                            }}
                          >
                            {r.tag} · {r.name} · {r.ordinal}
                          </Button>
                        ),
                      },
                      { title: 'Что исправить', dataIndex: 'reason' },
                    ]}
                  />
                )}
                {!!data.count && (
                  <Table
                    size="small"
                    rowKey="Name"
                    scroll={{ x: 580 }}
                    dataSource={data.tags}
                    columns={['Name', 'Type', 'Address', 'Comment'].map((dataIndex, i) => ({
                      dataIndex,
                      title: ['Переменная', 'Тип', 'Адрес', 'Комментарий'][i],
                    }))}
                  />
                )}
              </>
            )}
          </>
        )}
      </Drawer>
    </>
  );
}
