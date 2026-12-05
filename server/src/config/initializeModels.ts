import { sequelize } from './database';
import { Project } from '../models/Project';
import { Device } from '../models/Device';
import { DeviceReference } from '../models/DeviceReference';
import { Kip } from '../models/Kip';
import { Zra } from '../models/Zra';
import { Signal } from '../models/Signal';
import { DeviceSignal } from '../models/DeviceSignal';
import { User } from '../models/User';
import { Document, DocumentVersion, DocumentComparison } from '../models/Document';
import { DocumentAnnotation } from '../models/DocumentAnnotation';
import { DocumentRemark } from '../models/DocumentRemark';
import { DocumentReviewTiming } from '../models/DocumentReviewTiming';
import { DocumentReview } from '../models/DocumentReview';
import { isProduction } from './env';

export const initializeModels = async () => {
  console.log('🔧 Инициализация моделей...');

  try {
    // Инициализация всех моделей
    User.initialize(sequelize);
    Project.initialize(sequelize);
    Device.initialize(sequelize);
    DeviceReference.initialize(sequelize);
    Kip.initialize(sequelize);
    Zra.initialize(sequelize);
    Signal.initialize(sequelize);
    DeviceSignal.initialize(sequelize);
    Document.initialize(sequelize);
    DocumentVersion.initialize(sequelize);
    DocumentComparison.initialize(sequelize);
    DocumentReview.initialize(sequelize);
    DocumentReviewTiming.initialize(sequelize);
    DocumentAnnotation.initialize(sequelize);
    DocumentRemark.initialize(sequelize);

    console.log('✅ Модели инициализированы');

    // Устанавливаем ассоциации между моделями
    console.log('🔗 Установка ассоциаций...');

    User.associate();
    Project.associate();
    Device.associate();
    DeviceReference.associate();
    Kip.associate();
    Zra.associate();
    Signal.associate();
    DeviceSignal.associate();
    Document.associate();
    DocumentVersion.associate();
    DocumentComparison.associate();
    DocumentReview.associate();
    DocumentReviewTiming.associate();
    DocumentAnnotation.associate();
    DocumentRemark.associate();

    console.log('✅ Ассоциации установлены');

    if (isProduction) {
      console.log('⏭️ Пропуск sequelize.sync() в production (используйте миграции)');
    } else {
      // Синхронизируем модели с базой данных (без alter, чтобы избежать ошибок)
      console.log('🔄 Синхронизация с базой данных...');
      try {
        await sequelize.sync({ force: false, alter: false });
        console.log('✅ Синхронизация завершена');
      } catch (syncError: unknown) {
        const message = syncError instanceof Error ? syncError.message : String(syncError);
        console.warn('⚠️  Предупреждение при синхронизации:', message);
        console.log('⚠️  Продолжаем без полной синхронизации');
      }
    }

  } catch (error) {
    console.error('❌ Ошибка при инициализации моделей:', error);
    throw error;
  }
}; 
