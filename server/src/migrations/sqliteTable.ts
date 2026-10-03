import { QueryTypes } from 'sequelize';
import { MigrationContext } from './types';

export const quoteIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

// Split a CREATE TABLE body without changing checks, defaults, or quoted text.
function splitDefinitions(body: string): string[] {
  let start = 0;
  let depth = 0;
  let quote = '';
  const definitions: string[] = [];
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === quote) {
        if (body[index + 1] === quote) index += 1;
        else quote = '';
      }
    } else if (['"', "'", '`', '['].includes(char)) {
      quote = char === '[' ? ']' : char;
    } else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      definitions.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  definitions.push(body.slice(start).trim());
  return definitions;
}

/** Offline only, inside the migration transaction with foreign_keys disabled.
 * Keeps original columns, defaults, CHECKs, foreign keys, indexes and triggers.
 */
export async function extendSqliteTable(
  context: MigrationContext,
  table: string,
  additions: string[],
  removeGlobalDesignationUnique = false,
  transformDefinition: (_definition: string) => string = (definition) => definition,
  uniqueField = 'posDesignation'
): Promise<void> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(uniqueField)) throw new Error('Invalid unique field');
  const uniqueConstraint = new RegExp('^(?:CONSTRAINT\\s+\\S+\\s+)?UNIQUE\\s*\\(\\s*(?:[`"]|\\[)?' + uniqueField + '[`"\\]]?\\s*\\)$', 'i');
  const fieldDefinition = new RegExp('^(?:[`"]|\\[)?' + uniqueField + '[`"\\]]?\\s', 'i');
  const { database, transaction } = context;
  const query = (sql: string) => database.query(sql, { transaction });
  const schema = await database.query<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name=:table",
    { replacements: { table }, type: QueryTypes.SELECT, transaction }
  );
  const original = schema[0]?.sql;
  if (!original) throw new Error(`Missing table: ${table}`);
  const sequenceTables = await database.query(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'", { type: QueryTypes.SELECT, transaction }
  );
  const sequence = sequenceTables.length ? await database.query<{ seq: number }>(
    'SELECT seq FROM sqlite_sequence WHERE name=:table', { replacements: { table }, type: QueryTypes.SELECT, transaction }
  ) : [];
  const open = original.indexOf('(');
  const close = original.lastIndexOf(')');
  const definitions = splitDefinitions(original.slice(open + 1, close)).filter((definition) => {
    if (!removeGlobalDesignationUnique) return true;
    return !uniqueConstraint.test(definition);
  }).map((definition) => {
    if (removeGlobalDesignationUnique && fieldDefinition.test(definition)) {
      return transformDefinition(definition.replace(/\s+UNIQUE(?:\s+ON\s+CONFLICT\s+\w+)?/i, ''));
    }
    return transformDefinition(definition);
  });
  const objects = await database.query<{ name: string; type: string; sql: string | null }>(
    "SELECT name, type, sql FROM sqlite_master WHERE tbl_name=:table AND type IN ('index','trigger')",
    { replacements: { table }, type: QueryTypes.SELECT, transaction }
  );
  const skipIndexes = new Set<string>();
  if (removeGlobalDesignationUnique) {
    const indexes = await database.query<{ name: string; unique: number }>(
      `PRAGMA index_list(${quoteIdentifier(table)})`, { type: QueryTypes.SELECT, transaction }
    );
    for (const index of indexes.filter((item) => item.unique)) {
      const columns = await database.query<{ name: string }>(
        `PRAGMA index_info(${quoteIdentifier(index.name)})`, { type: QueryTypes.SELECT, transaction }
      );
      if (columns.length === 1 && columns[0].name === uniqueField) skipIndexes.add(index.name);
    }
  }
  const columns = await database.query<{ name: string }>(
    `PRAGMA table_info(${quoteIdentifier(table)})`, { type: QueryTypes.SELECT, transaction }
  );
  const list = columns.map((column) => quoteIdentifier(column.name)).join(', ');
  const temporary = quoteIdentifier(`_migration_${table}`);
  // SQLite requires all columns before table constraints. Later migrations can
  // add columns to a table whose previous migration added a FOREIGN KEY clause.
  const allDefinitions = [...definitions, ...additions];
  const isConstraint = (definition: string) => /^(?:CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK)\b/i.test(definition);
  const orderedDefinitions = [...allDefinitions.filter((definition) => !isConstraint(definition)), ...allDefinitions.filter(isConstraint)];
  await query(`CREATE TABLE ${temporary} (${orderedDefinitions.join(', ')})${original.slice(close + 1)}`);
  await query(`INSERT INTO ${temporary} (${list}) SELECT ${list} FROM ${quoteIdentifier(table)}`);
  await query(`DROP TABLE ${quoteIdentifier(table)}`);
  await query(`ALTER TABLE ${temporary} RENAME TO ${quoteIdentifier(table)}`);
  // AUTOINCREMENT can be ahead of MAX(id) after deletions. Preserve that value
  // so a rebuild never reuses IDs issued before the migration.
  if (sequence.length) {
    await database.query('UPDATE sqlite_sequence SET seq=MAX(seq,:seq) WHERE name=:table', {
      replacements: { table, seq: sequence[0].seq }, transaction,
    });
    await database.query('INSERT INTO sqlite_sequence(name,seq) SELECT :table,:seq WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name=:table)', {
      replacements: { table, seq: sequence[0].seq }, transaction,
    });
  }
  for (const object of objects) {
    if (object.sql && !skipIndexes.has(object.name)) await query(object.sql);
  }
}
