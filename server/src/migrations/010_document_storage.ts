import { QueryTypes } from 'sequelize';
import { extendSqliteTable } from './sqliteTable';
import { VersionedMigration } from './types';

export const documentStorage: VersionedMigration = {
  version: 10, name: 'document-storage', revision: 'document-storage-v1',
  async up(context) {
    await extendSqliteTable(context, 'storage_operations', ['payload TEXT'], false, definition => {
      if (/^kind\s/i.test(definition)) return "kind TEXT NOT NULL CHECK(kind IN ('project_copy','document_upload','project_delete','document_delete'))";
      if (/^state\s/i.test(definition)) return "state TEXT NOT NULL CHECK(state IN ('staged','committed','discarded','cleaned'))";
      return definition;
    });
    const tables = await context.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='document_versions'", { type: QueryTypes.SELECT, transaction: context.transaction });
    if (tables.length) await extendSqliteTable(context, 'document_versions', ['sha256 TEXT']);
    const documents = await context.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'", { type: QueryTypes.SELECT, transaction: context.transaction });
    if (documents.length) {
      await extendSqliteTable(context, 'documents', ['search_text TEXT']);
      const rows = await context.database.query<{id:number;name:string|null;description:string|null}>('SELECT id,name,description FROM documents', { type: QueryTypes.SELECT, transaction: context.transaction });
      for (const row of rows) await context.database.query('UPDATE documents SET search_text=:text WHERE id=:id', { replacements: {id:row.id,text:`${row.name??''}\n${row.description??''}`.toLocaleLowerCase('ru-RU')}, transaction: context.transaction });
    }
  },
};
