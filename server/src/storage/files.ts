import path from 'path';
import fs from 'fs/promises';
import { createReadStream } from 'fs';
import { createHash } from 'crypto';
import { ApiError } from '../errors/ApiError';

export async function storedFile(root: string, storedPath: string): Promise<string> {
  const relative = storedPath.replace(/\\/g, '/');
  if (!relative.startsWith('uploads/') || relative.split('/').some((part) => part === '..') || path.isAbsolute(relative)) throw new ApiError(409, 'DOCUMENT_STORAGE_INVALID', 'Некорректный путь версии документа');
  const canonicalRoot = await fs.realpath(root);
  const candidate = path.resolve(root, relative.slice('uploads/'.length));
  try {
    const stats = await fs.lstat(candidate);
    const canonical = await fs.realpath(candidate);
    if (!stats.isFile() || !canonical.startsWith(canonicalRoot + path.sep) || canonical !== path.resolve(canonicalRoot, relative.slice('uploads/'.length))) throw new ApiError(409, 'DOCUMENT_STORAGE_INVALID', 'Версия документа содержит символьную ссылку или выходит за хранилище');
    return candidate;
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') throw new ApiError(409, 'DOCUMENT_FILE_MISSING', 'Файл версии документа отсутствует');
    throw error;
  }
}
export async function fileHash(file: string): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}
export function operationDirectory(root: string, relative: string, namespace: 'copies' | 'document-files' | 'revision-files' = 'copies'): string {
  if (!new RegExp(`^${namespace}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`).test(relative)) throw new Error('Invalid storage operation directory');
  return path.join(root, relative);
}

export async function ensureOperationParent(root: string, namespace: 'copies' | 'document-files' | 'revision-files' = 'copies'): Promise<void> {
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(path.join(root, namespace), { recursive: true });
  const canonicalRoot = await fs.realpath(root), canonicalCopies = await fs.realpath(path.join(root, namespace));
  if (canonicalCopies !== path.join(canonicalRoot, namespace)) throw new ApiError(409, 'DOCUMENT_STORAGE_INVALID', 'Каталог операций не должен быть символьной ссылкой');
}
