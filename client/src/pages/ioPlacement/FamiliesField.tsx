import { Radio, Select, Space } from 'antd';
export function FamiliesField({ value = null, onChange, disabled }: { value?: string[] | null; onChange?: (value: string[] | null) => void; disabled?: boolean }) {
  return <Space direction="vertical" style={{ width: '100%' }}><Radio.Group disabled={disabled} value={value === null ? 'unknown' : 'known'} onChange={event => onChange?.(event.target.value === 'unknown' ? null : [])} options={[{ value: 'unknown', label: 'Характеристики неизвестны' }, { value: 'known', label: 'Задать перечень' }]} />
    {value !== null && <Select aria-label="Перечень допустимых семейств" mode="tags" style={{ width: '100%' }} value={value} disabled={disabled} onChange={onChange} placeholder="Введите семейство и нажмите Enter; пустой перечень не разрешает установку" />}</Space>;
}
