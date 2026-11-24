import { createHash } from 'node:crypto';
import type { ExchangeAssignment, ExchangeController, ExchangeIssue, ExchangeProject, ExchangeRevision, ExchangeRow, ExchangeSettings, ExchangeType } from '../contracts/engineeringExchange';

type Span = { area: 'I' | 'Q'; start: number; end: number };
type Address = { address: string; dataType: ExchangeType; span: Span };
const areaCodes = { I: 'I', E: 'I', Q: 'Q', A: 'Q' } as const;
const areaSize = { s7_1200: 1024, s7_1500: 32768 };

function parseAddress(row: ExchangeAssignment, settings: ExchangeSettings): Address | ExchangeIssue {
  const input = row.address?.trim().toUpperCase();
  if (!input) return 'missing_address';
  const match = /^%?([IEQA])([WD])?\s*([0-9]{1,12})(?:\.([0-7]))?$/.exec(input);
  if (!match) return 'invalid_address';
  const [, mnemonic, width, byte, bit] = match;
  const digital = row.type === 'DI' || row.type === 'DO';
  if (digital ? width !== undefined || bit === undefined : width === undefined || bit !== undefined) return 'invalid_address';
  const area = areaCodes[mnemonic as keyof typeof areaCodes];
  if ((row.type === 'AI' || row.type === 'DI' ? 'I' : 'Q') !== area) return 'direction';
  const bytes = width === 'D' ? 4 : width === 'W' ? 2 : 1;
  const byteOffset = Number(byte);
  if (byteOffset + bytes > areaSize[settings.family]) return 'range';
  const start = byteOffset * 8 + Number(bit ?? 0);
  return {
    address: `%${area}${width ?? ''}${byteOffset}${digital ? '.' + bit : ''}`,
    dataType: digital ? 'BOOL' : width === 'W' ? settings.wordType : settings.dwordType,
    span: { area, start, end: start + (digital ? 1 : bytes * 8) },
  };
}

function overlapping(intervals: Array<{ row: ExchangeRow; span: Span }>) {
  const ordered = intervals.sort((a, b) => a.span.area.localeCompare(b.span.area) || a.span.start - b.span.start);
  let group: typeof ordered = [];
  let right = -1;
  const mark = () => {
    if (group.length > 1) for (const { row } of group) row.issue = 'overlap';
  };
  for (const entry of ordered) {
    if (group[0]?.span.area !== entry.span.area || entry.span.start >= right) {
      mark();
      group = [];
      right = -1;
    }
    group.push(entry);
    right = Math.max(right, entry.span.end);
  }
  mark();
}

function identifier(row: ExchangeAssignment) {
  const name = row.designation.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  return `S_${name ? name + '_' : ''}${row.type}_${row.instanceId.replace(/-/g, '')}`;
}

export function planEngineeringExchange(
  project: ExchangeProject, revision: ExchangeRevision | null, controller: ExchangeController,
  assignments: ExchangeAssignment[], settings: ExchangeSettings, projectUnassigned = 0,
) {
  const intervals: Array<{ row: ExchangeRow; span: Span }> = [];
  const rows = assignments.filter(assignment => assignment.controllerId === controller.id).map(assignment => {
    const parsed = parseAddress(assignment, settings);
    const row: ExchangeRow = { ...assignment, tag: identifier(assignment), logicalAddress: null, dataType: null, issue: null };
    if (typeof parsed === 'string') row.issue = parsed;
    else {
      row.logicalAddress = parsed.address;
      row.dataType = parsed.dataType;
      intervals.push({ row, span: parsed.span });
    }
    return row;
  });
  overlapping(intervals);
  const exportable = rows.filter(row => row.issue === null).length;
  const plan = {
    project, revision, controller, rows, exportable, projectUnassigned,
    excluded: rows.length - exportable, unreviewed: rows.filter(row => row.review === 'unchecked').length,
  };
  const fingerprint = createHash('sha256').update(JSON.stringify({ formatVersion: 1, plan, settings })).digest('hex');
  return { ...plan, fingerprint };
}
export type EngineeringExchangePlan = ReturnType<typeof planEngineeringExchange>;
