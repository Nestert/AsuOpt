import fs from 'fs';
import path from 'path';
import { Sequelize } from 'sequelize';
import { runVersionedMigrations } from '../migrations/runner';
import { MigrationBlockedError } from '../migrations/types';

async function main(): Promise<void> {
  const databasePath = process.argv[2];
  const reportPath = process.argv[3];
  if (!databasePath || !reportPath) throw new Error('Usage: npm run migrate:versioned -- /absolute/copy.sqlite /absolute/report.json');
  if (!path.isAbsolute(databasePath) || !path.isAbsolute(reportPath)) throw new Error('Database and report paths must be absolute');
  if (!fs.existsSync(databasePath)) throw new Error('Source database must already exist');
  if (databasePath === reportPath || fs.existsSync(reportPath)) throw new Error('Report must be a new file');
  // Migrate an offline restored copy. Verify it before atomic cutover; never
  // run table rebuilds directly against the repository working database.
  const realPath = fs.realpathSync(databasePath);
  const workingDatabase = path.resolve(__dirname, '../../database.sqlite');
  const sourceStat = fs.statSync(realPath);
  const workingStat = fs.existsSync(workingDatabase) ? fs.statSync(workingDatabase) : undefined;
  if (workingStat && sourceStat.dev === workingStat.dev && sourceStat.ino === workingStat.ino) {
    throw new Error('Use a restored offline copy of the database, then the verified cutover tool');
  }
  for (let directory = path.dirname(realPath); directory !== path.dirname(directory); directory = path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, 'manifest.json')) && fs.existsSync(path.join(directory, 'baseline'))) {
      throw new Error('Do not migrate a certified snapshot: restore it into a new rehearsal directory first');
    }
  }
  fs.accessSync(path.dirname(reportPath), fs.constants.W_OK);
  const database = new Sequelize({ dialect: 'sqlite', storage: databasePath, logging: false });
  let report: Record<string, unknown>;
  try {
    const versions = await runVersionedMigrations(database);
    report = { status: 'applied', databasePath, versions, finishedAt: new Date().toISOString() };
  } catch (error) {
    report = { status: 'blocked', databasePath, message: error instanceof Error ? error.message : String(error),
      issues: error instanceof MigrationBlockedError ? error.issues : undefined };
    process.exitCode = 1;
  } finally {
    await database.close();
  }
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
