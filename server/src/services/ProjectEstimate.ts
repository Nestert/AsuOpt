import { type EstimateDifference, type EstimateKind, type EstimateLine, type EstimatePrice, type EstimateSubtotal, type ProjectEstimateDto, type ProjectEstimateInput, projectEstimateSchema } from '../contracts/projectEstimate';
import { ApiError } from '../errors/ApiError';

type Quantity = { units: bigint; scale: bigint };
type BomMaterial = { key: string; name?: string; article?: string | null; execution?: string | null; quantity: number | null };
const ten = BigInt(10), one = BigInt(1), two = BigInt(2);
const basis = BigInt(10000);
const quantity = (value: number): Quantity => {
  const [mantissa, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const difference = Number(exponent) - fraction.length;
  const units = BigInt(whole + fraction);
  return difference >= 0 ? { units: units * ten ** BigInt(difference), scale: one }
    : { units, scale: ten ** BigInt(-difference) };
};
function quantityString(value: Quantity) {
  const places = value.scale.toString().length - 1;
  if (!places) return value.units.toString();
  const digits = value.units.toString().padStart(places + 1, '0');
  const fraction = digits.slice(-places).replace(/0+$/, '');
  return digits.slice(0, -places) + (fraction ? '.' + fraction : '');
}
function estimateLine(key: string, kind: EstimateKind, name: string, amount: Quantity | null, price: EstimatePrice | null, reserve?: { reserveBasisPoints: number; reserveRoundWhole: boolean }): EstimateLine {
  const total = amount && price ? (amount.units * BigInt(price.unitMinor) * two + amount.scale) / (amount.scale * two) : null;
  const exactQuantity = amount ? quantityString(amount) : null;
  return { key, kind, name, quantity: exactQuantity === null ? null : Number(exactQuantity), exactQuantity, price, ...reserve,
    amountMinor: total?.toString() ?? null, issue: amount === null ? 'unknownQuantity' : price === null ? 'unknownPrice' : null };
}
const subtotalKey = (row: { currency: string; vat: EstimatePrice['vat'] }) => row.currency + ':' + row.vat;
const order = (a: string, b: string) => a.localeCompare(b, 'en');

export function estimateProject(bom: readonly BomMaterial[], raw: ProjectEstimateInput): ProjectEstimateDto {
  const input = projectEstimateSchema.parse(raw), byKey = new Map(bom.map(item => [item.key, item]));
  const lines: EstimateLine[] = [], subtotals = new Map<string, EstimateSubtotal>();
  for (const key of [...input.materials.map(item => item.key), ...input.excludedMaterials]) {
    if (!byKey.has(key)) throw new ApiError(404, 'BOM_LINE_NOT_FOUND', 'Строка спецификации отсутствует в выбранном проекте. Перезагрузите данные');
  }
  const options = new Map(input.materials.map(row => [row.key, row])), excluded = new Set(input.excludedMaterials);
  for (const item of bom) {
    if (excluded.has(item.key)) continue;
    const terms = options.get(item.key), amount = item.quantity === null ? null : quantity(item.quantity);
    const identity = { article: item.article ?? null, execution: item.execution ?? null };
    lines.push({ ...estimateLine(item.key, 'materials', item.name ?? item.key, amount, terms?.price ?? null), ...identity });
    if (terms?.reserveBasisPoints) {
      const rawReserve = amount && { units: amount.units * BigInt(terms.reserveBasisPoints), scale: amount.scale * basis };
      const roundedReserve = rawReserve && terms.roundWhole
        ? { units: (rawReserve.units + rawReserve.scale - one) / rawReserve.scale, scale: one } : rawReserve;
      const reserve = { reserveBasisPoints: terms.reserveBasisPoints, reserveRoundWhole: terms.roundWhole };
      lines.push({ ...estimateLine(item.key, 'reserve', item.name ?? item.key, roundedReserve, terms.price, reserve), ...identity });
    }
  }
  for (const row of input.extras) lines.push(estimateLine(row.id, 'extra', row.name, quantity(row.quantity), row.price));
  for (const row of input.labor) lines.push(estimateLine(row.id, row.kind, row.name, quantity(row.quantity), row.price));
  for (const row of lines) {
    if (row.amountMinor === null || !row.price) continue;
    const { currency, vat } = row.price, key = subtotalKey({ currency, vat });
    const knownAmountMinor = (BigInt(subtotals.get(key)?.knownAmountMinor ?? '0') + BigInt(row.amountMinor)).toString();
    subtotals.set(key, { currency, vat, knownAmountMinor });
  }
  return {
    name: input.name, excludedMaterials: [...excluded].sort(order), lines,
    // Unknown VAT makes budget assumptions incomplete even when the quoted amounts are known.
    complete: lines.every(row => row.issue === null && row.price?.vat !== 'unknown'),
    subtotals: [...subtotals].sort(([a], [b]) => order(a, b)).map(([, row]) => row),
    assumptions: [
      'Цена и сумма заданы в минимальных единицах валюты, как указано в предложении. Валюты не пересчитываются и не складываются.',
      'Сумма строки равна количеству × цене за единицу с округлением половины вверх до минимальной единицы валюты.',
      'Запас рассчитывается отдельной строкой. При округлении до целых округляется количество запаса вверх.',
      'Неизвестное количество или цена исключают строку из известной части. Суммы с НДС, без НДС и с неизвестным статусом показаны отдельно.',
    ],
  };
}

export function compareProjectEstimates(before: ProjectEstimateDto, after: ProjectEstimateDto): EstimateDifference {
  const lineKey = (row: EstimateLine) => row.kind + ':' + row.key;
  const left = new Map(before.lines.map(row => [lineKey(row), row])), right = new Map(after.lines.map(row => [lineKey(row), row]));
  const lines = [...new Set([...left.keys(), ...right.keys()])].flatMap(id => {
    const a = left.get(id) ?? null, b = right.get(id) ?? null;
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    return [{ key: (a ?? b)!.key, kind: (a ?? b)!.kind, change: !a ? 'added' as const : !b ? 'removed' as const : 'modified' as const, before: a, after: b }];
  });
  const previous = new Map(before.subtotals.map(row => [subtotalKey(row), row]));
  const next = new Map(after.subtotals.map(row => [subtotalKey(row), row]));
  const keys = [...new Set([...previous.keys(), ...next.keys()])].sort(order);
  const subtotals = keys.map(key => {
    const a = previous.get(key), b = next.get(key), { currency, vat } = (a ?? b)!;
    return { currency, vat, beforeMinor: a?.knownAmountMinor ?? null, afterMinor: b?.knownAmountMinor ?? null,
      knownDeltaMinor: a && b ? (BigInt(b.knownAmountMinor) - BigInt(a.knownAmountMinor)).toString() : null };
  });
  return { lines, subtotals, totalsComparable: before.complete && after.complete && keys.length === 1 && subtotals[0]?.knownDeltaMinor !== null };
}
