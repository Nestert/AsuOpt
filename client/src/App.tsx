import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import '@ant-design/v5-patch-for-react-19';
import { App as AntApp, Button, Card, ConfigProvider, Dropdown, Layout, Menu, Select, Space, Tag, Typography } from 'antd';
import { DashboardOutlined, DatabaseOutlined, FileDoneOutlined, FileTextOutlined, ImportOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined, SettingOutlined, TableOutlined, ThunderboltOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import ruRU from 'antd/es/locale/ru_RU';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ProjectProvider, useProject } from './contexts/ProjectContext';
import Login from './components/Login';
import Register from './components/Register';
const BomPage = lazy(() => import('./pages/bom/BomPage'));
const RevisionsPage = lazy(() => import('./pages/revisions/RevisionsPage'));
const DocumentsPage = lazy(() => import('./pages/documents/DocumentsPage'));
const IoPlacementPage = lazy(() => import('./pages/ioPlacement/IoPlacementPage'));
const CommissioningPage = lazy(() => import('./pages/commissioning/CommissioningPage'));
const ControlLoopsPage = lazy(() => import('./pages/controlLoops/ControlLoopsPage'));
const WiringPage = lazy(() => import('./pages/wiring/WiringPage'));
const EngineeringParametersPage = lazy(() => import('./pages/engineeringParameters/EngineeringParametersPage'));
const SignalInstancesPage = lazy(() => import('./pages/signalInstances/SignalInstancesPage'));
const SignalsPage = lazy(() => import('./pages/signals/SignalsPage'));
const ProjectsPage = lazy(() => import('./pages/projects/ProjectsPage'));
const SettingsPage = lazy(() => import('./pages/projects/ProjectsPage').then((module) => ({ default: module.SettingsPage })));
const AdminPage = lazy(() => import('./pages/admin/AdminPage'));
const ExchangePage = lazy(() => import('./pages/exchange/ExchangePage'));
const TypicalPage = lazy(() => import('./pages/typical/TypicalPage'));
const CollaborationPage = lazy(() => import('./pages/collaboration/CollaborationPage'));
const JobsPage = lazy(() => import('./pages/jobs/JobsPage'));
import { JobNotificationBell } from './pages/jobs/JobNotifications';
const QualityPage = lazy(() => import('./pages/quality/QualityPage'));
const QualityOverview = lazy(() => import('./pages/quality/QualityOverview'));
import { workspaceApi } from './workspace/api';
import { authService } from './services/api';
import { defaultAccountPreferences } from '../../server/src/contracts/accounts';
import { useAccountProfile } from './pages/account/api';
import { Loading, NoData, QueryError } from './workspace/QueryState';
const AccountLayout = lazy(() => import('./pages/account/AccountLayout'));
const AccountPage = lazy(() => import('./pages/account/AccountPage'));
const OperationsPage = lazy(() => import('./pages/operations/OperationsPage'));
const AdminUsersPage = lazy(() => import('./pages/account/AdminUsersPage'));
const DevicesPage = lazy(() => import('./pages/devices/DevicesPage'));
import './App.css';
const titles: Record<string, string> = { overview: 'Обзор', devices: 'Устройства', signals: 'Сигналы', 'signal-instances': 'Отдельные сигналы', io: 'Размещение I/O', wiring: 'Проводка', 'control-loops': 'Контуры', 'commissioning-sheets': 'Испытания', documents: 'Документы', revisions: 'Выпуски', bom: 'Спецификация', quality: 'Качество проекта', typical: 'Типовые решения', exchange: 'Импорт и экспорт', jobs: 'Центр заданий', team: 'Команда проекта', settings: 'Настройки', admin: 'Обслуживание базы' };
const mobileSections = new Set(['revisions', 'bom', 'team', 'engineering', 'control-loops', 'commissioning-sheets']);
function ProjectEntry() {
  const query = useQuery({ queryKey: ['projects'], queryFn: ({ signal }) => workspaceApi.projects(signal) });
  const profile = useAccountProfile();
  if (query.isPending) return <Loading />;
  if (query.isError) return <QueryError error={query.error} retry={query.refetch} />;
  if (!query.data.length) return <Navigate to="/projects" replace />;
  const saved = Number(localStorage.getItem('currentProjectId'));
  const project = query.data.find((item) => item.id === saved) ?? query.data.find((item) => item.code === 'DEFAULT') ?? query.data[0];
  if (profile.isPending && profile.fetchStatus === 'fetching') return <Loading />;
  return <Navigate to={`/projects/${project.id}/${profile.data?.preferences.startSection ?? defaultAccountPreferences.startSection}`} replace />;
}
function WorkspaceShell() {
  const { user } = useAuth();
  const { currentProject, currentProjectId, projects, loading, setCurrentProjectId } = useProject();
  const query = useQuery({ queryKey: ['projects'], queryFn: ({ signal }) => workspaceApi.projects(signal) });
  const location = useLocation(); const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const section = location.pathname.split('/')[3] || 'devices';
  const mobileLayout = mobileSections.has(section) ||
    (section === 'exchange' && new URLSearchParams(location.search).get('tab') === 'engineering');
  const entries = [{ key: 'overview', icon: <DashboardOutlined /> }, { key: 'devices', icon: <TableOutlined /> }, { key: 'signals', icon: <ThunderboltOutlined /> }, { key: 'signal-instances', icon: <ThunderboltOutlined /> }, { key: 'io', icon: <DatabaseOutlined /> }, { key: 'wiring', icon: <DatabaseOutlined /> }, { key: 'control-loops', icon: <ThunderboltOutlined /> }, { key: 'commissioning-sheets', icon: <FileDoneOutlined /> }, { key: 'documents', icon: <FileTextOutlined /> }, { key: 'revisions', icon: <FileDoneOutlined /> }, { key: 'bom', icon: <TableOutlined /> }, { key: 'quality', icon: <SettingOutlined /> }, { key: 'typical', icon: <DatabaseOutlined /> }, { key: 'exchange', icon: <ImportOutlined /> }, { key: 'jobs', icon: <ImportOutlined /> }, { key: 'team', icon: <TeamOutlined /> }, { key: 'settings', icon: <SettingOutlined /> }, ...(user?.role === 'admin' ? [{ key: 'admin', icon: <DatabaseOutlined /> }] : [])];
  return <Layout className="workspace-shell" data-section={section} data-mobile-layout={mobileLayout || undefined}>
    <Layout.Sider theme="light" width={206} collapsedWidth={64} collapsed={collapsed} breakpoint="lg" onBreakpoint={setCollapsed} className="workspace-nav">
      <div className="brand" title="АСУ-Оптимизация"><span className="brand-mark">АО</span>{!collapsed && <span>АСУ-Оптимизация<small>Рабочее место инженера</small></span>}</div>
      <Menu mode={['revisions', 'bom', 'team', 'engineering'].includes(section) ? 'inline' : undefined} selectedKeys={[section === 'engineering' ? location.pathname.split('/')[4] === 'signal' ? 'signal-instances' : 'devices' : section]} items={entries.map((entry) => ({ ...entry, label: titles[entry.key] }))} onClick={({ key }) => { void navigate(`/projects/${currentProjectId}/${key}`); }} />
      <div className="nav-footer"><Button type="text" aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'} icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => setCollapsed(!collapsed)} /></div>
    </Layout.Sider>
    <Layout className="workspace-main">
      <Layout.Header className="workspace-header"><div className="project-control"><span className="eyebrow">Проект</span><Select aria-label="Текущий проект" value={currentProjectId ?? undefined} loading={loading} showSearch optionFilterProp="label" options={projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} onChange={setCurrentProjectId} /></div>
        <Space>{currentProjectId && <JobNotificationBell key={currentProjectId} project={currentProjectId} />}{currentProject?.status === 'archived' && <Tag>Архив · чтение</Tag>}{currentProject?.role === 'reader' && currentProject.status !== 'archived' && <Tag>Чтение</Tag>}<Dropdown trigger={['click']} menu={{ items: [{ key: 'info', disabled: true, label: user?.email },
          { key: 'account', label: 'Аккаунт', onClick: () => { void navigate('/account'); } },
          ...(user?.role === 'admin' ? [{ key: 'users', label: 'Пользователи', onClick: () => { void navigate('/admin/users'); } },
            { key: 'operations', label: 'Состояние сервиса', onClick: () => { void navigate('/admin/operations'); } }] : []),
          { key: 'logout', label: 'Выйти', icon: <LogoutOutlined />, onClick: () => { void navigate('/logout'); } }] }}><Button className="workspace-account" aria-label={user?.username} type="text" icon={<UserOutlined />}><span className="workspace-account-name">{user?.username}</span></Button></Dropdown></Space>
      </Layout.Header>
      <Layout.Content className="workspace-content">
        {loading ? <Loading /> : query.isError ? <QueryError error={query.error} retry={query.refetch} /> : !currentProject ? <NoData description="Проект не найден. Выберите другой проект" /> : <Outlet key={currentProject.id} />}
      </Layout.Content>
    </Layout>
  </Layout>;
}
function Overview() {
  const { currentProjectId, currentProject } = useProject();
  const query = useQuery({ queryKey: ['project', currentProjectId, 'summary'], queryFn: ({ signal }) => workspaceApi.summary(currentProjectId!, signal) });
  return <div className="page"><div className="page-title"><Typography.Title level={3}>{currentProject?.name}</Typography.Title><Typography.Text type="secondary">Сводка назначений сигналов</Typography.Text></div>{query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading /> : <div className="overview-cards">{Object.entries(query.data).map(([type, count]) => <Card key={type}><span className="eyebrow">{type}</span><strong className="metric">{count}</strong></Card>)}</div>}{currentProjectId && <QualityOverview projectId={currentProjectId} />}</div>;
}
function LogoutPage() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ error: unknown }>();
  const pending = useRef<{ attempt: number; task: Promise<void> } | null>(null);
  useEffect(() => {
    if (pending.current?.attempt !== attempt) {
      const token = localStorage.getItem('token');
      const end = async () => {
        if (token) {
          try { await authService.logout(token); }
          catch (error) {
            if ((error as { response?: { status?: number } }).response?.status !== 401) throw error;
          }
        }
        const current = localStorage.getItem('token');
        if (current && current !== token) return;
        await navigate('/', { replace: true });
        if (localStorage.getItem('token') === current) logout();
      };
      pending.current = { attempt, task: end() };
    }
    let active = true;
    void pending.current.task.catch(error => { if (active) setFailure({ error }); });
    return () => { active = false; };
  }, [attempt, logout, navigate]);
  return failure ? <main className="page"><QueryError error={failure.error} retry={() => {
    setFailure(undefined);
    setAttempt(value => value + 1);
  }} /></main> : <Loading />;
}
function ProjectStart() {
  const profile = useAccountProfile();
  if (profile.isPending && profile.fetchStatus === 'fetching') return <Loading />;
  return <Navigate to={profile.data?.preferences.startSection ?? defaultAccountPreferences.startSection} replace />;
}
function ProjectRoot() { return <ProjectProvider><WorkspaceShell /></ProjectProvider>; }
const routes = [{ path: '/logout', element: <LogoutPage /> }, { path: '/', element: <ProjectEntry /> }, { path: '/projects', element: <ProjectsPage /> },
  { element: <AccountLayout />, children: [{ path: '/account', element: <AccountPage /> }, { path: '/admin/users', element: <AdminUsersPage /> }, { path: '/admin/operations', element: <OperationsPage /> }] }, { path: '/projects/:projectId', element: <ProjectRoot />, children: [{ index: true, element: <ProjectStart /> }, { path: 'devices/:deviceId?', element: <DevicesPage /> }, { path: 'overview', element: <Overview /> }, { path: 'quality', element: <QualityPage /> }, { path: 'typical/:templateId?', element: <TypicalPage /> }, { path: 'signals', element: <SignalsPage /> }, { path: 'signal-instances/:instanceId?', element: <SignalInstancesPage /> }, { path: 'engineering/:kind/:subjectId', element: <EngineeringParametersPage /> }, { path: 'io/:channelId?', element: <IoPlacementPage /> }, { path: 'wiring/:kind?/:entityId?', element: <WiringPage /> }, { path: 'control-loops/:loopId?', element: <ControlLoopsPage /> }, { path: 'commissioning-sheets/:sheetId?', element: <CommissioningPage /> }, { path: 'documents/:documentId?', element: <DocumentsPage /> }, { path: 'revisions/:revisionId?', element: <RevisionsPage /> }, { path: 'bom', element: <BomPage /> }, { path: 'exchange', element: <ExchangePage /> }, { path: 'exchange/import/:sessionId', element: <ExchangePage /> }, { path: 'jobs/:jobId?', element: <JobsPage /> }, { path: 'team', element: <CollaborationPage /> }, { path: 'settings', element: <SettingsPage /> }, { path: 'admin', element: <AdminPage /> }] }, { path: '*', element: <Navigate to="/" replace /> }];
