import { VersionedMigration } from './types';
export const signalInstances:VersionedMigration={
  version:17,name:'signal-instances',revision:'signal-instances-v1',
  async up({database,transaction}){
    const query=(sql:string)=>database.query(sql,{transaction});
    await query('CREATE UNIQUE INDEX idx_device_signals_instance_identity ON device_signals(project_id,deviceReferenceId,signalId)');
    await query(`CREATE TABLE signal_instances(
      id TEXT PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      device_id INTEGER NOT NULL,signal_id INTEGER NOT NULL REFERENCES signals(id),
      io_type TEXT NOT NULL CHECK(io_type IN ('AI','AO','DI','DO')),
      name TEXT,purpose TEXT,nature TEXT NOT NULL DEFAULT 'unclassified' CHECK(nature IN ('unclassified','physical','logical','network')),
      electrical_interface TEXT,measure_unit TEXT,range_text TEXT,range_min REAL,range_max REAL,plc TEXT,
      review TEXT NOT NULL DEFAULT 'unchecked' CHECK(review IN ('unchecked','checked')),reviewed_by INTEGER,reviewed_at TEXT,
      created_by INTEGER NOT NULL CHECK(created_by>0 AND typeof(created_by)='integer'),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
      FOREIGN KEY(device_id,project_id) REFERENCES device_references(id,project_id) ON DELETE CASCADE,
      FOREIGN KEY(project_id,device_id,signal_id) REFERENCES device_signals(project_id,deviceReferenceId,signalId) ON DELETE CASCADE,
      CHECK(range_min IS NULL OR (typeof(range_min) IN ('integer','real') AND abs(range_min)<=1.7976931348623157e308)),
      CHECK(range_max IS NULL OR (typeof(range_max) IN ('integer','real') AND abs(range_max)<=1.7976931348623157e308)),
      CHECK(range_min IS NULL OR range_max IS NULL OR range_min<=range_max),
      CHECK(review<>'checked' OR (name IS NOT NULL AND length(trim(name))>0 AND nature<>'unclassified')),
      CHECK((review='unchecked' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR (review='checked' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
    )`);
    await query('CREATE UNIQUE INDEX idx_signal_instances_id_project ON signal_instances(project_id,id)');
    await query('CREATE UNIQUE INDEX idx_signal_instances_name_project ON signal_instances(project_id,name) WHERE name IS NOT NULL');
    await query('CREATE INDEX idx_signal_instances_assignment ON signal_instances(project_id,device_id,signal_id,id)');
    await query(`CREATE TRIGGER signal_instance_insert_guard BEFORE INSERT ON signal_instances
      WHEN NOT EXISTS(SELECT 1 FROM device_signals a JOIN signals s ON s.id=a.signalId WHERE a.project_id=NEW.project_id AND a.deviceReferenceId=NEW.device_id AND a.signalId=NEW.signal_id AND s.type=NEW.io_type AND a.count>(SELECT COUNT(*) FROM signal_instances i WHERE i.project_id=NEW.project_id AND i.device_id=NEW.device_id AND i.signal_id=NEW.signal_id))
      BEGIN SELECT RAISE(ABORT,'Signal instance exceeds canonical assignment or has another type'); END`);
    await query(`CREATE TRIGGER signal_instance_identity_immutable BEFORE UPDATE ON signal_instances
      WHEN NEW.id<>OLD.id OR NEW.project_id<>OLD.project_id OR NEW.device_id<>OLD.device_id OR NEW.signal_id<>OLD.signal_id OR NEW.io_type<>OLD.io_type
      BEGIN SELECT RAISE(ABORT,'Signal instance identity is immutable'); END`);
    await query(`CREATE TRIGGER signal_assignment_detail_count_guard BEFORE UPDATE OF count ON device_signals
      WHEN NEW.count<(SELECT COUNT(*) FROM signal_instances i WHERE i.project_id=OLD.project_id AND i.device_id=OLD.deviceReferenceId AND i.signal_id=OLD.signalId)
      BEGIN SELECT RAISE(ABORT,'Canonical count is smaller than detailed instances'); END`);
    await query(`CREATE TRIGGER signal_definition_instance_type_guard BEFORE UPDATE OF type ON signals
      WHEN NEW.type<>OLD.type AND EXISTS(SELECT 1 FROM signal_instances i WHERE i.signal_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'Signal definition type has detailed instances'); END`);
    // No instances, names, addresses or classifications are inferred from legacy rows.
  },
};
