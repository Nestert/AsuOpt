import { Alert, Checkbox, Space, Tag, Typography } from 'antd';
import type { WiringChannelImpactDto } from '../../../../server/src/contracts/wiring';
/** I/O acknowledgement describes physical preservation; it never implies automatic rewiring. */
export function WiringImpactNotice({ impact, confirmed, disabled, onChange }: { impact: WiringChannelImpactDto | null | undefined; confirmed: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  if (!impact) return null;
  return <div className="io-stack spaced"><Alert type={impact.requiresConfirmation ? 'warning' : 'info'} showIcon message="Введённая физическая проводка" description="Контакты, концы соединений и состав цепей сохранятся. После переноса или освобождения канала проверьте соответствие назначений схеме." />
    <Space wrap><Tag>Цепей: {impact.counts.circuits}</Tag><Tag>Соединений: {impact.counts.connections}</Tag><Tag>Контактов: {impact.counts.points}</Tag><Tag>Кабелей: {impact.counts.cables}</Tag><Tag>Жил: {impact.counts.cores}</Tag><Tag>Клеммных полос: {impact.counts.strips}</Tag></Space>
    {impact.circuits.length > 0 && <Typography.Paragraph className="io-path">Затронутые цепи: {impact.circuits.map(row => row.label).join(', ')}</Typography.Paragraph>}
    {impact.requiresConfirmation && <Checkbox checked={confirmed} disabled={disabled} onChange={event => onChange(event.target.checked)}>Подтверждаю сохранение физических соединений</Checkbox>}
  </div>;
}
