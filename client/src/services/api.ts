import axios from 'axios';
import { DeviceReference, TreeNode, DeviceFullData } from '../interfaces/DeviceReference';
import { Signal, DeviceSignal, SignalSummary } from '../interfaces/Signal';
import { DeviceTypeSignal, SignalsSummary } from '../interfaces/DeviceTypeSignal';
import { User, LoginRequest, RegisterRequest, AuthResponse } from '../interfaces/User';

export const API_URL = process.env.REACT_APP_API_URL || '/api';
export const AUTH_UNAUTHORIZED_EVENT = 'asuopt:auth-unauthorized';

// Базовый экземпляр axios
const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Interceptor для добавления JWT токена к запросам
api.interceptors.request.use(
  (config) => {
    if (process.env.REACT_APP_PILOT !== '0' && config.url?.startsWith('/documents/')) {
      const project = new URLSearchParams(window.location.search).get('project') || localStorage.getItem('currentProjectId');
      if (project) config.headers['X-AsuOpt-Project'] = project;
    }
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Interceptor для обработки ответов с ошибками аутентификации
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && localStorage.getItem('token') &&
      error.config?.headers?.Authorization === 'Bearer '+localStorage.getItem('token')) {
      // Токен истек или недействителен
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));
      }
    }
    return Promise.reject(error);
  }
);

export const apiClient = api;

