import { wiringConfirmationSchema, type WiringChannelImpactDto } from './wiring';
import { z } from 'zod';
import type { SignalCounts } from './devices';
import type { SignalInstanceDto } from './signalInstances';
import type { ChannelAssignmentDto, ChannelCompatibility, PlacementPath } from './ioPlacement';
const uuid = z.string().uuid().overwrite(value => value.toLowerCase());
export const ioProposalPreviewSchema = z.object({
  controllerId: uuid,
  instanceIds: z.array(uuid).min(1).max(500).refine(ids => new Set(ids).size === ids.length, 'Экземпляры не должны повторяться').transform(ids => [...ids].sort()),
  allowPartial: z.boolean().default(false),
}).strict();
export const ioProposalApplySchema = ioProposalPreviewSchema.extend({ previewToken: z.string().regex(/^[a-f0-9]{64}$/), requestKey: uuid, wiringConfirmation: wiringConfirmationSchema.optional() }).strict();
export type IoProposalInput = z.infer<typeof ioProposalPreviewSchema>;
export type IoProposalApply = z.infer<typeof ioProposalApplySchema>;
export interface IoProposalRow {
  instance: SignalInstanceDto;
  previous: ChannelAssignmentDto | null;
  status: 'proposed' | 'preserved' | 'unplaced';
  proposed: { channelId: string; channelLabel: string; path: PlacementPath; modeKey: string; address: null; pinned: false } | null;
  reason: { code: ChannelCompatibility['code'] | 'ALREADY_ASSIGNED' | 'NO_FREE_CHANNEL' | 'NO_CAPACITY' | 'RESERVE_UNSATISFIED'; message: string };
}
export interface IoProposalPreview {
  wiringImpact: WiringChannelImpactDto | null;
  projectId: number;
  controllerId: string;
  controllerName: string;
  rows: IoProposalRow[];
  proposed: number;
  preserved: number;
  unplaced: number;
  allowed: boolean;
  allowPartial: boolean;
  reserve: { required: SignalCounts | null; before: { canMeetAll: boolean | null; assignedReserve: SignalCounts | null }; after: { canMeetAll: boolean | null; assignedReserve: SignalCounts | null }; protectedChannels: Array<{ channelId: string; type: keyof SignalCounts }> };
  assumptions: string[];
  previewToken: string;
}
export interface IoProposalResult { projectId: number; controllerId: string; operationId: string; assignments: ChannelAssignmentDto[]; preserved: number; unplaced: number }
