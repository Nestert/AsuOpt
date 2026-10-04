import { Descriptions, Table, Tag, Typography } from 'antd';
import type { ModuleDefinition } from '../../../../server/src/contracts/ioPlacement';
export function DefinitionContent({ content }: { content: ModuleDefinition }) {
  return <><Descriptions column={2} size="small" items={[
    { key: 'name', label: 'Название', children: content.name }, { key: 'manufacturer', label: 'Производитель', children: content.manufacturer ?? 'Не задан' },
    { key: 'article', label: 'Артикул', children: content.article ?? 'Не задан' }, { key: 'family', label: 'Семейство', children: content.family },
    { key: 'width', label: 'Занимает слотов', children: content.occupiedSlots }, { key: 'channels', label: 'Каналов', children: content.channels.length },
    { key: 'source', label: 'Источник характеристик', span: 2, children: <Typography.Text className="io-audit-value">{content.source ?? 'Не задан'}</Typography.Text> },
  ]} /><Table rowKey="label" size="small" pagination={{ pageSize: 25, showSizeChanger: false }} dataSource={content.channels} columns={[
    { title: 'Канал', dataIndex: 'label' }, { title: 'Допустимые режимы', render: (_, channel) => channel.modes.map(mode => <div key={mode.key}><Tag>{mode.ioType}</Tag>{mode.key} · {mode.interfaces.kind === 'unknown' ? 'Интерфейсы неизвестны' : mode.interfaces.kind === 'unrestricted' ? 'Явно не ограничены' : mode.interfaces.values.join(', ')}</div>) },
  ]} /></>;
}
