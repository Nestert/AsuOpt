import { useState } from 'react';
import { Alert, App, Button, Empty, Form, Input, Modal, Popconfirm, Select, Spin, Table, Tag } from 'antd';
import { DownloadOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../services/api';
import { base, download, physicalTypes, Props, signalTypes as types, useProjectData } from './pilot';
import { useDraft, useUrl } from './location';

type Definition = {
  name: string;
  type: string;
  description?: string;
  category?: string;
  connectionType?: string;
  voltage?: string;
};
type Row = Definition & { id: number; token: string; devices: number; quantity: number };
type Data = { items: Row[]; totals: Record<string, number>; total: number };

export default function WorkspaceSignals({ project, readonly, admin }: Props) {
  const query = useProjectData<Data>(project, 'signals');
  const { change } = useUrl();
  const { message } = App.useApp();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Row | 'new'>();
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<string>();
  const [term, setTerm] = useState('');
  const [kind, setKind] = useState('');
  useDraft(!!draft, busy);
  const editable = admin && !readonly;
  const data = query.data;
  if (query.isError) return <Alert type="error" message="Не удалось загрузить сигналы проекта" />;
  if (!data) return <Spin />;
  const filtered = data.items.filter((row) =>
    (!kind || row.type === kind) &&
    [row.name, row.category, row.description, row.connectionType, row.voltage]
      .join(' ').toLowerCase().includes(term.toLowerCase().trim()),
  );
  const total = Object.values(data.totals).reduce((sum, n) => sum + n, 0);
  const physical = physicalTypes.reduce((sum, type) => sum + (data.totals[type] ?? 0), 0);

  async function save(row: Row | 'new', fields?: Definition) {
    if (!editable || busy) return;
    setBusy(true);
    try {
      const path = base(project) + 'signals';
      if (row === 'new') {
        await apiClient.post(path, fields);
        setTerm('');
        setKind('');
      } else {
        const config = { headers: { 'If-Match': '"' + row.token + '"' } };
        if (fields) await apiClient.put(path + '/' + row.id, fields, config);
        else await apiClient.delete(path + '/' + row.id, config);
      }
      setDraft(undefined);
      await client.invalidateQueries({ queryKey: ['project', project, 'engineering'] });
      message.success(fields ? 'Сигнал сохранён' : 'Сигнал удалён из проекта');
    } catch (e) {
      message.error((e as { response?: { data?: { message?: string } } }).response?.data?.message ||
        'Не удалось изменить справочник');
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function exportAll(format: string) {
    setExporting(format);
    try {
      await download(project, 'signals/export', 'Сигналы_' + project + '.' + format, { format });
    } catch {
      message.error(format === 'pdf' ? 'Не удалось сформировать PDF. Попробуйте XLSX.' :
        'Не удалось сформировать реестр. Лимит выгрузки — 50 000 сигналов.');
    } finally {
      setExporting(undefined);
    }
  }

  return (
    <div className="engineering eng-reg">
      <div className="page-heading">
        <h1>Справочник сигналов <small>{data.total}</small></h1>
        <div className="tools">
          {['xlsx', 'pdf'].map((format) => (
            <Button key={format} icon={<DownloadOutlined />} loading={exporting === format}
              disabled={!total || !!exporting || (format === 'pdf' && total > 10000)}
              title="Все назначенные сигналы проекта с данными ПЛК"
              onClick={() => exportAll(format)}>
              {'Реестр ' + format.toUpperCase()}
            </Button>
          ))}
          {editable && <Button type="primary" icon={<PlusOutlined />} onClick={() => setDraft('new')}>
            Добавить сигнал
          </Button>}
        </div>
      </div>
      <div className="eng-stamp">
        <div><strong>Назначено в проекте · {total}</strong></div>
        <span>Физические I/O · {physical}</span>
        {types.map((type) => (
          <Button key={type} size="small" type={kind === type ? 'primary' : 'default'}
            aria-pressed={kind === type} onClick={() => setKind(kind === type ? '' : type)}>
            {type + ' · ' + (data.totals[type] ?? 0)}
          </Button>
        ))}
      </div>
      <div className="toolbar">
        <Input allowClear aria-label="Поиск сигналов" placeholder="Название, категория, подключение"
          prefix={<SearchOutlined />} value={term} onChange={(e) => setTerm(e.target.value)} />
        <Button type="text" onClick={() => { setTerm(''); setKind(''); }}>Сбросить</Button>
        <Button onClick={() => change({ section: 'devices', device: null })}>К устройствам</Button>
      </div>
      <div className="surface">
        <p>В реестр входят все назначения проекта. Сетевые сигналы NET и расчётные переменные VAR не занимают физические каналы.</p>
        <Table<Row> rowKey="id" size="small" scroll={{ x: 940 }} dataSource={filtered}
          pagination={{ defaultPageSize: 20, hideOnSinglePage: true }}
          locale={{ emptyText: <Empty description={data.total ? 'Нет совпадений' : 'В проекте ещё нет сигналов'} /> }}
          columns={[
            { title: 'Тип', dataIndex: 'type', render: (v) => <Tag>{v}</Tag> },
            { title: 'Сигнал', render: (_, r) => <><strong>{r.name}</strong><div>{r.description}</div></> },
            { title: 'Категория', dataIndex: 'category' },
            { title: 'Подключение', dataIndex: 'connectionType' },
            { title: 'Напряжение / ток', dataIndex: 'voltage' },
            { title: 'Устройств', dataIndex: 'devices', align: 'right' },
            { title: 'Сигналов', dataIndex: 'quantity', align: 'right' },
            { title: 'Действия', render: (_, r) => r.devices ? (
              <Button type="link" size="small" onClick={() => change({
                section: 'loops', loopType: r.type, loopQ: r.name, loopState: null, loopPage: null,
                ref: null, signal: null, ordinal: null,
              })}>Контуры</Button>
            ) : editable ? (
              <>
                <Button type="link" size="small" disabled={busy} onClick={() => setDraft(r)}>Изменить</Button>
                <Popconfirm title={'Удалить «' + r.name + '» из проекта?'} okText="Удалить"
                  cancelText="Отмена" onConfirm={() => save(r)}>
                  <Button type="link" size="small" danger disabled={busy}>Удалить</Button>
                </Popconfirm>
              </>
            ) : '—' },
          ]} />
        {editable && <small>Чтобы изменить или удалить сигнал, сначала снимите его назначения.</small>}
      </div>
      {draft && editable && (
        <Modal open title={draft === 'new' ? 'Новый сигнал' : 'Изменение сигнала'} footer={null}
          closable={!busy} onCancel={() => !busy && setDraft(undefined)}>
          <Form<Definition> layout="vertical" disabled={busy}
            initialValues={draft === 'new' ? { type: 'AI' } : draft}
            onFinish={(fields) => save(draft, fields)}>
            <Form.Item name="name" label="Название сигнала"
              rules={[{ required: true, whitespace: true, message: 'Введите название' }]}>
              <Input maxLength={255} />
            </Form.Item>
            <div className="eng-fields">
              <Form.Item name="type" label="Тип">
                <Select options={types.map((value) => ({ value, label: value }))} />
              </Form.Item>
              <Form.Item name="category" label="Категория"><Input maxLength={255} /></Form.Item>
              <Form.Item name="connectionType" label="Подключение"><Input maxLength={255} /></Form.Item>
              <Form.Item name="voltage" label="Напряжение / ток"><Input maxLength={255} /></Form.Item>
            </div>
            <Form.Item name="description" label="Описание"><Input.TextArea maxLength={4000} /></Form.Item>
            <div className="tools">
              <Button onClick={() => setDraft(undefined)}>Отмена</Button>
              <Button type="primary" htmlType="submit" loading={busy}>Сохранить</Button>
            </div>
          </Form>
        </Modal>
      )}
    </div>
  );
}
