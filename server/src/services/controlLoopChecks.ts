import type { ControlLoopContent, ControlLoopIssue, ControlLoopRule } from '../contracts/controlLoops';
import { normalizedEngineeringRange, type EngineeringUnit } from '../contracts/engineeringQuantities';
import type { SignalRangeReference } from '../contracts/engineeringParameters';

type Point = { value: number; unit: EngineeringUnit };
type Interval = { lower: number; upper: number; includeLower: boolean; includeUpper: boolean };

function compare(left: number, right: number): number {
  if (left === right) return 0;
  if (!Number.isFinite(left) || !Number.isFinite(right)) return left < right ? -1 : 1;
  const tolerance = Number.EPSILON * Math.max(Math.abs(left), Math.abs(right)) * 4;
  return Math.abs(left - right) <= tolerance ? 0 : left < right ? -1 : 1;
}

function checkPoint(point: Point, signal: SignalRangeReference, report: (code: ControlLoopIssue['code']) => void) {
  const value = normalizedEngineeringRange(point.value, point.value, point.unit);
  if (!value) { report('value_invalid'); return; }
  if (signal.range?.state !== 'confirmed') { report('range_unconfirmed'); return; }
  const { range } = signal;
  if (value.quantity !== range.value.quantity) { report('unit_incompatible'); return; }
  if (compare(value.siMin, range.value.siMin) < 0 || compare(value.siMax, range.value.siMax) > 0) report('outside_range');
  return value;
}

function interval(operator: Extract<ControlLoopRule['condition'], { kind: 'threshold' }>['operator'], bound: number): Interval {
  switch (operator) {
    case 'lt': return { lower: -Infinity, upper: bound, includeLower: false, includeUpper: false };
    case 'lte': return { lower: -Infinity, upper: bound, includeLower: false, includeUpper: true };
    case 'eq': return { lower: bound, upper: bound, includeLower: true, includeUpper: true };
    case 'gte': return { lower: bound, upper: Infinity, includeLower: true, includeUpper: false };
    case 'gt': return { lower: bound, upper: Infinity, includeLower: false, includeUpper: false };
  }
}

function intersects(a: Interval, b: Interval): boolean {
  const ab = compare(a.upper, b.lower), ba = compare(b.upper, a.lower);
  return (ab > 0 || (ab === 0 && a.includeUpper && b.includeLower)) &&
    (ba > 0 || (ba === 0 && b.includeUpper && a.includeLower));
}

type Command = {
  id: string; mode: string | null; triggerId: string; outputId: string;
  condition: boolean | Interval; action: boolean | number;
};

export function checkControlLoop(content: ControlLoopContent, signals: ReadonlyMap<string, SignalRangeReference>): ControlLoopIssue[] {
  const issues: ControlLoopIssue[] = [], commands: Command[] = [];
  if (!content.signalIds.length) issues.push({ code: 'no_signals' });
  if (!content.rules.length) issues.push({ code: 'no_rules' });
  for (const signalId of content.signalIds) {
    if (!signals.has(signalId)) issues.push({ code: 'signal_missing', signalId });
  }
  for (const rule of content.rules) {
    const { condition, action } = rule;
    const input = signals.get(condition.signalId);
    const output = action && action.kind !== 'notify' ? signals.get(action.signalId) : undefined;
    let conditionValue: Command['condition'] | undefined;
    let actionValue: Command['action'] | undefined;
    if (input) {
      const report = (code: ControlLoopIssue['code']) =>
        issues.push({ code, ruleId: rule.id, signalId: input.id, field: 'condition' });
      if (condition.kind === 'state' && (input.ioType === 'DI' || input.ioType === 'DO')) conditionValue = condition.value;
      else if (condition.kind === 'threshold' && (input.ioType === 'AI' || input.ioType === 'AO')) {
        const value = checkPoint(condition, input, report);
        if (value) conditionValue = interval(condition.operator, value.siMin);
      } else report('signal_type_mismatch');
    }
    if (output && action && action.kind !== 'notify') {
      const report = (code: ControlLoopIssue['code']) =>
        issues.push({ code, ruleId: rule.id, signalId: output.id, field: 'action' });
      if (action.kind === 'state' && output.ioType === 'DO') actionValue = action.value;
      else if (action.kind === 'value' && output.ioType === 'AO') actionValue = checkPoint(action, output, report)?.siMin;
      else report('signal_type_mismatch');
    }
    if (output && conditionValue !== undefined && actionValue !== undefined) {
      commands.push({ id: rule.id, mode: rule.mode?.normalize('NFC').toLowerCase() ?? null, triggerId: condition.signalId,
        outputId: output.id, condition: conditionValue, action: actionValue });
    }
  }
  for (const [index, a] of commands.entries()) {
    for (const b of commands.slice(index + 1)) {
      if (a.outputId !== b.outputId || a.triggerId !== b.triggerId || (a.mode && b.mode && a.mode !== b.mode)) continue;
      const sameAction = typeof a.action === 'number' && typeof b.action === 'number' ? compare(a.action, b.action) === 0 : a.action === b.action;
      if (sameAction) continue;
      const simultaneous = typeof a.condition === 'boolean' || typeof b.condition === 'boolean'
        ? a.condition === b.condition : intersects(a.condition, b.condition);
      if (simultaneous) issues.push({ code: 'opposing_commands', ruleId: a.id, otherRuleId: b.id, signalId: a.outputId });
    }
  }
  return issues;
}
