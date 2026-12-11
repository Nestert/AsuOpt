"""An isolated check of the additional schema and the deferred assignment FK."""
import sqlite3
import unittest
from pathlib import Path


class Schema(unittest.TestCase):
    def test_assigned_occurrence(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.executescript('''
            PRAGMA foreign_keys=ON;
            CREATE TABLE device_references(id INTEGER PRIMARY KEY,project_id INTEGER,UNIQUE(id,project_id));
            CREATE TABLE assignments(reference_id INTEGER,signal_id INTEGER,PRIMARY KEY(reference_id,signal_id));
            INSERT INTO device_references VALUES(11,5);
            INSERT INTO assignments VALUES(11,42);
        ''')
        db.executescript((Path(__file__).resolve().parents[1]/'scripts/011_loops.sql').read_text(encoding='utf8'))
        insert = 'INSERT INTO signal_loops(project_id,reference_id,signal_id,ordinal) VALUES(?,11,42,1)'
        with self.assertRaises(sqlite3.IntegrityError), db:
            db.execute(insert,(3,))
        with db:
            db.execute(insert,(5,))
            db.execute('DELETE FROM assignments')
            db.execute('INSERT INTO assignments VALUES(11,42)')
        with self.assertRaises(sqlite3.IntegrityError), db:
            db.execute('DELETE FROM assignments')
        self.assertEqual(db.execute('SELECT count(*) FROM signal_loops').fetchone()[0],1)


if __name__ == '__main__':
    unittest.main()
