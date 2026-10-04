import { useState } from 'react';
import { Alert, Button, Input, Modal, Select, Space, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { engineeringConditionsSchema, engineeringFilterLabels, type EngineeringCondition } from '../../../../server/src/contracts/deviceFilters';

export interface EngineeringFilterValues { conditions: EngineeringCondition[]; hasSignals?: boolean; hasDocuments?: boolean }
import './EngineeringFilters.css';

type Draft = { key: number; field: EngineeringCondition['field']; operator: EngineeringCondition['operator']; value: string };
export default function EngineeringFilters({ initial, onApply, onClose }: { initial: EngineeringFilterValues; onApply: (value: EngineeringFilterValues) => void; onClose: () => void }) {
  const [rows, setRows] = useState<Draft[]>(() => initial.conditions.map((condition, key) => ({ ...condition, key, value: 'value' in condition ? condition.value : '' })));
  const [signals, setSignals] = useState(initial.hasSignals), [documents, setDocuments] = useState(initial.hasDocuments), [error, setError] = useState<string>();
  const patch = (key: number, value: Partial<Draft>) => { setRows(current => current.map(row => row.key === key ? { ...row, ...value } : row)); setError(undefined); };
  const apply = () => {
    const parsed = engineeringConditionsSchema.safeParse(rows.map(({ field, operator, value }) => operator === 'empty' ? { field, operator } : { field, operator, value }));
    if (!parsed.success) { setError(parsed.error.issues.map(issue => `Условие ${Number(issue.path[0]) + 1}: ${issue.message}`).join('; ')); return; }
    onApply({ conditions: parsed.data, hasSignals: signals, hasDocuments: documents });
  };
  const options = [{ value: 'true', label: 'Есть' }, { value: 'false', label: 'Нет' }];
  return <Modal open title="Инженерные фильтры" width={800} onCancel={onClose} okText="Применить фильтры" cancelText="Отмена" onOk={apply}>
    <Typography.Paragraph type="secondary">Все условия применяются одновременно. Таблица и экспорт используют один набор условий.</Typography.Paragraph>
    {rows.map((row, index) => <div className="engineering-condition" key={row.key}>
      <Select aria-label={`Поле условия ${index + 1}`} value={row.field} showSearch optionFilterProp="label" options={Object.entries(engineeringFilterLabels).map(([value, label]) => ({ value, label }))} onChange={field => patch(row.key, { field })} />
      <Select aria-label={`Оператор условия ${index + 1}`} value={row.operator} options={[{ value: 'equals', label: 'Равно' }, { value: 'contains', label: 'Содержит' }, { value: 'empty', label: 'Не заполнено' }]} onChange={operator => patch(row.key, { operator })} />
      <Input aria-label={`Значение условия ${index + 1}`} value={row.value} maxLength={255} disabled={row.operator === 'empty'} onChange={event => patch(row.key, { value: event.target.value })} />
      <Button aria-label={`Удалить условие ${index + 1}`} icon={<DeleteOutlined />} onClick={() => setRows(current => current.filter(item => item.key !== row.key))} />
    </div>)}
    <Button icon={<PlusOutlined />} disabled={rows.length >= 20} onClick={() => setRows(current => [...current, { key: Math.max(-1, ...current.map(row => row.key)) + 1, field: 'device.cabinetName', operator: 'equals', value: '' }])}>Добавить условие</Button>
    <Space wrap className="spaced full-width"><div><Typography.Text>Назначения сигналов </Typography.Text><Select aria-label="Наличие сигналов" value={signals === undefined ? undefined : String(signals)} placeholder="Любые" allowClear options={options} style={{ width: 130 }} onChange={value => setSignals(value === undefined ? undefined : value === 'true')} /></div><div><Typography.Text>Документы устройства </Typography.Text><Select aria-label="Наличие документов" value={documents === undefined ? undefined : String(documents)} placeholder="Любые" allowClear options={options} style={{ width: 130 }} onChange={value => setDocuments(value === undefined ? undefined : value === 'true')} /></div></Space>
    {error && <Alert className="spaced" type="error" showIcon message={error} />}
  </Modal>;
}
