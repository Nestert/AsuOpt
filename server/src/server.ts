import { ProjectRevisions } from './services/ProjectRevisions';
import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { startBackgroundJobs } from './services/DocumentComparisons';
import { recoverDocumentStorage } from './services/DocumentStorage';
import { recoverProjectStorage } from './routes/projectCopyHandler';
import { initializeDatabase, sequelize } from './config/database';
import { initializeModels } from './config/initializeModels';
import { swaggerUi, specs } from './config/swagger';
import deviceRoutes from './routes/deviceRoutes';
import exportRoutes from './routes/exportRoutes';
import importRoutes from './routes/importRoutes';
import deviceReferenceRoutes from './routes/deviceReferenceRoutes';
import kipRoutes from './routes/kipRoutes';
import zraRoutes from './routes/zraRoutes';
import signalRoutes from './routes/signalRoutes';
import deviceTypeSignalRoutes from './routes/deviceTypeSignalRoutes';
import databaseRoutes from './routes/databaseRoutes';
import projectRoutes from './routes/projectRoutes';
import authRoutes from './routes/authRoutes';
import { createAccountRouter, createAdminUsersRouter } from './routes/accountRoutes';
import documentRoutes from './routes/documentRoutes';
import projectV2Routes from './routes/projectV2Routes';
import signalV2Routes from './routes/signalV2Routes';
import { createMaintenanceRouter } from './routes/maintenanceRoutes';
import { PORT, isTest, assertRequiredEnv, CORS_ORIGINS } from './config/env';
import { attachRequestContext, requestLogger } from './middleware/requestContext';
import { ApiError } from './errors/ApiError';
import { defaultStorageRoot } from './storage/config';
import { ServerReadiness } from './services/ServerReadiness';
import { canonicalSchemaCheck } from './services/CanonicalSchema';
import { backgroundQueue } from './services/BackgroundQueue';
import { createHealthRouter } from './routes/healthRoutes';
import { createOperationsRouter } from './routes/operationsRoutes';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';

const app = express();
let initialized=false,shuttingDown=false;
const readiness=new ServerReadiness(sequelize,defaultStorageRoot,{accepting:()=>initialized&&!shuttingDown});
assertRequiredEnv();

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, _res, next) => next(new ApiError(429, 'API_RATE_LIMITED', 'Слишком много запросов. Повторите позже.')),
});

// Middlewares
app.use(attachRequestContext);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || CORS_ORIGINS.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], // Разрешенные методы
  allowedHeaders: ['Content-Type', 'Accept', 'Authorization'],
  credentials: true
}));
// Large estimate requests are bounded separately; unrelated JSON routes keep the default limit.
app.use('/api/v2/projects/:projectId/bom', bodyParser.json({ limit: '4mb' }));
app.use('/api/v2/projects/:projectId/revisions/:revisionId/package', bodyParser.json({ limit: '256kb' }));
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use('/api/health',createHealthRouter(readiness));
app.use('/api', apiLimiter);

// Swagger документация
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(specs));

// Логирование запросов
app.use(requestLogger);

// Инициализация базы данных и моделей
const initialize = async () => {
  try {
    console.log('🚀 Инициализация базы данных...');
    await initializeDatabase();
    console.log('✅ База данных инициализирована');
    const schema=await canonicalSchemaCheck(sequelize);
    if(!schema.ready)throw new ApiError(503,'MIGRATION_REQUIRED',`Схема базы не готова: ${schema.code}. Выполните офлайн-миграции на проверенной копии`);

    console.log('🔧 Инициализация моделей...');
    await initializeModels();
    console.log('✅ Модели инициализированы');
    await recoverProjectStorage(sequelize);
    await recoverDocumentStorage(sequelize);
    await new ProjectRevisions(sequelize, defaultStorageRoot).recover();
    await startBackgroundJobs(sequelize);

    initialized=true;
    console.log('🎉 Система полностью инициализирована');
  } catch (error) {
    console.error('❌ Критическая ошибка при инициализации:', error);
    await backgroundQueue(sequelize).stop();
    await sequelize.close();
    throw error;
  }
};


// Маршруты

app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/v2/projects', projectV2Routes);
app.use('/api/v2/signals', signalV2Routes);
app.use('/api/v2/account', createAccountRouter(sequelize));
app.use('/api/v2/admin/users', createAdminUsersRouter(sequelize));
app.use('/api/v2/admin/operations', createOperationsRouter(sequelize, readiness));
app.use('/api/v2/admin', createMaintenanceRouter());
app.use('/api/signals', signalRoutes);
app.use('/api/devices', deviceRoutes);
app.use('/api/exports', exportRoutes);
app.use('/api/import', importRoutes);
app.use('/api/device-references', deviceReferenceRoutes);
app.use('/api/kip', kipRoutes);
app.use('/api/zra', zraRoutes);
app.use('/api/device-type-signals', deviceTypeSignalRoutes);
app.use('/api/database', databaseRoutes);
app.use('/api/documents', documentRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

// Запуск сервера
void initialize().then(() => {
  const server=app.listen(PORT,()=>console.log(`Сервер запущен на порту ${PORT}`));
  server.once('error',error=>{console.error('Ошибка запуска HTTP:',error);void shutdown(1);});
  async function shutdown(exitCode=0){
    if(shuttingDown)return;shuttingDown=true;
    const deadline=setTimeout(()=>process.exit(1),300000);deadline.unref();
    try{await Promise.all([new Promise<void>(resolve=>server.close(()=>resolve())),backgroundQueue(sequelize).stop()]);await sequelize.close();clearTimeout(deadline);process.exitCode=exitCode;}
    catch(error){console.error('Ошибка остановки:',error);clearTimeout(deadline);process.exitCode=1;}
  }
  process.once('SIGTERM',()=>{void shutdown();});process.once('SIGINT',()=>{void shutdown();});
}).catch(()=>{process.exitCode=1;});
