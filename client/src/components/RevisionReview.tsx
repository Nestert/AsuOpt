import React, { useEffect, useState } from 'react';
import { Alert, App, Button, Form, Input, Select, Space, Spin, Tag, Typography } from 'antd';
import { documentService } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { pilot } from '../workspace/pilot';

type Status = 'draft' | 'in_review' | 'returned' | 'approved';
type Participant = { id: number; username: string };
type Decision = { reviewerId: number; decision: 'approved' | 'returned'; comment: string; decidedAt: string };
type Review = {
  revisionLabel: string; dueDate: string | null; executorIds: number[]; reviewerIds: number[];
  status: Status; decisions: Decision[];
};
type Props = { readonly?:boolean; documentId: number; versionId: number; creatorId?: number | null; onChanged: () => void; openPdf?: () => void };
const labels: Record<Status, string> = { draft: 'В разработке', in_review: 'На проверке', returned: 'На доработке', approved: 'Согласовано' };

export default function RevisionReview({ documentId, versionId, creatorId, onChanged, readonly, openPdf }: Props) {
  const { user } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const executors: number[] = Form.useWatch('executorIds', form) || [];
  const reviewers: number[] = Form.useWatch('reviewerIds', form) || [];
  const [review, setReview] = useState<Review | null>(null);
  const [users, setUsers] = useState<Participant[]>([]);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edited, setEdited] = useState(false);
  const [comment, setComment] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([documentService.getReview(documentId, versionId), documentService.listReviewUsers()])
      .then(([r, u]) => {
        if (!active) return;
        setReview(r); setUsers(u); form.setFieldsValue(r);
      }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [documentId, versionId, form]);
  if (error) return <Alert type="error" message="Не удалось открыть карточку ревизии" />;
  if (!review) return <Spin />;
  const admin = user?.role === 'admin';
  const draft = review.status === 'draft';
  const editable = !readonly && (draft ? admin || (!!user && user.id === creatorId) : pilot && admin);
  const pending = reviewers.some(id => !review.decisions.some(d => d.reviewerId === id && d.decision === 'approved'));
  const former = review.decisions.filter(d => !review.reviewerIds.includes(d.reviewerId));
  const canDecide = !readonly && review.status === 'in_review' && !!user &&
    review.reviewerIds.includes(user.id) && !review.decisions.some(d => d.reviewerId === user.id);
  const options = (other: number[]) => users.map(u => ({
    value: u.id, label: u.username, disabled: other.includes(u.id),
  }));
  const name = (id: number) => users.find(u => u.id === id)?.username || `Пользователь ${id}`;
  const apply = async (status: Status) => {
    try {
      const v = await form.validateFields();
      if (status !== 'draft' && (!v.executorIds?.length || !v.reviewerIds?.length)) {
        form.setFields([
          { name: 'executorIds', errors: v.executorIds?.length ? [] : ['Выберите исполнителя'] },
          { name: 'reviewerIds', errors: v.reviewerIds?.length ? [] : ['Выберите проверяющего'] },
        ]);
        return;
      }
      setBusy(true);
      const updated = await documentService.saveReview(documentId, versionId, {
        revisionLabel: v.revisionLabel, dueDate: v.dueDate || null,
        executorIds: v.executorIds || [], reviewerIds: v.reviewerIds || [], status,
      });
      setReview(updated); form.setFieldsValue(updated); setEdited(false); onChanged(); message.success('Ревизия сохранена');
    } catch (err: any) {
      if (!err?.errorFields) message.error(err?.response?.data?.message || 'Не удалось сохранить ревизию');
    } finally { setBusy(false); }
  };
  const decide = async (decision: 'approved' | 'returned') => {
    if (decision === 'returned' && !comment.trim()) { message.warning('Укажите причину возврата'); return; }
    setBusy(true);
    try {
      const updated = await documentService.decideReview(documentId, versionId, { decision, comment });
      setReview(updated); setComment(''); onChanged(); message.success('Решение сохранено');
    } catch (err: any) { message.error(err?.response?.data?.message || 'Не удалось сохранить решение'); }
    finally { setBusy(false); }
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space wrap>
        <Tag color={review.status === 'approved' ? 'success' : review.status === 'returned' ? 'warning' : 'processing'}>{labels[review.status]}</Tag>
        {openPdf && <Button size="small" onClick={openPdf}>Открыть PDF</Button>}
      </Space>
      {readonly ? <Alert type="info" message="Этот проект открыт только для чтения." /> :
        draft && !editable ? <Alert type="info" message={creatorId
          ? 'Назначать участников может автор документа или администратор.'
          : 'У документа нет автора. Назначить участников может администратор.'} /> :
        !draft && !editable ? <Alert type="info" message={pilot ? 'После передачи на проверку участников меняет администратор.' : 'После передачи на проверку состав участников зафиксирован.'} /> :
        editable && <Typography.Text type="secondary">Исполнители и проверяющие должны быть разными людьми.</Typography.Text>}
      <Form form={form} layout="vertical" disabled={!editable || busy} onValuesChange={(changes) => {
        setEdited(true);
        form.setFields(Object.keys(changes).filter(key => key === 'executorIds' || key === 'reviewerIds')
          .map(name => ({ name, errors: [] })));
      }}>
        <Form.Item name="revisionLabel" label="Обозначение ревизии" rules={[{ required: true, max: 50 }]}>
          <Input maxLength={50} />
        </Form.Item>
        <Form.Item name="dueDate" label="Срок"><Input type="date" /></Form.Item>
        <Form.Item name="executorIds" label="Исполнители"><Select mode="multiple" options={options(reviewers)} optionFilterProp="label" placeholder="Выберите исполнителей" /></Form.Item>
        <Form.Item name="reviewerIds" label="Проверяющие"><Select mode="multiple" options={options(executors)} optionFilterProp="label" placeholder="Выберите проверяющих" /></Form.Item>
      </Form>
      {editable && review.status === 'approved' && pending &&
        <Alert type="warning" message="После сохранения ревизия вернётся на проверку. Прежние решения сохранятся." />}
      {editable && review.status === 'in_review' && reviewers.length > 0 && !pending &&
        <Alert type="warning" message="Все выбранные проверяющие уже согласовали ревизию. После сохранения проверка завершится." />}
      {editable && <Space wrap>
        <Button aria-label="Сохранить" type={draft ? 'default' : 'primary'} loading={busy} onClick={() => apply(review.status)}>Сохранить</Button>
        {draft && <Button type="primary" loading={busy} onClick={() => apply('in_review')}>Передать на проверку</Button>}
        {admin && executors.length === 1 && reviewers.length === 1 &&
          <Button disabled={busy} onClick={() => {
            form.setFieldsValue({ executorIds: reviewers, reviewerIds: executors });
            setEdited(true);
          }}>
            Поменять роли местами
          </Button>}
      </Space>}
      {[...review.reviewerIds, ...former.map(d => d.reviewerId)].map(id => {
        const d = review.decisions.find(x => x.reviewerId === id);
        return <div key={id}><Typography.Text strong>{name(id)} </Typography.Text>
          {!review.reviewerIds.includes(id) && <Tag>Прежний проверяющий</Tag>}
          <Tag color={d?.decision === 'approved' ? 'green' : d?.decision === 'returned' ? 'red' : 'default'}>
            {d ? labels[d.decision] : review.status === 'returned' ? 'Без решения' : 'Ожидает решения'}</Tag>
          {d && <Typography.Paragraph>{d.comment} · {new Date(d.decidedAt).toLocaleString('ru-RU')}</Typography.Paragraph>}</div>;
      })}
      {canDecide && edited && <Alert type="info" message="Сохраните изменения в карточке перед принятием решения." />}
      {canDecide && !edited && <><Input.TextArea value={comment} maxLength={2000} onChange={e => setComment(e.target.value)} placeholder="Замечания / комментарий к решению" />
        <Space><Button type="primary" loading={busy} onClick={() => decide('approved')}>Согласовать</Button>
          <Button danger loading={busy} onClick={() => decide('returned')}>Вернуть</Button></Space></>}
      {review.status === 'returned' && <Alert type="info" message="Загрузите новую версию после доработки. Решения по этой версии сохранены." />}
      {review.status === 'approved' && <Alert type="info" message="Внутреннее согласование завершено. Это не электронная подпись и не официальный выпуск." />}
    </Space>
  );
}
