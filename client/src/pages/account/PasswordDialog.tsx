import { Alert, Button, Form, Input, Modal } from 'antd';
import { changePasswordSchema, type ChangePassword } from '../../../../server/src/contracts/accounts';
import type { WorkspaceError } from '../../workspace/api';
import { fieldIssues } from './accountState';

type Fields = ChangePassword & { repeat: string };

export function PasswordDialog({ error, busy, onCancel, onEdit, onError, onSubmit }: {
  error?: WorkspaceError; busy: boolean; onCancel: () => void; onEdit: () => void;
  onError: (error: WorkspaceError) => void; onSubmit: (input: ChangePassword) => void;
}) {
  const submit = ({ repeat, ...values }: Fields) => {
    const parsed = changePasswordSchema.safeParse({ currentPassword: values.currentPassword ?? '', newPassword: values.newPassword ?? '' });
    if (!parsed.success) { onError(fieldIssues(parsed.error.issues)); return; }
    if (repeat !== values.newPassword) {
      onError({ message: 'Проверьте поля формы', fieldErrors: { repeat: ['Новые пароли не совпадают'] } }); return;
    }
    onSubmit(parsed.data);
  };
  const help = (key: keyof Fields) => error?.fieldErrors?.[key]?.join('. ');
  const status = (key: keyof Fields) => help(key) ? 'error' as const : undefined;
  return <Modal open className="account-dialog" title="Смена пароля" onCancel={onCancel} closable={!busy} maskClosable={false} keyboard={!busy}
    footer={<div className="account-actions"><Button disabled={busy} onClick={onCancel}>Отмена</Button>
      <Button type="primary" htmlType="submit" form="account-password" loading={busy}>Сменить пароль</Button></div>}>
    <p className="account-hint">После смены пароля сервис завершит все ваши сессии.</p>
    {error && <Alert type="error" showIcon message={error.message} />}
    <Form<Fields> id="account-password" name="account-password" layout="vertical" preserve={false} disabled={busy}
      onValuesChange={onEdit} onFinish={submit} requiredMark={false}>
      <Form.Item label="Текущий пароль" name="currentPassword" help={help('currentPassword')} validateStatus={status('currentPassword')}>
        <Input.Password autoComplete="current-password" maxLength={255} />
      </Form.Item>
      <Form.Item label="Новый пароль" name="newPassword" help={help('newPassword')} validateStatus={status('newPassword')}
        extra="От 12 символов, до 72 байт UTF-8.">
        <Input.Password autoComplete="new-password" maxLength={72} />
      </Form.Item>
      <Form.Item label="Повторите новый пароль" name="repeat" help={help('repeat')} validateStatus={status('repeat')}>
        <Input.Password autoComplete="new-password" maxLength={72} />
      </Form.Item>
    </Form>
  </Modal>;
}
