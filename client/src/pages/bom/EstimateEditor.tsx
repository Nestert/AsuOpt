import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, ConfigProvider, Input, InputNumber, Modal, Pagination, Select, Typography } from 'antd';
import { bomKindLabels, bomKinds, bomUnitLabels, type BomKind, type BomLine, type BomMaterialIdentity } from '../../../../server/src/contracts/bom';
import type { EstimateVariantDto } from '../../../../server/src/contracts/estimateVariants';
import type { EstimatePrice } from '../../../../server/src/contracts/projectEstimate';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import type { WorkspaceError } from '../../workspace/api';
import { newRequestKey } from '../documents/api';
import { bomApi } from './api';

type Content = EstimateVariantDto['content'];
type DraftPrice = Omit<EstimatePrice, 'unitMinor'> & { unitMinor: number | null };
type Material = Omit<Content['materials'][number], 'price' | 'reserveBasisPoints'> & { price: DraftPrice | null; reserveBasisPoints: number | null };
type ManualLine = Omit<Content['extras'][number], 'price' | 'quantity'> & { price: DraftPrice | null; quantity: number | null };
type Labor = ManualLine & { kind: Content['labor'][number]['kind'] };
export type EstimateDraft = Omit<Content, 'materials' | 'extras' | 'labor'> & { materials: Material[]; extras: ManualLine[]; labor: Labor[] };

const materialLabel = (item: BomMaterialIdentity) => [item.name, item.article, item.execution].filter(Boolean).join(' · ');
const blankPrice: DraftPrice = { unitMinor: null, currency: 'RUB', vat: 'unknown', date: '', source: '', conditions: '' };
const laborKinds = [
  { value: 'assembly', label: 'Сборка' }, { value: 'engineering', label: 'Проектирование' }, { value: 'commissioning', label: 'Пусконаладка' },
] as const;
const vatOptions = [
  { value: 'included', label: 'С НДС' }, { value: 'excluded', label: 'Без НДС' }, { value: 'unknown', label: 'НДС неизвестен' },
] as const;

function Field({ label, issues, children }: { label: string; issues?: string[]; children: ReactNode }) {
  return <label className="estimate-field">
    <span>{label}</span>
    {children}
    {issues?.length ? <span className="estimate-invalid">{issues.join('. ')}</span> : null}
  </label>;
}

function PriceFields({ value, change, errors, prefix }: {
  value: DraftPrice | null; change: (price: DraftPrice | null) => void;
  errors?: WorkspaceError['fieldErrors']; prefix: string;
}) {
  return <div className="estimate-price">
    <Checkbox checked={value !== null} onChange={event => change(event.target.checked ? { ...blankPrice } : null)}>Указать цену</Checkbox>
    {value && <div className="estimate-fields">
      <Field label="Цена за единицу, мин. ед." issues={errors?.[prefix + '.unitMinor']}>
        <InputNumber min={0} max={Number.MAX_SAFE_INTEGER} precision={0} value={value.unitMinor}
          onChange={unitMinor => change({ ...value, unitMinor })} />
      </Field>
      <Field label="Валюта (ISO 4217)" issues={errors?.[prefix + '.currency']}>
        <Input value={value.currency} maxLength={3} onChange={event => change({ ...value, currency: event.target.value.toUpperCase() })} />
      </Field>
      <Field label="НДС" issues={errors?.[prefix + '.vat']}>
        <Select aria-label="НДС" options={[...vatOptions]} value={value.vat} onChange={vat => change({ ...value, vat })} />
      </Field>
      <Field label="Дата цены" issues={errors?.[prefix + '.date']}>
        <Input type="date" value={value.date} onChange={event => change({ ...value, date: event.target.value })} />
      </Field>
      <Field label="Источник цены" issues={errors?.[prefix + '.source']}>
        <Input value={value.source} maxLength={255} onChange={event => change({ ...value, source: event.target.value })} />
      </Field>
      <Field label="Условия цены" issues={errors?.[prefix + '.conditions']}>
        <Input value={value.conditions} maxLength={2000} onChange={event => change({ ...value, conditions: event.target.value })} />
      </Field>
    </div>}
  </div>;
}

