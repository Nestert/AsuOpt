import { useState } from 'react';
import { Button, Form, Input, Select, Space, Typography } from 'antd';
import {
  commissioningStageLabels, type CommissioningCase, type CommissioningPlanContent, type CommissioningSheetDto,
  type CommissioningStage,
} from '../../../../server/src/contracts/commissioning';
import { newRequestKey } from '../documents/api';
import { controlLoopsApi } from '../controlLoops/api';
import { revisionsApi } from '../revisions/api';
import { wiringApi } from '../wiring/api';
import { commissioningApi, commissioningKey } from './api';
import { releaseLabel, signalLabel } from './labels';
import { mapOptions, ProjectOption } from './ProjectOption';

type Row = Omit<CommissioningCase, 'requirement'> & { loopId?: string | null; loopVersion?: number | null; ruleId?: string | null };
type Values = { name: string; stage: CommissioningStage; releaseId: string; cases: Row[] };
const required = [{ required: true, message: 'Заполните поле' }];
const stages = Object.entries(commissioningStageLabels).map(([value, label]) => ({ value, label }));
const emptyRow = (): Row => ({ id: newRequestKey(), name: '', expected: '', signalId: null, circuitId: null });

function fields(sheet?: CommissioningSheetDto): Partial<Values> {
  if (!sheet) return { stage: 'fat', cases: [emptyRow()] };
  return { name: sheet.name, stage: sheet.stage, releaseId: sheet.release.id, cases: sheet.cases.map(({ basis: { item } }) => ({
    id: item.id, name: item.name, expected: item.expected, signalId: item.signalId, circuitId: item.circuitId,
    loopId: item.requirement?.loopId, loopVersion: item.requirement?.version, ruleId: item.requirement?.ruleId,
  })) };
}

function Associations({ project, index, sheet, disabled }: { project: number; index: number; sheet?: CommissioningSheetDto; disabled: boolean }) {
  const form = Form.useFormInstance<Values>();
  const release = Form.useWatch('releaseId', form);
  const caseId = Form.useWatch(['cases', index, 'id'], form);
  const signalId = Form.useWatch(['cases', index, 'signalId'], form) ?? undefined;
  const loopId = Form.useWatch(['cases', index, 'loopId'], form);
  const version = Form.useWatch(['cases', index, 'loopVersion'], form);
  const prior = sheet?.cases.find(row => row.id === caseId)?.basis;
  const key = [...commissioningKey(project), 'picker'];
  const fallbackSignal = prior?.signal ? {
    value: prior.signal.id, label: signalLabel(prior.signal) + (release === sheet?.release.id ? '' : ' · из прежнего выпуска'),
  } : undefined;

  return <>
    <div className="commissioning-form-grid">
      <Form.Item name={[index, 'signalId']} label="Сигнал выпуска">
        <ProjectOption<string> label="Сигнал выпуска" key={release} initial={fallbackSignal} searchable disabled={disabled || !release}
          placeholder={release ? 'Найти сигнал по имени' : 'Сначала выберите выпуск'} queryKey={[...key, 'signal', release]}
          load={async (q, limit, offset, signal) => mapOptions(await commissioningApi.releaseSignals(project, release, { q, limit, offset }, signal),
            row => ({ value: row.id, label: signalLabel(row) }))} />
      </Form.Item>
      <Form.Item name={[index, 'circuitId']} label="Цепь подключения">
        <ProjectOption<string> label="Цепь подключения" key={signalId} searchable disabled={disabled}
          initial={prior?.circuit ? { value: prior.circuit.id, label: prior.circuit.label } : undefined}
          placeholder="Выбрать цепь" queryKey={[...key, 'circuit', signalId]}
          load={async (q, limit, offset, signal) => mapOptions(await wiringApi.list(project, 'circuit',
            { q, limit, offset, instanceId: signalId }, signal), row => ({ value: row.id, label: row.label }))} />
      </Form.Item>
    </div>
    <div className="commissioning-form-grid">
      <Form.Item name={[index, 'loopId']} label="Контур">
        <ProjectOption<string> label="Контур" searchable disabled={disabled} placeholder="Выбрать контур"
          initial={prior?.requirement ? { value: prior.requirement.loopId, label: prior.requirement.code } : undefined}
          queryKey={[...key, 'loop']}
          onChange={() => {
            form.setFieldValue(['cases', index, 'loopVersion'], null);
            form.setFieldValue(['cases', index, 'ruleId'], null);
          }}
          load={async (q, limit, offset, signal) => mapOptions(await controlLoopsApi.list(project, { q, limit, offset }, signal),
            row => ({ value: row.id, label: `${row.code} · ${row.name}` }))} />
      </Form.Item>
      <Form.Item name={[index, 'loopVersion']} label="Версия контура" rules={loopId ? required : []}>
        <ProjectOption<number> label="Версия контура" key={loopId} disabled={disabled || !loopId} placeholder="Выбрать версию"
          initial={prior?.requirement ? { value: prior.requirement.version, label: `Версия ${prior.requirement.version}` } : undefined}
          queryKey={[...key, 'loop-version', loopId]}
          onChange={() => form.setFieldValue(['cases', index, 'ruleId'], null)}
          load={async (_q, _limit, offset, signal) => mapOptions(await controlLoopsApi.versions(project, loopId!, offset, signal),
            row => ({ value: row.version, label: `Версия ${row.version}` }))} />
      </Form.Item>
      <Form.Item name={[index, 'ruleId']} label="Требование контура" rules={loopId && version ? required : []}>
        <ProjectOption<string> label="Требование контура" key={`${loopId}/${version}`} disabled={disabled || !loopId || !version}
          initial={prior?.requirement ? { value: prior.requirement.rule.id, label: prior.requirement.rule.name } : undefined}
          placeholder="Выбрать требование" queryKey={[...key, 'loop-rule', loopId, version]}
          load={async (_q, limit, offset, signal) => {
            const rules = (await controlLoopsApi.historical(project, loopId!, version!, signal)).revision.content.rules;
            return { limit, offset, total: rules.length, items: rules.slice(offset, offset + limit)
              .map(rule => ({ value: rule.id, label: rule.name })) };
          }} />
      </Form.Item>
    </div>
  </>;
}

