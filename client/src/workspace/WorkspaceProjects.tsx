import { useState } from 'react';
import { Alert, App, Button, Empty, Form, Input, Modal, Popconfirm, Space, Spin, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useAuth } from '../contexts/AuthContext';
import { useProject } from '../contexts/ProjectContext';
import { Project, CreateProjectRequest } from '../interfaces/Project';
import { projectService } from '../services/projectService';
import { apiClient } from '../services/api';
import { useDraft } from './location';
import { base } from './pilot';
import './engineering.css';

type Editor = { mode: 'create' } | { mode: 'copy' | 'edit'; project: Project };

export default function WorkspaceProjects({ writable, admin }: { writable: boolean; admin: boolean }) {
  const { projects, setCurrentProjectId, refreshProjects, currentProject, loading, failed } = useProject();
  const { user } = useAuth();
  const { message } = App.useApp();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  useDraft(!!editor, saving);

  async function save(action: () => Promise<unknown>, success: string) {
    if (!writable || saving) return;
    setSaving(true);
    try {
      await action();
      setEditor(null);
      await refreshProjects();
      message.success(success);
    } catch (error) {
      const e = error as { response?: { data?: { message?: string } } };
      message.error(e.response?.data?.message || 'Не удалось сохранить проект');
    } finally {
      setSaving(false);
    }
  }

  function submit({ name, code, description }: CreateProjectRequest) {
    if (!editor) return;
    if (editor.mode === 'copy') {
      return save(() => apiClient.post(base(editor.project.id) + 'copy', { name, code }), 'Создана независимая копия проекта');
    }
    if (editor.mode === 'edit') {
      return save(() => projectService.updateProject(editor.project.id, { name, description }), 'Изменения сохранены');
    }
    return save(() => projectService.createProject({ name, code, description }), 'Проект создан');
  }

  function archive(id: number, archived: boolean) {
    return save(
      () => projectService.updateProject(id, { status: archived ? 'archived' : 'active' }),
      archived ? 'Проект перенесён в архив' : 'Проект восстановлен',
    );
  }

  if (loading) return <Spin />;
  if (failed) return <Alert type="error" message="Не удалось загрузить проекты" action={<Button onClick={refreshProjects}>Повторить</Button>} />;
  return (
    <section className="engineering">
      <div className="page-heading">
        <h1>Проекты <small>{projects.length}</small></h1>
        {writable && (
          <div className="tools">
            {admin && currentProject?.status === 'active' && (
              <Button disabled={saving} onClick={() => setEditor({ mode: 'copy', project: currentProject })}>
                Скопировать текущий проект
              </Button>
            )}
            <Button type="primary" icon={<PlusOutlined />} disabled={saving} onClick={() => setEditor({ mode: 'create' })}>
              Создать проект
            </Button>
          </div>
        )}
      </div>
      <div className="surface">
        {!projects.length && <Empty description="Проектов пока нет" />}
        {projects.map((p) => (
          <div className="eng-project" key={p.id}>
            <div style={{ marginRight: 'auto', minWidth: 0, overflowWrap: 'anywhere' }}>
              <button className="record-name" onClick={() => setCurrentProjectId(p.id)}>
                {p.code} · {p.name}
              </button>
              {p.description && <div>{p.description}</div>}
            </div>
            {p.status === 'archived' && <Tag>Архив</Tag>}
            <span>{p.deviceCount ?? 0} поз.</span>
            {writable && (admin || (user && p.createdBy === user.id)) && (
              p.status === 'archived' ? (
                <Button disabled={saving} onClick={() => archive(p.id, false)}>Восстановить</Button>
              ) : (
                <Space wrap>
                  <Button disabled={saving} onClick={() => setEditor({ mode: 'edit', project: p })}>Изменить</Button>
                  <Popconfirm
                    title={'Перенести «' + p.name + '» в архив?'}
                    description="Проект останется доступен для чтения."
                    okText="Перенести"
                    cancelText="Отмена"
                    onConfirm={() => archive(p.id, true)}
                  >
                    <Button disabled={saving}>В архив</Button>
                  </Popconfirm>
                </Space>
              )
            )}
          </div>
        ))}
      </div>
      {editor && (
        <Modal
          title={editor.mode === 'copy' ? 'Копия проекта «' + editor.project.name + '»' :
            editor.mode === 'edit' ? 'Изменить проект «' + editor.project.code + '»' : 'Новый проект'}
          open
          footer={null}
          onCancel={() => { if (!saving) setEditor(null); }}
        >
          <Form layout="vertical" onFinish={submit} disabled={saving}
            initialValues={editor.mode === 'edit' ? { name: editor.project.name, description: editor.project.description ?? '' } : undefined}>
            <Form.Item label="Наименование" name="name" rules={[{ required: true, whitespace: true }]}>
              <Input maxLength={255} />
            </Form.Item>
            {editor.mode !== 'edit' && (
              <Form.Item label="Код" name="code" rules={[{ required: true, whitespace: true }]}>
                <Input maxLength={50} />
              </Form.Item>
            )}
            {editor.mode === 'copy' ? (
              <p>Будут скопированы устройства, назначения, подключения, все версии документов и замечания.
                Журнал выпусков и отчёты сравнения останутся в исходном проекте.</p>
            ) : (
              <Form.Item label="Описание" name="description">
                <Input.TextArea maxLength={5000} rows={3} />
              </Form.Item>
            )}
            <Button htmlType="submit" type="primary" loading={saving}>
              {editor.mode === 'copy' ? 'Создать копию' : editor.mode === 'edit' ? 'Сохранить' : 'Создать'}
            </Button>
          </Form>
        </Modal>
      )}
    </section>
  );
}
