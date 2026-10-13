import { z } from 'zod';
import { numericId, type Page } from './devices';
import { exportScopeSchema } from './exports';
import type { ExportScope } from './exports';
import type { SignalNature } from './signalInstances';

const uuid = z.string().uuid().overwrite(value => value.toLowerCase());
const name = z.string().trim().min(1).max(255);
const contact = z.string().trim().min(1).max(64);
const note = z.string().max(10000).nullable();
const version = z.string().min(1).max(40);
const ids = z.array(uuid).max(500).refine(values => new Set(values).size === values.length, 'Ссылки не должны повторяться');
const page = { q: z.string().trim().max(255).default(''), limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0) };
const nonempty = <T extends object>(data: T) => Object.keys(data).length > 0;

export const wiringEntityKinds = ['cable', 'core', 'strip', 'point', 'connection', 'circuit'] as const;
export const wiringEntityKindSchema = z.enum(wiringEntityKinds);
export const conductorKinds = ['core', 'screen', 'drain'] as const;
export const circuitKinds = ['signal', 'power', 'screen', 'other'] as const;
export const pointKinds = ['device', 'channel', 'terminal', 'junction'] as const;

/** A shared physical conductor remains one object. Its sharing is explicit. */
export const conductorSharingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('exclusive') }).strict(),
  z.object({ kind: z.literal('shared'), reason: z.string().max(10000).refine(value => value.trim().length > 0, 'Укажите причину общего использования') }).strict(),
]);
export const cableCoreContentSchema = z.object({ label: contact, kind: z.enum(conductorKinds), color: name.nullable(), sectionMm2: z.number().finite().positive().nullable(), description: note }).strict();
export const cableContentSchema = z.object({ label: name, manufacturer: name.nullable(), article: name.nullable(), description: note, lengthM: z.number().finite().nonnegative().nullable(), lengthSource: note }).strict();
export const cableCreateSchema = z.object({ requestKey: uuid, content: cableContentSchema, cores: z.array(cableCoreContentSchema).max(500).refine(values => new Set(values.map(value => value.label)).size === values.length, 'Метки проводников не должны повторяться') }).strict();
export const cablePatchSchema = z.object({ requestKey: uuid, expectedUpdatedAt: version, changes: cableContentSchema.partial().refine(nonempty, 'Нет изменений') }).strict();
export const cableCoreCreateSchema = z.object({ requestKey: uuid, content: cableCoreContentSchema }).strict();
export const cableCorePatchSchema = z.object({ requestKey: uuid, expectedUpdatedAt: version, changes: cableCoreContentSchema.partial().refine(nonempty, 'Нет изменений') }).strict();
export const terminalStripContentSchema = z.object({ label: name, cabinetId: uuid.nullable(), location: name.nullable(), description: note }).strict();
export const terminalStripCreateSchema = z.object({ requestKey: uuid, content: terminalStripContentSchema }).strict();
export const terminalStripPatchSchema = z.object({ requestKey: uuid, expectedUpdatedAt: version, changes: terminalStripContentSchema.partial().refine(nonempty, 'Нет изменений') }).strict();

const pointFields = { label: contact, description: note };
export const wiringPointContentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('device'), deviceId: numericId, ...pointFields }).strict(),
  z.object({ kind: z.literal('channel'), channelId: uuid, ...pointFields }).strict(),
  z.object({ kind: z.literal('terminal'), stripId: uuid, ...pointFields }).strict(),
  z.object({ kind: z.literal('junction'), cabinetId: uuid.nullable(), ...pointFields }).strict(),
]);
export const wiringPointCreateSchema = z.object({ requestKey: uuid, content: wiringPointContentSchema }).strict();
/** The owning device/channel/strip and point kind are immutable. */
export const wiringPointPatchSchema = z.object({ requestKey: uuid, expectedUpdatedAt: version, changes: z.object(pointFields).strict().partial().refine(nonempty, 'Нет изменений') }).strict();

const ends = { fromPointId: uuid.nullable(), toPointId: uuid.nullable(), sharing: conductorSharingSchema, description: note };
const jumperFields = { label: name.nullable(), article: name.nullable(), sectionMm2: z.number().finite().positive().nullable() };
export const wireConnectionContentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('core'), coreId: uuid, ...ends }).strict(),
  z.object({ kind: z.literal('jumper'), ...jumperFields, ...ends }).strict(),
]);
export const wireConnectionCreateSchema = z.object({ requestKey: uuid, content: wireConnectionContentSchema }).strict();
export const wireConnectionPatchSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('core'), requestKey: uuid, expectedUpdatedAt: version, changes: z.object(ends).strict().partial().refine(nonempty, 'Нет изменений') }).strict(),
  z.object({ kind: z.literal('jumper'), requestKey: uuid, expectedUpdatedAt: version, changes: z.object({ ...ends, ...jumperFields }).strict().partial().refine(nonempty, 'Нет изменений') }).strict(),
]);
export const wiringCircuitContentSchema = z.object({ label: name, kind: z.enum(circuitKinds), description: note, instanceIds: ids, connectionIds: ids }).strict();
export const wiringCircuitCreateSchema = z.object({ requestKey: uuid, content: wiringCircuitContentSchema }).strict();
export const wiringCircuitPatchSchema = z.object({ requestKey: uuid, expectedUpdatedAt: version, changes: wiringCircuitContentSchema.partial().refine(nonempty, 'Нет изменений') }).strict();

