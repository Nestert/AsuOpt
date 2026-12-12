import React, { useState, useEffect, useRef } from 'react';
import {
  Table,
  Button,
  Drawer,
  Modal,
  Form,
  Input,
  Upload,
  Space,
  Typography,
  Tooltip,
  Popconfirm,
  Tag,
  App,
  Alert,
  Spin,
} from 'antd';
import {
  UploadOutlined,
  HistoryOutlined,
  DownloadOutlined,
  DeleteOutlined,
  PlusOutlined,
  FileOutlined,
  DiffOutlined,
  ReloadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type { UploadFile } from 'antd/es/upload/interface';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useImpact } from '../workspace/useImpact';
import { useUrl, positive, useDraft } from '../workspace/location';
import { documentService } from '../services/api';
import { pilot, usePilot, useProjectData } from '../workspace/pilot';
import PdfReview from './PdfReview';
import RemarkRegister from './RemarkRegister';
import DocumentControlBoard from './DocumentControlBoard';
import ImpactMatrix from './ImpactMatrix';
import RevisionReview from './RevisionReview';
import { useProject } from '../contexts/ProjectContext';

const { Text } = Typography;

interface DocumentVersion {
  id: number;
  versionNumber: number;
  filename: string;
  fileSize: number | null;
  mimeType: string | null;
  changeComment: string | null;
  createdAt: string;
  uploader?: { id: number; username: string } | null;
  review?: { revisionLabel: string; status: string } | null;
  comparisonId?: number | null;
  comparisonStatus?: string | null;
}

interface DocumentRecord {
  id: number;
  name: string;
  description: string | null;
  projectId: number;
  createdBy?: number | null;
  createdAt: string;
  updatedAt: string;
  latestVersion: DocumentVersion | null;
  versions?: DocumentVersion[];
}

interface ComparisonReport {
  id: number;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  reportText: string | null;
  reportJson: any;
  warnings: string[] | null;
  baseVersion: { id: number; versionNumber: number; filename: string } | null;
  targetVersion: { id: number; versionNumber: number; filename: string } | null;
  startedAt: string | null;
  finishedAt: string | null;
}

const formatFileSize = (bytes: number | null): string => {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
};

const triggerDownload = (blob: Blob, filename: string) => {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
};

const reviewLabel: Record<string, string> = {
  draft: 'В разработке',
  in_review: 'На проверке',
  returned: 'На доработке',
  approved: 'Согласовано',
};
const comparisonStatusTag = (status: string | null | undefined) => {
  if (!status) return null;
  const map: Record<string, { color: string; label: string }> = {
    PENDING: { color: 'default', label: 'В очереди' },
    RUNNING: { color: 'processing', label: 'Выполняется' },
    DONE: { color: 'success', label: 'Готово' },
    FAILED: { color: 'error', label: 'Ошибка' },
  };
  const cfg = map[status] || { color: 'default', label: status };
  return <Tag color={cfg.color}>{cfg.label}</Tag>;
};

