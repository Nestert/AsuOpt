import React, { useEffect, useState } from 'react';
import { Alert, App, Button, Form, Input, Select, Space, Spin, Tag, Typography } from 'antd';
import { documentService } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

type Status = 'draft' | 'in_review' | 'returned' | 'approved';
type Participant = { id: number; username: string };
type Decision = { reviewerId: number; decision: 'approved' | 'returned'; comment: string; decidedAt: string };
type Review = {
  revisionLabel: string; dueDate: string | null; executorIds: number[]; reviewerIds: number[];
  status: Status; decisions: Decision[];
};
type Props = { readonly?:boolean; documentId: number; versionId: number; creatorId?: number | null; onChanged: () => void };
const labels: Record<Status, string> = { draft: 'В разработке', in_review: 'На проверке', returned: 'На доработке', approved: 'Согласовано' };

export default function RevisionReview({ documentId, versionId, creatorId, onChanged, readonly }: Props) {
  const { user } = useAuth();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [review, setReview] = useState<Review | null>(null);
  const [users, setUsers] = useState<Participant[]>([]);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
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
  const canManage = user?.role === 'admin' || user?.id === creatorId;
  const editable = !readonly && canManage && review.status === 'draft';
  const canDecide = !readonly && review.status === 'in_review' && !!user &&
    review.reviewerIds.includes(user.id) && !review.decisions.some(d => d.reviewerId === user.id);
  const options = users.map(u => ({ value: u.id, label: u.username }));
  const name = (id: number) => users.find(u => u.id === id)?.username || `Пользователь ${id}`;
  const apply = async (status: 'draft' | 'in_review') => {
    try {
      const v = await form.validateFields();
      setBusy(true);
      const updated = await documentService.saveReview(documentId, versionId, {
        revisionLabel: v.revisionLabel, dueDate: v.dueDate || null,
        executorIds: v.executorIds || [], reviewerIds: v.reviewerIds || [], status,
      });
      setReview(updated); form.setFieldsValue(updated); onChanged(); message.success('Ревизия сохранена');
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
      <Tag color={review.status === 'approved' ? 'success' : review.status === 'returned' ? 'warning' : 'processing'}>{labels[review.status]}</Tag>
      <Form form={form} layout="vertical" disabled={!editable || busy}>
        <Form.Item name="revisionLabel" label="Обозначение ревизии" rules={[{ required: true, max: 50 }]}>
          <Input maxLength={50} />
        </Form.Item>
        <Form.Item name="dueDate" label="Срок"><Input type="date" /></Form.Item>
        <Form.Item name="executorIds" label="Исполнители"><Select mode="multiple" options={options} optionFilterProp="label" /></Form.Item>
        <Form.Item name="reviewerIds" label="Проверяющие"><Select mode="multiple" options={options} optionFilterProp="label" /></Form.Item>
      </Form>
      {editable && <Space><Button loading={busy} onClick={() => apply('draft')}>Сохранить</Button>
        <Button type="primary" loading={busy} onClick={() => apply('in_review')}>Передать на проверку</Button></Space>}
      {review.reviewerIds.map(id => {
        const d = review.decisions.find(x => x.reviewerId === id);
        return <div key={id}><Typography.Text strong>{name(id)} </Typography.Text>
          <Tag color={d?.decision === 'approved' ? 'green' : d?.decision === 'returned' ? 'red' : 'default'}>
            {d ? labels[d.decision] : 'Ожидает решения'}</Tag>
          {d && <Typography.Paragraph>{d.comment} · {new Date(d.decidedAt).toLocaleString('ru-RU')}</Typography.Paragraph>}</div>;
      })}
      {canDecide && <><Input.TextArea value={comment} maxLength={2000} onChange={e => setComment(e.target.value)} placeholder="Замечания / комментарий к решению" />
        <Space><Button type="primary" loading={busy} onClick={() => decide('approved')}>Согласовать</Button>
          <Button danger loading={busy} onClick={() => decide('returned')}>Вернуть</Button></Space></>}
      {review.status === 'returned' && <Alert type="info" message="Загрузите новую версию после доработки. Решения по этой версии сохранены." />}
      {review.status === 'approved' && <Alert type="info" message="Внутреннее согласование завершено. Это не электронная подпись и не официальный выпуск." />}
    </Space>
  );
}