export const cableListSchema = z.object({ ...page, deviceId: numericId.optional() }).strict();
export const terminalStripListSchema = z.object({ ...page, cabinetId: uuid.optional() }).strict();
export const cableCoreListSchema = z.object(page).strict();
export const wiringPointListSchema = z.object({ ...page, kind: z.enum(pointKinds).optional(), deviceId: numericId.optional(), channelId: uuid.optional(), stripId: uuid.optional() }).strict();
export const wireConnectionListSchema = z.object({ ...page, cableId: uuid.optional(), pointId: uuid.optional(), circuitId: uuid.optional() }).strict();
export const wiringCircuitListSchema = z.object({ ...page, kind: z.enum(circuitKinds).optional(), instanceId: uuid.optional(), deviceId: numericId.optional() }).strict();
export const wiringDeletePreviewSchema = z.object({ expectedUpdatedAt: version }).strict();
export const wiringDeleteApplySchema = wiringDeletePreviewSchema.extend({ requestKey: uuid, previewToken: z.string().regex(/^[a-f0-9]{64}$/), confirmation: z.literal('УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ') }).strict();
export const wiringExportSchema = z.object({ scope: exportScopeSchema }).strict();
export const wiringHistorySchema = z.object({ ...page, entityKind: wiringEntityKindSchema.optional(), entityId: uuid.optional() }).strict();
export type WiringHistoryInput = z.infer<typeof wiringHistorySchema>;
export interface WiringHistoryEvent {
  id: string; projectId: number; entityKind: WiringEntityKind; entityId: string; action: string;
  actorId: number; operationId: string; createdAt: string;
  before: unknown; after: unknown; labelAtEvent: string | null; entityPresent: boolean;
}
export type WiringHistoryPage = Page<WiringHistoryEvent>;
export const wiringIssuesSchema = z.object({ ...page, circuitId: uuid.optional(), instanceId: uuid.optional(), deviceId: numericId.optional() }).strict();
export type WiringIssuesInput = z.infer<typeof wiringIssuesSchema>;
export const wiringIssueCodes = ['MISSING_END', 'EMPTY_CIRCUIT', 'BRANCH', 'CYCLE', 'SHARED_CONNECTION', 'EXCLUSIVE_REUSED', 'INSTANCE_UNCLASSIFIED', 'INSTANCE_UNASSIGNED', 'SIGNAL_WIRING_MISSING', 'SIGNAL_PATH_INCOMPLETE', 'IO_WIRING_MISMATCH', 'DEVICE_CONTACT_MISSING'] as const;
export interface WiringIssue {
  id: string; code: typeof wiringIssueCodes[number]; severity: 'error' | 'warning' | 'info'; message: string;
  target: { kind: WiringEntityKind | 'instance'; id: string };
  circuitIds: string[]; instanceIds: string[]; labels: string[];
}
export interface WiringIssuesPage extends Page<WiringIssue> {
  fingerprint: string; generatedAt: string;
  /** Full context is required to compare a linked instance with its current I/O. */
  context: { circuits: number; instances: number };
}