export function SheetEditor({ project, sheet, formId, disabled, onDirty, onSave }: {
  project: number; sheet?: CommissioningSheetDto; formId: string; disabled: boolean;
  onDirty: () => void; onSave: (stage: CommissioningStage, content: CommissioningPlanContent) => void;
}) {
  const [form] = Form.useForm<Values>();
  const [initial] = useState(() => fields(sheet));
  return <Form<Values> id={formId} form={form} layout="vertical" initialValues={initial} disabled={disabled} onValuesChange={onDirty}
    onFinish={values => onSave(values.stage, {
      name: values.name, releaseId: values.releaseId,
      cases: values.cases.map(row => ({
        id: row.id, name: row.name, expected: row.expected, signalId: row.signalId ?? null, circuitId: row.circuitId ?? null,
        requirement: row.loopId && row.loopVersion != null && row.ruleId
          ? { loopId: row.loopId, version: row.loopVersion, ruleId: row.ruleId } : null,
      })),
    })}>
    <Form.Item name="name" label="Название листа" rules={required}><Input maxLength={255} /></Form.Item>
    <div className="commissioning-form-grid">
      <Form.Item name="stage" label="Этап" rules={required}><Select aria-label="Этап" options={stages} disabled={!!sheet || disabled} /></Form.Item>
      <Form.Item name="releaseId" label="Выпуск проекта" rules={required}>
        <ProjectOption<string> label="Выпуск проекта" disabled={disabled} placeholder="Выбрать выпуск"
          initial={sheet ? { value: sheet.release.id, label: releaseLabel(sheet.release) } : undefined}
          queryKey={[...commissioningKey(project), 'picker', 'release']}
          load={async (_q, limit, offset, signal) => mapOptions(await revisionsApi.list(project, limit, offset, signal),
            row => ({ value: row.id, label: releaseLabel(row) }))} />
      </Form.Item>
    </div>
    <Form.List name="cases">{(rows, { add, remove }) => <>
      {rows.map(row => <section className="commissioning-editor-item" key={row.key} aria-label={`Пункт ${row.name + 1}`}>
        <div className="commissioning-line">
          <Typography.Title level={5}>Пункт {row.name + 1}</Typography.Title>
          {rows.length > 1 && <Button type="text" disabled={disabled} onClick={() => remove(row.name)}>Убрать пункт</Button>}
        </div>
        <Form.Item name={[row.name, 'id']} hidden><Input /></Form.Item>
        <Form.Item name={[row.name, 'name']} label="Наименование пункта" rules={required}><Input maxLength={255} /></Form.Item>
        <Form.Item name={[row.name, 'expected']} label="Ожидаемый результат" rules={required}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} /></Form.Item>
        <Associations project={project} index={row.name} sheet={sheet} disabled={disabled} />
      </section>)}
      <Space><Button disabled={disabled || rows.length >= 500} onClick={() => add(emptyRow())}>Добавить пункт</Button></Space>
    </>}</Form.List>
  </Form>;
}