let browserRouter: ReturnType<typeof createBrowserRouter> | undefined;
function getBrowserRouter() { browserRouter ??= createBrowserRouter(routes); return browserRouter; }
function AuthorizedWorkspace() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30000, retry: (count, error) => count < 1 && (error as { response?: { status: number } }).response?.status !== 401, refetchOnWindowFocus: false } } }));
  const [router] = useState(getBrowserRouter);
  useEffect(() => () => { void client.cancelQueries(); client.clear(); }, [client]);
  return <QueryClientProvider client={client}><Suspense fallback={<Loading />}><RouterProvider router={router} /></Suspense></QueryClientProvider>;
}
function AuthGate() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const [registration, setRegistration] = useState(false);
  const [client] = useState(() => new QueryClient());
  if (isLoading) return <Loading />;
  return isAuthenticated ? <AuthorizedWorkspace key={user?.id} /> : <QueryClientProvider client={client}><LoginPage registration={registration} setRegistration={setRegistration} /></QueryClientProvider>;
}
function LoginPage({ registration, setRegistration }: { registration: boolean; setRegistration: (value: boolean) => void }) {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: ({ signal }) => workspaceApi.authConfig(signal), retry: false });
  const allowed = config.data?.publicRegistration === true;
  return registration && allowed ? <Register onSwitchToLogin={() => setRegistration(false)} /> : <Login onSwitchToRegister={allowed ? () => setRegistration(true) : undefined} />;
}
export default function App() {
  return <ConfigProvider locale={ruRU} theme={{ token: { colorPrimary: '#2563eb', colorBgLayout: '#f3f5f8', colorText: '#233044', colorBorderSecondary: '#e6eaf0', borderRadius: 8, fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }, components: { Layout: { headerBg: '#fff', siderBg: '#fff' }, Table: { headerBg: '#f7f9fc', cellPaddingBlock: 12 } } }}><AntApp><AuthProvider><AuthGate /></AuthProvider></AntApp></ConfigProvider>;
}
