import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Project } from '../interfaces/Project';
import { workspaceApi } from '../workspace/api';
interface ProjectContextType {
  currentProject: Project | null; currentProjectId: number | null; projects: Project[]; loading: boolean;
  setCurrentProjectId: (projectId: number | null) => void;
  refreshProjects: () => Promise<void>; refreshCurrentProject: () => Promise<void>;
}
const ProjectContext = createContext<ProjectContextType | undefined>(undefined);
export const ProjectProvider = ({ children }: { children: ReactNode }) => {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const section = location.pathname.split('/')[3];
  const targetSection = ['overview', 'devices', 'signals', 'signal-instances', 'io', 'wiring', 'documents', 'revisions', 'bom', 'exchange', 'quality', 'typical', 'jobs', 'team', 'settings', 'admin'].includes(section) ? section : 'devices';
  const client = useQueryClient();
  const id = projectId && /^\d+$/.test(projectId) ? Number(projectId) : null;
  const query = useQuery({ queryKey: ['projects'], queryFn: ({ signal }) => workspaceApi.projects(signal) });
  const projects = query.data ?? [];
  const project = projects.find((item) => item.id === id) ?? null;
  useEffect(() => { if (project) localStorage.setItem('currentProjectId', String(project.id)); }, [project]);
  const refresh = async () => { await client.invalidateQueries({ queryKey: ['projects'] }); };
  return <ProjectContext.Provider value={{ currentProject: project, currentProjectId: id, projects, loading: query.isPending,
    setCurrentProjectId: (next) => { void navigate(next ? `/projects/${next}/${targetSection}` : '/'); }, refreshProjects: refresh, refreshCurrentProject: refresh }}>{children}</ProjectContext.Provider>;
};
export const useProject = () => {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('useProject должен использоваться внутри ProjectProvider');
  return value;
};
