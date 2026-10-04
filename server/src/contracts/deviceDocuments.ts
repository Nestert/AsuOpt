import { z } from 'zod';
import { numericId } from './devices';
export const documentRoleLabels = { passport: 'Паспорт', wiring: 'Схема подключения', questionnaire: 'Опросный лист', drawing: 'Чертёж', instruction: 'Инструкция', other: 'Другой документ' };
export const deviceDocumentSchema = z.object({ documentId: numericId, versionId: numericId.nullable(), role: z.enum(['passport', 'wiring', 'questionnaire', 'drawing', 'instruction', 'other']), page: z.number().int().min(1).max(1000000).nullable().default(null) }).strict();
export type DeviceDocumentInput = z.infer<typeof deviceDocumentSchema>;
export interface DeviceDocumentLink extends DeviceDocumentInput {
  id: number; projectId: number; deviceId: number; documentName: string; resolvedVersionId: number | null;
  resolvedVersionNumber: number | null; filename: string | null; mimeType: string | null; createdAt: string; updatedAt: string;
}
export interface DocumentDeviceLink { id: number; deviceId: number; designation: string; role: DeviceDocumentInput['role']; versionId: number | null; page: number | null }