// Сервис для работы с устройствами
export const deviceService = {
  // Получить все устройства
  getAllDevices: async (projectId: number, signal?: AbortSignal): Promise<DeviceReference[]> => {
    try {
      const params = projectId ? { projectId } : {};
      const response = await api.get('/device-references', { params, signal });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getAllDevices:', error);
      throw error;
    }
  },

  // Получить дерево устройств
  getDeviceTree: async (projectId?: number): Promise<TreeNode[]> => {
    try {
      const params = projectId ? { projectId } : {};
      const response = await api.get('/device-references/tree', { params });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getDeviceTree:', error);
      throw error;
    }
  },

  // Получить детали устройства по ID
  getDeviceById: async (id: number): Promise<DeviceFullData> => {
    try {
      const response = await api.get(`/device-references/${id}`);
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в getDeviceById(${id}):`, error);
      throw error;
    }
  },

  // Создать новое устройство
  createDevice: async (deviceData: any): Promise<DeviceFullData> => {
    try {
      const response = await api.post('/device-references', deviceData);
      return response.data;
    } catch (error) {
      console.error('API: ошибка в createDevice:', error);
      throw error;
    }
  },

  // Обновить устройство (справочник) по ID
  updateDeviceById: async (id: number, deviceData: any): Promise<any> => {
    try {
      const response = await api.put(`/device-references/${id}`, deviceData);
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в updateDeviceById(${id}):`, error);
      throw error;
    }
  },

  // Удалить устройство по ID
  deleteDeviceById: async (id: number, projectId: number): Promise<void> => {
    try {
      console.log(`API: отправляем DELETE запрос к /device-references/${id}`);
      const response = await api.delete(`/device-references/${id}`, { params: { projectId } });
      console.log(`API: устройство с id=${id} успешно удалено, статус:`, response.status);
      console.log(`API: ответ сервера:`, response.data);
      return response.data;
    } catch (error: any) {
      console.error(`API: ошибка в deleteDeviceById(${id}):`, error);
      if (error.response) {
        console.error(`API: статус ошибки:`, error.response.status);
        console.error(`API: данные ошибки:`, error.response.data);
      } else if (error.request) {
        console.error(`API: запрос отправлен, но ответ не получен:`, error.request);
      } else {
        console.error(`API: ошибка при настройке запроса:`, error.message);
      }
      throw error;
    }
  },

  // Очистить базу данных устройств
  clearAllDevices: async (projectId: number): Promise<any> => {
    try {
      const response = await api.delete('/devices/clear', { params: { projectId } });
      console.log('API: база данных устройств очищена:', response.data);
      return response.data;
    } catch (error: any) {
      console.error('API: ошибка в clearAllDevices:', error);
      if (error.response) {
        console.error('API: статус ошибки:', error.response.status);
        console.error('API: данные ошибки:', error.response.data);
      }
      throw error;
    }
  },

  // Очистить базу данных справочников
  clearAllReferences: async (projectId: number): Promise<any> => {
    try {
      const response = await api.delete('/device-references/clear', { params: { projectId } });
      console.log('API: база данных справочников очищена:', response.data);
      return response.data;
    } catch (error: any) {
      console.error('API: ошибка в clearAllReferences:', error);
      if (error.response) {
        console.error('API: статус ошибки:', error.response.status);
        console.error('API: данные ошибки:', error.response.data);
      }
      throw error;
    }
  },

  // Удалить дубликаты устройств
  removeDuplicates: async (projectId?: number): Promise<{ message: string, count: number }> => {
    try {
      const params = projectId ? { projectId } : {};
      const response = await api.delete('/device-references/duplicates', { params });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в removeDuplicates:', error);
      throw error;
    }
  },

  // Поиск устройств
  searchDevices: async (query: string): Promise<DeviceReference[]> => {
    try {
      const response = await api.get(`/device-references/search?query=${encodeURIComponent(query)}`);
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в searchDevices("${query}"):`, error);
      throw error;
    }
  },

  // Получить несколько устройств по ID
  getDevicesByIds: async (ids: number[], projectId: number): Promise<DeviceFullData[]> => {
    try {
      const {data} = await api.post<DeviceFullData[]>('/device-references/by-ids', { ids }, { params: { projectId } });
      const expected = new Set(ids);
      if (!data.every(({reference})=>reference.projectId===projectId && expected.delete(reference.id)) || expected.size) {
        throw new Error('Полученные устройства не соответствуют выбору в проекте');
      }
      return data;
    } catch (error) {
      console.error('API: ошибка в getDevicesByIds:', error);
      throw error;
    }
  },

  // Массовое обновление устройств
  batchUpdateDevices: async (
    projectId: number,
    ids: number[],
    updates: any,
    kipUpdates?: any,
    zraUpdates?: any
  ): Promise<{ success: boolean; updatedCount: number }> => {
    try {
      const response = await api.put('/device-references/batch', { ids, updates, kipUpdates, zraUpdates }, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в batchUpdateDevices:', error);
      throw error;
    }
  }
};

// Сервис для работы с KIP
export const kipService = {
  getAllKips: async (projectId?: number) => {
    const params = projectId ? { projectId } : {};
    const response = await api.get('/kip', { params });
    return response.data;
  },

  getKipById: async (id: number) => {
    const response = await api.get(`/kip/${id}`);
    return response.data;
  },

  createKip: async (kipData: any) => {
    const response = await api.post('/kip', kipData);
    return response.data;
  },

  updateKip: async (id: number, kipData: any) => {
    const response = await api.put(`/kip/${id}`, kipData);
    return response.data;
  },

  deleteKip: async (id: number) => {
    const response = await api.delete(`/kip/${id}`);
    return response.data;
  }
};

// Сервис для работы с ZRA
export const zraService = {
  getAllZras: async (projectId?: number) => {
    const params = projectId ? { projectId } : {};
    const response = await api.get('/zra', { params });
    return response.data;
  },

  getZraById: async (id: number) => {
    const response = await api.get(`/zra/${id}`);
    return response.data;
  },

  createZra: async (zraData: any) => {
    const response = await api.post('/zra', zraData);
    return response.data;
  },

  updateZra: async (id: number, zraData: any) => {
    const response = await api.put(`/zra/${id}`, zraData);
    return response.data;
  },

  deleteZra: async (id: number) => {
    const response = await api.delete(`/zra/${id}`);
    return response.data;
  }
};

// Сервис для работы с импортом данных
export const importService = {
  // Анализ CSV файла (получение заголовков)
  analyzeFile: async (file: File): Promise<{ success: boolean; tempFileName: string; headers: string[]; sampleData: any[]; totalRows: number }> => {
    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await api.post('/import/analyze', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в analyzeFile:', error);
      throw error;
    }
  },

  // Импорт данных КИП из CSV файла (второй шаг)
  importKipFromCsv: async (
    tempFileName: string,
    columnMap: Record<string, string>,
    projectId?: number
  ): Promise<{ success: boolean; message: string; count?: number }> => {
    try {
      const query = projectId ? `?projectId=${projectId}` : '';
      const response = await api.post(`/import/kip${query}`, { tempFileName, columnMap });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в importKipFromCsv:', error);
      throw error;
    }
  },

  // Импорт данных ЗРА из CSV файла
  importZraFromCsv: async (
    tempFileName: string,
    columnMap: Record<string, string>,
    projectId?: number
  ): Promise<{ success: boolean; message: string; count?: number }> => {
    try {
      const query = projectId ? `?projectId=${projectId}` : '';
      const response = await api.post(`/import/zra${query}`, { tempFileName, columnMap });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в importZraFromCsv:', error);
      throw error;
    }
  },

  // Импорт категорий сигналов из CSV файла
  importSignalCategoriesFromCsv: async (tempFileName: string, columnMap: Record<string, string>, projectId: number): Promise<{ success: boolean; message: string; count?: number }> => {
    try {
      const response = await api.post('/import/signal-categories', { tempFileName, columnMap }, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в importSignalCategoriesFromCsv:', error);
      throw error;
    }
  },

  // Назначение сигналов устройствам определенного типа
  assignSignalsToDevicesByType: async (
    deviceType: string,
    projectId?: number
  ): Promise<{ success: boolean; message: string; count?: number }> => {
    try {
      const query = projectId ? `?projectId=${projectId}` : '';
      const response = await api.post(`/import/assign-signals/${deviceType}${query}`);
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в assignSignalsToDevicesByType(${deviceType}):`, error);
      throw error;
    }
  },

  // Назначение сигналов всем типам устройств
  assignSignalsToAllDeviceTypes: async (
    projectId?: number
  ): Promise<{ success: boolean; message: string; count?: number }> => {
    try {
      const query = projectId ? `?projectId=${projectId}` : '';
      const response = await api.post(`/import/assign-signals-all${query}`);
      return response.data;
    } catch (error) {
      console.error('API: ошибка в assignSignalsToAllDeviceTypes:', error);
      throw error;
    }
  },

  // Получение статистики импорта
  getImportStats: async (): Promise<any> => {
    try {
      const response = await api.get('/import/stats');
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getImportStats:', error);
      throw error;
    }
  },
};

