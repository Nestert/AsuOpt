import { lazy, Suspense, useEffect, useState } from 'react';
import '@ant-design/v5-patch-for-react-19';
import { Alert, App as AntApp, Button, ConfigProvider, Drawer, Dropdown, Empty, Select, Spin } from 'antd';
import {
  AppstoreOutlined,
  DownOutlined,
  FolderOpenOutlined,
  MenuOutlined,
  UserOutlined,
  FileTextOutlined,
  SwapOutlined,
  ToolOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import ruRU from 'antd/lib/locale/ru_RU';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ProjectProvider, useProject } from './contexts/ProjectContext';
import { Navigation, useUrl, useCompact } from './workspace/location';
import { useImpact } from './workspace/useImpact';
import { apiClient } from './services/api';
import './workspace/engineering.css';
import Login from './components/Login';
import Register from './components/Register';
import { pilot, usePilot } from './workspace/pilot';
import './App.css';
const Engineering = lazy(() => import('./workspace/Engineering'));

const WorkspaceProjects = lazy(() => import('./workspace/WorkspaceProjects'));
const WorkspaceSignals = lazy(() => import('./workspace/WorkspaceSignals'));
const WorkspaceImport = lazy(() => import('./workspace/WorkspaceImport'));
const Registry = lazy(() => import('./workspace/Devices'));
const Signals = lazy(() => import('./components/SignalManagement'));
const Documents = lazy(() => import('./components/DocumentManager'));
const Projects = lazy(() => import('./components/ProjectManagement'));
const Admin = lazy(() => import('./components/DatabaseActions'));
const ImportPanel = lazy(() => import('./components/ImportData'));
const ExportPanel = lazy(() => import('./components/DataExport'));

