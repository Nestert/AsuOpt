import { useState } from 'react';
import { Button, Card, Form, Input, InputNumber, Select, Space, Typography } from 'antd';
import {
  controlLoopOperatorLabels, controlLoopResetLabels, controlLoopRuleLabels,
  type ControlLoopRule, type ControlLoopVersion,
} from '../../../../server/src/contracts/controlLoops';
import { supportedEngineeringUnits, type EngineeringUnit } from '../../../../server/src/contracts/engineeringQuantities';
import { newRequestKey } from '../documents/api';
import { LoopPickers, type SignalOption } from './LoopPickers';

type RuleFields = {
  id: string; kind: ControlLoopRule['kind']; name: string; mode?: string; delayMs: number; reset?: ControlLoopRule['reset'];
  inputKind: 'state' | 'threshold'; inputId?: string; operator?: keyof typeof controlLoopOperatorLabels;
  inputState?: boolean; inputValue?: number; inputUnit?: EngineeringUnit;
  actionKind?: 'notify' | 'state' | 'value'; outputId?: string; outputState?: boolean;
  outputValue?: number; outputUnit?: EngineeringUnit; message?: string;
};
export type LoopFields = {
  code: string; name: string; sourceTitle: string; sourceRevision: string; documentVersionId?: number | null;
  deviceIds: number[]; signalIds: string[]; rules: RuleFields[];
};
const needsValue = [{ required: true, message: 'Заполните поле' }];
const states = [{ value: '0', label: '0' }, { value: '1', label: '1' }];
const units = supportedEngineeringUnits.map(unit => ({ value: unit, label: unit }));
const kinds = Object.entries(controlLoopRuleLabels).map(([value, label]) => ({ value, label }));
const operators = Object.entries(controlLoopOperatorLabels).map(([value, label]) => ({ value, label }));
const resets = Object.entries(controlLoopResetLabels).map(([value, label]) => ({ value, label }));
const newRule = () => ({
  id: newRequestKey(), kind: 'alarm', inputKind: 'threshold', operator: 'gte', reset: 'manual', actionKind: 'notify', delayMs: 0,
});

function fieldsFrom(version?: ControlLoopVersion): LoopFields {
  if (!version) return { code: '', name: '', sourceTitle: '', sourceRevision: '', deviceIds: [], signalIds: [], rules: [] };
  const { content } = version;
  return {
    code: version.code, name: content.name, sourceTitle: content.source.title, sourceRevision: content.source.revision,
    documentVersionId: content.source.documentVersionId, deviceIds: content.deviceIds, signalIds: content.signalIds,
    rules: content.rules.map(({ id, kind, name, mode, delayMs, reset, condition, action }) => ({
      id, kind, name, mode: mode ?? undefined, delayMs, reset, inputKind: condition.kind, inputId: condition.signalId,
      ...(condition.kind === 'state' ? { inputState: condition.value } : { operator: condition.operator, inputValue: condition.value, inputUnit: condition.unit }),
      actionKind: action?.kind,
      ...(action?.kind === 'notify' ? { message: action.message } : action ? {
        outputId: action.signalId, ...(action.kind === 'state' ? { outputState: action.value } : { outputValue: action.value, outputUnit: action.unit }),
      } : {}),
    })),
  };
}

export function loopContent(value: LoopFields) {
  return {
    name: value.name,
    source: { title: value.sourceTitle, revision: value.sourceRevision, documentVersionId: value.documentVersionId ?? null },
    deviceIds: value.deviceIds, signalIds: value.signalIds,
    rules: value.rules.map(rule => ({
      id: rule.id, kind: rule.kind, name: rule.name, mode: rule.mode?.trim() || null,
      delayMs: rule.kind === 'setpoint' ? 0 : rule.delayMs, reset: rule.kind === 'setpoint' ? null : rule.reset,
      condition: rule.inputKind === 'state' && rule.kind !== 'setpoint'
        ? { kind: 'state', signalId: rule.inputId, value: rule.inputState }
        : { kind: 'threshold', signalId: rule.inputId, operator: rule.kind === 'setpoint' ? 'eq' : rule.operator,
          value: rule.inputValue, unit: rule.inputUnit },
      action: rule.kind === 'setpoint' ? null : rule.actionKind === 'notify' ? { kind: 'notify', message: rule.message }
        : rule.actionKind === 'state' ? { kind: 'state', signalId: rule.outputId, value: rule.outputState }
          : { kind: 'value', signalId: rule.outputId, value: rule.outputValue, unit: rule.outputUnit },
    })),
  };
}

function stateProps(path: (string | number)[]) {
  return {
    name: path, rules: needsValue, getValueProps: (value: boolean | undefined) => ({ value: value === undefined ? undefined : value ? '1' : '0' }),
    getValueFromEvent: (value: string) => value === '1',
  };
}