// Сервис для экспорта данных
export const exportService = {
  // Экспорт всех устройств в Excel
  exportDevicesToExcel: async (): Promise<Blob> => {
    try {
      const response = await api.get('/exports/excel', {
        responseType: 'blob'
      });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в exportDevicesToExcel:', error);
      throw error;
    }
  },

  // Экспорт данных сигналов в Excel
  exportSignalsToExcel: async (columns: string[], include_plc: boolean = false, projectId: number): Promise<Blob> => {
    try {
      const response = await api.post('/exports/signals', { columns, include_plc }, {
        params: { projectId },
        responseType: 'blob' // Важно для получения файла
      });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в exportSignalsToExcel:', error);
      throw error;
    }
  },

  // Экспорт данных сигналов в PDF
  exportSignalsToPdf: async (columns: string[], include_plc: boolean = false, projectId: number): Promise<Blob> => {
    try {
      const response = await api.post('/exports/signals/pdf', { columns, include_plc }, {
        params: { projectId },
        responseType: 'blob' // Важно для получения файла
      });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в exportSignalsToPdf:', error);
      throw error;
    }
  },

  // Генерация опросного листа
  generateQuestionnaire: async (payload: { devices: any[]; format: 'pdf' | 'word'; projectId?: number | null }): Promise<Blob> => {
    try {
      const response = await api.post('/exports/questionnaire', payload, {
        responseType: 'blob'
      });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в generateQuestionnaire:', error);
      throw error;
    }
  }
};

