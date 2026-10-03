import path from 'path';
export const defaultStorageRoot = process.env.STORAGE_DIR ? path.resolve(process.env.STORAGE_DIR) : path.resolve(__dirname, '../../uploads');
