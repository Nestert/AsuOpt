import { randomUUID } from 'crypto';
import { ioProposalApplySchema, ioProposalPreviewSchema } from '../src/contracts/ioProposal';
import { channelCompatibility, type ChannelDto, type ChannelMode, type PlacementPath } from '../src/contracts/ioPlacement';
import type { SignalCounts } from '../src/contracts/devices';
import type { SignalInstanceDto } from '../src/contracts/signalInstances';
import { matchIoProposal } from '../src/services/IoProposalMatching';
const path: PlacementPath = { cabinetId: 'cabinet', cabinet: '001', controllerId: 'controller', controller: 'PLC', stationId: 'station', station: 'Remote', moduleId: 'module', module: 'Module', slotLabels: ['00'] };
const instance = (id: string, ioType: SignalInstanceDto['ioType'] = 'AI', changes: Partial<SignalInstanceDto> = {}): SignalInstanceDto => ({ id, projectId: 1, deviceId: 101, signalId: 11, designation: '0001', definitionName: 'AI', ioType, name: id, nature: 'physical', electricalInterface: '4–20 мА', purpose: null, measureUnit: null, rangeText: null, rangeMin: null, rangeMax: null, plc: 'TEXT_IS_NOT_CONTROLLER', review: 'checked', reviewedBy: 1, reviewedAt: 'before', createdBy: 1, createdAt: 'before', updatedAt: 'before', ...changes });
const mode = (ioType: SignalInstanceDto['ioType']): ChannelMode => ({ key: ioType, ioType, interfaces: { kind: 'unrestricted' } });
const channel = (id: string, types: SignalInstanceDto['ioType'][]): ChannelDto => ({ id, projectId: 1, label: id, ordinal: 0, path, modes: types.map(mode), assignment: null, unknownInterfaces: false });
const counts = (AI = 0, DI = 0): SignalCounts => ({ AI, AO: 0, DI, DO: 0 });
const run = (instances: SignalInstanceDto[], channels: ChannelDto[], reserve: SignalCounts | null = null) => matchIoProposal(instances, channels, new Map(), reserve);
describe('proposal matching with protected shared capacity', () => {
  it('moves AI to a narrow channel so DI can use the universal channel, without inventing addresses', () => {
    const result = run([instance('ai'), instance('di', 'DI')], [channel('shared', ['AI', 'DI']), channel('ai-only', ['AI'])]);
    expect(result.rows.map(row => [row.instance.id, row.proposed?.channelId])).toEqual([['ai', 'ai-only'], ['di', 'shared']]);
    expect(result.rows.every(row => row.proposed?.address === null && row.proposed.pinned === false)).toBe(true);
    expect(result.reserve.before.canMeetAll).toBeNull();
  });
  it('moves reserve to narrow supply and never allocates a protected physical channel twice', () => {
    const result = run([instance('di', 'DI'), instance('ai')], [channel('shared', ['AI', 'DI']), channel('ai-only', ['AI'])], counts(1));
    expect(result.rows[0].proposed?.channelId).toBe('shared');
    expect(result.rows[1]).toMatchObject({ status: 'unplaced', reason: { code: 'NO_CAPACITY' } });
    expect(result.reserve.protectedChannels).toEqual([{ channelId: 'ai-only', type: 'AI' }]);
    expect(result.reserve.after.canMeetAll).toBe(true);
  });
  it('blocks an infeasible million-channel reserve without materializing a million graph nodes', () => {
    const result = run([instance('ai')], [channel('shared', ['AI', 'DI'])], counts(1000000, 1000000));
    expect(result.rows[0]).toMatchObject({ status: 'unplaced', reason: { code: 'RESERVE_UNSATISFIED' } });
    expect(result.reserve.before).toEqual(result.reserve.after);
    expect(result.reserve.protectedChannels).toEqual([]);
  });
  it('explains unknown nature/interfaces, exact interface mismatch and absence of supply separately', () => {
    expect(run([instance('i', 'AI', { nature: 'logical' })], []).rows[0].reason.code).toBe('NOT_PHYSICAL');
    expect(run([instance('i', 'AI', { nature: 'network' })], []).rows[0].reason.code).toBe('NOT_PHYSICAL');
    expect(run([instance('i', 'AI', { nature: 'unclassified' })], []).rows[0].reason.code).toBe('NATURE_UNKNOWN');
    expect(run([instance('i')], []).rows[0].reason.code).toBe('NO_FREE_CHANNEL');
    expect(run([instance('i')], [channel('di', ['DI'])]).rows[0].reason.code).toBe('TYPE_MISMATCH');
    const c = channel('analog', ['AI']); c.modes[0].interfaces = { kind: 'unknown' };
    expect(run([instance('i')], [c]).rows[0].reason.code).toBe('INTERFACE_UNKNOWN');
    c.modes[0].interfaces = { kind: 'one_of', values: ['4–20 мА'] };
    expect(run([instance('i', 'AI', { electricalInterface: null })], [c]).rows[0].reason.code).toBe('INTERFACE_MISSING');
    expect(run([instance('i', 'AI', { electricalInterface: '4-20 мА' })], [c]).rows[0].reason.code).toBe('INTERFACE_MISMATCH');
  });
  it('chooses a confirmed mode instead of treating an unknown alternative as compatibility', () => {
    const c = channel('multiple', ['AI']); c.modes = [{ key: 'a-unknown', ioType: 'AI', interfaces: { kind: 'unknown' } }, { ...mode('AI'), key: 'z-confirmed' }];
    expect(run([instance('i')], [c]).rows[0].proposed?.modeKey).toBe('z-confirmed');
    expect(run([instance('i')], [c]).rows[0].reason.code).toBe('OK');
  });
  it('rejects excessive graphs and occupied supply rather than truncating either', () => {
    expect(() => run([instance('i')], Array.from({ length: 2001 }, (_, i) => channel(String(i), ['AI'])))).toThrow(expect.objectContaining({ code: 'IO_PROPOSAL_TOO_LARGE' }));
    expect(() => run(Array.from({ length: 251 }, (_, i) => instance(String(i))), Array.from({ length: 2000 }, (_, i) => channel(String(i), ['AI'])))).toThrow(expect.objectContaining({ code: 'IO_PROPOSAL_TOO_LARGE' }));
    const c = channel('occupied', ['AI']); c.assignment = {} as NonNullable<ChannelDto['assignment']>;
    expect(() => run([instance('i')], [c])).toThrow('only free');
  });
  it('handles the admitted dense boundary with repeated reserve demands and unusable remaining supply', () => {
    const supply = Array.from({ length: 2000 }, (_, index) => channel(String(index), index < 1999 ? ['AI'] : ['DI']));
    const result = run(Array.from({ length: 250 }, (_, index) => instance(String(index))), supply, counts(1999));
    expect(result.rows.every(row => row.status === 'unplaced' && row.reason.code === 'NO_CAPACITY')).toBe(true);
    expect(result.reserve.after.canMeetAll).toBe(true);
    expect(result.reserve.protectedChannels).toHaveLength(1999);
  });
  it('matches an independent exhaustive allocation oracle for 1024 small shared-channel configurations', () => {
    // Enumeration assigns individual physical channels to mandatory reserve first,
    // then explores every skip/assignment for signals; no production matching helper.
    const oracle = (instances: SignalInstanceDto[], channels: ChannelDto[], reserve: SignalCounts) => {
      const demands = [...Array(reserve.AI).fill('AI'), ...Array(reserve.DI).fill('DI')] as Array<'AI' | 'DI'>;
      let best = -1;
      const actual = (index: number, used: Set<number>, placed: number) => {
        if (index === instances.length) { best = Math.max(best, placed); return; }
        actual(index + 1, used, placed);
        channels.forEach((c, j) => { if (!used.has(j) && c.modes.some(m => channelCompatibility(instances[index], m).status === 'compatible')) { actual(index + 1, new Set([...used, j]), placed + 1); } });
      };
      const protect = (index: number, used: Set<number>) => {
        if (index === demands.length) { actual(0, used, 0); return; }
        channels.forEach((c, j) => { if (!used.has(j) && c.modes.some(m => m.ioType === demands[index] && m.interfaces.kind !== 'unknown')) protect(index + 1, new Set([...used, j])); });
      };
      protect(0, new Set()); return best;
    };
    for (let seed = 0; seed < 1024; seed++) {
      const channels = Array.from({ length: 4 }, (_, i) => channel('c' + i, ((seed >> (i * 2)) & 3) === 0 ? ['AI'] : ((seed >> (i * 2)) & 3) === 1 ? ['DI'] : ['AI', 'DI']));
      const instances = [instance('0', 'AI'), instance('1', 'DI'), instance('2', seed % 2 ? 'AI' : 'DI')], reserve = counts((seed >> 3) % 3, (seed >> 5) % 3);
      const expected = oracle(instances, channels, reserve), result = run(instances, channels, reserve);
      expect(result.reserve.before.canMeetAll).toBe(expected >= 0);
      expect(result.rows.filter(row => row.status === 'proposed')).toHaveLength(Math.max(0, expected));
      if (expected >= 0) expect(result.reserve.after.canMeetAll).toBe(true);
      const allocated = result.rows.flatMap(row => row.proposed ? [row.proposed.channelId] : []);
      expect(new Set(allocated).size).toBe(allocated.length);
      expect(result.reserve.protectedChannels.every(row => !allocated.includes(row.channelId))).toBe(true);
    }
  });
});
describe('strict proposal contracts', () => {
  it('normalizes UUIDs and selection order while requiring explicit partial permission', () => {
    const controllerId = randomUUID(), ids = [randomUUID(), randomUUID()];
    expect(ioProposalPreviewSchema.parse({ controllerId: controllerId.toUpperCase(), instanceIds: ids.map(id => id.toUpperCase()) })).toEqual({ controllerId, instanceIds: [...ids].sort(), allowPartial: false });
    expect(ioProposalPreviewSchema.safeParse({ controllerId, instanceIds: [ids[0], ids[0].toUpperCase()] }).success).toBe(false);
    for (const extra of [{ address: 'invented' }, { actorId: 2 }, { plc: 'inferred' }, { allowPartial: 'true' }]) expect(ioProposalPreviewSchema.safeParse({ controllerId, instanceIds: ids, ...extra }).success).toBe(false);
    expect(ioProposalPreviewSchema.safeParse({ controllerId, instanceIds: [] }).success).toBe(false);
    expect(ioProposalPreviewSchema.safeParse({ controllerId, instanceIds: Array.from({ length: 501 }, () => randomUUID()) }).success).toBe(false);
    expect(ioProposalPreviewSchema.parse({ controllerId, instanceIds: Array.from({ length: 500 }, () => randomUUID()) }).instanceIds).toHaveLength(500);
    expect(ioProposalApplySchema.safeParse({ controllerId, instanceIds: ids }).success).toBe(false);
    expect(ioProposalApplySchema.safeParse({ controllerId, instanceIds: ids, previewToken: 'a'.repeat(64), requestKey: randomUUID(), pinned: true }).success).toBe(false);
  });
});