function Brand() {
  return (
    <div className="brand" aria-label="АСУ-Оптимизация">
      <img alt="" src={process.env.PUBLIC_URL + '/asuopt.svg'} width={34} height={34} />
      <span>AsuOpt</span>
    </div>
  );
}
function Loading() {
  return (
    <div className="loading">
      <Spin aria-label="Загрузка" />
    </div>
  );
}
function Workspace() {
  const { user, logout } = useAuth();
  const {
    currentProject: project,
    projects,
    loading,
    failed,
    refreshProjects,
    setCurrentProjectId,
  } = useProject();
  const { params, change } = useUrl();
  const { message } = AntApp.useApp();
  const client = useQueryClient();
  const admin = user?.role === 'admin';
  const archived = project?.status === 'archived';
  const [menu, setMenu] = useState(false);
  const compact = useCompact(1060);
  const capabilities = useImpact();
  const mode = usePilot();
  const groups = pilot
    ? [
        {
          title: 'Оборудование',
          icon: <AppstoreOutlined />,
          items: [
            ['devices', 'Устройства'],
            ['quality', 'Проверка проекта'],
            ['signals', 'Справочник сигналов'],
            ['loops', 'Сигналы и контуры'],
            ...(admin && mode.data?.writable && !archived ? [['import', 'Импорт Excel и CSV']] : []),
            ['impact', 'Влияние изменений'],
          ],
        },
        {
          title: 'Документация',
          icon: <FileTextOutlined />,
          items: [
            ['documents', 'Реестр документов'],
            ['board', 'Доска контроля'],
            ['tasks', 'Моя работа'],
            ['issues', 'Выпуски'],
          ],
        },
      ]
    : [
        {
          title: 'Оборудование',
          icon: <AppstoreOutlined />,
          items: [
            ['devices', 'Устройства'],
            ['signals', 'Сводка сигналов'],
            ['definitions', 'Типы сигналов'],
          ],
        },
        {
          title: 'Документация',
          icon: <FileTextOutlined />,
          items: [
            ['documents', 'Реестр документов'],
            ['board', 'Доска контроля'],
            ...(capabilities.data ? [['impact', 'Матрица влияния']] : []),
          ],
        },
        {
          title: 'Обмен',
          icon: <SwapOutlined />,
          items: [...(admin && !archived ? [['import', 'Импорт данных']] : []), ['export', 'Экспорт данных']],
        },
        ...(admin && !archived
          ? [{ title: 'Сервис', icon: <ToolOutlined />, items: [['database', 'Управление БД']] }]
          : []),
      ];
  const section = params.get('section') || 'devices';
  const go = (key: string) => {
    setMenu(false);
    change({ section: key, ref: null, signal: null, ordinal: null, check: null, doc: null, remarks: null, device: null, sheet: null, version: null });
  };
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['project', project?.id] });
    void refreshProjects();
  };
  function page() {
    if (!pilot && section === 'projects') return <Projects />;
    if (loading) return <Loading />;
    if (failed)
      return (
        <Alert
          type="error"
          message="Проекты не загружены"
          action={<Button onClick={refreshProjects}>Повторить</Button>}
        />
      );
    if (pilot && mode.isError)
      return <Alert type="error" message="Сервер Go недоступен" action={<Button onClick={() => mode.refetch()}>Повторить</Button>} />;
    if (pilot && mode.isPending) return <Loading />;
    if (pilot && section === 'projects')
      return <WorkspaceProjects key={project?.id} writable={!!mode.data?.writable} admin={admin} />;
    if (!project)
      return (
        <Empty
          description={
            projects.length ? 'Проект не найден. Выберите доступный проект' : 'Создайте первый проект'
          }
        >
          <Button onClick={() => go('projects')}>Проекты</Button>
        </Empty>
      );
    const id = project.id;
    if (pilot) {
      const props = { project: id, readonly: archived || !mode.data?.writable, admin };
      if (section === 'signals' || section === 'definitions') return <WorkspaceSignals key={id} {...props} />;
      if (section === 'import') return admin && !props.readonly
        ? <WorkspaceImport key={id} {...props} />
        : <Alert type="warning" message="Импорт доступен администратору активного проекта" />;
      if (section === 'documents' || section === 'board') return <Documents />;
      return <Engineering key={id} {...props} />;
    }
    if (section === 'devices') return <Registry projectId={id} admin={admin} readonly={archived} />;
    if (section === 'signals' || section === 'definitions') return <Signals />;
    if (section === 'impact' && capabilities.isPending) return <Loading />;
    if (section === 'documents' || section === 'board' || (section === 'impact' && capabilities.data))
      return <Documents />;
    if (section === 'export') return <ExportPanel />;
    if (section === 'import' && admin && !archived)
      return (
        <ImportPanel
          onImportSuccess={() => {
            refresh();
          }}
          onImportError={(reason) => message.error(reason)}
        />
      );
    if (section === 'database' && admin && !archived)
      return (
        <Admin
          onDatabaseCleared={() => {
            void client.invalidateQueries();
          }}
        />
      );
    return (
      <Empty description="Раздел недоступен">
        <Button onClick={() => go('devices')}>К устройствам</Button>
      </Empty>
    );
  }
  const projectSelect = (
    <Select
      aria-label="Текущий проект"
      className="project-picker"
      loading={loading}
      showSearch
      value={project?.id}
      placeholder="Выберите проект"
      onChange={setCurrentProjectId}
      optionFilterProp="label"
      popupMatchSelectWidth={compact ? true : 360}
      options={(projects || []).map((p) => ({
        value: p.id,
        label: [p.code, p.name].filter(Boolean).join(' / '),
      }))}
    />
  );
  return (
    <div className="shell">
      <header className="mast">
        {compact && (
          <Button aria-label="Разделы" type="text" icon={<MenuOutlined />} onClick={() => setMenu(true)} />
        )}
        <Brand />
        <div className="project-zone">
          {projectSelect}
          <Button
            title="Управление проектами"
            aria-label="Управление проектами"
            type="text"
            icon={<FolderOpenOutlined />}
            onClick={() => go('projects')}
          />
        </div>
        {!compact && (
          <nav aria-label="Разделы">
            {groups.map((g) => (
              <Dropdown
                key={g.title}
                trigger={['click']}
                autoFocus
                menu={{
                  selectedKeys: [section],
                  items: g.items.map(([key, label]) => ({ key, label })),
                  onClick: (e) => go(e.key),
                }}
              >
                <button
                  aria-label={g.title}
                  className={'nav-button' + (g.items.some(([k]) => k === section) ? ' current' : '')}
                >
                  {g.icon}
                  {g.title}
                  <DownOutlined />
                </button>
              </Dropdown>
            ))}
          </nav>
        )}
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'name', label: user?.email || user?.username, disabled: true },
              { key: 'role', label: admin ? 'Администратор' : 'Пользователь', disabled: true },
              {
                key: 'projects',
                icon: <SettingOutlined />,
                label: 'Управление проектами',
                onClick: () => go('projects'),
              },
              {
                key: 'logout',
                label: 'Выйти',
                onClick: () => {
                  if (window.confirm('Выйти из системы? Несохранённые изменения будут потеряны.')) {
                    client.clear();
                    window.history.replaceState(null, '', window.location.pathname);
                    logout();
                  }
                },
              },
            ],
          }}
        >
          <button className="account" aria-label={user?.username}>
            <UserOutlined />
            <span>{user?.username}</span>
            <DownOutlined />
          </button>
        </Dropdown>
      </header>
      <Drawer
        open={menu && compact}
        width="min(340px,100vw)"
        placement="left"
        title="Разделы"
        onClose={() => setMenu(false)}
      >
        <Button type="link" onClick={() => go('projects')}>
          Проекты
        </Button>
        {groups.map((g) => (
          <section className="mobile-nav" key={g.title}>
            <strong>{g.title}</strong>
            {g.items.map(([key, label]) => (
              <Button type={key === section ? 'primary' : 'text'} key={key} block onClick={() => go(key)}>
                {label}
              </Button>
            ))}
          </section>
        ))}
      </Drawer>
      {pilot && mode.data && (
        <div className="pilot-mode">
          AsuOpt Go · {mode.data.writable ? 'Редактирование' : 'Только чтение'}
          {mode.data.unresolved ? ' · Неразрешённые связи — ' + mode.data.unresolved : ''}
        </div>
      )}
      {archived && <div className="archive">Архивный проект. Доступен просмотр данных.</div>}
      <main className={'main main-' + section} key={project?.id}>
        <Suspense fallback={<Loading />}>{page()}</Suspense>
      </main>
    </div>
  );
}
function Session() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 30000, refetchOnWindowFocus: false } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Navigation>
        <ProjectProvider>
          <Workspace />
        </ProjectProvider>
      </Navigation>
    </QueryClientProvider>
  );
}
function Gate() {
  const { isAuthenticated, isLoading, user, expired } = useAuth();
  const [register, set] = useState(false);
  const [registration, allowRegistration] = useState(!pilot);
  useEffect(() => {
    if (!pilot || isAuthenticated) return;
    const controller = new AbortController();
    apiClient.get('/runtime', { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) allowRegistration(data.writable === true);
    }).catch(() => {});
    return () => controller.abort();
  }, [isAuthenticated]);
  if (isLoading) return <Loading />;
  if (isAuthenticated) return <Session key={user?.id} />;
  return (
    <div className="auth-layout">
      <div className="auth-panel">
        <Brand />
        {expired && (
          <Alert
            type="warning"
            message="Срок действия сеанса истёк. Войдите снова."
            style={{ marginBottom: 16 }}
          />
        )}
        {register ? (
          <Register onSwitchToLogin={() => set(false)} />
        ) : (
          <Login onSwitchToRegister={registration ? () => set(true) : undefined} />
        )}
      </div>
    </div>
  );
}
export default function App() {
  return (
    <ConfigProvider
      locale={ruRU}
      theme={{
        token: {
          colorPrimary: '#145DC0',
          colorLink: '#145DC0',
          colorText: '#182B3D',
          colorTextSecondary: '#526579',
          colorBgLayout: '#F1F4F7',
          colorBorderSecondary: '#DCE3EA',
          borderRadius: 5,
          fontFamily: '"IBM Plex Sans", system-ui, sans-serif',
          fontSize: 14,
          controlHeight: 34,
        },
        components: {
          Table: {
            headerBg: '#f3f6f9',
            headerColor: '#41566c',
            cellPaddingBlock: 9,
            cellPaddingBlockSM: 7,
            cellPaddingInlineSM: 12,
            rowHoverBg: '#f1f7fd',
            rowSelectedBg: '#e7f1ff',
          },
          Button: { primaryShadow: 'none', defaultShadow: 'none' },
          Tabs: { horizontalItemGutter: 20 },
          Card: { bodyPadding: 18 },
        },
      }}
    >
      <AntApp>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </AntApp>
    </ConfigProvider>
  );
}
