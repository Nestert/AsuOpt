import { ApiError } from '../errors/ApiError';
import { channelCompatibility, type ChannelDto, type ChannelAssignmentDto } from '../contracts/ioPlacement';
import type { IoProposalRow } from '../contracts/ioProposal';
import type { SignalInstanceDto } from '../contracts/signalInstances';
import type { SignalCounts } from '../contracts/devices';
import { ioTypes, matchIoReserve } from './IoReserve';

export const maxProposalChannels = 2000;
const maxCombinations = 500000;
function reserveFor(channels: ChannelDto[], required: SignalCounts | null) {
  if (required === null) return { canMeetAll: null, assignedReserve: null };
  const groups = new Map<number, number>();
  for (const channel of channels) {
    let mask = 0;
    for (const mode of channel.modes) if (mode.interfaces.kind !== 'unknown') mask |= 1 << ioTypes.indexOf(mode.ioType);
    if (mask) groups.set(mask, (groups.get(mask) ?? 0) + 1);
  }
  return matchIoReserve(required, [...groups].map(([mask, count]) => ({ mask, count })));
}
/** Matching augments complete paths: a shared channel never supplies two demands.
 * Reserve demands are matched first and may move, but cannot become unmatched. */
export function matchIoProposal(instances: SignalInstanceDto[], channels: ChannelDto[], previous: Map<string, ChannelAssignmentDto>, required: SignalCounts | null) {
  const eligible = instances.filter(row => !previous.has(row.id) && row.nature === 'physical');
  if (channels.length > maxProposalChannels || eligible.length * channels.length > maxCombinations) throw new ApiError(422, 'IO_PROPOSAL_TOO_LARGE', 'Область подбора слишком велика: не более 2000 свободных каналов и 500000 сочетаний. Выберите меньше экземпляров');
  if (channels.some(row => row.assignment !== null)) throw new Error('Proposal supply must contain only free channels');
  const before = reserveFor(channels, required), protectedTypes: Array<keyof SignalCounts> = [], edges: number[][] = [], modes = new Map<string, string>();
  if (required !== null && before.canMeetAll) for (const type of ioTypes) {
    const candidates = channels.flatMap((channel, index) => channel.modes.some(mode => mode.ioType === type && mode.interfaces.kind !== 'unknown') ? [index] : []);
    for (let count = 0; count < required[type]; count++) { protectedTypes.push(type); edges.push(candidates); }
  }
  const candidates = eligible.map(instance => channels.flatMap((channel, index) => {
    const mode = [...channel.modes].sort((a, b) => a.key.localeCompare(b.key, 'en')).find(mode => channelCompatibility(instance, mode).status === 'compatible');
    if (!mode) return []; modes.set(instance.id + ':' + channel.id, mode.key); return [index];
  }));
  edges.push(...candidates);
  const owner = Array<number>(channels.length).fill(-1), matched = Array<number>(edges.length).fill(-1);
  const augment = (start: number) => {
    // Reserve demands of the same type share identical neighbours. Exploring
    // one reached demand covers the whole group, avoiding repeated dense scans.
    const seenReserve = new Set(start < protectedTypes.length ? [protectedTypes[start]] : []);
    const seenLeft = new Set([start]), parent = Array<number>(channels.length).fill(-1), queue = [start];
    for (let cursor = 0; cursor < queue.length; cursor++) for (const channel of edges[queue[cursor]]) {
      if (parent[channel] !== -1) continue; parent[channel] = queue[cursor];
      if (owner[channel] < 0) { let next = channel; while (next >= 0) { const demand = parent[next], old = matched[demand]; owner[next] = demand; matched[demand] = next; next = old; } return true; }
      const occupiedBy = owner[channel];
      if (occupiedBy < protectedTypes.length) { const type = protectedTypes[occupiedBy]; if (seenReserve.has(type)) continue; seenReserve.add(type); }
      if (!seenLeft.has(occupiedBy)) { seenLeft.add(occupiedBy); queue.push(occupiedBy); }
    }
    return false;
  };
  if (before.canMeetAll !== false) {
    for (let index = 0; index < protectedTypes.length; index++) if (!augment(index)) throw new Error('Reserve matching disagrees with capacity');
    let occupied = protectedTypes.length;
    for (let index = protectedTypes.length; index < edges.length && occupied < channels.length; index++) if (augment(index)) occupied++;
  }
  const allocated = new Set<string>(), rows: IoProposalRow[] = instances.map(instance => {
    const old = previous.get(instance.id) ?? null;
    if (old) return { instance, previous: old, proposed: null, status: 'preserved', reason: { code: 'ALREADY_ASSIGNED', message: 'Существующее назначение сохранено, независимо от закрепления и выбранного контроллера' } };
    const base = { instance, previous: null, proposed: null, status: 'unplaced' as const };
    if (instance.nature === 'unclassified') return { ...base, reason: { code: 'NATURE_UNKNOWN', message: 'Природа сигнала не определена' } };
    if (instance.nature !== 'physical') return { ...base, reason: { code: 'NOT_PHYSICAL', message: 'Логические признаки и сетевой обмен не занимают физический I/O' } };
    const index = eligible.indexOf(instance), channelIndex = matched[protectedTypes.length + index];
    if (channelIndex >= 0) { const channel = channels[channelIndex], modeKey = modes.get(instance.id + ':' + channel.id)!; allocated.add(channel.id); return { instance, previous: null, status: 'proposed', proposed: { channelId: channel.id, channelLabel: channel.label, path: channel.path, modeKey, address: null, pinned: false }, reason: channelCompatibility(instance, channel.modes.find(mode => mode.key === modeKey)!) }; }
    if (!channels.length) return { ...base, reason: { code: 'NO_FREE_CHANNEL', message: 'В выбранном контроллере нет свободных каналов' } };
    const explanations = channels.flatMap(channel => channel.modes.map(mode => channelCompatibility(instance, mode)));
    if (!candidates[index].length) { const reason = explanations.find(row => row.status === 'unknown') ?? explanations.find(row => row.code === 'INTERFACE_MISMATCH') ?? explanations[0]; return { ...base, reason: { code: reason?.code ?? 'TYPE_MISMATCH', message: reason?.message ?? 'Нет подходящего режима канала' } }; }
    return { ...base, reason: before.canMeetAll === false ? { code: 'RESERVE_UNSATISFIED', message: 'Заданный резерв уже недостижим; применение предложения заблокировано' } : { code: 'NO_CAPACITY', message: 'Совместимые каналы требуются другим выбранным экземплярам или защищённому резерву' } };
  });
  const after = reserveFor(channels.filter(channel => !allocated.has(channel.id)), required);
  if (before.canMeetAll === true && after.canMeetAll !== true) throw new Error('Proposal consumed protected reserve');
  return { rows, reserve: { required, before, after, protectedChannels: protectedTypes.map((type, index) => ({ channelId: channels[matched[index]].id, type })) } };
}
