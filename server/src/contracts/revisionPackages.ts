import { z } from 'zod';
import { type DeviceDTO, type Page, type SignalCounts } from './devices';
import { allExportScopeSchema, selectedExportScopeSchema } from './exports';
import { revisionListSchema, revisionVersionIdsSchema, type RevisionFileDto, type RevisionSummaryDto } from './revisions';

export const releasePackageTemplates = {
  'engineering-v1': { id: 'engineering-v1', name: 'Инженерный комплект', version: 1, questionnaireFormat: 'docx' },
  'procurement-v1': { id: 'procurement-v1', name: 'Комплект для закупки', version: 1, questionnaireFormat: 'pdf' },
} as const;
export type ReleasePackageTemplate = typeof releasePackageTemplates[keyof typeof releasePackageTemplates];
const releaseScopeSchema = z.discriminatedUnion('mode', [allExportScopeSchema, selectedExportScopeSchema]);
export const releasePackageSchema = z.object({
  template: z.enum(['engineering-v1', 'procurement-v1']),
  scope: releaseScopeSchema,
  documentVersionIds: revisionVersionIdsSchema.optional(),
}).strict();
export const releasePackageListSchema = revisionListSchema.extend({ q: z.string().trim().max(255).default('') });
export type ReleasePackageInput = z.output<typeof releasePackageSchema>;
export type ReleasePackageList = z.output<typeof releasePackageListSchema>;
export interface ReleasePackageDevice {
  id: number;
  designation: string;
  deviceType: string;
  category: DeviceDTO['dataCategory'];
  systemCode: string | null;
}
export interface ReleasePackageOptions {
  devices: Page<ReleasePackageDevice>;
  templates: ReleasePackageTemplate[];
}
export interface ReleasePackagePreview {
  template: ReleasePackageTemplate;
  scope: ReleasePackageInput['scope'];
  devices: number;
  assignments: number;
  signalCounts: SignalCounts;
  files: RevisionFileDto[];
}
export type ReleasePackageReportKind = 'device-register' | 'io-list' | 'questionnaires';
type ManifestEntry = { path: string; bytes: number; sha256: string };
export type ReleasePackageEntry = ManifestEntry & (
  { kind: ReleasePackageReportKind; mediaType: string } |
  { kind: 'document'; versionId: number; documentId: number; documentName: string; versionNumber: number; originalFilename: string }
);
export interface ReleasePackageManifest extends Omit<ReleasePackagePreview, 'files'> {
  formatVersion: 1;
  revision: RevisionSummaryDto;
  project: { id: number; name: string; code: string };
  generatedAt: string;
  files: ReleasePackageEntry[];
}
