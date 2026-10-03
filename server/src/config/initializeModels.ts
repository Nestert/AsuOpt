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

    console.log('✅ Ассоциации установлены');

    // Registration and associations never change the runtime schema.
    console.log('⏭️ Синхронизация схемы отключена; используйте офлайн-миграции');

  } catch (error) {
    console.error('❌ Ошибка при инициализации моделей:', error);
    throw error;
  }
}; 
