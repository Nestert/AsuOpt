import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntApp } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProjectsPage from './ProjectsPage';
import { workspaceApi } from '../../workspace/api';
jest.mock('../../workspace/api', () => ({ ...jest.requireActual('../../workspace/api'), workspaceApi: { projectList:jest.fn(),projectDetail:jest.fn(),createProject:jest.fn(),updateProject:jest.fn(),copyProject:jest.fn() } }));
const api = workspaceApi as jest.Mocked<typeof workspaceApi>;
const project = {id:1,name:'Инженерный',code:'P1',description:'Описание',status:'active' as const,settings:'{"unknown":"0001"}',createdBy:1,createdAt:'original',updatedAt:'original',deviceCount:1,documentCount:2};
const setup = () => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
  const router = createMemoryRouter([{path:'/',element:<ProjectsPage currentProjectId={1} />}]);
  render(<StyleProvider container={document.createElement('div')}><QueryClientProvider client={client}><AntApp><RouterProvider router={router}/></AntApp></QueryClientProvider></StyleProvider>); return userEvent.setup();
};
beforeEach(() => { jest.clearAllMocks(); api.projectList.mockResolvedValue({items:[project],total:1,limit:25,offset:0}); api.projectDetail.mockResolvedValue(project); });
it('validates required fields and JSON before writing and shows server field errors without losing values', async () => {
  api.createProject.mockRejectedValue({response:{data:{error:{message:'Проверьте код',fieldErrors:{code:['Код занят']}}}}});
  const user=setup(); await user.click(await screen.findByRole('button',{name:'Создать проект'})); const dialog=within(screen.getByRole('dialog'));
  await user.click(dialog.getByRole('button',{name:'Сохранить'})); expect(await dialog.findAllByText('Обязательное поле')).toHaveLength(2);
  await user.type(dialog.getByRole('textbox',{name:'Название проекта'}),'Новый'); await user.type(dialog.getByRole('textbox',{name:'Код проекта'}),'0003');
  await user.type(dialog.getByRole('textbox',{name:'Дополнительные настройки'}),'bad JSON'); await user.click(dialog.getByRole('button',{name:'Сохранить'}));
  expect(await dialog.findByText('Введите корректный JSON объект или null')).toBeVisible(); expect(api.createProject).not.toHaveBeenCalled();
  await user.clear(dialog.getByRole('textbox',{name:'Дополнительные настройки'})); await user.click(dialog.getByRole('button',{name:'Сохранить'}));
  expect(await dialog.findByText('Код занят')).toBeVisible(); expect(dialog.getByRole('textbox',{name:'Код проекта'})).toHaveValue('0003');
});
it('uses the original version and preserves untouched settings when changing the description', async () => {
  api.projectDetail.mockResolvedValue({...project,settings:'legacy-unparsed-settings'});
  api.updateProject.mockResolvedValue({...project,description:'Новое описание',updatedAt:'new'});
  const user=setup(); await screen.findByText('Текущий проект'); await waitFor(()=>expect(screen.getAllByRole('button',{name:'Настроить P1'})).toHaveLength(2));
  await user.click(screen.getAllByRole('button',{name:'Настроить P1'})[0]); const dialog=within(screen.getByRole('dialog'));
  await user.clear(dialog.getByRole('textbox',{name:'Описание проекта'})); await user.type(dialog.getByRole('textbox',{name:'Описание проекта'}),'Новое описание'); await user.click(dialog.getByRole('button',{name:'Сохранить'}));
  await waitFor(()=>expect(api.updateProject).toHaveBeenCalledWith(1,{name:project.name,code:project.code,description:'Новое описание',expectedUpdatedAt:'original'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});