function MaterialPicker({ project, reserved, onPick, onClose }: {
  project: number; reserved: Set<string>; onPick: (line: BomLine, exclude: boolean) => void; onClose: () => void;
}) {
  const [q, setQ] = useState(''), [kind, setKind] = useState<BomKind>(), [page, setPage] = useState(1);
  const size = 10;
  const options = bomKinds.map(value => ({ value, label: bomKindLabels[value] }));
  const query = useQuery({ queryKey: ['project', project, 'bom', 'picker', q, kind, page],
    queryFn: ({ signal }) => bomApi.list(project, { q, kind, limit: size, offset: (page - 1) * size }, signal) });
  return <Modal open width={800} title="Выбрать изделие из спецификации" onCancel={onClose} footer={<Button onClick={onClose}>Закрыть</Button>}>
    <div className="bom-filters">
      <Input.Search aria-label="Найти изделие" placeholder="Наименование, артикул или позиция" enterButton="Найти"
        maxLength={255} allowClear onSearch={value => { setQ(value.trim()); setPage(1); }} />
      <Select<BomKind> aria-label="Фильтр по виду изделия" placeholder="Все виды" value={kind} options={options}
        allowClear onChange={value => { setKind(value); setPage(1); }} />
    </div>
    {query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading />
      : !query.data.items.length ? <NoData description="Изделия не найдены" />
      : <ul className="estimate-variants" aria-label="Найденные изделия">
        {query.data.items.map(line => <li key={line.key}>
          <div><strong>{line.name}</strong><span className="bom-muted">
            {[line.article, line.execution, line.quantity === null ? 'Количество неизвестно' : `${line.quantity} ${bomUnitLabels[line.unit]}`].filter(Boolean).join(' · ')}
          </span></div>
          {reserved.has(line.key) ? <span className="bom-muted">Уже настроено</span> : <div className="estimate-picker-actions">
            <Button size="small" aria-label={`Задать условия: ${line.name}`} onClick={() => onPick(line, false)}>Задать условия</Button>
            <Button size="small" aria-label={`Исключить: ${line.name}`} onClick={() => onPick(line, true)}>Исключить</Button>
          </div>}
        </li>)}
      </ul>}
    {query.data && <Pagination current={page} total={query.data.total} pageSize={size} showSizeChanger={false}
      hideOnSinglePage={page === 1} onChange={setPage} />}
  </Modal>;
}

function ManualFields({ line, onChange, onRemove, errors, prefix, kind }: {
  line: ManualLine; onChange: (value: ManualLine) => void; onRemove: () => void;
  errors?: WorkspaceError['fieldErrors']; prefix: string; kind?: ReactNode;
}) {
  return <div className="estimate-option">
    <div className="estimate-fields">
      <Field label="Наименование" issues={errors?.[prefix + '.name']}>
        <Input maxLength={255} value={line.name} onChange={event => onChange({ ...line, name: event.target.value })} />
      </Field>
      <Field label="Количество" issues={errors?.[prefix + '.quantity']}>
        <InputNumber min={0} max={1_000_000_000} value={line.quantity} onChange={quantity => onChange({ ...line, quantity })} />
      </Field>
      {kind}
    </div>
    <PriceFields value={line.price} errors={errors} prefix={prefix + '.price'} change={price => onChange({ ...line, price })} />
    <Button onClick={onRemove}>Убрать строку</Button>
  </div>;
}

