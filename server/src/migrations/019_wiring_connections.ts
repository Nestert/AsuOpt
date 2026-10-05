import { VersionedMigration } from './types';

export const wiringIdentityTables = ['wire_cables', 'wire_cores', 'wire_strips', 'wire_points', 'wire_connections', 'wire_circuits'] as const;
export const wiringRequiredTriggers = [
  ...wiringIdentityTables.map(table => table + '_identity_immutable'),
  'wire_core_cable_immutable', 'wire_point_owner_immutable', 'wire_connection_source_immutable',
  'wire_membership_insert_guard', 'wire_membership_immutable', 'wire_instance_membership_immutable', 'wire_sharing_update_guard',
];

/** Only new tables; old identity, counts, parameters and files are not inferred or rewritten. */
export const wiringConnections: VersionedMigration = {
  version: 19, name: 'wiring-connections', revision: 'wiring-connections-v1',
  async up({ database, transaction }) {
    const run = (sql: string) => database.query(sql, { transaction });
    const id = "id TEXT NOT NULL PRIMARY KEY CHECK(length(id)=36 AND id=lower(id) AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*')";
    const project = 'project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE';
    const stamp = "created_by INTEGER NOT NULL CHECK(typeof(created_by)='integer' AND created_by>0),created_at TEXT NOT NULL,updated_at TEXT NOT NULL";
    const label = 'label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 255)';
    const section = "section_mm2 REAL CHECK(section_mm2 IS NULL OR (typeof(section_mm2) IN ('integer','real') AND section_mm2>0 AND section_mm2<=1.7976931348623157e308))";
    await run(`CREATE TABLE wire_cables(${id},${project},${label},manufacturer TEXT,article TEXT,description TEXT,
      length_m REAL CHECK(length_m IS NULL OR (typeof(length_m) IN ('integer','real') AND length_m>=0 AND length_m<=1.7976931348623157e308)),length_source TEXT,
      ${stamp},UNIQUE(project_id,id),UNIQUE(project_id,label))`);
    await run(`CREATE TABLE wire_cores(${id},${project},cable_id TEXT NOT NULL,label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 64),
      kind TEXT NOT NULL CHECK(kind IN ('core','screen','drain')),color TEXT,${section},description TEXT,${stamp},UNIQUE(project_id,id),UNIQUE(project_id,cable_id,label),
      FOREIGN KEY(project_id,cable_id) REFERENCES wire_cables(project_id,id))`);
    await run(`CREATE TABLE wire_strips(${id},${project},${label},cabinet_id TEXT,location TEXT,description TEXT,${stamp},UNIQUE(project_id,id),UNIQUE(project_id,label),
      FOREIGN KEY(project_id,cabinet_id) REFERENCES io_cabinets(project_id,id))`);
    await run(`CREATE TABLE wire_points(${id},${project},kind TEXT NOT NULL CHECK(kind IN ('device','channel','terminal','junction')),
      label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 64),device_id INTEGER,channel_id TEXT,strip_id TEXT,cabinet_id TEXT,description TEXT,${stamp},UNIQUE(project_id,id),
      FOREIGN KEY(device_id,project_id) REFERENCES device_references(id,project_id),
      FOREIGN KEY(project_id,channel_id) REFERENCES io_channels(project_id,id),
      FOREIGN KEY(project_id,strip_id) REFERENCES wire_strips(project_id,id),
      FOREIGN KEY(project_id,cabinet_id) REFERENCES io_cabinets(project_id,id),
      CHECK((kind='device' AND typeof(device_id)='integer' AND device_id>0 AND channel_id IS NULL AND strip_id IS NULL AND cabinet_id IS NULL)
        OR (kind='channel' AND device_id IS NULL AND channel_id IS NOT NULL AND strip_id IS NULL AND cabinet_id IS NULL)
        OR (kind='terminal' AND device_id IS NULL AND channel_id IS NULL AND strip_id IS NOT NULL AND cabinet_id IS NULL)
        OR (kind='junction' AND device_id IS NULL AND channel_id IS NULL AND strip_id IS NULL)))`);
    await run("CREATE UNIQUE INDEX idx_wire_device_contact ON wire_points(project_id,device_id,label) WHERE kind='device'");
    await run("CREATE UNIQUE INDEX idx_wire_channel_contact ON wire_points(project_id,channel_id,label) WHERE kind='channel'");
    await run("CREATE UNIQUE INDEX idx_wire_terminal_contact ON wire_points(project_id,strip_id,label) WHERE kind='terminal'");
    await run("CREATE UNIQUE INDEX idx_wire_junction_label ON wire_points(project_id,COALESCE(cabinet_id,''),label) WHERE kind='junction'");
    await run(`CREATE TABLE wire_connections(${id},${project},kind TEXT NOT NULL CHECK(kind IN ('core','jumper')),core_id TEXT,
      label TEXT,article TEXT,${section},from_point_id TEXT,to_point_id TEXT,sharing_kind TEXT NOT NULL CHECK(sharing_kind IN ('exclusive','shared')),sharing_reason TEXT,description TEXT,${stamp},UNIQUE(project_id,id),
      FOREIGN KEY(project_id,core_id) REFERENCES wire_cores(project_id,id),
      FOREIGN KEY(project_id,from_point_id) REFERENCES wire_points(project_id,id),
      FOREIGN KEY(project_id,to_point_id) REFERENCES wire_points(project_id,id),
      CHECK((kind='core' AND core_id IS NOT NULL AND label IS NULL AND article IS NULL AND section_mm2 IS NULL) OR (kind='jumper' AND core_id IS NULL)),
      CHECK((sharing_kind='exclusive' AND sharing_reason IS NULL) OR (sharing_kind='shared' AND sharing_reason IS NOT NULL AND length(trim(sharing_reason))>0)))`);
    await run('CREATE UNIQUE INDEX idx_wire_core_connection ON wire_connections(project_id,core_id) WHERE core_id IS NOT NULL');
    await run('CREATE INDEX idx_wire_connection_from ON wire_connections(project_id,from_point_id)');
    await run('CREATE INDEX idx_wire_connection_to ON wire_connections(project_id,to_point_id)');
    await run(`CREATE TABLE wire_circuits(${id},${project},${label},kind TEXT NOT NULL CHECK(kind IN ('signal','power','screen','other')),description TEXT,${stamp},UNIQUE(project_id,id),UNIQUE(project_id,label))`);
    await run(`CREATE TABLE wire_circuit_connections(project_id INTEGER NOT NULL,circuit_id TEXT NOT NULL,connection_id TEXT NOT NULL,
      PRIMARY KEY(project_id,circuit_id,connection_id),
      FOREIGN KEY(project_id,circuit_id) REFERENCES wire_circuits(project_id,id) ON DELETE CASCADE,
      FOREIGN KEY(project_id,connection_id) REFERENCES wire_connections(project_id,id))`);
    await run('CREATE INDEX idx_wire_connection_circuits ON wire_circuit_connections(project_id,connection_id)');
    await run(`CREATE TABLE wire_circuit_instances(project_id INTEGER NOT NULL,circuit_id TEXT NOT NULL,instance_id TEXT NOT NULL,
      PRIMARY KEY(project_id,circuit_id,instance_id),
      FOREIGN KEY(project_id,circuit_id) REFERENCES wire_circuits(project_id,id) ON DELETE CASCADE,
      FOREIGN KEY(project_id,instance_id) REFERENCES signal_instances(project_id,id))`);
    await run('CREATE INDEX idx_wire_instance_circuits ON wire_circuit_instances(project_id,instance_id)');
    await run(`CREATE TABLE wire_audit_events(${id},${project},entity_kind TEXT NOT NULL CHECK(entity_kind IN ('cable','core','strip','point','connection','circuit')),entity_id TEXT NOT NULL,
      action TEXT NOT NULL,actor_id INTEGER NOT NULL CHECK(typeof(actor_id)='integer' AND actor_id>0),before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
      after_json TEXT CHECK(after_json IS NULL OR json_valid(after_json)),operation_id TEXT NOT NULL,created_at TEXT NOT NULL)`);
    await run('CREATE INDEX idx_wire_audit_project_entity ON wire_audit_events(project_id,entity_kind,entity_id,created_at,id)');
    for (const table of wiringIdentityTables) await run(`CREATE TRIGGER ${table}_identity_immutable BEFORE UPDATE ON ${table}
      WHEN NEW.id IS NOT OLD.id OR NEW.project_id IS NOT OLD.project_id BEGIN SELECT RAISE(ABORT,'Wiring identity is immutable'); END`);
    await run(`CREATE TRIGGER wire_core_cable_immutable BEFORE UPDATE OF cable_id ON wire_cores WHEN NEW.cable_id IS NOT OLD.cable_id BEGIN SELECT RAISE(ABORT,'Physical conductor cable is immutable'); END`);
    await run(`CREATE TRIGGER wire_point_owner_immutable BEFORE UPDATE ON wire_points
      WHEN NEW.kind IS NOT OLD.kind OR NEW.device_id IS NOT OLD.device_id OR NEW.channel_id IS NOT OLD.channel_id OR NEW.strip_id IS NOT OLD.strip_id OR NEW.cabinet_id IS NOT OLD.cabinet_id
      BEGIN SELECT RAISE(ABORT,'Physical contact owner is immutable'); END`);
    await run(`CREATE TRIGGER wire_connection_source_immutable BEFORE UPDATE ON wire_connections
      WHEN NEW.kind IS NOT OLD.kind OR NEW.core_id IS NOT OLD.core_id BEGIN SELECT RAISE(ABORT,'Physical connection source is immutable'); END`);
    await run(`CREATE TRIGGER wire_membership_insert_guard BEFORE INSERT ON wire_circuit_connections
      WHEN EXISTS(SELECT 1 FROM wire_connections c WHERE c.project_id=NEW.project_id AND c.id=NEW.connection_id AND c.sharing_kind='exclusive')
        AND EXISTS(SELECT 1 FROM wire_circuit_connections m WHERE m.project_id=NEW.project_id AND m.connection_id=NEW.connection_id)
      BEGIN SELECT RAISE(ABORT,'Conductor sharing must be explicit'); END`);
    await run(`CREATE TRIGGER wire_sharing_update_guard BEFORE UPDATE OF sharing_kind ON wire_connections
      WHEN NEW.sharing_kind='exclusive' AND (SELECT COUNT(*) FROM wire_circuit_connections WHERE project_id=OLD.project_id AND connection_id=OLD.id)>1
      BEGIN SELECT RAISE(ABORT,'Shared conductor still belongs to multiple circuits'); END`);
    for (const [table, trigger] of [['wire_circuit_connections', 'wire_membership_immutable'], ['wire_circuit_instances', 'wire_instance_membership_immutable']])
      await run(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'Wiring membership identity is immutable'); END`);
  },
};
