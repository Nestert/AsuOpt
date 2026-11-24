import { Form, Input, Select } from 'antd';
import type { RecordCommissioningAttempt } from '../../../../server/src/contracts/commissioning';
import { teamApi } from '../collaboration/api';
import { documentsApi } from '../documents/api';
import { DocumentPicker } from '../typical/Pickers';
import { commissioningKey } from './api';
import { mapOptions, ProjectOption } from './ProjectOption';

type Values = Pick<RecordCommissioningAttempt, 'actual' | 'outcome' | 'performerId' | 'performedAt' | 'evidenceVersionId' | 'note'> & {
  documentId?: number | null;
};

const required = [{ required: true, message: 'Заполните поле' }];
const outcomes = [{ value: 'passed', label: 'Прошло' }, { value: 'failed', label: 'Не прошло' }];
function localTime() {
  const current = new Date();
  return new Date(current.getTime() - current.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function AttemptEditor({ project, performer, formId, disabled, onDirty, onSave }: {
  project: number; performer?: { id: number; username: string }; formId: string; disabled: boolean;
  onDirty: () => void; onSave: (result: Omit<RecordCommissioningAttempt, 'requestKey' | 'expectedVersion' | 'expectedAttemptId'>) => void;
}) {
  const [form] = Form.useForm<Values>();
  const documentId = Form.useWatch('documentId', form);
  return <Form<Values> id={formId} form={form} layout="vertical" initialValues={{
    outcome: 'passed', performedAt: localTime(), performerId: performer?.id,
  }} disabled={disabled} onValuesChange={onDirty} onFinish={values => {
    const date = new Date(values.performedAt);
    if (!Number.isFinite(date.getTime())) {
      form.setFields([{ name: 'performedAt', errors: ['Укажите время выполнения'] }]);
      return;
    }
    onSave({ actual: values.actual, outcome: values.outcome, performedAt: date.toISOString(),
      performerId: values.performerId, evidenceVersionId: values.evidenceVersionId ?? null, note: values.note?.trim() || null });
  }}>
    <div className="commissioning-form-grid">
      <Form.Item name="outcome" label="Исход" rules={required}><Select aria-label="Исход" options={outcomes} /></Form.Item>
      <Form.Item name="performedAt" label="Дата и время выполнения" rules={required}><Input type="datetime-local" /></Form.Item>
    </div>
    <Form.Item name="performerId" label="Исполнитель" rules={required}>
      <ProjectOption<number> label="Исполнитель" disabled={disabled} placeholder="Выбрать участника"
        initial={performer ? { value: performer.id, label: performer.username } : undefined}
        queryKey={[...commissioningKey(project), 'picker', 'performer']}
        load={async (_q, limit, offset, signal) => mapOptions(await teamApi.members(project, limit, offset, signal),
          row => ({ value: row.userId, label: row.username, disabled: !row.isActive }))} />
    </Form.Item>
    <Form.Item name="actual" label="Фактический результат" rules={required}>
      <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} />
    </Form.Item>
    <div className="commissioning-form-grid">
      <Form.Item name="documentId" label="Документ свидетельства">
        <DocumentPicker projectId={project} aria-label="Документ свидетельства" disabled={disabled}
          onChange={() => form.setFieldValue('evidenceVersionId', null)} />
      </Form.Item>
      <Form.Item name="evidenceVersionId" label="Версия свидетельства" rules={documentId ? required : []}>
        <ProjectOption<number> label="Версия свидетельства" key={documentId} disabled={disabled || !documentId}
          placeholder="Выбрать точную версию" queryKey={[...commissioningKey(project), 'picker', 'evidence', documentId]}
          load={async (_q, limit, offset, signal) => mapOptions(await documentsApi.versions(project, documentId!, { q: '', limit, offset }, signal),
            row => ({ value: row.id, label: `Версия ${row.versionNumber} · ${row.filename}` }))} />
      </Form.Item>
    </div>
    <Form.Item name="note" label="Замечание"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} /></Form.Item>
  </Form>;
}
