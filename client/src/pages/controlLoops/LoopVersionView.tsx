import { Card, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import {
  controlLoopOperatorLabels, controlLoopResetLabels, controlLoopRuleLabels,
  type ControlLoopIssue, type ControlLoopVersion,
} from '../../../../server/src/contracts/controlLoops';

const kinds = { setpoint: 'blue', alarm: 'gold', interlock: 'magenta' };
const issueLabels: Record<ControlLoopIssue['code'], string> = {
  signal_missing: 'Связанный сигнал удалён',
  device_missing: 'Связанное устройство удалено',
  source_missing: 'Версия документа больше недоступна',
  no_signals: 'Добавьте отдельные сигналы',
  no_rules: 'Добавьте требования',
  signal_type_mismatch: 'Тип сигнала не подходит',
  range_unconfirmed: 'Подтвердите актуальный диапазон сигнала',
  range_changed: 'Диапазон изменился. Сохраните новую версию контура',
  value_invalid: 'Числовое значение недопустимо',
  unit_incompatible: 'Единица несовместима с диапазоном',
  outside_range: 'Значение выходит за подтверждённый диапазон',
  opposing_commands: 'Перекрывающиеся условия задают разные команды',
  copied_reference_missing: 'В копии отсутствует связанный объект',
};

export function issueText(issue: ControlLoopIssue, version: ControlLoopVersion) {
  const { references, content } = version;
  const signal = [...references.signals, ...(references.unlinkedSignals ?? [])].find(row => row.id === issue.signalId);
  const device = references.devices.find(row => row.id === issue.deviceId);
  const firstRule = content.rules.find(row => row.id === issue.ruleId);
  const secondRule = content.rules.find(row => row.id === issue.otherRuleId);
  const detail = [issue.label, signal?.label ?? issue.signalId, device?.label ?? issue.deviceId, firstRule?.name, secondRule?.name].filter(Boolean);
  return detail.length ? `${issueLabels[issue.code]} · ${detail.join(' · ')}` : issueLabels[issue.code];
}

export function LoopVersionView({ revision, historical }: { revision: ControlLoopVersion; historical: boolean }) {
  const { content, references, projectId } = revision;
  const signals = new Map([...references.signals, ...(references.unlinkedSignals ?? [])].map(row => [row.id, row.label]));
  const signal = (id: string) => {
    const name = signals.get(id) ?? id;
    return historical || references.unlinkedSignals?.some(row => row.id === id) ? name : <Link to={`/projects/${projectId}/signal-instances/${id}`}>{name}</Link>;
  };

  return <>
    <Card size="small" title="Источник и связи">
      <dl className="loop-facts">
        <div><dt>Источник</dt><dd>{content.source.title}</dd></div>
        <div><dt>Ревизия источника</dt><dd>{content.source.revision}</dd></div>
        {references.source && <div><dt>Документ</dt><dd>{references.source.label} · версия {references.source.number}</dd></div>}
        <div><dt>Устройства</dt><dd>{references.devices.length ? references.devices.map(device => <span key={device.id}>
          {historical ? device.label : <Link to={`/projects/${projectId}/devices/${device.id}`}>{device.label}</Link>}
        </span>) : 'Связи отсутствуют'}</dd></div>
        <div><dt>Отдельные сигналы</dt><dd>{content.signalIds.length ? content.signalIds.map(id => <span key={id}>{signal(id)}</span>) : 'Связи отсутствуют'}</dd></div>
      </dl>
    </Card>
    <Card size="small" title="Матрица требований">
      {!content.rules.length && <Typography.Text type="secondary">Требования пока отсутствуют</Typography.Text>}
      <div className="loop-matrix">{content.rules.map(rule => {
        const { condition, action } = rule;
        const trigger = condition.kind === 'state' ? `= ${condition.value ? 1 : 0}`
          : `${controlLoopOperatorLabels[condition.operator]} ${condition.value} ${condition.unit}`;
        return <section className="loop-matrix-row" key={rule.id}>
          <div className="loop-matrix-title"><Tag color={kinds[rule.kind]}>{controlLoopRuleLabels[rule.kind]}</Tag>
            <Typography.Text strong>{rule.name}</Typography.Text></div>
          <dl className="loop-matrix-body">
            <div><dt>{rule.kind === 'setpoint' ? 'Значение' : 'Условие'}</dt>
              <dd>{signal(condition.signalId)} <span className="loop-measure">{trigger}</span></dd></div>
            {action && <div><dt>Ожидаемое действие</dt><dd>{action.kind === 'notify' ? action.message : <>{signal(action.signalId)} <span className="loop-measure">
              {action.kind === 'state' ? `= ${action.value ? 1 : 0}` : `= ${action.value} ${action.unit}`}
            </span></>}</dd></div>}
            <div><dt>Режим</dt><dd>{rule.mode ?? 'Все режимы'}</dd></div>
            {rule.reset && <div><dt>Задержка и сброс</dt><dd>{rule.delayMs} мс · {controlLoopResetLabels[rule.reset]}</dd></div>}
          </dl>
        </section>;
      })}</div>
    </Card>
  </>;
}
