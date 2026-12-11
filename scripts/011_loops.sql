-- Occurrence identity stays within its existing assignment. A card save replaces
-- its assignments in one transaction, hence the deferred constraint.
CREATE TABLE signal_loops (
 project_id INTEGER NOT NULL,
 reference_id INTEGER NOT NULL,
 signal_id INTEGER NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal > 0),
 nature TEXT NOT NULL DEFAULT '',
 tag TEXT NOT NULL DEFAULT '',
 cabinet TEXT NOT NULL DEFAULT '',
 plc TEXT NOT NULL DEFAULT '',
 station TEXT NOT NULL DEFAULT '',
 module TEXT NOT NULL DEFAULT '',
 slot TEXT NOT NULL DEFAULT '',
 channel TEXT NOT NULL DEFAULT '',
 address TEXT NOT NULL DEFAULT '',
 interface TEXT NOT NULL DEFAULT '',
 cable TEXT NOT NULL DEFAULT '',
 core TEXT NOT NULL DEFAULT '',
 terminal TEXT NOT NULL DEFAULT '',
 variable TEXT NOT NULL DEFAULT '',
 dataType TEXT NOT NULL DEFAULT '',
 scada TEXT NOT NULL DEFAULT '',
 note TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(reference_id,signal_id,ordinal),
 FOREIGN KEY(reference_id,project_id) REFERENCES device_references(id,project_id),
 FOREIGN KEY(reference_id,signal_id) REFERENCES assignments(reference_id,signal_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX loop_project ON signal_loops(project_id,reference_id,signal_id,ordinal);
