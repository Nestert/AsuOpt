import { useEffect, useState } from 'react';
import { Alert, App, Button, Checkbox, Input, Modal, Select, Space, Typography } from 'antd';
import { qualityFieldLabels, qualityRulesSchema, type QualityPolicy, type QualityRule } from '../../../../server/src/contracts/quality';
import { newRequestKey } from '../documents/api';

const kinds = [{ value: 'required_field', label: 'Обязательное поле' }, { value: 'fields_equal', label: 'Поля совпадают' }, { value: 'signals_required', label: 'Есть сигналы' }, { value: 'category_known', label: 'Категория определена' }, { value: 'documents_required', label: 'Есть документ' }];
const categories = [{ value: 'kip', label: 'КИП' }, { value: 'zra', label: 'ЗРА' }, { value: 'unknown', label: 'Не определена' }];
const fields = Object.entries(qualityFieldLabels).map(([value, label]) => ({ value, label }));
export default function QualityRulesEditor({ policy, busy, failure, onSave, onClose, onDirtyChange }: { policy: QualityPolicy; busy: boolean; failure?: string; onSave: (rules: QualityRule[]) => void; onClose: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const { modal } = App.useApp();
  const [rules, setRules] = useState<QualityRule[]>(() => structuredClone(policy.rules)), [dirty, setDirty] = useState(false), [errors, setErrors] = useState<Record<number, string[]>>({});
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty,onDirtyChange]);
  const patch = (index: number, change: Partial<QualityRule>) => { setRules(current => current.map((rule, at) => at === index ? { ...rule, ...change } as QualityRule : rule)); setDirty(true); setErrors({}); };
  const changeKind = (index: number, kind: QualityRule['kind']) => {
    const rule = rules[index], base = { id: rule.id, name: rule.name, severity: rule.severity, enabled: rule.enabled, categories: rule.categories, deviceTypes: rule.deviceTypes };
    const next: QualityRule = kind === 'required_field' ? { ...base, kind, field: 'device.description' } : kind === 'fields_equal' ? { ...base, kind, field: 'device.exVersion', otherField: 'kip.exVersion' } : { ...base, kind };
    setRules(current => current.map((item, at) => at === index ? next : item)); setDirty(true); setErrors({});
  };
  const save = () => {
    const parsed = qualityRulesSchema.safeParse(rules);
    if (parsed.success) { onSave(parsed.data); return; }
    const next: Record<number, string[]> = {};
    for (const issue of parsed.error.issues) { const index = typeof issue.path[0] === 'number' ? issue.path[0] : -1; (next[index] ??= []).push(issue.message); }
    setErrors(next);
  };
  const cancel = () => { if (busy) return; if (!dirty) onClose(); else modal.confirm({ title: 'Отменить изменения правил?', okText: 'Отменить изменения', cancelText: 'Продолжить редактирование', onOk: onClose }); };
  return <Modal open title="Правила качества проекта" width={880} maskClosable={false} closable={!busy} onCancel={cancel} footer={<Space><Button disabled={busy} onClick={cancel}>Отмена</Button><Button type="primary" loading={busy} onClick={save}>Сохранить правила</Button></Space>}>
    <Typography.Paragraph type="secondary">Обязательность задаётся для выбранных категорий и типов. Пустой код системы допустим, пока вы явно не включили собственную проверку этого поля.</Typography.Paragraph>
    {failure && <Alert type="error" showIcon message={failure} />}
    {rules.map((rule, index) => <div className="quality-rule" key={rule.id}>
      <Space className="full-width" wrap><Checkbox checked={rule.enabled} disabled={busy} onChange={event => patch(index, { enabled: event.target.checked })}>Включено</Checkbox><Typography.Text type="secondary">Правило {index + 1}</Typography.Text><Button danger size="small" disabled={busy} onClick={() => { setRules(current => current.filter(item => item.id !== rule.id)); setDirty(true); }}>Удалить правило</Button></Space>
      <div className="quality-rule-fields">
        <label>Название<Input aria-label={`Название правила ${index + 1}`} value={rule.name} maxLength={255} disabled={busy} onChange={event => patch(index, { name: event.target.value })} /></label>
        <label>Проверка<Select aria-label={`Проверка правила ${index + 1}`} value={rule.kind} options={kinds} disabled={busy} onChange={kind => changeKind(index, kind)} /></label>
        <label>Важность<Select aria-label={`Важность правила ${index + 1}`} value={rule.severity} options={[{ value: 'error', label: 'Ошибка' }, { value: 'warning', label: 'Предупреждение' }]} disabled={busy} onChange={severity => patch(index, { severity })} /></label>
        <label>Категории<Select aria-label={`Категории правила ${index + 1}`} mode="multiple" value={rule.categories} options={categories} disabled={busy} onChange={value => patch(index, { categories: value })} /></label>
        <label>Типы устройств<Select aria-label={`Типы правила ${index + 1}`} mode="tags" value={rule.deviceTypes} placeholder="Все типы" disabled={busy} onChange={deviceTypes => patch(index, { deviceTypes })} /></label>
        {'field' in rule && <label>Поле<Select aria-label={`Поле правила ${index + 1}`} showSearch optionFilterProp="label" value={rule.field} options={fields} disabled={busy} onChange={field => patch(index, { field })} /></label>}
        {rule.kind === 'fields_equal' && <label>Второе поле<Select aria-label={`Второе поле правила ${index + 1}`} showSearch optionFilterProp="label" value={rule.otherField} options={fields} disabled={busy} onChange={otherField => patch(index, { otherField })} /></label>}
      </div>
      {errors[index]?.map((error, at) => <Typography.Paragraph key={at} type="danger">{error}</Typography.Paragraph>)}
    </div>)}
    {errors[-1]?.map((error, index) => <Alert key={index} type="error" message={error} />)}
    <Button disabled={busy || rules.length >= 100} onClick={() => { setRules(current => [...current, { id: newRequestKey(), name: '', kind: 'required_field', field: 'device.description', severity: 'warning', enabled: true, categories: ['kip', 'zra'], deviceTypes: [] }]); setDirty(true); }}>Добавить правило</Button>
  </Modal>;
}