function RuleFieldsEditor({ index, signals, remove }: { index: number; signals: SignalOption[]; remove: () => void }) {
  const form = Form.useFormInstance<LoopFields>();
  const kind = Form.useWatch(['rules', index, 'kind'], form);
  const condition = Form.useWatch(['rules', index, 'inputKind'], form);
  const action = Form.useWatch(['rules', index, 'actionKind'], form);
  const setpoint = kind === 'setpoint';
  const threshold = setpoint || condition !== 'state';
  const inputChoices = signals.filter(signal => !signal.io || (threshold ? signal.io === 'AI' || signal.io === 'AO' : signal.io === 'DI' || signal.io === 'DO'));
  const outputChoices = signals.filter(signal => !signal.io || signal.io === (action === 'state' ? 'DO' : 'AO'));
  return <section className="loop-rule-editor" aria-label={`Требование ${index + 1}`}>
    <Form.Item name={[index, 'id']} hidden><Input /></Form.Item>
    <div className="loop-title">
      <Typography.Title level={5}>Требование {index + 1}</Typography.Title>
      <Button type="text" onClick={remove}>Убрать строку</Button>
    </div>
    <div className="loop-edit-grid">
      <Form.Item name={[index, 'name']} label="Наименование требования" rules={needsValue}><Input maxLength={255} /></Form.Item>
      <Form.Item name={[index, 'kind']} label="Вид требования" rules={needsValue}><Select options={kinds} /></Form.Item>
      <Form.Item name={[index, 'mode']} label="Режим работы"><Input placeholder="Все режимы" maxLength={100} /></Form.Item>
    </div>
    <div className="loop-edit-grid">
      {!setpoint && <Form.Item name={[index, 'inputKind']} label="Тип условия" rules={needsValue}><Select
        options={[{ value: 'threshold', label: 'Числовой порог' }, { value: 'state', label: 'Дискретное состояние' }]} /></Form.Item>}
      <Form.Item name={[index, 'inputId']} label="Сигнал условия" rules={needsValue}><Select
        options={inputChoices} placeholder="Из сигналов контура" /></Form.Item>
      {threshold ? <>
        {!setpoint && <Form.Item name={[index, 'operator']} label="Оператор" rules={needsValue}><Select options={operators} /></Form.Item>}
        <Form.Item name={[index, 'inputValue']} label={setpoint ? 'Значение уставки' : 'Порог'} rules={needsValue}><InputNumber /></Form.Item>
        <Form.Item name={[index, 'inputUnit']} label="Единица порога" rules={needsValue}><Select options={units} /></Form.Item>
      </> : <Form.Item label="Состояние сигнала" {...stateProps([index, 'inputState'])}><Select options={states} /></Form.Item>}
    </div>
    {!setpoint && <div className="loop-edit-grid">
      <Form.Item name={[index, 'actionKind']} label="Действие" rules={needsValue}><Select options={[
        { value: 'notify', label: 'Сообщение' }, { value: 'state', label: 'Дискретный выход' }, { value: 'value', label: 'Аналоговый выход' },
      ]} /></Form.Item>
      {action === 'notify' ? <Form.Item name={[index, 'message']} label="Текст сообщения" rules={needsValue}><Input maxLength={1000} /></Form.Item> : <>
        <Form.Item name={[index, 'outputId']} label="Сигнал действия" rules={needsValue}><Select
          options={outputChoices} placeholder="Из сигналов контура" /></Form.Item>
        {action === 'state' ? <Form.Item label="Состояние выхода" {...stateProps([index, 'outputState'])}><Select options={states} /></Form.Item> : <>
          <Form.Item name={[index, 'outputValue']} label="Значение выхода" rules={needsValue}><InputNumber /></Form.Item>
          <Form.Item name={[index, 'outputUnit']} label="Единица выхода" rules={needsValue}><Select options={units} /></Form.Item>
        </>}
      </>}
      <Form.Item name={[index, 'delayMs']} label="Задержка, мс" rules={needsValue}><InputNumber min={0} precision={0} /></Form.Item>
      <Form.Item name={[index, 'reset']} label="Сброс" rules={needsValue}><Select options={resets} /></Form.Item>
    </div>}
  </section>;
}

export function LoopEditor({ project, version, busy, locked, onDirty, onSave, onCancel }: {
  project: number; version?: ControlLoopVersion; busy: boolean; locked: boolean;
  onDirty: () => void; onSave: (fields: LoopFields) => void; onCancel: () => void;
}) {
  const [form] = Form.useForm<LoopFields>();
  const [signals, setSignals] = useState<SignalOption[]>([
    ...(version?.references.signals ?? []).map(signal => ({ value: signal.id, label: signal.label, io: signal.ioType })),
    ...(version?.references.unlinkedSignals ?? []).map(signal => ({ value: signal.id, label: signal.label })),
  ]);
  const selected = Form.useWatch('signalIds', form) ?? version?.content.signalIds ?? [];
  const available = signals.filter(option => selected.includes(option.value));
  return <Card size="small" title={version ? `Версия ${version.version + 1}` : 'Новый контур'}>
    <Form form={form} initialValues={fieldsFrom(version)} layout="vertical" disabled={busy || locked}
      onValuesChange={onDirty} onFinish={onSave}>
      <div className="loop-edit-grid">
        <Form.Item name="code" label="Обозначение" rules={needsValue}><Input maxLength={120} disabled={!!version} /></Form.Item>
        <Form.Item name="name" label="Наименование контура" rules={needsValue}><Input maxLength={255} /></Form.Item>
        <Form.Item name="sourceTitle" label="Источник требования" rules={needsValue}><Input maxLength={500} /></Form.Item>
        <Form.Item name="sourceRevision" label="Ревизия источника" rules={needsValue}><Input maxLength={100} /></Form.Item>
      </div>
      <LoopPickers project={project} references={version?.references} signals={signals} setSignals={setSignals} onDirty={onDirty} />
      <Form.List name="rules">{(rows, { add, remove }) => <>
        {rows.map(row => <RuleFieldsEditor key={row.key} index={row.name} signals={available} remove={() => remove(row.name)} />)}
        <Button onClick={() => add(newRule())} disabled={rows.length >= 300}>Добавить требование</Button>
      </>}</Form.List>
      <div className="loop-form-actions"><Space wrap>
        <Button type="primary" htmlType="submit" loading={busy}>Сохранить версию</Button>
        <Button onClick={onCancel} disabled={busy}>Отмена</Button>
      </Space></div>
    </Form>
    {locked && <Button type="text" disabled={busy} onClick={onCancel}>Закрыть черновик</Button>}
  </Card>;
}