const DocumentManagerContent: React.FC = () => {
  const { message } = App.useApp();
  const { currentProjectId, currentProject } = useProject();
  const mode = usePilot();
  const readonly = currentProject?.status === 'archived' || (pilot && !mode.data?.writable);
  const { params, change } = useUrl();
  const client = useQueryClient();
  const impactEnabled = useImpact().data;
  const section = params.get('section');
  const boardVisible = section === 'board';
  const impactVisible = section === 'impact' && impactEnabled;
  const registryPage = positive(params.get('docPage'));
  const registrySize = [20, 50, 100].find((n) => n === Number(params.get('docSize'))) || 50;
  const registry = useQuery<{ rows: DocumentRecord[]; total: number }>({
    queryKey: ['project', currentProjectId, 'documents', 'registry', registryPage, registrySize],
    queryFn: () => documentService.listDocumentPage(currentProjectId!, registryPage, registrySize),
    enabled: !!currentProjectId && !boardVisible && !impactVisible,
  });
  useEffect(() => {
    const data = registry.data;
    if (data && registryPage > 1 && !data.rows.length)
      change({ docPage: Math.max(1, Math.ceil(data.total / registrySize)) }, true);
  }, [registry.data, registryPage, registrySize, change]);
  const loadDocuments = () =>
    client.invalidateQueries({ queryKey: ['project', currentProjectId, 'documents'] });
  const docId = positive(params.get('doc'), 0);
  const links = useProjectData<{
    items: { id: number; posDesignation: string; page: number; version: number }[];
  }>(currentProjectId || 0, 'documents/' + docId + '/devices', {}, pilot && !!docId && !!currentProjectId);
  const remarks = params.get('remarks') === '1';
  const selected = useQuery<DocumentRecord>({
    queryKey: ['project', currentProjectId, 'documents', 'detail', docId],
    enabled: !!docId,
    queryFn: async () => {
      const row = await documentService.getDocument(docId);
      if (row.projectId !== currentProjectId || row.id !== docId) throw Error('Документ не найден в проекте');
      return row;
    },
  });
  const versionsDoc = !remarks ? selected.data : null;
  const remarkDoc = remarks ? selected.data : null;
  const history = useQuery<DocumentVersion[]>({
    queryKey: ['project', currentProjectId, 'documents', 'versions', docId],
    enabled: !!versionsDoc,
    queryFn: () => documentService.listVersions(docId),
    refetchOnMount: 'always',
    refetchInterval: (q) =>
      q.state.data?.some((v) => ['PENDING', 'RUNNING'].includes(v.comparisonStatus || '')) ? 3000 : false,
  });
  const closeDoc = () => {
    change({ doc: null, remarks: null, version: null, sheet: null });
    for (const view of ['registry', 'board']) {
      void client.invalidateQueries({ queryKey: ['project', currentProjectId, 'documents', view] });
    }
  };

  const openVersions = (id: number, version?: number) => change({ doc: id, version, sheet: null, remarks: null });
  const refreshVersionComparisons = () => history.refetch();

  // Модалка создания документа
  const [createVisible, setCreateVisible] = useState(false);
  const [createForm] = Form.useForm();
  const [createFileList, setCreateFileList] = useState<UploadFile[]>([]);
  const [createLoading, setCreateLoading] = useState(false);

  // Модалка загрузки новой версии
  const [uploadVisible, setUploadVisible] = useState(false);
  const [uploadTargetDoc, setUploadTargetDoc] = useState<DocumentRecord | null>(null);
  const [uploadForm] = Form.useForm();
  const [uploadFileList, setUploadFileList] = useState<UploadFile[]>([]);
  const [uploadLoading, setUploadLoading] = useState(false);

  const [pdfDirty, setPdfDirty] = useState(false);
  useDraft(createVisible || uploadVisible || pdfDirty, createLoading || uploadLoading, true);
  const [pdfTarget, setPdfTarget] = useState<{
    doc: DocumentRecord;
    version: Pick<DocumentVersion, 'id' | 'versionNumber'>;
    page?: number;
  } | null>(null);
  const [historyReview, setHistoryReview] = useState<DocumentVersion | null>(null);
  // A version link without a sheet opens its review directly. The drawer keeps its own selection.
  const reviewId = !params.has('sheet') ? positive(params.get('version'), 0) : 0;
  const linkedReview = reviewId ? history.data?.find((v) => v.id === reviewId) : undefined;
  const reviewVersion = linkedReview ?? historyReview;
  const reviewTarget = versionsDoc && reviewVersion ? { doc: versionsDoc, version: reviewVersion } : null;

  // Версии с активным polling сравнения (comparisonId → documentId)
  const pollingRef = useRef<Map<number, ReturnType<typeof setInterval>>>(new Map());

  // Модалка отчёта сравнения
  const [reportVisible, setReportVisible] = useState(false);
  const [reportData, setReportData] = useState<ComparisonReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  useEffect(() => {
    setHistoryReview(null);
    setPdfTarget(null);
    setReportVisible(false);
    setPdfDirty(false);
  }, [docId]);

  useEffect(() => {
    const version = history.data?.find((v) => v.id === positive(params.get('version'), 0));
    if (versionsDoc && version && params.get('sheet')) {
      setPdfTarget({ doc: versionsDoc, version, page: positive(params.get('sheet')) });
      change({ sheet: null, version: null }, true);
    }
  }, [versionsDoc, history.data, params, change]);

  // Очистка polling при unmount
  useEffect(() => {
    const map = pollingRef.current;
    return () => {
      map.forEach((t) => clearInterval(t));
    };
  }, []);

  // --- Создание ---
  const handleCreate = async () => {
    try {
      const values = await createForm.validateFields();
      if (!createFileList[0]?.originFileObj) {
        message.error('Выберите файл');
        return;
      }
      setCreateLoading(true);
      const formData = new FormData();
      formData.append('name', values.name);
      if (values.description) formData.append('description', values.description);
      if (values.changeComment) formData.append('changeComment', values.changeComment);
      formData.append('projectId', String(currentProjectId));
      formData.append('file', createFileList[0].originFileObj as File);
      await documentService.createDocument(formData);
      message.success('Документ загружен');
      setCreateVisible(false);
      createForm.resetFields();
      setCreateFileList([]);
      loadDocuments();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error('Ошибка при создании документа');
    } finally {
      setCreateLoading(false);
    }
  };

  // --- Загрузка версии ---
  const openUploadVersion = (doc: DocumentRecord) => {
    setUploadTargetDoc(doc);
    setUploadVisible(true);
    setUploadFileList([]);
    uploadForm.resetFields();
  };

  const handleUploadVersion = async () => {
    if (!uploadTargetDoc) return;
    try {
      const values = await uploadForm.validateFields();
      if (!uploadFileList[0]?.originFileObj) {
        message.error('Выберите файл');
        return;
      }
      setUploadLoading(true);
      const formData = new FormData();
      if (values.changeComment) formData.append('changeComment', values.changeComment);
      formData.append('file', uploadFileList[0].originFileObj as File);
      const newVersion = await documentService.uploadVersion(uploadTargetDoc.id, formData);
      message.success('Новая версия загружена');
      setUploadVisible(false);
      setUploadTargetDoc(null);
      loadDocuments();

      // Если запустилось сравнение — начать polling
      if (
        newVersion.comparisonId &&
        newVersion.comparisonStatus &&
        newVersion.comparisonStatus !== 'DONE' &&
        newVersion.comparisonStatus !== 'FAILED'
      ) {
        startComparisonPolling(uploadTargetDoc.id, newVersion.comparisonId);
        message.info('Сравнение версий запущено, статус обновится автоматически');
      }
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error('Ошибка при загрузке версии');
    } finally {
      setUploadLoading(false);
    }
  };

  const startComparisonPolling = (documentId: number, comparisonId: number) => {
    if (pollingRef.current.has(comparisonId)) return;
    const timer = setInterval(async () => {
      try {
        const data = await documentService.getComparison(documentId, comparisonId);
        if (data.status === 'DONE' || data.status === 'FAILED') {
          clearInterval(timer);
          pollingRef.current.delete(comparisonId);
          if (data.status === 'DONE') {
            message.success('Сравнение версий завершено');
          } else {
            message.warning('Сравнение версий завершилось с ошибкой');
          }
          void client.invalidateQueries({
            queryKey: ['project', currentProjectId, 'documents', 'versions', documentId],
          });
        }
      } catch {
        clearInterval(timer);
        pollingRef.current.delete(comparisonId);
      }
    }, 3000);
    pollingRef.current.set(comparisonId, timer);
  };

  // --- Скачивание ---
  const handleDownload = async (doc: DocumentRecord, version: DocumentVersion) => {
    try {
      const blob = await documentService.downloadVersion(doc.id, version.id);
      triggerDownload(blob, version.filename);
    } catch {
      message.error('Ошибка при скачивании файла');
    }
  };

  // --- Удаление ---
  const handleDelete = async (docId: number) => {
    try {
      await documentService.deleteDocument(docId);
      message.success('Документ удалён');
      loadDocuments();
    } catch {
      message.error('Ошибка при удалении документа');
    }
  };

  // --- Просмотр отчёта ---
  const openReport = async (documentId: number, comparisonId: number) => {
    setReportVisible(true);
    setReportLoading(true);
    try {
      const data = await documentService.getComparison(documentId, comparisonId);
      setReportData(data);
    } catch {
      message.error('Не удалось загрузить отчёт');
      setReportVisible(false);
    } finally {
      setReportLoading(false);
    }
  };

  const openVersionComparison = async (documentId: number, versionId: number) => {
    setReportVisible(true);
    setReportLoading(true);
    try {
      const data = await documentService.getVersionComparison(documentId, versionId);
      if (!data) {
        message.info('Отчёт сравнения для этой версии не найден');
        setReportVisible(false);
      } else {
        setReportData(data);
      }
    } catch {
      message.error('Не удалось загрузить отчёт');
      setReportVisible(false);
    } finally {
      setReportLoading(false);
    }
  };

  const handleDownloadReport = async () => {
    if (!reportData || !versionsDoc) return;
    try {
      const blob = await documentService.downloadComparisonReport(versionsDoc.id, reportData.id);
      triggerDownload(blob, `comparison_${reportData.id}.txt`);
    } catch {
      message.error('Ошибка при скачивании отчёта');
    }
  };

  const columns = [
    {
      title: 'Название',
      dataIndex: 'name',
      key: 'name',
      render: (name: string, record: DocumentRecord) => (
        <Space>
          <FileOutlined />
          <div>
            <button className="record-name" onClick={() => openVersions(record.id)}>
              {name}
            </button>
            {record.description && <div className="muted">{record.description}</div>}
          </div>
        </Space>
      ),
    },
    {
      title: 'Версия',
      key: 'version',
      width: 146,
      render: (_: unknown, record: DocumentRecord) =>
        record.latestVersion ? (
          <Space direction="vertical" size={0}>
            <Tag color="blue">
              Рев. {record.latestVersion.review?.revisionLabel || record.latestVersion.versionNumber}
            </Tag>
            <Tag>{reviewLabel[record.latestVersion.review?.status || 'draft']}</Tag>
            <button className="record-name" onClick={() => openVersions(record.id, record.latestVersion!.id)}>
              Карточка ревизии
            </button>
          </Space>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: 'Файл',
      key: 'filename',
      render: (_: unknown, record: DocumentRecord) =>
        record.latestVersion ? (
          <Space direction="vertical" size={0}>
            <Text>{record.latestVersion.filename}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {formatFileSize(record.latestVersion.fileSize)}
            </Text>
          </Space>
        ) : (
          '—'
        ),
    },
    {
      title: 'Последнее обновление',
      key: 'updatedAt',
      width: 170,
      render: (_: unknown, record: DocumentRecord) => new Date(record.updatedAt).toLocaleString('ru-RU'),
    },
    {
      title: 'Действия',
      key: 'actions',
      width: 252,
      render: (_: unknown, record: DocumentRecord) => (
        <Space>
          {record.latestVersion && (
            <Tooltip title="Скачать актуальную версию">
              <Button
                icon={<DownloadOutlined />}
                size="small"
                onClick={() => handleDownload(record, record.latestVersion!)}
              />
            </Tooltip>
          )}
          <Tooltip title="История версий">
            <Button
              icon={<HistoryOutlined />}
              aria-label="История версий"
              size="small"
              onClick={() => openVersions(record.id)}
            />
          </Tooltip>
          <Button size="small" onClick={() => change({ doc: record.id, remarks: 1 })}>
            Замечания
          </Button>
          <Tooltip title="Загрузить новую версию">
            <Button
              disabled={readonly}
              aria-label="Загрузить новую версию"
              icon={<UploadOutlined />}
              size="small"
              onClick={() => openUploadVersion(record)}
            />
          </Tooltip>
          <Popconfirm
            disabled={readonly || pilot}
            title="Удалить документ и все его версии?"
            onConfirm={() => handleDelete(record.id)}
            okText="Удалить"
            cancelText="Отмена"
          >
            <Tooltip title="Удалить">
              <Button
                disabled={readonly || pilot}
                aria-label="Удалить документ"
                icon={<DeleteOutlined />}
                size="small"
                danger
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const linkedDevices = links.data?.items || [];
  const versionColumns = [
    {
      title: 'Версия',
      dataIndex: 'versionNumber',
      key: 'versionNumber',
      width: 144,
      render: (v: number, record: DocumentVersion) => (
        <Space direction="vertical" size={0}>
          <Tag color="blue">Рев. {record.review?.revisionLabel || v}</Tag>
          <Tag>{reviewLabel[record.review?.status || 'draft']}</Tag>
          {linkedDevices
            .filter((l) => l.version === record.versionNumber)
            .map((l) => (
              <button
                className="record-name"
                key={l.id + '-' + l.page}
                onClick={() => change({ section: 'devices', device: l.id, doc: null, remarks: null })}
              >
                {l.posDesignation} · л. {l.page}
              </button>
            ))}
        </Space>
      ),
    },
    {
      title: 'Файл',
      dataIndex: 'filename',
      key: 'filename',
    },
    {
      title: 'Размер',
      dataIndex: 'fileSize',
      key: 'fileSize',
      width: 100,
      render: formatFileSize,
    },
    {
      title: 'Комментарий',
      dataIndex: 'changeComment',
      key: 'changeComment',
      render: (v: string | null) => v || <Text type="secondary">—</Text>,
    },
    {
      title: 'Загрузил',
      key: 'uploader',
      width: 120,
      render: (_: unknown, record: DocumentVersion) =>
        record.uploader?.username || <Text type="secondary">—</Text>,
    },
    {
      title: 'Дата',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('ru-RU'),
    },
    {
      title: 'Проверка',
      key: 'review',
      render: (_: unknown, record: DocumentVersion) =>
        versionsDoc && (
          <Space>
            <Button size="small" onClick={() => setHistoryReview(record)}>
              Карточка
            </Button>
            {record.filename.toLowerCase().endsWith('.pdf') && (
              <Button size="small" onClick={() => setPdfTarget({ doc: versionsDoc, version: record })}>
                PDF
              </Button>
            )}
          </Space>
        ),
    },
    {
      title: 'Сравнение',
      key: 'comparison',
      width: 160,
      render: (_: unknown, record: DocumentVersion) => {
        if (!versionsDoc) return null;
        if (!record.comparisonId && !record.comparisonStatus) {
          // Попробуем загрузить сравнение по версии
          return (
            <Tooltip title="Загрузить отчёт сравнения">
              <Button
                icon={<DiffOutlined />}
                size="small"
                onClick={() => openVersionComparison(versionsDoc.id, record.id)}
              />
            </Tooltip>
          );
        }
        return (
          <Space size={4}>
            {comparisonStatusTag(record.comparisonStatus)}
            {(record.comparisonStatus === 'DONE' || record.comparisonStatus === 'FAILED') &&
              record.comparisonId && (
                <Tooltip title="Просмотр отчёта">
                  <Button
                    icon={<DiffOutlined />}
                    size="small"
                    onClick={() => openReport(versionsDoc.id, record.comparisonId!)}
                  />
                </Tooltip>
              )}
            {(record.comparisonStatus === 'PENDING' || record.comparisonStatus === 'RUNNING') &&
              record.comparisonId && (
                <Tooltip title="Обновить статус">
                  <Button
                    icon={<ReloadOutlined spin={record.comparisonStatus === 'RUNNING'} />}
                    size="small"
                    onClick={() => {
                      if (record.comparisonId) {
                        startComparisonPolling(versionsDoc.id, record.comparisonId);
                        refreshVersionComparisons();
                      }
                    }}
                  />
                </Tooltip>
              )}
          </Space>
        );
      },
    },
    {
      title: '',
      key: 'download',
      width: 50,
      render: (_: unknown, record: DocumentVersion) =>
        versionsDoc ? (
          <Tooltip title="Скачать">
            <Button
              icon={<DownloadOutlined />}
              size="small"
              onClick={() => handleDownload(versionsDoc, record)}
            />
          </Tooltip>
        ) : null,
    },
  ];

  return (
    <div className="docs-page">
      <div className="page-heading">
        <h1>Документация</h1>
        {!readonly && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setCreateVisible(true);
              createForm.resetFields();
              setCreateFileList([]);
            }}
          >
            Загрузить документ
          </Button>
        )}
      </div>
      <div className="surface">
        <nav aria-label="Документация" className="switcher">
          {[
            ['documents', 'Реестр документов'],
            ['board', 'Доска контроля'],
            ...(impactEnabled ? [['impact', 'Матрица влияния']] : []),
          ].map(([key, label]) => (
            <button
              key={key}
              aria-current={key === section ? 'page' : undefined}
              onClick={() => change({ section: key, doc: null, remarks: null, version: null, sheet: null })}
            >
              {label}
            </button>
          ))}
        </nav>
        {selected.isError && (
          <Alert
            type="error"
            message="Не удалось открыть документ в этом проекте"
            action={
              <Space>
                <Button onClick={() => selected.refetch()}>Повторить</Button>
                <Button onClick={closeDoc}>Закрыть</Button>
              </Space>
            }
          />
        )}
        {docId > 0 && (selected.isPending || (!!reviewId && versionsDoc && history.isPending)) && <Spin />}
        {boardVisible ? (
          <section aria-label="Доска контроля документации">
            <DocumentControlBoard
              projectId={currentProjectId!}
              openVersions={openVersions}
              openRemarks={(id) => change({ doc: id, remarks: 1 })}
            />
          </section>
        ) : impactVisible ? (
          <section aria-label="Матрица влияния изменений">
            <ImpactMatrix
              projectId={currentProjectId!}
              openDocument={(id) => change({ doc: id, remarks: null })}
            />
          </section>
        ) : (
          <section aria-label="Реестр документов">
            {registry.isError ? (
              <Alert
                type="error"
                message="Не удалось загрузить документы"
                action={<Button onClick={() => registry.refetch()}>Повторить</Button>}
              />
            ) : (
              <Table
                rowKey="id"
                size="small"
                scroll={{ x: 990 }}
                columns={columns}
                dataSource={registry.data?.rows}
                loading={registry.isFetching}
                pagination={{
                  current: registryPage,
                  pageSize: registrySize,
                  total: registry.data?.total,
                  showSizeChanger: true,
                  pageSizeOptions: [20, 50, 100],
                  onChange: (page, size) =>
                    change({ docPage: size !== registrySize ? 1 : page, docSize: size }),
                }}
                locale={{ emptyText: 'Нет документов' }}
              />
            )}
          </section>
        )}
      </div>

      {/* Модалка создания */}
      <Modal
        title="Загрузить документ"
        open={createVisible}
        onOk={handleCreate}
        onCancel={() => setCreateVisible(false)}
        confirmLoading={createLoading}
        okText="Загрузить"
        cancelText="Отмена"
      >
        <Form form={createForm} layout="vertical">
          <Form.Item name="name" label="Название" rules={[{ required: true, message: 'Введите название' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="Описание">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="changeComment" label="Комментарий к версии v1">
            <Input />
          </Form.Item>
          <Form.Item label="Файл" required>
            <Upload
              beforeUpload={() => false}
              fileList={createFileList}
              onChange={({ fileList }) => setCreateFileList(fileList.slice(-1))}
              maxCount={1}
            >
              <Button icon={<UploadOutlined />}>Выбрать файл</Button>
            </Upload>
          </Form.Item>
        </Form>
      </Modal>

      {/* Модалка загрузки версии */}
      <Modal
        title={`Новая версия: ${uploadTargetDoc?.name}`}
        open={uploadVisible}
        onOk={handleUploadVersion}
        onCancel={() => setUploadVisible(false)}
        confirmLoading={uploadLoading}
        okText="Загрузить"
        cancelText="Отмена"
      >
        <Form form={uploadForm} layout="vertical">
          <Form.Item name="changeComment" label="Комментарий к изменениям">
            <Input placeholder="Что изменилось в этой версии?" />
          </Form.Item>
          <Form.Item label="Файл" required>
            <Upload
              beforeUpload={() => false}
              fileList={uploadFileList}
              onChange={({ fileList }) => setUploadFileList(fileList.slice(-1))}
              maxCount={1}
            >
              <Button icon={<UploadOutlined />}>Выбрать файл</Button>
            </Upload>
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        aria-label={'История версий: ' + versionsDoc?.name}
        title={
          <Space wrap>
            <span>История версий: {versionsDoc?.name}</span>
            <Button
              aria-label="Обновить"
              icon={<ReloadOutlined />}
              size="small"
              onClick={refreshVersionComparisons}
            />
          </Space>
        }
        open={!!versionsDoc && (!reviewId || (!history.isPending && !linkedReview))}
        onClose={closeDoc}
        width="min(1120px,100vw)"
        destroyOnClose
      >
        {!!reviewId && history.isSuccess && !linkedReview && (
          <Alert type="warning" message="Запрошенная версия не найдена. Выберите версию из истории." />
        )}
        {history.isError ? (
          <Alert
            type="error"
            message="Не удалось загрузить историю версий"
            action={<Button onClick={refreshVersionComparisons}>Повторить</Button>}
          />
        ) : (
          <Table
            rowKey="id"
            columns={versionColumns}
            dataSource={history.data}
            loading={history.isPending}
            scroll={{ x: 1060 }}
            pagination={false}
            size="small"
          />
        )}
      </Drawer>

      <Modal
        title={
          reviewTarget
            ? `Ревизия: ${reviewTarget.doc.name} · v${reviewTarget.version.versionNumber}`
            : 'Ревизия'
        }
        open={!!reviewTarget}
        footer={null}
        onCancel={() => linkedReview ? closeDoc() : setHistoryReview(null)}
        destroyOnClose
      >
        {reviewTarget && (
          <RevisionReview
            readonly={readonly}
            key={reviewTarget.version.id}
            documentId={reviewTarget.doc.id}
            versionId={reviewTarget.version.id}
            creatorId={reviewTarget.doc.createdBy}
            openPdf={reviewTarget.version.filename.toLowerCase().endsWith('.pdf')
              ? () => setPdfTarget(reviewTarget) : undefined}
            onChanged={() => {
              loadDocuments();
              void client.invalidateQueries({ queryKey: ['project', currentProjectId, 'engineering', 'tasks'] });
            }}
          />
        )}
      </Modal>

      <Modal
        title={remarkDoc ? `Замечания: ${remarkDoc.name}` : 'Замечания'}
        open={!!remarkDoc}
        width="95vw"
        footer={null}
        onCancel={closeDoc}
        destroyOnClose
      >
        {remarkDoc && (
          <RemarkRegister
            readonly={readonly}
            key={remarkDoc.id}
            documentId={remarkDoc.id}
            openPdf={(version, page) => setPdfTarget({ doc: remarkDoc, version, page })}
          />
        )}
      </Modal>

      <Modal
        title={pdfTarget ? `PDF: ${pdfTarget.doc.name} · v${pdfTarget.version.versionNumber}` : 'PDF'}
        open={!!pdfTarget}
        transitionName=""
        width="100vw"
        style={{ top: 0, maxWidth: '100vw', padding: 0, margin: 0 }}
        styles={{
          content: { height: '100dvh', borderRadius: 0, display: 'flex', flexDirection: 'column' },
          header: { paddingRight: 32, overflowWrap: 'anywhere', maxHeight: '15dvh', overflow: 'auto' },
          body: { flex: 1, minHeight: 0 },
        }}
        footer={null}
        onCancel={() => {
          if (!pdfDirty || window.confirm('Закрыть PDF без сохранения замечания?')) {
            setPdfDirty(false);
            setPdfTarget(null);
            void loadDocuments();
          }
        }}
        destroyOnClose
      >
        {pdfTarget && (
          <PdfReview
            readonly={readonly}
            onDirty={setPdfDirty}
            key={pdfTarget.version.id}
            documentId={pdfTarget.doc.id}
            versionId={pdfTarget.version.id}
            initialPage={pdfTarget.page}
          />
        )}
      </Modal>

      {/* Модалка отчёта сравнения */}
      <Modal
        title={
          reportData
            ? `Сравнение: v${reportData.baseVersion?.versionNumber} → v${reportData.targetVersion?.versionNumber}`
            : 'Отчёт сравнения'
        }
        open={reportVisible}
        onCancel={() => {
          setReportVisible(false);
          setReportData(null);
        }}
        footer={
          reportData?.status === 'DONE' ? (
            <Button icon={<DownloadOutlined />} onClick={handleDownloadReport}>
              Скачать .txt
            </Button>
          ) : null
        }
        width={800}
      >
        {reportLoading && <Spin style={{ display: 'block', textAlign: 'center', padding: 32 }} />}
        {!reportLoading && reportData && (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Space>
              <Text type="secondary">Статус:</Text>
              {comparisonStatusTag(reportData.status)}
              {reportData.finishedAt && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {new Date(reportData.finishedAt).toLocaleString('ru-RU')}
                </Text>
              )}
            </Space>

            {reportData.warnings && reportData.warnings.length > 0 && (
              <Alert
                type="warning"
                icon={<WarningOutlined />}
                showIcon
                message="Предупреждения"
                description={
                  <ul style={{ margin: 0, paddingLeft: 16 }}>
                    {reportData.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                }
              />
            )}

            {reportData.status === 'DONE' && reportData.reportJson && (
              <Alert
                type="info"
                message={`Изменено листов: ${reportData.reportJson.changedPages ?? '?'} из ${reportData.reportJson.pageCount ?? '?'}`}
              />
            )}

            {reportData.status === 'DONE' && reportData.reportText && (
              <pre
                style={{
                  background: '#f6f8fa',
                  border: '1px solid #d0d7de',
                  borderRadius: 6,
                  padding: 12,
                  fontSize: 12,
                  maxHeight: 400,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {reportData.reportText}
              </pre>
            )}

            {(reportData.status === 'PENDING' || reportData.status === 'RUNNING') && (
              <Alert type="info" message="Сравнение ещё выполняется. Попробуйте открыть позже." />
            )}

            {reportData.status === 'FAILED' && (
              <Alert type="error" message="Сравнение завершилось с ошибкой." />
            )}
          </Space>
        )}
      </Modal>
    </div>
  );
};

const DocumentManager: React.FC = () => (
  <App>
    <DocumentManagerContent />
  </App>
);

export default DocumentManager;