export function EstimateEditor({ project, draft, title, error, disabled, saving, stale, onChange, onCancel, onSubmit, onReload }: {
  project: number; draft: EstimateDraft; title: string; error?: WorkspaceError; disabled: boolean; saving: boolean; stale: boolean;
  onChange: (value: EstimateDraft) => void; onCancel: () => void; onSubmit: (value: EstimateDraft) => void; onReload?: () => void;
}) {
  const [picker, setPicker] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const [initialKeys] = useState(() => [...draft.materials.map(item => item.key), ...draft.excludedMaterials].sort());
  const reference = useQuery({ queryKey: ['project', project, 'bom', 'material-labels', initialKeys],
    queryFn: ({ signal }) => bomApi.lookup(project, initialKeys, signal), enabled: initialKeys.length > 0, gcTime: 0 });
  const labels = new Map(reference.data?.items.map(item => [item.key, materialLabel(item)]));
  const errors = error?.fieldErrors;
  const changeMaterial = (row: Material) => onChange({ ...draft, materials: draft.materials.map(item => item.key === row.key ? row : item) });
  const removeMaterial = (key: string) => onChange({ ...draft, materials: draft.materials.filter(item => item.key !== key) });
  const pickMaterial = (line: BomLine, exclude: boolean) => {
    setNames(previous => ({ ...previous, [line.key]: materialLabel(line) }));
    if (exclude) onChange({ ...draft, excludedMaterials: [...draft.excludedMaterials, line.key] });
    else onChange({ ...draft, materials: [...draft.materials, { key: line.key, reserveBasisPoints: 0, roundWhole: false, price: null }] });
    setPicker(false);
  };
  const materialName = (key: string) => names[key] ?? labels.get(key) ?? `${reference.isSuccess ? 'Отсутствует в спецификации' : 'Изделие'} · ${key.slice(0, 12)}`;
  const addLine = (): ManualLine => ({ id: newRequestKey(), name: '', quantity: null, price: null });
  return <form className="bom-panel estimate-section" aria-label="Редактор сметы" onSubmit={event => {
    event.preventDefault();
    if (!disabled && !stale) onSubmit(draft);
  }}>
    <header className="estimate-header"><Typography.Title level={4}>{title}</Typography.Title></header>
    {stale && <Alert showIcon type="warning" message="Сохранённая версия обновилась"
      action={<Button onClick={onReload}>Открыть актуальную версию</Button>} />}
    <ConfigProvider componentDisabled={disabled}>
      <Field label="Название варианта" issues={errors?.name}>
        <Input value={draft.name} maxLength={255} status={errors?.name ? 'error' : undefined}
          onChange={event => onChange({ ...draft, name: event.target.value })} />
      </Field>
      <section className="estimate-block">
        <header className="estimate-header"><Typography.Title level={5}>Материалы и запас</Typography.Title>
          <Button onClick={() => setPicker(true)}>Выбрать изделие</Button></header>
        {reference.isError && initialKeys.length > 0 && <QueryError error={reference.error} retry={reference.refetch} />}
        {errors?.materials?.length ? <span className="estimate-invalid">{errors.materials.join('. ')}</span> : null}
        {errors?.excludedMaterials?.length ? <span className="estimate-invalid">{errors.excludedMaterials.join('. ')}</span> : null}
        {draft.materials.map((row, index) => <details key={row.key} className="estimate-option" open={Boolean(names[row.key])}>
          <summary><strong>{materialName(row.key)}</strong><span className="bom-muted">{row.price ? 'Цена указана' : 'Цена неизвестна'}</span></summary>
          <div className="estimate-fields">
            <Field label="Запас, %" issues={errors?.[`materials.${index}.reserveBasisPoints`]}>
              <InputNumber min={0} max={100} step={0.01} precision={2} value={row.reserveBasisPoints === null ? null : row.reserveBasisPoints / 100}
                onChange={value => changeMaterial({ ...row, reserveBasisPoints: value === null ? null : Math.round(value * 100) })} />
            </Field>
            <Checkbox checked={row.roundWhole} onChange={event => changeMaterial({ ...row, roundWhole: event.target.checked })}>Округлять запас вверх до целых</Checkbox>
          </div>
          <PriceFields value={row.price} change={price => changeMaterial({ ...row, price })} errors={errors} prefix={`materials.${index}.price`} />
          <Button onClick={() => removeMaterial(row.key)}>Убрать условия</Button>
        </details>)}
        {draft.excludedMaterials.length > 0 && <ul className="estimate-variants" aria-label="Исключённые изделия">
          {draft.excludedMaterials.map(key => <li key={key}><div><strong>{materialName(key)}</strong><span className="bom-muted">Исключено из варианта</span></div>
            <Button onClick={() => onChange({ ...draft, excludedMaterials: draft.excludedMaterials.filter(item => item !== key) })}>Вернуть изделие</Button></li>)}
        </ul>}
      </section>
      <section className="estimate-block">
        <header className="estimate-header"><Typography.Title level={5}>Дополнительные материалы</Typography.Title>
          <Button onClick={() => onChange({ ...draft, extras: [...draft.extras, addLine()] })}>Добавить материал</Button></header>
        {draft.extras.map((line, index) => <ManualFields key={line.id} line={line} errors={errors} prefix={`extras.${index}`}
          onChange={next => onChange({ ...draft, extras: draft.extras.map(item => item.id === next.id ? next : item) })}
          onRemove={() => onChange({ ...draft, extras: draft.extras.filter(item => item.id !== line.id) })} />)}
      </section>
      <section className="estimate-block">
        <header className="estimate-header"><Typography.Title level={5}>Работы</Typography.Title>
          <Button onClick={() => onChange({ ...draft, labor: [...draft.labor, { ...addLine(), kind: 'assembly' }] })}>Добавить работу</Button></header>
        {draft.labor.map((line, index) => <ManualFields key={line.id} line={line} errors={errors} prefix={`labor.${index}`}
          onChange={next => onChange({ ...draft, labor: draft.labor.map(item => item.id === next.id ? { ...next, kind: line.kind } : item) })}
          onRemove={() => onChange({ ...draft, labor: draft.labor.filter(item => item.id !== line.id) })}
          kind={<Field label="Вид работ"><Select<Labor['kind']> aria-label="Вид работ" options={[...laborKinds]} value={line.kind}
            onChange={kind => onChange({ ...draft, labor: draft.labor.map(item => item.id === line.id ? { ...line, kind } : item) })} /></Field>} />)}
      </section>
    </ConfigProvider>
    <div className="estimate-actions">
      <Button type="primary" htmlType="submit" loading={saving} disabled={disabled || stale}>Сохранить</Button>
      <Button disabled={saving} onClick={onCancel}>Отмена</Button>
    </div>
    {picker && !disabled && <MaterialPicker project={project} reserved={new Set([...draft.materials.map(item => item.key), ...draft.excludedMaterials])}
      onClose={() => setPicker(false)} onPick={pickMaterial} />}
  </form>;
}
