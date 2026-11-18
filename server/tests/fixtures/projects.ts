import { legacyFixture } from './legacyDevices';

export async function projectFixture(file: string, autoIncrement = true) {
  const database = await legacyFixture(file, autoIncrement);
  await database.query('DROP TABLE document_versions');
  for (const column of ['description TEXT','code TEXT','settings TEXT','created_by INTEGER','created_at TEXT','updated_at TEXT']) await database.query(`ALTER TABLE projects ADD COLUMN ${column}`);
  await database.query("CREATE UNIQUE INDEX idx_project_code ON projects(code)");
  await database.query("UPDATE projects SET code=CASE WHEN id=1 THEN 'P1' ELSE 'P2' END,settings='{\"units\":\"мА\"}',created_at='original',updated_at='original'");
  await database.query('CREATE TABLE documents(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id INTEGER NOT NULL REFERENCES projects(id),name TEXT,description TEXT,created_by INTEGER,created_at TEXT,updated_at TEXT)');
  await database.query('CREATE TABLE document_versions(id INTEGER PRIMARY KEY AUTOINCREMENT,document_id INTEGER REFERENCES documents(id),version_number INTEGER,filename TEXT,storage_path TEXT,file_size INTEGER,change_comment TEXT,uploaded_by INTEGER,created_at TEXT)');
  await database.query('CREATE TABLE document_comparisons(id INTEGER PRIMARY KEY,document_id INTEGER,base_version_id INTEGER,target_version_id INTEGER,report_text TEXT)');
  await database.query('CREATE TABLE device_type_signals(id INTEGER PRIMARY KEY AUTOINCREMENT,device_type TEXT NOT NULL UNIQUE,ai_count INTEGER,project_id INTEGER)');
  await database.query('CREATE TABLE signal_generation_profiles(id INTEGER PRIMARY KEY AUTOINCREMENT,controller TEXT,device_type TEXT,ai_count INTEGER,project_id INTEGER)');
  await database.query("INSERT INTO signal_generation_profiles VALUES(59,'PLC','GLOBAL',1,NULL),(60,'PLC','Датчик',3,1)");
  await database.query("INSERT INTO device_type_signals VALUES(20,'Датчик',3,1)");
  await database.query("INSERT INTO documents VALUES(5,1,'Чертёж','Описание',1,'original','original'),(6,2,'Другой',NULL,2,'original','original')");
  await database.query("INSERT INTO document_versions VALUES(7,5,1,'чертёж.pdf','uploads/documents/5/v1.pdf',NULL,'Первая',1,'original'),(9,5,2,'чертёж.pdf','uploads/documents/5/v2.pdf',NULL,'Вторая',1,'original')");
  await database.query("INSERT INTO document_comparisons VALUES(1,5,7,9,'Comparison must not be copied')");
  return database;
}