// Сервис для работы с сигналами
export const signalService = {
  // Получить все сигналы (для справочника типов сигналов)
  getAllSignals: async (projectId: number): Promise<Signal[]> => {
    try {
      const response = await api.get('/signals', { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getAllSignals:', error);
      throw error;
    }
  },

  // Получить сигналы по проекту (только назначенные устройствам)
  getSignalsByProject: async (projectId: number): Promise<Signal[]> => {
    try {
      const params = { projectId, filterByProject: 'true' };
      const response = await api.get('/signals', { params });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getSignalsByProject:', error);
      throw error;
    }
  },

  // Получить сигналы по типу
  getSignalsByType: async (type: 'AI' | 'AO' | 'DI' | 'DO', projectId: number): Promise<Signal[]> => {
    try {
      const response = await api.get(`/signals/type/${type}`, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в getSignalsByType(${type}):`, error);
      throw error;
    }
  },

  // Получить сводку по сигналам
  getSignalsSummary: async (projectId?: number): Promise<SignalSummary[]> => {
    try {
      const params = projectId ? { projectId } : {};
      const response = await api.get('/signals/summary', { params });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getSignalsSummary:', error);
      throw error;
    }
  },

  // Получить сигналы для конкретного устройства
  getDeviceSignals: async (deviceId: number, projectId: number): Promise<DeviceSignal[]> => {
    try {
      const response = await api.get(`/signals/device/${deviceId}`, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в getDeviceSignals(${deviceId}):`, error);
      throw error;
    }
  },

  // Создать новый сигнал
  createSignal: async (signalData: Omit<Signal, 'id' | 'createdAt' | 'updatedAt'>, projectId: number): Promise<Signal> => {
    try {
      const response = await api.post('/signals', signalData, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в createSignal:', error);
      throw error;
    }
  },

  // Обновить сигнал
  updateSignal: async (id: number, signalData: Partial<Signal>, projectId: number): Promise<Signal> => {
    try {
      const response = await api.put(`/signals/${id}`, signalData, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в updateSignal(${id}):`, error);
      throw error;
    }
  },

  // Удалить сигнал
  deleteSignal: async (id: number, projectId: number): Promise<void> => {
    try {
      await api.delete(`/signals/${id}`, { params: { projectId } });
    } catch (error) {
      console.error(`API: ошибка в deleteSignal(${id}):`, error);
      throw error;
    }
  },

  // Назначить сигнал устройству
  assignSignalToDevice: async (deviceId: number, signalId: number, count: number, projectId: number): Promise<DeviceSignal> => {
    try {
      const response = await api.post('/signals/assign', { deviceId, signalId, count }, { params: { projectId } });
      return response.data;
    } catch (error: any) {
      // Выводим более подробную информацию об ошибке
      const errorMessage = error.response?.data?.error || 'Неизвестная ошибка';
      const statusCode = error.response?.status || 'Неизвестный код';
      console.error(`API: ошибка в assignSignalToDevice(${deviceId}, ${signalId}): ${statusCode} - ${errorMessage}`, error);
      throw error;
    }
  },

  // Удалить назначение сигнала устройству
  removeSignalFromDevice: async (deviceId: number, signalId: number, projectId: number): Promise<void> => {
    try {
      await api.delete(`/signals/device/${deviceId}/signal/${signalId}`, { params: { projectId } });
    } catch (error) {
      console.error(`API: ошибка в removeSignalFromDevice(${deviceId}, ${signalId}):`, error);
      throw error;
    }
  },

  // Удалить все сигналы
  clearAllSignals: async (projectId: number): Promise<any> => {
    try {
      const response = await api.delete('/signals/clear', { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в clearAllSignals:', error);
      throw error;
    }
  }
};

// Сервис для работы с сигналами типов устройств
export const deviceTypeSignalService = {
  // Получить все записи о сигналах типов устройств
  getAllDeviceTypeSignals: async (): Promise<DeviceTypeSignal[]> => {
    try {
      const response = await api.get('/device-type-signals');
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getAllDeviceTypeSignals:', error);
      throw error;
    }
  },

  // Получить список уникальных типов устройств
  getUniqueDeviceTypes: async (projectId: number): Promise<string[]> => {
    try {
      const response = await api.get('/device-type-signals/unique-device-types', { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getUniqueDeviceTypes:', error);
      throw error;
    }
  },

  // Получить список уникальных типов устройств из справочника DeviceReference
  getUniqueDeviceTypesFromReference: async (projectId?: number): Promise<string[]> => {
    try {
      const params = projectId ? { projectId } : {};
      const response = await api.get('/device-type-signals/unique-device-types-reference', { params });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getUniqueDeviceTypesFromReference:', error);
      throw error;
    }
  },

  // Получить сводную таблицу сигналов
  getSignalsSummary: async (projectId?: number): Promise<SignalsSummary> => {
    try {
      const params = projectId ? { projectId } : {};
      const response = await api.get('/device-type-signals/summary', { params });
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getSignalsSummary:', error);
      throw error;
    }
  },

  // Получить запись для конкретного типа устройства
  getDeviceTypeSignalByType: async (deviceType: string): Promise<DeviceTypeSignal> => {
    try {
      const response = await api.get(`/device-type-signals/type/${deviceType}`);
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в getDeviceTypeSignalByType(${deviceType}):`, error);
      throw error;
    }
  },

  // Обновить или создать запись для типа устройства
  updateDeviceTypeSignal: async (deviceTypeSignal: DeviceTypeSignal): Promise<DeviceTypeSignal> => {
    try {
      const response = await api.post('/device-type-signals', deviceTypeSignal);
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в updateDeviceTypeSignal:`, error);
      throw error;
    }
  },

  // Удалить запись для типа устройства
  deleteDeviceTypeSignal: async (deviceType: string): Promise<void> => {
    try {
      await api.delete(`/device-type-signals/type/${deviceType}`);
    } catch (error) {
      console.error(`API: ошибка в deleteDeviceTypeSignal(${deviceType}):`, error);
      throw error;
    }
  },

  // Очистить все записи в таблице сигналов типов устройств
  clearAllDeviceTypeSignals: async (): Promise<void> => {
    try {
      const response = await api.delete('/device-type-signals/clear');
      return response.data;
    } catch (error: any) {
      console.error('API: ошибка в clearAllDeviceTypeSignals:', error);
      if (error.response) {
        console.error('API: статус ошибки:', error.response.status);
        console.error('API: данные ошибки:', error.response.data);
      }
      throw error;
    }
  }
};

// Сервис для работы с базой данных
export const databaseService = {
  // Получить список всех таблиц
  getAllTables: async (): Promise<string[]> => {
    try {
      const response = await api.get('/database/tables');
      return response.data.tables || [];
    } catch (error) {
      console.error('API: ошибка в getAllTables:', error);
      throw error;
    }
  },

  // Очистить конкретную таблицу
  clearTable: async (tableName: string, projectId: number): Promise<any> => {
    try {
      const response = await api.delete(`/database/tables/${tableName}`, { params: { projectId } });
      return response.data;
    } catch (error) {
      console.error(`API: ошибка в clearTable(${tableName}):`, error);
      throw error;
    }
  }
};

// Сервис для аутентификации
export const authService = {
  // Вход в систему
  login: async (credentials: LoginRequest): Promise<AuthResponse> => {
    try {
      const response = await api.post('/auth/login', credentials);
      return response.data;
    } catch (error) {
      console.error('API: ошибка в login:', error);
      throw error;
    }
  },

  // Регистрация нового пользователя
  register: async (userData: RegisterRequest): Promise<AuthResponse> => {
    try {
      const response = await api.post('/auth/register', userData);
      return response.data;
    } catch (error) {
      console.error('API: ошибка в register:', error);
      throw error;
    }
  },

  // Получение данных текущего пользователя
  getCurrentUser: async (): Promise<User> => {
    try {
      const response = await api.get('/auth/me');
      return response.data;
    } catch (error) {
      console.error('API: ошибка в getCurrentUser:', error);
      throw error;
    }
  },

  // Выход из системы
  logout: async (): Promise<void> => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      console.error('API: ошибка в logout:', error);
      throw error;
    }
  }
};

// Сервис для работы с документами
export const documentService = {
  listDocumentPage: async (projectId:number,page:number,pageSize:number) =>
    (await api.get('/documents/page',{params:{projectId,page,pageSize}})).data,
  getControlBoardPage: async (projectId:number,date:string,page:number,pageSize:number,status:string,overdue:boolean,mine:boolean) =>
    (await api.get('/documents/control-board-page',{params:{projectId,date,page,pageSize,status,overdue:overdue?1:0,mine:mine?1:0}})).data,
  getControlBoard: async (projectId:number,date:string) =>
    (await api.get('/documents/control-board',{params:{projectId,date}})).data,
  listRemarks: async (documentId: number) =>
    (await api.get(`/documents/${documentId}/remarks`)).data,
  assignRemark: async (documentId: number, annotationId: number, assigneeId: number) =>
    (await api.put(`/documents/${documentId}/remarks/${annotationId}/assignee`, {assigneeId})).data,
  proposeCorrection: async (documentId: number, annotationId: number, data: unknown) =>
    (await api.post(`/documents/${documentId}/remarks/${annotationId}/correction`, data)).data,
  verifyRemark: async (documentId: number, annotationId: number, data: unknown) =>
    (await api.post(`/documents/${documentId}/remarks/${annotationId}/verify`, data)).data,
  searchPdfTag: async (documentId: number, versionId: number, q: string, signal: AbortSignal) =>
    (await api.get<{ pages: number[]; unreadablePages: number[] }>(
      `/documents/${documentId}/versions/${versionId}/tag-search`, { params: { q }, signal },
    )).data,
  getPdfPage: async (documentId: number, versionId: number, page: number, zoom = 100) => {
    const response = await api.get(`/documents/${documentId}/versions/${versionId}/pages/${page}`, { responseType: 'blob', params: { zoom } });
    return { image: response.data as Blob, pages: Number(response.headers['x-pdf-pages']) };
  },
  listAnnotations: async (documentId: number, versionId: number, page: number) =>
    (await api.get(`/documents/${documentId}/versions/${versionId}/pages/${page}/annotations`)).data,
  createAnnotation: async (documentId: number, versionId: number, page: number, data: unknown) =>
    (await api.post(`/documents/${documentId}/versions/${versionId}/pages/${page}/annotations`, data)).data,
  listReviewUsers: async () => (await api.get('/documents/review-users')).data,
  getReview: async (documentId: number, versionId: number) =>
    (await api.get(`/documents/${documentId}/versions/${versionId}/review`)).data,
  saveReview: async (documentId: number, versionId: number, data: unknown) =>
    (await api.put(`/documents/${documentId}/versions/${versionId}/review`, data)).data,
  decideReview: async (documentId: number, versionId: number, data: unknown) =>
    (await api.post(`/documents/${documentId}/versions/${versionId}/review/decision`, data)).data,

  listDocuments: async (projectId: number) => {
    const response = await api.get('/documents', { params: { projectId } });
    return response.data;
  },

  createDocument: async (formData: FormData) => {
    const response = await api.post('/documents', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  getDocument: async (documentId: number) => {
    const response = await api.get(`/documents/${documentId}`);
    return response.data;
  },

  listVersions: async (documentId: number) => {
    const response = await api.get(`/documents/${documentId}/versions`);
    return response.data;
  },

  uploadVersion: async (documentId: number, formData: FormData) => {
    const response = await api.post(`/documents/${documentId}/versions`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  downloadVersion: async (documentId: number, versionId: number): Promise<Blob> => {
    const response = await api.get(`/documents/${documentId}/versions/${versionId}/download`, {
      responseType: 'blob',
    });
    return response.data;
  },

  deleteDocument: async (documentId: number) => {
    const response = await api.delete(`/documents/${documentId}`);
    return response.data;
  },

  getComparison: async (documentId: number, comparisonId: number) => {
    const response = await api.get(`/documents/${documentId}/comparisons/${comparisonId}`);
    return response.data;
  },

  getVersionComparison: async (documentId: number, versionId: number) => {
    const response = await api.get(`/documents/${documentId}/versions/${versionId}/comparison`);
    return response.data;
  },

  downloadComparisonReport: async (documentId: number, comparisonId: number): Promise<Blob> => {
    const response = await api.get(
      `/documents/${documentId}/comparisons/${comparisonId}/download`,
      { params: { format: 'txt' }, responseType: 'blob' }
    );
    return response.data;
  },
};

export default api;

