import path from 'path';
import { sequelize } from '../config/database';
import { Document, DocumentComparison } from '../models/Document';
import { documentComparisons } from './DocumentComparisons';
import { defaultStorageRoot } from '../storage/config';
import { ApiError } from '../errors/ApiError';

export function resolveDocumentStoragePath(storagePath: string): string {
  const relative=storagePath.replace(/\\/g,'/');
  if (!relative.startsWith('uploads/') || path.isAbsolute(relative) || relative.split('/').includes('..')) throw new ApiError(409,'DOCUMENT_STORAGE_INVALID','Некорректный путь версии документа');
  return path.resolve(defaultStorageRoot,relative.slice('uploads/'.length));
}

/** Transitional controller adapter. The persistent queue owns execution. */
export async function scheduleComparison(documentId: number, baseVersionId: number, targetVersionId: number): Promise<DocumentComparison> {
  const document=await Document.findByPk(documentId);
  if (!document) throw new ApiError(404,'DOCUMENT_NOT_FOUND','Документ не найден');
  const comparison=await documentComparisons(sequelize).enqueue(document.projectId,documentId,baseVersionId,targetVersionId);
  const model=await DocumentComparison.findByPk(comparison.id);
  if (!model) throw new Error('Comparison was not persisted'); return model;
}
