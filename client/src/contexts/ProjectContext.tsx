import { createContext, useContext, useEffect, ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Project } from '../interfaces/Project';
import { projectService } from '../services/projectService';
import { useUrl } from '../workspace/location';

interface ProjectContextType {
  currentProject: Project | null;
  currentProjectId: number | null;
  projects: Project[];
  loading: boolean;
  failed: boolean;
  setCurrentProjectId: (projectId: number) => void;
  refreshProjects: () => Promise<void>;
}
const ProjectContext = createContext<ProjectContextType | undefined>(undefined);
export function ProjectProvider({ children }: { children: ReactNode }) {
  const { params, change } = useUrl();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['projects'], queryFn: () => projectService.getAllProjects() });
  const projects = query.data || [];
  const requested = params.get('project');
  const saved = Number(requested ?? localStorage.getItem('currentProjectId'));
  const project =
    projects.find((p) => p.id === saved) ??
    (requested ? null : (projects.find((p) => p.code === 'DEFAULT') ?? projects[0] ?? null));
  const id = project?.id ?? null;
  useEffect(() => {
    if (id) {
      localStorage.setItem('currentProjectId', String(id));
      if (!requested) change({ project: id, section: params.get('section') || 'devices' }, true);
    }
  }, [id, requested, params, change]);
  const refreshProjects = () => client.invalidateQueries({ queryKey: ['projects'] });
  return (
    <ProjectContext.Provider
      value={{
        projects,
        currentProject: project,
        currentProjectId: id,
        loading: query.isPending,
        failed: query.isError,
        setCurrentProjectId: (project) => change({ project, section: 'devices' }),
        refreshProjects,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}
export function useProject() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('Отсутствует контекст проекта');
  return value;
}
