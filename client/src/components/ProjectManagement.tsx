import React, { useState } from 'react';
import {
  Modal,
  Alert,
  Table,
  Button,
  Space,
  Form,
  Input,
  App,
  Tag,
  Tooltip,
  Typography,
  Statistic,
  Card,
  Divider,
} from 'antd';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  DownloadOutlined,
  CopyOutlined,
  BarChartOutlined,
  CalculatorOutlined,
} from '@ant-design/icons';
import { Project, CreateProjectRequest, UpdateProjectRequest } from '../interfaces/Project';
import { useProject } from '../contexts/ProjectContext';
import { useDraft } from '../workspace/location';
import { projectService } from '../services/projectService';

const { Text } = Typography;

export default function ProjectManagement() {
  const {
    projects,
    loading,
    failed,
    currentProjectId,
    setCurrentProjectId,
    refreshProjects: loadProjects,
  } = useProject();
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [copyModalVisible, setCopyModalVisible] = useState(false);
  const [costModalVisible, setCostModalVisible] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [copyingProject, setCopyingProject] = useState<Project | null>(null);
  const [costProject, setCostProject] = useState<Project | null>(null);
  const [projectStats, setProjectStats] = useState<any>(null);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [copyForm] = Form.useForm();
  const { message, modal } = App.useApp();

  useDraft(createModalVisible || editModalVisible || copyModalVisible);
  const showStats = async (id: number) => {
    try {
      const stats = await projectService.getProjectStats(id);
      modal.info({
        title: stats.projectName,
        content: (
          <>
            <Statistic title="Устройств в проекте" value={stats.deviceCount} />
            <Text type="secondary">
              Проект обновлён {new Date(stats.lastUpdated).toLocaleString('ru-RU')}
            </Text>
          </>
        ),
      });
    } catch {
      message.error('Не удалось получить статистику проекта');
    }
  };

  const handleCreateProject = async (values: CreateProjectRequest) => {
    try {
      await projectService.createProject(values);
      message.success('Проект создан успешно');
      setCreateModalVisible(false);
      createForm.resetFields();
      loadProjects();
    } catch (error: any) {
      const errorMessage = error.response?.data?.message || 'Не удалось создать проект';
      message.error(errorMessage);
    }
  };

  const handleEditProject = async (values: UpdateProjectRequest) => {
    if (!editingProject) return;

    try {
      await projectService.updateProject(editingProject.id, values);
      message.success('Проект обновлен успешно');
      setEditModalVisible(false);
      setEditingProject(null);
      editForm.resetFields();
      loadProjects();
    } catch (error: any) {
      const errorMessage = error.response?.data?.message || 'Не удалось обновить проект';
      message.error(errorMessage);
    }
  };

  const handleCopyProject = async (values: { name: string; code: string }) => {
    if (!copyingProject) return;

    try {
      await projectService.copyProject(copyingProject.id, values.name, values.code);
      message.success('Проект скопирован успешно');
      setCopyModalVisible(false);
      setCopyingProject(null);
      copyForm.resetFields();
      loadProjects();
    } catch (error: any) {
      const errorMessage = error.response?.data?.message || 'Не удалось скопировать проект';
      message.error(errorMessage);
    }
  };

  const handleDeleteProject = async (project: Project, force: boolean = false) => {
    try {
      await projectService.deleteProject(project.id, force);
      message.success(force ? 'Проект полностью удален' : 'Проект архивирован');
      loadProjects();
    } catch (error: any) {
      const errorMessage = error.response?.data?.message || 'Не удалось удалить проект';
      message.error(errorMessage);
    }
  };

  const handleExportProject = async (project: Project) => {
    try {
      const blob = await projectService.exportProject(project.id);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.code}_export.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      message.success('Проект экспортирован');
    } catch (error) {
      message.error('Не удалось экспортировать проект');
    }
  };

  const handleCostEstimate = async (project: Project) => {
    try {
      // Получить статистику проекта (предполагаем, что есть API для этого)
      // Пока используем deviceCount из проекта
      const deviceCount = project.deviceCount || 0;

      // Предполагаем, что шкафы - это устройства типа 'шкаф' или 'cabinet'
      // Для простоты, оценим шкафы как 10% от устройств
      const cabinetCount = Math.ceil(deviceCount * 0.1);

      // Коэффициенты (настраиваемые)
      const deviceCoefficient = 1.5; // на устройство
      const cabinetCoefficient = 10; // на шкаф

      const totalCost = deviceCount * deviceCoefficient + cabinetCount * cabinetCoefficient;

      setProjectStats({
        deviceCount,
        cabinetCount,
        deviceCoefficient,
        cabinetCoefficient,
        totalCost: Math.round(totalCost * 100) / 100,
      });

      setCostProject(project);
      setCostModalVisible(true);
    } catch (error) {
      message.error('Не удалось рассчитать затраты');
    }
  };

  const showEditModal = (project: Project) => {
    setEditingProject(project);
    editForm.setFieldsValue({
      name: project.name,
      description: project.description,
      status: project.status,
    });
    setEditModalVisible(true);
  };

  const showCopyModal = (project: Project) => {
    setCopyingProject(project);
    copyForm.setFieldsValue({
      name: `Копия ${project.name}`,
      code: `${project.code}_COPY`,
    });
    setCopyModalVisible(true);
  };

  const confirmDelete = (project: Project) => {
    if (project.code === 'DEFAULT') {
      message.warning('Нельзя удалить основной проект');
      return;
    }

    modal.confirm({
      title: 'Удалить проект?',
      content: (
        <div>
          <p>
            Проект: <strong>{project.name}</strong>
          </p>
          <p>
            Устройств: <strong>{project.deviceCount || 0}</strong>
          </p>
          <p>Выберите тип удаления:</p>
        </div>
      ),
      okText: 'Архивировать',
      cancelText: 'Отмена',
      onOk: () => handleDeleteProject(project, false),
      footer: (_, { OkBtn, CancelBtn }) => (
        <div className="bar">
          <Button
            danger
            onClick={() => {
              modal.confirm({
                title: 'Полное удаление проекта',
                content: 'Это действие нельзя отменить. Все данные проекта будут удалены безвозвратно.',
                okText: 'Удалить полностью',
                okType: 'danger',
                cancelText: 'Отмена',
                onOk: () => handleDeleteProject(project, true),
              });
            }}
          >
            Удалить полностью
          </Button>
          <Space>
            <CancelBtn />
            <OkBtn />
          </Space>
        </div>
      ),
    });
  };

  const columns = [
    {
      title: 'Название',
      dataIndex: 'name',
      key: 'name',
      render: (text: string, record: Project) => (
        <Space direction="vertical" size={0}>
          <Text strong={record.id === currentProjectId}>
            <button className="record-name" onClick={() => setCurrentProjectId(record.id)}>
              {text}
            </button>
            {record.id === currentProjectId && (
              <Tag color="blue" style={{ marginLeft: 8, fontSize: '12px' }}>
                Текущий
              </Tag>
            )}
          </Text>
          <Text type="secondary" style={{ fontSize: '12px' }}>
            {record.description}
          </Text>
        </Space>
      ),
    },
    {
      title: 'Код',
      dataIndex: 'code',
      key: 'code',
      width: 120,
      render: (text: string) => <Text code>{text}</Text>,
    },
    {
      title: 'Статус',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: string) => {
        const color = status === 'active' ? 'green' : status === 'archived' ? 'orange' : 'blue';
        const text = status === 'active' ? 'Активный' : status === 'archived' ? 'Архив' : 'Шаблон';
        return <Tag color={color}>{text}</Tag>;
      },
    },
    {
      title: 'Устройств',
      dataIndex: 'deviceCount',
      key: 'deviceCount',
      width: 100,
      render: (count: number) => <Text>{count || 0}</Text>,
    },
    {
      title: 'Обновлен',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 120,
      render: (date: string) => (
        <Text style={{ fontSize: '12px' }}>{new Date(date).toLocaleDateString('ru-RU')}</Text>
      ),
    },
    {
      title: 'Действия',
      key: 'actions',
      width: 224,
      render: (_: any, project: Project) => (
        <Space size="small">
          <Tooltip title="Статистика">
            <Button
              aria-label="Статистика проекта"
              icon={<BarChartOutlined />}
              size="small"
              onClick={() => showStats(project.id)}
            />
          </Tooltip>

          <Tooltip title="Оценка затрат">
            <Button
              aria-label="Оценить трудозатраты"
              icon={<CalculatorOutlined />}
              size="small"
              onClick={() => handleCostEstimate(project)}
            />
          </Tooltip>

          <Tooltip title="Редактировать">
            <Button
              disabled={project.status === 'archived'}
              aria-label="Изменить проект"
              icon={<EditOutlined />}
              size="small"
              onClick={() => showEditModal(project)}
            />
          </Tooltip>

          <Tooltip title="Копировать">
            <Button
              aria-label="Копировать проект"
              icon={<CopyOutlined />}
              size="small"
              onClick={() => showCopyModal(project)}
            />
          </Tooltip>

          <Tooltip title="Экспорт">
            <Button
              aria-label="Экспорт проекта"
              icon={<DownloadOutlined />}
              size="small"
              onClick={() => handleExportProject(project)}
            />
          </Tooltip>

          <Tooltip title="Удалить">
            <Button
              aria-label="Удалить или архивировать проект"
              icon={<DeleteOutlined />}
              size="small"
              danger
              disabled={project.code === 'DEFAULT'}
              onClick={() => confirmDelete(project)}
            />
          </Tooltip>
        </Space>
      ),
    },
  ];

  return (
    <>
      <div className="page-heading">
        <h1>
          Проекты <small>{projects.length}</small>
        </h1>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateModalVisible(true)}>
          Создать проект
        </Button>
      </div>
      <section className="surface">
        {failed ? (
          <Alert
            type="error"
            message="Не удалось получить проекты"
            action={<Button onClick={loadProjects}>Повторить</Button>}
          />
        ) : (
          <Table
            columns={columns}
            dataSource={projects}
            rowKey="id"
            loading={loading}
            scroll={{ x: 920 }}
            pagination={{ defaultPageSize: 20, showSizeChanger: true }}
            size="small"
          />
        )}
      </section>

      {/* Модальное окно создания проекта */}
      <Modal
        title="Создать новый проект"
        open={createModalVisible}
        onCancel={() => {
          setCreateModalVisible(false);
          createForm.resetFields();
        }}
        onOk={() => createForm.submit()}
        okText="Создать"
        cancelText="Отмена"
      >
        <Form form={createForm} layout="vertical" onFinish={handleCreateProject}>
          <Form.Item
            name="name"
            label="Название проекта"
            rules={[{ required: true, message: 'Введите название проекта' }]}
          >
            <Input placeholder="Например: Очистные сооружения №1" />
          </Form.Item>

          <Form.Item
            name="code"
            label="Код проекта"
            rules={[
              { required: true, message: 'Введите код проекта' },
              { pattern: /^[A-Z0-9_-]+$/, message: 'Только заглавные буквы, цифры, _ и -' },
            ]}
          >
            <Input placeholder="Например: OS_001" />
          </Form.Item>

          <Form.Item name="description" label="Описание">
            <Input.TextArea rows={3} placeholder="Краткое описание проекта" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Модальное окно редактирования проекта */}
      <Modal
        title="Редактировать проект"
        open={editModalVisible}
        onCancel={() => {
          setEditModalVisible(false);
          setEditingProject(null);
          editForm.resetFields();
        }}
        onOk={() => editForm.submit()}
        okText="Сохранить"
        cancelText="Отмена"
      >
        <Form form={editForm} layout="vertical" onFinish={handleEditProject}>
          <Form.Item
            name="name"
            label="Название проекта"
            rules={[{ required: true, message: 'Введите название проекта' }]}
          >
            <Input />
          </Form.Item>

          <Form.Item name="description" label="Описание">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      {/* Модальное окно копирования проекта */}
      <Modal
        title="Копировать проект"
        open={copyModalVisible}
        onCancel={() => {
          setCopyModalVisible(false);
          setCopyingProject(null);
          copyForm.resetFields();
        }}
        onOk={() => copyForm.submit()}
        okText="Копировать"
        cancelText="Отмена"
      >
        <Form form={copyForm} layout="vertical" onFinish={handleCopyProject}>
          <Form.Item
            name="name"
            label="Название нового проекта"
            rules={[{ required: true, message: 'Введите название проекта' }]}
          >
            <Input />
          </Form.Item>

          <Form.Item
            name="code"
            label="Код нового проекта"
            rules={[
              { required: true, message: 'Введите код проекта' },
              { pattern: /^[A-Z0-9_-]+$/, message: 'Только заглавные буквы, цифры, _ и -' },
            ]}
          >
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      {/* Модальное окно оценки затрат */}
      <Modal
        title={`Оценка трудозатрат - ${costProject?.name}`}
        open={costModalVisible}
        onCancel={() => {
          setCostModalVisible(false);
          setCostProject(null);
          setProjectStats(null);
        }}
        footer={[
          <Button key="close" onClick={() => setCostModalVisible(false)}>
            Закрыть
          </Button>,
        ]}
        width={600}
      >
        {projectStats && (
          <div>
            <Alert
              type="info"
              message="Приблизительная оценка. Число шкафов принято равным 10 % от числа устройств с округлением вверх."
            />
            <Card>
              <Statistic
                title="Общая оценка трудозатрат"
                value={projectStats.totalCost}
                suffix="часов"
                valueStyle={{ color: '#3f8600' }}
              />
            </Card>

            <Divider />

            <Space direction="vertical" size="small" style={{ width: '100%' }}>
              <div>
                <Text strong>Количество устройств:</Text> {projectStats.deviceCount}
              </div>
              <div>
                <Text strong>Количество шкафов:</Text> {projectStats.cabinetCount}
              </div>
              <div>
                <Text strong>Коэффициент на устройство:</Text> {projectStats.deviceCoefficient} часов
              </div>
              <div>
                <Text strong>Коэффициент на шкаф:</Text> {projectStats.cabinetCoefficient} часов
              </div>
            </Space>

            <Divider />

            <Text type="secondary">
              Формула расчёта: (устройства × {projectStats.deviceCoefficient}) + (шкафы ×{' '}
              {projectStats.cabinetCoefficient})
              <br />
              Оценка является приблизительной и может корректироваться в зависимости от сложности проекта.
            </Text>
          </div>
        )}
      </Modal>
    </>
  );
}
