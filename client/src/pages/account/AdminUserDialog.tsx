import { Alert, Button, Form, Input, Modal, Radio } from 'antd';
import {
  createAccountUserSchema, updateAccountUserSchema, type AccountUserDto, type CreateAccountUser, type UpdateAccountUser, userRoles,
} from '../../../../server/src/contracts/accounts';
import type { WorkspaceError } from '../../workspace/api';
import { fieldIssues, roleNames } from './accountState';

type EditorProps = {
  error?: WorkspaceError; busy: boolean; onCancel: () => void; onEdit: () => void; onError: (error: WorkspaceError) => void;
};
function hints(error: WorkspaceError | undefined, name: string) {
  const help = error?.fieldErrors?.[name]?.join('. ');
  return { help, validateStatus: help ? 'error' as const : undefined };
}

export function CreateUserDialog({ error, busy, onCancel, onEdit, onError, onSubmit }: EditorProps & { onSubmit: (input: CreateAccountUser) => void }) {
  const submit = ({ username = '', email = '', password = '', role = 'user' }: CreateAccountUser) => {
    const parsed = createAccountUserSchema.safeParse({ username, email, password, role });
    if (parsed.success) onSubmit(parsed.data);
    else onError(fieldIssues(parsed.error.issues));
  };
  return <Modal open className="account-dialog" title="Создать пользователя" onCancel={onCancel} closable={!busy} maskClosable={false} keyboard={!busy}
    footer={<div className="account-actions"><Button disabled={busy} onClick={onCancel}>Отмена</Button>
      <Button type="primary" htmlType="submit" form="create-account-user" loading={busy}>Создать</Button></div>}>
    {error && <Alert type="error" showIcon message={error.message} />}
    <Form<CreateAccountUser> id="create-account-user" name="create-account-user" layout="vertical" preserve={false}
      disabled={busy} initialValues={{ role: 'user' }} onValuesChange={onEdit} onFinish={submit} requiredMark={false}>
      <Form.Item label="Имя пользователя" name="username" {...hints(error, 'username')}>
        <Input autoComplete="off" maxLength={50} />
      </Form.Item>
      <Form.Item label="Электронная почта" name="email" {...hints(error, 'email')}>
        <Input autoComplete="off" maxLength={100} inputMode="email" />
      </Form.Item>
      <Form.Item label="Начальный пароль" name="password" {...hints(error, 'password')} extra="От 12 символов, до 72 байт UTF-8.">
        <Input.Password autoComplete="new-password" maxLength={72} />
      </Form.Item>
      <Form.Item label="Роль" name="role" {...hints(error, 'role')}>
        <Radio.Group className="account-radio">{userRoles.map(role => <Radio key={role} value={role}>{roleNames[role]}</Radio>)}</Radio.Group>
      </Form.Item>
    </Form>
  </Modal>;
}

export function AccessDialog({ subject, current, error, busy, onCancel, onEdit, onError, onSubmit, onReload }: EditorProps & {
  subject: AccountUserDto; current?: AccountUserDto; onSubmit: (input: UpdateAccountUser) => void; onReload: (user: AccountUserDto) => void;
}) {
  const stale = current && current.updatedAt !== subject.updatedAt;
  const submit = (values: Pick<UpdateAccountUser, 'role' | 'isActive'>) => {
    if (stale) return;
    const parsed = updateAccountUserSchema.safeParse({ ...values, expectedUpdatedAt: subject.updatedAt });
    if (parsed.success) onSubmit(parsed.data);
    else onError(fieldIssues(parsed.error.issues));
  };
  return <Modal open className="account-dialog" title="Доступ и роль" onCancel={onCancel} closable={!busy} maskClosable={false} keyboard={!busy}
    footer={<div className="account-actions"><Button disabled={busy} onClick={onCancel}>Отмена</Button>
      <Button type="primary" htmlType="submit" form="account-access" loading={busy} disabled={Boolean(stale)}>Сохранить</Button></div>}>
    <p className="account-subject">{subject.username} · {subject.email}</p>
    <Alert type="info" showIcon message="Изменение роли или доступа завершит все сессии пользователя." />
    {error && <Alert type="error" showIcon message={error.message} />}
    {stale && <Alert type="warning" showIcon message="Запись обновилась"
      action={<Button size="small" disabled={busy} onClick={() => onReload(current)}>Загрузить данные</Button>} />}
    <Form<Pick<UpdateAccountUser, 'role' | 'isActive'>> id="account-access" name="account-access" layout="vertical" preserve={false}
      disabled={busy} initialValues={{ role: subject.role, isActive: subject.isActive }} onValuesChange={onEdit} onFinish={submit} requiredMark={false}>
      <Form.Item label="Роль" name="role" {...hints(error, 'role')}>
        <Radio.Group className="account-radio">{userRoles.map(role => <Radio key={role} value={role}>{roleNames[role]}</Radio>)}</Radio.Group>
      </Form.Item>
      <Form.Item label="Доступ" name="isActive" {...hints(error, 'isActive')}>
        <Radio.Group className="account-radio"><Radio value={true}>Активен</Radio><Radio value={false}>Отключён</Radio></Radio.Group>
      </Form.Item>
    </Form>
  </Modal>;
}
