import { Sequelize } from 'sequelize';

export async function legacyFixture(storage = ':memory:', autoIncrement = true): Promise<Sequelize> {
  const database = new Sequelize({ dialect: 'sqlite', storage, logging: false });
  const statements = [
    `CREATE TABLE projects(id INTEGER PRIMARY KEY, name TEXT, status TEXT DEFAULT 'active', created_by INTEGER)`,
    `INSERT INTO projects(id, name) VALUES(1,'Первый'),(2,'Второй')`,
    `CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT UNIQUE,email TEXT UNIQUE,password TEXT,role TEXT,is_active INTEGER,created_at TEXT,updated_at TEXT)`,
    `INSERT INTO users VALUES(1,'engineer','engineer@example.test','synthetic','admin',1,'original','original'),
      (2,'administrator','admin@example.test','synthetic','admin',1,'original','original')`,
    `CREATE TABLE device_references(id INTEGER PRIMARY KEY${autoIncrement ? ' AUTOINCREMENT' : ''}, posDesignation TEXT NOT NULL UNIQUE,
      deviceType TEXT NOT NULL, description TEXT, systemCode TEXT, parentSystem TEXT, plcType TEXT, exVersion TEXT,
      project_id INTEGER NOT NULL DEFAULT 1, createdAt TEXT, updatedAt TEXT,
      extra TEXT CHECK(extra IS NULL OR length(extra)>0))`,
    `CREATE INDEX idx_existing_reference_type ON device_references(deviceType)`,
    `CREATE TABLE devices(id INTEGER PRIMARY KEY, deviceDesignation TEXT NOT NULL, deviceType TEXT,
      systemCode TEXT, equipmentCode TEXT, lineNumber TEXT, cabinetName TEXT,
      parentId INTEGER REFERENCES devices(id), project_id INTEGER NOT NULL REFERENCES projects(id))`,
    `CREATE TABLE kips(id INTEGER PRIMARY KEY, deviceReferenceId INTEGER REFERENCES device_references(id), measureUnit TEXT)`,
    `CREATE TABLE zras(id INTEGER PRIMARY KEY, deviceReferenceId INTEGER REFERENCES device_references(id), medium TEXT)`,
    `CREATE TABLE signals(id INTEGER PRIMARY KEY, type TEXT NOT NULL, name TEXT, totalCount INTEGER, category TEXT)`,
    `CREATE TABLE device_signals(id INTEGER PRIMARY KEY, deviceId INTEGER NOT NULL REFERENCES devices(id),
      signalId INTEGER NOT NULL REFERENCES signals(id), count INTEGER NOT NULL DEFAULT 0,
      project_id INTEGER DEFAULT 1, createdAt TEXT, updatedAt TEXT)`,
    `CREATE TABLE document_versions(id INTEGER PRIMARY KEY, storage_path TEXT, version_number INTEGER)`,
    `INSERT INTO document_versions VALUES(9,'uploads/чертёж.pdf',3)`,
    `INSERT INTO device_references(id,posDesignation,deviceType,description,project_id,extra)
      VALUES(101,'0001','Датчик','Кириллица',1,'keep')`,
    `INSERT INTO devices VALUES(7,'0001','Датчик','Датчик','E1','02','Шкаф 1',NULL,1)`,
    `INSERT INTO kips VALUES(5,101,'мА')`,
    `INSERT INTO signals(id,type,name,totalCount) VALUES(11,'AI','Измерение',999),(12,'DI','Готовность',999)`,
    `INSERT INTO device_signals VALUES(13,7,11,3,1,'original','original'),(14,7,12,2,1,'original','original')`,
  ];
  for (const statement of statements) await database.query(statement);
  return database;
}
