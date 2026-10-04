import { Alert, Radio, Select, Space } from 'antd';
import type { ChannelMode } from '../../../../server/src/contracts/ioPlacement';
export function InterfaceField({ value = { kind: 'unknown' }, onChange, disabled }: { value?: ChannelMode['interfaces']; onChange?: (value: ChannelMode['interfaces']) => void; disabled?: boolean }) {
  return <Space direction="vertical" style={{ width: '100%' }}><Radio.Group value={value.kind} disabled={disabled} onChange={event => onChange?.(event.target.value === 'one_of' ? { kind: 'one_of', values: [] } : { kind: event.target.value })} options={[{ value: 'unknown', label: 'Неизвестны' }, { value: 'one_of', label: 'Перечень интерфейсов' }, { value: 'unrestricted', label: 'Явно не ограничены' }]} />
    {value.kind === 'one_of' && <Select aria-label="Допустимые электрические интерфейсы" mode="tags" style={{ width: '100%' }} value={value.values} disabled={disabled} onChange={values => onChange?.({ kind: 'one_of', values })} placeholder="Введите точный интерфейс и нажмите Enter" />}
    {value.kind === 'unrestricted' && <Alert type="warning" message="Вы явно подтверждаете отсутствие ограничения интерфейса в этом режиме. Это будет показано в проверке совместимости." />}
  </Space>;
}
