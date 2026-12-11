import { useState } from 'react';
import { Alert, App, Button, Collapse, Drawer, Form, Input, InputNumber, Select, Spin, Tabs } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useUrl, useDraft } from './location';
import { loopChanges } from './Loops';
import { labels } from './deviceFields';
import { Props, Summary, Catalog, useProjectData, base } from './pilot';
import { apiClient } from '../services/api';

type Fields = Record<string, string | number | null>;
type Drawing = { versionId: number; page: number; documentId: number; name: string; version: number };
type FormData = {
  reference: Fields;
  kip?: Fields;
  zra?: Fields;
  category: Summary['category'];
  assignments: { signalId: number; count: number }[];
  links: Drawing[];
};
type Card = Summary &
  Omit<FormData, 'reference'> & {
    history: { id: number; username: string; recorded: string; previous: string; current: string }[];
  };
const extract = (group: keyof typeof labels, row: object | undefined) =>
  Object.fromEntries(Object.keys(labels[group]).map((k) => [k, (row as Fields)?.[k] ?? null]));
function changes(previous: string, current: string) {
  const before = JSON.parse(previous),
    after = JSON.parse(current);
  if (!before) return 'Устройство добавлено';
  if (before.loop && after.loop) return loopChanges(before.loop, after.loop);
  const diff: string[] = [];
  const all: Record<string, string> = {
    ...labels.reference,
    ...labels.kip,
    ...labels.zra,
    assignments: 'Назначенные сигналы',
    links: 'Листы',
  };
  function walk(a: Record<string, unknown>, b: Record<string, unknown>) {
    Object.keys(b).forEach((k) => {
      if (k === 'kip' || k === 'zra') {
        walk((a[k] as Fields) || {}, b[k] as Fields);
        return;
      }
      if (all[k] && JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
        const show = (v: unknown) =>
          Array.isArray(v)
            ? v.map((x) => (x.page ? x.name + ' · ' + x.page : x.name + ' × ' + x.count)).join(', ') || '—'
            : String(v ?? '—');
        diff.push(all[k] + ' · ' + show(a[k]) + ' → ' + show(b[k]));
      }
    });
  }
  walk(before, after);
  return diff.join('\n') || 'Сохранено без изменения параметров';
}
export function CardEditor({ id, project, readonly }: Props & { id: number }) {
  const { change } = useUrl(),
    client = useQueryClient(),
    { message } = App.useApp();
  const query = useProjectData<Card>(project, 'devices/' + id, {}, !!id);
  const catalog = useProjectData<Catalog>(project, 'catalog');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form] = Form.useForm<FormData>();
  const category = Form.useWatch('category', form);
  const row = query.data;
  const [tab, setTab] = useState('general');
  const [revision, setRevision] = useState<number>();
  useDraft(dirty, saving);
  const close = () => change({ device: null });
  const save = async (v: FormData) => {
    if (saving || readonly) return;
    setSaving(true);
    setError('');
    const data = {
      reference: v.reference,
      revision: revision ?? row?.revision ?? 0,
      ...(v.category !== 'unknown' ? { [v.category]: v[v.category] || {} } : {}),
      assignments: (v.assignments || []).map(({ signalId, count }) => ({ signalId, count })),
      links: (v.links || []).map(({ versionId, page }) => ({ versionId, page })),
    };
    try {
      await apiClient.request({
        url: base(project) + 'devices' + (id ? '/' + id : ''),
        method: id ? 'PUT' : 'POST',
        data,
      });
      setDirty(false);
      change({ device: null }, false, true);
      void client.invalidateQueries({ queryKey: ['project', project] });
      message.success('Карточка сохранена');
    } catch (err) {
      setError(
        (err as { response?: { data?: { message: string } } }).response?.data?.message ||
          'Не удалось сохранить карточку',
      );
    } finally {
      setSaving(false);
    }
  };
  const fields = (group: keyof typeof labels) => (
    <div className="eng-fields">
      {Object.entries(labels[group]).map(([key, label]) => (
        <Form.Item
          key={key}
          label={label}
          name={[group, key]}
          rules={
            group === 'reference' && ['posDesignation', 'deviceType'].includes(key)
              ? [{ required: true, whitespace: true, message: 'Заполните поле' }]
              : []
          }
        >
          {['controlPoints', 'fittingsCount'].includes(key) ? (
            <InputNumber min={0} precision={0} />
          ) : (
            <Input maxLength={key === 'description' ? 4096 : 255} />
          )}
        </Form.Item>
      ))}
    </div>
  );
  function list(links: boolean) {
    return (
      <Form.List name={links ? 'links' : 'assignments'}>
        {(items, { add, remove }) => (
          <>
            {items.map(({ key, name }) => (
              <div key={key} className="eng-relation">
                <Form.Item
                  name={[name, links ? 'versionId' : 'signalId']}
                  rules={[{ required: true, message: 'Выберите значение' }]}
                >
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder={links ? 'Чертёж и версия' : 'Сигнал'}
                    options={
                      links
                        ? catalog.data?.documents.map((d) => ({
                            value: d.versionId,
                            label: d.name + ' · v' + d.version,
                          }))
                        : catalog.data?.signals.map((s) => ({ value: s.id, label: s.type + ' · ' + s.name }))
                    }
                  />
                </Form.Item>
                <Form.Item
                  name={[name, links ? 'page' : 'count']}
                  rules={[{ required: true, message: 'Укажите число' }]}
                >
                  <InputNumber aria-label={links ? 'Лист' : 'Количество'} min={1} precision={0} />
                </Form.Item>
                {!readonly && (
                  <Button
                    aria-label="Удалить связь"
                    type="text"
                    icon={<DeleteOutlined />}
                    onClick={() => remove(name)}
                  />
                )}
              </div>
            ))}
            {!items.length && <p>{links ? 'Нет связанных листов' : 'Нет назначенных сигналов'}</p>}
            {!readonly && (
              <Button
                icon={<PlusOutlined />}
                type="dashed"
                onClick={() => add(links ? { page: 1 } : { count: 1 })}
              >
                {links ? 'Привязать лист' : 'Назначить сигнал'}
              </Button>
            )}
          </>
        )}
      </Form.List>
    );
  }
  return (
    <Drawer
      open
      width="min(610px,100vw)"
      title={row?.posDesignation || (id ? 'Карточка устройства' : 'Новое устройство')}
      onClose={close}
      footer={
        <div className="tools">
          <Button disabled={saving} onClick={close}>
            {readonly ? 'Закрыть' : 'Отмена'}
          </Button>
          {!readonly && (
            <Button
              loading={saving}
              disabled={(id > 0 && !row) || !catalog.data}
              type="primary"
              onClick={() => form.submit()}
            >
              Сохранить
            </Button>
          )}
        </div>
      }
    >
      {error && <Alert showIcon type="error" message={error} />}
      {query.isError || catalog.isError ? (
        <Alert
          type="error"
          message="Карточка недоступна"
          action={
            <Button
              onClick={() => {
                if (id) void query.refetch();
                void catalog.refetch();
              }}
            >
              Повторить
            </Button>
          }
        />
      ) : (id && !row) || !catalog.data ? (
        <Spin />
      ) : (
        <>
          {row?.links.map((l) => (
            <button
              key={l.versionId + '-' + l.page}
              className="record-name eng-link"
              onClick={() =>
                change({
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
          <Form
            layout="vertical"
            form={form}
            disabled={readonly || saving}
            initialValues={{
              reference: extract('reference', row),
              category: row?.category || 'unknown',
              kip: extract('kip', row?.kip),
              zra: extract('zra', row?.zra),
              links: row?.links || [],
              assignments: row?.assignments || [],
            }}
            onValuesChange={() => {
              if (!dirty) setRevision(row?.revision);
              setDirty(true);
            }}
            onFinish={save}
            onFinishFailed={({ errorFields }) =>
              setTab(
                ({ links: 'links', assignments: 'signals' } as Record<string, string>)[
                  String(errorFields[0]?.name[0])
                ] || 'general',
              )
            }
          >
            <Tabs
              activeKey={tab}
              onChange={setTab}
              items={[
                {
                  key: 'general',
                  forceRender: true,
                  label: 'Параметры',
                  children: (
                    <>
                      {fields('reference')}
                      <Form.Item name="category" label="Категория">
                        <Select
                          disabled={readonly || saving || (!!row && row.category !== 'unknown')}
                          options={[
                            { value: 'unknown', label: 'Без категории' },
                            { value: 'kip', label: 'КИП' },
                            { value: 'zra', label: 'ЗРА' },
                          ]}
                        />
                      </Form.Item>
                      {(category === 'kip' || category === 'zra') && fields(category)}
                    </>
                  ),
                },
                { key: 'signals', forceRender: true, label: 'Сигналы', children: list(false) },
                { key: 'links', forceRender: true, label: 'Листы', children: list(true) },
                {
                  key: 'history',
                  label: 'История',
                  children: row?.history.length ? (
                    <Collapse
                      items={row.history.map((h) => ({
                        key: h.id,
                        label: h.username + ' · ' + h.recorded + ' UTC',
                        children: (
                          <div style={{ whiteSpace: 'pre-wrap' }}>{changes(h.previous, h.current)}</div>
                        ),
                      }))}
                    />
                  ) : (
                    <p>Изменений пока нет</p>
                  ),
                },
              ]}
            />
          </Form>
        </>
      )}
    </Drawer>
  );
}