export type ConductorSharing = z.infer<typeof conductorSharingSchema>;
export type CableContent = z.infer<typeof cableContentSchema>;
export type CableCoreContent = z.infer<typeof cableCoreContentSchema>;
export type TerminalStripContent = z.infer<typeof terminalStripContentSchema>;
export type WiringPointContent = z.infer<typeof wiringPointContentSchema>;
export type WireConnectionContent = z.infer<typeof wireConnectionContentSchema>;
export type WiringCircuitContent = z.infer<typeof wiringCircuitContentSchema>;
export type CableCreate = z.infer<typeof cableCreateSchema>;
export type CablePatch = z.infer<typeof cablePatchSchema>;
export type CableCoreCreate = z.infer<typeof cableCoreCreateSchema>;
export type CableCorePatch = z.infer<typeof cableCorePatchSchema>;
export type TerminalStripCreate = z.infer<typeof terminalStripCreateSchema>;
export type TerminalStripPatch = z.infer<typeof terminalStripPatchSchema>;
export type WiringPointCreate = z.infer<typeof wiringPointCreateSchema>;
export type WiringPointPatch = z.infer<typeof wiringPointPatchSchema>;
export type WireConnectionCreate = z.infer<typeof wireConnectionCreateSchema>;
export type WireConnectionPatch = z.infer<typeof wireConnectionPatchSchema>;
export type WiringCircuitCreate = z.infer<typeof wiringCircuitCreateSchema>;
export type WiringCircuitPatch = z.infer<typeof wiringCircuitPatchSchema>;
export type WiringDeleteApply = z.infer<typeof wiringDeleteApplySchema>;
export type WiringExportInput = z.infer<typeof wiringExportSchema>;
export type WiringEntityKind = z.infer<typeof wiringEntityKindSchema>;
export interface WiringStamp { id: string; projectId: number; createdBy: number | null; createdAt: string; updatedAt: string }
export interface CableDto extends WiringStamp, CableContent { cores: number; connections: number; incompleteConnections: number }
export interface CableCoreDto extends WiringStamp, CableCoreContent { cableId: string; cableLabel: string; connectionId: string | null }
export interface TerminalStripDto extends WiringStamp, TerminalStripContent { points: number; cabinetName: string | null }
export type WiringPointDto = WiringStamp & WiringPointContent & { ownerLabel: string | null; connectionEnds: number };
export type WireConnectionDto = WiringStamp & WireConnectionContent & { fromPointId: string | null; toPointId: string | null; sharing: ConductorSharing; description: string | null; from: WiringPointDto | null; to: WiringPointDto | null; cableId: string | null; cableLabel: string | null; coreLabel: string | null; circuits: number };
export interface WiringCircuitDto extends WiringStamp, WiringCircuitContent { incompleteConnections: number }
export type CablePage = Page<CableDto>;
export type CableCorePage = Page<CableCoreDto>;
export type TerminalStripPage = Page<TerminalStripDto>;
export type WiringPointPage = Page<WiringPointDto>;
export type WireConnectionPage = Page<WireConnectionDto>;
export type WiringCircuitPage = Page<WiringCircuitDto>;
export interface WiringDeletePreview { entityKind: WiringEntityKind; entityId: string; expectedUpdatedAt: string; previewToken: string; affected: Record<WiringEntityKind, number>; affectedCircuitIds: string[]; allowed: boolean; explanation: string[] }

export interface WiringMissingEnd { connectionId: string; side: 'from' | 'to' }
export interface WiringComponent { pointIds: string[]; connectionIds: string[]; missingEnds: WiringMissingEnd[]; cyclic: boolean }
export interface WiringTopology { components: WiringComponent[]; branches: { pointId: string; degree: number }[]; missingEnds: WiringMissingEnd[] }
export interface WiringCircuitGraph { projectId: number; circuit: WiringCircuitDto; points: WiringPointDto[]; connections: WireConnectionDto[]; topology: WiringTopology }
export interface WiringSignalPath {
  circuitId: string; fromPointId: string; toPointId: string; channelId: string;
  /** One actual shortest undirected path, not an electrical routing calculation. */
  pointIds: string[]; connectionIds: string[];
}
export interface WiringInstanceGraph {
  projectId: number; instanceId: string; deviceId: number; nature: SignalNature;
  assignedChannelId: string | null; assignedUpdatedAt: string | null;
  circuits: WiringCircuitGraph[]; paths: WiringSignalPath[];
  status: 'unclassified' | 'not_required' | 'unassigned' | 'no_wiring' | 'incomplete' | 'matches' | 'mismatch';
  explanation: string[]; fingerprint: string;
}
export interface WiringExportPreview {
  project: { id: number; name: string; code: string }; scope: ExportScope; devices: number;
  cables: number; cores: number; strips: number; points: number; connections: number; circuits: number;
  incompleteConnections: number; sharedConnections: number; equipmentScope: 'project' | 'related';
}

export const wiringEntityLabels: Record<WiringEntityKind, string> = { cable: 'Кабель', core: 'Проводник кабеля', strip: 'Клеммник', point: 'Точка подключения', connection: 'Соединение', circuit: 'Цепь' };
export const conductorKindLabels = { core: 'Жила', screen: 'Экран', drain: 'Дренажный проводник' } as const;
export const circuitKindLabels = { signal: 'Сигнал', power: 'Питание', screen: 'Экран', other: 'Прочее' } as const;
export const pointKindLabels = { device: 'Контакт устройства', channel: 'Контакт канала', terminal: 'Клемма', junction: 'Соединительная точка' } as const;

export const wiringPreservationConfirmation = 'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ' as const;
export const wiringConfirmationSchema = z.literal(wiringPreservationConfirmation);
export interface WiringChannelImpactDto {
  fingerprint: string;
  requiresConfirmation: boolean;
  counts: { circuits: number; connections: number; points: number; cores: number; cables: number; strips: number };
  circuits: Array<{ id: string; label: string; kind: WiringCircuitDto['kind'] }>;
  connectionIds: string[];
  pointIds: string[];
}
